-- ==============================================================================
-- PREPTRACK — STUDENT LECTURER SELECTION
-- File: database/student_lecturer_selection_migration.sql
--
-- What it adds:
--   1. public.student_lecturer_selections — which lecturers each student follows
--      (one row per student + lecturer). Nothing existing is altered.
--   2. list_selectable_lecturers()   — safe list of active lecturers for the picker
--      (name, title, department, course names only — no email/phone/staff id).
--   3. set_my_lecturers(uuid[])      — saves the signed-in student's selection
--      in one step (validates every id is an active lecturer).
--   4. get_lecturer_content_map()    — says which lecturer each learning resource
--      and attendance session belongs to, so the app can show students only
--      their selected lecturers' content.
--
-- Who "owns" a resource or session:
--   a) If the person who created it (created_by, or lecturer_id for sessions) is
--      an active lecturer, it belongs to that lecturer.
--   b) Otherwise (posted by an admin, a teaching assistant, or older records with
--      no poster) it belongs to the lecturer(s) actively assigned to its course
--      in lecturer_course_assignments.
--
-- Run order: after multi_lecturer_migration.sql (needs lecturer_profiles,
-- lecturer_course_assignments and the lecturer columns on attendance_sessions)
-- and document_uploads_upgrade.sql (needs lessons.created_by).
-- Safe to run more than once.
-- Existing lessons, sessions, RLS policies and profiles are NOT modified.
-- ==============================================================================


-- ── 1. SELECTION TABLE ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.student_lecturer_selections (
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lecturer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, lecturer_user_id)
);

CREATE INDEX IF NOT EXISTS idx_sls_lecturer ON public.student_lecturer_selections(lecturer_user_id);

ALTER TABLE public.student_lecturer_selections ENABLE ROW LEVEL SECURITY;

-- Students read only their own picks; admins can read everyone's.
-- There is deliberately NO direct insert/update/delete policy: every change goes
-- through set_my_lecturers(), which checks the lecturers are real and active.
DROP POLICY IF EXISTS "sls_select_scoped" ON public.student_lecturer_selections;
CREATE POLICY "sls_select_scoped"
  ON public.student_lecturer_selections FOR SELECT
  USING (
    auth.uid() = user_id
    OR public.is_super_admin()
    OR public.is_active_admin()
  );


-- ── 2. LECTURERS A STUDENT CAN CHOOSE FROM ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.list_selectable_lecturers()
RETURNS TABLE (
  lecturer_user_id uuid,
  full_name        text,
  title            text,
  department       text,
  courses          text[]
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    lp.user_id,
    lp.full_name,
    lp.title,
    lp.department,
    COALESCE(
      array_agg(DISTINCT s.name ORDER BY s.name) FILTER (WHERE s.name IS NOT NULL),
      ARRAY[]::text[]
    )
  FROM public.lecturer_profiles lp
  JOIN public.profiles p
    ON p.id = lp.user_id
   AND p.role = 'lecturer'
   AND (p.blocked_until IS NULL OR p.blocked_until <= NOW())
  LEFT JOIN public.lecturer_course_assignments lca
    ON lca.lecturer_user_id = lp.user_id AND lca.is_active = true
  LEFT JOIN public.subjects s
    ON s.id = lca.subject_id
  WHERE lp.is_active = true
    AND auth.uid() IS NOT NULL
  GROUP BY lp.user_id, lp.full_name, lp.title, lp.department
  ORDER BY lp.full_name;
$$;


-- ── 3. SAVE THE SIGNED-IN STUDENT'S SELECTION ─────────────────────────────────

CREATE OR REPLACE FUNCTION public.set_my_lecturers(p_lecturer_ids uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ids uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to choose lecturers';
  END IF;

  -- Keep only ids that belong to a real, active lecturer (silently drops the rest).
  SELECT COALESCE(array_agg(DISTINCT lp.user_id), ARRAY[]::uuid[])
    INTO v_ids
    FROM public.lecturer_profiles lp
    JOIN public.profiles p ON p.id = lp.user_id
   WHERE lp.user_id = ANY (COALESCE(p_lecturer_ids, ARRAY[]::uuid[]))
     AND lp.is_active = true
     AND p.role = 'lecturer'
     AND (p.blocked_until IS NULL OR p.blocked_until <= NOW());

  DELETE FROM public.student_lecturer_selections
   WHERE user_id = v_uid
     AND NOT (lecturer_user_id = ANY (v_ids));

  INSERT INTO public.student_lecturer_selections (user_id, lecturer_user_id)
  SELECT v_uid, x FROM unnest(v_ids) AS x
  ON CONFLICT (user_id, lecturer_user_id) DO NOTHING;

  RETURN COALESCE(cardinality(v_ids), 0);
END;
$$;


-- ── 4. WHICH LECTURER EACH RESOURCE / SESSION BELONGS TO ──────────────────────
-- Returns ids and lecturer ids only (no titles, links or content).
-- kind = 'lesson' (public.lessons) or 'session' (public.attendance_sessions).

CREATE OR REPLACE FUNCTION public.get_lecturer_content_map()
RETURNS TABLE (kind text, item_id uuid, lecturer_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH active_lec AS (
    SELECT lp.user_id
      FROM public.lecturer_profiles lp
      JOIN public.profiles p ON p.id = lp.user_id
     WHERE lp.is_active = true
       AND p.role = 'lecturer'
       AND (p.blocked_until IS NULL OR p.blocked_until <= NOW())
  ),
  course_lec AS (
    SELECT lca.subject_id,
           lower(trim(s.name)) AS name_key,
           lca.lecturer_user_id
      FROM public.lecturer_course_assignments lca
      JOIN public.subjects s ON s.id = lca.subject_id
     WHERE lca.is_active = true
       AND lca.lecturer_user_id IN (SELECT user_id FROM active_lec)
  )
  -- Learning resources
  SELECT 'lesson'::text, l.id, o.lecturer_user_id
    FROM public.lessons l
   CROSS JOIN LATERAL (
     SELECT l.created_by AS lecturer_user_id
      WHERE EXISTS (SELECT 1 FROM active_lec a WHERE a.user_id = l.created_by)
     UNION
     SELECT cl.lecturer_user_id
       FROM course_lec cl
      WHERE NOT EXISTS (SELECT 1 FROM active_lec a WHERE a.user_id = l.created_by)
        AND cl.name_key = lower(trim(l.topic))
   ) o
   WHERE auth.uid() IS NOT NULL

  UNION

  -- Attendance sessions
  SELECT 'session'::text, s.id, o.lecturer_user_id
    FROM public.attendance_sessions s
   CROSS JOIN LATERAL (
     SELECT a.user_id AS lecturer_user_id
       FROM active_lec a
      WHERE a.user_id IN (s.lecturer_id, s.created_by)
     UNION
     SELECT cl.lecturer_user_id
       FROM course_lec cl
      WHERE NOT EXISTS (SELECT 1 FROM active_lec a WHERE a.user_id IN (s.lecturer_id, s.created_by))
        AND (
          (s.subject_id IS NOT NULL AND cl.subject_id = s.subject_id)
          OR (s.subject IS NOT NULL AND cl.name_key = lower(trim(s.subject)))
        )
   ) o
   WHERE auth.uid() IS NOT NULL

  -- Stable order so the app can page through the result (API returns <= 1000 rows per request)
  ORDER BY 1, 2, 3;
$$;


-- ── 5. PERMISSIONS ────────────────────────────────────────────────────────────

REVOKE ALL ON FUNCTION public.list_selectable_lecturers()   FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_my_lecturers(uuid[])      FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_lecturer_content_map()    FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_selectable_lecturers() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_lecturers(uuid[])    TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_lecturer_content_map()  TO authenticated;

NOTIFY pgrst, 'reload schema';
