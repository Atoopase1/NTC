-- ==============================================================================
-- PREPTRACK — TEACHING ASSISTANTS (TA)
-- File: database/ta_migration.sql
--
-- Run AFTER multi_lecturer_migration.sql and security_hardening.sql. It replaces
-- the attendance check, so run this file again if you ever re-run either of them.
-- Safe to run more than once.
--
-- A TA stays a student. A lecturer grants them extra rights for one course:
--   * take attendance      (on / off)
--   * mock exam results    (read-only / can change)
--   * post materials       (on / off)
-- TAs get no direct table access. Everything goes through the functions below.
-- ==============================================================================

ALTER TABLE public.attendance_sessions
  ADD COLUMN IF NOT EXISTS class_name text DEFAULT 'Class A',
  ADD COLUMN IF NOT EXISTS week text DEFAULT 'Week 1';

ALTER TABLE public.exam_results
  ADD COLUMN IF NOT EXISTS original_score integer,
  ADD COLUMN IF NOT EXISTS edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz;

CREATE TABLE IF NOT EXISTS public.course_assistants (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  can_take_attendance boolean NOT NULL DEFAULT false,
  can_edit_results boolean NOT NULL DEFAULT false,
  can_post_materials boolean NOT NULL DEFAULT false,
  granted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE (student_id, subject_id)
);

ALTER TABLE public.course_assistants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "course_assistants_select" ON public.course_assistants;
CREATE POLICY "course_assistants_select" ON public.course_assistants FOR SELECT
  USING (student_id = auth.uid() OR public.is_super_admin() OR public.lecturer_has_course(subject_id, NULL));
-- No insert/update/delete policies: changes go through set/remove_course_assistant.


-- ── Helpers ───────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.ta_can(p_subject_id uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM course_assistants ca
    JOIN profiles p ON p.id = ca.student_id
    WHERE ca.student_id = auth.uid()
      AND ca.subject_id = p_subject_id
      AND (p.blocked_until IS NULL OR p.blocked_until <= now())
      AND (p_permission = 'view'
        OR (p_permission = 'attendance' AND ca.can_take_attendance)
        OR (p_permission = 'results' AND ca.can_edit_results)
        OR (p_permission = 'materials' AND ca.can_post_materials))
  );
$$;

CREATE OR REPLACE FUNCTION public.session_subject_id(p_subject_id uuid, p_subject text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(p_subject_id,
    (SELECT id FROM subjects WHERE lower(trim(name)) = lower(trim(p_subject)) LIMIT 1));
$$;

CREATE OR REPLACE FUNCTION public.student_in_course(p_student_id uuid, p_subject_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM student_course_preferences
    WHERE user_id = p_student_id AND subject_id = p_subject_id
      AND COALESCE(enrollment_status, 'active') = 'active'
  ) OR EXISTS (
    SELECT 1 FROM profiles p JOIN subjects s ON lower(trim(s.name)) = lower(trim(p.course))
    WHERE p.id = p_student_id AND s.id = p_subject_id
  );
$$;
REVOKE EXECUTE ON FUNCTION public.student_in_course(uuid, uuid) FROM PUBLIC, anon, authenticated;


-- ── Lecturer: grant and remove ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.set_course_assistant(
  p_student_id uuid, p_subject_id uuid,
  p_attendance boolean, p_edit_results boolean, p_materials boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_super_admin() OR public.lecturer_has_course(p_subject_id, NULL)) THEN
    RAISE EXCEPTION 'You can only manage TAs for your own courses';
  END IF;
  IF p_student_id = auth.uid()
     OR NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_student_id AND COALESCE(role, 'student') = 'student')
     OR NOT public.student_in_course(p_student_id, p_subject_id) THEN
    RAISE EXCEPTION 'A TA must be a student enrolled in this course';
  END IF;

  INSERT INTO course_assistants (student_id, subject_id, can_take_attendance, can_edit_results, can_post_materials, granted_by)
  VALUES (p_student_id, p_subject_id, p_attendance, p_edit_results, p_materials, auth.uid())
  ON CONFLICT (student_id, subject_id) DO UPDATE SET
    can_take_attendance = EXCLUDED.can_take_attendance,
    can_edit_results = EXCLUDED.can_edit_results,
    can_post_materials = EXCLUDED.can_post_materials,
    granted_by = EXCLUDED.granted_by,
    updated_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.remove_course_assistant(p_student_id uuid, p_subject_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_super_admin() OR public.lecturer_has_course(p_subject_id, NULL)) THEN
    RAISE EXCEPTION 'You can only manage TAs for your own courses';
  END IF;
  DELETE FROM course_assistants WHERE student_id = p_student_id AND subject_id = p_subject_id;
END $$;


-- ── TA: reading ───────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.ta_my_courses()
RETURNS TABLE (subject_id uuid, subject_name text, can_take_attendance boolean, can_edit_results boolean, can_post_materials boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, s.name, ca.can_take_attendance, ca.can_edit_results, ca.can_post_materials
  FROM course_assistants ca JOIN subjects s ON s.id = ca.subject_id
  WHERE ca.student_id = auth.uid() AND public.ta_can(s.id, 'view')
  ORDER BY s.name;
$$;

CREATE OR REPLACE FUNCTION public.ta_course_students(p_subject_id uuid)
RETURNS TABLE (user_id uuid, full_name text, index_number text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.index_number FROM profiles p
  WHERE public.ta_can(p_subject_id, 'view')
    AND COALESCE(p.role, 'student') = 'student'
    AND public.student_in_course(p.id, p_subject_id)
  ORDER BY p.full_name;
$$;


-- ── TA: attendance ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.ta_sessions(p_subject_id uuid)
RETURNS SETOF public.attendance_sessions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.* FROM attendance_sessions a
  WHERE public.ta_can(p_subject_id, 'attendance')
    AND public.session_subject_id(a.subject_id, a.subject) = p_subject_id
  ORDER BY a.start_time DESC LIMIT 20;
$$;

CREATE OR REPLACE FUNCTION public.ta_open_session(
  p_subject_id uuid, p_title text, p_minutes integer,
  p_lat numeric, p_lng numeric, p_radius integer, p_class text, p_week text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.ta_can(p_subject_id, 'attendance') THEN
    RAISE EXCEPTION 'You are not allowed to take attendance for this course';
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL THEN
    RAISE EXCEPTION 'Your location is required to open a session';
  END IF;
  IF p_minutes NOT BETWEEN 5 AND 240 OR p_radius NOT BETWEEN 10 AND 500 THEN
    RAISE EXCEPTION 'Duration must be 5-240 minutes and radius 10-500 metres';
  END IF;

  INSERT INTO attendance_sessions (title, subject, subject_id, session_date, start_time, end_time,
    duration_minutes, reference_lat, reference_lng, radius_meters, status, created_by, class_name, week)
  SELECT left(translate(p_title, '<>"', ''), 120), s.name, s.id, current_date, now(), now() + make_interval(mins => p_minutes),
    p_minutes, p_lat, p_lng, p_radius, 'active', auth.uid(),
    left(translate(p_class, '<>"', ''), 40), left(translate(p_week, '<>"', ''), 40)
  FROM subjects s WHERE s.id = p_subject_id
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.ta_close_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE attendance_sessions SET status = 'closed', end_time = now()
  WHERE id = p_session_id
    AND public.ta_can(public.session_subject_id(subject_id, subject), 'attendance');
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found or not allowed'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ta_attendance(p_session_id uuid)
RETURNS TABLE (user_id uuid, attendance_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.user_id, x.attendance_status
  FROM attendance_submissions x JOIN attendance_sessions a ON a.id = x.session_id
  WHERE x.session_id = p_session_id
    AND public.ta_can(public.session_subject_id(a.subject_id, a.subject), 'attendance');
$$;

CREATE OR REPLACE FUNCTION public.ta_mark(p_session_id uuid, p_student_id uuid, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_subject uuid;
BEGIN
  SELECT public.session_subject_id(subject_id, subject) INTO v_subject
    FROM attendance_sessions WHERE id = p_session_id;
  IF NOT public.ta_can(v_subject, 'attendance') THEN
    RAISE EXCEPTION 'You are not allowed to take attendance for this course';
  END IF;
  IF p_student_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot mark your own attendance. Sign in from the Attendance page.';
  END IF;
  IF p_status NOT IN ('present', 'late', 'absent') OR NOT public.student_in_course(p_student_id, v_subject) THEN
    RAISE EXCEPTION 'Invalid student or status';
  END IF;

  INSERT INTO attendance_submissions (session_id, user_id, full_name, index_number, attendance_status)
  SELECT p_session_id, p.id, COALESCE(p.full_name, p.email, 'Student'), COALESCE(p.index_number, 'N/A'), p_status
  FROM profiles p WHERE p.id = p_student_id
  ON CONFLICT (session_id, user_id) DO UPDATE SET
    attendance_status = EXCLUDED.attendance_status,
    verification_status = EXCLUDED.verification_status,
    is_within_radius = EXCLUDED.is_within_radius,
    marked_by = EXCLUDED.marked_by;
END $$;

CREATE OR REPLACE FUNCTION public.validate_attendance_submission()
RETURNS trigger AS $$
DECLARE
  v_session           public.attendance_sessions%ROWTYPE;
  v_ref_lat           NUMERIC;
  v_ref_lng           NUMERIC;
  v_radius            INTEGER;
  v_distance          NUMERIC;
  v_lat1              NUMERIC;
  v_lat2              NUMERIC;
  v_lon1              NUMERIC;
  v_lon2              NUMERIC;
  v_dlat              NUMERIC;
  v_dlon              NUMERIC;
  v_a                 NUMERIC;
  v_c                 NUMERIC;
  v_R                 NUMERIC := 6371000;
  v_is_staff_marking  BOOLEAN := false;
BEGIN
  SELECT * INTO v_session
    FROM public.attendance_sessions
   WHERE id = NEW.session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attendance session does not exist';
  END IF;

  -- Check if caller is Super Admin, active Admin, or authorized Lecturer for this session's course
  IF public.is_super_admin()
     OR public.is_active_admin()
     OR public.lecturer_has_course(v_session.subject_id, v_session.subject)
     -- A TA may mark other students, never themselves (that would skip the GPS check)
     OR (NEW.user_id IS DISTINCT FROM auth.uid()
         AND public.ta_can(public.session_subject_id(v_session.subject_id, v_session.subject), 'attendance')) THEN
    v_is_staff_marking := true;
  END IF;

  IF NEW.course_id IS NULL THEN
    NEW.course_id := v_session.subject_id;
  END IF;

  -- Staff manual roll-call path (no GPS required when marking on behalf of student)
  IF v_is_staff_marking AND (NEW.student_lat IS NULL OR NEW.student_lng IS NULL OR (auth.uid() IS NOT NULL AND NEW.user_id IS DISTINCT FROM auth.uid())) THEN
    NEW.attendance_status := COALESCE(NEW.attendance_status, 'present');
    IF NEW.attendance_status IN ('present', 'late') THEN
      NEW.verification_status := 'verified';
      NEW.is_within_radius := true;
    ELSE
      NEW.verification_status := 'rejected';
      NEW.is_within_radius := false;
    END IF;
    NEW.marked_by := COALESCE(auth.uid(), NEW.marked_by);
    NEW.submitted_at := COALESCE(NEW.submitted_at, NOW());
    RETURN NEW;
  END IF;

  -- Student self-submission path (strict identity, window, and Haversine GPS validation)
  IF auth.uid() IS NOT NULL AND NEW.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'SECURITY VIOLATION: Cannot submit attendance on behalf of another user';
  END IF;

  IF v_session.status = 'closed' THEN
    RAISE EXCEPTION 'Attendance session is closed';
  END IF;

  IF NOW() < (v_session.start_time - INTERVAL '2 minutes') THEN
    RAISE EXCEPTION 'Attendance session has not started yet';
  END IF;

  IF NOW() > (v_session.end_time + INTERVAL '5 minutes') THEN
    RAISE EXCEPTION 'Attendance session has ended';
  END IF;

  IF NEW.student_lat IS NULL OR NEW.student_lng IS NULL THEN
    RAISE EXCEPTION 'GPS coordinates are required to submit attendance';
  END IF;

  v_ref_lat := v_session.reference_lat;
  v_ref_lng := v_session.reference_lng;
  v_radius  := COALESCE(v_session.radius_meters, 30);

  IF v_ref_lat IS NOT NULL AND v_ref_lng IS NOT NULL THEN
    v_lat1 := radians(v_ref_lat);
    v_lat2 := radians(NEW.student_lat);
    v_lon1 := radians(v_ref_lng);
    v_lon2 := radians(NEW.student_lng);
    v_dlat := v_lat2 - v_lat1;
    v_dlon := v_lon2 - v_lon1;
    v_a    := sin(v_dlat/2)^2 + cos(v_lat1) * cos(v_lat2) * sin(v_dlon/2)^2;
    v_c    := 2 * atan2(sqrt(v_a), sqrt(1 - v_a));
    v_distance := v_R * v_c;

    NEW.distance_meters  := round(v_distance::NUMERIC, 2);
    NEW.is_within_radius := (v_distance <= v_radius);

    IF NOT NEW.is_within_radius THEN
      RAISE EXCEPTION 'Location verification failed: You are %.1fm from the session location (allowed radius: %m)',
        v_distance, v_radius;
    END IF;
  ELSE
    NEW.is_within_radius := true;
    IF NEW.distance_meters IS NULL THEN
      NEW.distance_meters := 0;
    END IF;
  END IF;

  NEW.attendance_status := 'present';
  NEW.verification_status := 'verified';
  NEW.submitted_at := NOW();

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;



-- ── TA: mock exam results ─────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.ta_course_results(p_subject_id uuid)
RETURNS TABLE (result_id uuid, user_id uuid, full_name text, index_number text,
  score integer, total integer, percentage numeric, original_score integer, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.id, p.id, p.full_name, p.index_number, r.score, r.total, r.percentage, r.original_score, r.created_at
  FROM exam_results r
  JOIN subjects s ON lower(trim(s.name)) = lower(trim(r.subject))
  JOIN profiles p ON p.id = r.user_id
  WHERE s.id = p_subject_id
    AND public.ta_can(p_subject_id, 'view')
    AND public.student_in_course(p.id, p_subject_id)
  ORDER BY r.created_at DESC LIMIT 500;
$$;

CREATE OR REPLACE FUNCTION public.ta_update_result(p_result_id uuid, p_score integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v exam_results%ROWTYPE;
  v_subject uuid;
BEGIN
  SELECT * INTO v FROM exam_results WHERE id = p_result_id FOR UPDATE;
  SELECT id INTO v_subject FROM subjects WHERE lower(trim(name)) = lower(trim(v.subject)) LIMIT 1;

  IF NOT public.ta_can(v_subject, 'results') OR NOT public.student_in_course(v.user_id, v_subject) THEN
    RAISE EXCEPTION 'You have read-only access to these results';
  END IF;
  IF v.user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot change your own result';
  END IF;
  IF p_score IS NULL OR p_score < 0 OR p_score > v.total THEN
    RAISE EXCEPTION 'Score must be between 0 and %', v.total;
  END IF;

  UPDATE exam_results SET
    original_score = COALESCE(original_score, score),
    score = p_score,
    percentage = round((p_score::numeric / total) * 100),
    edited_by = auth.uid(),
    edited_at = now()
  WHERE id = p_result_id;

  INSERT INTO academic_audit_logs (actor_id, actor_email, actor_role, action, entity_type, entity_id, course_id, student_id, details)
  VALUES (auth.uid(), auth.jwt() ->> 'email', 'ta', 'mock_result_updated', 'exam_result', p_result_id::text, v_subject, v.user_id,
    jsonb_build_object('old_score', v.score, 'new_score', p_score, 'total', v.total));
END $$;

DROP POLICY IF EXISTS "audit_logs_select_ta_actions" ON public.academic_audit_logs;
CREATE POLICY "audit_logs_select_ta_actions" ON public.academic_audit_logs FOR SELECT
  USING (actor_role = 'ta' AND course_id IS NOT NULL AND public.lecturer_has_course(course_id, NULL));


-- ── TA: materials ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.ta_post_material(p_subject_id uuid, p_title text, p_url text, p_notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_url text := NULLIF(trim(p_url), '');
  v_drive boolean;
  v_pdf boolean;
BEGIN
  IF NOT public.ta_can(p_subject_id, 'materials') THEN
    RAISE EXCEPTION 'You are not allowed to post materials for this course';
  END IF;
  IF NULLIF(trim(p_title), '') IS NULL THEN RAISE EXCEPTION 'A title is required'; END IF;
  IF v_url IS NOT NULL AND v_url !~ '^https://[^[:space:]<>"'']+$' THEN
    RAISE EXCEPTION 'The link must start with https://';
  END IF;
  IF v_url IS NULL AND NULLIF(trim(p_notes), '') IS NULL THEN
    RAISE EXCEPTION 'Add a file, a link or some notes';
  END IF;
  v_drive := COALESCE(v_url ~* '^https://(drive|docs)\.google\.com/', false);
  v_pdf := COALESCE(v_url ~* '\.pdf($|\?)', false);

  -- Markup characters are removed so a post can never run code in a reader's browser.
  INSERT INTO lessons (topic, subtopic, type, media_url, content, category, source_type, drive_url, status, created_by)
  SELECT s.name, left(translate(trim(p_title), '<>"''`', ''), 150),
    CASE WHEN v_drive OR v_pdf THEN 'pdf' ELSE 'text' END,
    v_url, translate(COALESCE(p_notes, ''), '<>', ''), 'Lesson Materials',
    CASE WHEN v_drive THEN 'google_drive' WHEN v_pdf THEN 'pdf_upload' WHEN v_url IS NOT NULL THEN 'link' ELSE 'text' END,
    CASE WHEN v_drive THEN v_url END, 'published', auth.uid()
  FROM subjects s WHERE s.id = p_subject_id;
END $$;

CREATE OR REPLACE FUNCTION public.ta_my_materials(p_subject_id uuid)
RETURNS TABLE (material_id uuid, title text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.id, l.subtopic, l.created_at FROM lessons l JOIN subjects s ON s.name = l.topic
  WHERE s.id = p_subject_id AND l.created_by = auth.uid() AND public.ta_can(p_subject_id, 'materials')
  ORDER BY l.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.ta_delete_material(p_material_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM lessons l USING subjects s
  WHERE l.id = p_material_id AND s.name = l.topic
    AND l.created_by = auth.uid() AND public.ta_can(s.id, 'materials');
  IF NOT FOUND THEN RAISE EXCEPTION 'You can only remove your own posts'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.is_material_ta()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM course_assistants
    WHERE student_id = auth.uid() AND can_post_materials AND public.ta_can(subject_id, 'materials'));
$$;

DROP POLICY IF EXISTS "TA can upload lesson materials" ON storage.objects;
CREATE POLICY "TA can upload lesson materials" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'lesson-materials'
    AND (storage.foldername(name))[1] = 'ta'
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND lower(name) LIKE '%.pdf'
    AND public.is_material_ta()
  );

NOTIFY pgrst, 'reload schema';
