// ============================================
// PrepTrack - Student Lecturer Selection
// - Loads the lecturers a student can follow and the ones they picked
// - Saves the selection (persisted in the database, so it follows the
//   student to any device and survives log out / log in)
// - Filters Study Resources and Attendance sessions to the selected lecturers
// - Renders the "My Lecturers" picker on the student dashboard
//
// Needs database/student_lecturer_selection_migration.sql. Until that is run
// the feature switches itself off and pages behave exactly as before.
// ============================================

(function () {
  'use strict';

  var PAGE_SIZE = 1000;   // API returns at most 1000 rows per request
  var MAX_PAGES = 20;

  var baseCache = null;
  var basePromise = null;

  function getClient() {
    if (typeof window.getSupabaseClient === 'function') {
      var c = window.getSupabaseClient();
      if (c) return c;
    }
    return window.supabaseClient || null;
  }

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // True when the failure just means the migration has not been run yet.
  function isFeatureMissing(err) {
    if (!err) return false;
    var msg = String(err.message || '').toLowerCase();
    var code = String(err.code || '');
    return code === 'PGRST202' || code === 'PGRST205' || code === '42883' || code === '42P01' ||
      msg.indexOf('could not find the function') !== -1 ||
      msg.indexOf('schema cache') !== -1 ||
      (msg.indexOf('student_lecturer_selections') !== -1 && msg.indexOf('does not exist') !== -1);
  }

  function normalizeLecturer(row) {
    return {
      id: String(row.lecturer_user_id),
      name: row.full_name || 'Lecturer',
      title: row.title || '',
      department: row.department || '',
      courses: Array.isArray(row.courses) ? row.courses : []
    };
  }

  function sameSet(a, b) {
    if (a.size !== b.size) return false;
    var same = true;
    a.forEach(function (v) { if (!b.has(v)) same = false; });
    return same;
  }

  // ── Base state: who is signed in, which lecturers exist, which are selected ──
  // active=true  -> the student should only see selected lecturers' content
  // active=false -> no scoping (staff accounts, migration missing, load error,
  //                 or no lecturers exist yet), so nothing is ever hidden by mistake.
  async function loadBase(force) {
    if (!force && baseCache) return baseCache;
    if (!force && basePromise) return basePromise;

    basePromise = (async function () {
      var state = {
        ready: false,
        active: false,
        isStudent: false,
        userId: null,
        lecturers: [],
        selectedIds: new Set(),
        error: null,
        featureMissing: false
      };
      try {
        var sb = getClient();
        if (!sb || !window.supaAuth || !window.supaAuth.getUserAccessContext) {
          state.error = new Error('Not initialised');
          return state;
        }
        var ctx = await window.supaAuth.getUserAccessContext();
        state.userId = ctx && ctx.user ? ctx.user.id : null;
        state.isStudent = !!(ctx && ctx.user && ctx.role === 'student');
        if (!state.isStudent) return state;

        var results = await Promise.all([
          sb.rpc('list_selectable_lecturers'),
          sb.from('student_lecturer_selections').select('lecturer_user_id').eq('user_id', state.userId)
        ]);
        var lecRes = results[0];
        var selRes = results[1];
        var err = lecRes.error || selRes.error;
        if (err) {
          state.error = err;
          state.featureMissing = isFeatureMissing(err);
          if (!state.featureMissing) console.warn('Lecturer selection could not load:', err);
          return state;
        }

        state.lecturers = (lecRes.data || []).map(normalizeLecturer);
        var valid = new Set(state.lecturers.map(function (l) { return l.id; }));
        (selRes.data || []).forEach(function (r) {
          var id = String(r.lecturer_user_id);
          if (valid.has(id)) state.selectedIds.add(id);   // ignore lecturers who are no longer active
        });
        state.ready = true;
        state.active = state.lecturers.length > 0;
        return state;
      } catch (e) {
        state.error = e;
        console.warn('Lecturer selection unavailable:', e);
        return state;
      }
    })();

    baseCache = await basePromise;
    basePromise = null;
    return baseCache;
  }

  function invalidate() {
    baseCache = null;
    basePromise = null;
  }

  // ── Which lecturer owns each resource / session (fetched fresh every call) ──
  async function fetchContentMap() {
    var sb = getClient();
    var lessons = new Map();
    var sessions = new Map();
    for (var page = 0; page < MAX_PAGES; page++) {
      var from = page * PAGE_SIZE;
      var res = await sb.rpc('get_lecturer_content_map').range(from, from + PAGE_SIZE - 1);
      if (res.error) throw res.error;
      var rows = res.data || [];
      rows.forEach(function (r) {
        var target = r.kind === 'lesson' ? lessons : (r.kind === 'session' ? sessions : null);
        if (!target) return;
        var key = String(r.item_id);
        if (!target.has(key)) target.set(key, []);
        target.get(key).push(String(r.lecturer_user_id));
      });
      if (rows.length < PAGE_SIZE) break;
    }
    return { lessons: lessons, sessions: sessions };
  }

  function lecturerName(base, id) {
    for (var i = 0; i < base.lecturers.length; i++) {
      if (base.lecturers[i].id === id) return base.lecturers[i].name;
    }
    return '';
  }

  // Returns a context the pages can use directly:
  //   ctx.active, ctx.selectedIds, ctx.selectedLecturers
  //   ctx.filterLessons(items) / ctx.filterSessions(items)
  // When ctx.active is false the filter functions return the items untouched.
  async function load() {
    var base = await loadBase(false);
    var map = null;
    var active = base.active;

    if (active) {
      try {
        map = await fetchContentMap();
      } catch (e) {
        console.warn('Lecturer content map unavailable, showing everything:', e);
        active = false;   // fail open: never hide study material because of a lookup error
      }
    }

    function scope(items, kindMap, annotate) {
      if (!active || !Array.isArray(items)) return items;
      var out = [];
      items.forEach(function (item) {
        var ids = kindMap.get(String(item.id)) || [];
        var hit = ids.some(function (id) { return base.selectedIds.has(id); });
        if (!hit) return;
        if (annotate) {
          var copy = Object.assign({}, item);
          copy._lecturerIds = ids;
          copy._lecturerNames = ids.map(function (id) { return lecturerName(base, id); }).filter(Boolean);
          out.push(copy);
        } else {
          out.push(item);
        }
      });
      return out;
    }

    return {
      active: active,
      isStudent: base.isStudent,
      selectedIds: base.selectedIds,
      lecturers: base.lecturers,
      selectedLecturers: base.lecturers.filter(function (l) { return base.selectedIds.has(l.id); }),
      filterLessons: function (items) { return scope(items, map ? map.lessons : new Map(), true); },
      filterSessions: function (items) { return scope(items, map ? map.sessions : new Map(), false); }
    };
  }

  // ── Save ───────────────────────────────────────────────────────────────────
  async function save(ids) {
    var sb = getClient();
    if (!sb) throw new Error('Not connected. Please refresh and try again.');
    var clean = Array.from(new Set((ids || []).map(String)));
    var res = await sb.rpc('set_my_lecturers', { p_lecturer_ids: clean });
    if (res.error) throw res.error;
    return loadBase(true);   // re-read from the database so the UI shows what was really saved
  }

  // ── Dashboard picker ───────────────────────────────────────────────────────
  var ICON_CHECK = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';

  function initials(name) {
    var parts = String(name || '').replace(/^(dr|prof|mr|mrs|ms|rev)\.?\s+/i, '').trim().split(/\s+/);
    var a = parts[0] ? parts[0][0] : '';
    var b = parts.length > 1 ? parts[parts.length - 1][0] : '';
    return (a + b).toUpperCase() || 'L';
  }

  function toast(msg, type) {
    if (typeof window.showToast === 'function') window.showToast(msg, type);
  }

  async function mountPicker(body) {
    var card = body.closest('.dash-card-lecturers');
    body.innerHTML = '<div class="lp-loading"><div class="skeleton skeleton-text"></div><div class="skeleton skeleton-text" style="margin-top:8px;width:60%;"></div></div>';

    var state = await loadBase(true);

    // Staff accounts do not pick lecturers
    if (state.userId && !state.isStudent) {
      if (card) card.style.display = 'none';
      return;
    }

    if (!state.ready) {
      if (state.featureMissing) {
        body.innerHTML = '<p class="lp-note">Lecturer selection is not set up yet. Ask your administrator to run <code>student_lecturer_selection_migration.sql</code> in Supabase.</p>';
      } else {
        body.innerHTML = '<p class="lp-note">We couldn\'t load your lecturers right now.</p><button type="button" class="btn btn-secondary lp-retry">Try again</button>';
        var retry = body.querySelector('.lp-retry');
        if (retry) retry.addEventListener('click', function () { mountPicker(body); });
      }
      return;
    }

    if (state.lecturers.length === 0) {
      body.innerHTML = '<p class="lp-note">No lecturers are available yet. Once your administrator adds lecturers, you can choose yours here.</p>';
      return;
    }

    var saved = new Set(state.selectedIds);
    var draft = new Set(state.selectedIds);
    var editing = saved.size === 0;   // first visit: open the chooser straight away
    var saving = false;

    function summaryHtml() {
      var chosen = state.lecturers.filter(function (l) { return saved.has(l.id); });
      if (chosen.length === 0) {
        return '<p class="lp-callout">You haven\'t chosen any lecturers yet. Study Resources and Attendance stay empty until you pick the lecturers you study under.</p>';
      }
      return '<div class="lp-chips" aria-label="Your lecturers">' + chosen.map(function (l) {
        return '<span class="lp-chip"><span class="lp-chip-avatar">' + esc(initials(l.name)) + '</span>' + esc(l.name) + '</span>';
      }).join('') + '</div>';
    }

    function itemHtml(l) {
      var sub = [l.title, l.department].filter(Boolean).join(' · ');
      var courses = l.courses.length ? l.courses.join(' · ') : '';
      var isOn = draft.has(l.id);
      var hay = (l.name + ' ' + sub + ' ' + courses).toLowerCase();
      return '<label class="lp-item' + (isOn ? ' is-selected' : '') + '" data-hay="' + esc(hay) + '">' +
        '<input type="checkbox" value="' + esc(l.id) + '"' + (isOn ? ' checked' : '') + '>' +
        '<span class="lp-avatar" aria-hidden="true">' + esc(initials(l.name)) + '</span>' +
        '<span class="lp-meta"><strong>' + esc(l.name) + '</strong>' +
        (sub ? '<small>' + esc(sub) + '</small>' : '') +
        (courses ? '<em class="lp-courses">' + esc(courses) + '</em>' : '') +
        '</span>' +
        '<span class="lp-check" aria-hidden="true">' + ICON_CHECK + '</span>' +
        '</label>';
    }

    function render() {
      body.innerHTML =
        '<div class="lp-summary"></div>' +
        '<div class="lp-editor"' + (editing ? '' : ' hidden') + '>' +
          '<p class="lp-intro">Choose the lecturers you study under. Study Resources and Attendance will only show their materials and sessions.</p>' +
          '<div class="lp-toolbar">' +
            '<input type="search" class="lp-search" placeholder="Search lecturers or courses..." aria-label="Search lecturers or courses">' +
            '<span class="lp-count" aria-live="polite"></span>' +
          '</div>' +
          '<div class="lp-grid" role="group" aria-label="Lecturers">' + state.lecturers.map(itemHtml).join('') + '</div>' +
          '<p class="lp-empty-search" hidden>No lecturers match your search.</p>' +
          '<div class="lp-actions">' +
            '<span class="lp-status" role="status" aria-live="polite"></span>' +
            '<button type="button" class="btn btn-secondary lp-cancel">Cancel</button>' +
            '<button type="button" class="btn btn-primary lp-save" disabled>Save selection</button>' +
          '</div>' +
        '</div>';

      var summary = body.querySelector('.lp-summary');
      var editor = body.querySelector('.lp-editor');
      var grid = body.querySelector('.lp-grid');
      var search = body.querySelector('.lp-search');
      var countEl = body.querySelector('.lp-count');
      var saveBtn = body.querySelector('.lp-save');
      var cancelBtn = body.querySelector('.lp-cancel');
      var statusEl = body.querySelector('.lp-status');
      var emptySearch = body.querySelector('.lp-empty-search');
      var toggleBtn = card ? card.querySelector('.lp-toggle') : null;

      function paintSummary() { summary.innerHTML = summaryHtml(); }

      function paintToggle() {
        if (!toggleBtn) return;
        toggleBtn.hidden = false;
        toggleBtn.textContent = editing ? 'Close' : (saved.size === 0 ? 'Choose lecturers' : 'Change');
        toggleBtn.setAttribute('aria-expanded', editing ? 'true' : 'false');
      }

      function paintControls() {
        var dirty = !sameSet(saved, draft);
        countEl.textContent = draft.size + ' selected';
        saveBtn.disabled = saving || !dirty;
        saveBtn.textContent = saving ? 'Saving…' : 'Save selection';
        cancelBtn.hidden = saved.size === 0 && !dirty;   // nothing to go back to on first visit
        cancelBtn.disabled = saving;
      }

      function syncChecks() {
        grid.querySelectorAll('input[type="checkbox"]').forEach(function (cb) {
          cb.checked = draft.has(cb.value);
          var label = cb.closest('.lp-item');
          if (label) label.classList.toggle('is-selected', cb.checked);
        });
      }

      function setEditing(on) {
        editing = on;
        editor.hidden = !on;
        paintToggle();
        if (on) statusEl.textContent = '';
      }

      grid.addEventListener('change', function (e) {
        var input = e.target;
        if (!input || input.type !== 'checkbox') return;
        if (input.checked) draft.add(input.value); else draft.delete(input.value);
        var label = input.closest('.lp-item');
        if (label) label.classList.toggle('is-selected', input.checked);
        statusEl.textContent = '';
        statusEl.classList.remove('is-error');
        paintControls();
      });

      search.addEventListener('input', function () {
        var q = search.value.trim().toLowerCase();
        var shown = 0;
        grid.querySelectorAll('.lp-item').forEach(function (el) {
          var match = !q || (el.getAttribute('data-hay') || '').indexOf(q) !== -1;
          el.hidden = !match;
          if (match) shown++;
        });
        emptySearch.hidden = shown !== 0;
      });

      cancelBtn.addEventListener('click', function () {
        draft = new Set(saved);
        syncChecks();
        statusEl.textContent = '';
        paintControls();
        setEditing(false);
      });

      saveBtn.addEventListener('click', async function () {
        if (saving || sameSet(saved, draft)) return;
        saving = true;
        statusEl.classList.remove('is-error');
        statusEl.textContent = '';
        paintControls();
        try {
          var fresh = await save(Array.from(draft));
          if (fresh.ready) {
            state = fresh;
            saved = new Set(fresh.selectedIds);   // exactly what the database now holds
          } else {
            saved = new Set(draft);               // saved, but the re-read failed: trust what we sent
            invalidate();
          }
          draft = new Set(saved);
          syncChecks();
          saving = false;
          paintSummary();
          paintControls();
          var n = saved.size;
          toast(n === 0 ? 'Lecturer selection cleared.' : 'Saved. You\'ll now see content from ' + n + ' lecturer' + (n === 1 ? '' : 's') + '.', 'success');
          setEditing(saved.size === 0);
        } catch (err) {
          saving = false;
          statusEl.classList.add('is-error');
          statusEl.textContent = (err && err.message) ? err.message : 'Could not save. Please try again.';
          paintControls();
          toast('Could not save your lecturers. Please try again.', 'error');
        }
      });

      if (toggleBtn) {
        toggleBtn.onclick = function () { setEditing(!editing); };
      }

      paintSummary();
      paintControls();
      paintToggle();
    }

    render();

    if (window.location.hash === '#my-lecturers' && card) {
      setTimeout(function () { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 300);
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    var body = document.getElementById('lecturerPickerBody');
    if (body) mountPicker(body);
  });

  window.PrepTrackLecturers = {
    load: load,
    loadBase: loadBase,
    save: save,
    invalidate: invalidate,
    mountPicker: mountPicker
  };
})();
