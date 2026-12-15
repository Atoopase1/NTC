// ============================================
// PrepTrack - Teaching Assistant Promotion & Management
// Supports:
//   1. Lecturer quick dialog (window.showTaDialog)
//   2. Admin inline/modal "Promote Student to TA" by selecting the lecturer
//      they serve, scoped strictly to that lecturer's courses and granted
//      permissions (window.mountPromoteStudentToTa, window.openAdminPromoteStudentToTaModal)
//   3. Full TA Management modal for Super Admin & Active Admins (window.openTaManagement)
// ============================================

(() => {
  'use strict';

  const esc = v => String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const norm = v => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const nameOf = p => (p && (p.full_name || p.email)) || 'Student';

  const TA_PERMS = [
    { key: 'can_view_students', label: 'View enrolled students list', def: true },
    { key: 'can_take_attendance', label: 'Take & manage attendance (sessions, roll call, reissue)', def: true },
    { key: 'can_view_results', label: 'View mock exam results & course assessment scores', def: true },
    { key: 'can_edit_results', label: 'Edit mock results & enter/manage assessment scores', def: false },
    { key: 'can_post_materials', label: 'Post study materials & past questions', def: false }
  ];

  async function fetchLecturersWithCourses(client) {
    // Try unified RPC first (works for both Super Admin and delegated Active Admins)
    try {
      const { data, error } = await client.rpc('admin_list_lecturers_and_courses');
      if (!error && Array.isArray(data)) {
        const byLec = new Map();
        data.forEach(row => {
          const lecId = String(row.lecturer_user_id);
          let lec = byLec.get(lecId);
          if (!lec) {
            lec = {
              user_id: lecId,
              full_name: row.full_name || row.email || 'Lecturer',
              email: row.email || '',
              staff_id: row.staff_id || '',
              title: row.title || '',
              is_active: row.is_active !== false,
              coursesMap: new Map()
            };
            byLec.set(lecId, lec);
          }
          if (row.subject_id) {
            const cId = String(row.subject_id);
            let course = lec.coursesMap.get(cId);
            if (!course) {
              course = {
                id: cId,
                name: row.subject_name || 'Course',
                code: row.course_code || '',
                terms: new Set()
              };
              lec.coursesMap.set(cId, course);
            }
            const term = [row.programme, row.academic_level].filter(Boolean).join(' · ');
            if (term) course.terms.add(term);
          }
        });
        return [...byLec.values()].map(l => ({
          ...l,
          courses: [...l.coursesMap.values()].map(c => ({ ...c, terms: [...c.terms] }))
        }));
      }
    } catch { /* fallback below */ }

    // Fallback for Super Admin before migration runs
    if (window.supaDB?.getLecturersWithAssignments) {
      const { data, error } = await window.supaDB.getLecturersWithAssignments();
      if (error) throw error;
      return (data || [])
        .filter(l => l.is_active !== false)
        .map(l => {
          const byCourse = new Map();
          (l.assignments || []).filter(a => a.is_active !== false && a.subject_id).forEach(a => {
            const cId = String(a.subject_id);
            const c = byCourse.get(cId) || {
              id: cId,
              name: a.subjects?.name || 'Course',
              code: a.subjects?.course_code || '',
              terms: []
            };
            const term = [a.programme, a.academic_level].filter(Boolean).join(' · ');
            if (term && !c.terms.includes(term)) c.terms.push(term);
            byCourse.set(cId, c);
          });
          return {
            user_id: String(l.user_id),
            full_name: l.full_name || l.email || 'Lecturer',
            email: l.email || '',
            staff_id: l.staff_id || '',
            title: l.title || '',
            is_active: l.is_active !== false,
            courses: [...byCourse.values()]
          };
        });
    }
    return [];
  }

  async function saveTaAssignment(client, { studentId, subjectId, lecturerId, perms }) {
    const payload = {
      p_student_id: studentId,
      p_subject_id: subjectId,
      p_attendance: !!perms.can_take_attendance,
      p_edit_results: !!perms.can_edit_results,
      p_materials: !!perms.can_post_materials,
      p_lecturer_id: lecturerId || null,
      p_view_students: !!perms.can_view_students,
      p_view_results: !!(perms.can_view_results || perms.can_edit_results)
    };
    let { error } = await client.rpc('set_course_assistant', payload);
    // Fallback if older 5-argument SQL signature is deployed
    if (error && /set_course_assistant|function/i.test(error.message || '')) {
      const retry = await client.rpc('set_course_assistant', {
        p_student_id: studentId,
        p_subject_id: subjectId,
        p_attendance: !!perms.can_take_attendance,
        p_edit_results: !!perms.can_edit_results,
        p_materials: !!perms.can_post_materials
      });
      error = retry.error;
    }
    if (error) throw error;
  }

  // ── 1. Lecturer direct TA dialog (from My Students row) ────────────────────
  window.showTaDialog = async (student, courses) => {
    const client = window.getSupabaseClient();
    const dialog = document.createElement('dialog');
    dialog.style.cssText = 'margin:auto;width:min(430px,calc(100vw - 32px));border:1px solid var(--border);border-radius:16px;padding:24px;background:var(--surface,#fff);color:var(--text);';
    dialog.innerHTML = `
      <h2 style="font-size:19px;margin:0 0 4px;">Teaching Assistant</h2>
      <p class="ta-name" style="margin:0 0 16px;font-weight:600;"></p>
      <label style="display:block;margin-bottom:14px;">Course
        <select class="admin-input ta-course" style="width:100%;display:block;margin-top:4px;"></select></label>
      <div class="ta-perms" style="margin-bottom:14px;">
        <label><input type="checkbox" class="ta-stu" checked> Can view enrolled students</label>
        <label><input type="checkbox" class="ta-att"> Can take &amp; manage attendance</label>
        <label>Results &amp; Assessments
          <select class="admin-input ta-res" style="width:100%;display:block;margin-top:4px;">
            <option value="none">Hidden (no access)</option>
            <option value="read">View only (read-only)</option>
            <option value="edit">Can view &amp; edit scores</option>
          </select>
        </label>
        <label><input type="checkbox" class="ta-mat"> Can post study materials &amp; past questions</label>
      </div>
      <p class="ta-msg" role="status" style="margin:0 0 12px;font-size:14px;"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary ta-save">Save</button>
        <button type="button" class="btn btn-outline ta-remove">Remove TA</button>
        <button type="button" class="btn btn-outline ta-close">Close</button>
      </div>`;
    const $ = sel => dialog.querySelector(sel);
    const course = $('.ta-course'), msg = $('.ta-msg'), save = $('.ta-save'), remove = $('.ta-remove');
    $('.ta-name').textContent = student.full_name || student.email || 'Student';
    courses.forEach(c => course.add(new Option(c.name, c.id)));
    $('.ta-close').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.showModal();

    let grants = [];
    const showGrant = () => {
      const g = grants.find(x => String(x.subject_id) === String(course.value));
      $('.ta-stu').checked = g ? g.can_view_students !== false : true;
      $('.ta-att').checked = !!g?.can_take_attendance;
      $('.ta-res').value = g?.can_edit_results ? 'edit' : (g ? (g.can_view_results === false ? 'none' : 'read') : 'read');
      $('.ta-mat').checked = !!g?.can_post_materials;
      save.textContent = g ? 'Save changes' : 'Make TA';
      remove.hidden = !g;
      remove.style.display = g ? '' : 'none';
    };
    const load = async () => {
      const { data, error } = await client.from('course_assistants').select('*').eq('student_id', student.id);
      if (error) {
        msg.textContent = 'TA settings are unavailable. Run database/ta_migration.sql in Supabase.';
        save.disabled = true;
      }
      grants = data || [];
      showGrant();
    };

    if (!courses.length) {
      msg.textContent = 'This student is not enrolled in any of your courses.';
      save.disabled = true;
      remove.style.display = 'none';
      return;
    }

    save.onclick = async () => {
      save.disabled = remove.disabled = true;
      msg.textContent = '';
      try {
        const resMode = $('.ta-res').value;
        await saveTaAssignment(client, {
          studentId: student.id,
          subjectId: course.value,
          perms: {
            can_view_students: $('.ta-stu').checked,
            can_take_attendance: $('.ta-att').checked,
            can_view_results: resMode === 'read' || resMode === 'edit',
            can_edit_results: resMode === 'edit',
            can_post_materials: $('.ta-mat').checked
          }
        });
        await load();
        msg.textContent = 'Saved. The student now has access in TA Portal (and can switch to Student View anytime).';
      } catch (err) {
        msg.textContent = err.message || 'Could not save TA settings.';
      } finally {
        save.disabled = remove.disabled = false;
      }
    };

    remove.onclick = async () => {
      save.disabled = remove.disabled = true;
      const { error } = await client.rpc('remove_course_assistant', { p_student_id: student.id, p_subject_id: course.value });
      save.disabled = remove.disabled = false;
      if (error) { msg.textContent = error.message; return; }
      await load();
      msg.textContent = 'TA access removed.';
    };

    course.onchange = () => { msg.textContent = ''; showGrant(); };
    await load();
  };

  // ── 2. Shared Admin/Lecturer UI: Search Student -> Select Lecturer -> Courses & Perms ─
  window.mountPromoteStudentToTa = async (container, options = {}) => {
    if (!container) return;
    const client = window.getSupabaseClient?.();
    if (!client) return;

    const {
      preselectedStudent = null,
      preselectedLecturer = null,
      isLecturerSelf = false,
      localStudents = null,
      onSaved = null
    } = options;

    container.innerHTML = `
      <div class="ta-promote-panel">
        <div class="ta-find" data-step-student>
          <label class="ta-step-label">1. Search Student to Add / Promote as TA</label>
          <input type="search" class="admin-input ta-stu-search" placeholder="Search student by name, index number or email..." autocomplete="off">
          <div class="ta-results ta-stu-results" hidden></div>
          <div class="ta-chosen ta-stu-chosen" hidden></div>
        </div>

        <div style="margin-bottom:var(--space-sm);" ${preselectedLecturer ? 'hidden' : ''}>
          <label class="ta-step-label">2. Select Lecturer He Serves</label>
          <select class="admin-input ta-lec-select" style="width:100%;">
            <option value="">Loading lecturers...</option>
          </select>
        </div>

        <div class="ta-lec-courses-box" style="margin-bottom:var(--space-sm);" hidden>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <label class="ta-step-label" style="margin:0;">${preselectedLecturer ? '2.' : '3.'} Select Courses Taught by ${preselectedLecturer ? esc(preselectedLecturer.full_name || 'This Lecturer') : 'This Lecturer'} Only</label>
            <button type="button" class="btn btn-sm btn-outline ta-select-all-courses">Select all</button>
          </div>
          <div class="ta-courses-checklist"></div>
        </div>

        <div class="ta-perms-box" style="margin-bottom:var(--space-sm);">
          <label class="ta-step-label">${preselectedLecturer ? '3.' : '4.'} Permissions (What This TA Can &amp; Cannot Manage / See)</label>
          <div class="ta-perms" style="margin:6px 0 0;">
            ${TA_PERMS.map(p => `
              <label><input type="checkbox" class="ta-perm-cb" data-perm="${esc(p.key)}" ${p.def ? 'checked' : ''}> <span>${esc(p.label)}</span></label>
            `).join('')}
          </div>
        </div>

        <p class="ta-msg ta-prom-msg" role="status" hidden></p>

        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn btn-primary ta-prom-submit" disabled>${preselectedStudent ? 'Save TA Permissions' : 'Promote to TA'}</button>
        </div>
      </div>
    `;

    const $ = sel => container.querySelector(sel);
    const stuSearch = $('.ta-stu-search');
    const stuResults = $('.ta-stu-results');
    const stuChosen = $('.ta-stu-chosen');
    const lecSelect = $('.ta-lec-select');
    const coursesBox = $('.ta-lec-courses-box');
    const coursesList = $('.ta-courses-checklist');
    const selectAllBtn = $('.ta-select-all-courses');
    const msgEl = $('.ta-prom-msg');
    const submitBtn = $('.ta-prom-submit');

    let selectedStudent = null;
    let studentGrants = [];
    let lecturers = [];
    let searchTimer = null;

    const say = (text, bad = false) => {
      msgEl.textContent = text || '';
      msgEl.hidden = !text;
      msgEl.style.color = bad ? 'var(--danger)' : 'var(--success, #16a34a)';
    };

    const editCb = container.querySelector('[data-perm="can_edit_results"]');
    const viewResCb = container.querySelector('[data-perm="can_view_results"]');
    if (editCb && viewResCb) {
      editCb.addEventListener('change', () => {
        if (editCb.checked) viewResCb.checked = true;
      });
      viewResCb.addEventListener('change', () => {
        if (!viewResCb.checked) editCb.checked = false;
      });
    }

    const updateSubmitState = () => {
      const checkedCourses = coursesList.querySelectorAll('input[type="checkbox"]:checked').length;
      const checkedPerms = container.querySelectorAll('.ta-perm-cb:checked').length;
      submitBtn.disabled = !(selectedStudent && lecSelect.value && checkedCourses > 0 && checkedPerms > 0);
    };

    const renderLecturerCourses = () => {
      const lec = lecturers.find(l => l.user_id === lecSelect.value);
      if (!lec) {
        coursesBox.hidden = true;
        coursesList.innerHTML = '';
        updateSubmitState();
        return;
      }
      coursesBox.hidden = false;
      if (!lec.courses.length) {
        coursesList.innerHTML = '<div class="ta-none" style="grid-column:1/-1;">This lecturer has no active assigned courses yet.</div>';
        selectAllBtn.hidden = true;
        updateSubmitState();
        return;
      }
      selectAllBtn.hidden = lec.courses.length < 2;

      const grantedIds = new Set(studentGrants.map(g => String(g.subject_id)));
      coursesList.innerHTML = lec.courses.map((c, idx) => {
        const already = grantedIds.has(String(c.id));
        const checkByDefault = already || lec.courses.length === 1;
        return `
          <label class="ta-course-check-item">
            <input type="checkbox" value="${esc(c.id)}" ${checkByDefault ? 'checked' : ''} data-cidx="${idx}">
            <span>
              <strong>${esc(c.name)}${already ? ' (current TA)' : ''}</strong>
              <small>${esc([c.code, ...c.terms].filter(Boolean).join(' · ') || 'Active course')}</small>
            </span>
          </label>`;
      }).join('');

      // If student already has a grant for one of this lecturer's courses, preload permissions cleanly
      const matchGrant = studentGrants.find(g => lec.courses.some(c => String(c.id) === String(g.subject_id)));
      if (matchGrant) {
        TA_PERMS.forEach(p => {
          const cb = container.querySelector(`[data-perm="${p.key}"]`);
          if (cb) cb.checked = p.key === 'can_view_students'
            ? matchGrant.can_view_students !== false
            : (p.key === 'can_view_results' ? (matchGrant.can_view_results !== false || !!matchGrant.can_edit_results) : !!matchGrant[p.key]);
        });
      }
      updateSubmitState();
    };

    coursesList.addEventListener('change', updateSubmitState);
    container.querySelector('.ta-perms-box').addEventListener('change', updateSubmitState);

    selectAllBtn.addEventListener('click', () => {
      const cbs = [...coursesList.querySelectorAll('input[type="checkbox"]')];
      const allChecked = cbs.length > 0 && cbs.every(cb => cb.checked);
      cbs.forEach(cb => { cb.checked = !allChecked; });
      selectAllBtn.textContent = allChecked ? 'Select all' : 'Clear all';
      updateSubmitState();
    });

    const pickStudent = async (stu) => {
      selectedStudent = stu;
      say('');
      stuResults.hidden = true;
      stuSearch.hidden = true;
      stuChosen.hidden = false;
      const meta = [stu.index_number, stu.email, stu.programme].filter(Boolean).join(' · ');
      stuChosen.innerHTML = `
        <span><strong>${esc(nameOf(stu))}</strong><small style="display:block;color:var(--text-light);font-size:11px;">${esc(meta)}</small></span>
        ${preselectedStudent ? '' : '<button type="button" class="btn btn-sm btn-outline ta-change-stu">Change</button>'}`;
      stuChosen.querySelector('.ta-change-stu')?.addEventListener('click', () => {
        selectedStudent = null;
        studentGrants = [];
        stuChosen.hidden = true;
        stuSearch.hidden = false;
        stuSearch.value = '';
        stuSearch.focus();
        renderLecturerCourses();
        updateSubmitState();
      });

      // Load student's existing TA grants
      try {
        const { data } = await client.from('course_assistants').select('*').eq('student_id', stu.id);
        studentGrants = data || [];
      } catch {
        studentGrants = [];
      }
      renderLecturerCourses();
      updateSubmitState();
    };

    const runStudentSearch = async () => {
      const rawQ = stuSearch.value.trim();
      if (rawQ.length < 2) { stuResults.hidden = true; stuResults.innerHTML = ''; return; }
      let hits = [];
      const localList = typeof localStudents === 'function' ? localStudents() : localStudents;
      if (Array.isArray(localList) && localList.length) {
        const q = norm(rawQ);
        hits = localList
          .filter(s => norm(`${s.full_name} ${s.surname} ${s.other_names} ${s.email} ${s.index_number}`).includes(q))
          .slice(0, 10);
      } else {
        const clean = rawQ.replace(/[,()*%\\]/g, ' ').trim();
        if (clean.length < 2) { stuResults.hidden = true; return; }
        if (isLecturerSelf) {
          const { data, error } = await client.rpc('lecturer_search_ta_candidates', { p_query: clean });
          if (error) {
            say('Could not search students: ' + error.message, true);
            return;
          }
          hits = data || [];
        } else {
          const { data, error } = await client
            .from('profiles')
            .select('id, full_name, email, index_number, programme, academic_level, role')
            .eq('role', 'student')
            .or(`full_name.ilike.%${clean}%,email.ilike.%${clean}%,index_number.ilike.%${clean}%`)
            .limit(10);
          if (error) {
            say('Could not search students: ' + error.message, true);
            return;
          }
          hits = data || [];
        }
      }
      stuResults.innerHTML = hits.length
        ? hits.map((s, idx) => `
            <button type="button" class="ta-pick" data-sidx="${idx}">
              <strong>${esc(nameOf(s))}</strong>
              <span>${esc([s.index_number, s.email, s.programme].filter(Boolean).join(' · '))}</span>
            </button>`).join('')
        : '<div class="ta-none">No matching student found.</div>';
      stuResults._hits = hits;
      stuResults.hidden = false;
    };

    stuSearch.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(runStudentSearch, 250);
    });
    stuResults.addEventListener('click', e => {
      const btn = e.target.closest('.ta-pick');
      const stu = btn && stuResults._hits && stuResults._hits[Number(btn.dataset.sidx)];
      if (stu) pickStudent(stu);
    });

    // Load lecturers (or lock to the preselected lecturer)
    if (preselectedLecturer) {
      lecturers = [{
        user_id: String(preselectedLecturer.user_id),
        full_name: preselectedLecturer.full_name || 'Lecturer',
        staff_id: preselectedLecturer.staff_id || '',
        title: preselectedLecturer.title || '',
        courses: Array.isArray(preselectedLecturer.courses) ? preselectedLecturer.courses : []
      }];
      lecSelect.innerHTML = `<option value="${esc(preselectedLecturer.user_id)}">${esc(preselectedLecturer.full_name || 'Lecturer')}</option>`;
      lecSelect.value = String(preselectedLecturer.user_id);
      renderLecturerCourses();
    } else {
      try {
        lecturers = await fetchLecturersWithCourses(client);
        if (!lecturers.length) {
          lecSelect.innerHTML = '<option value="">No active lecturers available yet</option>';
        } else {
          lecSelect.innerHTML = '<option value="">-- Choose the lecturer this TA serves --</option>' +
            lecturers.map(l => {
              const label = `${l.title ? l.title + ' ' : ''}${l.full_name}${l.staff_id ? ' (' + l.staff_id + ')' : ''} — ${l.courses.length} course${l.courses.length === 1 ? '' : 's'}`;
              return `<option value="${esc(l.user_id)}">${esc(label)}</option>`;
            }).join('');
        }
      } catch (err) {
        lecSelect.innerHTML = '<option value="">Could not load lecturers</option>';
        say('Could not load lecturers: ' + (err.message || ''), true);
      }
    }

    lecSelect.addEventListener('change', () => {
      say('');
      renderLecturerCourses();
    });

    submitBtn.addEventListener('click', async () => {
      if (!selectedStudent || !lecSelect.value) return;
      const subjectIds = [...coursesList.querySelectorAll('input[type="checkbox"]:checked')].map(cb => cb.value);
      if (!subjectIds.length) { say('Select at least one course taught by this lecturer.', true); return; }

      const perms = {};
      TA_PERMS.forEach(p => {
        const cb = container.querySelector(`[data-perm="${p.key}"]`);
        perms[p.key] = !!(cb && cb.checked);
      });
      if (perms.can_edit_results) perms.can_view_results = true;

      submitBtn.disabled = true;
      const prevLabel = submitBtn.textContent;
      submitBtn.textContent = 'Promoting...';
      say('');

      try {
        for (const subjectId of subjectIds) {
          await saveTaAssignment(client, {
            studentId: selectedStudent.id,
            subjectId,
            lecturerId: lecSelect.value,
            perms
          });
        }
        const lec = lecturers.find(l => l.user_id === lecSelect.value);
        const successMsg = `${nameOf(selectedStudent)} promoted to TA for ${subjectIds.length} course${subjectIds.length === 1 ? '' : 's'} under ${lec ? lec.full_name : 'selected lecturer'}.`;
        say(successMsg, false);
        window.showToast?.(successMsg, 'success');
        if (typeof onSaved === 'function') await onSaved();
      } catch (err) {
        const errMsg = err.message || 'Could not promote student to TA.';
        say(errMsg, true);
        window.showToast?.(errMsg, 'error');
      } finally {
        submitBtn.textContent = prevLabel;
        updateSubmitState();
      }
    });

    if (preselectedStudent) {
      await pickStudent(preselectedStudent);
    }
  };

  // ── 3. Modal to Add/Edit TA under a specific Lecturer (for Manage Admins & Lecturer Dashboard) ─
  window.openAdminPromoteStudentToTaModal = async (student, { preselectedLecturer = null, isLecturerSelf = false, onSaved } = {}) => {
    if (!student && !preselectedLecturer) return;
    const lecLabel = preselectedLecturer ? (preselectedLecturer.full_name || 'Lecturer') : '';
    const titleText = student
      ? `Edit TA Permissions: ${nameOf(student)}`
      : (lecLabel ? `Add TA under ${lecLabel}` : 'Promote Student to TA');
    const subText = lecLabel
      ? `Search a student and configure which courses taught by ${lecLabel} they can access and what they are allowed to do.`
      : 'Select the lecturer this student serves, their courses, and allowed permissions.';

    const overlay = document.createElement('div');
    overlay.className = 'results-modal-overlay active';
    overlay.innerHTML = `
      <div class="results-modal ta-mgr" role="dialog" aria-modal="true" aria-labelledby="taPromModalTitle" style="max-width:620px;width:95%;max-height:90vh;overflow-y:auto;">
        <div class="results-modal-header">
          <div>
            <div class="results-modal-title" id="taPromModalTitle">${esc(titleText)}</div>
            <div class="ta-sub">${esc(subText)}</div>
          </div>
          <button type="button" class="modal-close-btn" data-close aria-label="Close">&times;</button>
        </div>
        <div class="ta-promote-modal-slot"></div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => { document.removeEventListener('keydown', onKey); overlay.remove(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('[data-close]')) close(); });

    await window.mountPromoteStudentToTa(overlay.querySelector('.ta-promote-modal-slot'), {
      preselectedStudent: student || null,
      preselectedLecturer,
      isLecturerSelf,
      onSaved: async () => {
        if (typeof onSaved === 'function') await onSaved();
      }
    });
  };

  // ── 4. Full Admin TA Management Modal (Promote Student + Browse by Lecturer) ─
  window.openTaManagement = async ({ getData, onSaved } = {}) => {
    const client = window.getSupabaseClient?.();
    if (!client) return;

    const overlay = document.createElement('div');
    overlay.className = 'results-modal-overlay active';
    overlay.innerHTML = `
      <div class="results-modal ta-mgr" role="dialog" aria-modal="true" aria-labelledby="taMgrTitle" style="max-width:680px;width:95%;max-height:90vh;overflow-y:auto;">
        <div class="results-modal-header">
          <div>
            <div class="results-modal-title" id="taMgrTitle">TA Management</div>
            <div class="ta-sub">Promote a student to TA by selecting the lecturer they serve, or manage TAs per lecturer.</div>
          </div>
          <button type="button" class="modal-close-btn" data-close aria-label="Close">&times;</button>
        </div>

        <div class="ta-tab-bar">
          <button type="button" class="btn btn-sm btn-primary" data-ta-tab="promote">Promote Student to TA</button>
          <button type="button" class="btn btn-sm btn-outline" data-ta-tab="by-lecturer">Browse by Lecturer</button>
        </div>

        <div data-ta-panel="promote"></div>

        <div data-ta-panel="by-lecturer" hidden>
          <div class="ta-find">
            <input type="search" class="admin-input ta-lect-search" placeholder="Search lecturer by name, email or staff ID" autocomplete="off" aria-label="Search lecturer">
            <div class="ta-results ta-lect-results" hidden></div>
          </div>
          <p class="ta-msg ta-lec-msg" role="status" hidden></p>
          <div class="ta-view"></div>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const $ = sel => overlay.querySelector(sel);
    const close = () => { document.removeEventListener('keydown', onKey); overlay.remove(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('[data-close]')) close(); });

    const promotePanel = $('[data-ta-panel="promote"]');
    const lecPanel = $('[data-ta-panel="by-lecturer"]');
    overlay.querySelectorAll('[data-ta-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.taTab;
        overlay.querySelectorAll('[data-ta-tab]').forEach(b => {
          b.className = b.dataset.taTab === tab ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-outline';
        });
        promotePanel.hidden = tab !== 'promote';
        lecPanel.hidden = tab !== 'by-lecturer';
        if (tab === 'by-lecturer') $('.ta-lect-search')?.focus();
      });
    });

    await window.mountPromoteStudentToTa(promotePanel, {
      localStudents: getData ? () => getData().students : null,
      onSaved: async () => {
        if (typeof onSaved === 'function') await onSaved();
      }
    });

    // ── Browse by Lecturer tab ───────────────────────────────────────────
    const input = $('.ta-lect-search'), results = $('.ta-lect-results'), view = $('.ta-view'), msg = $('.ta-lec-msg');
    const say = (text, bad) => {
      msg.textContent = text || '';
      msg.hidden = !text;
      msg.style.color = bad ? 'var(--danger)' : 'var(--text-light)';
    };

    let lecturers = [], lecturer = null, courses = [], grants = [], people = new Map(), editor = null;
    try {
      lecturers = await fetchLecturersWithCourses(client);
    } catch (err) {
      say('Could not load lecturers: ' + (err.message || ''), true);
    }

    input.addEventListener('input', () => {
      const q = norm(input.value);
      if (!q) { results.hidden = true; results.innerHTML = ''; return; }
      const hits = lecturers.filter(l => norm(`${l.full_name} ${l.email} ${l.staff_id}`).includes(q)).slice(0, 8);
      results.innerHTML = hits.length
        ? hits.map(l => `<button type="button" class="ta-pick" data-id="${esc(l.user_id)}"><strong>${esc(l.full_name)}</strong><span>${esc([l.staff_id, l.email].filter(Boolean).join(' · '))}</span></button>`).join('')
        : '<div class="ta-none">No lecturer found.</div>';
      results.hidden = false;
    });

    results.addEventListener('click', e => {
      const btn = e.target.closest('.ta-pick');
      const picked = btn && lecturers.find(l => String(l.user_id) === btn.dataset.id);
      if (!picked) return;
      results.hidden = true;
      input.value = picked.full_name;
      selectLecturer(picked);
    });

    const selectLecturer = async l => {
      lecturer = l; editor = null; say('');
      courses = l.courses || [];
      await loadGrants();
      render();
    };

    const loadGrants = async () => {
      grants = [];
      const stuList = getData ? (getData().students || []) : [];
      people = new Map(stuList.map(s => [s.id, s]));
      if (!courses.length) return;
      const { data, error } = await client.from('course_assistants').select('*').in('subject_id', courses.map(c => c.id));
      if (error) { say('TA settings unavailable: ' + error.message, true); return; }
      grants = (data || []).filter(g => !g.lecturer_id || String(g.lecturer_id) === String(lecturer.user_id));
      const missing = [...new Set(grants.map(g => g.student_id))].filter(id => !people.has(id));
      if (missing.length) {
        const { data: rows } = await client.from('profiles').select('id, full_name, email, index_number').in('id', missing);
        (rows || []).forEach(r => people.set(r.id, r));
      }
    };

    const chips = g => [
      g.can_view_students !== false ? 'Students' : null,
      g.can_take_attendance ? 'Attendance' : null,
      g.can_edit_results ? 'Results: edit' : (g.can_view_results !== false ? 'Results: view' : null),
      g.can_post_materials ? 'Materials' : null
    ].filter(Boolean).map(c => `<span class="ta-chip">${esc(c)}</span>`).join('');

    const rowHtml = g => {
      const p = people.get(g.student_id);
      return `
        <div class="ta-row" data-student="${esc(g.student_id)}">
          <div class="ta-who"><strong>${esc(nameOf(p))}</strong><span>${esc((p && (p.index_number || p.email)) || '')}</span><div class="ta-chips">${chips(g)}</div></div>
          <div class="ta-actions">
            <button type="button" class="btn btn-sm btn-outline" data-act="edit">Edit</button>
            <button type="button" class="btn btn-sm btn-outline ta-danger" data-act="remove">Remove</button>
          </div>
        </div>`;
    };

    const courseHtml = c => {
      const list = grants.filter(g => String(g.subject_id) === String(c.id));
      return `
        <section class="ta-course" data-subject="${esc(c.id)}">
          <div class="ta-course-head">
            <div><strong>${esc(c.name)}</strong><span>${esc([c.code, ...(c.terms || [])].filter(Boolean).join(' · '))}</span></div>
            <button type="button" class="btn btn-sm btn-primary" data-act="assign">Assign TA</button>
          </div>
          ${list.length ? list.map(rowHtml).join('') : '<div class="ta-none">No TA assigned yet.</div>'}
          <div class="ta-editor-slot"></div>
        </section>`;
    };

    const render = () => {
      if (!lecturer) { view.innerHTML = ''; return; }
      const head = `
        <div class="ta-lect">
          <strong>${esc(lecturer.full_name)}</strong>
          <span>${esc([lecturer.title, lecturer.staff_id, lecturer.email].filter(Boolean).join(' · '))}</span>
        </div>`;
      view.innerHTML = head + (courses.length
        ? courses.map(courseHtml).join('')
        : '<div class="ta-none">This lecturer has no active courses yet.</div>');
    };

    const openEditor = (subjectId, mode, oldId) => {
      const course = courses.find(c => String(c.id) === String(subjectId));
      const slot = view.querySelector(`.ta-course[data-subject="${CSS.escape(subjectId)}"] .ta-editor-slot`);
      if (!course || !slot) return;
      view.querySelectorAll('.ta-editor-slot').forEach(s => { s.innerHTML = ''; });
      const old = oldId ? grants.find(g => String(g.subject_id) === String(subjectId) && g.student_id === oldId) : null;
      const oldName = nameOf(oldId && people.get(oldId));
      editor = { subjectId, mode, oldId, student: mode === 'edit' ? (people.get(oldId) || { id: oldId }) : null };

      slot.innerHTML = `
        <div class="ta-editor">
          <div class="ta-editor-title">${esc(mode === 'edit' ? `Edit permissions: ${oldName}` : `Assign a TA for ${course.name}`)}</div>
          ${mode === 'edit' ? '' : `
            <input type="search" class="admin-input ta-student-search" placeholder="Search student by name, index number or email" autocomplete="off">
            <div class="ta-results ta-student-results" hidden></div>
            <div class="ta-chosen" hidden></div>`}
          <div class="ta-perms">
            <label><input type="checkbox" class="ta-stu" ${!old || old.can_view_students !== false ? 'checked' : ''}> View enrolled students</label>
            <label><input type="checkbox" class="ta-att" ${old?.can_take_attendance ? 'checked' : ''}> Take &amp; manage attendance</label>
            <label>Results &amp; Assessments
              <select class="admin-input ta-res">
                <option value="none" ${old && old.can_view_results === false && !old.can_edit_results ? 'selected' : ''}>Hidden</option>
                <option value="read" ${!old || (old.can_view_results !== false && !old.can_edit_results) ? 'selected' : ''}>View only</option>
                <option value="edit" ${old?.can_edit_results ? 'selected' : ''}>Can edit</option>
              </select>
            </label>
            <label><input type="checkbox" class="ta-mat" ${old?.can_post_materials ? 'checked' : ''}> Post study materials &amp; past questions</label>
          </div>
          <div class="ta-editor-actions">
            <button type="button" class="btn btn-sm btn-primary ta-save" ${mode === 'edit' ? '' : 'disabled'}>${mode === 'edit' ? 'Save changes' : 'Make TA'}</button>
            <button type="button" class="btn btn-sm btn-outline ta-cancel">Cancel</button>
          </div>
        </div>`;

      const q = sel => slot.querySelector(sel);
      q('.ta-cancel').onclick = () => { slot.innerHTML = ''; editor = null; };
      const search = q('.ta-student-search');
      if (search) {
        const found = q('.ta-student-results'), chosen = q('.ta-chosen');
        search.focus();
        search.addEventListener('input', () => {
          const text = norm(search.value);
          if (text.length < 2) { found.hidden = true; found.innerHTML = ''; return; }
          const stuList = getData ? (getData().students || []) : [];
          const hits = stuList
            .filter(s => norm(`${s.full_name} ${s.surname} ${s.other_names} ${s.email} ${s.index_number}`).includes(text))
            .slice(0, 8);
          found.innerHTML = hits.length
            ? hits.map(s => `<button type="button" class="ta-pick" data-id="${esc(s.id)}"><strong>${esc(nameOf(s))}</strong><span>${esc(s.index_number || s.email || '')}</span></button>`).join('')
            : '<div class="ta-none">No student found.</div>';
          found.hidden = false;
        });
        found.addEventListener('click', e => {
          const btn = e.target.closest('.ta-pick');
          const stuList = getData ? (getData().students || []) : [];
          const s = btn && stuList.find(x => x.id === btn.dataset.id);
          if (!s) return;
          editor.student = s;
          found.hidden = true; search.hidden = true;
          chosen.hidden = false;
          chosen.innerHTML = `<span><strong>${esc(nameOf(s))}</strong> ${esc(s.index_number || '')}</span><button type="button" class="btn btn-sm btn-outline">Pick another</button>`;
          chosen.querySelector('button').onclick = () => {
            editor.student = null; chosen.hidden = true; search.hidden = false; search.value = ''; search.focus();
            q('.ta-save').disabled = true;
          };
          q('.ta-save').disabled = false;
        });
      }

      q('.ta-save').onclick = async () => {
        const studentId = editor?.student?.id;
        if (!studentId) return;
        const save = q('.ta-save');
        save.disabled = true;
        try {
          const resMode = q('.ta-res').value;
          await saveTaAssignment(client, {
            studentId,
            subjectId,
            lecturerId: lecturer.user_id,
            perms: {
              can_view_students: q('.ta-stu').checked,
              can_take_attendance: q('.ta-att').checked,
              can_view_results: resMode === 'read' || resMode === 'edit',
              can_edit_results: resMode === 'edit',
              can_post_materials: q('.ta-mat').checked
            }
          });
          editor = null;
          await loadGrants();
          render();
          say('Saved.');
          if (typeof onSaved === 'function') await onSaved();
        } catch (err) {
          say(err.message || 'Could not save TA.', true);
          save.disabled = false;
        }
      };
    };

    view.addEventListener('click', async e => {
      const btn = e.target.closest('[data-act]');
      const section = btn && btn.closest('.ta-course');
      if (!btn || !section) return;
      const subjectId = section.dataset.subject;
      const studentId = btn.closest('.ta-row')?.dataset.student;
      say('');
      if (btn.dataset.act === 'assign') openEditor(subjectId, 'assign');
      else if (btn.dataset.act === 'edit') openEditor(subjectId, 'edit', studentId);
      else if (btn.dataset.act === 'remove') {
        const course = courses.find(c => String(c.id) === String(subjectId));
        if (!confirm(`Remove ${nameOf(people.get(studentId))} as TA for ${course?.name || 'this course'}?`)) return;
        btn.disabled = true;
        const { error } = await client.rpc('remove_course_assistant', { p_student_id: studentId, p_subject_id: subjectId });
        if (error) { say(error.message, true); btn.disabled = false; return; }
        await loadGrants();
        render();
        say('TA access removed.');
        if (typeof onSaved === 'function') await onSaved();
      }
    });
  };
})();
