-- ==============================================================================
-- PREPTRACK — MANUAL ATTENDANCE ENTRY & REISSUED SUBMISSIONS
-- File: database/attendance_reissue_migration.sql
--
-- Run AFTER ta_migration.sql. Safe to run more than once.
-- If you re-run multi_lecturer_migration.sql, security_hardening.sql or
-- ta_migration.sql later, run this file again (they recreate the trigger).
--
-- Adds one table and one nullable column. No existing rows are changed.
-- Allowed staff: super admin, the course's lecturer, a TA with attendance rights.
-- ==============================================================================

BEGIN;

ALTER TABLE public.attendance_submissions
  ADD COLUMN IF NOT EXISTS entry_method text;   -- NULL, 'manual_index' or 'reissue'

CREATE TABLE IF NOT EXISTS public.attendance_reissues (
  session_id   uuid NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  index_number text NOT NULL,                   -- as it was when reissued
  granted_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  PRIMARY KEY (session_id, user_id)
);

-- No policies on purpose: the table is only reachable through the functions below.
ALTER TABLE public.attendance_reissues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_reissues FROM anon, authenticated;


-- ── Helpers ───────────────────────────────────────────────────────────────────

-- "uenr/ 0124" and "UENR/0124" are the same index number. 'N/A' counts as none.
CREATE OR REPLACE FUNCTION public.norm_index(p_index text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT NULLIF(NULLIF(upper(regexp_replace(COALESCE(p_index, ''), '\s', '', 'g')), ''), 'N/A');
$$;

CREATE OR REPLACE FUNCTION public.can_manage_session_attendance(p_session_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM attendance_sessions a
    WHERE a.id = p_session_id
      AND (public.is_super_admin()
        OR public.lecturer_has_course(a.subject_id, a.subject)
        OR public.ta_can(public.session_subject_id(a.subject_id, a.subject), 'attendance'))
  );
$$;

-- Permission + "has the session started?" check shared by the staff functions.
CREATE OR REPLACE FUNCTION public.assist_session(p_session_id uuid)
RETURNS public.attendance_sessions LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v attendance_sessions%ROWTYPE;
BEGIN
  IF NOT public.can_manage_session_attendance(p_session_id) THEN
    RAISE EXCEPTION 'You are not allowed to manage attendance for this session';
  END IF;
  SELECT * INTO v FROM attendance_sessions WHERE id = p_session_id;
  IF now() < v.start_time - interval '2 minutes' THEN
    RAISE EXCEPTION 'This session has not started yet';
  END IF;
  RETURN v;
END $$;


-- ── 1. Staff: manual entry by index number ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.manual_attendance_entry(p_session_id uuid, p_index_number text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_session attendance_sessions%ROWTYPE;
  v_subject uuid;
  v_index   text := public.norm_index(p_index_number);
  v_student profiles%ROWTYPE;
  v_count   integer;
BEGIN
  v_session := public.assist_session(p_session_id);
  v_subject := public.session_subject_id(v_session.subject_id, v_session.subject);
  IF v_index IS NULL THEN RAISE EXCEPTION 'Enter an index number'; END IF;

  SELECT count(*) INTO v_count FROM profiles p
  WHERE public.norm_index(p.index_number) = v_index AND COALESCE(p.role, 'student') = 'student';
  IF v_count = 0 THEN RAISE EXCEPTION 'No student has index number %', v_index; END IF;
  IF v_count > 1 THEN
    RAISE EXCEPTION 'More than one account uses index number %. Fix the profiles, or mark the student by name.', v_index;
  END IF;
  SELECT * INTO v_student FROM profiles p
  WHERE public.norm_index(p.index_number) = v_index AND COALESCE(p.role, 'student') = 'student';

  IF v_student.id = auth.uid() THEN RAISE EXCEPTION 'You cannot mark your own attendance'; END IF;
  IF v_subject IS NOT NULL AND NOT public.student_in_course(v_student.id, v_subject) THEN
    RAISE EXCEPTION '% is not enrolled in this course', v_index;
  END IF;

  -- One writer at a time per session + index number.
  PERFORM pg_advisory_xact_lock(hashtext(p_session_id::text || v_index));
  IF EXISTS (SELECT 1 FROM attendance_submissions x WHERE x.session_id = p_session_id
             AND x.user_id <> v_student.id AND public.norm_index(x.index_number) = v_index) THEN
    RAISE EXCEPTION 'Index number % is already recorded for this session under another account', v_index;
  END IF;

  -- An "absent" mark is corrected. Any other existing record is left alone.
  UPDATE attendance_submissions SET
    attendance_status = 'present', verification_status = 'verified', is_within_radius = true,
    marked_by = auth.uid(), entry_method = 'manual_index', submitted_at = now()
  WHERE session_id = p_session_id AND user_id = v_student.id AND attendance_status = 'absent';

  IF NOT FOUND THEN
    -- trg_validate_attendance treats this as staff marking (no GPS needed).
    INSERT INTO attendance_submissions
      (session_id, user_id, full_name, index_number, attendance_status, marked_by, entry_method)
    VALUES (p_session_id, v_student.id, COALESCE(v_student.full_name, v_student.email, 'Student'),
      trim(v_student.index_number), 'present', auth.uid(), 'manual_index')
    ON CONFLICT (session_id, user_id) DO NOTHING;
    IF NOT FOUND THEN RAISE EXCEPTION '% already has a record for this session', v_index; END IF;
  END IF;

  RETURN json_build_object('full_name', v_student.full_name, 'index_number', trim(v_student.index_number));
END $$;


-- ── 2. Staff: reissue ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.attendance_reissue_candidates(p_session_id uuid)
RETURNS TABLE (user_id uuid, full_name text, index_number text, record_status text, reissue_expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  v_session attendance_sessions%ROWTYPE;
  v_subject uuid;
BEGIN
  v_session := public.assist_session(p_session_id);
  v_subject := public.session_subject_id(v_session.subject_id, v_session.subject);
  RETURN QUERY
    SELECT p.id, p.full_name::text, p.index_number::text, x.attendance_status::text, r.expires_at
    FROM profiles p
    LEFT JOIN attendance_submissions x ON x.session_id = p_session_id AND x.user_id = p.id
    LEFT JOIN attendance_reissues r ON r.session_id = p_session_id AND r.user_id = p.id
      AND r.used_at IS NULL AND r.expires_at > now()
    WHERE COALESCE(p.role, 'student') = 'student'
      AND p.id <> auth.uid()
      AND (v_subject IS NULL OR public.student_in_course(p.id, v_subject))
    ORDER BY p.full_name;
END $$;

CREATE OR REPLACE FUNCTION public.reissue_attendance(p_session_id uuid, p_student_ids uuid[], p_hours integer DEFAULT 24)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_session attendance_sessions%ROWTYPE;
  v_subject uuid;
  v_id      uuid;
  v_student profiles%ROWTYPE;
  v_done    integer := 0;
BEGIN
  v_session := public.assist_session(p_session_id);
  v_subject := public.session_subject_id(v_session.subject_id, v_session.subject);
  IF p_hours IS NULL OR p_hours NOT BETWEEN 1 AND 168 THEN
    RAISE EXCEPTION 'The reissue must last between 1 and 168 hours';
  END IF;
  IF COALESCE(cardinality(p_student_ids), 0) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Select between 1 and 500 students';
  END IF;

  -- All or nothing: one ineligible student cancels the whole request.
  FOR v_id IN SELECT DISTINCT unnest(p_student_ids) LOOP
    SELECT * INTO v_student FROM profiles p WHERE p.id = v_id AND COALESCE(p.role, 'student') = 'student';
    IF NOT FOUND OR v_id = auth.uid()
       OR (v_subject IS NOT NULL AND NOT public.student_in_course(v_id, v_subject)) THEN
      RAISE EXCEPTION 'A selected person is not an eligible student for this session';
    END IF;
    IF public.norm_index(v_student.index_number) IS NULL THEN
      RAISE EXCEPTION '% has no index number on their profile', COALESCE(v_student.full_name, 'A selected student');
    END IF;
    IF EXISTS (SELECT 1 FROM attendance_submissions x WHERE x.session_id = p_session_id
               AND x.user_id = v_id AND x.attendance_status <> 'absent') THEN
      RAISE EXCEPTION '% already has attendance for this session', COALESCE(v_student.full_name, 'A selected student');
    END IF;

    INSERT INTO attendance_reissues (session_id, user_id, index_number, granted_by, expires_at)
    VALUES (p_session_id, v_id, v_student.index_number, auth.uid(), now() + make_interval(hours => p_hours))
    ON CONFLICT (session_id, user_id) DO UPDATE SET
      index_number = EXCLUDED.index_number, granted_by = EXCLUDED.granted_by,
      granted_at = now(), expires_at = EXCLUDED.expires_at, used_at = NULL;
    v_done := v_done + 1;
  END LOOP;
  RETURN v_done;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_attendance_reissue(p_session_id uuid, p_student_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.can_manage_session_attendance(p_session_id) THEN
    RAISE EXCEPTION 'You are not allowed to manage attendance for this session';
  END IF;
  DELETE FROM attendance_reissues
  WHERE session_id = p_session_id AND user_id = p_student_id AND used_at IS NULL;
END $$;


-- ── 3. Student: resubmission ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.my_attendance_reissues()
RETURNS TABLE (session_id uuid, title text, subject text, session_date date, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id, a.title::text, a.subject::text, a.session_date::date, r.expires_at
  FROM attendance_reissues r JOIN attendance_sessions a ON a.id = r.session_id
  WHERE r.user_id = auth.uid() AND r.used_at IS NULL AND r.expires_at > now()
    AND NOT EXISTS (SELECT 1 FROM attendance_submissions x
      WHERE x.session_id = r.session_id AND x.user_id = r.user_id AND x.attendance_status <> 'absent')
  ORDER BY a.start_time DESC;
$$;

CREATE OR REPLACE FUNCTION public.submit_reissued_attendance(p_session_id uuid, p_index_number text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_grant   attendance_reissues%ROWTYPE;
  v_session attendance_sessions%ROWTYPE;
  v_student profiles%ROWTYPE;
  v_index   text := public.norm_index(p_index_number);
BEGIN
  SELECT * INTO v_grant FROM attendance_reissues
  WHERE session_id = p_session_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND OR v_grant.used_at IS NOT NULL OR v_grant.expires_at <= now() THEN
    RAISE EXCEPTION 'You do not have an open reissued submission for this session';
  END IF;
  SELECT * INTO v_student FROM profiles WHERE id = auth.uid();
  IF NOT FOUND OR v_student.blocked_until > now() THEN
    RAISE EXCEPTION 'Your account cannot submit attendance';
  END IF;
  IF v_index IS DISTINCT FROM public.norm_index(v_grant.index_number) THEN
    RAISE EXCEPTION 'That index number does not match your record';
  END IF;
  SELECT * INTO v_session FROM attendance_sessions WHERE id = p_session_id;

  PERFORM pg_advisory_xact_lock(hashtext(p_session_id::text || v_index));
  IF EXISTS (SELECT 1 FROM attendance_submissions x WHERE x.session_id = p_session_id
             AND x.user_id <> auth.uid() AND public.norm_index(x.index_number) = v_index) THEN
    RAISE EXCEPTION 'This index number is already recorded for this session. See your lecturer.';
  END IF;

  UPDATE attendance_submissions SET
    attendance_status = 'present', verification_status = 'verified', is_within_radius = true,
    marked_by = v_grant.granted_by, entry_method = 'reissue', submitted_at = now()
  WHERE session_id = p_session_id AND user_id = auth.uid() AND attendance_status = 'absent';

  IF NOT FOUND THEN
    -- Lets this one row past the time/GPS check (see the trigger below).
    -- Set only here, for this transaction; the API cannot set it.
    PERFORM set_config('preptrack.reissue', p_session_id::text || ':' || auth.uid()::text, true);
    INSERT INTO attendance_submissions (session_id, user_id, course_id, full_name, index_number,
      attendance_status, verification_status, is_within_radius, marked_by, entry_method, submitted_at)
    VALUES (p_session_id, auth.uid(), v_session.subject_id,
      COALESCE(v_student.full_name, v_student.email, 'Student'), trim(v_grant.index_number),
      'present', 'verified', true, v_grant.granted_by, 'reissue', now())
    ON CONFLICT (session_id, user_id) DO NOTHING;
    IF NOT FOUND THEN RAISE EXCEPTION 'Attendance already recorded for this session'; END IF;
    PERFORM set_config('preptrack.reissue', '', true);
  END IF;

  UPDATE attendance_reissues SET used_at = now()
  WHERE session_id = p_session_id AND user_id = auth.uid();
END $$;

-- Same validation function as before; it is only skipped for the row above.
DROP TRIGGER IF EXISTS trg_validate_attendance ON public.attendance_submissions;
CREATE TRIGGER trg_validate_attendance
  BEFORE INSERT ON public.attendance_submissions
  FOR EACH ROW
  WHEN (COALESCE(current_setting('preptrack.reissue', true), '')
        IS DISTINCT FROM NEW.session_id::text || ':' || NEW.user_id::text)
  EXECUTE FUNCTION public.validate_attendance_submission();


-- ── Access ────────────────────────────────────────────────────────────────────

REVOKE EXECUTE ON FUNCTION public.assist_session(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION
  public.can_manage_session_attendance(uuid), public.manual_attendance_entry(uuid, text),
  public.attendance_reissue_candidates(uuid), public.reissue_attendance(uuid, uuid[], integer),
  public.revoke_attendance_reissue(uuid, uuid), public.my_attendance_reissues(),
  public.submit_reissued_attendance(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.can_manage_session_attendance(uuid), public.manual_attendance_entry(uuid, text),
  public.attendance_reissue_candidates(uuid), public.reissue_attendance(uuid, uuid[], integer),
  public.revoke_attendance_reissue(uuid, uuid), public.my_attendance_reissues(),
  public.submit_reissued_attendance(uuid, text)
  TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
