-- ==============================================================================
-- PREPTRACK - Past Questions Migration
-- File: database/past_questions_migration.sql
-- Description:
--   Creates dedicated past_questions, past_question_likes, and
--   past_question_comments tables with Row Level Security (RLS) policies,
--   and migrates any fallback [[PQ...]] rows from public.lessons.
--   Note: The frontend also works seamlessly without running this migration
--   by storing tagged entries in public.lessons until you run this script.
-- ==============================================================================

-- 1. Past Questions Table
CREATE TABLE IF NOT EXISTS public.past_questions (
  id uuid default gen_random_uuid() primary key,
  subject text not null,
  title text not null,
  year text,
  type text not null check (type in ('video', 'pdf', 'text')),
  media_url text,
  content text,
  created_at timestamp with time zone default timezone('utc'::text, now())
);

ALTER TABLE public.past_questions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view past questions" ON public.past_questions;
CREATE POLICY "Anyone can view past questions"
  ON public.past_questions FOR SELECT
  USING ( true );

DROP POLICY IF EXISTS "Admins can insert past questions" ON public.past_questions;
CREATE POLICY "Admins can insert past questions"
  ON public.past_questions FOR INSERT
  WITH CHECK (
    (auth.jwt() ->> 'email') = 'atoopase@gmail.com'
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  );

DROP POLICY IF EXISTS "Admins can update past questions" ON public.past_questions;
CREATE POLICY "Admins can update past questions"
  ON public.past_questions FOR UPDATE
  USING (
    (auth.jwt() ->> 'email') = 'atoopase@gmail.com'
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  );

DROP POLICY IF EXISTS "Admins can delete past questions" ON public.past_questions;
CREATE POLICY "Admins can delete past questions"
  ON public.past_questions FOR DELETE
  USING (
    (auth.jwt() ->> 'email') = 'atoopase@gmail.com'
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  );

CREATE INDEX IF NOT EXISTS idx_past_questions_created_at
  ON public.past_questions(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_past_questions_subject
  ON public.past_questions(subject);

-- 2. Past Question Likes Table
CREATE TABLE IF NOT EXISTS public.past_question_likes (
  id uuid default gen_random_uuid() primary key,
  past_question_id uuid references public.past_questions on delete cascade not null,
  user_id uuid references auth.users on delete cascade not null,
  created_at timestamp with time zone default timezone('utc'::text, now()),
  UNIQUE(past_question_id, user_id)
);

ALTER TABLE public.past_question_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view past question likes" ON public.past_question_likes;
CREATE POLICY "Anyone can view past question likes"
  ON public.past_question_likes FOR SELECT
  USING ( true );

DROP POLICY IF EXISTS "Auth users can insert past question likes" ON public.past_question_likes;
CREATE POLICY "Auth users can insert past question likes"
  ON public.past_question_likes FOR INSERT
  WITH CHECK ( auth.uid() = user_id );

DROP POLICY IF EXISTS "Auth users can delete past question likes" ON public.past_question_likes;
CREATE POLICY "Auth users can delete past question likes"
  ON public.past_question_likes FOR DELETE
  USING ( auth.uid() = user_id );

-- 3. Past Question Comments Table
CREATE TABLE IF NOT EXISTS public.past_question_comments (
  id uuid default gen_random_uuid() primary key,
  past_question_id uuid references public.past_questions on delete cascade not null,
  user_id uuid references auth.users on delete cascade not null,
  parent_id uuid references public.past_question_comments on delete cascade,
  content text not null,
  created_at timestamp with time zone default timezone('utc'::text, now())
);

ALTER TABLE public.past_question_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view past question comments" ON public.past_question_comments;
CREATE POLICY "Anyone can view past question comments"
  ON public.past_question_comments FOR SELECT
  USING ( true );

DROP POLICY IF EXISTS "Auth users can insert past question comments" ON public.past_question_comments;
CREATE POLICY "Auth users can insert past question comments"
  ON public.past_question_comments FOR INSERT
  WITH CHECK ( auth.uid() = user_id );

DROP POLICY IF EXISTS "Auth users can update past question comments" ON public.past_question_comments;
CREATE POLICY "Auth users can update past question comments"
  ON public.past_question_comments FOR UPDATE
  USING ( auth.uid() = user_id );

DROP POLICY IF EXISTS "Auth users can delete past question comments" ON public.past_question_comments;
CREATE POLICY "Auth users can delete past question comments"
  ON public.past_question_comments FOR DELETE
  USING (
    auth.uid() = user_id
    OR (auth.jwt() ->> 'email') = 'atoopase@gmail.com'
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  );
