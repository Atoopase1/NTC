# Database Migrations & Security

All Supabase SQL files for the PrepTrack platform.

## Files & Recommended Run Order

| File | Purpose |
|------|---------|
| `document_uploads_upgrade.sql` | **Document Uploads & Reader Upgrade** — extends `lessons` & `past_questions` with `category`, `source_type`, `storage_path`, `drive_url`, `embed_url`, `drive_doc_type`, `status`, draft privacy RLS, and admin storage policies. |
| `preptrack_migration.sql` | **Main upgrade migration** — creates `attendance_sessions`, `attendance_submissions`, `student_course_preferences`, extends `profiles`, sets up RLS and Realtime. |
| `security_hardening.sql` | **Database Hardening** — PostgreSQL triggers verifying GPS radius, exam scores, anti-privilege escalation, and anti-tamper policies. |
| `database.sql` | Core initial schema (profiles, exam_results, lessons, subjects, scheduled_exams). |
| `admin_migration.sql` | Admin role and permissions setup. |
| `migration_v2.sql` | v2 schema patches and extensions. |
| `fix_rls.sql` | Row Level Security policies clean-up. |
| `setup_messages.sql` | Messaging/notifications schema. |
| `setup_social.sql` | Social and community features schema. |
| `ta_migration.sql` | **Teaching Assistants** — run last, after `multi_lecturer_migration.sql` and `security_hardening.sql`. |
| `attendance_reissue_migration.sql` | **Manual entry & reissued attendance** — run after `ta_migration.sql`. Staff can record a student by index number or reissue submission to selected students. Re-run it if you re-run the multi-lecturer, hardening or TA files. Test with `tests/attendance_reissue_test.sql`. |
| `attendance_counts_migration.sql` | **Editable attendance counts** — run after `attendance_reissue_migration.sql`. |
| `profile_details_migration.sql` | **Student profile details** — adds phone, date of birth, index number, programme, level, title, surname, other names, gender, marital status, country, address and region to `profiles`. Safe to re-run. |
| `student_lecturer_selection_migration.sql` | **Student lecturer selection** — adds the `student_lecturer_selections` table plus functions so students can choose their lecturers and only see those lecturers' study resources and attendance sessions. Run after `multi_lecturer_migration.sql` and `document_uploads_upgrade.sql`. Changes no existing table or policy. Safe to re-run. |
| `programmes_migration.sql` | **Admin-managed programmes** — creates the `programmes` list, merges repeated spellings ("BSc Computer Eng" / "bsc computer eng ") into one, adds admin-only add/rename/delete functions, and makes students pick from the list. Run after `profile_details_migration.sql`. Safe to re-run. |
| `programmes_super_admin_migration.sql` | **Programmes: super admin only + working delete** — run after `programmes_migration.sql`. Only the super admin can add/rename/delete programmes; deleting a programme that is in use lets you move its students and lecturer assignments to another programme; lecturer assignments must use a listed programme. Safe to re-run. |

## How to Apply

1. Open your [Supabase Dashboard](https://supabase.com/dashboard) -> Select your project -> Go to **SQL Editor**.
2. Open `preptrack_migration.sql`, copy and paste the contents into the SQL Editor, and click **Run**.
3. Open `security_hardening.sql`, copy and paste into the SQL Editor, and click **Run** to enforce server-side validation.
