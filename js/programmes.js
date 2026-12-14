// ============================================
// PrepTrack - Programme list (shared helper)
// Admins create the programmes (Manage Students > Programmes). Everyone else
// picks from that list. Names are compared ignoring capitals and extra spaces,
// so "BSc Computer Eng" and "bsc  computer eng " are ONE programme.
// ============================================

(() => {
  const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ');
  const key = value => clean(value).toLowerCase();

  // One entry per programme. The first spelling seen wins, so pass the admin's list first.
  const unique = (...lists) => {
    const seen = new Map();
    lists.flat().forEach(v => {
      const name = clean(v);
      if (name && !seen.has(key(name))) seen.set(key(name), name);
    });
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  };

  // Programmes created by admins. `available` is false until programmes_migration.sql has run.
  const load = async () => {
    if (!window.supaDB?.getProgrammes) return { rows: [], names: [], available: false };
    const { data, error } = await window.supaDB.getProgrammes();
    const rows = data || [];
    return { rows, names: unique(rows.map(r => r.name)), available: !error };
  };

  // Fills a <select> (replacing its options, so it can never fill up with repeats).
  // A value saved before the list existed stays selectable until it is changed.
  const fill = (select, names, { value = '', placeholder = 'Select programme' } = {}) => {
    if (!select) return;
    const wanted = clean(value);
    const options = unique(names);
    const canonical = options.find(n => key(n) === key(wanted));
    select.innerHTML = '';
    select.add(new Option(placeholder, ''));
    options.forEach(n => select.add(new Option(n, n)));
    if (wanted && !canonical) select.add(new Option(`${wanted} (not in list)`, wanted));
    select.value = wanted ? (canonical || wanted) : '';
  };

  window.PrepTrackProgrammes = { clean, key, unique, load, fill };
})();
