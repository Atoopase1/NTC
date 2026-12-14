-- Editable attendance counts. Run after attendance_reissue_migration.sql. Safe to re-run.
-- Stores a +/- correction, so new sessions keep counting and no attendance record changes.
-- student_id all zeros = the course's "times taken" total.
BEGIN;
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
  USING (public.is_active_admin() OR public.lecturer_has_course(subject_id, NULL));
REVOKE INSERT, UPDATE, DELETE ON public.attendance_count_adjustments FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_attendance_count(p_subject_id uuid, p_student_id uuid, p_adjustment integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT COALESCE(public.is_active_admin() OR public.lecturer_has_course(p_subject_id, NULL), false) THEN
    RAISE EXCEPTION 'You are not allowed to edit attendance counts for this course';
  END IF;
  IF p_student_id IS NULL OR p_adjustment IS NULL OR abs(p_adjustment) > 1000 THEN
    RAISE EXCEPTION 'Invalid attendance count';
  END IF;
  IF p_adjustment = 0 THEN
    DELETE FROM attendance_count_adjustments WHERE subject_id = p_subject_id AND student_id = p_student_id;
  ELSE
    INSERT INTO attendance_count_adjustments VALUES (p_subject_id, p_student_id, p_adjustment, auth.uid(), now())
    ON CONFLICT (subject_id, student_id) DO UPDATE SET
      adjustment = EXCLUDED.adjustment, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_attendance_count(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_attendance_count(uuid, uuid, integer) TO authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
