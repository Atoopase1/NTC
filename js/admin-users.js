// ============================================
// PREPTRACK - Admin User Management Logic
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  if (!window.supaDB || !window.supaAuth) return;

  // Protect route: Quick local check first (for performance), then verify with server
  const quickAdmin = (localStorage.getItem('preptrack_is_admin') || localStorage.getItem('ntc_is_admin')) === 'true';
  const quickRole = localStorage.getItem('preptrack_user_role');
  const quickLecturer = quickRole === 'lecturer' || localStorage.getItem('preptrack_is_lecturer') === 'true';
  const quickTa = localStorage.getItem('preptrack_is_ta') === 'true' || localStorage.getItem('ntc_is_ta') === 'true';
  if (!quickAdmin && !quickLecturer && !quickTa) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  let accessContext = await window.supaAuth.getUserAccessContext();
  if (!accessContext.user || accessContext.isBlocked || accessContext.isSuspended) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('login.html') : 'login.html');
    return;
  }

  const taStudentCourses = (accessContext.taCourses || []).filter(c =>
    c.can_view_students !== false || c.can_take_attendance || c.can_view_results || c.can_edit_results
  );
  const isScopedTA = Boolean(
    accessContext.isTA &&
    taStudentCourses.length > 0 &&
    !accessContext.isSuperAdmin &&
    !accessContext.isAdmin &&
    !accessContext.isLecturer
  );
  if (isScopedTA) {
    accessContext = {
      ...accessContext,
      assignedSubjectIds: taStudentCourses.map(c => c.subject_id),
      assignedSubjectNames: taStudentCourses.map(c => c.subject_name)
    };
  }

  const canManageStudents = accessContext.isSuperAdmin ||
    (accessContext.isAdmin && (window.hasAdminPermission ? window.hasAdminPermission('manage_students') : true)) ||
    accessContext.isLecturer ||
    isScopedTA;

  if (!canManageStudents) {
    alert('You do not have permission to view or manage students.');
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  const isScopedLecturer = Boolean((accessContext.isLecturer || isScopedTA) && !accessContext.isSuperAdmin);
  if (isScopedLecturer) {
    const titleEl = document.getElementById('manageStudentsTitle');
    const subEl = document.getElementById('manageStudentsSubtitle');
    if (titleEl) titleEl.textContent = isScopedTA ? 'Course Students (TA View)' : 'My Course Students';
    if (subEl) {
      if (isScopedTA) {
        const lecNames = [...new Set(taStudentCourses.map(c => c.lecturer_name).filter(Boolean))];
        subEl.textContent = lecNames.length
          ? `Serving ${lecNames.join(', ')} — viewing enrolled students in your granted courses only.`
          : 'Viewing students enrolled in your granted TA courses only.';
      } else {
        subEl.textContent = 'Viewing students enrolled in your assigned courses. Select any student to inspect their course-scoped academic profile.';
      }
    }
  }

  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  let allStudents = [];
  let allResults = [];
  let allAssessmentScores = [];
  let allEnrollments = [];
  let allSubjects = [];
  let currentDisplayStudents = [];
  let activeEnrollmentStudent = null;
  let programmeRows = [];     // programmes created by admins
  let programmeNames = [];
  let lecturers = [];         // [{ id, name, active, courses: [{ subjectId, programme }] }]
  let lecturersAvailable = false;
  let studentFilters = null;
  const PT = window.PrepTrackProgrammes;
  // Only the super admin creates, renames or deletes programmes. Everyone else just picks from the list.
  const canManageProgrammes = Boolean(accessContext.isSuperAdmin);
  let programmeCounts = new Map(); // programme id -> { students, assignments }

  // ─── Lecturer directory for the filters ──────────────────────────────────────
  // Only the super admin may read the assignment table. Other admins use the same
  // safe lecturer list students choose from (names and course names only).
  const loadLecturers = async () => {
    if (isScopedLecturer) {
      return [{
        id: accessContext.effectiveUserId || accessContext.user.id,
        courses: isScopedTA
          ? taStudentCourses.map(c => ({ subjectId: c.subject_id, programme: '' }))
          : (accessContext.assignedCourses || []).map(a => ({ subjectId: a.subject_id, programme: a.programme }))
      }];
    }
    try {
      if (accessContext.isSuperAdmin) {
        const { data, error } = await window.supaDB.getLecturersWithAssignments();
        if (error) throw error;
        return (data || []).map(l => ({
          id: l.user_id,
          name: l.full_name || l.email,
          active: l.is_active !== false,
          courses: l.assignments.filter(a => a.is_active !== false)
            .map(a => ({ subjectId: a.subject_id, programme: a.programme }))
        }));
      }
      const { data, error } = await window.getSupabaseClient().rpc('list_selectable_lecturers');
      if (error) throw error;
      const nameKey = v => String(v || '').trim().toLowerCase();
      return (data || []).map(l => ({
        id: l.lecturer_user_id,
        name: l.full_name,
        active: true,
        courses: allSubjects.filter(s => (l.courses || []).some(c => nameKey(c) === nameKey(s.name)))
          .map(s => ({ subjectId: s.id }))
      }));
    } catch (e) {
      console.warn('Lecturer filter unavailable:', e.message || e);
      return null;
    }
  };

  // ─── Load Stats & Students ────────────────────────────────────────────────────
  const loadAssessmentScores = async () => {
    try {
      const { data, error } = await window.getSupabaseClient()
        .from('student_assessment_scores')
        .select('id, student_id, assessment_id, marks_obtained, percentage, grade, updated_at, course_assessments(id, title, subject_id, subject_name, assessment_type, max_marks, academic_year, semester, assessment_date)');
      return error ? [] : (data || []);
    } catch {
      return [];
    }
  };

  const loadStudents = async () => {
    try {
      const [studentsRes, resultsRes, enrollRes, subjRes, progRes, assessScores] = await Promise.all([
        window.supaDB.getAllStudents(),
        window.supaDB.getAllExamResults(),
        window.supaDB.getStudentCourseEnrollments(),
        window.supaDB.getSubjects(),
        PT ? PT.load() : Promise.resolve({ rows: [], names: [] }),
        loadAssessmentScores()
      ]);
      programmeRows = progRes.rows;
      programmeNames = progRes.names;

      if (studentsRes.error) { console.error(studentsRes.error); showError(); return; }

      allSubjects = Array.isArray(subjRes) ? subjRes : (subjRes?.data || []);
      if (isScopedLecturer) {
        const sIds = new Set((accessContext.assignedSubjectIds || []).map(String));
        const sNames = new Set((accessContext.assignedSubjectNames || []).map(n => String(n).trim().toLowerCase()));
        allSubjects = allSubjects.filter(s => sIds.has(String(s.id)) || sNames.has(String(s.name || '').trim().toLowerCase()));
      }
      allEnrollments = enrollRes.data || [];
      allResults = resultsRes.data || [];
      allAssessmentScores = assessScores || [];
      if (isScopedTA) {
        const resNames = new Set(
          taStudentCourses.filter(c => c.can_view_results || c.can_edit_results).map(c => String(c.subject_name || '').trim().toLowerCase())
        );
        const resIds = new Set(
          taStudentCourses.filter(c => c.can_view_results || c.can_edit_results).map(c => String(c.subject_id))
        );
        allResults = allResults.filter(r => resNames.has(String(r.subject || '').trim().toLowerCase()));
        allAssessmentScores = allAssessmentScores.filter(sc => {
          const a = sc.course_assessments;
          return a && (resIds.has(String(a.subject_id)) || resNames.has(String(a.subject_name || '').trim().toLowerCase()));
        });
      }
      let profiles = studentsRes.data || [];

      if (isScopedLecturer) {
        const assignedIds = new Set((accessContext.assignedSubjectIds || []).map(String));
        const assignedNames = new Set((accessContext.assignedSubjectNames || []).map(s => String(s).trim().toLowerCase()));
        const enrolledIds = new Set(
          allEnrollments
            .filter(e => assignedIds.has(String(e.subject_id)))
            .map(e => String(e.user_id))
        );
        profiles = profiles.filter(p =>
          enrolledIds.has(String(p.id)) ||
          (p.course && assignedNames.has(String(p.course).trim().toLowerCase()))
        );
      }

      // Some students only ever typed their index number when signing attendance.
      const missing = profiles.filter(p => !p.index_number).map(p => p.id);
      if (missing.length) {
        const { data } = await window.getSupabaseClient()
          .from('attendance_submissions')
          .select('user_id, index_number')
          .in('user_id', missing)
          .order('submitted_at', { ascending: false });
        const found = new Map();
        (data || []).forEach(r => {
          if (r.index_number && r.index_number !== 'N/A' && !found.has(r.user_id)) found.set(r.user_id, r.index_number);
        });
        profiles = profiles.map(p => p.index_number ? p : { ...p, index_number: found.get(p.id) || '' });
      }

      allStudents = profiles;
      const directory = await loadLecturers();
      lecturersAvailable = directory !== null;
      lecturers = directory || [];
      applyFiltersAndRender();
    } catch (e) {
      console.error(e);
      showError();
    }
  };

  const selected = id => document.getElementById(id)?.value || '';

  // Refills a <select>, keeping the current choice only if it is still offered.
  function fillSelect(select, placeholder, options) {
    if (!select) return;
    const current = select.value;
    select.innerHTML = [{ value: '', label: placeholder }, ...options]
      .map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
    select.value = options.some(o => String(o.value) === current) ? current : '';
  }

  // Lecturer -> Programme -> Course: each list depends on the choices before it.
  function populateAcademicFilters() {
    studentFilters = window.PrepTrackStudentFilters.create({
      students: allStudents, enrollments: allEnrollments, subjects: allSubjects, lecturers, programmeNames
    });

    const lecturerSel = document.getElementById('filterLecturerSelect');
    if (lecturerSel && !isScopedLecturer) {
      lecturerSel.hidden = false;
      lecturerSel.disabled = !lecturersAvailable;
      fillSelect(lecturerSel, lecturersAvailable ? 'All Lecturers' : 'Lecturers unavailable',
        [...lecturers].sort((a, b) => String(a.name).localeCompare(String(b.name)))
          .map(l => ({ value: l.id, label: l.active ? l.name : `${l.name} (inactive)` })));
    }
    // A lecturer's own page is always narrowed to their own assignments.
    const lecturerId = isScopedLecturer ? accessContext.user.id : selected('filterLecturerSelect');

    const progSel = document.getElementById('filterProgrammeSelect');
    fillSelect(progSel, 'All Programmes',
      studentFilters.programmeOptions(lecturerId).map(p => ({ value: p, label: p })));

    fillSelect(document.getElementById('filterCourseSelect'), 'All Courses',
      studentFilters.courseOptions(lecturerId, selected('filterProgrammeSelect'))
        .map(s => ({ value: s.id, label: s.name })));

    const years = Array.from(new Set([
      ...allStudents.map(s => s.academic_year),
      ...allEnrollments.map(e => e.academic_year),
      '2025/2026'
    ].filter(Boolean)));
    fillSelect(document.getElementById('filterYearSelect'), 'All Academic Years',
      years.map(y => ({ value: y, label: y })));
  }

  function getFilteredStudents() {
    const selection = {
      lecturerId: isScopedLecturer ? '' : selected('filterLecturerSelect'),
      programme: selected('filterProgrammeSelect'),
      courseId: selected('filterCourseSelect')
    };
    const levelVal = selected('filterLevelSelect');
    const yearVal = selected('filterYearSelect');
    const searchQ = selected('studentSearch').toLowerCase().trim();

    return allStudents.filter(st => {
      const stEnrollments = allEnrollments.filter(e => e.user_id === st.id);
      if (!studentFilters.matches(st, selection)) return false;
      if (levelVal) {
        const match = st.academic_level === levelVal || stEnrollments.some(e => e.academic_level === levelVal);
        if (!match) return false;
      }
      if (yearVal) {
        const match = st.academic_year === yearVal || stEnrollments.some(e => e.academic_year === yearVal);
        if (!match) return false;
      }
      if (searchQ) {
        const hay = `${st.full_name || ''} ${st.email || ''} ${st.index_number || ''} ${st.programme || ''}`.toLowerCase();
        if (!hay.includes(searchQ)) return false;
      }
      return true;
    });
  }

  function applyFiltersAndRender() {
    populateAcademicFilters(); // keeps the lists in step with edits to records
    const filtered = getFilteredStudents();
    const visibleIds = new Set(filtered.map(s => s.id));
    const filteredResults = allResults.filter(r => visibleIds.has(r.user_id));

    document.getElementById('statTotal').textContent = filtered.length;
    document.getElementById('statExams').textContent = filteredResults.length;
    if (filteredResults.length > 0) {
      const avg = filteredResults.reduce((sum, r) => sum + parseFloat(r.percentage), 0) / filteredResults.length;
      document.getElementById('statAvg').textContent = avg.toFixed(1) + '%';
    } else {
      document.getElementById('statAvg').textContent = 'N/A';
    }

    renderTable(filtered, filteredResults);
  }

  const filterIds = ['filterLecturerSelect', 'filterProgrammeSelect', 'filterCourseSelect', 'filterLevelSelect', 'filterYearSelect'];
  filterIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', applyFiltersAndRender);
  });
  document.getElementById('clearFiltersBtn')?.addEventListener('click', () => {
    [...filterIds, 'studentSearch'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    applyFiltersAndRender();
  });

  const showError = () => {
    document.getElementById('studentsTableBody').innerHTML =
      '<tr><td colspan="7" style="text-align:center;color:var(--danger);">Failed to load students. Make sure you have run the latest database.sql in Supabase.</td></tr>';
  };

  // ─── Render Table ─────────────────────────────────────────────────────────────
  const renderTable = (students, results) => {
    const tbody = document.getElementById('studentsTableBody');

    if (!students || students.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--text-light);">${allStudents.length ? 'No students match the current search or filters.' : 'No students registered yet.'}</td></tr>`;
      currentDisplayStudents = [];
      return;
    }

    const sortVal = document.getElementById('studentSort') ? document.getElementById('studentSort').value : 'name';

    const resultsByUser = {};
    results.forEach(r => {
      if (!resultsByUser[r.user_id]) resultsByUser[r.user_id] = [];
      resultsByUser[r.user_id].push(r);
    });

    let displayStudents = [...students].map(student => {
      const userResults = resultsByUser[student.id] || [];
      const examCount = userResults.length;
      const avgScoreRaw = examCount > 0
        ? (userResults.reduce((s, r) => s + parseFloat(r.percentage), 0) / examCount)
        : -1;
      return { ...student, userResults, examCount, avgScoreRaw };
    });

    if (sortVal === 'name') {
      displayStudents.sort((a, b) => (a.full_name || a.email || '').localeCompare(b.full_name || b.email || ''));
    } else if (sortVal === 'score_desc') {
      displayStudents.sort((a, b) => b.avgScoreRaw - a.avgScoreRaw);
    } else if (sortVal === 'score_asc') {
      displayStudents.sort((a, b) => {
        if (a.avgScoreRaw === -1) return 1;
        if (b.avgScoreRaw === -1) return -1;
        return a.avgScoreRaw - b.avgScoreRaw;
      });
    } else if (sortVal === 'recent') {
      displayStudents.sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
    }

    currentDisplayStudents = displayStudents;

    let html = '';
    displayStudents.forEach(student => {
      const examCount = student.examCount;
      const avgScore = examCount > 0 ? student.avgScoreRaw.toFixed(1) + '%' : '—';

      const initials = (student.full_name || student.email || 'U').slice(0, 2).toUpperCase();
      const avatarUrl = student.avatar_url;
      const avatarHtml = avatarUrl 
        ? `<img src="${avatarUrl}" alt="Avatar" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">`
        : initials;

      const name = student.full_name || 'Unknown';
      const email = student.email || '';
      const phone = student.phone || '—';
      const indexNo = esc(student.index_number || '—');
      const joined = student.updated_at
        ? new Date(student.updated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
        : '—';

      // Colour the avg score
      let scoreColor = 'var(--text)';
      if (examCount > 0) {
        const num = parseFloat(avgScore);
        if (num >= 70) scoreColor = 'var(--success)';
        else if (num >= 50) scoreColor = 'var(--warning)';
        else scoreColor = 'var(--danger)';
      }

      const isBlocked = student.blocked_until && new Date(student.blocked_until) > new Date();
      const blockedUntilStr = isBlocked
        ? new Date(student.blocked_until).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
        : null;
        
      let avatarStyle = isBlocked ? (avatarUrl ? 'border:2px solid #f43f5e;' : 'background:rgba(244,63,94,0.12);color:#f43f5e;') : '';

      html += `
        <tr data-name="${name.toLowerCase()}" data-email="${email.toLowerCase()}">
          <td>
            <div class="student-info">
              <div class="student-avatar" style="${avatarStyle}">${avatarHtml}</div>
              <div>
                <div class="student-name">${name} ${isBlocked ? `<span class="badge-blocked"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>Blocked until ${blockedUntilStr}</span>` : ''}</div>
              </div>
            </div>
          </td>
          <td>${phone}</td>
          <td>${indexNo}</td>
          <td>${joined}</td>
          <td><strong>${examCount}</strong></td>
          <td style="color:${scoreColor};font-weight:600;">${avgScore}</td>
          <td>
            <div class="table-actions">
              <button class="btn-icon" title="View Centralized Academic Profile" onclick="window.viewStudentResults('${student.id}', '${name.replace(/'/g, "\\'")}', '${email}')">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              </button>
              ${!isScopedLecturer ? `
                <button class="btn-icon" title="Course Enrollments &amp; Academic Details" onclick="window.openEnrollmentModal('${student.id}')">
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>
                </button>
                ${isBlocked
                  ? `<button class="btn-icon unblock-btn" title="Unblock Student" onclick="window.unblockStudentAction('${student.id}', '${name.replace(/'/g, "\\'")}')"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg></button>`
                  : `<button class="btn-icon block-btn" title="Block Student" onclick="window.openBlockModal('${student.id}', '${name.replace(/'/g, "\\'")}')"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg></button>`
                }
                <button class="btn-icon delete" title="Delete Student" onclick="window.deleteStudent('${student.id}', '${name.replace(/'/g, "\\'")}')"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    });

    tbody.innerHTML = html;
  };

  // ─── Search & Sort ────────────────────────────────────────────────────────────
  if (document.getElementById('studentSort')) {
    document.getElementById('studentSort').addEventListener('change', () => {
      applyFiltersAndRender();
    });
  }

  document.getElementById('studentSearch').addEventListener('input', () => {
    applyFiltersAndRender();
  });

  // ─── View Centralized Academic Profile Modal ────────────────────────────────
  window.viewStudentResults = async (userId, name, email) => {
    document.getElementById('modalStudentName').textContent = `${name} — Academic Profile`;
    document.getElementById('modalStudentEmail').textContent = email;
    document.getElementById('modalStatPills').innerHTML = '';
    document.getElementById('resultsModal').classList.add('active');

    const student = allStudents.find(s => s.id === userId) || { id: userId, full_name: name, email };
    const listEl = document.getElementById('modalResultsList');

    if (window.PrepTrackAcademicProfile) {
      await window.PrepTrackAcademicProfile.render(listEl, {
        student,
        accessContext,
        isOwnProfile: false
      });
      return;
    }

    const userResults = allResults.filter(r => r.user_id === userId);
    listEl.innerHTML = userResults.length ? userResults.map(r => `<div>${r.subject}: ${r.percentage}%</div>`).join('') : '<div class="empty-state"><p>No records found.</p></div>';
  };

  // ─── Student Course Enrollment & Academic Metadata Modal ────────────────────
  const enrollmentModal = document.getElementById('enrollmentModal');
  window.openEnrollmentModal = async (userId) => {
    if (isScopedLecturer || !enrollmentModal) return;
    const student = allStudents.find(s => s.id === userId);
    if (!student) return;
    activeEnrollmentStudent = student;

    document.getElementById('enrollModalStudentInfo').textContent = `${student.full_name || 'Student'} (${student.email || ''})`;
    document.getElementById('metaIndexNumber').value = student.index_number || '';
    if (PT) PT.fill(document.getElementById('metaProgramme'), programmeNames, { value: student.programme, placeholder: '—' });
    else document.getElementById('metaProgramme').value = student.programme || '';
    document.getElementById('metaAcademicLevel').value = student.academic_level || '';
    document.getElementById('metaAcademicYear').value = student.academic_year || '2025/2026';

    const addSubjSel = document.getElementById('addEnrollSubjectSelect');
    if (addSubjSel) {
      addSubjSel.innerHTML = allSubjects.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
    }

    renderStudentEnrollmentsList();
    enrollmentModal.classList.add('active');
  };

  function renderStudentEnrollmentsList() {
    if (!activeEnrollmentStudent) return;
    const listEl = document.getElementById('studentEnrollmentsList');
    const items = allEnrollments.filter(e => e.user_id === activeEnrollmentStudent.id);
    if (!items.length) {
      listEl.innerHTML = '<div style="font-size:12px; color:var(--text-light);">No explicit course enrollments yet.</div>';
      return;
    }
    listEl.innerHTML = items.map(e => {
      const subj = e.subjects || allSubjects.find(s => s.id === e.subject_id) || {};
      return `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border:1px solid var(--border); border-radius:8px; font-size:13px;">
          <div><strong>${subj.name || 'Course'}</strong> <span style="color:var(--text-light);">&bull; ${e.semester || 'Semester 1'} ${e.academic_year || ''}</span></div>
          <button type="button" class="btn btn-sm btn-outline" style="color:var(--danger); border-color:var(--danger);" onclick="window.removeEnrollmentRow('${e.id}')">Remove</button>
        </div>`;
    }).join('');
  }

  window.removeEnrollmentRow = async (enrollId) => {
    const { error } = await window.supaDB.removeStudentEnrollment(enrollId);
    if (error) return window.showToast && window.showToast('Failed to remove enrollment: ' + error.message, 'error');
    allEnrollments = allEnrollments.filter(e => e.id !== enrollId);
    renderStudentEnrollmentsList();
    applyFiltersAndRender();
    if (window.showToast) window.showToast('Course enrollment removed.', 'success');
  };

  document.getElementById('closeEnrollmentModal')?.addEventListener('click', () => enrollmentModal.classList.remove('active'));
  document.getElementById('saveAcademicMetaBtn')?.addEventListener('click', async () => {
    if (!activeEnrollmentStudent) return;
    const fields = {
      index_number: document.getElementById('metaIndexNumber').value.trim() || null,
      programme: document.getElementById('metaProgramme').value || null,
      academic_level: document.getElementById('metaAcademicLevel').value || null,
      academic_year: document.getElementById('metaAcademicYear').value.trim() || '2025/2026'
    };
    const { error } = await window.supaDB.updateStudentAcademicMeta(activeEnrollmentStudent.id, fields);
    if (error) return window.showToast && window.showToast('Save failed: ' + error.message, 'error');
    Object.assign(activeEnrollmentStudent, fields);
    if (window.showToast) window.showToast('Academic details updated.', 'success');
    loadStudents();
  });

  document.getElementById('addEnrollSubmitBtn')?.addEventListener('click', async () => {
    if (!activeEnrollmentStudent) return;
    const subjectId = document.getElementById('addEnrollSubjectSelect').value;
    if (!subjectId) return;
    const { data, error } = await window.supaDB.enrollStudentInCourse({
      userId: activeEnrollmentStudent.id,
      subjectId,
      semester: document.getElementById('addEnrollSemester').value,
      academicYear: document.getElementById('addEnrollYear').value.trim() || '2025/2026',
      programme: activeEnrollmentStudent.programme || null,
      academicLevel: activeEnrollmentStudent.academic_level || null
    });
    if (error) return window.showToast && window.showToast('Enroll failed: ' + error.message, 'error');
    if (data) allEnrollments.push(data);
    renderStudentEnrollmentsList();
    applyFiltersAndRender();
    if (window.showToast) window.showToast('Student enrolled in course.', 'success');
  });

  document.getElementById('closeResultsModal').addEventListener('click', () => {
    document.getElementById('resultsModal').classList.remove('active');
  });
  document.getElementById('resultsModal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) e.currentTarget.classList.remove('active');
  });

  // ─── Block Student ────────────────────────────────────────────────────────────
  let blockTargetId = null;
  let selectedDays = null;

  window.openBlockModal = (userId, name) => {
    blockTargetId = userId;
    selectedDays = null;
    document.getElementById('blockModalStudentName').textContent = name;
    document.getElementById('customDateSection').style.display = 'none';
    document.getElementById('blockUntilDate').value = '';
    document.querySelectorAll('.duration-btn').forEach(b => b.classList.remove('selected'));
    document.getElementById('blockModal').classList.add('active');
  };

  document.querySelectorAll('.duration-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.duration-btn').forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      selectedDays = parseInt(btn.getAttribute('data-days'));
      const customSection = document.getElementById('customDateSection');
      customSection.style.display = selectedDays === 0 ? '' : 'none';
    });
  });

  const closeBlockModal = () => {
    document.getElementById('blockModal').classList.remove('active');
    blockTargetId = null;
    selectedDays = null;
  };

  document.getElementById('closeBlockModal').addEventListener('click', closeBlockModal);
  document.getElementById('cancelBlockBtn').addEventListener('click', closeBlockModal);
  document.getElementById('blockModal').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeBlockModal();
  });

  document.getElementById('confirmBlockBtn').addEventListener('click', async () => {
    if (!blockTargetId) return;
    let blockedUntil;
    if (selectedDays === null) { window.showToast('Please select a block duration.', 'error'); return; }
    if (selectedDays === 0) {
      const dateVal = document.getElementById('blockUntilDate').value;
      if (!dateVal) { window.showToast('Please pick a date.', 'error'); return; }
      blockedUntil = new Date(dateVal + 'T23:59:59').toISOString();
    } else {
      const until = new Date();
      until.setDate(until.getDate() + selectedDays);
      blockedUntil = until.toISOString();
    }
    const { error } = await window.supaDB.blockStudent(blockTargetId, blockedUntil);
    if (error) { window.showToast('Failed to block student: ' + error.message, 'error'); return; }
    window.showToast('Student blocked successfully.', 'success');
    closeBlockModal();
    loadStudents();
  });

  window.unblockStudentAction = async (userId, name) => {
    if (!confirm(`Unblock "${name}" and restore their access?`)) return;
    const { error } = await window.supaDB.unblockStudent(userId);
    if (error) { window.showToast('Failed to unblock: ' + error.message, 'error'); return; }
    window.showToast(`"${name}" has been unblocked.`, 'success');
    loadStudents();
  };

  // ─── Delete Student ───────────────────────────────────────────────────────────
  window.deleteStudent = async (userId, name) => {
    if (!confirm(`Are you sure you want to delete "${name}"?\n\nThis will permanently remove their profile and all exam results. This cannot be undone.`)) return;

    const { error } = await window.supaDB.deleteStudentProfile(userId);
    if (error) {
      window.showToast('Failed to delete student: ' + error.message, 'error');
    } else {
      window.showToast(`"${name}" has been deleted successfully.`, 'success');
      loadStudents();
    }
  };

  // ─── Print Logic ────────────────────────────────────────────────────────
  // currentDisplayStudents already reflects the search, filters and sort order.
  const printStudentReport = () => {
    const selectedCourseId = selected('filterCourseSelect');
    const selectedCourseObj = selectedCourseId ? allSubjects.find(s => String(s.id) === String(selectedCourseId)) : null;
    const selectedCourseName = selectedCourseObj ? String(selectedCourseObj.name || '').trim().toLowerCase() : '';
    const selectedYear = selected('filterYearSelect');
    const assignedIds = new Set((accessContext.assignedSubjectIds || []).map(String));
    const assignedNames = new Set((accessContext.assignedSubjectNames || []).map(n => String(n).trim().toLowerCase()));

    const matchesScope = (subjectId, subjectName, academicYear) => {
      const cleanName = String(subjectName || '').trim().toLowerCase();
      if (isScopedLecturer) {
        const idOk = subjectId && assignedIds.has(String(subjectId));
        const nameOk = cleanName && assignedNames.has(cleanName);
        if (!idOk && !nameOk) return false;
      }
      if (selectedCourseId) {
        const idMatch = subjectId && String(subjectId) === String(selectedCourseId);
        const nameMatch = selectedCourseName && cleanName === selectedCourseName;
        if (!idMatch && !nameMatch) return false;
      }
      if (selectedYear && academicYear && academicYear !== selectedYear) return false;
      return true;
    };

    const assessmentByStudent = new Map();
    allAssessmentScores.forEach(sc => {
      const sid = String(sc.student_id || '');
      if (!sid) return;
      if (!assessmentByStudent.has(sid)) assessmentByStudent.set(sid, []);
      assessmentByStudent.get(sid).push(sc);
    });

    const rows = []; // shared by the printed table and the PDF
    currentDisplayStudents.forEach(student => {
      const index = student.index_number || 'N/A';
      const name = student.full_name || student.email || 'Unknown';
      const items = [];

      (student.userResults || []).forEach(r => {
        if (!matchesScope(null, r.subject, null)) return;
        const pct = Number(r.percentage || 0);
        const grade = window.PrepTrackGrade ? ` - ${window.PrepTrackGrade.getGrade(pct)}` : '';
        items.push({
          date: new Date(r.created_at || 0).getTime(),
          label: r.subject || 'Exam',
          result: `${r.score}/${r.total} (${pct.toFixed(1)}%${grade})`
        });
      });

      (assessmentByStudent.get(String(student.id)) || []).forEach(sc => {
        const ca = sc.course_assessments || {};
        if (!matchesScope(ca.subject_id, ca.subject_name, ca.academic_year)) return;
        const max = Number(ca.max_marks || 100);
        const pct = sc.percentage !== null && sc.percentage !== undefined
          ? Number(sc.percentage)
          : (max ? Math.round((Number(sc.marks_obtained) / max) * 1000) / 10 : 0);
        const grade = sc.grade || (window.PrepTrackGrade ? window.PrepTrackGrade.getGrade(pct) : '');
        const label = [ca.subject_name || 'Course', ca.title].filter(Boolean).join(' — ');
        items.push({
          date: new Date(ca.assessment_date || sc.updated_at || 0).getTime(),
          label,
          result: `${sc.marks_obtained}/${max} (${pct.toFixed(1)}%${grade ? ' - ' + grade : ''})`
        });
      });

      items.sort((a, b) => b.date - a.date);
      if (items.length === 0) {
        rows.push([name, index, 'No results recorded']);
        return;
      }
      items.forEach(item => {
        rows.push([name, index, item.label, item.result]);
      });
    });

    if (rows.length === 0) rows.push(['No students found.']);

    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const scopeParts = [
      `Generated ${date}`,
      `Students listed: ${currentDisplayStudents.length}`,
      selectedCourseObj ? `Course: ${selectedCourseObj.name}` : ''
    ].filter(Boolean);

    window.printReportTable({
      title: 'Student Results Report',
      subtitle: scopeParts.join('. ') + '.',
      headings: ['Student Name', 'Index Number', 'Course / Assessment', 'Result'],
      colWidths: [0.28, 0.22, 0.27, 0.23],
      rows
    });
  };
  document.getElementById('printBtn')?.addEventListener('click', printStudentReport);

  // ─── Programmes (admins create and manage; students only choose) ────────────
  const programmesModal = document.getElementById('programmesModal');
  const programmeListEl = document.getElementById('programmeList');
  const newProgrammeInput = document.getElementById('newProgrammeName');
  const toast = (text, type) => window.showToast && window.showToast(text, type);

  const renderProgrammeList = async () => {
    const [{ rows, available }, usage] = await Promise.all([
      PT.load(),
      window.supaDB.getProgrammeUsage()
    ]);
    programmeRows = rows;
    programmeNames = PT.unique(rows.map(r => r.name));
    if (!available) {
      programmeListEl.innerHTML = '<div class="empty-state">Programmes are not set up yet. Run database/programmes_migration.sql in Supabase.</div>';
      return;
    }
    programmeCounts = new Map((usage.data || []).map(u => [u.programme_id, {
      students: Number(u.students) || 0,
      assignments: Number(u.assignments) || 0
    }]));
    programmeListEl.innerHTML = rows.length ? rows.map(r => {
      const c = programmeCounts.get(r.id) || { students: 0, assignments: 0 };
      const n = c.students;
      const extra = c.assignments ? ` &bull; ${c.assignments} lecturer assignment${c.assignments === 1 ? '' : 's'}` : '';
      return `
        <div class="prog-row" data-id="${esc(r.id)}">
          <div><strong>${esc(r.name)}</strong><small>${n} student${n === 1 ? '' : 's'}${extra}</small></div>
          <div class="prog-actions">
            <button type="button" class="btn btn-sm btn-outline" data-act="rename">Rename</button>
            <button type="button" class="btn btn-sm btn-outline" data-act="delete" style="color:var(--danger);border-color:var(--danger);">Delete</button>
          </div>
        </div>`;
    }).join('') : '<div class="empty-state">No programmes yet. Add the first one above.</div>';
  };

  // The filter lists follow the programme list.
  const refreshProgrammes = async ({ reloadStudents = false } = {}) => {
    await renderProgrammeList();
    if (reloadStudents) await loadStudents(); else applyFiltersAndRender();
  };

  const programmesBtn = document.getElementById('programmesBtn');
  if (programmesBtn && canManageProgrammes && PT) {
    programmesBtn.hidden = false;
    programmesBtn.addEventListener('click', async () => {
      programmesModal.classList.add('active');
      programmeListEl.innerHTML = '<div class="empty-state">Loading programmes...</div>';
      await renderProgrammeList();
      newProgrammeInput.focus();
    });
    const closeProgrammes = () => programmesModal.classList.remove('active');
    document.getElementById('closeProgrammesModal').addEventListener('click', closeProgrammes);
    programmesModal.addEventListener('click', e => { if (e.target === programmesModal) closeProgrammes(); });

    const addProgramme = async () => {
      const name = PT.clean(newProgrammeInput.value);
      if (!name) return;
      const addBtn = document.getElementById('addProgrammeBtn');
      addBtn.disabled = true;
      const { error } = await window.supaDB.addProgramme(name);
      addBtn.disabled = false;
      if (error) return toast(error.message, 'error');
      newProgrammeInput.value = '';
      toast(`Programme "${name}" added.`, 'success');
      await refreshProgrammes();
    };
    document.getElementById('addProgrammeBtn').addEventListener('click', addProgramme);
    newProgrammeInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addProgramme(); } });

    programmeListEl.addEventListener('click', async e => {
      const btn = e.target.closest('[data-act]');
      const row = btn && btn.closest('.prog-row');
      if (!btn || !row) return;
      const id = row.dataset.id;
      const current = programmeRows.find(r => r.id === id);
      if (!current) return;

      if (btn.dataset.act === 'rename') {
        row.innerHTML = `
          <input type="text" class="admin-input" maxlength="120" value="${esc(current.name)}" aria-label="Programme name">
          <div class="prog-actions">
            <button type="button" class="btn btn-sm btn-primary" data-act="save-rename">Save</button>
            <button type="button" class="btn btn-sm btn-outline" data-act="cancel-rename">Cancel</button>
          </div>`;
        row.querySelector('input').focus();
      } else if (btn.dataset.act === 'cancel-rename') {
        renderProgrammeList();
      } else if (btn.dataset.act === 'save-rename') {
        const name = PT.clean(row.querySelector('input').value);
        if (!name || name === current.name) return renderProgrammeList();
        btn.disabled = true;
        const { error } = await window.supaDB.renameProgramme(id, name);
        if (error) { btn.disabled = false; return toast(error.message, 'error'); }
        toast('Programme renamed. Students in it were updated.', 'success');
        await refreshProgrammes({ reloadStudents: true });
      } else if (btn.dataset.act === 'delete') {
        // Inline confirmation (no browser pop-up, which can be blocked on phones).
        const c = programmeCounts.get(id) || { students: 0, assignments: 0 };
        const others = programmeRows.filter(r => r.id !== id);
        row.classList.add('prog-confirm');
        if (!c.students && !c.assignments) {
          row.innerHTML = `
            <p>Delete <strong>${esc(current.name)}</strong>? Nobody is using it.</p>
            <div class="prog-actions">
              <button type="button" class="btn btn-sm btn-primary" data-act="confirm-delete" style="background:var(--danger);border-color:var(--danger);">Yes, delete</button>
              <button type="button" class="btn btn-sm btn-outline" data-act="cancel-rename">Cancel</button>
            </div>`;
        } else {
          row.innerHTML = `
            <p><strong>${esc(current.name)}</strong> is used by ${c.students} student${c.students === 1 ? '' : 's'}${c.assignments ? ` and ${c.assignments} lecturer assignment${c.assignments === 1 ? '' : 's'}` : ''}. Choose where they should go before it is deleted:</p>
            <select class="admin-input" id="progMoveTo" aria-label="Move to programme">
              ${others.map(o => `<option value="${esc(o.id)}">Move to: ${esc(o.name)}</option>`).join('')}
              <option value="">${c.students ? 'Leave students without a programme' : 'Set assignments to General'}</option>
            </select>
            <div class="prog-actions">
              <button type="button" class="btn btn-sm btn-primary" data-act="confirm-delete" style="background:var(--danger);border-color:var(--danger);">Move &amp; delete</button>
              <button type="button" class="btn btn-sm btn-outline" data-act="cancel-rename">Cancel</button>
            </div>`;
        }
      } else if (btn.dataset.act === 'confirm-delete') {
        const moveSel = row.querySelector('#progMoveTo');
        const moveTo = moveSel && moveSel.value ? moveSel.value : null;
        const clear = Boolean(moveSel && !moveSel.value);
        btn.disabled = true;
        const { error } = await window.supaDB.deleteProgramme(id, { moveTo, clear });
        if (error) { btn.disabled = false; return toast(error.message, 'error'); }
        toast('Programme deleted.', 'success');
        await refreshProgrammes({ reloadStudents: true });
      }
    });
  }

  // Init
  loadStudents();
});
