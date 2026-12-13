<<<<<<< HEAD
// ============================================
// PREPTRACK - Admin User Management Logic
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  if (!window.supaDB || !window.supaAuth) return;

  // Protect route: Quick local check first (for performance), then verify with server
  const quickAdmin = (localStorage.getItem('preptrack_is_admin') || localStorage.getItem('ntc_is_admin')) === 'true';
  const quickRole = localStorage.getItem('preptrack_user_role');
  const quickLecturer = quickRole === 'lecturer' || localStorage.getItem('preptrack_is_lecturer') === 'true';
  if (!quickAdmin && !quickLecturer) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  let accessContext = await window.supaAuth.getUserAccessContext();
  if (!accessContext.user || accessContext.isBlocked || accessContext.isSuspended) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('login.html') : 'login.html');
    return;
  }

  const canManageStudents = accessContext.isSuperAdmin ||
    (accessContext.isAdmin && (window.hasAdminPermission ? window.hasAdminPermission('manage_students') : true)) ||
    accessContext.isLecturer;

  if (!canManageStudents) {
    alert('You do not have permission to view or manage students.');
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  const isScopedLecturer = Boolean(accessContext.isLecturer && !accessContext.isSuperAdmin);
  if (isScopedLecturer) {
    const titleEl = document.getElementById('manageStudentsTitle');
    const subEl = document.getElementById('manageStudentsSubtitle');
    if (titleEl) titleEl.textContent = 'My Course Students';
    if (subEl) subEl.textContent = 'Viewing students enrolled in your assigned courses. Select any student to inspect their course-scoped academic profile.';
  }

  let allStudents = [];
  let allResults = [];
  let allEnrollments = [];
  let allSubjects = [];
  let currentDisplayStudents = [];
  let activeEnrollmentStudent = null;

  // ─── Load Stats & Students ────────────────────────────────────────────────────
  const loadStudents = async () => {
    try {
      const [studentsRes, resultsRes, enrollRes, subjRes] = await Promise.all([
        window.supaDB.getAllStudents(),
        window.supaDB.getAllExamResults(),
        window.supaDB.getStudentCourseEnrollments(),
        window.supaDB.getSubjects()
      ]);

      if (studentsRes.error) { console.error(studentsRes.error); showError(); return; }

      allSubjects = Array.isArray(subjRes) ? subjRes : (subjRes?.data || []);
      allEnrollments = enrollRes.data || [];
      allResults = resultsRes.data || [];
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

      allStudents = profiles;
      populateAcademicFilters();
      applyFiltersAndRender();
    } catch (e) {
      console.error(e);
      showError();
    }
  };

  function populateAcademicFilters() {
    const courseSel = document.getElementById('filterCourseSelect');
    const progSel = document.getElementById('filterProgrammeSelect');
    const yearSel = document.getElementById('filterYearSelect');

    if (courseSel) {
      const availableSubjects = isScopedLecturer
        ? allSubjects.filter(s => (accessContext.assignedSubjectIds || []).includes(s.id))
        : allSubjects;
      const cur = courseSel.value;
      courseSel.innerHTML = '<option value="">All Courses</option>' +
        availableSubjects.map(s => `<option value="${s.id}" data-name="${(s.name || '').toLowerCase()}">${s.name}</option>`).join('');
      if (cur) courseSel.value = cur;
    }

    if (progSel) {
      const progs = Array.from(new Set([
        ...allStudents.map(s => s.programme),
        ...allEnrollments.map(e => e.programme)
      ].filter(Boolean)));
      const cur = progSel.value;
      progSel.innerHTML = '<option value="">All Programmes</option>' + progs.map(p => `<option value="${p}">${p}</option>`).join('');
      if (cur) progSel.value = cur;
    }

    if (yearSel) {
      const years = Array.from(new Set([
        ...allStudents.map(s => s.academic_year),
        ...allEnrollments.map(e => e.academic_year),
        '2025/2026'
      ].filter(Boolean)));
      const cur = yearSel.value;
      yearSel.innerHTML = '<option value="">All Academic Years</option>' + years.map(y => `<option value="${y}">${y}</option>`).join('');
      if (cur) yearSel.value = cur;
    }
  }

  function getFilteredStudents() {
    const courseVal = document.getElementById('filterCourseSelect')?.value || '';
    const progVal = document.getElementById('filterProgrammeSelect')?.value || '';
    const levelVal = document.getElementById('filterLevelSelect')?.value || '';
    const yearVal = document.getElementById('filterYearSelect')?.value || '';
    const searchQ = (document.getElementById('studentSearch')?.value || '').toLowerCase().trim();

    const selectedSubjObj = allSubjects.find(s => s.id === courseVal);
    const selectedCourseName = selectedSubjObj ? selectedSubjObj.name.trim().toLowerCase() : '';

    return allStudents.filter(st => {
      const stEnrollments = allEnrollments.filter(e => e.user_id === st.id);

      if (courseVal) {
        const hasEnroll = stEnrollments.some(e => String(e.subject_id) === String(courseVal));
        const legacyMatch = st.course && selectedCourseName && st.course.trim().toLowerCase() === selectedCourseName;
        if (!hasEnroll && !legacyMatch) return false;
      }
      if (progVal) {
        const match = st.programme === progVal || stEnrollments.some(e => e.programme === progVal);
        if (!match) return false;
      }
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

  ['filterCourseSelect', 'filterProgrammeSelect', 'filterLevelSelect', 'filterYearSelect'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', applyFiltersAndRender);
  });

  const showError = () => {
    document.getElementById('studentsTableBody').innerHTML =
      '<tr><td colspan="7" style="text-align:center;color:var(--danger);">Failed to load students. Make sure you have run the latest database.sql in Supabase.</td></tr>';
  };

  // ─── Render Table ─────────────────────────────────────────────────────────────
  const renderTable = (students, results) => {
    const tbody = document.getElementById('studentsTableBody');

    if (!students || students.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-light);">No students registered yet.</td></tr>';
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
      const school = student.school || '—';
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
          <td>${school}</td>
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
    document.getElementById('metaProgramme').value = student.programme || '';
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
      programme: document.getElementById('metaProgramme').value.trim() || null,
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
  document.getElementById('printBtn')?.addEventListener('click', () => {
    window.prepareDetailedPrint();
  });

  // ─── Prepare Detailed Print ───────────────────────────────────────────────────
  window.prepareDetailedPrint = () => {
    // We filter students that are currently visible
    const q = (document.getElementById('studentSearch')?.value || '').toLowerCase().trim();
    const filteredStudents = currentDisplayStudents.filter(student => {
      const n = (student.full_name || 'Unknown').toLowerCase();
      const e = (student.email || '').toLowerCase();
      return (!q || n.includes(q) || e.includes(q));
    });

    let tableRows = '';

    if (filteredStudents.length === 0) {
      tableRows = '<tr><td colspan="3" style="text-align:center;font-style:italic;">No students found.</td></tr>';
    } else {
      filteredStudents.forEach(student => {
        const name = student.full_name || student.email || 'Unknown';
        const results = student.userResults || [];

        if (results.length === 0) {
          tableRows += `
            <tr>
              <td>${name}</td>
              <td colspan="2" style="font-style:italic;color:#555;">No exams taken</td>
            </tr>`;
        } else {
          const sortedResults = [...results].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
          sortedResults.forEach(r => {
            tableRows += `
              <tr>
                <td>${name}</td>
                <td>${parseFloat(r.percentage).toFixed(1)}% (${r.score}/${r.total})</td>
                <td>${r.time_used || 'N/A'}</td>
              </tr>`;
          });
        }
      });
    }

    const printWindow = window.open('', '_blank', 'width=800,height=600');
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <title>Student Results Report</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 30px; background: white; color: black; }
          h1 { text-align: center; font-size: 22px; margin-bottom: 20px; }
          table { width: 100%; border-collapse: collapse; font-size: 14px; }
          th, td { border: 1px solid #000; padding: 8px 12px; text-align: left; }
          th { background: #f0f0f0; font-weight: bold; }
          tr:nth-child(even) { background: #fafafa; }
          @media print {
            body { margin: 15px; }
          }
        </style>
      </head>
      <body>
        <h1>Student Results Report</h1>
        <table>
          <thead>
            <tr>
              <th>Student Name</th>
              <th>Score</th>
              <th>Time Used</th>
            </tr>
          </thead>
          <tbody>
            ${tableRows}
          </tbody>
        </table>
      </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 300);
  };

  // Init
  loadStudents();
});
=======
// ============================================
// PREPTRACK - Admin User Management Logic
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  if (!window.supaDB || !window.supaAuth) return;

  // Protect route: Quick local check first (for performance), then verify with server
  const quickAdmin = (localStorage.getItem('preptrack_is_admin') || localStorage.getItem('ntc_is_admin')) === 'true';
  const quickRole = localStorage.getItem('preptrack_user_role');
  const quickLecturer = quickRole === 'lecturer' || localStorage.getItem('preptrack_is_lecturer') === 'true';
  if (!quickAdmin && !quickLecturer) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  let accessContext = await window.supaAuth.getUserAccessContext();
  if (!accessContext.user || accessContext.isBlocked || accessContext.isSuspended) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('login.html') : 'login.html');
    return;
  }

  const canManageStudents = accessContext.isSuperAdmin ||
    (accessContext.isAdmin && (window.hasAdminPermission ? window.hasAdminPermission('manage_students') : true)) ||
    accessContext.isLecturer;

  if (!canManageStudents) {
    alert('You do not have permission to view or manage students.');
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  const isScopedLecturer = Boolean(accessContext.isLecturer && !accessContext.isSuperAdmin);
  if (isScopedLecturer) {
    const titleEl = document.getElementById('manageStudentsTitle');
    const subEl = document.getElementById('manageStudentsSubtitle');
    if (titleEl) titleEl.textContent = 'My Course Students';
    if (subEl) subEl.textContent = 'Viewing students enrolled in your assigned courses. Select any student to inspect their course-scoped academic profile.';
  }

  let allStudents = [];
  let allResults = [];
  let allEnrollments = [];
  let allSubjects = [];
  let currentDisplayStudents = [];
  let activeEnrollmentStudent = null;

  // ─── Load Stats & Students ────────────────────────────────────────────────────
  const loadStudents = async () => {
    try {
      const [studentsRes, resultsRes, enrollRes, subjRes] = await Promise.all([
        window.supaDB.getAllStudents(),
        window.supaDB.getAllExamResults(),
        window.supaDB.getStudentCourseEnrollments(),
        window.supaDB.getSubjects()
      ]);

      if (studentsRes.error) { console.error(studentsRes.error); showError(); return; }

      allSubjects = Array.isArray(subjRes) ? subjRes : (subjRes?.data || []);
      allEnrollments = enrollRes.data || [];
      allResults = resultsRes.data || [];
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
      populateAcademicFilters();
      applyFiltersAndRender();
    } catch (e) {
      console.error(e);
      showError();
    }
  };

  function populateAcademicFilters() {
    const courseSel = document.getElementById('filterCourseSelect');
    const progSel = document.getElementById('filterProgrammeSelect');
    const yearSel = document.getElementById('filterYearSelect');

    if (courseSel) {
      const availableSubjects = isScopedLecturer
        ? allSubjects.filter(s => (accessContext.assignedSubjectIds || []).includes(s.id))
        : allSubjects;
      const cur = courseSel.value;
      courseSel.innerHTML = '<option value="">All Courses</option>' +
        availableSubjects.map(s => `<option value="${s.id}" data-name="${(s.name || '').toLowerCase()}">${s.name}</option>`).join('');
      if (cur) courseSel.value = cur;
    }

    if (progSel) {
      const progs = Array.from(new Set([
        ...allStudents.map(s => s.programme),
        ...allEnrollments.map(e => e.programme)
      ].filter(Boolean)));
      const cur = progSel.value;
      progSel.innerHTML = '<option value="">All Programmes</option>' + progs.map(p => `<option value="${p}">${p}</option>`).join('');
      if (cur) progSel.value = cur;
    }

    if (yearSel) {
      const years = Array.from(new Set([
        ...allStudents.map(s => s.academic_year),
        ...allEnrollments.map(e => e.academic_year),
        '2025/2026'
      ].filter(Boolean)));
      const cur = yearSel.value;
      yearSel.innerHTML = '<option value="">All Academic Years</option>' + years.map(y => `<option value="${y}">${y}</option>`).join('');
      if (cur) yearSel.value = cur;
    }
  }

  function getFilteredStudents() {
    const courseVal = document.getElementById('filterCourseSelect')?.value || '';
    const progVal = document.getElementById('filterProgrammeSelect')?.value || '';
    const levelVal = document.getElementById('filterLevelSelect')?.value || '';
    const yearVal = document.getElementById('filterYearSelect')?.value || '';
    const searchQ = (document.getElementById('studentSearch')?.value || '').toLowerCase().trim();

    const selectedSubjObj = allSubjects.find(s => s.id === courseVal);
    const selectedCourseName = selectedSubjObj ? selectedSubjObj.name.trim().toLowerCase() : '';

    return allStudents.filter(st => {
      const stEnrollments = allEnrollments.filter(e => e.user_id === st.id);

      if (courseVal) {
        const hasEnroll = stEnrollments.some(e => String(e.subject_id) === String(courseVal));
        const legacyMatch = st.course && selectedCourseName && st.course.trim().toLowerCase() === selectedCourseName;
        if (!hasEnroll && !legacyMatch) return false;
      }
      if (progVal) {
        const match = st.programme === progVal || stEnrollments.some(e => e.programme === progVal);
        if (!match) return false;
      }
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

  ['filterCourseSelect', 'filterProgrammeSelect', 'filterLevelSelect', 'filterYearSelect'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', applyFiltersAndRender);
  });

  const showError = () => {
    document.getElementById('studentsTableBody').innerHTML =
      '<tr><td colspan="7" style="text-align:center;color:var(--danger);">Failed to load students. Make sure you have run the latest database.sql in Supabase.</td></tr>';
  };

  // ─── Render Table ─────────────────────────────────────────────────────────────
  const renderTable = (students, results) => {
    const tbody = document.getElementById('studentsTableBody');

    if (!students || students.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-light);">No students registered yet.</td></tr>';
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
      const school = student.school || '—';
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
          <td>${school}</td>
          <td>${joined}</td>
          <td><strong>${examCount}</strong></td>
          <td style="color:${scoreColor};font-weight:600;">${avgScore}</td>
          <td>
            <div class="table-actions">
              <button class="btn-icon" title="View Centralized Academic Profile" onclick="window.viewStudentResults('${student.id}', '${name.replace(/'/g, "\\'")}', '${email}')">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              </button>
              ${(accessContext.isSuperAdmin || accessContext.isLecturer) ? `
                <button class="btn-icon" title="Teaching Assistant settings" aria-label="Teaching Assistant settings" style="font-weight:800;font-size:12px;" onclick="window.openTaModal('${student.id}')">TA</button>
              ` : ''}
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

  // Courses this user teaches that the student is enrolled in.
  window.openTaModal = (studentId) => {
    const student = allStudents.find(s => s.id === studentId);
    if (!student) return;
    const enrolled = new Set(allEnrollments.filter(e => e.user_id === studentId).map(e => String(e.subject_id)));
    const assigned = new Set((accessContext.assignedSubjectIds || []).map(String));
    const legacy = String(student.course || '').trim().toLowerCase();
    const courses = allSubjects.filter(s =>
      (accessContext.isSuperAdmin || assigned.has(String(s.id))) &&
      (enrolled.has(String(s.id)) || (legacy && s.name.trim().toLowerCase() === legacy)));
    window.showTaDialog(student, courses);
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
    document.getElementById('metaProgramme').value = student.programme || '';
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
      programme: document.getElementById('metaProgramme').value.trim() || null,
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
    const esc = window.escapePrintHtml;
    const rows = []; // shared by the printed table and the PDF

    currentDisplayStudents.forEach(student => {
      const name = student.full_name || student.email || 'Unknown';
      const index = student.index_number || 'N/A';
      const results = [...(student.userResults || [])]
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

      if (results.length === 0) {
        rows.push([name, index, 'No exams taken']);
        return;
      }
      results.forEach(r => {
        rows.push([name, index, `${parseFloat(r.percentage).toFixed(1)}% (${r.score}/${r.total})`, r.time_used || 'N/A']);
      });
    });

    if (rows.length === 0) rows.push(['No students found.']);

    // A short row stretches its last cell across the remaining columns.
    const tableRows = rows.map(row => `<tr>${row.map((cell, i) =>
      `<td${i === row.length - 1 && row.length < 4 ? ` colspan="${5 - row.length}"` : ''}>${esc(cell)}</td>`
    ).join('')}</tr>`).join('');

    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

    window.printReport({
      title: 'Student Results Report',
      pdf: () => window.reportPdf.table({
        title: 'Student Results Report',
        subtitle: `Generated ${date}. Students listed: ${currentDisplayStudents.length}.`,
        headings: ['Student Name', 'Index Number', 'Score', 'Time Used'],
        rows
      }),
      html: `
        <h1>Student Results Report</h1>
        <p>Generated ${date}. Students listed: ${currentDisplayStudents.length}.</p>
        <table>
          <thead><tr><th>Student Name</th><th>Index Number</th><th>Score</th><th>Time Used</th></tr></thead>
          <tbody>${tableRows}</tbody>
        </table>`,
      css: `
        #printRoot h1 { font-size: 18pt; text-align: center; margin: 0 0 4pt; color: #000; }
        #printRoot p { font-size: 10pt; text-align: center; margin: 0 0 12pt; color: #333; }
        #printRoot table { width: calc(100% - 2px); margin: 0 auto; table-layout: fixed; border-collapse: collapse; font-size: 11pt; }
        #printRoot th, #printRoot td { border: 1px solid #000; padding: 5pt 7pt; text-align: left; vertical-align: top; overflow-wrap: anywhere; color: #000; }
        #printRoot th { background: #eee; font-weight: 700; }
        #printRoot th:nth-child(1) { width: 36%; }
        #printRoot th:nth-child(2) { width: 24%; }
        #printRoot th:nth-child(3) { width: 24%; }
        #printRoot thead { display: table-header-group; }
        #printRoot tr { break-inside: avoid; }`
    });
  };
  document.getElementById('printBtn')?.addEventListener('click', printStudentReport);

  // Init
  loadStudents();
});
>>>>>>> aedbf24 (Add TA feature, PWA icons, and DB migrations)
