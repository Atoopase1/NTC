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
