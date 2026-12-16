/**
 * js/academic-profile.js
 * Centralized Student Academic Profile renderer shared across:
 *   - Manage Students modal (Super Admin & Course Lecturers)
 *   - Student Profile page (Student's own academic record)
 */
(function () {
  'use strict';

  function esc(str) {
    if (str === null || str === undefined) return '';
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
    if (Number.isNaN(dt.getTime())) return esc(String(d));
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatAssessmentType(t) {
    const labels = {
      class_test: 'Class Test',
      quiz: 'Quiz',
      assignment: 'Assignment',
      practical: 'Practical',
      mid_semester: 'Mid-Semester',
      exam: 'Examination',
      online_exam: 'Online MCQ Exam'
    };
    return labels[t] || (t ? String(t).replace(/_/g, ' ') : 'Assessment');
  }

  function getGradeInfo(pct) {
    if (pct === null || pct === undefined || Number.isNaN(Number(pct))) {
      return { grade: '—', badge: 'badge-secondary' };
    }
    if (window.PrepTrackGrade) {
      return {
        grade: window.PrepTrackGrade.getGrade(Number(pct)),
        badge: window.PrepTrackGrade.getGradeBadgeClass(Number(pct))
      };
    }
    const n = Number(pct);
    let g = 'F9';
    if (n >= 80) g = 'A1';
    else if (n >= 70) g = 'B2';
    else if (n >= 65) g = 'B3';
    else if (n >= 60) g = 'C4';
    else if (n >= 55) g = 'C5';
    else if (n >= 50) g = 'C6';
    else if (n >= 45) g = 'D7';
    else if (n >= 40) g = 'E8';
    const badge = n >= 70 ? 'badge-success' : (n >= 50 ? 'badge-warning' : 'badge-danger');
    return { grade: g, badge };
  }

  async function fetchAcademicBundle(student, options = {}) {
    const studentId = student.id || student.user_id;
    const accessContext = options.accessContext || {};
    const isOwnProfile = Boolean(options.isOwnProfile);
    const restrictToLecturerCourses = Boolean((accessContext.isLecturer || accessContext.isTA) && !accessContext.isSuperAdmin && !isOwnProfile);

    const allowedSubjectIds = new Set((accessContext.assignedSubjectIds || []).map(String));
    const allowedSubjectNames = new Set((accessContext.assignedSubjectNames || []).map(n => String(n).trim().toLowerCase()));

    function isCourseAllowed(subjectId, subjectName) {
      if (!restrictToLecturerCourses) return true;
      if (subjectId && allowedSubjectIds.has(String(subjectId))) return true;
      if (subjectName && allowedSubjectNames.has(String(subjectName).trim().toLowerCase())) return true;
      return false;
    }

    const [enrollRes, attRes, scoresRes, examHist, subjectsRes, namesList] = await Promise.all([
      window.supaDB && window.supaDB.getStudentCourseEnrollments
        ? window.supaDB.getStudentCourseEnrollments({ userId: studentId })
        : Promise.resolve({ data: [] }),
      window.supaAttendance && window.supaAttendance.getStudentAttendanceHistory
        ? window.supaAttendance.getStudentAttendanceHistory(studentId)
        : Promise.resolve({ data: [] }),
      window.supaDB && window.supaDB.getStudentAssessmentScores
        ? window.supaDB.getStudentAssessmentScores(studentId)
        : Promise.resolve({ data: [] }),
      window.supaDB && window.supaDB.getExamHistory
        ? window.supaDB.getExamHistory(studentId)
        : Promise.resolve([]),
      window.supaDB && window.supaDB.getSubjects
        ? window.supaDB.getSubjects()
        : Promise.resolve({ data: [] }),
      window.supaDB && window.supaDB.getPublicDisplayNames
        ? window.supaDB.getPublicDisplayNames()
        : Promise.resolve([])
    ]);

    const nameMap = {};
    (Array.isArray(namesList) ? namesList : []).forEach(p => {
      if (p && p.id) nameMap[p.id] = p.full_name;
    });

    const subjectsList = Array.isArray(subjectsRes) ? subjectsRes : (subjectsRes?.data || []);
    const subjectsMap = {};
    subjectsList.forEach(s => {
      subjectsMap[s.id] = s;
    });

    // Normalize enrollments
    let enrollments = (enrollRes.data || []).map(e => {
      const subj = e.subjects || subjectsMap[e.subject_id] || {};
      return {
        id: e.id,
        subject_id: e.subject_id,
        course_name: subj.name || 'Course',
        course_code: subj.course_code || '',
        academic_year: e.academic_year || student.academic_year || '2025/2026',
        semester: e.semester || student.semester || 'Semester 1',
        programme: e.programme || subj.programme || student.programme || '',
        academic_level: e.academic_level || subj.academic_level || student.academic_level || '',
        enrollment_status: e.enrollment_status || 'active'
      };
    });

    if (enrollments.length === 0 && student.course) {
      const matched = subjectsList.find(s => String(s.name).trim().toLowerCase() === String(student.course).trim().toLowerCase());
      enrollments.push({
        id: 'legacy-course',
        subject_id: matched ? matched.id : null,
        course_name: student.course,
        course_code: matched ? (matched.course_code || '') : '',
        academic_year: student.academic_year || '2025/2026',
        semester: student.semester || 'Semester 1',
        programme: student.programme || '',
        academic_level: student.academic_level || '',
        enrollment_status: 'active'
      });
    }

    enrollments = enrollments.filter(e => isCourseAllowed(e.subject_id, e.course_name));

    // Normalize attendance records
    const attendance = (attRes.data || []).map(row => {
      const sess = row.attendance_sessions || {};
      const status = row.attendance_status || (row.verification_status === 'rejected' ? 'absent' : 'present');
      return {
        id: row.id,
        session_id: row.session_id,
        title: sess.title || 'Attendance Session',
        subject_id: row.course_id || sess.subject_id || null,
        course_name: sess.subject || 'General',
        session_date: sess.session_date || row.submitted_at,
        academic_year: sess.academic_year || student.academic_year || '2025/2026',
        semester: sess.semester || student.semester || 'Semester 1',
        lecturer_id: sess.lecturer_id || row.marked_by || null,
        lecturer_name: nameMap[sess.lecturer_id || row.marked_by] || 'Course Lecturer',
        status,
        notes: row.notes || ''
      };
    }).filter(a => isCourseAllowed(a.subject_id, a.course_name));

    // Normalize course assessments + scores
    const courseAssessments = (scoresRes.data || []).map(sc => {
      const a = sc.course_assessments || {};
      const pct = sc.percentage !== null && sc.percentage !== undefined
        ? Number(sc.percentage)
        : (a.max_marks ? Math.round((Number(sc.marks_obtained) / Number(a.max_marks)) * 1000) / 10 : 0);
      return {
        id: sc.id,
        source: 'course_assessment',
        assessment_id: a.id || sc.assessment_id,
        title: a.title || 'Course Assessment',
        subject_id: a.subject_id || null,
        course_name: a.subject_name || 'Course',
        assessment_type: a.assessment_type || 'class_test',
        marks_obtained: Number(sc.marks_obtained),
        max_marks: Number(a.max_marks || 100),
        percentage: pct,
        grade: sc.grade || getGradeInfo(pct).grade,
        lecturer_id: a.lecturer_id || sc.recorded_by || null,
        lecturer_name: nameMap[a.lecturer_id || sc.recorded_by] || 'Course Lecturer',
        lecturer_comment: sc.lecturer_comment || '',
        academic_year: a.academic_year || '2025/2026',
        semester: a.semester || 'Semester 1',
        assessment_date: a.assessment_date || sc.updated_at,
        is_published: Boolean(a.is_published),
        is_finalized: Boolean(a.is_finalized || sc.is_finalized)
      };
    }).filter(item => {
      if (!isCourseAllowed(item.subject_id, item.course_name)) return false;
      if (isOwnProfile && !item.is_published) return false;
      return true;
    });

    // Normalize MCQ exam_results
    const onlineExams = (Array.isArray(examHist) ? examHist : []).map(r => {
      const total = Number(r.total || 100);
      const score = Number(r.score || 0);
      const pct = r.percentage !== null && r.percentage !== undefined ? Number(r.percentage) : (total ? Math.round((score / total) * 100) : 0);
      return {
        id: r.id || ('exam_' + r.date),
        source: 'exam_result',
        title: r.title || r.subject || 'PrepTrack Exam',
        subject_id: null,
        course_name: r.subject || 'General',
        assessment_type: 'exam',
        marks_obtained: score,
        max_marks: total,
        percentage: pct,
        grade: getGradeInfo(pct).grade,
        lecturer_id: null,
        lecturer_name: 'PrepTrack Exam Engine',
        lecturer_comment: r.timeUsed ? `Completed in ${r.timeUsed}` : '',
        academic_year: student.academic_year || '2025/2026',
        semester: student.semester || 'Semester 1',
        assessment_date: r.date,
        is_published: true,
        is_finalized: true
      };
    }).filter(item => isCourseAllowed(item.subject_id, item.course_name));

    return {
      student,
      enrollments,
      attendance,
      assessments: [...courseAssessments, ...onlineExams].sort((a, b) => new Date(b.assessment_date || 0) - new Date(a.assessment_date || 0)),
      restrictToLecturerCourses
    };
  }

  async function render(container, options = {}) {
    if (!container || !options.student) return;
    container.innerHTML = `<div style="padding:28px; text-align:center; color:var(--text-muted);">Loading centralized academic record...</div>`;

    try {
      const bundle = await fetchAcademicBundle(options.student, options);
      const state = {
        year: 'all',
        semester: 'all',
        course: 'all',
        lecturer: 'all',
        assessmentType: 'all',
        activeTab: 'assessments'
      };

      const years = Array.from(new Set([
        ...bundle.enrollments.map(e => e.academic_year),
        ...bundle.attendance.map(a => a.academic_year),
        ...bundle.assessments.map(a => a.academic_year)
      ].filter(Boolean)));

      const semesters = Array.from(new Set([
        ...bundle.enrollments.map(e => e.semester),
        ...bundle.attendance.map(a => a.semester),
        ...bundle.assessments.map(a => a.semester)
      ].filter(Boolean)));

      const courses = Array.from(new Set([
        ...bundle.enrollments.map(e => e.course_name),
        ...bundle.attendance.map(a => a.course_name),
        ...bundle.assessments.map(a => a.course_name)
      ].filter(Boolean)));

      const lecturers = Array.from(new Set([
        ...bundle.attendance.map(a => a.lecturer_name),
        ...bundle.assessments.map(a => a.lecturer_name)
      ].filter(Boolean)));

      function matchesFilters(item, includeType) {
        if (state.year !== 'all' && item.academic_year !== state.year) return false;
        if (state.semester !== 'all' && item.semester !== state.semester) return false;
        if (state.course !== 'all' && item.course_name !== state.course) return false;
        if (state.lecturer !== 'all' && item.lecturer_name !== state.lecturer) return false;
        if (includeType && state.assessmentType !== 'all' && item.assessment_type !== state.assessmentType) return false;
        return true;
      }

      function draw() {
        const filteredAttendance = bundle.attendance.filter(a => matchesFilters(a, false));
        const filteredAssessments = bundle.assessments.filter(a => matchesFilters(a, true));
        const filteredEnrollments = bundle.enrollments.filter(e => {
          if (state.year !== 'all' && e.academic_year !== state.year) return false;
          if (state.semester !== 'all' && e.semester !== state.semester) return false;
          if (state.course !== 'all' && e.course_name !== state.course) return false;
          return true;
        });

        const presentCount = filteredAttendance.filter(a => a.status === 'present').length;
        const lateCount = filteredAttendance.filter(a => a.status === 'late').length;
        const absentCount = filteredAttendance.filter(a => a.status === 'absent').length;
        const attTotal = filteredAttendance.length;
        const attPct = attTotal ? Math.round(((presentCount + lateCount) / attTotal) * 100) : 0;

        const avgPct = filteredAssessments.length
          ? Math.round((filteredAssessments.reduce((s, r) => s + Number(r.percentage || 0), 0) / filteredAssessments.length) * 10) / 10
          : null;
        const overallGrade = getGradeInfo(avgPct);
        const totalMarksObtained = filteredAssessments.reduce((s, r) => s + Number(r.marks_obtained || 0), 0);
        const totalMaxMarks = filteredAssessments.reduce((s, r) => s + Number(r.max_marks || 0), 0);

        const s = bundle.student;

        container.innerHTML = `
          <div class="pt-acad-profile" style="display:flex; flex-direction:column; gap:16px;">
            <div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:12px; padding:14px 16px; border-radius:10px; background:var(--bg-secondary, rgba(15,23,42,0.03)); border:1px solid var(--border-color);">
              <div>
                <div style="font-size:17px; font-weight:700;">${esc(s.full_name || 'Student')}</div>
                <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">
                  ${esc(s.email || '')} &bull; Index: <strong>${esc(s.index_number || 'N/A')}</strong>
                  ${s.programme ? ` &bull; ${esc(s.programme)}` : ''}
                  ${s.academic_level ? ` (${esc(s.academic_level)})` : ''}
                </div>
              </div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; align-self:center;">
                ${bundle.restrictToLecturerCourses ? `<span class="badge badge-primary">Scoped to Your Assigned Courses</span>` : `<span class="badge badge-success">Centralized Academic Record</span>`}
                ${typeof window.printReportTable === 'function' ? `<button type="button" class="btn btn-sm btn-outline pt-print-profile-btn">Print Results</button>` : ''}
              </div>
            </div>

            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(145px, 1fr)); gap:10px;">
              <select class="form-control pt-filter-year" aria-label="Academic Year">
                <option value="all">All Academic Years</option>
                ${years.map(y => `<option value="${esc(y)}" ${state.year === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
              </select>
              <select class="form-control pt-filter-sem" aria-label="Semester">
                <option value="all">All Semesters</option>
                ${semesters.map(sem => `<option value="${esc(sem)}" ${state.semester === sem ? 'selected' : ''}>${esc(sem)}</option>`).join('')}
              </select>
              <select class="form-control pt-filter-course" aria-label="Course">
                <option value="all">All Courses (${courses.length})</option>
                ${courses.map(c => `<option value="${esc(c)}" ${state.course === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              </select>
              <select class="form-control pt-filter-lecturer" aria-label="Lecturer">
                <option value="all">All Lecturers</option>
                ${lecturers.map(l => `<option value="${esc(l)}" ${state.lecturer === l ? 'selected' : ''}>${esc(l)}</option>`).join('')}
              </select>
              <select class="form-control pt-filter-type" aria-label="Assessment Type">
                <option value="all">All Assessment Types</option>
                <option value="class_test" ${state.assessmentType === 'class_test' ? 'selected' : ''}>Class Tests</option>
                <option value="quiz" ${state.assessmentType === 'quiz' ? 'selected' : ''}>Quizzes</option>
                <option value="assignment" ${state.assessmentType === 'assignment' ? 'selected' : ''}>Assignments</option>
                <option value="practical" ${state.assessmentType === 'practical' ? 'selected' : ''}>Practical Assessments</option>
                <option value="mid_semester" ${state.assessmentType === 'mid_semester' ? 'selected' : ''}>Mid-Semester</option>
                <option value="exam" ${state.assessmentType === 'exam' ? 'selected' : ''}>Examinations</option>
              </select>
            </div>

            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:12px;">
              <div style="padding:12px 14px; border:1px solid var(--border-color); border-radius:10px;">
                <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:600;">Attendance Rate</div>
                <div style="font-size:22px; font-weight:800; color:${attPct >= 75 ? 'var(--success, #16a34a)' : (attTotal ? 'var(--warning, #d97706)' : 'var(--text-muted)')};">${attTotal ? attPct + '%' : 'N/A'}</div>
                <div style="font-size:11px; color:var(--text-muted);">Present: ${presentCount} &bull; Late: ${lateCount} &bull; Absent: ${absentCount}</div>
              </div>
              <div style="padding:12px 14px; border:1px solid var(--border-color); border-radius:10px;">
                <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:600;">Average Performance</div>
                <div style="font-size:22px; font-weight:800;">${avgPct !== null ? avgPct + '%' : 'N/A'}</div>
                <div style="font-size:11px; color:var(--text-muted);">Grade: <span class="badge ${overallGrade.badge}">${esc(overallGrade.grade)}</span></div>
              </div>
              <div style="padding:12px 14px; border:1px solid var(--border-color); border-radius:10px;">
                <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:600;">Total Marks</div>
                <div style="font-size:22px; font-weight:800;">${totalMaxMarks ? `${totalMarksObtained} / ${totalMaxMarks}` : '0'}</div>
                <div style="font-size:11px; color:var(--text-muted);">${filteredAssessments.length} recorded assessments</div>
              </div>
              <div style="padding:12px 14px; border:1px solid var(--border-color); border-radius:10px;">
                <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:600;">Enrolled Courses</div>
                <div style="font-size:22px; font-weight:800;">${filteredEnrollments.length}</div>
                <div style="font-size:11px; color:var(--text-muted);">Active registrations</div>
              </div>
            </div>

            <div style="display:flex; gap:8px; flex-wrap:wrap; border-bottom:1px solid var(--border-color); padding-bottom:8px;">
              <button type="button" class="btn btn-sm ${state.activeTab === 'assessments' ? 'btn-primary' : 'btn-outline'} pt-tab-btn" data-tab="assessments">Assessments & Grades (${filteredAssessments.length})</button>
              <button type="button" class="btn btn-sm ${state.activeTab === 'attendance' ? 'btn-primary' : 'btn-outline'} pt-tab-btn" data-tab="attendance">Attendance History (${filteredAttendance.length})</button>
              <button type="button" class="btn btn-sm ${state.activeTab === 'courses' ? 'btn-primary' : 'btn-outline'} pt-tab-btn" data-tab="courses">Courses & Progress (${filteredEnrollments.length})</button>
            </div>

            ${state.activeTab === 'assessments' ? `
              <div style="overflow-x:auto;">
                ${filteredAssessments.length === 0 ? `<div style="padding:20px; text-align:center; color:var(--text-muted);">No assessment records match the current filters.</div>` : `
                <table class="data-table" style="width:100%; border-collapse:collapse;">
                  <thead>
                    <tr>
                      <th>Assessment</th>
                      <th>Course</th>
                      <th>Type</th>
                      <th>Score</th>
                      <th>Grade</th>
                      <th>Lecturer & Feedback</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filteredAssessments.map(a => {
                      const gi = getGradeInfo(a.percentage);
                      return `
                        <tr>
                          <td>
                            <strong>${esc(a.title)}</strong>
                            <div style="font-size:11px; color:var(--text-muted);">${esc(a.academic_year)} &bull; ${esc(a.semester)}</div>
                          </td>
                          <td>${esc(a.course_name)}</td>
                          <td><span class="badge badge-secondary">${esc(formatAssessmentType(a.assessment_type))}</span></td>
                          <td><strong>${a.marks_obtained} / ${a.max_marks}</strong> (${a.percentage}%)</td>
                          <td><span class="badge ${gi.badge}">${esc(a.grade || gi.grade)}</span> ${a.is_finalized ? '<span title="Finalized" style="font-size:11px;color:var(--success);">&#x1F512;</span>' : ''}</td>
                          <td>
                            <div style="font-size:12px; font-weight:600;">${esc(a.lecturer_name)}</div>
                            ${a.lecturer_comment ? `<div style="font-size:12px; color:var(--text-muted); margin-top:2px;">"${esc(a.lecturer_comment)}"</div>` : '<span style="font-size:11px;color:var(--text-muted);">No feedback</span>'}
                          </td>
                          <td>${formatDate(a.assessment_date)}</td>
                        </tr>`;
                    }).join('')}
                  </tbody>
                </table>`}
              </div>
            ` : ''}

            ${state.activeTab === 'attendance' ? `
              <div style="overflow-x:auto;">
                ${filteredAttendance.length === 0 ? `<div style="padding:20px; text-align:center; color:var(--text-muted);">No attendance sessions recorded under the current filters.</div>` : `
                <table class="data-table" style="width:100%; border-collapse:collapse;">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Session</th>
                      <th>Course</th>
                      <th>Status</th>
                      <th>Marked By / Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filteredAttendance.map(a => {
                      const cls = a.status === 'present' ? 'badge-success' : (a.status === 'late' ? 'badge-warning' : 'badge-danger');
                      return `
                        <tr>
                          <td>${formatDate(a.session_date)}</td>
                          <td><strong>${esc(a.title)}</strong><div style="font-size:11px;color:var(--text-muted);">${esc(a.academic_year)} &bull; ${esc(a.semester)}</div></td>
                          <td>${esc(a.course_name)}</td>
                          <td><span class="badge ${cls}" style="text-transform:capitalize;">${esc(a.status)}</span></td>
                          <td>
                            <div style="font-size:12px;">${esc(a.lecturer_name)}</div>
                            ${a.notes ? `<div style="font-size:11px; color:var(--text-muted);">${esc(a.notes)}</div>` : ''}
                          </td>
                        </tr>`;
                    }).join('')}
                  </tbody>
                </table>`}
              </div>
            ` : ''}

            ${state.activeTab === 'courses' ? `
              <div style="overflow-x:auto;">
                ${filteredEnrollments.length === 0 ? `<div style="padding:20px; text-align:center; color:var(--text-muted);">No course enrollments found.</div>` : `
                <table class="data-table" style="width:100%; border-collapse:collapse;">
                  <thead>
                    <tr>
                      <th>Course</th>
                      <th>Programme & Level</th>
                      <th>Term</th>
                      <th>Course Attendance</th>
                      <th>Course Avg</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filteredEnrollments.map(c => {
                      const cAtt = bundle.attendance.filter(a => (c.subject_id && a.subject_id === c.subject_id) || a.course_name.toLowerCase() === c.course_name.toLowerCase());
                      const cAttOk = cAtt.filter(a => a.status === 'present' || a.status === 'late').length;
                      const cAttPct = cAtt.length ? Math.round((cAttOk / cAtt.length) * 100) + '%' : 'N/A';
                      const cAss = bundle.assessments.filter(a => (c.subject_id && a.subject_id === c.subject_id) || a.course_name.toLowerCase() === c.course_name.toLowerCase());
                      const cAvg = cAss.length ? (Math.round((cAss.reduce((acc, r) => acc + r.percentage, 0) / cAss.length) * 10) / 10) : null;
                      const cgi = getGradeInfo(cAvg);
                      return `
                        <tr>
                          <td><strong>${esc(c.course_name)}</strong>${c.course_code ? `<div style="font-size:11px;color:var(--text-muted);">${esc(c.course_code)}</div>` : ''}</td>
                          <td>${esc(c.programme || 'General')} ${c.academic_level ? `(${esc(c.academic_level)})` : ''}</td>
                          <td>${esc(c.academic_year)} &bull; ${esc(c.semester)}</td>
                          <td>${cAttPct} (${cAttOk}/${cAtt.length})</td>
                          <td>${cAvg !== null ? `${cAvg}% <span class="badge ${cgi.badge}">${esc(cgi.grade)}</span>` : '—'}</td>
                        </tr>`;
                    }).join('')}
                  </tbody>
                </table>`}
              </div>
            ` : ''}
          </div>
        `;

        container.querySelector('.pt-filter-year').onchange = (e) => { state.year = e.target.value; draw(); };
        container.querySelector('.pt-filter-sem').onchange = (e) => { state.semester = e.target.value; draw(); };
        container.querySelector('.pt-filter-course').onchange = (e) => { state.course = e.target.value; draw(); };
        container.querySelector('.pt-filter-lecturer').onchange = (e) => { state.lecturer = e.target.value; draw(); };
        container.querySelector('.pt-filter-type').onchange = (e) => { state.assessmentType = e.target.value; draw(); };
        container.querySelectorAll('.pt-tab-btn').forEach(btn => {
          btn.onclick = () => { state.activeTab = btn.dataset.tab; draw(); };
        });
        const printBtn = container.querySelector('.pt-print-profile-btn');
        if (printBtn) {
          printBtn.onclick = () => {
            const index = s.index_number || 'N/A';
            const name = s.full_name || s.email || 'Student';
            const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
            const rows = filteredAssessments.length
              ? filteredAssessments.map(a => {
                  const gi = getGradeInfo(a.percentage);
                  const grade = a.grade || gi.grade;
                  const label = a.title && a.title !== a.course_name
                    ? `${a.course_name} — ${a.title}`
                    : a.course_name;
                  return [
                    name,
                    index,
                    label,
                    `${a.marks_obtained}/${a.max_marks} (${a.percentage}%${grade && grade !== '—' ? ' - ' + grade : ''})`
                  ];
                })
              : [[name, index, 'No results recorded']];
            window.printReportTable({
              title: `Student Results — ${name}`,
              subtitle: `Index Number: ${index} | Generated ${date}`,
              headings: ['Student Name', 'Index Number', 'Course / Assessment', 'Result'],
              colWidths: [0.26, 0.22, 0.28, 0.24],
              rows
            });
          };
        }
      }

      draw();
    } catch (err) {
      console.error('PrepTrackAcademicProfile error:', err);
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Unable to load academic profile: ${esc(err.message || err)}</div>`;
    }
  }

  window.PrepTrackAcademicProfile = {
    render,
    fetchAcademicBundle,
    formatAssessmentType,
    getGradeInfo
  };
})();
