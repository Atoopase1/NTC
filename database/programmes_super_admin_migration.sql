-- ============================================================================
-- PrepTrack - Programmes: super admin only + working delete
-- Run AFTER programmes_migration.sql (and multi_lecturer_migration.sql).
-- Safe to re-run.
--
-- What this does
--   1. Only the SUPER ADMIN can add, rename or delete programmes.
--      (Before, any admin with the manage_students permission could.)
--   2. Delete now works for programmes that are in use. The super admin picks
--      another programme to move the students to (or leaves them without one).
--      Lecturer assignments on the deleted programme move with them
--      (or fall back to 'General').
--   3. Renaming a programme also updates lecturer assignments that use it.
--   4. Lecturer assignments can only use a programme from the list (or
--      'General'). Typing a new programme there is refused by the database.
--      Existing values that are left unchanged are never rejected.
-- ============================================================================

-- ── 1. Super admin only ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.can_manage_programmes()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_super_admin();
$$;


-- ── 2. Usage counts (students + lecturer assignments) ────────────────────────
DROP FUNCTION IF EXISTS public.admin_programme_usage();
CREATE OR REPLACE FUNCTION public.admin_programme_usage()
RETURNS TABLE (programme_id uuid, students bigint, assignments bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT g.id,
         (SELECT count(*) FROM profiles p
           WHERE lower(regexp_replace(btrim(p.programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(g.name), '\s+', ' ', 'g'))),
         (SELECT count(*) FROM lecturer_course_assignments a
           WHERE lower(regexp_replace(btrim(a.programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(g.name), '\s+', ' ', 'g')))
  FROM programmes g
  WHERE public.can_manage_programmes();
$$;


-- ── 3. Rename: also updates lecturer assignments ─────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_rename_programme(p_id uuid, p_name text)
RETURNS public.programmes LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_old  text;
  v_row  public.programmes;
BEGIN
  IF NOT public.can_manage_programmes() THEN
    RAISE EXCEPTION 'Only the super admin can edit programmes';
  END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Enter a programme name'; END IF;
  IF length(v_name) > 120 THEN RAISE EXCEPTION 'Programme name is too long (120 characters max)'; END IF;
  SELECT name INTO v_old FROM programmes WHERE id = p_id;
  IF v_old IS NULL THEN RAISE EXCEPTION 'Programme not found'; END IF;
  IF EXISTS (SELECT 1 FROM programmes WHERE id <> p_id
             AND lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) = lower(v_name)) THEN
    RAISE EXCEPTION 'The programme "%" already exists', v_name;
  END IF;

  UPDATE programmes SET name = v_name, updated_at = now() WHERE id = p_id RETURNING * INTO v_row;
  UPDATE profiles SET programme = v_name
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(v_old), '\s+', ' ', 'g'));
  UPDATE student_course_preferences SET programme = v_name
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(v_old), '\s+', ' ', 'g'));
  UPDATE lecturer_course_assignments SET programme = v_name
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(v_old), '\s+', ' ', 'g'));
  RETURN v_row;
END $$;


-- ── 4. Delete: works even when the programme is in use ───────────────────────
-- p_move_to : another programme to move students (and lecturer assignments) to.
-- p_clear   : true = leave students without a programme (assignments go to 'General').
-- With neither, a programme that is still in use is refused with a clear message.
DROP FUNCTION IF EXISTS public.admin_delete_programme(uuid);
DROP FUNCTION IF EXISTS public.admin_delete_programme(uuid, uuid, boolean);
CREATE OR REPLACE FUNCTION public.admin_delete_programme(
  p_id uuid, p_move_to uuid DEFAULT NULL, p_clear boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name    text;
  v_target  text;
  v_key     text;
  v_count   integer;
  v_assign  integer;
BEGIN
  IF NOT public.can_manage_programmes() THEN
    RAISE EXCEPTION 'Only the super admin can delete programmes';
  END IF;
  SELECT name INTO v_name FROM programmes WHERE id = p_id;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Programme not found'; END IF;
  v_key := lower(regexp_replace(btrim(v_name), '\s+', ' ', 'g'));

  SELECT count(*) INTO v_count FROM profiles
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = v_key;
  SELECT count(*) INTO v_assign FROM lecturer_course_assignments
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = v_key;

  IF (v_count > 0 OR v_assign > 0) AND p_move_to IS NULL AND NOT COALESCE(p_clear, false) THEN
    RAISE EXCEPTION '% student(s) and % lecturer assignment(s) use this programme. Choose where to move them.', v_count, v_assign;
  END IF;

  IF p_move_to IS NOT NULL THEN
    IF p_move_to = p_id THEN RAISE EXCEPTION 'Choose a different programme to move to'; END IF;
    SELECT name INTO v_target FROM programmes WHERE id = p_move_to;
    IF v_target IS NULL THEN RAISE EXCEPTION 'The programme to move to was not found'; END IF;
  END IF;

  -- Students and their enrolments.
  UPDATE profiles SET programme = v_target
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = v_key;
  UPDATE student_course_preferences SET programme = v_target
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = v_key;

  -- Lecturer assignments: move, or fall back to 'General'. If the lecturer already
  -- has the same course in the target, drop the duplicate instead of failing.
  DELETE FROM lecturer_course_assignments a
   WHERE lower(regexp_replace(btrim(a.programme), '\s+', ' ', 'g')) = v_key
     AND EXISTS (
       SELECT 1 FROM lecturer_course_assignments b
        WHERE b.id <> a.id
          AND b.lecturer_user_id = a.lecturer_user_id AND b.subject_id = a.subject_id
          AND b.academic_year = a.academic_year AND b.semester = a.semester
          AND b.academic_level = a.academic_level
          AND lower(btrim(b.programme)) = lower(COALESCE(v_target, 'General')));
  UPDATE lecturer_course_assignments SET programme = COALESCE(v_target, 'General')
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = v_key;

  DELETE FROM programmes WHERE id = p_id;
END $$;

REVOKE EXECUTE ON FUNCTION public.admin_programme_usage() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_rename_programme(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_delete_programme(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_programme_usage() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_rename_programme(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_programme(uuid, uuid, boolean) TO authenticated;

-- Add: same function, new wording (permission now comes from can_manage_programmes()).
CREATE OR REPLACE FUNCTION public.admin_add_programme(p_name text)
RETURNS public.programmes LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_row  public.programmes;
BEGIN
  IF NOT public.can_manage_programmes() THEN
    RAISE EXCEPTION 'Only the super admin can create programmes';
  END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Enter a programme name'; END IF;
  IF length(v_name) > 120 THEN RAISE EXCEPTION 'Programme name is too long (120 characters max)'; END IF;
  IF lower(v_name) = 'general' THEN RAISE EXCEPTION '"General" is built in and does not need to be added'; END IF;
  IF EXISTS (SELECT 1 FROM programmes WHERE lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) = lower(v_name)) THEN
    RAISE EXCEPTION 'The programme "%" already exists', v_name;
  END IF;
  INSERT INTO programmes (name, created_by) VALUES (v_name, auth.uid()) RETURNING * INTO v_row;
  RETURN v_row;
END $$;
GRANT EXECUTE ON FUNCTION public.admin_add_programme(text) TO authenticated;


-- ── 5. Lecturer assignments must use a listed programme ──────────────────────
-- Runs when an assignment is created or its programme is changed through the app.
-- 'General' is always allowed. An unchanged value is never rejected, and the SQL
-- editor / service role (no signed-in user) is not restricted.
CREATE OR REPLACE FUNCTION public.enforce_assignment_programme()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_clean text;
  v_canon text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  v_clean := regexp_replace(btrim(COALESCE(NEW.programme, '')), '\s+', ' ', 'g');
  IF v_clean = '' THEN NEW.programme := 'General'; RETURN NEW; END IF;
  IF lower(v_clean) = 'general' THEN NEW.programme := 'General'; RETURN NEW; END IF;

  IF TG_OP = 'UPDATE' AND lower(regexp_replace(btrim(COALESCE(OLD.programme, '')), '\s+', ' ', 'g')) = lower(v_clean) THEN
    RETURN NEW;
  END IF;

  SELECT name INTO v_canon FROM programmes
   WHERE lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) = lower(v_clean);
  IF v_canon IS NULL THEN
    RAISE EXCEPTION 'Choose a programme from the list. Only the super admin can add programmes (Manage Students > Programmes).';
  END IF;
  NEW.programme := v_canon;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_enforce_assignment_programme ON public.lecturer_course_assignments;
CREATE TRIGGER trg_enforce_assignment_programme
  BEFORE INSERT OR UPDATE OF programme ON public.lecturer_course_assignments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_assignment_programme();
