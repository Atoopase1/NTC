// ============================================
// PrepTrack - Shows the "TA Panel" link to teaching assistants
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  const client = window.getSupabaseClient?.();
  if (!client) return;
  const { data, error } = await client.rpc('ta_my_courses');
  if (error || !data?.length) return;

  const menu = document.querySelector('.sidebar-nav .sidebar-section');
  if (menu) menu.insertAdjacentHTML('beforeend', '<a href="ta.html" class="sidebar-link"><span class="sidebar-icon">TA</span> TA Panel</a>');
  const cta = document.querySelector('.dash-cta');
  if (cta) cta.insertAdjacentHTML('afterend', '<a href="ta.html" class="btn btn-outline">Open TA Panel</a>');
});
