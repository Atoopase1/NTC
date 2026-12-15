// ============================================
// PrepTrack - TA Portal
// All actions and visibility are scoped strictly to the lecturer's courses
// and permissions granted to this TA in the database.
// Includes seamless "View as Student" switching.
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  const $ = id => document.getElementById(id);
  const client = window.getSupabaseClient();
  if (!client) return;

  try {
    if (localStorage.getItem('ntc-theme') === 'dark') {
      document.body.setAttribute('data-theme', 'dark');
    }
  } catch { /* storage unavailable */ }

  const say = text => {
    const el = $('taMsg');
    if (el) el.textContent = text || '';
  };
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const rpc = async (fn, args) => {
    const { data, error } = await client.rpc(fn, args);
    if (error) { say(error.message); throw error; }
    return data || [];
  };

  const busy = (button, work) => async () => {
    button.disabled = true;
    say('');
    try { await work(); } catch (e) { say(e.message || 'Something went wrong. Try again.'); }
    button.disabled = false;
  };

  const setStudentViewModeAndGo = () => {
    try {
      localStorage.setItem('preptrack_view_mode', 'student');
      localStorage.setItem('ntc_view_mode', 'student');
    } catch { /* ignore */ }
    window.location.href = 'dashboard.html';
  };

  $('taViewAsStudentBtn')?.addEventListener('click', setStudentViewModeAndGo);
  $('taSidebarStudentLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    setStudentViewModeAndGo();
  });
  $('taDropdownStudentLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    setStudentViewModeAndGo();
  });

  const { data: { user } = {} } = await client.auth.getUser();
  if (!user) { window.location.href = 'login.html'; return; }

  let courses = [];
  try {
    courses = await rpc('ta_my_courses');
  } catch (e) {
    say(e.message || 'Could not load your TA courses.');
    return;
  }

  if (!courses.length) {
    try { localStorage.removeItem('preptrack_is_ta'); } catch { /* ignore */ }
    say('You do not have active TA assignments yet. Returning to your Student Dashboard...');
    setTimeout(() => { window.location.href = 'dashboard.html'; }, 1400);
    return;
  }

  try {
    localStorage.setItem('preptrack_is_ta', 'true');
    localStorage.setItem('preptrack_view_mode', 'ta');
    localStorage.setItem('ntc_view_mode', 'ta');
  } catch { /* ignore */ }

  courses.forEach(c => {
    const label = c.lecturer_name ? `${c.subject_name} — ${c.lecturer_name}` : c.subject_name;
    $('taCourse').add(new Option(label, c.subject_id));
  });
  $('taCourseBar').hidden = false;

  let course = null;
  let students = [];
  let sessions = [];
  let courseResults = [];
  let assessments = [];
  let assessmentScores = [];
  let currentMarksMap = new Map();

  const subjectArg = () => ({ p_subject_id: course.subject_id });

  // ── 1. Students list ───────────────────────────────────────────────────────
  const renderStudentsList = () => {
    const q = ($('stuSearch')?.value || '').trim().toLowerCase();
    const list = students.filter(s =>
      !q || `${s.full_name || ''} ${s.index_number || ''} ${s.programme || ''}`.toLowerCase().includes(q)
    );
    $('stuCount').textContent = String(list.length);
    if ($('printTaStudentsBtn')) $('printTaStudentsBtn').hidden = !list.length;
    $('stuList').innerHTML = list.map(s => `
      <div class="ta-list-row">
        <div>
          <strong>${esc(s.full_name || 'Student')}</strong>
          <div style="font-size:12px;color:var(--text-light);">${esc([s.index_number || 'No index number', s.programme, s.academic_level].filter(Boolean).join(' · '))}</div>
        </div>
      </div>`).join('') || '<p style="color:var(--text-light);font-size:13px;">No enrolled students found for this course.</p>';
  };

  $('stuSearch')?.addEventListener('input', renderStudentsList);

  $('printTaStudentsBtn')?.addEventListener('click', () => {
    if (!course || !students.length || !window.printReportTable) return;
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    window.printReportTable({
      title: `${course.subject_name} — Enrolled Students`,
      subtitle: `${course.lecturer_name ? 'Lecturer: ' + course.lecturer_name + '. ' : ''}Generated ${date}. Students listed: ${students.length}.`,
      headings: ['Student Name', 'Index Number', 'Programme', 'Level'],
      colWidths: [0.36, 0.24, 0.24, 0.16],
      rows: students.map(s => [s.full_name || 'Student', s.index_number || 'N/A', s.programme || '—', s.academic_level || '—'])
    });
  });

  // ── 2. Attendance ──────────────────────────────────────────────────────────
  const loadMarks = async () => {
    const id = $('sesSelect').value;
    $('sesClose').hidden = !sessions.some(s => s.id === id && s.status !== 'closed');
    window.PrepTrackAssist?.mount($('sesAssist'), id, loadMarks);
    if (!id) {
      $('attList').innerHTML = '<p style="color:var(--text-light);font-size:13px;">No sessions yet for this course.</p>';
      if ($('printTaAttBtn')) $('printTaAttBtn').hidden = true;
      return;
    }
    const marks = new Map((await rpc('ta_attendance', { p_session_id: id })).map(m => [m.user_id, m.attendance_status]));
    currentMarksMap = marks;
    const rows = students.filter(s => s.user_id !== user.id);
    if ($('printTaAttBtn')) $('printTaAttBtn').hidden = !rows.length;
    $('attList').innerHTML = rows.map(s => `
      <div class="ta-list-row">
        <span><strong>${esc(s.full_name || 'Student')}</strong><br><small style="color:var(--text-light);">${esc(s.index_number || 'No index number')}</small></span>
        <select data-student="${esc(s.user_id)}" aria-label="Attendance for ${esc(s.full_name)}">
          ${['', 'present', 'late', 'absent'].map(v => `<option value="${v}" ${(marks.get(s.user_id) || '') === v ? 'selected' : ''} ${v ? '' : 'disabled'}>${v || 'Not marked'}</option>`).join('')}
        </select>
      </div>`).join('') || '<p style="color:var(--text-light);font-size:13px;">No students enrolled in this course yet.</p>';
  };

  const loadSessions = async () => {
    sessions = await rpc('ta_sessions', subjectArg());
    $('sesSelect').innerHTML = sessions.map(s =>
      `<option value="${esc(s.id)}">${esc(s.title)} (${new Date(s.start_time).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}${s.status === 'closed' ? ', closed' : ''})</option>`
    ).join('');
    await loadMarks();
  };

  $('sesSelect').onchange = loadMarks;

  $('printTaAttBtn')?.addEventListener('click', () => {
    const id = $('sesSelect').value;
    const ses = sessions.find(s => s.id === id);
    if (!course || !ses || !window.printReportTable) return;
    const rows = students.filter(s => s.user_id !== user.id).map(s => [
      s.full_name || 'Student',
      s.index_number || 'N/A',
      currentMarksMap.get(s.user_id) || 'Not marked'
    ]);
    window.printReportTable({
      title: `${course.subject_name} — Attendance (${ses.title})`,
      subtitle: `${course.lecturer_name ? 'Lecturer: ' + course.lecturer_name + '. ' : ''}Students: ${rows.length}.`,
      headings: ['Student Name', 'Index Number', 'Status'],
      colWidths: [0.44, 0.30, 0.26],
      rows
    });
  });

  $('attList').onchange = async e => {
    const { student } = e.target.dataset;
    if (!student) return;
    say('Saving attendance…');
    try {
      await rpc('ta_mark', { p_session_id: $('sesSelect').value, p_student_id: student, p_status: e.target.value });
      await loadMarks();
      say('Attendance saved.');
    } catch { await loadMarks(); }
  };

  $('sesOpen').onclick = busy($('sesOpen'), async () => {
    if (!$('sesTitle').value.trim()) { say('Enter a session title.'); return; }
    say('Getting your location…');
    const { coords } = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
      resolve,
      () => reject(new Error('Allow location access to open a session.')),
      { enableHighAccuracy: true, timeout: 15000 }
    ));
    await rpc('ta_open_session', {
      ...subjectArg(),
      p_title: $('sesTitle').value.trim(),
      p_minutes: Number($('sesMins').value),
      p_lat: Number(coords.latitude.toFixed(8)),
      p_lng: Number(coords.longitude.toFixed(8)),
      p_radius: Number($('sesRadius').value),
      p_class: $('sesClass').value,
      p_week: $('sesWeek').value
    });
    await loadSessions();
    say('Session is open. Students can sign in now.');
  });

  $('sesClose').onclick = busy($('sesClose'), async () => {
    await rpc('ta_close_session', { p_session_id: $('sesSelect').value });
    await loadSessions();
    say('Session closed.');
  });

  // ── 3. Course Assessments & Mock Results ───────────────────────────────────
  document.querySelectorAll('[data-res-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.resTab;
      document.querySelectorAll('[data-res-tab]').forEach(b => {
        b.className = b.dataset.resTab === tab ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-outline';
      });
      $('resAssessPane').hidden = tab !== 'assessments';
      $('resMockPane').hidden = tab !== 'mock';
    });
  });

  const loadAssessmentScores = async () => {
    const aId = $('taAssessSelect').value;
    const assess = assessments.find(a => a.id === aId);
    if (!assess) {
      $('assessMeta').textContent = '';
      $('assessScoresList').innerHTML = '<p style="color:var(--text-light);font-size:13px;">No course assessments found for this course yet.</p>';
      if ($('printTaAssessBtn')) $('printTaAssessBtn').hidden = true;
      return;
    }
    const canEdit = !!course.can_edit_results && !assess.is_finalized;
    $('assessMeta').textContent = `Max Marks: ${assess.max_marks} · Date: ${assess.assessment_date} · ${assess.academic_year || ''} ${assess.semester || ''}${assess.is_finalized ? ' · Finalized (locked)' : ''}`;
    try {
      assessmentScores = await rpc('ta_assessment_scores', { p_assessment_id: aId });
    } catch {
      assessmentScores = [];
    }
    if ($('printTaAssessBtn')) $('printTaAssessBtn').hidden = !assessmentScores.length;
    $('assessScoresList').innerHTML = assessmentScores.map(r => `
      <div class="ta-list-row">
        <span>
          <strong>${esc(r.full_name || 'Student')}</strong><br>
          <small style="color:var(--text-light);">${esc(r.index_number || 'No index number')}${r.percentage != null ? ` · ${esc(r.percentage)}% (${esc(r.grade || '')})` : ''}</small>
        </span>
        ${canEdit && r.student_id !== user.id
          ? `<span>
              <input type="number" step="0.5" min="0" max="${esc(assess.max_marks)}" value="${r.marks_obtained != null ? esc(r.marks_obtained) : ''}" placeholder="Marks" aria-label="Marks for ${esc(r.full_name)}"> / ${esc(assess.max_marks)}
              <button type="button" class="btn btn-outline btn-sm" data-save-assess="${esc(r.student_id)}">Save</button>
             </span>`
          : `<strong>${r.marks_obtained != null ? `${esc(r.marks_obtained)} / ${esc(assess.max_marks)} (${esc(r.percentage)}%)` : 'Not recorded'}</strong>`}
      </div>`).join('') || '<p style="color:var(--text-light);font-size:13px;">No enrolled students found.</p>';
  };

  const loadAssessments = async () => {
    try {
      assessments = await rpc('ta_course_assessments', subjectArg());
    } catch {
      assessments = [];
    }
    $('taAssessSelect').innerHTML = assessments.length
      ? assessments.map(a => `<option value="${esc(a.id)}">${esc(a.title)} (${esc(a.assessment_type)} · /${esc(a.max_marks)})</option>`).join('')
      : '<option value="">No course assessments yet</option>';
    await loadAssessmentScores();
  };

  $('taAssessSelect').onchange = loadAssessmentScores;

  $('assessScoresList').onclick = async e => {
    const btn = e.target.closest('[data-save-assess]');
    if (!btn) return;
    const val = btn.parentElement.querySelector('input').value;
    if (val === '') { say('Enter marks before saving.'); return; }
    await busy(btn, async () => {
      await rpc('ta_save_assessment_score', {
        p_assessment_id: $('taAssessSelect').value,
        p_student_id: btn.dataset.saveAssess,
        p_marks: Number(val)
      });
      await loadAssessmentScores();
      say('Assessment score saved.');
    })();
  };

  $('printTaAssessBtn')?.addEventListener('click', () => {
    const assess = assessments.find(a => a.id === $('taAssessSelect').value);
    if (!course || !assess || !assessmentScores.length || !window.printReportTable) return;
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    window.printReportTable({
      title: `${course.subject_name} — ${assess.title}`,
      subtitle: `${course.lecturer_name ? 'Lecturer: ' + course.lecturer_name + '. ' : ''}Generated ${date}. Students: ${assessmentScores.length}.`,
      headings: ['Student Name', 'Index Number', 'Score', 'Percentage / Grade'],
      colWidths: [0.34, 0.24, 0.20, 0.22],
      rows: assessmentScores.map(r => [
        r.full_name || 'Student',
        r.index_number || 'N/A',
        r.marks_obtained != null ? `${r.marks_obtained} / ${assess.max_marks}` : 'Not recorded',
        r.percentage != null ? `${r.percentage}%${r.grade ? ' (' + r.grade + ')' : ''}` : '—'
      ])
    });
  });

  const loadMockResults = async () => {
    const rows = await rpc('ta_course_results', subjectArg());
    courseResults = rows;
    const printBtn = $('printTaResultsBtn');
    if (printBtn) printBtn.hidden = !rows.length;
    const canEdit = !!course.can_edit_results;
    $('resMode').textContent = canEdit ? '(Can edit)' : '(Read-only)';
    $('resList').innerHTML = rows.map(r => `
      <div class="ta-list-row">
        <span><strong>${esc(r.full_name || 'Student')}</strong><br><small style="color:var(--text-light);">${esc(r.index_number || 'No index number')}, ${new Date(r.created_at).toLocaleDateString('en-GB')}${r.original_score == null ? '' : `, originally ${esc(r.original_score)}`}</small></span>
        ${canEdit && r.user_id !== user.id
          ? `<span><input type="number" min="0" max="${esc(r.total)}" value="${esc(r.score)}" aria-label="Score"> / ${esc(r.total)}
             <button type="button" class="btn btn-outline btn-sm" data-result="${esc(r.result_id)}">Save</button></span>`
          : `<strong>${esc(r.score)} / ${esc(r.total)} (${esc(r.percentage)}%)</strong>`}
      </div>`).join('') || '<p style="color:var(--text-light);font-size:13px;">No mock exam results yet for this course.</p>';
  };

  $('printTaResultsBtn')?.addEventListener('click', () => {
    if (!course || !courseResults.length) { say('No results to print yet.'); return; }
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const rows = courseResults.map(r => {
      const grade = window.PrepTrackGrade ? ` - ${window.PrepTrackGrade.getGrade(Number(r.percentage))}` : '';
      return [
        r.full_name || 'Student',
        r.index_number || 'N/A',
        `${r.score} / ${r.total} (${r.percentage}%${grade})`,
        r.created_at ? new Date(r.created_at).toLocaleDateString('en-GB') : 'N/A'
      ];
    });
    window.printReportTable({
      title: `${course.subject_name} — Student Results`,
      subtitle: `${course.lecturer_name ? 'Lecturer: ' + course.lecturer_name + '. ' : ''}Generated ${date}. Results listed: ${rows.length}.`,
      headings: ['Student Name', 'Index Number', 'Result', 'Date'],
      colWidths: [0.34, 0.24, 0.26, 0.16],
      rows
    });
  });

  $('resList').onclick = async e => {
    const button = e.target.closest('[data-result]');
    if (!button) return;
    const value = button.parentElement.querySelector('input').value;
    if (value === '' || !confirm(`Change this score to ${value}?`)) return;
    await busy(button, async () => {
      await rpc('ta_update_result', { p_result_id: button.dataset.result, p_score: Number(value) });
      await loadMockResults();
      say('Result updated.');
    })();
  };

  // ── 4. Materials & Past Questions ──────────────────────────────────────────
  const loadMaterials = async () => {
    const rows = await rpc('ta_my_materials', subjectArg());
    $('matList').innerHTML = rows.map(m => `
      <div class="ta-list-row">
        <span><strong>${esc(m.title)}</strong>${m.category ? ` <span class="ta-chip">${esc(m.category)}</span>` : ''}</span>
        <button type="button" class="btn btn-outline btn-sm ta-danger" data-material="${esc(m.material_id)}">Remove</button>
      </div>`).join('') || '<p style="color:var(--text-light);font-size:13px;">No posts from you in this course yet.</p>';
  };

  $('matPost').onclick = busy($('matPost'), async () => {
    const file = $('matFile').files[0];
    let url = $('matUrl').value.trim();
    if (!$('matTitle').value.trim()) { say('Enter a title.'); return; }
    if (file) {
      if (file.type !== 'application/pdf' || file.size > 50 * 1024 * 1024) { say('Choose a PDF under 50 MB.'); return; }
      say('Uploading PDF…');
      const path = `ta/${user.id}/${Date.now()}.pdf`;
      const { error } = await client.storage.from('lesson-materials').upload(path, file, { contentType: 'application/pdf' });
      if (error) throw error;
      url = client.storage.from('lesson-materials').getPublicUrl(path).data.publicUrl;
    }
    try {
      await rpc('ta_post_material', {
        ...subjectArg(),
        p_title: $('matTitle').value,
        p_url: url,
        p_notes: $('matNotes').value,
        p_category: $('matCategory').value
      });
    } catch (err) {
      // Fallback for 4-arg RPC before migration
      if (/ta_post_material|function/i.test(err.message || '')) {
        await rpc('ta_post_material', {
          ...subjectArg(),
          p_title: $('matTitle').value,
          p_url: url,
          p_notes: $('matNotes').value
        });
      } else {
        throw err;
      }
    }
    ['matTitle', 'matFile', 'matUrl', 'matNotes'].forEach(id => { $(id).value = ''; });
    await loadMaterials();
    say('Material posted to this course.');
  });

  $('matList').onclick = async e => {
    const button = e.target.closest('[data-material]');
    if (!button || !confirm('Remove this post?')) return;
    await busy(button, async () => {
      await rpc('ta_delete_material', { p_material_id: button.dataset.material });
      await loadMaterials();
    })();
  };

  // ── Course Switcher & Permission Enforcement ───────────────────────────────
  const showCourse = async () => {
    say('');
    course = courses.find(c => c.subject_id === $('taCourse').value);
    if (!course) return;

    const servingBadge = $('taServingBadge');
    if (servingBadge) {
      if (course.lecturer_name) {
        servingBadge.textContent = `Serving Lecturer: ${course.lecturer_name}`;
        servingBadge.hidden = false;
      } else {
        servingBadge.hidden = true;
      }
    }

    const showStudents = course.can_view_students !== false;
    const showAtt = !!course.can_take_attendance;
    const showRes = course.can_edit_results || course.can_view_results !== false;
    const showMat = !!course.can_post_materials;

    const chips = [
      showStudents ? 'View Students' : null,
      showAtt ? 'Attendance' : null,
      course.can_edit_results ? 'Edit Results & Assessments' : (showRes ? 'View Results & Assessments' : null),
      showMat ? 'Materials & Past Questions' : null
    ].filter(Boolean);
    $('taPermChips').innerHTML = chips.map(c => `<span class="ta-chip">${esc(c)}</span>`).join('');

    $('stuSection').hidden = !showStudents;
    $('attSection').hidden = !showAtt;
    $('resSection').hidden = !showRes;
    $('matSection').hidden = !showMat;

    $('navStuLink').hidden = !showStudents;
    $('navAttLink').hidden = !showAtt;
    $('navResLink').hidden = !showRes;
    $('navMatLink').hidden = !showMat;

    if (showStudents || showAtt) {
      students = await rpc('ta_course_students', subjectArg());
      if (showStudents) renderStudentsList();
    } else {
      students = [];
    }

    if (showAtt) await loadSessions();
    if (showRes) {
      await Promise.all([loadAssessments(), loadMockResults()]);
    }
    if (showMat) await loadMaterials();
  };

  $('taCourse').onchange = showCourse;
  await showCourse();
});
