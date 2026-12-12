-- ==============================================================================
-- PREPTRACK — ADMIN DOCUMENT UPLOADS UPGRADE MIGRATION
-- File: database/document_uploads_upgrade.sql
--
-- Description:
--   Extends existing public.lessons and public.past_questions tables (no
--   duplicate resource tables) to support:
--     - Resource categories (Lesson Materials, Lecture Notes, Handouts, etc.)
--     - Document source type (pdf_upload, google_drive, file, link, text)
--     - Supabase Storage path reference & file metadata
--     - Google Drive URL, normalized embed URL & document type (pdf, doc, slides)
--     - Publication status ('published' | 'draft') with private draft RLS
--     - Storage bucket & object RLS policies for all authorized admins
--
-- Safety & Idempotency:
--   - Safe to execute multiple times in Supabase SQL Editor.
--   - Preserves all existing records, IDs, likes, comments, and relationships.
-- ==============================================================================

-- ── 1. ADMIN HELPER FUNCTION ──────────────────────────────────────────────────
-- Checks Super Admin email or active (non-blocked) admin role in profiles.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean AS $$
DECLARE
  v_is_active_admin boolean := false;
BEGIN
  IF (current_setting('request.jwt.claims', true)::json->>'email') = 'atoopase@gmail.com' THEN
    RETURN true;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND (blocked_until IS NULL OR blocked_until <= NOW())
  ) INTO v_is_active_admin;

  RETURN COALESCE(v_is_active_admin, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;


-- ── 2. EXTEND PUBLIC.LESSONS TABLE ────────────────────────────────────────────
ALTER TABLE public.lessons
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'Lesson Materials',
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'file',
  ADD COLUMN IF NOT EXISTS storage_path text,
  ADD COLUMN IF NOT EXISTS drive_url text,
  ADD COLUMN IF NOT EXISTS embed_url text,
  ADD COLUMN IF NOT EXISTS drive_doc_type text,
  ADD COLUMN IF NOT EXISTS file_name text,
  ADD COLUMN IF NOT EXISTS file_size bigint,
  ADD COLUMN IF NOT EXISTS mime_type text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id);

-- Ensure status check constraint is clean and idempotent
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lessons_status_check' AND conrelid = 'public.lessons'::regclass
  ) THEN
    ALTER TABLE public.lessons
      ADD CONSTRAINT lessons_status_check CHECK (status IN ('published', 'draft'));
  END IF;
END $$;

-- Backfill source_type for existing records where appropriate
UPDATE public.lessons
SET source_type = CASE
  WHEN type = 'pdf' AND media_url IS NOT NULL AND (media_url ILIKE '%drive.google.com%' OR media_url ILIKE '%docs.google.com%') THEN 'google_drive'
  WHEN type = 'pdf' AND media_url IS NOT NULL THEN 'pdf_upload'
  WHEN type = 'video' THEN 'file'
  WHEN media_url IS NOT NULL AND (media_url ILIKE '%drive.google.com%' OR media_url ILIKE '%docs.google.com%') THEN 'google_drive'
  WHEN media_url IS NOT NULL AND media_url <> '' THEN 'link'
  ELSE 'text'
END
WHERE source_type = 'file' AND media_url IS NULL;

CREATE INDEX IF NOT EXISTS idx_lessons_category ON public.lessons(category);
CREATE INDEX IF NOT EXISTS idx_lessons_status ON public.lessons(status);
CREATE INDEX IF NOT EXISTS idx_lessons_source_type ON public.lessons(source_type);


-- ── 3. EXTEND PUBLIC.PAST_QUESTIONS TABLE (CREATE IF MISSING) ─────────────────
CREATE TABLE IF NOT EXISTS public.past_questions (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  subject text NOT NULL,
  title text NOT NULL,
  year text,
  type text NOT NULL CHECK (type IN ('video', 'pdf', 'text')),
  media_url text,
  content text,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.past_questions
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'Past Questions',
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'file',
  ADD COLUMN IF NOT EXISTS storage_path text,
  ADD COLUMN IF NOT EXISTS drive_url text,
  ADD COLUMN IF NOT EXISTS embed_url text,
  ADD COLUMN IF NOT EXISTS drive_doc_type text,
  ADD COLUMN IF NOT EXISTS file_name text,
  ADD COLUMN IF NOT EXISTS file_size bigint,
  ADD COLUMN IF NOT EXISTS mime_type text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'past_questions_status_check' AND conrelid = 'public.past_questions'::regclass
  ) THEN
    ALTER TABLE public.past_questions
      ADD CONSTRAINT past_questions_status_check CHECK (status IN ('published', 'draft'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_past_questions_status ON public.past_questions(status);
CREATE INDEX IF NOT EXISTS idx_past_questions_category ON public.past_questions(category);
CREATE INDEX IF NOT EXISTS idx_past_questions_source_type ON public.past_questions(source_type);


-- ── 4. ROW LEVEL SECURITY (RLS) FOR LESSONS & PAST QUESTIONS ──────────────────
-- Students can access published resources only; drafts remain private to admins.
ALTER TABLE public.lessons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view lessons" ON public.lessons;
DROP POLICY IF EXISTS "lessons_select_all" ON public.lessons;
DROP POLICY IF EXISTS "lessons_select_published_or_admin" ON public.lessons;
CREATE POLICY "lessons_select_published_or_admin"
  ON public.lessons FOR SELECT
  USING (status = 'published' OR public.is_admin());

DROP POLICY IF EXISTS "Admin can insert lessons" ON public.lessons;
DROP POLICY IF EXISTS "lessons_insert_admin" ON public.lessons;
CREATE POLICY "lessons_insert_admin"
  ON public.lessons FOR INSERT
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin can update lessons" ON public.lessons;
DROP POLICY IF EXISTS "lessons_update_admin" ON public.lessons;
CREATE POLICY "lessons_update_admin"
  ON public.lessons FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin can delete lessons" ON public.lessons;
DROP POLICY IF EXISTS "lessons_delete_admin" ON public.lessons;
CREATE POLICY "lessons_delete_admin"
  ON public.lessons FOR DELETE
  USING (public.is_admin());

-- Past Questions RLS
ALTER TABLE public.past_questions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view past questions" ON public.past_questions;
DROP POLICY IF EXISTS "past_questions_select_published_or_admin" ON public.past_questions;
CREATE POLICY "past_questions_select_published_or_admin"
  ON public.past_questions FOR SELECT
  USING (status = 'published' OR public.is_admin());

DROP POLICY IF EXISTS "Admins can insert past questions" ON public.past_questions;
DROP POLICY IF EXISTS "past_questions_insert_admin" ON public.past_questions;
CREATE POLICY "past_questions_insert_admin"
  ON public.past_questions FOR INSERT
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update past questions" ON public.past_questions;
DROP POLICY IF EXISTS "past_questions_update_admin" ON public.past_questions;
CREATE POLICY "past_questions_update_admin"
  ON public.past_questions FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete past questions" ON public.past_questions;
DROP POLICY IF EXISTS "past_questions_delete_admin" ON public.past_questions;
CREATE POLICY "past_questions_delete_admin"
  ON public.past_questions FOR DELETE
  USING (public.is_admin());


-- ── 5. SUPABASE STORAGE BUCKET & RLS POLICIES ─────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'lesson-materials',
  'lesson-materials',
  true,
  52428800,
  ARRAY[
    'image/jpeg','image/png','image/gif','image/webp','image/svg+xml',
    'video/mp4','video/webm','video/ogg','video/quicktime',
    'audio/mpeg','audio/ogg','audio/wav','audio/webm',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain','application/zip'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 52428800;

DROP POLICY IF EXISTS "Admin can upload lesson materials" ON storage.objects;
DROP POLICY IF EXISTS "Admin can update lesson materials" ON storage.objects;
DROP POLICY IF EXISTS "Admin can delete lesson materials" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view lesson materials" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload avatars" ON storage.objects;

CREATE POLICY "Admin can upload lesson materials"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'lesson-materials'
    AND public.is_admin()
  );

CREATE POLICY "Admin can update lesson materials"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'lesson-materials'
    AND public.is_admin()
  )
  WITH CHECK (
    bucket_id = 'lesson-materials'
    AND public.is_admin()
  );

CREATE POLICY "Admin can delete lesson materials"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'lesson-materials'
    AND public.is_admin()
  );

CREATE POLICY "Users can upload avatars"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'lesson-materials'
    AND (storage.foldername(name))[1] = 'avatars'
    AND auth.role() = 'authenticated'
  );

CREATE POLICY "Anyone can view lesson materials"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'lesson-materials');
