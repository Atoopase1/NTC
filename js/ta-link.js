// ============================================
// PrepTrack - Shows the "TA Portal" link to teaching assistants
// Note: js/app.js handles primary TA sidebar, dropdown, and Student View banner;
// this script remains safe & idempotent on pages that include it directly.
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  if (document.getElementById('ptTaSidebarSection') || document.getElementById('ptTaDashBtn')) return;
  const client = window.getSupabaseClient?.();
  if (!client) return;
  const { data, error } = await client.rpc('ta_my_courses');
  if (error || !data?.length) return;

  try {
    localStorage.setItem('preptrack_is_ta', 'true');
    localStorage.setItem('ntc_is_ta', 'true');
  } catch { /* ignore */ }

  if (!document.getElementById('ptTaSidebarSection')) {
    const menu = document.querySelector('.sidebar-nav .sidebar-section');
    if (menu) menu.insertAdjacentHTML('beforeend', '<a href="ta.html" class="sidebar-link"><span class="sidebar-icon">TA</span> TA Portal</a>');
  }
  if (!document.getElementById('ptTaDashBtn')) {
    const cta = document.querySelector('.dash-cta');
    if (cta) cta.insertAdjacentHTML('afterend', '<a href="ta.html" id="ptTaDashBtn" class="btn btn-outline">Open TA Portal</a>');
  }
});
