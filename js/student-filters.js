// ============================================
// PrepTrack - Connected student filters
// Lecturer -> Programme -> Course -> Students
// Read-only: works out the dropdown options and matches from records already loaded.
// ============================================

(() => {
  const clean = v => String(v ?? '').trim().replace(/\s+/g, ' ');
  const key = v => clean(v).toLowerCase();
  // Default values on assignments and courses that do not name a real programme.
  const programmeKey = v => (key(v) === 'general' ? '' : key(v));

  // lecturers: [{ id, name, active, courses: [{ subjectId, programme }] }]
  const create = ({ students = [], enrollments = [], subjects = [], lecturers = [], programmeNames = [] }) => {
    const subjectById = new Map(subjects.map(s => [String(s.id), s]));
    const subjectIdByName = new Map(subjects.map(s => [key(s.name), String(s.id)]));
    const lecturerById = new Map(lecturers.map(l => [String(l.id), l]));

    const enrollmentsByUser = new Map();
    enrollments.forEach(e => {
      const id = String(e.user_id);
      if (!enrollmentsByUser.has(id)) enrollmentsByUser.set(id, []);
      enrollmentsByUser.get(id).push(e);
    });

    // One entry per student: their courses (enrolments + older profiles.course) and programmes.
    const info = new Map();
    const studentsByCourse = new Map();
    students.forEach(st => {
      const own = enrollmentsByUser.get(String(st.id)) || [];
      const courses = new Set(own.map(e => String(e.subject_id)));
      const legacy = st.course && subjectIdByName.get(key(st.course));
      if (legacy) courses.add(legacy);
      const programmes = new Set([st.programme, ...own.map(e => e.programme)].map(key).filter(Boolean));
      info.set(String(st.id), { courses, programmes });
      courses.forEach(c => {
        if (!studentsByCourse.has(c)) studentsByCourse.set(c, []);
        studentsByCourse.get(c).push(String(st.id));
      });
    });

    // Display spelling: the admin's programme list wins.
    const labels = new Map();
    const remember = v => { const k = programmeKey(v); if (k && !labels.has(k)) labels.set(k, clean(v)); };
    programmeNames.forEach(remember);
    students.forEach(s => remember(s.programme));
    enrollments.forEach(e => remember(e.programme));
    const studentLevelProgrammes = [...labels.keys()];
    subjects.forEach(s => remember(s.programme));
    lecturers.forEach(l => l.courses.forEach(c => remember(c.programme)));

    const lecturerCourseIds = id =>
      new Set((lecturerById.get(String(id))?.courses || []).map(c => String(c.subjectId)));

    // Programmes linked to one course (optionally only through one lecturer's assignments).
    const courseProgrammes = (subjectId, lecturerId) => {
      const found = new Set();
      const add = v => { const k = programmeKey(v); if (k) found.add(k); };
      add(subjectById.get(subjectId)?.programme);
      (lecturerId ? [lecturerById.get(String(lecturerId))] : lecturers).forEach(l =>
        l?.courses.forEach(c => { if (String(c.subjectId) === subjectId) add(c.programme); }));
      (studentsByCourse.get(subjectId) || []).forEach(id => info.get(id).programmes.forEach(add));
      return found;
    };

    const baseCourses = lecturerId => {
      if (!lecturerId) return subjects;
      const ids = lecturerCourseIds(lecturerId);
      return subjects.filter(s => ids.has(String(s.id)));
    };

    const programmeOptions = lecturerId => {
      const keys = lecturerId
        ? new Set(baseCourses(lecturerId).flatMap(s => [...courseProgrammes(String(s.id), lecturerId)]))
        : new Set(studentLevelProgrammes);
      return [...keys].map(k => labels.get(k) || k).sort((a, b) => a.localeCompare(b));
    };

    const courseOptions = (lecturerId, programme) => {
      const wanted = key(programme);
      return baseCourses(lecturerId).filter(s => !wanted || courseProgrammes(String(s.id), lecturerId).has(wanted));
    };

    const matches = (student, { lecturerId = '', programme = '', courseId = '' } = {}) => {
      const mine = info.get(String(student.id));
      if (!mine) return false;
      if (courseId && !mine.courses.has(String(courseId))) return false;
      if (lecturerId) {
        const taught = lecturerCourseIds(lecturerId);
        if (![...mine.courses].some(c => taught.has(c))) return false;
      }
      if (programme && !mine.programmes.has(key(programme))) return false;
      return true;
    };

    return { programmeOptions, courseOptions, matches };
  };

  window.PrepTrackStudentFilters = { create };
})();
