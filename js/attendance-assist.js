// ============================================
// PrepTrack - Manual entry & reissue (staff)
// Used by the admin records view and the TA panel.
// Permissions are enforced in attendance_reissue_migration.sql.
// ============================================

(function () {
  'use strict';

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const field = 'min-height:44px;padding:8px 12px;border:1px solid var(--border);border-radius:10px;background:transparent;color:inherit;font:inherit;font-size:16px;';

  async function mount(box, sessionId, onChange) {
    if (!box || box.dataset.session === String(sessionId)) return;
    box.dataset.session = sessionId;
    box.innerHTML = '';
    if (!sessionId) return;

    const client = window.getSupabaseClient();
    const rpc = async (fn, args) => {
      const { data, error } = await client.rpc(fn, args);
      if (error) throw error;
      return data;
    };
    // True while this box still shows the session we started with.
    const current = () => box.dataset.session === String(sessionId);

    try {
      if (!await rpc('can_manage_session_attendance', { p_session_id: sessionId })) return;
    } catch (e) {
      console.warn('[attendance-assist] unavailable:', e.message);
      delete box.dataset.session;
      return;
    }
    if (!current()) return;

    box.innerHTML = `
      <div style="border:1px solid var(--border);border-radius:14px;padding:16px;margin:12px 0;">
        <strong>Student without a phone</strong>
        <p data-msg role="status" style="margin:6px 0;font-weight:600;"></p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input data-index aria-label="Index number" placeholder="Index number" autocomplete="off" style="${field}flex:1;min-width:160px;">
          <button type="button" class="btn btn-primary" data-enter>Record present</button>
        </div>
        <details style="margin-top:14px;">
          <summary style="cursor:pointer;font-weight:600;padding:8px 0;">Reissue attendance to selected students</summary>
          <p style="font-size:13px;color:var(--text-light);margin:4px 0 8px;">Select only students you know attended. They sign in and enter their index number. No location check.</p>
          <input data-search aria-label="Search students" placeholder="Search name or index number" style="${field}width:100%;">
          <div data-list style="max-height:280px;overflow-y:auto;margin:8px 0;"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <label>Open for <select data-hours style="${field}">
              <option value="1">1 hour</option><option value="24" selected>24 hours</option>
              <option value="72">3 days</option><option value="168">7 days</option></select></label>
            <button type="button" class="btn btn-primary" data-reissue>Reissue (0)</button>
          </div>
        </details>
      </div>`;

    const $ = sel => box.querySelector(`[data-${sel}]`);
    const say = (text, bad) => { $('msg').textContent = text; $('msg').style.color = bad ? '#ef4444' : ''; };
    const selected = new Set();
    let students = [];

    const eligible = s => (!s.record_status || s.record_status === 'absent') && !!(s.index_number || '').trim();
    const count = () => { $('reissue').textContent = `Reissue (${selected.size})`; $('reissue').disabled = !selected.size; };

    const render = () => {
      const q = $('search').value.trim().toLowerCase();
      // Students who already have attendance are left out.
      const rows = students.filter(s => (!s.record_status || s.record_status === 'absent') &&
        `${s.full_name || ''} ${s.index_number || ''}`.toLowerCase().includes(q));
      $('list').innerHTML = rows.map(s => `
        <div style="display:flex;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--border);">
          <input type="checkbox" data-pick="${esc(s.user_id)}" aria-label="Select ${esc(s.full_name)}"
            style="width:20px;height:20px;min-height:0;margin:0;flex:none;"
            ${selected.has(s.user_id) ? 'checked' : ''} ${eligible(s) ? '' : 'disabled'}>
          <span style="flex:1;">${esc(s.full_name || 'Student')}<br><small>${esc(s.index_number || 'No index number on profile')}
            ${s.record_status === 'absent' ? ' · marked absent' : ''}
            ${s.reissue_expires_at ? ` · reissued until ${esc(new Date(s.reissue_expires_at).toLocaleString())}` : ''}</small></span>
          ${s.reissue_expires_at ? `<button type="button" class="btn btn-outline btn-sm" data-revoke="${esc(s.user_id)}">Cancel</button>` : ''}
        </div>`).join('') || '<p>No students without attendance.</p>';
      count();
    };

    const load = async () => {
      students = await rpc('attendance_reissue_candidates', { p_session_id: sessionId }) || [];
      selected.forEach(id => { if (!students.some(s => s.user_id === id && eligible(s))) selected.delete(id); });
      render();
    };

    const run = async (button, work) => {
      button.disabled = true;
      say('Saving…');
      try {
        say(await work());
        await load();
        if (onChange) await onChange();
      } catch (e) {
        say(e.message || 'Something went wrong. Try again.', true);
      }
      button.disabled = false;
      count();
    };

    const enter = () => {
      const value = $('index').value.trim();
      if (!value) { say('Enter an index number.', true); return; }
      if ($('enter').disabled) return;
      run($('enter'), async () => {
        const r = await rpc('manual_attendance_entry', { p_session_id: sessionId, p_index_number: value });
        $('index').value = '';
        $('index').focus();
        return `Recorded present: ${r.full_name || 'Student'} (${r.index_number})`;
      });
    };
    $('enter').onclick = enter;
    $('index').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); enter(); } };
    $('search').oninput = render;
    $('list').onchange = e => {
      const id = e.target.dataset.pick;
      if (!id) return;
      if (e.target.checked) selected.add(id); else selected.delete(id);
      count();
    };
    $('list').onclick = e => {
      const button = e.target.closest('[data-revoke]');
      if (!button) return;
      run(button, async () => {
        await rpc('revoke_attendance_reissue', { p_session_id: sessionId, p_student_id: button.dataset.revoke });
        return 'Reissue cancelled.';
      });
    };
    $('reissue').onclick = () => run($('reissue'), async () => {
      const n = await rpc('reissue_attendance', {
        p_session_id: sessionId, p_student_ids: [...selected], p_hours: Number($('hours').value)
      });
      selected.clear();
      return `Reissued to ${n} student${n === 1 ? '' : 's'}.`;
    });

    try { await load(); } catch (e) { say(e.message, true); count(); }
  }

  window.PrepTrackAssist = { mount };
})();
