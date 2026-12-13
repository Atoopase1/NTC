-- ==============================================================================
-- PREPTRACK — POPULAR COURSES FOR THE HOME PAGE
-- File: database/popular_courses_migration.sql
--
-- The home page shows the 6 courses with the most students, with a "Show more"
-- button for the rest. Visitors are not signed in and cannot read enrolments,
-- so this function hands back ONLY a count per course (no names or other data).
-- Safe to run more than once.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.subject_student_counts()
RETURNS TABLE (subject_id uuid, student_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, COUNT(DISTINCT x.uid)::bigint
  FROM subjects s
  LEFT JOIN (
    SELECT user_id AS uid, subject_id AS sid
    FROM student_course_preferences
    WHERE COALESCE(enrollment_status, 'active') = 'active'
    UNION
    SELECT p.id, s2.id
    FROM profiles p
    JOIN subjects s2 ON lower(trim(s2.name)) = lower(trim(p.course))
    WHERE COALESCE(p.role, 'student') = 'student'
  ) x ON x.sid = s.id
  GROUP BY s.id;
$$;

REVOKE EXECUTE ON FUNCTION public.subject_student_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.subject_student_counts() TO anon, authenticated;
