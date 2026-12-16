/**
 * js/lecturer-dashboard.js
 * Course-scoped Lecturer Dashboard rendered inside pages/dashboard.html
 * when authenticated user has role === 'lecturer'.
 * Never exposes institution-wide metrics outside assigned courses.
 */
(function () {
  'use strict';

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(d) {
    if (!d) return '—';
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return esc(d);
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  async function initLecturerDashboard() {
    const lecMain = document.getElementById('lecturerDashboardMain');
    const stuMain = document.getElementById('studentDashboardMain');
    if (!lecMain || !window.supaAuth || !window.supaDB) return false;

    const accessContext = await window.supaAuth.getUserAccessContext();
    if (!accessContext || !accessContext.isLecturer || accessContext.isSuperAdmin) {
      return false;
    }
    if ((localStorage.getItem('preptrack_view_mode') || localStorage.getItem('ntc_view_mode')) === 'student') {
      return false;
    }

    if (accessContext.isBlocked || accessContext.isSuspended) {
      await window.supaAuth.signOut();
      window.location.href = 'login.html';
      return true;
    }

    if (stuMain) stuMain.style.display = 'none';
    lecMain.style.display = 'block';
    lecMain.innerHTML = `<div style="padding:36px;text-align:center;color:var(--text-light);">Loading Lecturer Dashboard...</div>`;

    const effectiveLecturerId = accessContext.effectiveUserId || accessContext.user.id;
    const assignments = accessContext.assignedCourses || [];
    const assignedSubjectIds = new Set((accessContext.assignedSubjectIds || []).map(String));
    const assignedSubjectNames = new Set((accessContext.assignedSubjectNames || []).map(n => String(n).trim().toLowerCase()));

    const [enrollRes, studentsRes, sessRes, submsRes, assessRes, myTaRes] = await Promise.all([
      window.supaDB.getStudentCourseEnrollments(),
      window.supaDB.getAllStudents(),
      window.supaAttendance ? window.supaAttendance.getAttendanceSessions() : Promise.resolve({ data: [] }),
      window.supaAttendance ? window.supaAttendance.getAllAttendanceSubmissions() : Promise.resolve({ data: [] }),
      window.supaDB.getCourseAssessments(),
      window.getSupabaseClient().rpc('admin_list_course_assistants', { p_lecturer_id: effectiveLecturerId }).catch(() => ({ data: [] }))
    ]);
    let myTaGrants = (myTaRes && !myTaRes.error && Array.isArray(myTaRes.data)) ? myTaRes.data : [];

    const enrollments = (enrollRes.data || []).filter(e => assignedSubjectIds.has(String(e.subject_id)));
    const students = (studentsRes.data || []);
    const studentMap = {};
    students.forEach(s => { studentMap[String(s.id)] = s; });

    // Enrolled student IDs across assigned courses (including legacy profiles.course fallback)
    const enrolledByCourse = {};
    assignments.forEach(a => {
      const cId = String(a.subject_id);
      const cName = (a.subjects && a.subjects.name || '').trim().toLowerCase();
      const set = new Set();
      enrollments.filter(e => String(e.subject_id) === cId).forEach(e => set.add(String(e.user_id)));
      students.forEach(st => {
        if (st.course && cName && st.course.trim().toLowerCase() === cName) set.add(String(st.id));
      });
      enrolledByCourse[cId] = Array.from(set);
    });

    const sessions = (sessRes.data || []).filter(s =>
      (s.subject_id && assignedSubjectIds.has(String(s.subject_id))) ||
      (s.subject && assignedSubjectNames.has(String(s.subject).trim().toLowerCase()))
    );
    const sessionIds = new Set(sessions.map(s => String(s.id)));

    const submissions = (submsRes.data || []).filter(sub =>
      (sub.course_id && assignedSubjectIds.has(String(sub.course_id))) ||
      sessionIds.has(String(sub.session_id))
    );

    const assessments = (assessRes.data || []).filter(a =>
      assignedSubjectIds.has(String(a.subject_id)) ||
      assignedSubjectNames.has(String(a.subject_name || '').trim().toLowerCase())
    );

    // Fetch scores per course assessment
    const scoreResults = await Promise.all(assessments.map(a => window.supaDB.getAssessmentScores(a.id)));
    const scoresByAssessment = {};
    assessments.forEach((a, idx) => {
      scoresByAssessment[a.id] = (scoreResults[idx] && scoreResults[idx].data) || [];
    });

    const years = Array.from(new Set(assignments.map(a => a.academic_year).filter(Boolean)));
    const semesters = Array.from(new Set(assignments.map(a => a.semester).filter(Boolean)));

    const filterState = { courseId: 'all', year: 'all', semester: 'all' };

    function render() {
      const filteredAssignments = assignments.filter(a => {
        if (filterState.courseId !== 'all' && String(a.subject_id) !== String(filterState.courseId)) return false;
        if (filterState.year !== 'all' && a.academic_year !== filterState.year) return false;
        if (filterState.semester !== 'all' && a.semester !== filterState.semester) return false;
        return true;
      });

      const visibleSubjIds = new Set(filteredAssignments.map(a => String(a.subject_id)));
      const visibleSubjNames = new Set(filteredAssignments.map(a => (a.subjects && a.subjects.name || '').trim().toLowerCase()));

      const uniqueStudentIds = new Set();
      filteredAssignments.forEach(a => (enrolledByCourse[String(a.subject_id)] || []).forEach(id => uniqueStudentIds.add(id)));

      const visibleSessions = sessions.filter(s =>
        (s.subject_id && visibleSubjIds.has(String(s.subject_id))) ||
        (s.subject && visibleSubjNames.has(String(s.subject).trim().toLowerCase()))
      );
      const visibleSessIds = new Set(visibleSessions.map(s => String(s.id)));
      const visibleSubmissions = submissions.filter(sub =>
        (sub.course_id && visibleSubjIds.has(String(sub.course_id))) ||
        visibleSessIds.has(String(sub.session_id))
      );

      const presentCount = visibleSubmissions.filter(s => (s.attendance_status || (s.verification_status === 'rejected' ? 'absent' : 'present')) !== 'absent').length;
      const attRate = visibleSubmissions.length ? Math.round((presentCount / visibleSubmissions.length) * 100) : 0;

      const visibleAssessments = assessments.filter(a => {
        if (!visibleSubjIds.has(String(a.subject_id)) && !visibleSubjNames.has(String(a.subject_name || '').trim().toLowerCase())) return false;
        if (filterState.year !== 'all' && a.academic_year !== filterState.year) return false;
        if (filterState.semester !== 'all' && a.semester !== filterState.semester) return false;
        return true;
      });

      const todayStr = new Date().toISOString().split('T')[0];
      const upcomingAssessments = visibleAssessments.filter(a => !a.is_finalized && (!a.assessment_date || a.assessment_date >= todayStr));

      let totalExpectedScores = 0;
      let totalRecordedScores = 0;
      visibleAssessments.forEach(a => {
        const enrolledCnt = (enrolledByCourse[String(a.subject_id)] || []).length;
        totalExpectedScores += enrolledCnt;
        totalRecordedScores += (scoresByAssessment[a.id] || []).length;
      });
      const completionPct = totalExpectedScores ? Math.min(100, Math.round((totalRecordedScores / totalExpectedScores) * 100)) : 0;

      // Identify students requiring academic attention (< 75% attendance OR < 50% assessment avg)
      const attentionList = [];
      uniqueStudentIds.forEach(stId => {
        const st = studentMap[stId];
        if (!st) return;
        const stSubs = visibleSubmissions.filter(sub => String(sub.user_id) === stId);
        const stPres = stSubs.filter(sub => (sub.attendance_status || (sub.verification_status === 'rejected' ? 'absent' : 'present')) !== 'absent').length;
        const stAttPct = stSubs.length ? Math.round((stPres / stSubs.length) * 100) : null;

        const stScores = [];
        visibleAssessments.forEach(a => {
          const found = (scoresByAssessment[a.id] || []).find(sc => String(sc.student_id) === stId);
          if (found) stScores.push(Number(found.percentage || 0));
        });
        const stAvg = stScores.length ? Math.round((stScores.reduce((acc, v) => acc + v, 0) / stScores.length) * 10) / 10 : null;

        const reasons = [];
        if (stAttPct !== null && stAttPct < 75) reasons.push(`Low Attendance (${stAttPct}%)`);
        if (stAvg !== null && stAvg < 50) reasons.push(`Low Assessment Avg (${stAvg}%)`);
        if (reasons.length) {
          attentionList.push({ student: st, attPct: stAttPct, avgPct: stAvg, reasonText: reasons.join(' &bull; ') });
        }
      });

      const lecName = (accessContext.lecturerProfile && accessContext.lecturerProfile.full_name) || (accessContext.profile && accessContext.profile.full_name) || 'Lecturer';
      const staffId = (accessContext.lecturerProfile && accessContext.lecturerProfile.staff_id) || '';

      lecMain.innerHTML = `
        <header class="dash-header" style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px;">
          <div>
            <h1 class="dash-title">Welcome, ${esc(lecName)}</h1>
            <p class="dash-subtitle">${staffId ? `Staff ID: <strong>${esc(staffId)}</strong> &bull; ` : ''}Course-scoped Lecturer Overview (${filteredAssignments.length} assigned course assignment${filteredAssignments.length === 1 ? '' : 's'})</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-outline" id="lecViewAsStudentBtn">View as Student</button>
            <a href="admin-attendance.html" class="btn btn-outline">Mark Attendance</a>
            <a href="admin-exams.html" class="btn btn-primary">Manage Assessments</a>
          </div>
        </header>

        <!-- Scoped Filters -->
        <div class="admin-card" style="padding:12px 16px; margin-bottom:var(--space-lg); display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px;">
          <select id="lecFilterCourse" class="admin-input">
            <option value="all">All Assigned Courses</option>
            ${assignments.map(a => `<option value="${esc(a.subject_id)}" ${filterState.courseId === String(a.subject_id) ? 'selected' : ''}>${esc(a.subjects ? a.subjects.name : 'Course')}</option>`).join('')}
          </select>
          <select id="lecFilterYear" class="admin-input">
            <option value="all">All Academic Years</option>
            ${years.map(y => `<option value="${esc(y)}" ${filterState.year === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
          </select>
          <select id="lecFilterSem" class="admin-input">
            <option value="all">All Semesters</option>
            ${semesters.map(s => `<option value="${esc(s)}" ${filterState.semester === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
          </select>
        </div>

        <!-- KPIs -->
        <section class="dash-kpis" style="grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));">
          <div class="dash-kpi-card">
            <span class="dash-kpi-label">Assigned Courses</span>
            <div class="dash-kpi-value">${new Set(filteredAssignments.map(a => a.subject_id)).size}</div>
          </div>
          <div class="dash-kpi-card">
            <span class="dash-kpi-label">Assigned Students</span>
            <div class="dash-kpi-value">${uniqueStudentIds.size}</div>
          </div>
          <div class="dash-kpi-card">
            <span class="dash-kpi-label">Attendance Rate</span>
            <div class="dash-kpi-value">${visibleSubmissions.length ? attRate + '%' : 'N/A'}</div>
          </div>
          <div class="dash-kpi-card">
            <span class="dash-kpi-label">Assessment Completion</span>
            <div class="dash-kpi-value">${completionPct}%</div>
          </div>
          <div class="dash-kpi-card">
            <span class="dash-kpi-label">Open / Upcoming Assessments</span>
            <div class="dash-kpi-value">${upcomingAssessments.length}</div>
          </div>
        </section>

        <div class="dash-grid" style="margin-top:var(--space-lg);">
          <!-- Assigned Courses Summary -->
          <div class="widget dash-card" style="grid-column:1 / -1;">
            <div class="widget-header">
              <h3 class="widget-title">Assigned Courses &amp; Summary</h3>
              <a href="admin-users.html" class="widget-action">View My Students &rarr;</a>
            </div>
            <div class="widget-body" style="overflow-x:auto;">
              ${filteredAssignments.length === 0 ? '<p style="color:var(--text-light);">No courses assigned under these filters. Contact Super Admin for course allocation.</p>' : `
              <table class="admin-table">
                <thead><tr><th>Course</th><th>Programme &amp; Level</th><th>Term</th><th>Enrolled Students</th><th>Sessions</th><th>Assessments</th></tr></thead>
                <tbody>
                  ${filteredAssignments.map(a => {
                    const cName = a.subjects ? a.subjects.name : 'Course';
                    const stuCount = (enrolledByCourse[String(a.subject_id)] || []).length;
                    const sessCnt = visibleSessions.filter(s => String(s.subject_id) === String(a.subject_id) || (s.subject || '').trim().toLowerCase() === cName.trim().toLowerCase()).length;
                    const assCnt = visibleAssessments.filter(x => String(x.subject_id) === String(a.subject_id)).length;
                    return `
                      <tr>
                        <td><strong>${esc(cName)}</strong></td>
                        <td>${esc(a.programme || 'General')} (${esc(a.academic_level || 'All Levels')})</td>
                        <td>${esc(a.semester)} ${esc(a.academic_year)}</td>
                        <td><strong>${stuCount}</strong></td>
                        <td>${sessCnt}</td>
                        <td>${assCnt}</td>
                      </tr>`;
                  }).join('')}
                </tbody>
              </table>`}
            </div>
          </div>

          <!-- Recent Attendance Sessions -->
          <div class="widget dash-card">
            <div class="widget-header">
              <h3 class="widget-title">Recent Attendance Sessions</h3>
              <a href="admin-attendance.html" class="widget-action">Open Attendance</a>
            </div>
            <div class="widget-body">
              ${visibleSessions.length === 0 ? '<p style="color:var(--text-light);">No sessions held for your courses yet.</p>' : `
              <div style="display:flex;flex-direction:column;gap:8px;">
                ${visibleSessions.slice(0, 6).map(s => `
                  <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px;">
                    <div><strong>${esc(s.title)}</strong><div style="font-size:11px;color:var(--text-light);">${esc(s.subject || '')} &bull; ${formatDate(s.session_date)}</div></div>
                    <span class="badge ${s.status === 'active' ? 'badge-success' : 'badge-secondary'}">${esc(s.status || 'scheduled')}</span>
                  </div>`).join('')}
              </div>`}
            </div>
          </div>

          <!-- Upcoming & Active Assessments -->
          <div class="widget dash-card">
            <div class="widget-header">
              <h3 class="widget-title">Course Assessments</h3>
              <a href="admin-exams.html" class="widget-action">Enter Marks</a>
            </div>
            <div class="widget-body">
              ${visibleAssessments.length === 0 ? '<p style="color:var(--text-light);">No assessments created for your courses yet.</p>' : `
              <div style="display:flex;flex-direction:column;gap:8px;">
                ${visibleAssessments.slice(0, 6).map(a => {
                  const recCount = (scoresByAssessment[a.id] || []).length;
                  const expCount = (enrolledByCourse[String(a.subject_id)] || []).length;
                  return `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px;">
                      <div><strong>${esc(a.title)}</strong><div style="font-size:11px;color:var(--text-light);">${esc(a.subject_name)} &bull; ${formatDate(a.assessment_date)} &bull; Graded ${recCount}/${expCount}</div></div>
                      <span class="badge ${a.is_finalized ? 'badge-warning' : (a.is_published ? 'badge-success' : 'badge-secondary')}">${a.is_finalized ? 'Locked' : (a.is_published ? 'Published' : 'Draft')}</span>
                    </div>`;
                }).join('')}
              </div>`}
            </div>
          </div>

          <!-- Students Requiring Academic Attention -->
          <div class="widget dash-card" style="grid-column:1 / -1;">
            <div class="widget-header">
              <h3 class="widget-title">Students Requiring Academic Attention</h3>
              <a href="admin-users.html" class="widget-action">Inspect Profiles</a>
            </div>
            <div class="widget-body" style="overflow-x:auto;">
              ${attentionList.length === 0 ? '<p style="color:var(--success);font-weight:600;">All enrolled students in your courses are currently meeting attendance (&ge;75%) and performance (&ge;50%) benchmarks.</p>' : `
              <table class="admin-table">
                <thead><tr><th>Student</th><th>Index No.</th><th>Attendance</th><th>Assessment Avg</th><th>Flagged Reason</th></tr></thead>
                <tbody>
                  ${attentionList.map(item => `
                    <tr>
                      <td><strong>${esc(item.student.full_name || 'Student')}</strong><div style="font-size:11px;color:var(--text-light);">${esc(item.student.email || '')}</div></td>
                      <td>${esc(item.student.index_number || 'N/A')}</td>
                      <td>${item.attPct !== null ? item.attPct + '%' : '—'}</td>
                      <td>${item.avgPct !== null ? item.avgPct + '%' : '—'}</td>
                      <td style="color:var(--danger);font-weight:600;font-size:12px;">${item.reasonText}</td>
                    </tr>`).join('')}
                </tbody>
              </table>`}
            </div>
          </div>

          <!-- My Teaching Assistants -->
          <div class="widget dash-card" style="grid-column:1 / -1;">
            <div class="widget-header">
              <h3 class="widget-title">My Teaching Assistants (${myTaGrants.length})</h3>
              <button type="button" class="btn btn-sm btn-primary" id="lecAddTaBtn">+ Add TA</button>
            </div>
            <div class="widget-body" id="lecTaListBody">
              ${myTaGrants.length === 0
                ? '<p style="color:var(--text-light);font-size:13px;">You have not assigned any Teaching Assistants yet. Click <strong>+ Add TA</strong> to search a student, choose your course(s), and allow specific permissions.</p>'
                : myTaGrants.map(g => {
                    const pChips = [
                      g.can_view_students !== false ? 'Students' : '',
                      g.can_take_attendance ? 'Attendance' : '',
                      g.can_edit_results ? 'Edit Results' : (g.can_view_results !== false ? 'View Results' : ''),
                      g.can_post_materials ? 'Materials' : ''
                    ].filter(Boolean).map(c => `<span class="ta-chip">${esc(c)}</span>`).join('');
                    return `
                      <div class="ta-row" style="padding:10px 0;">
                        <div class="ta-who">
                          <strong>${esc(g.full_name || g.email || 'Student')}</strong>
                          <span>${esc([g.subject_name || 'Course', g.index_number || g.email].filter(Boolean).join(' · '))}</span>
                          <div class="ta-chips">${pChips}</div>
                        </div>
                        <div class="ta-actions">
                          <button type="button" class="btn btn-sm btn-outline lec-edit-ta-btn" data-student-id="${esc(g.student_id)}">Edit Permissions</button>
                          <button type="button" class="btn btn-sm btn-outline ta-danger lec-remove-ta-btn" data-student-id="${esc(g.student_id)}" data-subject-id="${esc(g.subject_id)}">Remove</button>
                        </div>
                      </div>`;
                  }).join('')}
            </div>
          </div>
        </div>
      `;

      const lecCourseOptionsMap = new Map();
      assignments.forEach(a => {
        if (!a.subject_id) return;
        const cId = String(a.subject_id);
        const item = lecCourseOptionsMap.get(cId) || {
          id: cId,
          name: a.subjects ? a.subjects.name : 'Course',
          code: a.subjects ? (a.subjects.course_code || '') : '',
          terms: []
        };
        const term = [a.programme, a.academic_level].filter(Boolean).join(' · ');
        if (term && !item.terms.includes(term)) item.terms.push(term);
        lecCourseOptionsMap.set(cId, item);
      });
      const selfLecturerPayload = {
        user_id: effectiveLecturerId,
        full_name: lecName,
        staff_id: staffId,
        title: (accessContext.lecturerProfile && accessContext.lecturerProfile.title) || '',
        courses: [...lecCourseOptionsMap.values()]
      };
      const reloadMyTas = async () => {
        const res = await window.getSupabaseClient().rpc('admin_list_course_assistants', { p_lecturer_id: effectiveLecturerId });
        if (!res.error && Array.isArray(res.data)) myTaGrants = res.data;
        render();
      };
      document.getElementById('lecAddTaBtn')?.addEventListener('click', () => {
        if (!window.openAdminPromoteStudentToTaModal) return;
        window.openAdminPromoteStudentToTaModal(null, {
          preselectedLecturer: selfLecturerPayload,
          isLecturerSelf: !accessContext.isAdminPreview,
          onSaved: reloadMyTas
        });
      });
      document.querySelectorAll('.lec-edit-ta-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const g = myTaGrants.find(x => String(x.student_id) === String(btn.dataset.studentId));
          if (!g || !window.openAdminPromoteStudentToTaModal) return;
          window.openAdminPromoteStudentToTaModal({
            id: g.student_id,
            full_name: g.full_name,
            email: g.email,
            index_number: g.index_number
          }, {
            preselectedLecturer: selfLecturerPayload,
            isLecturerSelf: !accessContext.isAdminPreview,
            onSaved: reloadMyTas
          });
        });
      });
      document.querySelectorAll('.lec-remove-ta-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!confirm('Remove TA access for this course?')) return;
          btn.disabled = true;
          const { error } = await window.getSupabaseClient().rpc('remove_course_assistant', {
            p_student_id: btn.dataset.studentId,
            p_subject_id: btn.dataset.subjectId
          });
          if (error) {
            window.showToast?.(error.message, 'error');
            btn.disabled = false;
            return;
          }
          window.showToast?.('TA access removed.', 'success');
          await reloadMyTas();
        });
      });

      document.getElementById('lecFilterCourse').onchange = (e) => { filterState.courseId = e.target.value; render(); };
      document.getElementById('lecFilterYear').onchange = (e) => { filterState.year = e.target.value; render(); };
      document.getElementById('lecFilterSem').onchange = (e) => { filterState.semester = e.target.value; render(); };
      const viewAsStudentBtn = document.getElementById('lecViewAsStudentBtn');
      if (viewAsStudentBtn) {
        viewAsStudentBtn.onclick = () => {
          localStorage.setItem('preptrack_view_mode', 'student');
          localStorage.setItem('ntc_view_mode', 'student');
          window.location.reload();
        };
      }
    }

    render();
    return true;
  }

  window.initLecturerDashboard = initLecturerDashboard;
})();
