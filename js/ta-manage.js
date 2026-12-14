// ============================================
// PrepTrack - Lecturer: make a student a TA
// ============================================

(() => {
  window.showTaDialog = async (student, courses) => {
    const client = window.getSupabaseClient();
    const dialog = document.createElement('dialog');
    dialog.style.cssText = 'margin:auto;width:min(400px,calc(100vw - 32px));border:1px solid var(--border);border-radius:16px;padding:24px;background:var(--surface,#fff);color:var(--text);';
    dialog.innerHTML = `
      <h2 style="font-size:19px;margin:0 0 4px;">Teaching Assistant</h2>
      <p class="ta-name" style="margin:0 0 16px;"></p>
      <label style="display:block;margin-bottom:14px;">Course
        <select class="admin-input ta-course" style="width:100%;display:block;"></select></label>
      <label style="display:block;margin-bottom:10px;"><input type="checkbox" class="ta-att"> Can take attendance</label>
      <label style="display:block;margin-bottom:10px;">Mock exam results
        <select class="admin-input ta-res" style="width:100%;display:block;">
          <option value="read">Read-only</option><option value="edit">Can change</option>
        </select></label>
      <label style="display:block;margin-bottom:16px;"><input type="checkbox" class="ta-mat"> Can post materials</label>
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
      const g = grants.find(x => x.subject_id === course.value);
      $('.ta-att').checked = !!g?.can_take_attendance;
      $('.ta-res').value = g?.can_edit_results ? 'edit' : 'read';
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

    const run = async (fn, args, done) => {
      save.disabled = remove.disabled = true;
      const { error } = await client.rpc(fn, { p_student_id: student.id, p_subject_id: course.value, ...args });
      save.disabled = remove.disabled = false;
      if (error) { msg.textContent = error.message; return; }
      await load();
      msg.textContent = done;
    };
    save.onclick = () => run('set_course_assistant', {
      p_attendance: $('.ta-att').checked,
      p_edit_results: $('.ta-res').value === 'edit',
      p_materials: $('.ta-mat').checked
    }, 'Saved. The student will see “TA Panel” on their dashboard.');
    remove.onclick = () => run('remove_course_assistant', {}, 'TA access removed.');
    course.onchange = () => { msg.textContent = ''; showGrant(); };
    await load();
  };
})();

// ============================================
// PrepTrack - Admin: TA Management
// Search a lecturer, see their courses and TAs, then assign, edit, change or
// remove a TA. Uses the same database functions as the lecturer dialog above
// (set_course_assistant / remove_course_assistant), so the same rules apply:
// only the super admin or the course's own lecturer may change a TA, and a TA
// must be a student enrolled in that course.
// ============================================

(() => {
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const norm = v => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const nameOf = p => (p && (p.full_name || p.email)) || 'Student';

  window.openTaManagement = async ({ getData }) => {
    const client = window.getSupabaseClient?.();
    if (!client || !window.supaDB?.getLecturersWithAssignments) return;

    const overlay = document.createElement('div');
    overlay.className = 'results-modal-overlay active';
    overlay.innerHTML = `
      <div class="results-modal ta-mgr" role="dialog" aria-modal="true" aria-labelledby="taMgrTitle" style="max-width:660px;width:95%;">
        <div class="results-modal-header">
          <div>
            <div class="results-modal-title" id="taMgrTitle">TA Management</div>
            <div class="ta-sub">Find a lecturer to see their courses and teaching assistants.</div>
          </div>
          <button type="button" class="modal-close-btn" data-close aria-label="Close">&times;</button>
        </div>
        <div class="ta-find">
          <input type="search" class="admin-input ta-lect-search" placeholder="Search lecturer by name, email or staff ID" autocomplete="off" aria-label="Search lecturer">
          <div class="ta-results ta-lect-results" hidden></div>
        </div>
        <p class="ta-msg" role="status" hidden></p>
        <div class="ta-view"></div>
      </div>`;
    document.body.appendChild(overlay);

    const $ = sel => overlay.querySelector(sel);
    const input = $('.ta-lect-search'), results = $('.ta-lect-results'), view = $('.ta-view'), msg = $('.ta-msg');
    const onKey = e => { if (e.key === 'Escape') close(); };
    const close = () => { document.removeEventListener('keydown', onKey); overlay.remove(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('[data-close]')) close(); });

    const say = (text, bad) => {
      msg.textContent = text || '';
      msg.hidden = !text;
      msg.style.color = bad ? 'var(--danger)' : 'var(--text-light)';
    };

    let lecturers = [], lecturer = null, courses = [], grants = [], people = new Map(), editor = null;

    // ── Lecturer search ─────────────────────────────────────────────
    const { data: lecturerRows, error: lecturerError } = await window.supaDB.getLecturersWithAssignments();
    if (lecturerError) say('Could not load lecturers. ' + (lecturerError.message || ''), true);
    lecturers = lecturerRows || [];
    input.focus();

    input.addEventListener('input', () => {
      const q = norm(input.value);
      if (!q) { results.hidden = true; results.innerHTML = ''; return; }
      const hits = lecturers.filter(l => norm(`${l.full_name} ${l.email} ${l.staff_id}`).includes(q)).slice(0, 8);
      results.innerHTML = hits.length
        ? hits.map(l => `<button type="button" class="ta-pick" data-id="${esc(l.user_id)}"><strong>${esc(l.full_name)}</strong><span>${esc([l.staff_id, l.email].filter(Boolean).join(' · '))}${l.is_active === false ? ' · inactive' : ''}</span></button>`).join('')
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

    // ── Load one lecturer's courses and TAs ─────────────────────────
    const selectLecturer = async l => {
      lecturer = l; editor = null; say('');
      const byCourse = new Map();
      (l.assignments || []).filter(a => a.is_active !== false && a.subject_id).forEach(a => {
        const c = byCourse.get(a.subject_id) || { id: a.subject_id, name: a.subjects?.name || 'Course', code: a.subjects?.course_code || '', terms: new Set() };
        const term = [a.programme, a.academic_level].filter(Boolean).join(' · ');
        if (term) c.terms.add(term);
        byCourse.set(a.subject_id, c);
      });
      courses = [...byCourse.values()];
      await loadGrants();
      render();
    };

    const loadGrants = async () => {
      grants = [];
      const { students } = getData();
      people = new Map(students.map(s => [s.id, s]));
      if (!courses.length) return;
      const { data, error } = await client.from('course_assistants').select('*').in('subject_id', courses.map(c => c.id));
      if (error) { say('TA settings are unavailable. Run database/ta_migration.sql in Supabase.', true); return; }
      grants = data || [];
      const missing = [...new Set(grants.map(g => g.student_id))].filter(id => !people.has(id));
      if (missing.length) {
        const { data: rows } = await client.from('profiles').select('id, full_name, email, index_number').in('id', missing);
        (rows || []).forEach(r => people.set(r.id, r));
      }
    };

    // ── Rendering ───────────────────────────────────────────────────
    const chips = g => [
      g.can_take_attendance ? 'Attendance' : null,
      g.can_edit_results ? 'Results: can change' : 'Results: read-only',
      g.can_post_materials ? 'Materials' : null
    ].filter(Boolean).map(c => `<span class="ta-chip">${esc(c)}</span>`).join('');

    const rowHtml = g => {
      const p = people.get(g.student_id);
      return `
        <div class="ta-row" data-student="${esc(g.student_id)}">
          <div class="ta-who"><strong>${esc(nameOf(p))}</strong><span>${esc((p && (p.index_number || p.email)) || '')}</span><div class="ta-chips">${chips(g)}</div></div>
          <div class="ta-actions">
            <button type="button" class="btn btn-sm btn-outline" data-act="edit">Edit</button>
            <button type="button" class="btn btn-sm btn-outline" data-act="change">Change</button>
            <button type="button" class="btn btn-sm btn-outline ta-danger" data-act="remove">Remove</button>
          </div>
        </div>`;
    };

    const courseHtml = c => {
      const list = grants.filter(g => g.subject_id === c.id);
      return `
        <section class="ta-course" data-subject="${esc(c.id)}">
          <div class="ta-course-head">
            <div><strong>${esc(c.name)}</strong><span>${esc([c.code, [...c.terms].join(', ')].filter(Boolean).join(' · '))}</span></div>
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
        : '<div class="ta-none">This lecturer has no active courses yet. Assign courses under Manage Admins.</div>');
    };

    // ── Assign / edit / change editor ───────────────────────────────
    const isEnrolled = (student, course) => {
      const { enrollments } = getData();
      return enrollments.some(e => e.user_id === student.id && String(e.subject_id) === String(course.id) && (e.enrollment_status || 'active') === 'active')
        || (!!norm(student.course) && norm(student.course) === norm(course.name));
    };

    const openEditor = (subjectId, mode, oldId) => {
      const course = courses.find(c => c.id === subjectId);
      const slot = view.querySelector(`.ta-course[data-subject="${CSS.escape(subjectId)}"] .ta-editor-slot`);
      if (!course || !slot) return;
      view.querySelectorAll('.ta-editor-slot').forEach(s => { s.innerHTML = ''; });
      const old = oldId ? grants.find(g => g.subject_id === subjectId && g.student_id === oldId) : null;
      const oldName = nameOf(oldId && people.get(oldId));
      editor = { subjectId, mode, oldId, student: mode === 'edit' ? people.get(oldId) || { id: oldId } : null };

      const title = mode === 'edit' ? `Edit permissions: ${oldName}`
        : mode === 'change' ? `Change TA (replaces ${oldName})` : `Assign a TA for ${course.name}`;
      slot.innerHTML = `
        <div class="ta-editor">
          <div class="ta-editor-title">${esc(title)}</div>
          ${mode === 'edit' ? '' : `
            <label class="admin-label">Student</label>
            <input type="search" class="admin-input ta-student-search" placeholder="Search student by name, index number or email" autocomplete="off">
            <div class="ta-results ta-student-results" hidden></div>
            <div class="ta-chosen" hidden></div>`}
          <div class="ta-perms">
            <label><input type="checkbox" class="ta-att" ${old?.can_take_attendance ? 'checked' : ''}> Can take attendance</label>
            <label>Mock exam results
              <select class="admin-input ta-res"><option value="read">Read-only</option><option value="edit" ${old?.can_edit_results ? 'selected' : ''}>Can change</option></select>
            </label>
            <label><input type="checkbox" class="ta-mat" ${old?.can_post_materials ? 'checked' : ''}> Can post materials</label>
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
          const hits = getData().students
            .filter(s => norm(`${s.full_name} ${s.surname} ${s.other_names} ${s.email} ${s.index_number}`).includes(text))
            .map(s => ({ s, enrolled: isEnrolled(s, course), ta: grants.some(g => g.subject_id === subjectId && g.student_id === s.id) }))
            .sort((a, b) => (b.enrolled - a.enrolled) || nameOf(a.s).localeCompare(nameOf(b.s)))
            .slice(0, 8);
          found.innerHTML = hits.length
            ? hits.map(({ s, enrolled, ta }) => `<button type="button" class="ta-pick" data-id="${esc(s.id)}" ${enrolled ? '' : 'disabled'}><strong>${esc(nameOf(s))}</strong><span>${esc(s.index_number || s.email || '')}${enrolled ? '' : ' · not enrolled in this course'}${ta ? ' · already a TA' : ''}</span></button>`).join('')
            : '<div class="ta-none">No student found.</div>';
          found.hidden = false;
        });
        found.addEventListener('click', e => {
          const btn = e.target.closest('.ta-pick');
          const s = btn && !btn.disabled && getData().students.find(x => x.id === btn.dataset.id);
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
        let { error } = await client.rpc('set_course_assistant', {
          p_student_id: studentId,
          p_subject_id: subjectId,
          p_attendance: q('.ta-att').checked,
          p_edit_results: q('.ta-res').value === 'edit',
          p_materials: q('.ta-mat').checked
        });
        if (error) { say(error.message, true); save.disabled = false; return; }

        let warning = '';
        if (mode === 'change' && oldId && oldId !== studentId) {
          const res = await client.rpc('remove_course_assistant', { p_student_id: oldId, p_subject_id: subjectId });
          if (res.error) warning = ` The previous TA could not be removed: ${res.error.message}`;
        }
        editor = null;
        await loadGrants();
        render();
        say(warning ? `New TA saved.${warning}` : 'Saved. The student will see “TA Panel” on their dashboard.', !!warning);
      };
    };

    // ── Clicks inside the lecturer view ─────────────────────────────
    view.addEventListener('click', async e => {
      const btn = e.target.closest('[data-act]');
      const section = btn && btn.closest('.ta-course');
      if (!btn || !section) return;
      const subjectId = section.dataset.subject;
      const studentId = btn.closest('.ta-row')?.dataset.student;
      say('');
      if (btn.dataset.act === 'assign') openEditor(subjectId, 'assign');
      else if (btn.dataset.act === 'edit') openEditor(subjectId, 'edit', studentId);
      else if (btn.dataset.act === 'change') openEditor(subjectId, 'change', studentId);
      else if (btn.dataset.act === 'remove') {
        const course = courses.find(c => c.id === subjectId);
        if (!confirm(`Remove ${nameOf(people.get(studentId))} as TA for ${course?.name || 'this course'}?`)) return;
        btn.disabled = true;
        const { error } = await client.rpc('remove_course_assistant', { p_student_id: studentId, p_subject_id: subjectId });
        if (error) { say(error.message, true); btn.disabled = false; return; }
        await loadGrants();
        render();
        say('TA access removed.');
      }
    });
  };
})();
