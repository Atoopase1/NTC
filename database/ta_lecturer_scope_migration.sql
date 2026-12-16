-- ==============================================================================
-- PREPTRACK — TA LECTURER SCOPING, GRANULAR PERMISSIONS & ADMIN PROMOTION
-- File: database/ta_lecturer_scope_migration.sql
--
-- Run AFTER multi_lecturer_migration.sql, ta_migration.sql, and
-- attendance_reissue_migration.sql. Safe to re-run.
--
-- What this adds:
--   1. Records which lecturer each TA serves (course_assistants.lecturer_id).
--   2. Adds granular view flags (can_view_students, can_view_results) alongside
--      can_take_attendance, can_edit_results, and can_post_materials.
--   3. Lets both Super Admin and delegated active Admins search students, view
--      lecturers + their assigned courses, and promote/manage TAs strictly for
--      that lecturer's courses.
--   4. Scopes TA sessions, attendance, students, mock results, course
--      assessments/scores, and materials/past questions strictly to the assigned
--      lecturer's courses and granted permissions.
-- ==============================================================================

BEGIN;

-- ── 0. Ensure dependent columns exist (safe if older migrations ran out of order) ─

ALTER TABLE public.subjects
  ADD COLUMN IF NOT EXISTS course_code text;

ALTER TABLE public.attendance_sessions
  ADD COLUMN IF NOT EXISTS subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lecturer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS class_name text DEFAULT 'Class A',
  ADD COLUMN IF NOT EXISTS week text DEFAULT 'Week 1';

ALTER TABLE public.lessons
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'Lesson Materials',
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'file',
  ADD COLUMN IF NOT EXISTS drive_url text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id);

-- ── 1. Extend course_assistants ───────────────────────────────────────────────

ALTER TABLE public.course_assistants
  ADD COLUMN IF NOT EXISTS lecturer_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS can_view_students boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_view_results boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_course_assistants_lecturer
  ON public.course_assistants(lecturer_id, subject_id);

-- Keep course_assistants readable by student, super admin, active admins, or course lecturer
DROP POLICY IF EXISTS "course_assistants_select" ON public.course_assistants;
CREATE POLICY "course_assistants_select" ON public.course_assistants FOR SELECT
  USING (
    student_id = auth.uid()
    OR public.is_super_admin()
    OR public.is_active_admin()
    OR public.lecturer_has_course(subject_id, NULL)
  );


-- ── 2. Helper: ta_can with lecturer active-assignment check ───────────────────

CREATE OR REPLACE FUNCTION public.ta_can(p_subject_id uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.course_assistants ca
    JOIN public.profiles p ON p.id = ca.student_id
    WHERE ca.student_id = auth.uid()
      AND ca.subject_id = p_subject_id
      AND COALESCE(p.role, 'student') = 'student'
      AND (p.blocked_until IS NULL OR p.blocked_until <= now())
      AND (
        ca.lecturer_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.lecturer_course_assignments lca
          JOIN public.lecturer_profiles lp ON lp.user_id = lca.lecturer_user_id
          WHERE lca.lecturer_user_id = ca.lecturer_id
            AND lca.subject_id = ca.subject_id
            AND lca.is_active = true
            AND lp.is_active = true
        )
      )
      AND (
        (p_permission = 'view' AND (
          ca.can_view_students OR ca.can_take_attendance OR ca.can_view_results
          OR ca.can_edit_results OR ca.can_post_materials
        ))
        OR (p_permission = 'students' AND ca.can_view_students)
        OR (p_permission = 'students_or_staff' AND (
          ca.can_view_students OR ca.can_take_attendance OR ca.can_view_results OR ca.can_edit_results
        ))
        OR (p_permission = 'attendance' AND ca.can_take_attendance)
        OR (p_permission = 'results_view' AND (ca.can_view_results OR ca.can_edit_results))
        OR (p_permission = 'results' AND ca.can_edit_results)
        OR (p_permission = 'materials' AND ca.can_post_materials)
      )
  );
$$;

-- Shared/Admin course-record continuity helper for TAs:
-- Allows the TA's served lecturer's records, the TA's own records, legacy/unassigned
-- records, and shared records created by any Admin / Super Admin on the same course,
-- while still isolating records created strictly by a different active non-admin lecturer.
CREATE OR REPLACE FUNCTION public.ta_owner_matches_served_lecturer(
  p_lecturer_id uuid,
  p_created_by uuid,
  p_served_lecturer_id uuid,
  p_ta_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    p_served_lecturer_id IS NULL
    OR (p_lecturer_id IS NULL AND p_created_by IS NULL)
    OR p_lecturer_id = p_served_lecturer_id
    OR p_lecturer_id = COALESCE(p_ta_user_id, auth.uid())
    OR (p_lecturer_id IS NULL AND p_created_by IN (p_served_lecturer_id, COALESCE(p_ta_user_id, auth.uid())))
    OR EXISTS (
      SELECT 1 FROM public.profiles ap
      WHERE ap.id IN (p_lecturer_id, p_created_by)
        AND (ap.role = 'admin' OR lower(COALESCE(ap.email, '')) = 'atoopase@gmail.com')
    )
    OR (
      COALESCE(p_lecturer_id, p_created_by) IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.lecturer_profiles lp
        WHERE lp.user_id = COALESCE(p_lecturer_id, p_created_by)
          AND lp.is_active = true
      )
    );
$$;


-- ── 3. Admin / Lecturer discovery & management RPCs ───────────────────────────

DROP FUNCTION IF EXISTS public.admin_list_lecturers_and_courses();
CREATE OR REPLACE FUNCTION public.admin_list_lecturers_and_courses()
RETURNS TABLE (
  lecturer_user_id uuid,
  full_name text,
  email text,
  staff_id text,
  title text,
  department text,
  is_active boolean,
  subject_id uuid,
  subject_name text,
  course_code text,
  programme text,
  academic_level text,
  semester text,
  academic_year text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    lp.user_id,
    lp.full_name,
    lp.email,
    lp.staff_id,
    lp.title,
    lp.department,
    lp.is_active,
    lca.subject_id,
    s.name AS subject_name,
    s.course_code,
    lca.programme,
    lca.academic_level,
    lca.semester,
    lca.academic_year
  FROM public.lecturer_profiles lp
  JOIN public.profiles p ON p.id = lp.user_id
    AND p.role = 'lecturer'
    AND (p.blocked_until IS NULL OR p.blocked_until <= now())
  LEFT JOIN public.lecturer_course_assignments lca
    ON lca.lecturer_user_id = lp.user_id AND lca.is_active = true
  LEFT JOIN public.subjects s
    ON s.id = lca.subject_id
  WHERE (public.is_super_admin() OR public.is_active_admin())
    AND lp.is_active = true
  ORDER BY lp.full_name, s.name;
$$;

DROP FUNCTION IF EXISTS public.admin_list_course_assistants(uuid);
CREATE OR REPLACE FUNCTION public.admin_list_course_assistants(p_lecturer_id uuid DEFAULT NULL)
RETURNS TABLE (
  student_id uuid,
  full_name text,
  email text,
  index_number text,
  role text,
  subject_id uuid,
  subject_name text,
  course_code text,
  lecturer_id uuid,
  lecturer_name text,
  can_view_students boolean,
  can_take_attendance boolean,
  can_view_results boolean,
  can_edit_results boolean,
  can_post_materials boolean,
  created_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    ca.student_id,
    p.full_name,
    p.email,
    p.index_number,
    COALESCE(p.role, 'student') AS role,
    ca.subject_id,
    s.name AS subject_name,
    s.course_code,
    ca.lecturer_id,
    lp.full_name AS lecturer_name,
    ca.can_view_students,
    ca.can_take_attendance,
    ca.can_view_results,
    ca.can_edit_results,
    ca.can_post_materials,
    ca.created_at
  FROM public.course_assistants ca
  JOIN public.profiles p ON p.id = ca.student_id
  JOIN public.subjects s ON s.id = ca.subject_id
  LEFT JOIN public.lecturer_profiles lp ON lp.user_id = ca.lecturer_id
  WHERE (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND public.lecturer_has_course(ca.subject_id, NULL)
      AND (ca.lecturer_id IS NULL OR ca.lecturer_id = auth.uid())
    )
  )
  AND (
    p_lecturer_id IS NULL
    OR ca.lecturer_id = p_lecturer_id
    OR (public.is_active_lecturer() AND p_lecturer_id = auth.uid() AND ca.lecturer_id IS NULL AND public.lecturer_has_course(ca.subject_id, NULL))
  )
  ORDER BY p.full_name, s.name;
$$;

DROP FUNCTION IF EXISTS public.lecturer_search_ta_candidates(text);
CREATE OR REPLACE FUNCTION public.lecturer_search_ta_candidates(p_query text)
RETURNS TABLE (
  id uuid,
  full_name text,
  email text,
  index_number text,
  programme text,
  academic_level text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.email, p.index_number, p.programme, p.academic_level
  FROM public.profiles p
  WHERE public.is_active_lecturer()
    AND COALESCE(p.role, 'student') = 'student'
    AND (p.blocked_until IS NULL OR p.blocked_until <= now())
    AND p.id <> auth.uid()
    AND length(trim(COALESCE(p_query, ''))) >= 2
    AND (
      p.full_name ILIKE '%' || trim(p_query) || '%'
      OR p.email ILIKE '%' || trim(p_query) || '%'
      OR COALESCE(p.index_number, '') ILIKE '%' || trim(p_query) || '%'
    )
  ORDER BY p.full_name
  LIMIT 10;
$$;


-- ── 4. Promote / Update / Remove TA ───────────────────────────────────────────

DROP FUNCTION IF EXISTS public.set_course_assistant(uuid, uuid, boolean, boolean, boolean);
DROP FUNCTION IF EXISTS public.set_course_assistant(uuid, uuid, boolean, boolean, boolean, uuid, boolean, boolean);

CREATE OR REPLACE FUNCTION public.set_course_assistant(
  p_student_id uuid,
  p_subject_id uuid,
  p_attendance boolean DEFAULT false,
  p_edit_results boolean DEFAULT false,
  p_materials boolean DEFAULT false,
  p_lecturer_id uuid DEFAULT NULL,
  p_view_students boolean DEFAULT true,
  p_view_results boolean DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_is_admin boolean := public.is_super_admin() OR public.is_active_admin();
  v_is_lec boolean := public.lecturer_has_course(p_subject_id, NULL);
  v_lecturer uuid := p_lecturer_id;
  v_view_res boolean := COALESCE(p_view_results, true) OR COALESCE(p_edit_results, false);
  v_view_stu boolean := COALESCE(p_view_students, true);
  v_att boolean := COALESCE(p_attendance, false);
  v_edit boolean := COALESCE(p_edit_results, false);
  v_mat boolean := COALESCE(p_materials, false);
BEGIN
  IF NOT (v_is_admin OR v_is_lec) THEN
    RAISE EXCEPTION 'You can only manage TAs if you are an admin or the course lecturer';
  END IF;

  IF p_student_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot assign yourself as TA';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_student_id AND COALESCE(role, 'student') = 'student'
  ) THEN
    RAISE EXCEPTION 'Only a student account can be promoted to TA';
  END IF;

  IF v_lecturer IS NULL AND v_is_lec THEN
    v_lecturer := auth.uid();
  END IF;

  IF v_lecturer IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.lecturer_course_assignments lca
      JOIN public.lecturer_profiles lp ON lp.user_id = lca.lecturer_user_id
      WHERE lca.lecturer_user_id = v_lecturer
        AND lca.subject_id = p_subject_id
        AND lca.is_active = true
        AND lp.is_active = true
    ) THEN
      RAISE EXCEPTION 'The selected lecturer is not actively assigned to this course';
    END IF;
  END IF;

  IF NOT v_is_admin AND EXISTS (
    SELECT 1 FROM public.course_assistants existing_ca
    WHERE existing_ca.student_id = p_student_id
      AND existing_ca.subject_id = p_subject_id
      AND existing_ca.lecturer_id IS NOT NULL
      AND existing_ca.lecturer_id <> auth.uid()
  ) THEN
    RAISE EXCEPTION 'This student already assists a different lecturer for this course';
  END IF;

  IF NOT (v_view_stu OR v_att OR v_view_res OR v_edit OR v_mat) THEN
    RAISE EXCEPTION 'Select at least one permission for the TA';
  END IF;

  INSERT INTO public.course_assistants (
    student_id, subject_id, lecturer_id,
    can_view_students, can_take_attendance, can_view_results, can_edit_results, can_post_materials,
    granted_by
  )
  VALUES (
    p_student_id, p_subject_id, v_lecturer,
    v_view_stu, v_att, v_view_res, v_edit, v_mat,
    auth.uid()
  )
  ON CONFLICT (student_id, subject_id) DO UPDATE SET
    lecturer_id = COALESCE(EXCLUDED.lecturer_id, course_assistants.lecturer_id),
    can_view_students = EXCLUDED.can_view_students,
    can_take_attendance = EXCLUDED.can_take_attendance,
    can_view_results = EXCLUDED.can_view_results,
    can_edit_results = EXCLUDED.can_edit_results,
    can_post_materials = EXCLUDED.can_post_materials,
    granted_by = EXCLUDED.granted_by,
    updated_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.remove_course_assistant(p_student_id uuid, p_subject_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_super_admin() OR public.is_active_admin() OR public.lecturer_has_course(p_subject_id, NULL)) THEN
    RAISE EXCEPTION 'You are not allowed to remove TAs for this course';
  END IF;
  DELETE FROM public.course_assistants WHERE student_id = p_student_id AND subject_id = p_subject_id;
END $$;


-- ── 5. TA Portal reading RPCs (strictly scoped to granted courses + lecturer) ─

DROP FUNCTION IF EXISTS public.ta_my_courses();
CREATE OR REPLACE FUNCTION public.ta_my_courses()
RETURNS TABLE (
  subject_id uuid,
  subject_name text,
  course_code text,
  lecturer_id uuid,
  lecturer_name text,
  can_view_students boolean,
  can_take_attendance boolean,
  can_view_results boolean,
  can_edit_results boolean,
  can_post_materials boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    s.id,
    s.name,
    s.course_code,
    ca.lecturer_id,
    lp.full_name AS lecturer_name,
    ca.can_view_students,
    ca.can_take_attendance,
    ca.can_view_results,
    ca.can_edit_results,
    ca.can_post_materials
  FROM public.course_assistants ca
  JOIN public.subjects s ON s.id = ca.subject_id
  LEFT JOIN public.lecturer_profiles lp ON lp.user_id = ca.lecturer_id
  WHERE ca.student_id = auth.uid()
    AND public.ta_can(s.id, 'view')
  ORDER BY s.name;
$$;

DROP FUNCTION IF EXISTS public.ta_course_students(uuid);
CREATE OR REPLACE FUNCTION public.ta_course_students(p_subject_id uuid)
RETURNS TABLE (
  user_id uuid,
  full_name text,
  index_number text,
  programme text,
  academic_level text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.index_number, p.programme, p.academic_level
  FROM public.profiles p
  WHERE public.ta_can(p_subject_id, 'students_or_staff')
    AND COALESCE(p.role, 'student') = 'student'
    AND public.student_in_course(p.id, p_subject_id)
  ORDER BY p.full_name;
$$;


-- ── 6. TA Attendance RPCs (scoped to granted course & served lecturer) ──────────

CREATE OR REPLACE FUNCTION public.ta_sessions(p_subject_id uuid)
RETURNS SETOF public.attendance_sessions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.*
  FROM public.attendance_sessions a
  JOIN public.course_assistants ca
    ON ca.student_id = auth.uid() AND ca.subject_id = p_subject_id
  WHERE public.ta_can(p_subject_id, 'attendance')
    AND public.session_subject_id(a.subject_id, a.subject) = p_subject_id
    AND public.ta_owner_matches_served_lecturer(a.lecturer_id, a.created_by, ca.lecturer_id, auth.uid())
  ORDER BY a.start_time DESC
  LIMIT 40;
$$;

CREATE OR REPLACE FUNCTION public.ta_open_session(
  p_subject_id uuid, p_title text, p_minutes integer,
  p_lat numeric, p_lng numeric, p_radius integer, p_class text, p_week text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id uuid;
  v_lec uuid;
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

  SELECT lecturer_id INTO v_lec
  FROM public.course_assistants
  WHERE student_id = auth.uid() AND subject_id = p_subject_id;

  INSERT INTO public.attendance_sessions (
    title, subject, subject_id, lecturer_id, session_date, start_time, end_time,
    duration_minutes, reference_lat, reference_lng, radius_meters, status, created_by, class_name, week
  )
  SELECT
    left(translate(p_title, '<>"', ''), 120), s.name, s.id, v_lec, current_date, now(),
    now() + make_interval(mins => p_minutes), p_minutes, p_lat, p_lng, p_radius, 'active', auth.uid(),
    left(translate(p_class, '<>"', ''), 40), left(translate(p_week, '<>"', ''), 40)
  FROM public.subjects s WHERE s.id = p_subject_id
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.ta_close_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.attendance_sessions a SET status = 'closed', end_time = now()
  WHERE a.id = p_session_id
    AND public.ta_can(public.session_subject_id(a.subject_id, a.subject), 'attendance')
    AND EXISTS (
      SELECT 1 FROM public.course_assistants ca
      WHERE ca.student_id = auth.uid()
        AND ca.subject_id = public.session_subject_id(a.subject_id, a.subject)
        AND public.ta_owner_matches_served_lecturer(a.lecturer_id, a.created_by, ca.lecturer_id, auth.uid())
    );
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found or not allowed'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.can_manage_session_attendance(p_session_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.attendance_sessions a
    WHERE a.id = p_session_id
      AND (
        public.is_super_admin()
        OR public.lecturer_has_course(a.subject_id, a.subject)
        OR (
          public.ta_can(public.session_subject_id(a.subject_id, a.subject), 'attendance')
          AND EXISTS (
            SELECT 1 FROM public.course_assistants ca
            WHERE ca.student_id = auth.uid()
              AND ca.subject_id = public.session_subject_id(a.subject_id, a.subject)
              AND public.ta_owner_matches_served_lecturer(a.lecturer_id, a.created_by, ca.lecturer_id, auth.uid())
          )
        )
      )
  );
$$;


-- ── 7. TA Results & Course Assessments RPCs ───────────────────────────────────

CREATE OR REPLACE FUNCTION public.ta_course_results(p_subject_id uuid)
RETURNS TABLE (result_id uuid, user_id uuid, full_name text, index_number text,
  score integer, total integer, percentage numeric, original_score integer, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.id, p.id, p.full_name, p.index_number, r.score, r.total, r.percentage, r.original_score, r.created_at
  FROM public.exam_results r
  JOIN public.subjects s ON lower(trim(s.name)) = lower(trim(r.subject))
  JOIN public.profiles p ON p.id = r.user_id
  WHERE s.id = p_subject_id
    AND public.ta_can(p_subject_id, 'results_view')
    AND public.student_in_course(p.id, p_subject_id)
  ORDER BY r.created_at DESC LIMIT 500;
$$;

DROP FUNCTION IF EXISTS public.ta_course_assessments(uuid);
CREATE OR REPLACE FUNCTION public.ta_course_assessments(p_subject_id uuid)
RETURNS TABLE (
  id uuid,
  subject_id uuid,
  subject_name text,
  lecturer_id uuid,
  title text,
  assessment_type text,
  max_marks numeric,
  assessment_date date,
  academic_year text,
  semester text,
  is_published boolean,
  is_finalized boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    ca_tbl.id,
    ca_tbl.subject_id,
    ca_tbl.subject_name,
    ca_tbl.lecturer_id,
    ca_tbl.title,
    ca_tbl.assessment_type,
    ca_tbl.max_marks,
    ca_tbl.assessment_date,
    ca_tbl.academic_year,
    ca_tbl.semester,
    ca_tbl.is_published,
    ca_tbl.is_finalized
  FROM public.course_assessments ca_tbl
  JOIN public.course_assistants ca
    ON ca.student_id = auth.uid() AND ca.subject_id = p_subject_id
  WHERE ca_tbl.subject_id = p_subject_id
    AND public.ta_can(p_subject_id, 'results_view')
    AND public.ta_owner_matches_served_lecturer(ca_tbl.lecturer_id, NULL, ca.lecturer_id, auth.uid())
  ORDER BY ca_tbl.assessment_date DESC, ca_tbl.created_at DESC;
$$;

DROP FUNCTION IF EXISTS public.ta_assessment_scores(uuid);
CREATE OR REPLACE FUNCTION public.ta_assessment_scores(p_assessment_id uuid)
RETURNS TABLE (
  score_id uuid,
  student_id uuid,
  full_name text,
  index_number text,
  marks_obtained numeric,
  percentage numeric,
  grade text,
  is_finalized boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    sas.id,
    p.id,
    p.full_name,
    p.index_number,
    sas.marks_obtained,
    sas.percentage,
    sas.grade,
    sas.is_finalized
  FROM public.course_assessments a
  JOIN public.course_assistants ca
    ON ca.student_id = auth.uid() AND ca.subject_id = a.subject_id
  JOIN public.profiles p
    ON COALESCE(p.role, 'student') = 'student' AND public.student_in_course(p.id, a.subject_id)
  LEFT JOIN public.student_assessment_scores sas
    ON sas.assessment_id = a.id AND sas.student_id = p.id
  WHERE a.id = p_assessment_id
    AND public.ta_can(a.subject_id, 'results_view')
    AND public.ta_owner_matches_served_lecturer(a.lecturer_id, NULL, ca.lecturer_id, auth.uid())
  ORDER BY p.full_name;
$$;

CREATE OR REPLACE FUNCTION public.ta_save_assessment_score(
  p_assessment_id uuid,
  p_student_id uuid,
  p_marks numeric
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_assess public.course_assessments%ROWTYPE;
  v_ca public.course_assistants%ROWTYPE;
BEGIN
  SELECT * INTO v_assess FROM public.course_assessments WHERE id = p_assessment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assessment not found'; END IF;

  SELECT * INTO v_ca FROM public.course_assistants
  WHERE student_id = auth.uid() AND subject_id = v_assess.subject_id;

  IF NOT public.ta_can(v_assess.subject_id, 'results')
     OR NOT public.ta_owner_matches_served_lecturer(v_assess.lecturer_id, NULL, v_ca.lecturer_id, auth.uid()) THEN
    RAISE EXCEPTION 'You are not allowed to edit scores for this assessment';
  END IF;

  IF p_student_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot enter or change your own assessment score';
  END IF;

  IF NOT public.student_in_course(p_student_id, v_assess.subject_id) THEN
    RAISE EXCEPTION 'Student is not enrolled in this course';
  END IF;

  IF v_assess.is_finalized THEN
    RAISE EXCEPTION 'This assessment is finalized and locked';
  END IF;

  INSERT INTO public.student_assessment_scores (assessment_id, student_id, marks_obtained, recorded_by)
  VALUES (p_assessment_id, p_student_id, p_marks, auth.uid())
  ON CONFLICT (assessment_id, student_id) DO UPDATE SET
    marks_obtained = EXCLUDED.marks_obtained,
    recorded_by = auth.uid(),
    updated_at = now();

  INSERT INTO public.academic_audit_logs (
    actor_id, actor_email, actor_role, action, entity_type, entity_id, course_id, student_id, details
  )
  VALUES (
    auth.uid(), auth.jwt() ->> 'email', 'ta', 'assessment_score_saved', 'student_assessment_score',
    p_assessment_id::text, v_assess.subject_id, p_student_id,
    jsonb_build_object('marks', p_marks, 'max_marks', v_assess.max_marks)
  );
END $$;


-- ── 8. TA Materials & Past Questions (supports Lesson Materials & Past Questions) ─

DROP FUNCTION IF EXISTS public.ta_post_material(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.ta_post_material(uuid, text, text, text, text);

CREATE OR REPLACE FUNCTION public.ta_post_material(
  p_subject_id uuid,
  p_title text,
  p_url text,
  p_notes text,
  p_category text DEFAULT 'Lesson Materials'
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_url text := NULLIF(trim(p_url), '');
  v_cat text := CASE WHEN trim(COALESCE(p_category, '')) = 'Past Questions' THEN 'Past Questions' ELSE 'Lesson Materials' END;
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

  INSERT INTO public.lessons (topic, subtopic, type, media_url, content, category, source_type, drive_url, status, created_by)
  SELECT s.name, left(translate(trim(p_title), '<>"''`', ''), 150),
    CASE WHEN v_drive OR v_pdf THEN 'pdf' ELSE 'text' END,
    v_url, translate(COALESCE(p_notes, ''), '<>', ''), v_cat,
    CASE WHEN v_drive THEN 'google_drive' WHEN v_pdf THEN 'pdf_upload' WHEN v_url IS NOT NULL THEN 'link' ELSE 'text' END,
    CASE WHEN v_drive THEN v_url END, 'published', auth.uid()
  FROM public.subjects s WHERE s.id = p_subject_id;
END $$;

DROP FUNCTION IF EXISTS public.ta_my_materials(uuid);
CREATE OR REPLACE FUNCTION public.ta_my_materials(p_subject_id uuid)
RETURNS TABLE (material_id uuid, title text, category text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.id, l.subtopic, l.category, l.created_at
  FROM public.lessons l
  JOIN public.subjects s ON s.name = l.topic
  WHERE s.id = p_subject_id
    AND l.created_by = auth.uid()
    AND public.ta_can(p_subject_id, 'materials')
  ORDER BY l.created_at DESC;
$$;


-- ── 8b. Full Admin/Lecturer Attendance parity for TAs (course + lecturer scoped) ─

CREATE OR REPLACE FUNCTION public.ta_can_manage_session_row(
  p_subject_id uuid,
  p_subject text,
  p_lecturer_id uuid,
  p_created_by uuid
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.course_assistants ca
    WHERE ca.student_id = auth.uid()
      AND ca.subject_id = public.session_subject_id(p_subject_id, p_subject)
      AND public.ta_can(ca.subject_id, 'attendance')
      AND public.ta_owner_matches_served_lecturer(p_lecturer_id, p_created_by, ca.lecturer_id, auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.ta_accessible_session_ids(p_ta_user_id uuid DEFAULT auth.uid())
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT a.id
  FROM public.attendance_sessions a
  JOIN public.course_assistants ca
    ON ca.student_id = COALESCE(p_ta_user_id, auth.uid())
   AND ca.subject_id = public.session_subject_id(a.subject_id, a.subject)
  WHERE (
    COALESCE(p_ta_user_id, auth.uid()) = auth.uid()
    OR public.is_super_admin()
    OR public.is_active_admin()
  )
    AND ca.can_take_attendance = true
    AND public.ta_owner_matches_served_lecturer(a.lecturer_id, a.created_by, ca.lecturer_id, COALESCE(p_ta_user_id, auth.uid()));
$$;

CREATE OR REPLACE FUNCTION public.ta_accessible_assessment_ids(p_ta_user_id uuid DEFAULT auth.uid())
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT a.id
  FROM public.course_assessments a
  JOIN public.course_assistants ca
    ON ca.student_id = COALESCE(p_ta_user_id, auth.uid())
   AND ca.subject_id = public.session_subject_id(a.subject_id, a.subject_name)
  WHERE (
    COALESCE(p_ta_user_id, auth.uid()) = auth.uid()
    OR public.is_super_admin()
    OR public.is_active_admin()
  )
    AND (ca.can_view_results = true OR ca.can_edit_results = true)
    AND public.ta_owner_matches_served_lecturer(a.lecturer_id, NULL, ca.lecturer_id, COALESCE(p_ta_user_id, auth.uid()));
$$;

CREATE OR REPLACE FUNCTION public.ta_can_view_student_row(p_student_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.course_assistants ca
    WHERE ca.student_id = auth.uid()
      AND public.ta_can(ca.subject_id, 'students_or_staff')
      AND (
        public.student_in_course(p_student_id, ca.subject_id)
        OR EXISTS (
          SELECT 1
          FROM public.attendance_submissions sub
          JOIN public.attendance_sessions s ON s.id = sub.session_id
          WHERE sub.user_id = p_student_id
            AND public.session_subject_id(COALESCE(sub.course_id, s.subject_id), s.subject) = ca.subject_id
        )
      )
  );
$$;

-- Automatically pin subject_id and served lecturer_id when a TA creates a session directly
CREATE OR REPLACE FUNCTION public.ta_stamp_session_defaults()
RETURNS trigger AS $$
DECLARE
  v_sid uuid;
  v_lec uuid;
BEGIN
  IF NOT (public.is_super_admin() OR public.is_active_admin() OR public.is_active_lecturer()) THEN
    v_sid := public.session_subject_id(NEW.subject_id, NEW.subject);
    IF v_sid IS NOT NULL AND public.ta_can(v_sid, 'attendance') THEN
      SELECT ca.lecturer_id INTO v_lec
      FROM public.course_assistants ca
      WHERE ca.student_id = auth.uid() AND ca.subject_id = v_sid
      LIMIT 1;
      NEW.subject_id := COALESCE(NEW.subject_id, v_sid);
      IF v_lec IS NOT NULL THEN
        NEW.lecturer_id := v_lec;
      END IF;
      NEW.created_by := COALESCE(NEW.created_by, auth.uid());
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_ta_stamp_session_defaults ON public.attendance_sessions;
CREATE TRIGGER trg_ta_stamp_session_defaults
  BEFORE INSERT ON public.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION public.ta_stamp_session_defaults();

-- Extend profiles & enrollments SELECT RLS to allow TAs to view students in their granted courses
DROP POLICY IF EXISTS "profiles_select_scoped" ON public.profiles;
CREATE POLICY "profiles_select_scoped"
  ON public.profiles FOR SELECT
  USING (
    auth.uid() = id
    OR public.is_super_admin()
    OR (public.is_active_admin() AND role = 'student')
    OR (public.is_active_lecturer() AND public.lecturer_teaches_student(id))
    OR (public.ta_can_view_student_row(id) AND COALESCE(role, 'student') = 'student')
  );

DROP POLICY IF EXISTS "scp_select_scoped" ON public.student_course_preferences;
CREATE POLICY "scp_select_scoped"
  ON public.student_course_preferences FOR SELECT
  USING (
    auth.uid() = user_id
    OR public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, NULL))
    OR public.ta_can(subject_id, 'students_or_staff')
  );

-- Extend attendance_sessions policies for TAs with attendance permission
DROP POLICY IF EXISTS "attendance_sessions_insert_scoped" ON public.attendance_sessions;
CREATE POLICY "attendance_sessions_insert_scoped"
  ON public.attendance_sessions FOR INSERT
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR public.ta_can(public.session_subject_id(subject_id, subject), 'attendance')
  );

DROP POLICY IF EXISTS "attendance_sessions_update_scoped" ON public.attendance_sessions;
CREATE POLICY "attendance_sessions_update_scoped"
  ON public.attendance_sessions FOR UPDATE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR public.ta_can_manage_session_row(subject_id, subject, lecturer_id, created_by)
  )
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR public.ta_can_manage_session_row(subject_id, subject, lecturer_id, created_by)
  );

DROP POLICY IF EXISTS "attendance_sessions_delete_scoped" ON public.attendance_sessions;
CREATE POLICY "attendance_sessions_delete_scoped"
  ON public.attendance_sessions FOR DELETE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR public.ta_can_manage_session_row(subject_id, subject, lecturer_id, created_by)
  );

-- Extend attendance_submissions policies for TAs managing sessions in their granted courses
DROP POLICY IF EXISTS "attendance_submissions_select_scoped" ON public.attendance_submissions;
CREATE POLICY "attendance_submissions_select_scoped"
  ON public.attendance_submissions FOR SELECT
  USING (
    auth.uid() = user_id
    OR public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.attendance_sessions s
        WHERE s.id = session_id AND public.lecturer_has_course(s.subject_id, s.subject)
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.attendance_sessions s
      WHERE s.id = session_id AND public.ta_can_manage_session_row(s.subject_id, s.subject, s.lecturer_id, s.created_by)
    )
  );

DROP POLICY IF EXISTS "attendance_submissions_insert_scoped" ON public.attendance_submissions;
CREATE POLICY "attendance_submissions_insert_scoped"
  ON public.attendance_submissions FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    OR public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.attendance_sessions s
        WHERE s.id = session_id AND public.lecturer_has_course(s.subject_id, s.subject)
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.attendance_sessions s
      WHERE s.id = session_id AND public.ta_can_manage_session_row(s.subject_id, s.subject, s.lecturer_id, s.created_by)
    )
  );

DROP POLICY IF EXISTS "attendance_submissions_update_scoped" ON public.attendance_submissions;
CREATE POLICY "attendance_submissions_update_scoped"
  ON public.attendance_submissions FOR UPDATE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.attendance_sessions s
        WHERE s.id = session_id AND public.lecturer_has_course(s.subject_id, s.subject)
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.attendance_sessions s
      WHERE s.id = session_id AND public.ta_can_manage_session_row(s.subject_id, s.subject, s.lecturer_id, s.created_by)
    )
  );

DROP POLICY IF EXISTS "attendance_submissions_delete_scoped" ON public.attendance_submissions;
CREATE POLICY "attendance_submissions_delete_scoped"
  ON public.attendance_submissions FOR DELETE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.attendance_sessions s
        WHERE s.id = session_id AND public.lecturer_has_course(s.subject_id, s.subject)
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.attendance_sessions s
      WHERE s.id = session_id AND public.ta_can_manage_session_row(s.subject_id, s.subject, s.lecturer_id, s.created_by)
    )
  );

-- Extend attendance_count_adjustments & set_attendance_count for TAs with attendance permission
CREATE TABLE IF NOT EXISTS public.attendance_count_adjustments (
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  adjustment integer NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject_id, student_id)
);
ALTER TABLE public.attendance_count_adjustments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "attendance_counts_select" ON public.attendance_count_adjustments;
CREATE POLICY "attendance_counts_select" ON public.attendance_count_adjustments FOR SELECT
  USING (
    public.is_active_admin()
    OR public.lecturer_has_course(subject_id, NULL)
    OR public.ta_can(subject_id, 'attendance')
  );

CREATE OR REPLACE FUNCTION public.set_attendance_count(p_subject_id uuid, p_student_id uuid, p_adjustment integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT COALESCE(
    public.is_active_admin()
    OR public.lecturer_has_course(p_subject_id, NULL)
    OR public.ta_can(p_subject_id, 'attendance'),
    false
  ) THEN
    RAISE EXCEPTION 'You are not allowed to edit attendance counts for this course';
  END IF;
  IF p_student_id IS NULL OR p_adjustment IS NULL OR abs(p_adjustment) > 1000 THEN
    RAISE EXCEPTION 'Invalid attendance count';
  END IF;
  IF p_adjustment = 0 THEN
    DELETE FROM public.attendance_count_adjustments WHERE subject_id = p_subject_id AND student_id = p_student_id;
  ELSE
    INSERT INTO public.attendance_count_adjustments VALUES (p_subject_id, p_student_id, p_adjustment, auth.uid(), now())
    ON CONFLICT (subject_id, student_id) DO UPDATE SET
      adjustment = EXCLUDED.adjustment, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
END $$;


-- ── 8c. Course Assessments, Scheduled Exams, Results & Materials parity for TAs ─

CREATE OR REPLACE FUNCTION public.ta_can_manage_assessment_row(
  p_subject_id uuid,
  p_subject_name text,
  p_lecturer_id uuid,
  p_perm text
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.course_assistants ca
    WHERE ca.student_id = auth.uid()
      AND ca.subject_id = public.session_subject_id(p_subject_id, p_subject_name)
      AND public.ta_can(ca.subject_id, p_perm)
      AND public.ta_owner_matches_served_lecturer(p_lecturer_id, NULL, ca.lecturer_id, auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.ta_stamp_assessment_defaults()
RETURNS trigger AS $$
DECLARE
  v_sid uuid;
  v_lec uuid;
BEGIN
  IF NOT (public.is_super_admin() OR public.is_active_admin() OR public.is_active_lecturer()) THEN
    v_sid := public.session_subject_id(NEW.subject_id, NEW.subject_name);
    IF v_sid IS NOT NULL AND public.ta_can(v_sid, 'results') THEN
      SELECT ca.lecturer_id INTO v_lec
      FROM public.course_assistants ca
      WHERE ca.student_id = auth.uid() AND ca.subject_id = v_sid
      LIMIT 1;
      NEW.subject_id := COALESCE(NEW.subject_id, v_sid);
      IF v_lec IS NOT NULL THEN
        NEW.lecturer_id := v_lec;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_ta_stamp_assessment_defaults ON public.course_assessments;
CREATE TRIGGER trg_ta_stamp_assessment_defaults
  BEFORE INSERT ON public.course_assessments
  FOR EACH ROW EXECUTE FUNCTION public.ta_stamp_assessment_defaults();

DROP POLICY IF EXISTS "course_assessments_select_scoped" ON public.course_assessments;
CREATE POLICY "course_assessments_select_scoped"
  ON public.course_assessments FOR SELECT
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name))
    OR public.ta_can_manage_assessment_row(subject_id, subject_name, lecturer_id, 'results_view')
    OR (
      is_published = true
      AND EXISTS (
        SELECT 1 FROM public.student_course_preferences scp
        WHERE scp.user_id = auth.uid()
          AND scp.subject_id = course_assessments.subject_id
          AND COALESCE(scp.enrollment_status, 'active') = 'active'
      )
    )
  );

DROP POLICY IF EXISTS "course_assessments_insert_scoped" ON public.course_assessments;
CREATE POLICY "course_assessments_insert_scoped"
  ON public.course_assessments FOR INSERT
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name))
    OR public.ta_can(public.session_subject_id(subject_id, subject_name), 'results')
  );

DROP POLICY IF EXISTS "course_assessments_update_scoped" ON public.course_assessments;
CREATE POLICY "course_assessments_update_scoped"
  ON public.course_assessments FOR UPDATE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name) AND is_finalized = false)
    OR (public.ta_can_manage_assessment_row(subject_id, subject_name, lecturer_id, 'results') AND is_finalized = false)
  )
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name))
    OR public.ta_can_manage_assessment_row(subject_id, subject_name, lecturer_id, 'results')
  );

DROP POLICY IF EXISTS "course_assessments_delete_scoped" ON public.course_assessments;
CREATE POLICY "course_assessments_delete_scoped"
  ON public.course_assessments FOR DELETE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name) AND is_finalized = false)
    OR (public.ta_can_manage_assessment_row(subject_id, subject_name, lecturer_id, 'results') AND is_finalized = false)
  );

-- Extend student_assessment_scores for TAs (never own score, never finalized)
DROP POLICY IF EXISTS "sas_select_scoped" ON public.student_assessment_scores;
CREATE POLICY "sas_select_scoped"
  ON public.student_assessment_scores FOR SELECT
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id AND public.lecturer_has_course(ca.subject_id, ca.subject_name)
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.course_assessments ca
      WHERE ca.id = assessment_id
        AND public.ta_can_manage_assessment_row(ca.subject_id, ca.subject_name, ca.lecturer_id, 'results_view')
    )
    OR (
      auth.uid() = student_id
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id AND ca.is_published = true
      )
    )
  );

DROP POLICY IF EXISTS "sas_insert_scoped" ON public.student_assessment_scores;
CREATE POLICY "sas_insert_scoped"
  ON public.student_assessment_scores FOR INSERT
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id AND ca.is_finalized = false
          AND public.lecturer_has_course(ca.subject_id, ca.subject_name)
      )
    )
    OR (
      student_id IS DISTINCT FROM auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id AND ca.is_finalized = false
          AND public.ta_can_manage_assessment_row(ca.subject_id, ca.subject_name, ca.lecturer_id, 'results')
      )
    )
  );

DROP POLICY IF EXISTS "sas_update_scoped" ON public.student_assessment_scores;
CREATE POLICY "sas_update_scoped"
  ON public.student_assessment_scores FOR UPDATE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND is_finalized = false
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id AND ca.is_finalized = false
          AND public.lecturer_has_course(ca.subject_id, ca.subject_name)
      )
    )
    OR (
      student_id IS DISTINCT FROM auth.uid()
      AND is_finalized = false
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id AND ca.is_finalized = false
          AND public.ta_can_manage_assessment_row(ca.subject_id, ca.subject_name, ca.lecturer_id, 'results')
      )
    )
  );

DROP POLICY IF EXISTS "sas_delete_scoped" ON public.student_assessment_scores;
CREATE POLICY "sas_delete_scoped"
  ON public.student_assessment_scores FOR DELETE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND is_finalized = false
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id AND ca.is_finalized = false
          AND public.lecturer_has_course(ca.subject_id, ca.subject_name)
      )
    )
    OR (
      student_id IS DISTINCT FROM auth.uid()
      AND is_finalized = false
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id AND ca.is_finalized = false
          AND public.ta_can_manage_assessment_row(ca.subject_id, ca.subject_name, ca.lecturer_id, 'results')
      )
    )
  );

-- Scheduled Exams & Mock Exam Results for TAs
CREATE OR REPLACE FUNCTION public.ta_stamp_exam_defaults()
RETURNS trigger AS $$
BEGIN
  IF NEW.subject_id IS NULL AND NEW.subject IS NOT NULL THEN
    NEW.subject_id := public.session_subject_id(NULL, NEW.subject);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_ta_stamp_exam_defaults ON public.scheduled_exams;
CREATE TRIGGER trg_ta_stamp_exam_defaults
  BEFORE INSERT ON public.scheduled_exams
  FOR EACH ROW EXECUTE FUNCTION public.ta_stamp_exam_defaults();

DROP POLICY IF EXISTS "scheduled_exams_insert_scoped" ON public.scheduled_exams;
CREATE POLICY "scheduled_exams_insert_scoped"
  ON public.scheduled_exams FOR INSERT
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR public.ta_can(public.session_subject_id(subject_id, subject), 'results')
  );

DROP POLICY IF EXISTS "scheduled_exams_update_scoped" ON public.scheduled_exams;
CREATE POLICY "scheduled_exams_update_scoped"
  ON public.scheduled_exams FOR UPDATE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR public.ta_can(public.session_subject_id(subject_id, subject), 'results')
  );

DROP POLICY IF EXISTS "scheduled_exams_delete_scoped" ON public.scheduled_exams;
CREATE POLICY "scheduled_exams_delete_scoped"
  ON public.scheduled_exams FOR DELETE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR public.ta_can(public.session_subject_id(subject_id, subject), 'results')
  );

DROP POLICY IF EXISTS "exam_results_select_scoped" ON public.exam_results;
CREATE POLICY "exam_results_select_scoped"
  ON public.exam_results FOR SELECT
  USING (
    auth.uid() = user_id
    OR public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND public.lecturer_has_course(NULL, subject)
      AND public.lecturer_teaches_student(user_id)
    )
    OR (
      public.ta_can(public.session_subject_id(NULL, subject), 'results_view')
      AND public.ta_can_view_student_row(user_id)
    )
  );

-- Lessons, Past Questions & Storage uploads for TAs with can_post_materials
CREATE OR REPLACE FUNCTION public.ta_stamp_created_by()
RETURNS trigger AS $$
BEGIN
  IF NEW.created_by IS NULL THEN
    NEW.created_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_lessons_stamp_created_by ON public.lessons;
CREATE TRIGGER trg_lessons_stamp_created_by
  BEFORE INSERT ON public.lessons
  FOR EACH ROW EXECUTE FUNCTION public.ta_stamp_created_by();

DROP POLICY IF EXISTS "lessons_insert_ta" ON public.lessons;
CREATE POLICY "lessons_insert_ta"
  ON public.lessons FOR INSERT
  WITH CHECK (
    public.ta_can(public.session_subject_id(NULL, topic), 'materials')
  );

DROP POLICY IF EXISTS "lessons_update_ta" ON public.lessons;
CREATE POLICY "lessons_update_ta"
  ON public.lessons FOR UPDATE
  USING (
    created_by = auth.uid()
    AND public.ta_can(public.session_subject_id(NULL, topic), 'materials')
  )
  WITH CHECK (
    created_by = auth.uid()
    AND public.ta_can(public.session_subject_id(NULL, topic), 'materials')
  );

DROP POLICY IF EXISTS "lessons_delete_ta" ON public.lessons;
CREATE POLICY "lessons_delete_ta"
  ON public.lessons FOR DELETE
  USING (
    created_by = auth.uid()
    AND public.ta_can(public.session_subject_id(NULL, topic), 'materials')
  );

DO $$
BEGIN
  IF to_regclass('public.past_questions') IS NOT NULL THEN
    ALTER TABLE public.past_questions
      ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id);
    EXECUTE 'DROP TRIGGER IF EXISTS trg_pq_stamp_created_by ON public.past_questions';
    EXECUTE 'CREATE TRIGGER trg_pq_stamp_created_by BEFORE INSERT ON public.past_questions FOR EACH ROW EXECUTE FUNCTION public.ta_stamp_created_by()';
    EXECUTE 'DROP POLICY IF EXISTS "past_questions_insert_ta" ON public.past_questions';
    EXECUTE 'CREATE POLICY "past_questions_insert_ta" ON public.past_questions FOR INSERT WITH CHECK (public.ta_can(public.session_subject_id(NULL, subject), ''materials''))';
    EXECUTE 'DROP POLICY IF EXISTS "past_questions_update_ta" ON public.past_questions';
    EXECUTE 'CREATE POLICY "past_questions_update_ta" ON public.past_questions FOR UPDATE USING (created_by = auth.uid() AND public.ta_can(public.session_subject_id(NULL, subject), ''materials'')) WITH CHECK (created_by = auth.uid() AND public.ta_can(public.session_subject_id(NULL, subject), ''materials''))';
    EXECUTE 'DROP POLICY IF EXISTS "past_questions_delete_ta" ON public.past_questions';
    EXECUTE 'CREATE POLICY "past_questions_delete_ta" ON public.past_questions FOR DELETE USING (created_by = auth.uid() AND public.ta_can(public.session_subject_id(NULL, subject), ''materials''))';
  END IF;
END $$;

DROP POLICY IF EXISTS "TA can upload any lesson materials" ON storage.objects;
CREATE POLICY "TA can upload any lesson materials" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'lesson-materials'
    AND public.is_material_ta()
  );

DROP POLICY IF EXISTS "TA can update lesson materials" ON storage.objects;
CREATE POLICY "TA can update lesson materials" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'lesson-materials' AND public.is_material_ta())
  WITH CHECK (bucket_id = 'lesson-materials' AND public.is_material_ta());

DROP POLICY IF EXISTS "TA can delete lesson materials" ON storage.objects;
CREATE POLICY "TA can delete lesson materials" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'lesson-materials' AND public.is_material_ta());


-- ── 9. Grants ─────────────────────────────────────────────────────────────────

REVOKE ALL ON FUNCTION public.admin_list_lecturers_and_courses() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_course_assistants(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lecturer_search_ta_candidates(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_course_assessments(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_assessment_scores(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_save_assessment_score(uuid, uuid, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_can_manage_session_row(uuid, text, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_accessible_session_ids(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_accessible_assessment_ids(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_owner_matches_served_lecturer(uuid, uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_can_view_student_row(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ta_can_manage_assessment_row(uuid, text, uuid, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.admin_list_lecturers_and_courses() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_course_assistants(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lecturer_search_ta_candidates(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_course_assessments(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_assessment_scores(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_save_assessment_score(uuid, uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_can_manage_session_row(uuid, text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_accessible_session_ids(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_accessible_assessment_ids(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_owner_matches_served_lecturer(uuid, uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_can_view_student_row(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ta_can_manage_assessment_row(uuid, text, uuid, text) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
