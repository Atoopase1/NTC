-- ============================================
-- PrepTrack - Student profile details
-- Adds the columns used by the Profile page: personal and contact details.
-- Safe to run more than once. Run it in the Supabase SQL editor.
-- ============================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone          text,
  ADD COLUMN IF NOT EXISTS dob            text,
  ADD COLUMN IF NOT EXISTS index_number   text,
  ADD COLUMN IF NOT EXISTS programme      text,
  ADD COLUMN IF NOT EXISTS academic_level text,
  ADD COLUMN IF NOT EXISTS title          text,
  ADD COLUMN IF NOT EXISTS surname        text,
  ADD COLUMN IF NOT EXISTS other_names    text,
  ADD COLUMN IF NOT EXISTS gender         text,
  ADD COLUMN IF NOT EXISTS marital_status text,
  ADD COLUMN IF NOT EXISTS country        text,
  ADD COLUMN IF NOT EXISTS address        text,
  ADD COLUMN IF NOT EXISTS region         text;

-- Make the API pick up the new columns straight away.
NOTIFY pgrst, 'reload schema';
