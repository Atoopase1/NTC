-- ============================================================================
-- PrepTrack - Admin-managed programmes
-- Run AFTER multi_lecturer_migration.sql and profile_details_migration.sql.
-- Safe to re-run.
--
-- What this does
--   1. Adds public.programmes: the one list of programmes that admins create.
--   2. Seeds it from programme names already stored on profiles and enrolments,
--      treating "BSc Computer Eng", "bsc computer eng " and "BSc  Computer Eng"
--      as ONE programme (this is what caused the repeated programme lists).
--   3. Tidies existing records so they use the same spelling as the list.
--   4. Lets only admins add / rename / delete programmes (through functions).
--   5. Makes the database refuse a programme that is not in the list when a
--      student (or anyone) CHANGES it. Existing values that are left unchanged
--      are never rejected, so nobody gets locked out of saving their profile.
--
-- profiles.programme stays a text column, so nothing else in the system changes.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.programmes (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  name        text NOT NULL,
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz DEFAULT now(),
  updated_at  timestamptz DEFAULT now(),
  CONSTRAINT programmes_name_not_blank CHECK (length(btrim(name)) > 0)
);

-- One programme per name, ignoring capital letters and extra spaces.
CREATE UNIQUE INDEX IF NOT EXISTS programmes_name_key
  ON public.programmes (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));

ALTER TABLE public.programmes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "programmes_select" ON public.programmes;
CREATE POLICY "programmes_select" ON public.programmes FOR SELECT TO authenticated USING (true);
-- No insert/update/delete policies: changes go through the admin_* functions below.


-- ── Who may manage programmes ────────────────────────────────────────────────
-- Super admin, or an active admin who has the manage_students permission
-- (the same permission that already opens the Manage Students page).

CREATE OR REPLACE FUNCTION public.can_manage_programmes()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_super_admin()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND (p.blocked_until IS NULL OR p.blocked_until <= now())
          AND COALESCE(p.admin_permissions, '[]'::jsonb) ? 'manage_students'
      );
$$;


-- ── Seed from what already exists (one row per distinct programme) ───────────

WITH raw AS (
  SELECT regexp_replace(btrim(programme), '\s+', ' ', 'g') AS name
  FROM public.profiles WHERE programme IS NOT NULL AND btrim(programme) <> ''
  UNION ALL
  SELECT regexp_replace(btrim(programme), '\s+', ' ', 'g')
  FROM public.student_course_preferences WHERE programme IS NOT NULL AND btrim(programme) <> ''
),
ranked AS (
  -- Keep the spelling that is used most often for each programme.
  SELECT name, lower(name) AS k, count(*) AS uses,
         row_number() OVER (PARTITION BY lower(name) ORDER BY count(*) DESC, name) AS rn
  FROM raw GROUP BY name
)
INSERT INTO public.programmes (name)
SELECT name FROM ranked WHERE rn = 1
ON CONFLICT DO NOTHING;

-- Make existing records use the list's spelling (only changes case / spacing).
UPDATE public.profiles p
SET programme = g.name
FROM public.programmes g
WHERE p.programme IS NOT NULL
  AND lower(regexp_replace(btrim(p.programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(g.name), '\s+', ' ', 'g'))
  AND p.programme IS DISTINCT FROM g.name;

UPDATE public.student_course_preferences s
SET programme = g.name
FROM public.programmes g
WHERE s.programme IS NOT NULL
  AND lower(regexp_replace(btrim(s.programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(g.name), '\s+', ' ', 'g'))
  AND s.programme IS DISTINCT FROM g.name;


-- ── Admin functions ──────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.admin_add_programme(p_name text)
RETURNS public.programmes LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_row  public.programmes;
BEGIN
  IF NOT public.can_manage_programmes() THEN
    RAISE EXCEPTION 'Only admins can create programmes';
  END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Enter a programme name'; END IF;
  IF length(v_name) > 120 THEN RAISE EXCEPTION 'Programme name is too long (120 characters max)'; END IF;
  IF EXISTS (SELECT 1 FROM programmes WHERE lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) = lower(v_name)) THEN
    RAISE EXCEPTION 'The programme "%" already exists', v_name;
  END IF;
  INSERT INTO programmes (name, created_by) VALUES (v_name, auth.uid()) RETURNING * INTO v_row;
  RETURN v_row;
END $$;

-- Renaming also updates the students and enrolments that use the old name,
-- so the lists never split into two entries.
CREATE OR REPLACE FUNCTION public.admin_rename_programme(p_id uuid, p_name text)
RETURNS public.programmes LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_old  text;
  v_row  public.programmes;
BEGIN
  IF NOT public.can_manage_programmes() THEN
    RAISE EXCEPTION 'Only admins can edit programmes';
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
  RETURN v_row;
END $$;

-- A programme that students are still using cannot be deleted.
CREATE OR REPLACE FUNCTION public.admin_delete_programme(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name  text;
  v_count integer;
BEGIN
  IF NOT public.can_manage_programmes() THEN
    RAISE EXCEPTION 'Only admins can delete programmes';
  END IF;
  SELECT name INTO v_name FROM programmes WHERE id = p_id;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Programme not found'; END IF;
  SELECT count(*) INTO v_count FROM profiles
    WHERE lower(regexp_replace(btrim(programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(v_name), '\s+', ' ', 'g'));
  IF v_count > 0 THEN
    RAISE EXCEPTION '% student(s) are in this programme. Move them to another programme first.', v_count;
  END IF;
  DELETE FROM programmes WHERE id = p_id;
END $$;

-- Student counts for the admin's Programmes dialog.
CREATE OR REPLACE FUNCTION public.admin_programme_usage()
RETURNS TABLE (programme_id uuid, students bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT g.id, count(p.id)
  FROM programmes g
  LEFT JOIN profiles p
    ON lower(regexp_replace(btrim(p.programme), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(g.name), '\s+', ' ', 'g'))
  WHERE public.can_manage_programmes()
  GROUP BY g.id;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_add_programme(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_rename_programme(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_delete_programme(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_programme_usage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_add_programme(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_rename_programme(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_programme(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_programme_usage() TO authenticated;


-- ── Students pick from the list: enforced in the database ────────────────────
-- Runs when a profile is created or its programme is changed through the app.
-- A value that is already saved on the profile is left alone, and the SQL
-- editor / service role (no signed-in user) is not restricted.

CREATE OR REPLACE FUNCTION public.enforce_profile_programme()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_clean text;
  v_canon text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  v_clean := regexp_replace(btrim(COALESCE(NEW.programme, '')), '\s+', ' ', 'g');
  IF v_clean = '' THEN
    NEW.programme := NULL;
    RETURN NEW;
  END IF;

  -- Unchanged on update: keep as is.
  IF TG_OP = 'UPDATE' AND lower(regexp_replace(btrim(COALESCE(OLD.programme, '')), '\s+', ' ', 'g')) = lower(v_clean) THEN
    RETURN NEW;
  END IF;
  -- The app saves profiles with an upsert, which reaches this trigger as an insert
  -- even when the row already exists. Same rule: an unchanged value is fine.
  IF TG_OP = 'INSERT' AND EXISTS (
       SELECT 1 FROM profiles
       WHERE id = NEW.id
         AND lower(regexp_replace(btrim(COALESCE(programme, '')), '\s+', ' ', 'g')) = lower(v_clean)) THEN
    RETURN NEW;
  END IF;

  SELECT name INTO v_canon FROM programmes
   WHERE lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) = lower(v_clean);
  IF v_canon IS NULL THEN
    RAISE EXCEPTION 'Choose a programme from the list. Ask an admin to add yours if it is missing.';
  END IF;
  NEW.programme := v_canon;  -- store the list's exact spelling
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_enforce_profile_programme ON public.profiles;
CREATE TRIGGER trg_enforce_profile_programme
  BEFORE INSERT OR UPDATE OF programme ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_programme();
