// ============================================
// PrepTrack - TA Dashboard Overview
// Displays KPIs, assigned courses under the lecturer they serve, allowed
// permissions, and links directly into the exact Admin/Lecturer consoles
// (Attendance, Assessments & Mock Exams, Course Students, Materials & PQ)
// plus seamless "View as Student" switching.
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  const $ = id => document.getElementById(id);
  const client = window.getSupabaseClient?.();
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

  const setStudentViewAndGo = () => {
    try {
      localStorage.setItem('preptrack_view_mode', 'student');
      localStorage.setItem('ntc_view_mode', 'student');
    } catch { /* ignore */ }
    window.location.href = 'dashboard.html';
  };

  $('taViewAsStudentBtn')?.addEventListener('click', setStudentViewAndGo);
  $('taDropdownStudentLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    setStudentViewAndGo();
  });

  const accessContext = window.supaAuth?.getUserAccessContext
    ? await window.supaAuth.getUserAccessContext()
    : null;
  const user = accessContext?.user || (await client.auth.getUser()).data?.user;
  if (!user) { window.location.href = 'login.html'; return; }

  const isPreviewTa = Boolean(accessContext?.isAdminPreview && accessContext?.previewRole === 'ta');
  let courses = [];
  if (isPreviewTa) {
    courses = accessContext.taCourses || [];
  } else {
    try {
      const { data, error } = await client.rpc('ta_my_courses');
      if (error) throw error;
      courses = data || [];
    } catch (e) {
      say(e.message || 'Could not load your TA assignments.');
      return;
    }
  }

  if (!courses.length) {
    if (isPreviewTa) {
      say('This TA has no active course assignments.');
      return;
    }
    try { localStorage.removeItem('preptrack_is_ta'); localStorage.removeItem('ntc_is_ta'); } catch { /* ignore */ }
    say('You do not have active TA assignments yet. Returning to Student Dashboard...');
    setTimeout(() => { window.location.href = 'dashboard.html'; }, 1400);
    return;
  }

  if (!isPreviewTa) {
    try {
      localStorage.setItem('preptrack_is_ta', 'true');
      localStorage.setItem('ntc_is_ta', 'true');
      localStorage.setItem('preptrack_view_mode', 'ta');
      localStorage.setItem('ntc_view_mode', 'ta');
    } catch { /* ignore */ }
  }

  const lecNames = [...new Set(courses.map(c => c.lecturer_name).filter(Boolean))];
  if (lecNames.length && $('taServingBadge')) {
    $('taServingBadge').textContent = `Serving Lecturer: ${lecNames.join(', ')}`;
    $('taServingBadge').hidden = false;
  }

  const canAnyStudents = courses.some(c => c.can_view_students !== false || c.can_take_attendance || c.can_view_results || c.can_edit_results);
  const canAnyAtt = courses.some(c => c.can_take_attendance);
  const canAnyExm = courses.some(c => c.can_view_results || c.can_edit_results);
  const canAnyMat = courses.some(c => c.can_post_materials);

  const actionsBar = $('taQuickActions');
  if (actionsBar) {
    const extraBtns = [
      canAnyAtt ? '<a href="admin-attendance.html" class="btn btn-primary">Attendance Console</a>' : '',
      canAnyExm ? '<a href="admin-exams.html" class="btn btn-outline">Assessments &amp; Mock Exams</a>' : '',
      canAnyStudents ? '<a href="admin-users.html" class="btn btn-outline">Course Students</a>' : '',
      canAnyMat ? '<a href="admin-lessons.html" class="btn btn-outline">Lesson Materials</a>' : '',
      canAnyMat ? '<a href="admin-past-questions.html" class="btn btn-outline">Past Questions</a>' : ''
    ].filter(Boolean).join('');
    if (extraBtns) actionsBar.insertAdjacentHTML('beforeend', extraBtns);
  }

  const tbody = $('taCoursesTableBody');
  if (tbody) {
    tbody.innerHTML = courses.map(c => {
      const chips = [
        c.can_view_students !== false ? 'Students' : null,
        c.can_take_attendance ? 'Attendance' : null,
        c.can_edit_results ? 'Edit Results &amp; Exams' : (c.can_view_results !== false ? 'View Results' : null),
        c.can_post_materials ? 'Materials &amp; Past Questions' : null
      ].filter(Boolean).map(t => `<span class="ta-chip">${t}</span>`).join('');

      const consoleLinks = [
        c.can_take_attendance ? '<a href="admin-attendance.html" class="btn btn-sm btn-primary">Attendance</a>' : '',
        (c.can_view_results || c.can_edit_results) ? '<a href="admin-exams.html" class="btn btn-sm btn-outline">Exams &amp; Marks</a>' : '',
        c.can_view_students !== false ? '<a href="admin-users.html" class="btn btn-sm btn-outline">Students</a>' : '',
        c.can_post_materials ? '<a href="admin-lessons.html" class="btn btn-sm btn-outline">Materials</a>' : ''
      ].filter(Boolean).join(' ');

      return `
        <tr>
          <td><strong>${esc(c.subject_name)}</strong>${c.course_code ? `<div style="font-size:11px;color:var(--text-light);">${esc(c.course_code)}</div>` : ''}</td>
          <td>${esc(c.lecturer_name || 'Assigned Lecturer')}</td>
          <td><div class="ta-chips">${chips}</div></td>
          <td><div style="display:flex;gap:6px;flex-wrap:wrap;">${consoleLinks}</div></td>
        </tr>`;
    }).join('');
  }

  $('taKpis').hidden = false;
  $('taCoursesCard').hidden = false;
  $('kpiTaCourses').textContent = String(courses.length);

  // Load scoped summary metrics for KPIs
  try {
    const allowedIds = courses.map(c => c.subject_id);
    if (isPreviewTa) {
      const previewUid = String(access.effectiveUserId || access.user.id);
      const [prefRes, sessRes, assessRes, rpcSessRes, rpcAssessRes] = await Promise.all([
        client.from('student_course_preferences').select('user_id, subject_id').in('subject_id', allowedIds),
        canAnyAtt ? client.from('attendance_sessions').select('id, subject_id, lecturer_id').in('subject_id', allowedIds) : Promise.resolve({ data: [] }),
        canAnyExm ? client.from('course_assessments').select('id, subject_id, lecturer_id').in('subject_id', allowedIds) : Promise.resolve({ data: [] }),
        canAnyAtt ? client.rpc('ta_accessible_session_ids', { p_ta_user_id: previewUid }).catch(() => ({ error: true })) : Promise.resolve({ data: [] }),
        canAnyExm ? client.rpc('ta_accessible_assessment_ids', { p_ta_user_id: previewUid }).catch(() => ({ error: true })) : Promise.resolve({ data: [] })
      ]);
      const uniqStu = new Set((prefRes.data || []).map(p => String(p.user_id)));
      const accSess = !rpcSessRes.error && Array.isArray(rpcSessRes.data) ? new Set(rpcSessRes.data.map(String)) : null;
      const accAssess = !rpcAssessRes.error && Array.isArray(rpcAssessRes.data) ? new Set(rpcAssessRes.data.map(String)) : null;
      const sessList = accSess ? (sessRes.data || []).filter(s => accSess.has(String(s.id))) : (sessRes.data || []);
      const assessList = accAssess ? (assessRes.data || []).filter(a => accAssess.has(String(a.id))) : (assessRes.data || []);
      $('kpiTaStudents').textContent = String(uniqStu.size);
      $('kpiTaSessions').textContent = canAnyAtt ? String(sessList.length) : '—';
      $('kpiTaAssessments').textContent = canAnyExm ? String(assessList.length) : '—';
    } else {
      const [stuCounts, sessRes, assessRes] = await Promise.all([
        Promise.all(courses.filter(c => c.can_view_students !== false || c.can_take_attendance).map(c =>
          client.rpc('ta_course_students', { p_subject_id: c.subject_id }).then(r => r.data || []).catch(() => [])
        )),
        canAnyAtt
          ? Promise.all(courses.filter(c => c.can_take_attendance).map(c =>
              client.rpc('ta_sessions', { p_subject_id: c.subject_id }).then(r => r.data || []).catch(() => [])
            ))
          : Promise.resolve([]),
        canAnyExm
          ? Promise.all(courses.filter(c => c.can_view_results || c.can_edit_results).map(c =>
              client.rpc('ta_course_assessments', { p_subject_id: c.subject_id }).then(r => r.data || []).catch(() => [])
            ))
          : Promise.resolve([])
      ]);

      const uniqStu = new Set();
      stuCounts.flat().forEach(s => { if (s && s.user_id) uniqStu.add(String(s.user_id)); });
      $('kpiTaStudents').textContent = String(uniqStu.size);
      $('kpiTaSessions').textContent = canAnyAtt ? String(sessRes.flat().length) : '—';
      $('kpiTaAssessments').textContent = canAnyExm ? String(assessRes.flat().length) : '—';
    }
  } catch {
    $('kpiTaStudents').textContent = '0';
    $('kpiTaSessions').textContent = canAnyAtt ? '0' : '—';
    $('kpiTaAssessments').textContent = canAnyExm ? '0' : '—';
  }
});
