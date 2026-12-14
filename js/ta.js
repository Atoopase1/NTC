// ============================================
// PrepTrack - TA Panel
// What a TA may do is enforced in the database (ta_migration.sql).
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  const $ = id => document.getElementById(id);
  const client = window.getSupabaseClient();
  try {
    if (localStorage.getItem('ntc-theme') === 'dark') {
      document.body.setAttribute('data-theme', 'dark');
    }
  } catch { /* storage unavailable */ }

  const say = text => { $('taMsg').textContent = text; };
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rpc = async (fn, args) => {
    const { data, error } = await client.rpc(fn, args);
    if (error) { say(error.message); throw error; }
    return data || [];
  };
  // Stops double taps while a request is running.
  const busy = (button, work) => async () => {
    button.disabled = true;
    say('');
    try { await work(); } catch (e) { say(e.message || 'Something went wrong. Try again.'); }
    button.disabled = false;
  };

  const { data: { user } = {} } = await client.auth.getUser();
  if (!user) { window.location.href = 'login.html'; return; }

  const courses = await rpc('ta_my_courses');
  if (!courses.length) { say('You are not a TA for any course yet.'); return; }
  courses.forEach(c => $('taCourse').add(new Option(c.subject_name, c.subject_id)));
  $('taCourse').hidden = false;

  let course, students = [], sessions = [], courseResults = [];
  const subject = () => ({ p_subject_id: course.subject_id });

  // ── Attendance ──────────────────────────────
  const loadMarks = async () => {
    const id = $('sesSelect').value;
    $('sesClose').hidden = !sessions.some(s => s.id === id && s.status !== 'closed');
    window.PrepTrackAssist?.mount($('sesAssist'), id, loadMarks);
    if (!id) { $('attList').innerHTML = '<p>No sessions yet.</p>'; return; }
    const marks = new Map((await rpc('ta_attendance', { p_session_id: id })).map(m => [m.user_id, m.attendance_status]));
    $('attList').innerHTML = students.filter(s => s.user_id !== user.id).map(s => `
      <div class="row"><span>${esc(s.full_name || 'Student')}<br><small>${esc(s.index_number || 'No index number')}</small></span>
      <select data-student="${esc(s.user_id)}" aria-label="Attendance for ${esc(s.full_name)}">
        ${['', 'present', 'late', 'absent'].map(v => `<option value="${v}" ${(marks.get(s.user_id) || '') === v ? 'selected' : ''} ${v ? '' : 'disabled'}>${v || 'Not marked'}</option>`).join('')}
      </select></div>`).join('');
  };
  const loadSessions = async () => {
    sessions = await rpc('ta_sessions', subject());
    $('sesSelect').innerHTML = sessions.map(s =>
      `<option value="${esc(s.id)}">${esc(s.title)} (${new Date(s.start_time).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}${s.status === 'closed' ? ', closed' : ''})</option>`).join('');
    await loadMarks();
  };
  $('sesSelect').onchange = loadMarks;
  $('attList').onchange = async e => {
    const { student } = e.target.dataset;
    if (!student) return;
    say('Saving…');
    try {
      await rpc('ta_mark', { p_session_id: $('sesSelect').value, p_student_id: student, p_status: e.target.value });
      say('Attendance saved.');
    } catch { await loadMarks(); }
  };
  $('sesOpen').onclick = busy($('sesOpen'), async () => {
    if (!$('sesTitle').value.trim()) { say('Enter a session title.'); return; }
    say('Getting your location…');
    const { coords } = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve,
      () => reject(new Error('Allow location access to open a session.')), { enableHighAccuracy: true, timeout: 15000 }));
    await rpc('ta_open_session', {
      ...subject(), p_title: $('sesTitle').value.trim(), p_minutes: Number($('sesMins').value),
      p_lat: Number(coords.latitude.toFixed(8)), p_lng: Number(coords.longitude.toFixed(8)),
      p_radius: Number($('sesRadius').value), p_class: $('sesClass').value, p_week: $('sesWeek').value
    });
    await loadSessions();
    say('Session is open. Students can sign in now.');
  });
  $('sesClose').onclick = busy($('sesClose'), async () => {
    await rpc('ta_close_session', { p_session_id: $('sesSelect').value });
    await loadSessions();
    say('Session closed.');
  });

  // ── Mock results ────────────────────────────
  const loadResults = async () => {
    const rows = await rpc('ta_course_results', subject());
    courseResults = rows;
    const printBtn = $('printTaResultsBtn');
    if (printBtn) printBtn.hidden = !rows.length;
    const canEdit = course.can_edit_results;
    $('resMode').textContent = canEdit ? '' : '(read-only)';
    $('resList').innerHTML = rows.map(r => `
      <div class="row"><span>${esc(r.full_name || 'Student')}<br><small>${esc(r.index_number || 'No index number')}, ${new Date(r.created_at).toLocaleDateString('en-GB')}${r.original_score == null ? '' : `, originally ${esc(r.original_score)}`}</small></span>
      ${canEdit && r.user_id !== user.id
        ? `<span><input type="number" min="0" max="${esc(r.total)}" value="${esc(r.score)}" aria-label="Score"> / ${esc(r.total)}
           <button type="button" class="btn btn-outline btn-sm" data-result="${esc(r.result_id)}">Save</button></span>`
        : `<strong>${esc(r.score)} / ${esc(r.total)} (${esc(r.percentage)}%)</strong>`}</div>`).join('') || '<p>No results yet.</p>';
  };
  $('printTaResultsBtn').onclick = () => {
    if (!course || !courseResults.length) { say('No results to print yet.'); return; }
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const rows = courseResults.map(r => {
      const grade = window.PrepTrackGrade ? ` - ${window.PrepTrackGrade.getGrade(Number(r.percentage))}` : '';
      return [
        r.index_number || 'N/A',
        r.full_name || 'Student',
        `${r.score} / ${r.total} (${r.percentage}%${grade})`,
        r.created_at ? new Date(r.created_at).toLocaleDateString('en-GB') : 'N/A'
      ];
    });
    window.printReportTable({
      title: `${course.subject_name} — Student Results`,
      subtitle: `Generated ${date}. Results listed: ${rows.length}.`,
      headings: ['Index Number', 'Student Name', 'Result', 'Date'],
      colWidths: [0.24, 0.34, 0.26, 0.16],
      rows
    });
  };
  $('resList').onclick = async e => {
    const button = e.target.closest('[data-result]');
    if (!button) return;
    const value = button.parentElement.querySelector('input').value;
    if (value === '' || !confirm(`Change this score to ${value}?`)) return;
    await busy(button, async () => {
      await rpc('ta_update_result', { p_result_id: button.dataset.result, p_score: Number(value) });
      await loadResults();
      say('Result updated.');
    })();
  };

  // ── Materials ───────────────────────────────
  const loadMaterials = async () => {
    const rows = await rpc('ta_my_materials', subject());
    $('matList').innerHTML = rows.map(m => `<div class="row"><span>${esc(m.title)}</span>
      <button type="button" class="btn btn-outline btn-sm" data-material="${esc(m.material_id)}">Remove</button></div>`).join('');
  };
  $('matPost').onclick = busy($('matPost'), async () => {
    const file = $('matFile').files[0];
    let url = $('matUrl').value.trim();
    if (!$('matTitle').value.trim()) { say('Enter a title.'); return; }
    if (file) {
      if (file.type !== 'application/pdf' || file.size > 50 * 1024 * 1024) { say('Choose a PDF under 50 MB.'); return; }
      say('Uploading…');
      const path = `ta/${user.id}/${Date.now()}.pdf`;
      const { error } = await client.storage.from('lesson-materials').upload(path, file, { contentType: 'application/pdf' });
      if (error) throw error;
      url = client.storage.from('lesson-materials').getPublicUrl(path).data.publicUrl;
    }
    await rpc('ta_post_material', { ...subject(), p_title: $('matTitle').value, p_url: url, p_notes: $('matNotes').value });
    ['matTitle', 'matFile', 'matUrl', 'matNotes'].forEach(id => { $(id).value = ''; });
    await loadMaterials();
    say('Posted.');
  });
  $('matList').onclick = async e => {
    const button = e.target.closest('[data-material]');
    if (!button || !confirm('Remove this post?')) return;
    await busy(button, async () => {
      await rpc('ta_delete_material', { p_material_id: button.dataset.material });
      await loadMaterials();
    })();
  };

  // ── Course switch ───────────────────────────
  const showCourse = async () => {
    say('');
    course = courses.find(c => c.subject_id === $('taCourse').value);
    $('attSection').hidden = !course.can_take_attendance;
    $('matSection').hidden = !course.can_post_materials;
    $('resSection').hidden = false;
    students = await rpc('ta_course_students', subject());
    if (course.can_take_attendance) await loadSessions();
    await loadResults();
    if (course.can_post_materials) await loadMaterials();
  };
  $('taCourse').onchange = showCourse;
  await showCourse();
});
