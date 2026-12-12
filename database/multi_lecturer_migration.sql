-- ==============================================================================
-- PREPTRACK — MULTI-LECTURER ACADEMIC MANAGEMENT SYSTEM MIGRATION
-- File: database/multi_lecturer_migration.sql
--
-- Description:
--   Upgrades PrepTrack to support Super Admin, Lecturers, and Students with:
--     1. Extended profiles (staff_id, programme, academic_level, academic_year, semester, course)
--     2. Extended subjects (course_code, programme, academic_level, description)
--     3. Extended student_course_preferences (academic_year, semester, programme, academic_level, enrollment_status)
--     4. New lecturer_profiles & lecturer_course_assignments tables
--     5. Extended attendance_sessions & attendance_submissions (present/absent/late + lecturer roll-call)
--     6. New course_assessments & student_assessment_scores tables (with max_marks & finalized locks)
--     7. New academic_audit_logs table + automatic PostgreSQL audit triggers
--     8. Strict Row Level Security (RLS) across all academic tables
--     9. Safe display-name & exam-ranking RPCs so tightening profiles RLS preserves comments/leaderboards
--
-- Safety & Idempotency:
--   - Safe to run multiple times in Supabase SQL Editor.
--   - Preserves all existing student profiles, courses, attendance, exams, and results.
-- ==============================================================================


-- ── 1. EXTEND EXISTING CORE TABLES ────────────────────────────────────────────

-- 1a. Extend public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS staff_id text,
  ADD COLUMN IF NOT EXISTS programme text,
  ADD COLUMN IF NOT EXISTS academic_level text,
  ADD COLUMN IF NOT EXISTS academic_year text,
  ADD COLUMN IF NOT EXISTS semester text,
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS course text;

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_programme_level ON public.profiles(programme, academic_level);

-- 1b. Extend public.subjects (Courses)
ALTER TABLE public.subjects
  ADD COLUMN IF NOT EXISTS course_code text,
  ADD COLUMN IF NOT EXISTS programme text,
  ADD COLUMN IF NOT EXISTS academic_level text,
  ADD COLUMN IF NOT EXISTS description text;

-- 1c. Extend public.student_course_preferences (Student Course Enrollments)
ALTER TABLE public.student_course_preferences
  ADD COLUMN IF NOT EXISTS academic_year text DEFAULT '2025/2026',
  ADD COLUMN IF NOT EXISTS semester text DEFAULT 'Semester 1',
  ADD COLUMN IF NOT EXISTS programme text,
  ADD COLUMN IF NOT EXISTS academic_level text,
  ADD COLUMN IF NOT EXISTS enrollment_status text DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS enrolled_by uuid REFERENCES auth.users(id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'student_course_preferences_status_check'
      AND conrelid = 'public.student_course_preferences'::regclass
  ) THEN
    ALTER TABLE public.student_course_preferences
      ADD CONSTRAINT student_course_preferences_status_check
      CHECK (enrollment_status IN ('active', 'completed', 'dropped'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_scp_year_sem ON public.student_course_preferences(academic_year, semester);


-- ── 2. NEW LECTURER & ASSIGNMENT TABLES ───────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.lecturer_profiles (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL UNIQUE,
  staff_id text NOT NULL UNIQUE,
  full_name text NOT NULL,
  email text NOT NULL,
  phone text,
  department text,
  title text DEFAULT 'Lecturer',
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lecturer_profiles_user_id ON public.lecturer_profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_lecturer_profiles_active ON public.lecturer_profiles(is_active);

CREATE TABLE IF NOT EXISTS public.lecturer_course_assignments (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  lecturer_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  subject_id uuid REFERENCES public.subjects(id) ON DELETE CASCADE NOT NULL,
  programme text NOT NULL DEFAULT 'General',
  academic_level text NOT NULL DEFAULT 'All Levels',
  semester text NOT NULL DEFAULT 'Semester 1',
  academic_year text NOT NULL DEFAULT '2025/2026',
  is_active boolean NOT NULL DEFAULT true,
  assigned_by uuid REFERENCES auth.users(id),
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW(),
  UNIQUE(lecturer_user_id, subject_id, academic_year, semester, programme, academic_level)
);

CREATE INDEX IF NOT EXISTS idx_lca_lecturer ON public.lecturer_course_assignments(lecturer_user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_lca_subject ON public.lecturer_course_assignments(subject_id, is_active);


-- ── 3. ROLE & AUTHORIZATION HELPER FUNCTIONS (SECURITY DEFINER) ───────────────

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean AS $$
BEGIN
  RETURN COALESCE(
    (current_setting('request.jwt.claims', true)::json->>'email') = 'atoopase@gmail.com',
    false
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean AS $$
DECLARE
  v_ok boolean := false;
BEGIN
  IF public.is_super_admin() THEN
    RETURN true;
  END IF;
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND (blocked_until IS NULL OR blocked_until <= NOW())
  ) INTO v_ok;
  RETURN COALESCE(v_ok, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- Backward-compatible alias used by document_uploads_upgrade.sql and admin_migration.sql
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean AS $$
BEGIN
  RETURN public.is_active_admin();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.is_active_lecturer()
RETURNS boolean AS $$
DECLARE
  v_ok boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN public.lecturer_profiles lp ON lp.user_id = p.id
    WHERE p.id = auth.uid()
      AND p.role = 'lecturer'
      AND lp.is_active = true
      AND (p.blocked_until IS NULL OR p.blocked_until <= NOW())
  ) INTO v_ok;
  RETURN COALESCE(v_ok, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.lecturer_has_course(
  p_subject_id uuid DEFAULT NULL,
  p_subject_name text DEFAULT NULL
)
RETURNS boolean AS $$
DECLARE
  v_ok boolean := false;
BEGIN
  IF NOT public.is_active_lecturer() THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.lecturer_course_assignments lca
    JOIN public.subjects s ON s.id = lca.subject_id
    WHERE lca.lecturer_user_id = auth.uid()
      AND lca.is_active = true
      AND (
        (p_subject_id IS NOT NULL AND lca.subject_id = p_subject_id)
        OR (
          p_subject_name IS NOT NULL
          AND TRIM(p_subject_name) <> ''
          AND LOWER(TRIM(s.name)) = LOWER(TRIM(p_subject_name))
        )
      )
  ) INTO v_ok;

  RETURN COALESCE(v_ok, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.lecturer_teaches_student(p_student_id uuid)
RETURNS boolean AS $$
DECLARE
  v_ok boolean := false;
BEGIN
  IF NOT public.is_active_lecturer() OR p_student_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.lecturer_course_assignments lca
    JOIN public.student_course_preferences scp ON scp.subject_id = lca.subject_id
    WHERE lca.lecturer_user_id = auth.uid()
      AND lca.is_active = true
      AND scp.user_id = p_student_id
      AND COALESCE(scp.enrollment_status, 'active') = 'active'
  ) INTO v_ok;

  IF v_ok THEN
    RETURN true;
  END IF;

  -- Fallback check if legacy student only has profiles.course set
  SELECT EXISTS (
    SELECT 1
    FROM public.lecturer_course_assignments lca
    JOIN public.subjects s ON s.id = lca.subject_id
    JOIN public.profiles sp ON sp.id = p_student_id
    WHERE lca.lecturer_user_id = auth.uid()
      AND lca.is_active = true
      AND sp.course IS NOT NULL
      AND LOWER(TRIM(sp.course)) = LOWER(TRIM(s.name))
  ) INTO v_ok;

  RETURN COALESCE(v_ok, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- Protect sensitive profile role/permission fields from non-super-admin mutation
CREATE OR REPLACE FUNCTION public.prevent_role_elevation()
RETURNS trigger AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    NEW.role              := OLD.role;
    NEW.admin_permissions := OLD.admin_permissions;
    NEW.blocked_until     := OLD.blocked_until;
    NEW.staff_id          := OLD.staff_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_prevent_role_elevation ON public.profiles;
CREATE TRIGGER trg_prevent_role_elevation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_role_elevation();


-- ── 4. EXTEND ATTENDANCE TABLES & VALIDATION ──────────────────────────────────

ALTER TABLE public.attendance_sessions
  ADD COLUMN IF NOT EXISTS subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lecturer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS academic_year text DEFAULT '2025/2026',
  ADD COLUMN IF NOT EXISTS semester text DEFAULT 'Semester 1',
  ADD COLUMN IF NOT EXISTS programme text,
  ADD COLUMN IF NOT EXISTS academic_level text;

-- Backfill subject_id on existing attendance_sessions where possible
UPDATE public.attendance_sessions a
SET subject_id = s.id
FROM public.subjects s
WHERE a.subject_id IS NULL
  AND a.subject IS NOT NULL
  AND LOWER(TRIM(a.subject)) = LOWER(TRIM(s.name));

ALTER TABLE public.attendance_submissions
  ADD COLUMN IF NOT EXISTS attendance_status text NOT NULL DEFAULT 'present',
  ADD COLUMN IF NOT EXISTS marked_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS course_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'attendance_submissions_status_check'
      AND conrelid = 'public.attendance_submissions'::regclass
  ) THEN
    ALTER TABLE public.attendance_submissions
      ADD CONSTRAINT attendance_submissions_status_check
      CHECK (attendance_status IN ('present', 'absent', 'late'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_attendance_sessions_subject_id ON public.attendance_sessions(subject_id);
CREATE INDEX IF NOT EXISTS idx_attendance_submissions_course_id ON public.attendance_submissions(course_id);

-- Update attendance validation trigger to allow authorized lecturers / super admin manual marking
-- while preserving strict server-side GPS validation for student self-submissions.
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
     OR public.lecturer_has_course(v_session.subject_id, v_session.subject) THEN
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

DROP TRIGGER IF EXISTS trg_validate_attendance ON public.attendance_submissions;
CREATE TRIGGER trg_validate_attendance
  BEFORE INSERT ON public.attendance_submissions
  FOR EACH ROW EXECUTE FUNCTION public.validate_attendance_submission();


-- ── 5. ASSESSMENTS & SCORES TABLES ────────────────────────────────────────────

-- Extend scheduled_exams with optional subject_id & creator for lecturer scoping
ALTER TABLE public.scheduled_exams
  ADD COLUMN IF NOT EXISTS subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS academic_year text DEFAULT '2025/2026',
  ADD COLUMN IF NOT EXISTS semester text DEFAULT 'Semester 1';

UPDATE public.scheduled_exams se
SET subject_id = s.id
FROM public.subjects s
WHERE se.subject_id IS NULL
  AND se.subject IS NOT NULL
  AND LOWER(TRIM(se.subject)) = LOWER(TRIM(s.name));

-- Grading helper matching PrepTrack's existing js/results.js scale
CREATE OR REPLACE FUNCTION public.compute_preptrack_grade(p_percentage numeric)
RETURNS text AS $$
BEGIN
  IF p_percentage IS NULL THEN RETURN NULL; END IF;
  IF p_percentage >= 80 THEN RETURN 'A1'; END IF;
  IF p_percentage >= 70 THEN RETURN 'B2'; END IF;
  IF p_percentage >= 65 THEN RETURN 'B3'; END IF;
  IF p_percentage >= 60 THEN RETURN 'C4'; END IF;
  IF p_percentage >= 55 THEN RETURN 'C5'; END IF;
  IF p_percentage >= 50 THEN RETURN 'C6'; END IF;
  IF p_percentage >= 45 THEN RETURN 'D7'; END IF;
  IF p_percentage >= 40 THEN RETURN 'E8'; END IF;
  RETURN 'F9';
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE TABLE IF NOT EXISTS public.course_assessments (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  subject_id uuid REFERENCES public.subjects(id) ON DELETE CASCADE NOT NULL,
  subject_name text NOT NULL,
  lecturer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title text NOT NULL,
  assessment_type text NOT NULL CHECK (
    assessment_type IN ('class_test', 'quiz', 'assignment', 'practical', 'mid_semester', 'exam')
  ),
  max_marks numeric(7,2) NOT NULL CHECK (max_marks > 0),
  assessment_date date NOT NULL DEFAULT CURRENT_DATE,
  academic_year text NOT NULL DEFAULT '2025/2026',
  semester text NOT NULL DEFAULT 'Semester 1',
  programme text,
  academic_level text,
  instructions text,
  is_published boolean NOT NULL DEFAULT false,
  is_finalized boolean NOT NULL DEFAULT false,
  finalized_at timestamptz,
  finalized_by uuid REFERENCES auth.users(id),
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_course_assessments_subject ON public.course_assessments(subject_id, academic_year, semester);
CREATE INDEX IF NOT EXISTS idx_course_assessments_lecturer ON public.course_assessments(lecturer_id);

CREATE TABLE IF NOT EXISTS public.student_assessment_scores (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  assessment_id uuid REFERENCES public.course_assessments(id) ON DELETE CASCADE NOT NULL,
  student_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  marks_obtained numeric(7,2) NOT NULL CHECK (marks_obtained >= 0),
  percentage numeric(6,2),
  grade text,
  lecturer_comment text,
  recorded_by uuid REFERENCES auth.users(id),
  is_finalized boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW(),
  UNIQUE(assessment_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_sas_assessment ON public.student_assessment_scores(assessment_id);
CREATE INDEX IF NOT EXISTS idx_sas_student ON public.student_assessment_scores(student_id);

-- Server-side trigger: validate marks <= max_marks, lock finalized results, compute percentage & grade
CREATE OR REPLACE FUNCTION public.validate_assessment_score()
RETURNS trigger AS $$
DECLARE
  v_assessment public.course_assessments%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT * INTO v_assessment FROM public.course_assessments WHERE id = OLD.assessment_id;
    IF (OLD.is_finalized OR COALESCE(v_assessment.is_finalized, false)) AND NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Finalized assessment scores cannot be deleted without Super Admin authorization';
    END IF;
    RETURN OLD;
  END IF;

  SELECT * INTO v_assessment FROM public.course_assessments WHERE id = NEW.assessment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced course assessment does not exist';
  END IF;

  IF TG_OP = 'UPDATE' AND (OLD.is_finalized OR v_assessment.is_finalized) AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Finalized assessment scores cannot be modified without Super Admin authorization';
  END IF;

  IF TG_OP = 'INSERT' AND v_assessment.is_finalized AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Cannot add scores to a finalized assessment';
  END IF;

  IF NEW.marks_obtained < 0 THEN
    RAISE EXCEPTION 'Marks obtained (%) cannot be negative', NEW.marks_obtained;
  END IF;

  IF NEW.marks_obtained > v_assessment.max_marks THEN
    RAISE EXCEPTION 'Marks obtained (%) cannot exceed maximum marks (%)', NEW.marks_obtained, v_assessment.max_marks;
  END IF;

  NEW.percentage := ROUND((NEW.marks_obtained / v_assessment.max_marks) * 100.0, 1);
  NEW.grade := public.compute_preptrack_grade(NEW.percentage);
  NEW.recorded_by := COALESCE(auth.uid(), NEW.recorded_by);
  NEW.updated_at := NOW();

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_validate_assessment_score ON public.student_assessment_scores;
CREATE TRIGGER trg_validate_assessment_score
  BEFORE INSERT OR UPDATE OR DELETE ON public.student_assessment_scores
  FOR EACH ROW EXECUTE FUNCTION public.validate_assessment_score();


-- ── 6. ACADEMIC AUDIT LOGS & AUTOMATIC TRIGGERS ───────────────────────────────

CREATE TABLE IF NOT EXISTS public.academic_audit_logs (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email text,
  actor_role text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  course_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  student_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  details jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created_at ON public.academic_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON public.academic_audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_course ON public.academic_audit_logs(course_id);
CREATE INDEX IF NOT EXISTS idx_audit_student ON public.academic_audit_logs(student_id);

CREATE OR REPLACE FUNCTION public.write_academic_audit_trigger()
RETURNS trigger AS $$
DECLARE
  v_actor_id    uuid := auth.uid();
  v_actor_email text;
  v_actor_role  text;
  v_action      text;
  v_entity_type text := TG_ARGV[0];
  v_entity_id   text;
  v_course_id   uuid;
  v_student_id  uuid;
  v_details     jsonb := '{}'::jsonb;
BEGIN
  v_actor_email := NULLIF(current_setting('request.jwt.claims', true)::json->>'email', '');
  IF v_actor_id IS NOT NULL THEN
    SELECT role INTO v_actor_role FROM public.profiles WHERE id = v_actor_id;
  END IF;
  IF public.is_super_admin() THEN
    v_actor_role := 'super_admin';
  END IF;

  IF v_entity_type = 'lecturer_profile' THEN
    IF TG_OP = 'INSERT' THEN
      v_action := 'lecturer_created';
      v_entity_id := NEW.id::text;
      v_details := jsonb_build_object('staff_id', NEW.staff_id, 'email', NEW.email, 'full_name', NEW.full_name);
    ELSIF TG_OP = 'UPDATE' THEN
      v_action := CASE WHEN NEW.is_active IS DISTINCT FROM OLD.is_active THEN
        CASE WHEN NEW.is_active THEN 'lecturer_activated' ELSE 'lecturer_suspended' END
        ELSE 'lecturer_updated' END;
      v_entity_id := NEW.id::text;
      v_details := jsonb_build_object('staff_id', NEW.staff_id, 'is_active', NEW.is_active);
    ELSE
      v_action := 'lecturer_deleted';
      v_entity_id := OLD.id::text;
    END IF;

  ELSIF v_entity_type = 'course_assignment' THEN
    IF TG_OP = 'INSERT' THEN
      v_action := 'course_assigned';
      v_entity_id := NEW.id::text;
      v_course_id := NEW.subject_id;
      v_details := jsonb_build_object('lecturer_user_id', NEW.lecturer_user_id, 'programme', NEW.programme, 'level', NEW.academic_level, 'semester', NEW.semester, 'academic_year', NEW.academic_year);
    ELSIF TG_OP = 'UPDATE' THEN
      v_action := 'course_assignment_updated';
      v_entity_id := NEW.id::text;
      v_course_id := NEW.subject_id;
      v_details := jsonb_build_object('is_active', NEW.is_active, 'semester', NEW.semester, 'academic_year', NEW.academic_year);
    ELSE
      v_action := 'course_assignment_removed';
      v_entity_id := OLD.id::text;
      v_course_id := OLD.subject_id;
    END IF;

  ELSIF v_entity_type = 'assessment' THEN
    IF TG_OP = 'INSERT' THEN
      v_action := 'assessment_created';
      v_entity_id := NEW.id::text;
      v_course_id := NEW.subject_id;
      v_details := jsonb_build_object('title', NEW.title, 'type', NEW.assessment_type, 'max_marks', NEW.max_marks);
    ELSIF TG_OP = 'UPDATE' THEN
      v_action := CASE WHEN NEW.is_finalized AND NOT OLD.is_finalized THEN 'assessment_finalized'
                       WHEN NEW.is_published IS DISTINCT FROM OLD.is_published THEN
                         CASE WHEN NEW.is_published THEN 'assessment_published' ELSE 'assessment_unpublished' END
                       ELSE 'assessment_updated' END;
      v_entity_id := NEW.id::text;
      v_course_id := NEW.subject_id;
      v_details := jsonb_build_object('title', NEW.title, 'is_finalized', NEW.is_finalized, 'is_published', NEW.is_published);
    ELSE
      v_action := 'assessment_deleted';
      v_entity_id := OLD.id::text;
      v_course_id := OLD.subject_id;
    END IF;

  ELSIF v_entity_type = 'assessment_score' THEN
    IF TG_OP = 'DELETE' THEN
      v_action := 'score_deleted';
      v_entity_id := OLD.id::text;
      v_student_id := OLD.student_id;
    ELSE
      v_action := CASE WHEN TG_OP = 'INSERT' THEN 'score_recorded' ELSE 'score_updated' END;
      v_entity_id := NEW.id::text;
      v_student_id := NEW.student_id;
      SELECT subject_id INTO v_course_id FROM public.course_assessments WHERE id = NEW.assessment_id;
      v_details := jsonb_build_object('assessment_id', NEW.assessment_id, 'marks', NEW.marks_obtained, 'grade', NEW.grade);
    END IF;

  ELSIF v_entity_type = 'attendance' THEN
    -- Only log staff/lecturer-marked attendance changes (or verification overrides)
    IF TG_OP = 'UPDATE' AND (NEW.verification_status IS DISTINCT FROM OLD.verification_status OR NEW.attendance_status IS DISTINCT FROM OLD.attendance_status) THEN
      v_action := 'attendance_updated';
      v_entity_id := NEW.id::text;
      v_student_id := NEW.user_id;
      v_course_id := NEW.course_id;
      v_details := jsonb_build_object('session_id', NEW.session_id, 'attendance_status', NEW.attendance_status, 'verification_status', NEW.verification_status);
    ELSIF TG_OP = 'INSERT' AND NEW.marked_by IS NOT NULL THEN
      v_action := 'attendance_marked';
      v_entity_id := NEW.id::text;
      v_student_id := NEW.user_id;
      v_course_id := NEW.course_id;
      v_details := jsonb_build_object('session_id', NEW.session_id, 'attendance_status', NEW.attendance_status);
    ELSE
      RETURN COALESCE(NEW, OLD);
    END IF;
  END IF;

  INSERT INTO public.academic_audit_logs (
    actor_id, actor_email, actor_role, action, entity_type, entity_id, course_id, student_id, details
  ) VALUES (
    v_actor_id, v_actor_email, COALESCE(v_actor_role, 'system'), v_action, v_entity_type, v_entity_id, v_course_id, v_student_id, v_details
  );

  RETURN COALESCE(NEW, OLD);
EXCEPTION
  WHEN OTHERS THEN
    RAISE WARNING 'Academic audit trigger skipped: %', SQLERRM;
    RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_audit_lecturer_profiles ON public.lecturer_profiles;
CREATE TRIGGER trg_audit_lecturer_profiles
  AFTER INSERT OR UPDATE OR DELETE ON public.lecturer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.write_academic_audit_trigger('lecturer_profile');

DROP TRIGGER IF EXISTS trg_audit_course_assignments ON public.lecturer_course_assignments;
CREATE TRIGGER trg_audit_course_assignments
  AFTER INSERT OR UPDATE OR DELETE ON public.lecturer_course_assignments
  FOR EACH ROW EXECUTE FUNCTION public.write_academic_audit_trigger('course_assignment');

DROP TRIGGER IF EXISTS trg_audit_course_assessments ON public.course_assessments;
CREATE TRIGGER trg_audit_course_assessments
  AFTER INSERT OR UPDATE OR DELETE ON public.course_assessments
  FOR EACH ROW EXECUTE FUNCTION public.write_academic_audit_trigger('assessment');

DROP TRIGGER IF EXISTS trg_audit_assessment_scores ON public.student_assessment_scores;
CREATE TRIGGER trg_audit_assessment_scores
  AFTER INSERT OR UPDATE OR DELETE ON public.student_assessment_scores
  FOR EACH ROW EXECUTE FUNCTION public.write_academic_audit_trigger('assessment_score');

DROP TRIGGER IF EXISTS trg_audit_attendance_submissions ON public.attendance_submissions;
CREATE TRIGGER trg_audit_attendance_submissions
  AFTER INSERT OR UPDATE ON public.attendance_submissions
  FOR EACH ROW EXECUTE FUNCTION public.write_academic_audit_trigger('attendance');


-- ── 7. SAFE PUBLIC DISPLAY HELPERS (COMMENTS & RANKINGS) ──────────────────────

CREATE OR REPLACE FUNCTION public.get_display_names_for_ids(p_user_ids uuid[] DEFAULT NULL)
RETURNS TABLE(id uuid, full_name text) AS $$
BEGIN
  RETURN QUERY
  SELECT p.id, p.full_name
  FROM public.profiles p
  WHERE p_user_ids IS NULL OR p.id = ANY(p_user_ids);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.get_exam_rankings_safe(p_scheduled_exam_id uuid)
RETURNS TABLE(id uuid, user_id uuid, percentage numeric, full_name text) AS $$
BEGIN
  RETURN QUERY
  SELECT er.id, er.user_id, er.percentage, p.full_name
  FROM public.exam_results er
  LEFT JOIN public.profiles p ON p.id = er.user_id
  WHERE er.scheduled_exam_id = p_scheduled_exam_id
  ORDER BY er.percentage DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;


-- ── 8. STRICT ROW LEVEL SECURITY (RLS) POLICIES ───────────────────────────────

-- 8a. profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public profiles are viewable by everyone." ON public.profiles;
DROP POLICY IF EXISTS "profiles_select_all" ON public.profiles;
DROP POLICY IF EXISTS "profiles_select_scoped" ON public.profiles;
CREATE POLICY "profiles_select_scoped"
  ON public.profiles FOR SELECT
  USING (
    auth.uid() = id
    OR public.is_super_admin()
    OR (public.is_active_admin() AND role = 'student')
    OR (public.is_active_lecturer() AND public.lecturer_teaches_student(id))
  );

DROP POLICY IF EXISTS "profiles_update_superadmin" ON public.profiles;
CREATE POLICY "profiles_update_superadmin"
  ON public.profiles FOR UPDATE
  USING (public.is_super_admin());

DROP POLICY IF EXISTS "profiles_update_admin_students" ON public.profiles;
CREATE POLICY "profiles_update_admin_students"
  ON public.profiles FOR UPDATE
  USING (public.is_active_admin() AND role = 'student');

-- 8b. lecturer_profiles (Super Admin manages; Lecturer reads own profile only)
ALTER TABLE public.lecturer_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "lecturer_profiles_select" ON public.lecturer_profiles;
CREATE POLICY "lecturer_profiles_select"
  ON public.lecturer_profiles FOR SELECT
  USING (public.is_super_admin() OR auth.uid() = user_id);

DROP POLICY IF EXISTS "lecturer_profiles_manage_superadmin" ON public.lecturer_profiles;
CREATE POLICY "lecturer_profiles_manage_superadmin"
  ON public.lecturer_profiles FOR ALL
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 8c. lecturer_course_assignments (Super Admin manages; Lecturer reads own assignments)
ALTER TABLE public.lecturer_course_assignments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "lca_select_scoped" ON public.lecturer_course_assignments;
CREATE POLICY "lca_select_scoped"
  ON public.lecturer_course_assignments FOR SELECT
  USING (public.is_super_admin() OR auth.uid() = lecturer_user_id);

DROP POLICY IF EXISTS "lca_manage_superadmin" ON public.lecturer_course_assignments;
CREATE POLICY "lca_manage_superadmin"
  ON public.lecturer_course_assignments FOR ALL
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 8d. student_course_preferences (Students manage own; Super Admin & Active Admin manage; Lecturers read assigned courses only)
ALTER TABLE public.student_course_preferences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins view all course preferences" ON public.student_course_preferences;
DROP POLICY IF EXISTS "scp_select_scoped" ON public.student_course_preferences;
CREATE POLICY "scp_select_scoped"
  ON public.student_course_preferences FOR SELECT
  USING (
    auth.uid() = user_id
    OR public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, NULL))
  );

DROP POLICY IF EXISTS "scp_manage_superadmin" ON public.student_course_preferences;
CREATE POLICY "scp_manage_superadmin"
  ON public.student_course_preferences FOR ALL
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 8e. attendance_sessions (Lecturers scoped to assigned courses)
ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can view attendance sessions" ON public.attendance_sessions;
DROP POLICY IF EXISTS "Admins can manage attendance sessions" ON public.attendance_sessions;

CREATE POLICY "attendance_sessions_select_scoped"
  ON public.attendance_sessions FOR SELECT
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR (NOT public.is_active_lecturer() AND auth.uid() IS NOT NULL)
  );

CREATE POLICY "attendance_sessions_insert_scoped"
  ON public.attendance_sessions FOR INSERT
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
  );

CREATE POLICY "attendance_sessions_update_scoped"
  ON public.attendance_sessions FOR UPDATE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
  )
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
  );

CREATE POLICY "attendance_sessions_delete_scoped"
  ON public.attendance_sessions FOR DELETE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
  );

-- 8f. attendance_submissions (Students own only; Lecturers assigned courses only)
ALTER TABLE public.attendance_submissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Students can submit attendance" ON public.attendance_submissions;
DROP POLICY IF EXISTS "Students can view own submissions" ON public.attendance_submissions;
DROP POLICY IF EXISTS "Admins can update attendance submissions" ON public.attendance_submissions;
DROP POLICY IF EXISTS "Admins can update all attendance submissions" ON public.attendance_submissions;
DROP POLICY IF EXISTS "Admins can delete attendance submissions" ON public.attendance_submissions;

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
        WHERE s.id = session_id
          AND public.lecturer_has_course(s.subject_id, s.subject)
      )
    )
  );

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
        WHERE s.id = session_id
          AND public.lecturer_has_course(s.subject_id, s.subject)
      )
    )
  );

CREATE POLICY "attendance_submissions_update_scoped"
  ON public.attendance_submissions FOR UPDATE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.attendance_sessions s
        WHERE s.id = session_id
          AND public.lecturer_has_course(s.subject_id, s.subject)
      )
    )
  );

CREATE POLICY "attendance_submissions_delete_scoped"
  ON public.attendance_submissions FOR DELETE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.attendance_sessions s
        WHERE s.id = session_id
          AND public.lecturer_has_course(s.subject_id, s.subject)
      )
    )
  );

-- 8g. course_assessments
ALTER TABLE public.course_assessments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "course_assessments_select_scoped" ON public.course_assessments;
CREATE POLICY "course_assessments_select_scoped"
  ON public.course_assessments FOR SELECT
  USING (
    public.is_super_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name))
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
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name))
  );

DROP POLICY IF EXISTS "course_assessments_update_scoped" ON public.course_assessments;
CREATE POLICY "course_assessments_update_scoped"
  ON public.course_assessments FOR UPDATE
  USING (
    public.is_super_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name) AND is_finalized = false)
  )
  WITH CHECK (
    public.is_super_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name))
  );

DROP POLICY IF EXISTS "course_assessments_delete_scoped" ON public.course_assessments;
CREATE POLICY "course_assessments_delete_scoped"
  ON public.course_assessments FOR DELETE
  USING (
    public.is_super_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject_name) AND is_finalized = false)
  );

-- 8h. student_assessment_scores
ALTER TABLE public.student_assessment_scores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sas_select_scoped" ON public.student_assessment_scores;
CREATE POLICY "sas_select_scoped"
  ON public.student_assessment_scores FOR SELECT
  USING (
    public.is_super_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id
          AND public.lecturer_has_course(ca.subject_id, ca.subject_name)
      )
    )
    OR (
      auth.uid() = student_id
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id
          AND ca.is_published = true
      )
    )
  );

DROP POLICY IF EXISTS "sas_insert_scoped" ON public.student_assessment_scores;
CREATE POLICY "sas_insert_scoped"
  ON public.student_assessment_scores FOR INSERT
  WITH CHECK (
    public.is_super_admin()
    OR (
      public.is_active_lecturer()
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id
          AND ca.is_finalized = false
          AND public.lecturer_has_course(ca.subject_id, ca.subject_name)
      )
    )
  );

DROP POLICY IF EXISTS "sas_update_scoped" ON public.student_assessment_scores;
CREATE POLICY "sas_update_scoped"
  ON public.student_assessment_scores FOR UPDATE
  USING (
    public.is_super_admin()
    OR (
      public.is_active_lecturer()
      AND is_finalized = false
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id
          AND ca.is_finalized = false
          AND public.lecturer_has_course(ca.subject_id, ca.subject_name)
      )
    )
  );

DROP POLICY IF EXISTS "sas_delete_scoped" ON public.student_assessment_scores;
CREATE POLICY "sas_delete_scoped"
  ON public.student_assessment_scores FOR DELETE
  USING (
    public.is_super_admin()
    OR (
      public.is_active_lecturer()
      AND is_finalized = false
      AND EXISTS (
        SELECT 1 FROM public.course_assessments ca
        WHERE ca.id = assessment_id
          AND ca.is_finalized = false
          AND public.lecturer_has_course(ca.subject_id, ca.subject_name)
      )
    )
  );

-- 8i. scheduled_exams & exam_results (Extend to allow assigned lecturers on their courses)
ALTER TABLE public.scheduled_exams ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can view scheduled exams" ON public.scheduled_exams;
DROP POLICY IF EXISTS "scheduled_exams_select_all" ON public.scheduled_exams;
CREATE POLICY "scheduled_exams_select_scoped"
  ON public.scheduled_exams FOR SELECT
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
    OR (NOT public.is_active_lecturer() AND auth.uid() IS NOT NULL)
  );

DROP POLICY IF EXISTS "scheduled_exams_insert_admin" ON public.scheduled_exams;
CREATE POLICY "scheduled_exams_insert_scoped"
  ON public.scheduled_exams FOR INSERT
  WITH CHECK (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
  );

DROP POLICY IF EXISTS "scheduled_exams_update_admin" ON public.scheduled_exams;
CREATE POLICY "scheduled_exams_update_scoped"
  ON public.scheduled_exams FOR UPDATE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
  );

DROP POLICY IF EXISTS "scheduled_exams_delete_admin" ON public.scheduled_exams;
CREATE POLICY "scheduled_exams_delete_scoped"
  ON public.scheduled_exams FOR DELETE
  USING (
    public.is_super_admin()
    OR public.is_active_admin()
    OR (public.is_active_lecturer() AND public.lecturer_has_course(subject_id, subject))
  );

ALTER TABLE public.exam_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view their own exam results." ON public.exam_results;
DROP POLICY IF EXISTS "exam_results_select" ON public.exam_results;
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
  );

-- 8j. academic_audit_logs (Immutable; Super Admin reads all, Lecturers read own actions)
ALTER TABLE public.academic_audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "audit_logs_select_scoped" ON public.academic_audit_logs;
CREATE POLICY "audit_logs_select_scoped"
  ON public.academic_audit_logs FOR SELECT
  USING (public.is_super_admin() OR auth.uid() = actor_id);

DROP POLICY IF EXISTS "audit_logs_insert_auth" ON public.academic_audit_logs;
CREATE POLICY "audit_logs_insert_auth"
  ON public.academic_audit_logs FOR INSERT
  WITH CHECK (auth.uid() IS NOT NULL AND actor_id = auth.uid());


-- ── 9. REALTIME SUBSCRIPTIONS (SAFE ADD) ──────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'course_assessments'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.course_assessments;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'student_assessment_scores'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.student_assessment_scores;
  END IF;
END $$;
