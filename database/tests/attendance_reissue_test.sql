-- ==============================================================================
-- Checks attendance_reissue_migration.sql. Paste into the Supabase SQL Editor
-- AFTER running the migration. Creates throw-away users and rows, then ROLLS
-- BACK, so nothing is kept. Success: the last result says ALL TESTS PASSED.
-- Any failure stops with "FAIL: ...". Use a staging project if you have one.
-- ==============================================================================
BEGIN;

CREATE FUNCTION pg_temp.act_as(p_id uuid, p_email text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_id, 'email', p_email, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_id::text, true),
         set_config('request.jwt.claim.email', p_email, true);
$$;

-- Runs a statement that must fail with a message containing p_like.
CREATE FUNCTION pg_temp.must_fail(p_sql text, p_like text, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE '%' || p_like || '%' THEN RAISE EXCEPTION 'FAIL: % (got: %)', p_name, SQLERRM; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL: % (no error)', p_name;
END $$;

DO $$
DECLARE
  boss uuid := gen_random_uuid(); lec uuid := gen_random_uuid(); ta uuid := gen_random_uuid();
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  course uuid; ses uuid; ses2 uuid; ids uuid[];
  tag text := substr(gen_random_uuid()::text, 1, 8);
  ia text; ib text; ic text; io text; u uuid; n int;
BEGIN
  ia := upper('T' || tag || 'A'); ib := upper('T' || tag || 'B'); ic := upper('T' || tag || 'C'); io := upper('T' || tag || 'O');
  ids := ARRAY[boss, lec, ta, a, b, c, outsider];
  PERFORM pg_temp.act_as(boss, 'atoopase@gmail.com');
  FOREACH u IN ARRAY ids LOOP
    INSERT INTO auth.users (id, email) VALUES (u, u::text || '@test.invalid');
    INSERT INTO profiles (id, email, full_name, role) VALUES (u, u::text || '@test.invalid', 'Test ' || left(u::text, 4), 'student')
      ON CONFLICT (id) DO NOTHING;
  END LOOP;
  UPDATE profiles SET index_number = ia WHERE id = a;
  UPDATE profiles SET index_number = ib WHERE id = b;
  UPDATE profiles SET index_number = ic WHERE id = c;
  UPDATE profiles SET index_number = io WHERE id = outsider;
  UPDATE profiles SET role = 'lecturer' WHERE id = lec;

  INSERT INTO subjects (name) VALUES ('Test course ' || tag) RETURNING id INTO course;
  INSERT INTO student_course_preferences (user_id, subject_id) SELECT unnest(ARRAY[ta, a, b, c]), course;
  INSERT INTO lecturer_profiles (user_id, staff_id, full_name, email) VALUES (lec, 'T-' || tag, 'Test lecturer', lec::text || '@test.invalid');
  INSERT INTO lecturer_course_assignments (lecturer_user_id, subject_id) VALUES (lec, course);
  INSERT INTO course_assistants (student_id, subject_id, can_take_attendance) VALUES (ta, course, true);

  INSERT INTO attendance_sessions (title, subject, subject_id, session_date, start_time, end_time, status, reference_lat, reference_lng)
  VALUES ('Closed', 'Test course ' || tag, course, current_date, now() - interval '3 hours', now() - interval '2 hours', 'closed', 7.3, -2.3)
  RETURNING id INTO ses;
  INSERT INTO attendance_sessions (title, subject, subject_id, session_date, start_time, end_time, status)
  VALUES ('Future', 'Test course ' || tag, course, current_date + 1, now() + interval '1 day', now() + interval '2 days', 'scheduled')
  RETURNING id INTO ses2;

  -- Students cannot use staff functions.
  PERFORM pg_temp.act_as(a, 'a@test.invalid');
  PERFORM pg_temp.must_fail(format('SELECT manual_attendance_entry(%L, %L)', ses, ib), 'not allowed', 'student manual entry');
  PERFORM pg_temp.must_fail(format('SELECT reissue_attendance(%L, ARRAY[%L]::uuid[])', ses, a), 'not allowed', 'student self-reissue');
  PERFORM pg_temp.must_fail(format('SELECT submit_reissued_attendance(%L, %L)', ses, ia), 'open reissued', 'submit without reissue');

  -- TA manual entry on a closed session.
  PERFORM pg_temp.act_as(ta, 'ta@test.invalid');
  PERFORM manual_attendance_entry(ses, '  ' || lower(ia));
  ASSERT (SELECT attendance_status = 'present' AND entry_method = 'manual_index' AND marked_by = ta
          FROM attendance_submissions WHERE session_id = ses AND user_id = a), 'FAIL: TA manual entry row';
  PERFORM pg_temp.must_fail(format('SELECT manual_attendance_entry(%L, %L)', ses, ia), 'already has a record', 'duplicate');
  PERFORM pg_temp.must_fail(format('SELECT manual_attendance_entry(%L, %L)', ses, 'NOPE-' || tag), 'No student', 'unknown index');
  PERFORM pg_temp.must_fail(format('SELECT manual_attendance_entry(%L, %L)', ses, io), 'not enrolled', 'other course');
  PERFORM pg_temp.must_fail(format('SELECT manual_attendance_entry(%L, %L)', ses2, ib), 'not started', 'future session');

  -- Lecturer reissues to B only.
  PERFORM pg_temp.act_as(lec, 'lec@test.invalid');
  PERFORM pg_temp.must_fail(format('SELECT reissue_attendance(%L, ARRAY[%L, %L]::uuid[])', ses, b, a), 'already has attendance', 'reissue to present student');
  ASSERT NOT EXISTS (SELECT 1 FROM attendance_reissues WHERE session_id = ses), 'FAIL: partial reissue was kept';
  ASSERT reissue_attendance(ses, ARRAY[b]) = 1, 'FAIL: reissue count';

  PERFORM pg_temp.act_as(c, 'c@test.invalid');
  PERFORM pg_temp.must_fail(format('SELECT submit_reissued_attendance(%L, %L)', ses, ic), 'open reissued', 'unselected student');

  PERFORM pg_temp.act_as(b, 'b@test.invalid');
  SELECT count(*) INTO n FROM my_attendance_reissues();
  ASSERT n = 1, 'FAIL: B should see one reissue';
  PERFORM pg_temp.must_fail(format('SELECT submit_reissued_attendance(%L, %L)', ses, ic), 'does not match', 'wrong index');
  PERFORM submit_reissued_attendance(ses, ib);
  ASSERT (SELECT attendance_status = 'present' AND verification_status = 'verified' AND entry_method = 'reissue' AND marked_by = lec
          FROM attendance_submissions WHERE session_id = ses AND user_id = b), 'FAIL: resubmission row';
  PERFORM pg_temp.must_fail(format('SELECT submit_reissued_attendance(%L, %L)', ses, ib), 'open reissued', 'reissue reused');

  -- Absent mark can be reissued; cancelled and expired reissues cannot be used.
  PERFORM pg_temp.act_as(boss, 'atoopase@gmail.com');
  INSERT INTO attendance_submissions (session_id, user_id, full_name, index_number, attendance_status)
  VALUES (ses, c, 'Test C', ic, 'absent');
  PERFORM reissue_attendance(ses, ARRAY[c]);
  PERFORM revoke_attendance_reissue(ses, c);
  PERFORM pg_temp.act_as(c, 'c@test.invalid');
  PERFORM pg_temp.must_fail(format('SELECT submit_reissued_attendance(%L, %L)', ses, ic), 'open reissued', 'cancelled reissue');
  PERFORM pg_temp.act_as(boss, 'atoopase@gmail.com');
  PERFORM reissue_attendance(ses, ARRAY[c]);
  UPDATE attendance_reissues SET expires_at = now() - interval '1 minute' WHERE session_id = ses AND user_id = c;
  PERFORM pg_temp.act_as(c, 'c@test.invalid');
  PERFORM pg_temp.must_fail(format('SELECT submit_reissued_attendance(%L, %L)', ses, ic), 'open reissued', 'expired reissue');
  PERFORM pg_temp.act_as(boss, 'atoopase@gmail.com');
  PERFORM reissue_attendance(ses, ARRAY[c]);
  PERFORM pg_temp.act_as(c, 'c@test.invalid');
  PERFORM submit_reissued_attendance(ses, ic);
  ASSERT (SELECT count(*) = 1 AND bool_and(attendance_status = 'present') FROM attendance_submissions
          WHERE session_id = ses AND user_id = c), 'FAIL: absent row not updated in place';

  -- Normal rules still apply to ordinary submissions.
  PERFORM pg_temp.act_as(ta, 'ta@test.invalid');
  PERFORM pg_temp.must_fail(format('INSERT INTO attendance_submissions (session_id, user_id, full_name, index_number) VALUES (%L, %L, ''x'', ''y'')', ses, ta),
    'closed', 'normal submission to closed session');
END $$;

-- The reissue table is not reachable directly through the API.
SET LOCAL ROLE authenticated;
SELECT pg_temp.must_fail('SELECT * FROM public.attendance_reissues', 'permission denied', 'direct table access');
RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;
ROLLBACK;
