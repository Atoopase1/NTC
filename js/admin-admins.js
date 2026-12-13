<<<<<<< HEAD
/**
 * Admin Admins Script - Manage PrepTrack Admins
 * Only accessible by atoopase@gmail.com (Super Admin)
 */

document.addEventListener('DOMContentLoaded', async () => {
  const SUPER_ADMIN_EMAIL = 'atoopase@gmail.com';

  // Fast client-side check
  const localEmail = localStorage.getItem('preptrack_admin_email') || localStorage.getItem('ntc_admin_email');
  const localIsAdmin = localStorage.getItem('preptrack_is_admin') || localStorage.getItem('ntc_is_admin');
  if (localIsAdmin !== 'true' || localEmail !== SUPER_ADMIN_EMAIL) {
    window.location.href = 'dashboard.html';
    return;
  }

  // Server-side identity & authorization verification
  (async () => {
    try {
      const client = window.getSupabaseClient ? window.getSupabaseClient() : null;
      if (!client) return;
      const { data: { user }, error: userErr } = await client.auth.getUser();
      if (userErr || !user || user.email !== SUPER_ADMIN_EMAIL) {
        localStorage.removeItem('preptrack_is_admin');
        localStorage.removeItem('ntc_is_admin'); localStorage.removeItem('preptrack_is_admin');
        window.location.href = 'dashboard.html';
      }
    } catch (e) {
      console.warn('Super admin server verification check:', e);
    }
  })();

  // UI Elements
  const tbody = document.getElementById('adminsTableBody');
  const tableEmpty = document.getElementById('tableEmpty');
  const tableLoading = document.getElementById('tableLoading');
  const statTotalAdmins = document.getElementById('statTotalAdmins');
  const searchInput = document.getElementById('adminSearch');

  // Promote Elements
  const promoteSearchInput = document.getElementById('promoteSearchInput');
  const promoteSearchBtn = document.getElementById('promoteSearchBtn');
  const foundUserBox = document.getElementById('foundUserBox');
  const foundUserName = document.getElementById('foundUserName');
  const foundUserEmail = document.getElementById('foundUserEmail');
  const foundUserRoleBadge = document.getElementById('foundUserRoleBadge');
  const foundUserAvatar = document.getElementById('foundUserAvatar');
  const promoteCancelBtn = document.getElementById('promoteCancelBtn');
  const promoteSubmitBtn = document.getElementById('promoteSubmitBtn');

  // Modals
  const permissionsModal = document.getElementById('permissionsModal');
  const closePermissionsModal = document.getElementById('closePermissionsModal');
  const cancelPermissionsModalBtn = document.getElementById('cancelPermissionsModalBtn');
  const savePermissionsBtn = document.getElementById('savePermissionsBtn');
  const revokeAdminBtn = document.getElementById('revokeAdminBtn');
  const blockAdminBtn = document.getElementById('blockAdminBtn');
  const unblockAdminBtn = document.getElementById('unblockAdminBtn');

  let allAdmins = [];
  let currentTargetId = null;
  let searchedUser = null;

  let allLecturers = [];
  let allSubjects = [];
  let linkedCandidateUser = null;

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Tabs
  document.querySelectorAll('.super-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.super-tab-btn').forEach(b => {
        b.className = b === btn ? 'btn btn-primary super-tab-btn' : 'btn btn-outline super-tab-btn';
      });
      const pLec = document.getElementById('tabPanelLecturers');
      const pAdm = document.getElementById('tabPanelAdmins');
      const pRep = document.getElementById('tabPanelReports');
      if (pLec) pLec.style.display = tab === 'lecturers' ? 'block' : 'none';
      if (pAdm) pAdm.style.display = tab === 'admins' ? 'block' : 'none';
      if (pRep) pRep.style.display = tab === 'reports' ? 'block' : 'none';
      if (tab === 'reports') loadReportsAndLogs();
    });
  });

  // Wait for Supabase to be ready
  const checkInterval = setInterval(() => {
    if (window.supaDB && window.getSupabaseClient && window.getSupabaseClient()) {
      clearInterval(checkInterval);
      loadAdmins();
      loadLecturersAndCourses();
    }
  }, 100);

  // ─── Fetch Admins ─────────────────────────────────────────────────────────────
  async function loadAdmins() {
    if (tbody) tbody.style.display = 'none';
    if (tableLoading) tableLoading.style.display = 'block';
    if (tableEmpty) tableEmpty.style.display = 'none';

    try {
      const client = window.getSupabaseClient();
      const { data, error } = await client
        .from('profiles')
        .select('*')
        .eq('role', 'admin')
        .order('full_name');

      if (error) throw error;
      allAdmins = data || [];
      if (statTotalAdmins) statTotalAdmins.textContent = allAdmins.length;
      renderTable(allAdmins);
    } catch (error) {
      console.error('Error loading admins:', error);
      if (window.showToast) window.showToast('Failed to load admins', 'error');
    } finally {
      if (tableLoading) tableLoading.style.display = 'none';
    }
  }

  // ─── Render Table ─────────────────────────────────────────────────────────────
  function renderTable(adminsList) {
    if (!tbody) return;

    if (!adminsList || adminsList.length === 0) {
      tbody.style.display = 'none';
      if (tableEmpty) tableEmpty.style.display = 'flex';
      return;
    }

    tbody.style.display = '';
    if (tableEmpty) tableEmpty.style.display = 'none';

    const html = adminsList.map(admin => {
      const isSuperAdmin = admin.email === SUPER_ADMIN_EMAIL;
      const isBlocked = admin.blocked_until && new Date(admin.blocked_until) > new Date();
      const perms = admin.admin_permissions || [];
      
      let permsText = 'None (No Access)';
      if (isSuperAdmin) {
        permsText = 'Super Admin (Unrestricted)';
      } else if (perms.length > 0) {
        permsText = perms.map(p => p.replace(/^manage_/, '')).join(', ');
      }

      let statusHtml = `<span class="status-badge status-active" style="background:rgba(0, 189, 253,0.15);color:#00BDFD;padding:4px 8px;border-radius:99px;font-size:12px;font-weight:600;">Active</span>`;
      if (isBlocked) {
        statusHtml = `<span class="status-badge" style="background:rgba(239,68,68,0.15);color:#ef4444;padding:4px 8px;border-radius:99px;font-size:12px;font-weight:600;">Blocked</span>`;
      } else if (isSuperAdmin) {
        statusHtml = `<span class="status-badge" style="background:var(--primary-ghost);color:var(--primary);padding:4px 8px;border-radius:99px;font-size:12px;font-weight:700;">Super Admin</span>`;
      }

      const avatarInitial = admin.full_name ? admin.full_name.charAt(0).toUpperCase() : '?';
      const avatarHtml = admin.avatar_url
        ? `<img src="${admin.avatar_url}" alt="Avatar" style="width:36px;height:36px;border-radius:50%;object-fit:cover;display:block;">`
        : `<div class="user-avatar" style="width:36px;height:36px;border-radius:50%;background:var(--primary-ghost);color:var(--primary);display:flex;align-items:center;justify-content:center;font-weight:700;">${avatarInitial}</div>`;

      return `
        <tr data-name="${(admin.full_name || '').toLowerCase()}" data-email="${(admin.email || '').toLowerCase()}">
          <td>
            <div style="display:flex;align-items:center;gap:12px;">
              ${avatarHtml}
              <div>
                <div style="font-weight:600;color:var(--text);">${admin.full_name || 'No Name'}</div>
                ${admin.index_number ? `<div style="font-size:11px;color:var(--text-light);">${admin.index_number}</div>` : ''}
              </div>
            </div>
          </td>
          <td>${admin.email || '-'}</td>
          <td style="max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${permsText}">${permsText}</td>
          <td>${statusHtml}</td>
          <td>
            ${isSuperAdmin ? `<span style="font-size:12px;color:var(--text-light);font-style:italic;">Protected</span>` : `
              <button class="btn btn-outline" style="padding:4px 10px; font-size:12px;" onclick="window.openPermissionsModal('${admin.id}')">Manage Access</button>
            `}
          </td>
        </tr>
      `;
    }).join('');

    tbody.innerHTML = html;
  }

  // ─── Filter Admins ────────────────────────────────────────────────────────────
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase().trim();
      document.querySelectorAll('#adminsTableBody tr').forEach(row => {
        const name = row.getAttribute('data-name') || '';
        const email = row.getAttribute('data-email') || '';
        row.style.display = (!q || name.includes(q) || email.includes(q)) ? '' : 'none';
      });
    });
  }

  // ─── Search User to Promote ──────────────────────────────────────────────────
  if (promoteSearchBtn && promoteSearchInput) {
    const handleSearch = async () => {
      const q = promoteSearchInput.value.trim();
      if (!q) {
        if (window.showToast) window.showToast('Please enter an email, name, or index number.', 'error');
        return;
      }

      promoteSearchBtn.disabled = true;
      promoteSearchBtn.textContent = 'Searching...';

      try {
        const client = window.getSupabaseClient();
        const { data, error } = await client
          .from('profiles')
          .select('*')
          .or(`email.ilike.%${q}%,full_name.ilike.%${q}%,index_number.ilike.%${q}%`)
          .limit(1);

        if (error) throw error;

        if (!data || data.length === 0) {
          if (window.showToast) window.showToast('No user found matching "' + q + '".', 'error');
          if (foundUserBox) foundUserBox.style.display = 'none';
          searchedUser = null;
          return;
        }

        searchedUser = data[0];
        if (foundUserBox) {
          foundUserBox.style.display = 'block';
          if (foundUserName) foundUserName.textContent = searchedUser.full_name || 'No Name';
          if (foundUserEmail) foundUserEmail.textContent = searchedUser.email || '';
          if (foundUserAvatar) {
            if (searchedUser.avatar_url) {
              foundUserAvatar.innerHTML = `<img src="${searchedUser.avatar_url}" alt="Avatar" style="width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;">`;
              foundUserAvatar.style.background = 'transparent';
              foundUserAvatar.style.padding = '0';
              foundUserAvatar.style.overflow = 'hidden';
            } else {
              foundUserAvatar.textContent = (searchedUser.full_name || '?').charAt(0).toUpperCase();
            }
          }
          if (foundUserRoleBadge) {
            foundUserRoleBadge.textContent = 'Role: ' + (searchedUser.role || 'student');
            foundUserRoleBadge.style.background = searchedUser.role === 'admin' ? 'var(--primary-ghost)' : 'var(--surface-hover)';
            foundUserRoleBadge.style.color = searchedUser.role === 'admin' ? 'var(--primary)' : 'var(--text)';
          }
        }
      } catch (err) {
        console.error('Search error:', err);
        if (window.showToast) window.showToast('Error searching: ' + err.message, 'error');
      } finally {
        promoteSearchBtn.disabled = false;
        promoteSearchBtn.textContent = 'Search User';
      }
    };

    promoteSearchBtn.addEventListener('click', handleSearch);
    promoteSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleSearch();
    });
  }

  if (promoteCancelBtn) {
    promoteCancelBtn.addEventListener('click', () => {
      if (foundUserBox) foundUserBox.style.display = 'none';
      if (promoteSearchInput) promoteSearchInput.value = '';
      searchedUser = null;
    });
  }

  // ─── Submit Promotion ────────────────────────────────────────────────────────
  if (promoteSubmitBtn) {
    promoteSubmitBtn.addEventListener('click', async () => {
      if (!searchedUser) return;
      if (searchedUser.email === SUPER_ADMIN_EMAIL) {
        if (window.showToast) window.showToast('This account is already the Super Admin.', 'error');
        return;
      }

      const perms = [];
      if (document.getElementById('promotePermStudents')?.checked) perms.push('manage_students');
      if (document.getElementById('promotePermCourses')?.checked) perms.push('manage_courses');
      if (document.getElementById('promotePermMaterials')?.checked) perms.push('manage_lessons');
      if (document.getElementById('promotePermExams')?.checked) perms.push('manage_exams');
      if (document.getElementById('promotePermAttendance')?.checked) perms.push('manage_attendance');
      if (document.getElementById('promotePermResults')?.checked) perms.push('view_results');
      if (document.getElementById('promotePermAdmins')?.checked) perms.push('manage_admins');

      promoteSubmitBtn.disabled = true;
      promoteSubmitBtn.textContent = 'Promoting...';

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({
            role: 'admin',
            admin_permissions: perms,
            updated_at: new Date().toISOString()
          })
          .eq('id', searchedUser.id);

        if (error) throw error;

        if (window.showToast) window.showToast(`User ${searchedUser.full_name || searchedUser.email} promoted to Admin!`, 'success');
        if (foundUserBox) foundUserBox.style.display = 'none';
        if (promoteSearchInput) promoteSearchInput.value = '';
        searchedUser = null;
        await loadAdmins();
      } catch (err) {
        console.error('Promotion error:', err);
        if (window.showToast) window.showToast('Failed to promote user: ' + err.message, 'error');
      } finally {
        promoteSubmitBtn.disabled = false;
        promoteSubmitBtn.textContent = 'Promote to Admin';
      }
    });
  }

  // ─── Manage Permissions Modal ──────────────────────────────────────────────────
  window.openPermissionsModal = (adminId) => {
    const admin = allAdmins.find(a => a.id === adminId);
    if (!admin) return;

    if (admin.email === SUPER_ADMIN_EMAIL) {
      if (window.showToast) window.showToast('Super Admin access cannot be modified or revoked.', 'error');
      return;
    }

    currentTargetId = adminId;
    const nameEl = document.getElementById('modalAdminName');
    const emailEl = document.getElementById('modalAdminEmail');
    if (nameEl) nameEl.textContent = admin.full_name || 'No Name';
    if (emailEl) emailEl.textContent = admin.email || '';

    // Checkboxes
    const perms = admin.admin_permissions || [];
    const setCheck = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.checked = perms.includes(val);
    };
    setCheck('permManageUsers', 'manage_students');
    setCheck('permManageCourses', 'manage_courses');
    setCheck('permManageLessons', 'manage_lessons');
    setCheck('permManageExams', 'manage_exams');
    setCheck('permManageAttendance', 'manage_attendance');
    setCheck('permViewResults', 'view_results');
    setCheck('permManageAdmins', 'manage_admins');

    // Block status
    const isBlocked = admin.blocked_until && new Date(admin.blocked_until) > new Date();
    if (blockAdminBtn && unblockAdminBtn) {
      if (isBlocked) {
        blockAdminBtn.style.display = 'none';
        unblockAdminBtn.style.display = 'block';
      } else {
        blockAdminBtn.style.display = 'block';
        unblockAdminBtn.style.display = 'none';
      }
    }

    if (permissionsModal) permissionsModal.classList.add('active');
  };

  const closeModal = () => {
    if (permissionsModal) permissionsModal.classList.remove('active');
    currentTargetId = null;
  };

  if (closePermissionsModal) closePermissionsModal.addEventListener('click', closeModal);
  if (cancelPermissionsModalBtn) cancelPermissionsModalBtn.addEventListener('click', closeModal);

  // Save Permissions
  if (savePermissionsBtn) {
    savePermissionsBtn.addEventListener('click', async () => {
      if (!currentTargetId) return;

      const newPerms = [];
      if (document.getElementById('permManageUsers')?.checked) newPerms.push('manage_students');
      if (document.getElementById('permManageCourses')?.checked) newPerms.push('manage_courses');
      if (document.getElementById('permManageLessons')?.checked) newPerms.push('manage_lessons');
      if (document.getElementById('permManageExams')?.checked) newPerms.push('manage_exams');
      if (document.getElementById('permManageAttendance')?.checked) newPerms.push('manage_attendance');
      if (document.getElementById('permViewResults')?.checked) newPerms.push('view_results');
      if (document.getElementById('permManageAdmins')?.checked) newPerms.push('manage_admins');

      savePermissionsBtn.disabled = true;
      savePermissionsBtn.textContent = 'Saving...';

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({ admin_permissions: newPerms, updated_at: new Date().toISOString() })
          .eq('id', currentTargetId);

        if (error) throw error;

        if (window.showToast) window.showToast('Permissions saved successfully.', 'success');
        closeModal();
        loadAdmins();
      } catch (err) {
        console.error('Save permissions error:', err);
        if (window.showToast) window.showToast('Failed to save permissions: ' + err.message, 'error');
      } finally {
        savePermissionsBtn.disabled = false;
        savePermissionsBtn.textContent = 'Save Permissions';
      }
    });
  }

  // Revoke Admin Rights
  if (revokeAdminBtn) {
    revokeAdminBtn.addEventListener('click', async () => {
      if (!currentTargetId) return;
      const targetAdmin = allAdmins.find(a => a.id === currentTargetId);
      if (targetAdmin && targetAdmin.email === SUPER_ADMIN_EMAIL) {
        if (window.showToast) window.showToast('The Super Admin cannot be demoted.', 'error');
        return;
      }

      if (!confirm('Are you sure you want to demote this user to a student? They will lose all admin access.')) return;

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({ role: 'student', admin_permissions: [], updated_at: new Date().toISOString() })
          .eq('id', currentTargetId);

        if (error) throw error;

        if (window.showToast) window.showToast('Admin rights revoked.', 'success');
        closeModal();
        loadAdmins();
      } catch (err) {
        console.error('Revoke admin error:', err);
        if (window.showToast) window.showToast('Failed to revoke admin: ' + err.message, 'error');
      }
    });
  }

  // Block Admin
  if (blockAdminBtn) {
    blockAdminBtn.addEventListener('click', async () => {
      if (!currentTargetId) return;
      const targetAdmin = allAdmins.find(a => a.id === currentTargetId);
      if (targetAdmin && targetAdmin.email === SUPER_ADMIN_EMAIL) {
        if (window.showToast) window.showToast('The Super Admin cannot be blocked.', 'error');
        return;
      }

      if (!confirm('Are you sure you want to block this admin? They will be locked out of the platform.')) return;

      const blockedUntil = new Date();
      blockedUntil.setFullYear(blockedUntil.getFullYear() + 100);

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({ blocked_until: blockedUntil.toISOString(), updated_at: new Date().toISOString() })
          .eq('id', currentTargetId);

        if (error) throw error;

        if (window.showToast) window.showToast('Admin account blocked.', 'success');
        closeModal();
        loadAdmins();
      } catch (err) {
        console.error('Block admin error:', err);
        if (window.showToast) window.showToast('Failed to block admin: ' + err.message, 'error');
      }
    });
  }

  // Unblock Admin
  if (unblockAdminBtn) {
    unblockAdminBtn.addEventListener('click', async () => {
      if (!currentTargetId) return;

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({ blocked_until: null, updated_at: new Date().toISOString() })
          .eq('id', currentTargetId);

        if (error) throw error;

        if (window.showToast) window.showToast('Admin account unblocked.', 'success');
        closeModal();
        loadAdmins();
      } catch (err) {
        console.error('Unblock admin error:', err);
        if (window.showToast) window.showToast('Failed to unblock admin: ' + err.message, 'error');
      }
    });
  }

  // ─── Multi-Lecturer Management & Course Assignments ───────────────────────
  async function loadLecturersAndCourses() {
    const loading = document.getElementById('lecturersLoading');
    const empty = document.getElementById('lecturersEmpty');
    const tbodyLec = document.getElementById('lecturersTableBody');
    if (loading) loading.style.display = 'block';
    if (empty) empty.style.display = 'none';

    try {
      const [lecRes, subjRes] = await Promise.all([
        window.supaDB.getLecturersWithAssignments(),
        window.supaDB.getSubjects()
      ]);
      allLecturers = lecRes.data || [];
      allSubjects = Array.isArray(subjRes) ? subjRes : (subjRes?.data || []);

      const statEl = document.getElementById('statTotalLecturers');
      if (statEl) statEl.textContent = allLecturers.length;

      populateModalSelects();
      renderLecturersTable(allLecturers);
    } catch (err) {
      console.error('Failed loading lecturers:', err);
      if (window.showToast) window.showToast('Failed to load lecturers: ' + (err.message || err), 'error');
    } finally {
      if (loading) loading.style.display = 'none';
    }
  }

  function populateModalSelects() {
    const lecSelect = document.getElementById('assignLecturerSelect');
    const courseSelect = document.getElementById('assignCourseSelect');
    const auditCourseFilter = document.getElementById('auditCourseFilter');

    if (lecSelect) {
      lecSelect.innerHTML = allLecturers.map(l =>
        `<option value="${escHtml(l.user_id)}">${escHtml(l.full_name)} (${escHtml(l.staff_id)})</option>`
      ).join('');
    }
    if (courseSelect) {
      courseSelect.innerHTML = allSubjects.map(s =>
        `<option value="${escHtml(s.id)}">${escHtml(s.name)}${s.course_code ? ' (' + escHtml(s.course_code) + ')' : ''}</option>`
      ).join('');
    }
    if (auditCourseFilter) {
      const current = auditCourseFilter.value;
      auditCourseFilter.innerHTML = '<option value="">All Courses</option>' +
        allSubjects.map(s => `<option value="${escHtml(s.id)}">${escHtml(s.name)}</option>`).join('');
      if (current) auditCourseFilter.value = current;
    }
  }

  function renderLecturersTable(list) {
    const tbodyLec = document.getElementById('lecturersTableBody');
    const empty = document.getElementById('lecturersEmpty');
    if (!tbodyLec) return;

    if (!list || list.length === 0) {
      tbodyLec.innerHTML = '';
      if (empty) empty.style.display = 'block';
      return;
    }
    if (empty) empty.style.display = 'none';

    tbodyLec.innerHTML = list.map(lec => {
      const assignments = (lec.assignments || []).filter(a => a.is_active !== false);
      const coursesHtml = assignments.length === 0
        ? '<span style="color:var(--text-light);font-size:12px;">No courses assigned yet</span>'
        : assignments.map(a => {
            const cName = a.subjects ? a.subjects.name : 'Course';
            return `
              <div style="display:inline-flex; align-items:center; gap:6px; padding:4px 8px; margin:2px; border-radius:6px; background:var(--primary-ghost, rgba(37,99,235,0.08)); border:1px solid var(--border); font-size:12px;">
                <div>
                  <strong>${escHtml(cName)}</strong>
                  <span style="color:var(--text-light);"> &bull; ${escHtml(a.programme || 'General')} (${escHtml(a.academic_level || 'All Levels')}) &bull; ${escHtml(a.semester)} ${escHtml(a.academic_year)}</span>
                </div>
                <button type="button" class="btn-edit-assign" data-assign-id="${escHtml(a.id)}" data-lecturer-id="${escHtml(lec.user_id)}" title="Edit assignment" style="border:none;background:none;cursor:pointer;color:var(--primary);font-weight:700;">&#9998;</button>
                <button type="button" class="btn-remove-assign" data-assign-id="${escHtml(a.id)}" title="Remove assignment" style="border:none;background:none;cursor:pointer;color:var(--danger);font-weight:700;">&times;</button>
              </div>
            `;
          }).join('');

      const statusBadge = lec.is_active
        ? '<span class="badge badge-success">Active</span>'
        : '<span class="badge badge-danger">Suspended</span>';

      return `
        <tr>
          <td><strong>${escHtml(lec.staff_id)}</strong></td>
          <td>
            <div style="font-weight:700;">${escHtml(lec.title ? lec.title + ' ' : '')}${escHtml(lec.full_name)}</div>
            <div style="font-size:12px; color:var(--text-light);">${escHtml(lec.email)}${lec.phone ? ' &bull; ' + escHtml(lec.phone) : ''}</div>
            ${lec.department ? `<div style="font-size:11px; color:var(--text-light);">${escHtml(lec.department)}</div>` : ''}
          </td>
          <td>${coursesHtml}</td>
          <td>${statusBadge}</td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary btn-assign-for-lec" data-user-id="${escHtml(lec.user_id)}">+ Course</button>
              <button type="button" class="btn btn-sm btn-outline btn-edit-lec" data-user-id="${escHtml(lec.user_id)}">Edit</button>
              <button type="button" class="btn btn-sm btn-outline btn-toggle-lec" data-user-id="${escHtml(lec.user_id)}" data-active="${lec.is_active ? '1' : '0'}" style="border-color:${lec.is_active ? 'var(--danger)' : 'var(--success)'}; color:${lec.is_active ? 'var(--danger)' : 'var(--success)'};">
                ${lec.is_active ? 'Suspend' : 'Reactivate'}
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbodyLec.querySelectorAll('.btn-assign-for-lec').forEach(b => {
      b.onclick = () => openAssignModal(b.dataset.userId, null);
    });
    tbodyLec.querySelectorAll('.btn-edit-assign').forEach(b => {
      b.onclick = () => openAssignModal(b.dataset.lecturerId, b.dataset.assignId);
    });
    tbodyLec.querySelectorAll('.btn-remove-assign').forEach(b => {
      b.onclick = async () => {
        if (!confirm('Remove this course assignment from the lecturer?')) return;
        const { error } = await window.supaDB.removeLecturerAssignment(b.dataset.assignId);
        if (error) return window.showToast && window.showToast('Failed to remove assignment: ' + error.message, 'error');
        if (window.showToast) window.showToast('Course assignment removed.', 'success');
        loadLecturersAndCourses();
      };
    });
    tbodyLec.querySelectorAll('.btn-edit-lec').forEach(b => {
      b.onclick = () => openEditLecturerModal(b.dataset.userId);
    });
    tbodyLec.querySelectorAll('.btn-toggle-lec').forEach(b => {
      b.onclick = async () => {
        const nextActive = b.dataset.active !== '1';
        if (!nextActive && !confirm('Suspend this lecturer? They will lose portal access until reactivated.')) return;
        const { error } = await window.supaDB.toggleLecturerActive(b.dataset.userId, nextActive);
        if (error) return window.showToast && window.showToast('Action failed: ' + error.message, 'error');
        if (window.showToast) window.showToast(nextActive ? 'Lecturer reactivated.' : 'Lecturer suspended.', 'success');
        loadLecturersAndCourses();
      };
    });
  }

  // Search lecturers
  const lecturerSearchInput = document.getElementById('lecturerSearchInput');
  if (lecturerSearchInput) {
    lecturerSearchInput.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      if (!q) return renderLecturersTable(allLecturers);
      const filtered = allLecturers.filter(l =>
        (l.full_name || '').toLowerCase().includes(q) ||
        (l.staff_id || '').toLowerCase().includes(q) ||
        (l.email || '').toLowerCase().includes(q) ||
        (l.department || '').toLowerCase().includes(q) ||
        (l.assignments || []).some(a => (a.subjects && a.subjects.name || '').toLowerCase().includes(q))
      );
      renderLecturersTable(filtered);
    });
  }

  // Mode toggle: New Lecturer vs Link Existing Profile
  const modeCreateBtn = document.getElementById('modeCreateLecturerBtn');
  const modeLinkBtn = document.getElementById('modeLinkLecturerBtn');
  const createLecForm = document.getElementById('createLecturerForm');
  const linkLecPanel = document.getElementById('linkLecturerPanel');
  if (modeCreateBtn && modeLinkBtn) {
    modeCreateBtn.onclick = () => {
      modeCreateBtn.className = 'btn btn-sm btn-primary';
      modeLinkBtn.className = 'btn btn-sm btn-outline';
      if (createLecForm) createLecForm.style.display = 'grid';
      if (linkLecPanel) linkLecPanel.style.display = 'none';
    };
    modeLinkBtn.onclick = () => {
      modeLinkBtn.className = 'btn btn-sm btn-primary';
      modeCreateBtn.className = 'btn btn-sm btn-outline';
      if (createLecForm) createLecForm.style.display = 'none';
      if (linkLecPanel) linkLecPanel.style.display = 'block';
    };
  }

  if (createLecForm) {
    createLecForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('createLecturerSubmitBtn');
      const payload = {
        staffId: document.getElementById('lecStaffId').value.trim(),
        fullName: document.getElementById('lecFullName').value.trim(),
        email: document.getElementById('lecEmail').value.trim(),
        password: document.getElementById('lecPassword').value,
        phone: document.getElementById('lecPhone').value.trim(),
        department: document.getElementById('lecDepartment').value.trim(),
        title: document.getElementById('lecTitle').value.trim() || 'Lecturer'
      };
      if (btn) { btn.disabled = true; btn.textContent = 'Creating...'; }
      try {
        const { error } = await window.supaDB.createLecturerAccount(payload);
        if (error) throw error;
        if (window.showToast) window.showToast(`Lecturer ${payload.fullName} created!`, 'success');
        createLecForm.reset();
        document.getElementById('lecTitle').value = 'Lecturer';
        loadLecturersAndCourses();
      } catch (err) {
        console.error('Create lecturer failed:', err);
        if (window.showToast) window.showToast('Failed to create lecturer: ' + (err.message || err), 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Create Lecturer Account'; }
      }
    });
  }

  // Link Existing Profile workflow
  const linkSearchBtn = document.getElementById('linkProfileSearchBtn');
  if (linkSearchBtn) {
    linkSearchBtn.onclick = async () => {
      const q = document.getElementById('linkProfileSearchInput').value.trim();
      if (!q) return;
      const client = window.getSupabaseClient();
      const { data, error } = await client
        .from('profiles')
        .select('*')
        .or(`email.ilike.%${q}%,full_name.ilike.%${q}%`)
        .limit(5);
      if (error || !data || !data.length) {
        if (window.showToast) window.showToast('No matching user profile found.', 'warning');
        return;
      }
      const found = data[0];
      if (found.email === SUPER_ADMIN_EMAIL) {
        if (window.showToast) window.showToast('Cannot reassign Super Admin account.', 'error');
        return;
      }
      linkedCandidateUser = found;
      document.getElementById('linkFoundName').textContent = found.full_name || 'User';
      document.getElementById('linkFoundEmail').textContent = `${found.email} (current role: ${found.role || 'student'})`;
      document.getElementById('linkProfileFoundBox').style.display = 'block';
    };
  }

  const confirmLinkBtn = document.getElementById('confirmLinkLecturerBtn');
  if (confirmLinkBtn) {
    confirmLinkBtn.onclick = async () => {
      if (!linkedCandidateUser) return;
      const staffId = document.getElementById('linkStaffId').value.trim();
      if (!staffId) return window.showToast && window.showToast('Staff ID is required.', 'warning');
      const { error } = await window.supaDB.associateLecturerProfile({
        userId: linkedCandidateUser.id,
        staffId,
        fullName: linkedCandidateUser.full_name || linkedCandidateUser.email,
        email: linkedCandidateUser.email,
        phone: document.getElementById('linkPhone').value.trim(),
        department: document.getElementById('linkDept').value.trim(),
        title: document.getElementById('linkTitle').value.trim() || 'Lecturer'
      });
      if (error) return window.showToast && window.showToast('Link failed: ' + error.message, 'error');
      if (window.showToast) window.showToast('User associated as Lecturer.', 'success');
      document.getElementById('linkProfileFoundBox').style.display = 'none';
      linkedCandidateUser = null;
      loadLecturersAndCourses();
    };
  }

  // Course Assignment Modal handlers
  const assignCourseModal = document.getElementById('assignCourseModal');
  function openAssignModal(lecturerUserId, assignmentId) {
    if (!assignCourseModal) return;
    populateModalSelects();
    document.getElementById('assignEditId').value = assignmentId || '';
    document.getElementById('assignCourseModalTitle').textContent = assignmentId ? 'Edit Course Assignment' : 'Assign Course to Lecturer';
    if (lecturerUserId) document.getElementById('assignLecturerSelect').value = lecturerUserId;
    if (assignmentId) {
      const lec = allLecturers.find(l => l.user_id === lecturerUserId);
      const a = lec && (lec.assignments || []).find(item => item.id === assignmentId);
      if (a) {
        document.getElementById('assignCourseSelect').value = a.subject_id;
        document.getElementById('assignProgramme').value = a.programme || 'General';
        document.getElementById('assignAcademicLevel').value = a.academic_level || 'All Levels';
        document.getElementById('assignSemester').value = a.semester || 'Semester 1';
        document.getElementById('assignAcademicYear').value = a.academic_year || '2025/2026';
      }
    }
    assignCourseModal.classList.add('active');
  }
  const openGlobalAssignBtn = document.getElementById('openAssignCourseGlobalBtn');
  if (openGlobalAssignBtn) openGlobalAssignBtn.onclick = () => openAssignModal(null, null);
  const closeAssignBtn = document.getElementById('closeAssignCourseModal');
  const cancelAssignBtn = document.getElementById('cancelAssignCourseBtn');
  if (closeAssignBtn) closeAssignBtn.onclick = () => assignCourseModal.classList.remove('active');
  if (cancelAssignBtn) cancelAssignBtn.onclick = () => assignCourseModal.classList.remove('active');

  const assignCourseForm = document.getElementById('assignCourseForm');
  if (assignCourseForm) {
    assignCourseForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('assignEditId').value;
      const fields = {
        lecturerUserId: document.getElementById('assignLecturerSelect').value,
        subjectId: document.getElementById('assignCourseSelect').value,
        programme: document.getElementById('assignProgramme').value.trim() || 'General',
        academicLevel: document.getElementById('assignAcademicLevel').value,
        semester: document.getElementById('assignSemester').value,
        academicYear: document.getElementById('assignAcademicYear').value.trim() || '2025/2026'
      };
      let res;
      if (editId) {
        res = await window.supaDB.updateLecturerAssignment(editId, {
          subject_id: fields.subjectId,
          programme: fields.programme,
          academic_level: fields.academicLevel,
          semester: fields.semester,
          academic_year: fields.academicYear
        });
      } else {
        res = await window.supaDB.assignLecturerCourse(fields);
      }
      if (res.error) return window.showToast && window.showToast('Assignment error: ' + res.error.message, 'error');
      if (window.showToast) window.showToast('Course assignment saved.', 'success');
      assignCourseModal.classList.remove('active');
      loadLecturersAndCourses();
    });
  }

  // Edit Lecturer Profile Modal
  const editLecModal = document.getElementById('editLecturerModal');
  function openEditLecturerModal(userId) {
    const lec = allLecturers.find(l => l.user_id === userId);
    if (!lec || !editLecModal) return;
    document.getElementById('editLecUserId').value = lec.user_id;
    document.getElementById('editLecStaffId').value = lec.staff_id || '';
    document.getElementById('editLecFullName').value = lec.full_name || '';
    document.getElementById('editLecPhone').value = lec.phone || '';
    document.getElementById('editLecDept').value = lec.department || '';
    document.getElementById('editLecTitle').value = lec.title || 'Lecturer';
    editLecModal.classList.add('active');
  }
  const closeEditLecBtn = document.getElementById('closeEditLecturerModal');
  const cancelEditLecBtn = document.getElementById('cancelEditLecturerBtn');
  if (closeEditLecBtn) closeEditLecBtn.onclick = () => editLecModal.classList.remove('active');
  if (cancelEditLecBtn) cancelEditLecBtn.onclick = () => editLecModal.classList.remove('active');

  const editLecForm = document.getElementById('editLecturerForm');
  if (editLecForm) {
    editLecForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const userId = document.getElementById('editLecUserId').value;
      const { error } = await window.supaDB.updateLecturerProfile(userId, {
        staff_id: document.getElementById('editLecStaffId').value.trim(),
        full_name: document.getElementById('editLecFullName').value.trim(),
        phone: document.getElementById('editLecPhone').value.trim(),
        department: document.getElementById('editLecDept').value.trim(),
        title: document.getElementById('editLecTitle').value.trim()
      });
      if (error) return window.showToast && window.showToast('Update failed: ' + error.message, 'error');
      if (window.showToast) window.showToast('Lecturer details updated.', 'success');
      editLecModal.classList.remove('active');
      loadLecturersAndCourses();
    });
  }

  // ─── Institution Reports & Audit Logs ─────────────────────────────────────
  async function loadReportsAndLogs() {
    const courseId = document.getElementById('auditCourseFilter') ? document.getElementById('auditCourseFilter').value : '';
    try {
      const [studentsRes, assessmentsRes, sessionsRes, logsRes] = await Promise.all([
        window.supaDB.getAllStudents(),
        window.supaDB.getCourseAssessments(),
        window.supaAttendance ? window.supaAttendance.getAttendanceSessions() : Promise.resolve({ data: [] }),
        window.supaDB.getAcademicAuditLogs({ limit: 100, courseId: courseId || undefined })
      ]);

      const activeLecs = allLecturers.filter(l => l.is_active).length;
      const activeAssigns = allLecturers.reduce((acc, l) => acc + (l.assignments || []).filter(a => a.is_active !== false).length, 0);
      document.getElementById('repLecturersCount').textContent = activeLecs;
      document.getElementById('repAssignmentsCount').textContent = activeAssigns;
      document.getElementById('repStudentsCount').textContent = (studentsRes.data || []).length;
      document.getElementById('repAssessmentsCount').textContent = (assessmentsRes.data || []).length;
      document.getElementById('repSessionsCount').textContent = (sessionsRes.data || []).length;

      const tbodyLogs = document.getElementById('auditLogsTableBody');
      const logs = logsRes.data || [];
      if (tbodyLogs) {
        if (!logs.length) {
          tbodyLogs.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-light);padding:20px;">No audit logs recorded yet.</td></tr>';
        } else {
          tbodyLogs.innerHTML = logs.map(log => `
            <tr>
              <td style="font-size:12px;">${new Date(log.created_at).toLocaleString()}</td>
              <td><div style="font-weight:600;font-size:12px;">${escHtml(log.actor_email || 'System')}</div><span class="badge badge-secondary" style="font-size:10px;">${escHtml(log.actor_role || '')}</span></td>
              <td><span class="badge badge-primary">${escHtml(log.action)}</span></td>
              <td style="font-size:12px;">${escHtml(log.entity_type)}</td>
              <td style="font-size:12px;">${escHtml(log.summary || '')}</td>
            </tr>
          `).join('');
        }
      }
    } catch (err) {
      console.error('Failed loading reports/audit logs:', err);
    }
  }
  const refreshLogsBtn = document.getElementById('refreshAuditLogsBtn');
  if (refreshLogsBtn) refreshLogsBtn.onclick = loadReportsAndLogs;
  const auditCourseFilter = document.getElementById('auditCourseFilter');
  if (auditCourseFilter) auditCourseFilter.onchange = loadReportsAndLogs;
});
=======
/**
 * Admin Admins Script - Manage PrepTrack Admins
 * Only accessible by atoopase@gmail.com (Super Admin)
 */

document.addEventListener('DOMContentLoaded', async () => {
  const SUPER_ADMIN_EMAIL = 'atoopase@gmail.com';

  // Fast client-side check
  const localEmail = localStorage.getItem('preptrack_admin_email') || localStorage.getItem('ntc_admin_email');
  const localIsAdmin = localStorage.getItem('preptrack_is_admin') || localStorage.getItem('ntc_is_admin');
  if (localIsAdmin !== 'true' || localEmail !== SUPER_ADMIN_EMAIL) {
    window.location.href = 'dashboard.html';
    return;
  }

  // Server-side identity & authorization verification
  (async () => {
    try {
      const client = window.getSupabaseClient ? window.getSupabaseClient() : null;
      if (!client) return;
      const { data: { user }, error: userErr } = await client.auth.getUser();
      if (userErr || !user || user.email !== SUPER_ADMIN_EMAIL) {
        localStorage.removeItem('preptrack_is_admin');
        localStorage.removeItem('ntc_is_admin'); localStorage.removeItem('preptrack_is_admin');
        window.location.href = 'dashboard.html';
      }
    } catch (e) {
      console.warn('Super admin server verification check:', e);
    }
  })();

  // UI Elements
  const tbody = document.getElementById('adminsTableBody');
  const tableEmpty = document.getElementById('tableEmpty');
  const tableLoading = document.getElementById('tableLoading');
  const statTotalAdmins = document.getElementById('statTotalAdmins');
  const searchInput = document.getElementById('adminSearch');

  // Promote Elements
  const promoteSearchInput = document.getElementById('promoteSearchInput');
  const promoteSearchBtn = document.getElementById('promoteSearchBtn');
  const foundUserBox = document.getElementById('foundUserBox');
  const foundUserName = document.getElementById('foundUserName');
  const foundUserEmail = document.getElementById('foundUserEmail');
  const foundUserRoleBadge = document.getElementById('foundUserRoleBadge');
  const foundUserAvatar = document.getElementById('foundUserAvatar');
  const promoteCancelBtn = document.getElementById('promoteCancelBtn');
  const promoteSubmitBtn = document.getElementById('promoteSubmitBtn');

  // Modals
  const permissionsModal = document.getElementById('permissionsModal');
  const closePermissionsModal = document.getElementById('closePermissionsModal');
  const cancelPermissionsModalBtn = document.getElementById('cancelPermissionsModalBtn');
  const savePermissionsBtn = document.getElementById('savePermissionsBtn');
  const revokeAdminBtn = document.getElementById('revokeAdminBtn');
  const blockAdminBtn = document.getElementById('blockAdminBtn');
  const unblockAdminBtn = document.getElementById('unblockAdminBtn');

  let allAdmins = [];
  let currentTargetId = null;
  let searchedUser = null;

  let allLecturers = [];
  let allSubjects = [];

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Tabs
  document.querySelectorAll('.super-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.super-tab-btn').forEach(b => {
        b.className = b === btn ? 'btn btn-primary super-tab-btn' : 'btn btn-outline super-tab-btn';
      });
      const pLec = document.getElementById('tabPanelLecturers');
      const pAdm = document.getElementById('tabPanelAdmins');
      const pRep = document.getElementById('tabPanelReports');
      if (pLec) pLec.style.display = tab === 'lecturers' ? 'block' : 'none';
      if (pAdm) pAdm.style.display = tab === 'admins' ? 'block' : 'none';
      if (pRep) pRep.style.display = tab === 'reports' ? 'block' : 'none';
      if (tab === 'reports') loadReportsAndLogs();
    });
  });

  // Wait for Supabase to be ready
  const checkInterval = setInterval(() => {
    if (window.supaDB && window.getSupabaseClient && window.getSupabaseClient()) {
      clearInterval(checkInterval);
      loadAdmins();
      loadLecturersAndCourses();
      loadTeachingAssistants();
    }
  }, 100);

  // ─── Fetch Admins ─────────────────────────────────────────────────────────────
  async function loadAdmins() {
    if (tbody) tbody.style.display = 'none';
    if (tableLoading) tableLoading.style.display = 'block';
    if (tableEmpty) tableEmpty.style.display = 'none';

    try {
      const client = window.getSupabaseClient();
      const { data, error } = await client
        .from('profiles')
        .select('*')
        .eq('role', 'admin')
        .order('full_name');

      if (error) throw error;
      allAdmins = data || [];
      if (statTotalAdmins) statTotalAdmins.textContent = allAdmins.length;
      renderTable(allAdmins);
    } catch (error) {
      console.error('Error loading admins:', error);
      if (window.showToast) window.showToast('Failed to load admins', 'error');
    } finally {
      if (tableLoading) tableLoading.style.display = 'none';
    }
  }

  // ─── Render Table ─────────────────────────────────────────────────────────────
  function renderTable(adminsList) {
    if (!tbody) return;

    if (!adminsList || adminsList.length === 0) {
      tbody.style.display = 'none';
      if (tableEmpty) tableEmpty.style.display = 'flex';
      return;
    }

    tbody.style.display = '';
    if (tableEmpty) tableEmpty.style.display = 'none';

    const html = adminsList.map(admin => {
      const isSuperAdmin = admin.email === SUPER_ADMIN_EMAIL;
      const isBlocked = admin.blocked_until && new Date(admin.blocked_until) > new Date();
      const perms = admin.admin_permissions || [];
      
      let permsText = 'None (No Access)';
      if (isSuperAdmin) {
        permsText = 'Super Admin (Unrestricted)';
      } else if (perms.length > 0) {
        permsText = perms.map(p => p.replace(/^manage_/, '')).join(', ');
      }

      let statusHtml = `<span class="status-badge status-active" style="background:rgba(0, 189, 253,0.15);color:#00BDFD;padding:4px 8px;border-radius:99px;font-size:12px;font-weight:600;">Active</span>`;
      if (isBlocked) {
        statusHtml = `<span class="status-badge" style="background:rgba(239,68,68,0.15);color:#ef4444;padding:4px 8px;border-radius:99px;font-size:12px;font-weight:600;">Blocked</span>`;
      } else if (isSuperAdmin) {
        statusHtml = `<span class="status-badge" style="background:var(--primary-ghost);color:var(--primary);padding:4px 8px;border-radius:99px;font-size:12px;font-weight:700;">Super Admin</span>`;
      }

      const avatarInitial = admin.full_name ? admin.full_name.charAt(0).toUpperCase() : '?';
      const avatarHtml = admin.avatar_url
        ? `<img src="${admin.avatar_url}" alt="Avatar" style="width:36px;height:36px;border-radius:50%;object-fit:cover;display:block;">`
        : `<div class="user-avatar" style="width:36px;height:36px;border-radius:50%;background:var(--primary-ghost);color:var(--primary);display:flex;align-items:center;justify-content:center;font-weight:700;">${avatarInitial}</div>`;

      return `
        <tr data-name="${(admin.full_name || '').toLowerCase()}" data-email="${(admin.email || '').toLowerCase()}">
          <td>
            <div style="display:flex;align-items:center;gap:12px;">
              ${avatarHtml}
              <div>
                <div style="font-weight:600;color:var(--text);">${admin.full_name || 'No Name'}</div>
                ${admin.index_number ? `<div style="font-size:11px;color:var(--text-light);">${admin.index_number}</div>` : ''}
              </div>
            </div>
          </td>
          <td>${admin.email || '-'}</td>
          <td style="max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${permsText}">${permsText}</td>
          <td>${statusHtml}</td>
          <td>
            ${isSuperAdmin ? `<span style="font-size:12px;color:var(--text-light);font-style:italic;">Protected</span>` : `
              <button class="btn btn-outline" style="padding:4px 10px; font-size:12px;" onclick="window.openPermissionsModal('${admin.id}')">Manage Access</button>
            `}
          </td>
        </tr>
      `;
    }).join('');

    tbody.innerHTML = html;
  }

  // ─── Filter Admins ────────────────────────────────────────────────────────────
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase().trim();
      document.querySelectorAll('#adminsTableBody tr').forEach(row => {
        const name = row.getAttribute('data-name') || '';
        const email = row.getAttribute('data-email') || '';
        row.style.display = (!q || name.includes(q) || email.includes(q)) ? '' : 'none';
      });
    });
  }

  // ─── Search User to Promote ──────────────────────────────────────────────────
  if (promoteSearchBtn && promoteSearchInput) {
    const handleSearch = async () => {
      const q = promoteSearchInput.value.trim();
      if (!q) {
        if (window.showToast) window.showToast('Please enter an email, name, or index number.', 'error');
        return;
      }

      promoteSearchBtn.disabled = true;
      promoteSearchBtn.textContent = 'Searching...';

      try {
        const client = window.getSupabaseClient();
        const { data, error } = await client
          .from('profiles')
          .select('*')
          .or(`email.ilike.%${q}%,full_name.ilike.%${q}%,index_number.ilike.%${q}%`)
          .limit(1);

        if (error) throw error;

        if (!data || data.length === 0) {
          if (window.showToast) window.showToast('No user found matching "' + q + '".', 'error');
          if (foundUserBox) foundUserBox.style.display = 'none';
          searchedUser = null;
          return;
        }

        searchedUser = data[0];
        if (foundUserBox) {
          foundUserBox.style.display = 'block';
          if (foundUserName) foundUserName.textContent = searchedUser.full_name || 'No Name';
          if (foundUserEmail) foundUserEmail.textContent = searchedUser.email || '';
          if (foundUserAvatar) {
            if (searchedUser.avatar_url) {
              foundUserAvatar.innerHTML = `<img src="${searchedUser.avatar_url}" alt="Avatar" style="width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;">`;
              foundUserAvatar.style.background = 'transparent';
              foundUserAvatar.style.padding = '0';
              foundUserAvatar.style.overflow = 'hidden';
            } else {
              foundUserAvatar.textContent = (searchedUser.full_name || '?').charAt(0).toUpperCase();
            }
          }
          if (foundUserRoleBadge) {
            foundUserRoleBadge.textContent = 'Role: ' + (searchedUser.role || 'student');
            foundUserRoleBadge.style.background = searchedUser.role === 'admin' ? 'var(--primary-ghost)' : 'var(--surface-hover)';
            foundUserRoleBadge.style.color = searchedUser.role === 'admin' ? 'var(--primary)' : 'var(--text)';
          }
        }
      } catch (err) {
        console.error('Search error:', err);
        if (window.showToast) window.showToast('Error searching: ' + err.message, 'error');
      } finally {
        promoteSearchBtn.disabled = false;
        promoteSearchBtn.textContent = 'Search User';
      }
    };

    promoteSearchBtn.addEventListener('click', handleSearch);
    promoteSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleSearch();
    });
  }

  if (promoteCancelBtn) {
    promoteCancelBtn.addEventListener('click', () => {
      if (foundUserBox) foundUserBox.style.display = 'none';
      if (promoteSearchInput) promoteSearchInput.value = '';
      searchedUser = null;
    });
  }

  // ─── Submit Promotion ────────────────────────────────────────────────────────
  if (promoteSubmitBtn) {
    promoteSubmitBtn.addEventListener('click', async () => {
      if (!searchedUser) return;
      if (searchedUser.email === SUPER_ADMIN_EMAIL) {
        if (window.showToast) window.showToast('This account is already the Super Admin.', 'error');
        return;
      }

      const perms = [];
      if (document.getElementById('promotePermStudents')?.checked) perms.push('manage_students');
      if (document.getElementById('promotePermCourses')?.checked) perms.push('manage_courses');
      if (document.getElementById('promotePermMaterials')?.checked) perms.push('manage_lessons');
      if (document.getElementById('promotePermExams')?.checked) perms.push('manage_exams');
      if (document.getElementById('promotePermAttendance')?.checked) perms.push('manage_attendance');
      if (document.getElementById('promotePermResults')?.checked) perms.push('view_results');
      if (document.getElementById('promotePermAdmins')?.checked) perms.push('manage_admins');

      promoteSubmitBtn.disabled = true;
      promoteSubmitBtn.textContent = 'Promoting...';

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({
            role: 'admin',
            admin_permissions: perms,
            updated_at: new Date().toISOString()
          })
          .eq('id', searchedUser.id);

        if (error) throw error;

        if (window.showToast) window.showToast(`User ${searchedUser.full_name || searchedUser.email} promoted to Admin!`, 'success');
        if (foundUserBox) foundUserBox.style.display = 'none';
        if (promoteSearchInput) promoteSearchInput.value = '';
        searchedUser = null;
        await loadAdmins();
      } catch (err) {
        console.error('Promotion error:', err);
        if (window.showToast) window.showToast('Failed to promote user: ' + err.message, 'error');
      } finally {
        promoteSubmitBtn.disabled = false;
        promoteSubmitBtn.textContent = 'Promote to Admin';
      }
    });
  }

  // ─── Manage Permissions Modal ──────────────────────────────────────────────────
  window.openPermissionsModal = (adminId) => {
    const admin = allAdmins.find(a => a.id === adminId);
    if (!admin) return;

    if (admin.email === SUPER_ADMIN_EMAIL) {
      if (window.showToast) window.showToast('Super Admin access cannot be modified or revoked.', 'error');
      return;
    }

    currentTargetId = adminId;
    const nameEl = document.getElementById('modalAdminName');
    const emailEl = document.getElementById('modalAdminEmail');
    if (nameEl) nameEl.textContent = admin.full_name || 'No Name';
    if (emailEl) emailEl.textContent = admin.email || '';

    // Checkboxes
    const perms = admin.admin_permissions || [];
    const setCheck = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.checked = perms.includes(val);
    };
    setCheck('permManageUsers', 'manage_students');
    setCheck('permManageCourses', 'manage_courses');
    setCheck('permManageLessons', 'manage_lessons');
    setCheck('permManageExams', 'manage_exams');
    setCheck('permManageAttendance', 'manage_attendance');
    setCheck('permViewResults', 'view_results');
    setCheck('permManageAdmins', 'manage_admins');

    // Block status
    const isBlocked = admin.blocked_until && new Date(admin.blocked_until) > new Date();
    if (blockAdminBtn && unblockAdminBtn) {
      if (isBlocked) {
        blockAdminBtn.style.display = 'none';
        unblockAdminBtn.style.display = 'block';
      } else {
        blockAdminBtn.style.display = 'block';
        unblockAdminBtn.style.display = 'none';
      }
    }

    if (permissionsModal) permissionsModal.classList.add('active');
  };

  const closeModal = () => {
    if (permissionsModal) permissionsModal.classList.remove('active');
    currentTargetId = null;
  };

  if (closePermissionsModal) closePermissionsModal.addEventListener('click', closeModal);
  if (cancelPermissionsModalBtn) cancelPermissionsModalBtn.addEventListener('click', closeModal);

  // Save Permissions
  if (savePermissionsBtn) {
    savePermissionsBtn.addEventListener('click', async () => {
      if (!currentTargetId) return;

      const newPerms = [];
      if (document.getElementById('permManageUsers')?.checked) newPerms.push('manage_students');
      if (document.getElementById('permManageCourses')?.checked) newPerms.push('manage_courses');
      if (document.getElementById('permManageLessons')?.checked) newPerms.push('manage_lessons');
      if (document.getElementById('permManageExams')?.checked) newPerms.push('manage_exams');
      if (document.getElementById('permManageAttendance')?.checked) newPerms.push('manage_attendance');
      if (document.getElementById('permViewResults')?.checked) newPerms.push('view_results');
      if (document.getElementById('permManageAdmins')?.checked) newPerms.push('manage_admins');

      savePermissionsBtn.disabled = true;
      savePermissionsBtn.textContent = 'Saving...';

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({ admin_permissions: newPerms, updated_at: new Date().toISOString() })
          .eq('id', currentTargetId);

        if (error) throw error;

        if (window.showToast) window.showToast('Permissions saved successfully.', 'success');
        closeModal();
        loadAdmins();
      } catch (err) {
        console.error('Save permissions error:', err);
        if (window.showToast) window.showToast('Failed to save permissions: ' + err.message, 'error');
      } finally {
        savePermissionsBtn.disabled = false;
        savePermissionsBtn.textContent = 'Save Permissions';
      }
    });
  }

  // Revoke Admin Rights
  if (revokeAdminBtn) {
    revokeAdminBtn.addEventListener('click', async () => {
      if (!currentTargetId) return;
      const targetAdmin = allAdmins.find(a => a.id === currentTargetId);
      if (targetAdmin && targetAdmin.email === SUPER_ADMIN_EMAIL) {
        if (window.showToast) window.showToast('The Super Admin cannot be demoted.', 'error');
        return;
      }

      if (!confirm('Are you sure you want to demote this user to a student? They will lose all admin access.')) return;

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({ role: 'student', admin_permissions: [], updated_at: new Date().toISOString() })
          .eq('id', currentTargetId);

        if (error) throw error;

        if (window.showToast) window.showToast('Admin rights revoked.', 'success');
        closeModal();
        loadAdmins();
      } catch (err) {
        console.error('Revoke admin error:', err);
        if (window.showToast) window.showToast('Failed to revoke admin: ' + err.message, 'error');
      }
    });
  }

  // Block Admin
  if (blockAdminBtn) {
    blockAdminBtn.addEventListener('click', async () => {
      if (!currentTargetId) return;
      const targetAdmin = allAdmins.find(a => a.id === currentTargetId);
      if (targetAdmin && targetAdmin.email === SUPER_ADMIN_EMAIL) {
        if (window.showToast) window.showToast('The Super Admin cannot be blocked.', 'error');
        return;
      }

      if (!confirm('Are you sure you want to block this admin? They will be locked out of the platform.')) return;

      const blockedUntil = new Date();
      blockedUntil.setFullYear(blockedUntil.getFullYear() + 100);

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({ blocked_until: blockedUntil.toISOString(), updated_at: new Date().toISOString() })
          .eq('id', currentTargetId);

        if (error) throw error;

        if (window.showToast) window.showToast('Admin account blocked.', 'success');
        closeModal();
        loadAdmins();
      } catch (err) {
        console.error('Block admin error:', err);
        if (window.showToast) window.showToast('Failed to block admin: ' + err.message, 'error');
      }
    });
  }

  // Unblock Admin
  if (unblockAdminBtn) {
    unblockAdminBtn.addEventListener('click', async () => {
      if (!currentTargetId) return;

      try {
        const client = window.getSupabaseClient();
        const { error } = await client
          .from('profiles')
          .update({ blocked_until: null, updated_at: new Date().toISOString() })
          .eq('id', currentTargetId);

        if (error) throw error;

        if (window.showToast) window.showToast('Admin account unblocked.', 'success');
        closeModal();
        loadAdmins();
      } catch (err) {
        console.error('Unblock admin error:', err);
        if (window.showToast) window.showToast('Failed to unblock admin: ' + err.message, 'error');
      }
    });
  }

  // ─── Multi-Lecturer Management & Course Assignments ───────────────────────
  async function loadLecturersAndCourses() {
    const loading = document.getElementById('lecturersLoading');
    const empty = document.getElementById('lecturersEmpty');
    const tbodyLec = document.getElementById('lecturersTableBody');
    if (loading) loading.style.display = 'block';
    if (empty) empty.style.display = 'none';

    try {
      const [lecRes, subjRes] = await Promise.all([
        window.supaDB.getLecturersWithAssignments(),
        window.supaDB.getSubjects()
      ]);
      allLecturers = lecRes.data || [];
      allSubjects = Array.isArray(subjRes) ? subjRes : (subjRes?.data || []);

      const statEl = document.getElementById('statTotalLecturers');
      if (statEl) statEl.textContent = allLecturers.length;

      populateModalSelects();
      renderLecturersTable(allLecturers);
    } catch (err) {
      console.error('Failed loading lecturers:', err);
      if (window.showToast) window.showToast('Failed to load lecturers: ' + (err.message || err), 'error');
    } finally {
      if (loading) loading.style.display = 'none';
    }
  }

  function populateModalSelects() {
    const lecSelect = document.getElementById('assignLecturerSelect');
    const courseSelect = document.getElementById('assignCourseSelect');
    const auditCourseFilter = document.getElementById('auditCourseFilter');

    if (lecSelect) {
      lecSelect.innerHTML = allLecturers.map(l =>
        `<option value="${escHtml(l.user_id)}">${escHtml(l.full_name)} (${escHtml(l.staff_id)})</option>`
      ).join('');
    }
    if (courseSelect) {
      courseSelect.innerHTML = allSubjects.map(s =>
        `<option value="${escHtml(s.id)}">${escHtml(s.name)}${s.course_code ? ' (' + escHtml(s.course_code) + ')' : ''}</option>`
      ).join('');
    }
    if (auditCourseFilter) {
      const current = auditCourseFilter.value;
      auditCourseFilter.innerHTML = '<option value="">All Courses</option>' +
        allSubjects.map(s => `<option value="${escHtml(s.id)}">${escHtml(s.name)}</option>`).join('');
      if (current) auditCourseFilter.value = current;
    }
  }

  function renderLecturersTable(list) {
    const tbodyLec = document.getElementById('lecturersTableBody');
    const empty = document.getElementById('lecturersEmpty');
    if (!tbodyLec) return;

    if (!list || list.length === 0) {
      tbodyLec.innerHTML = '';
      if (empty) empty.style.display = 'block';
      return;
    }
    if (empty) empty.style.display = 'none';

    tbodyLec.innerHTML = list.map(lec => {
      const assignments = (lec.assignments || []).filter(a => a.is_active !== false);
      const coursesHtml = assignments.length === 0
        ? '<span style="color:var(--text-light);font-size:12px;">No courses assigned yet</span>'
        : assignments.map(a => {
            const cName = a.subjects ? a.subjects.name : 'Course';
            return `
              <div style="display:inline-flex; align-items:center; gap:6px; padding:4px 8px; margin:2px; border-radius:6px; background:var(--primary-ghost, rgba(37,99,235,0.08)); border:1px solid var(--border); font-size:12px;">
                <div>
                  <strong>${escHtml(cName)}</strong>
                  <span style="color:var(--text-light);"> &bull; ${escHtml(a.programme || 'General')} (${escHtml(a.academic_level || 'All Levels')}) &bull; ${escHtml(a.semester)} ${escHtml(a.academic_year)}</span>
                </div>
                <button type="button" class="btn-edit-assign" data-assign-id="${escHtml(a.id)}" data-lecturer-id="${escHtml(lec.user_id)}" title="Edit assignment" style="border:none;background:none;cursor:pointer;color:var(--primary);font-weight:700;">&#9998;</button>
                <button type="button" class="btn-remove-assign" data-assign-id="${escHtml(a.id)}" title="Remove assignment" style="border:none;background:none;cursor:pointer;color:var(--danger);font-weight:700;">&times;</button>
              </div>
            `;
          }).join('');

      const statusBadge = lec.is_active
        ? '<span class="badge badge-success">Active</span>'
        : '<span class="badge badge-danger">Suspended</span>';

      return `
        <tr>
          <td><strong>${escHtml(lec.staff_id)}</strong></td>
          <td>
            <div style="font-weight:700;">${escHtml(lec.title ? lec.title + ' ' : '')}${escHtml(lec.full_name)}</div>
            <div style="font-size:12px; color:var(--text-light);">${escHtml(lec.email)}${lec.phone ? ' &bull; ' + escHtml(lec.phone) : ''}</div>
            ${lec.department ? `<div style="font-size:11px; color:var(--text-light);">${escHtml(lec.department)}</div>` : ''}
          </td>
          <td>${coursesHtml}</td>
          <td>${statusBadge}</td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary btn-assign-for-lec" data-user-id="${escHtml(lec.user_id)}">+ Course</button>
              <button type="button" class="btn btn-sm btn-outline btn-edit-lec" data-user-id="${escHtml(lec.user_id)}">Edit</button>
              <button type="button" class="btn btn-sm btn-outline btn-toggle-lec" data-user-id="${escHtml(lec.user_id)}" data-active="${lec.is_active ? '1' : '0'}" style="border-color:${lec.is_active ? 'var(--danger)' : 'var(--success)'}; color:${lec.is_active ? 'var(--danger)' : 'var(--success)'};">
                ${lec.is_active ? 'Suspend' : 'Reactivate'}
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbodyLec.querySelectorAll('.btn-assign-for-lec').forEach(b => {
      b.onclick = () => openAssignModal(b.dataset.userId, null);
    });
    tbodyLec.querySelectorAll('.btn-edit-assign').forEach(b => {
      b.onclick = () => openAssignModal(b.dataset.lecturerId, b.dataset.assignId);
    });
    tbodyLec.querySelectorAll('.btn-remove-assign').forEach(b => {
      b.onclick = async () => {
        if (!confirm('Remove this course assignment from the lecturer?')) return;
        const { error } = await window.supaDB.removeLecturerAssignment(b.dataset.assignId);
        if (error) return window.showToast && window.showToast('Failed to remove assignment: ' + error.message, 'error');
        if (window.showToast) window.showToast('Course assignment removed.', 'success');
        loadLecturersAndCourses();
      };
    });
    tbodyLec.querySelectorAll('.btn-edit-lec').forEach(b => {
      b.onclick = () => openEditLecturerModal(b.dataset.userId);
    });
    tbodyLec.querySelectorAll('.btn-toggle-lec').forEach(b => {
      b.onclick = async () => {
        const nextActive = b.dataset.active !== '1';
        if (!nextActive && !confirm('Suspend this lecturer? They will lose portal access until reactivated.')) return;
        const { error } = await window.supaDB.toggleLecturerActive(b.dataset.userId, nextActive);
        if (error) return window.showToast && window.showToast('Action failed: ' + error.message, 'error');
        if (window.showToast) window.showToast(nextActive ? 'Lecturer reactivated.' : 'Lecturer suspended.', 'success');
        loadLecturersAndCourses();
      };
    });
  }

  // Search lecturers
  const lecturerSearchInput = document.getElementById('lecturerSearchInput');
  if (lecturerSearchInput) {
    lecturerSearchInput.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      if (!q) return renderLecturersTable(allLecturers);
      const filtered = allLecturers.filter(l =>
        (l.full_name || '').toLowerCase().includes(q) ||
        (l.staff_id || '').toLowerCase().includes(q) ||
        (l.email || '').toLowerCase().includes(q) ||
        (l.department || '').toLowerCase().includes(q) ||
        (l.assignments || []).some(a => (a.subjects && a.subjects.name || '').toLowerCase().includes(q))
      );
      renderLecturersTable(filtered);
    });
  }

  // Make Lecturer: search a registered user, then promote them in one tap.
  const candidateSearch = document.getElementById('lecturerCandidateSearch');
  const candidateList = document.getElementById('lecturerCandidates');
  let candidates = [];
  let searchTimer = null;

  // Course names and permissions per TA, keyed by student id. Filled by loadTeachingAssistants()
  // and by the candidate search, so a TA is recognised wherever they show up.
  const taGrantsByUser = {};

  const fetchTaGrants = async (userIds) => {
    if (!userIds.length) return;
    const { data, error } = await window.getSupabaseClient()
      .from('course_assistants')
      .select('student_id, subject_id, can_take_attendance, can_edit_results, can_post_materials, subjects(name)')
      .in('student_id', userIds);
    if (error) { console.warn('Could not read TA grants:', error.message); return; }
    userIds.forEach(id => { taGrantsByUser[id] = []; });
    (data || []).forEach(g => { (taGrantsByUser[g.student_id] = taGrantsByUser[g.student_id] || []).push(g); });
  };

  const taBadge = (grants) => grants && grants.length
    ? `<span style="display:inline-block; margin-left:6px; padding:1px 8px; border-radius:99px; font-size:11px; font-weight:700; background:var(--primary-ghost, rgba(0,189,253,0.12)); color:var(--primary);">TA &bull; ${grants.length} course${grants.length > 1 ? 's' : ''}</span>`
    : '';

  const renderCandidates = (message) => {
    if (!candidateList) return;
    if (message) {
      candidateList.innerHTML = `<div style="font-size:13px; color:var(--text-light);">${escHtml(message)}</div>`;
      return;
    }
    candidateList.innerHTML = candidates.map((u, i) => {
      const role = u.role || 'student';
      const isLecturer = role === 'lecturer';
      const grants = taGrantsByUser[u.id] || [];
      const isTa = grants.length > 0;
      const detail = [u.email, u.index_number].filter(Boolean).map(escHtml).join(' &bull; ');
      const btnLabel = isLecturer ? 'Already a lecturer' : (isTa ? 'Promote to Lecturer' : 'Make Lecturer');
      return `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; border:1px solid var(--border); border-radius:var(--radius-md); padding:10px 14px; background:var(--bg);">
          <div style="min-width:0;">
            <div style="font-weight:600; overflow-wrap:anywhere;">${escHtml(u.full_name || u.email || 'User')}${taBadge(grants)}</div>
            <div style="font-size:12px; color:var(--text-light); overflow-wrap:anywhere;">${detail} &bull; ${escHtml(role)}</div>
          </div>
          <button type="button" class="btn btn-sm btn-primary" data-make-lecturer="${i}" ${isLecturer ? 'disabled' : ''} style="white-space:nowrap;">${btnLabel}</button>
        </div>`;
    }).join('');
  };

  const searchCandidates = async () => {
    // Characters with special meaning in a PostgREST filter are dropped from the search text.
    const q = candidateSearch.value.trim().replace(/[,()*%\\]/g, ' ').trim();
    if (q.length < 2) { candidates = []; renderCandidates(''); candidateList.innerHTML = ''; return; }
    const { data, error } = await window.getSupabaseClient()
      .from('profiles')
      .select('id, full_name, email, role, index_number, staff_id, phone, department')
      .or(`email.ilike.%${q}%,full_name.ilike.%${q}%,index_number.ilike.%${q}%`)
      .limit(8);
    if (error) { renderCandidates('Search failed: ' + error.message); return; }
    candidates = (data || []).filter(u => u.email !== SUPER_ADMIN_EMAIL);
    await fetchTaGrants(candidates.map(u => u.id));
    renderCandidates(candidates.length ? '' : 'No registered user matches that search.');
  };

  // One promotion path for students and TAs. A TA keeps no TA access once they are a lecturer.
  const promoteToLecturer = async (user, btn) => {
    const role = user.role || 'student';
    const name = user.full_name || user.email;
    const grants = taGrantsByUser[user.id] || [];
    const isTa = grants.length > 0;

    if (isTa) {
      if (!confirm(`${name} is a TA for ${grants.length} course${grants.length > 1 ? 's' : ''}. Promote them to lecturer? Their TA access will be removed.`)) return;
    } else if (role !== 'student' && !confirm(`${name} is currently a ${role}. Make them a lecturer instead?`)) {
      return;
    }

    const originalLabel = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

    // A staff ID is required by the database, so one is generated and can be edited later.
    const staffId = user.staff_id || `LEC-${String(user.id).replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const { error } = await window.supaDB.associateLecturerProfile({
      userId: user.id,
      staffId,
      fullName: name,
      email: user.email,
      phone: user.phone || '',
      department: user.department || '',
      title: 'Lecturer'
    });
    if (error) {
      window.showToast?.('Could not make lecturer: ' + error.message, 'error');
      if (btn) { btn.disabled = false; btn.textContent = originalLabel; }
      return;
    }

    // Drop the TA grants (there is no direct table access, so this goes through the database function).
    let taCleanupFailed = false;
    for (const g of grants) {
      const { error: rmErr } = await window.getSupabaseClient()
        .rpc('remove_course_assistant', { p_student_id: user.id, p_subject_id: g.subject_id });
      if (rmErr) { taCleanupFailed = true; console.warn('Could not remove TA grant:', rmErr.message); }
    }
    delete taGrantsByUser[user.id];

    window.showToast?.(
      taCleanupFailed
        ? `${name} is now a lecturer, but some TA access could not be removed. Check the TA list.`
        : `${name} is now a lecturer. Assign their courses below.`,
      taCleanupFailed ? 'error' : 'success'
    );
    if (candidateSearch) candidateSearch.value = '';
    candidates = [];
    if (candidateList) candidateList.innerHTML = '';
    loadLecturersAndCourses();
    loadTeachingAssistants();
  };

  if (candidateSearch && candidateList) {
    candidateSearch.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(searchCandidates, 300);
    });

    candidateList.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-make-lecturer]');
      if (!btn) return;
      const user = candidates[Number(btn.dataset.makeLecturer)];
      if (user) promoteToLecturer(user, btn);
    });
  }

  // ─── Teaching Assistants list (promote TA → lecturer) ────────────────────
  let taUsers = [];

  async function loadTeachingAssistants() {
    const list = document.getElementById('taList');
    const loading = document.getElementById('taLoading');
    if (!list) return;
    if (loading) { loading.style.display = 'block'; loading.textContent = 'Loading TAs...'; }
    try {
      const client = window.getSupabaseClient();
      const { data: grants, error } = await client
        .from('course_assistants')
        .select('student_id, subject_id, can_take_attendance, can_edit_results, can_post_materials, subjects(name)');
      if (error) throw error;

      const ids = [...new Set((grants || []).map(g => g.student_id))];
      ids.forEach(id => { taGrantsByUser[id] = []; });
      (grants || []).forEach(g => taGrantsByUser[g.student_id].push(g));

      taUsers = [];
      if (ids.length) {
        const { data: people, error: pErr } = await client
          .from('profiles')
          .select('id, full_name, email, role, index_number, staff_id, phone, department')
          .in('id', ids)
          .order('full_name');
        if (pErr) throw pErr;
        taUsers = people || [];
      }

      if (!taUsers.length) {
        list.innerHTML = '<div style="font-size:13px; color:var(--text-light);">No TAs yet. A lecturer makes a student a TA from their course page.</div>';
        return;
      }

      list.innerHTML = taUsers.map((u, i) => {
        const gs = taGrantsByUser[u.id] || [];
        const isLecturer = (u.role || 'student') === 'lecturer';
        const perms = g => [g.can_take_attendance ? 'attendance' : '', g.can_edit_results ? 'edit results' : 'read results', g.can_post_materials ? 'materials' : ''].filter(Boolean).join(', ');
        const courses = gs.map(g => `<div style="font-size:12px; color:var(--text-light);">${escHtml(g.subjects ? g.subjects.name : 'Course')} &bull; ${escHtml(perms(g))}</div>`).join('');
        const detail = [u.email, u.index_number].filter(Boolean).map(escHtml).join(' &bull; ');
        return `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; border:1px solid var(--border); border-radius:var(--radius-md); padding:10px 14px; background:var(--bg);">
            <div style="min-width:0;">
              <div style="font-weight:600; overflow-wrap:anywhere;">${escHtml(u.full_name || u.email || 'User')}</div>
              <div style="font-size:12px; color:var(--text-light); overflow-wrap:anywhere; margin-bottom:4px;">${detail}</div>
              ${courses}
            </div>
            <button type="button" class="btn btn-sm btn-primary" data-promote-ta="${i}" ${isLecturer ? 'disabled' : ''} style="white-space:nowrap;">${isLecturer ? 'Already a lecturer' : 'Promote to Lecturer'}</button>
          </div>`;
      }).join('');
    } catch (err) {
      console.error('Failed loading TAs:', err);
      list.innerHTML = `<div style="font-size:13px; color:var(--text-light);">Could not load TAs${err && err.message ? ': ' + escHtml(err.message) : ''}. If this is new, run database/ta_migration.sql in Supabase.</div>`;
    } finally {
      if (loading) loading.style.display = 'none';
    }
  }

  const taListEl = document.getElementById('taList');
  if (taListEl) {
    taListEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-promote-ta]');
      if (!btn) return;
      const user = taUsers[Number(btn.dataset.promoteTa)];
      if (user) promoteToLecturer(user, btn);
    });
  }

  // Course Assignment Modal handlers
  const assignCourseModal = document.getElementById('assignCourseModal');
  function openAssignModal(lecturerUserId, assignmentId) {
    if (!assignCourseModal) return;
    populateModalSelects();
    document.getElementById('assignEditId').value = assignmentId || '';
    document.getElementById('assignCourseModalTitle').textContent = assignmentId ? 'Edit Course Assignment' : 'Assign Course to Lecturer';
    if (lecturerUserId) document.getElementById('assignLecturerSelect').value = lecturerUserId;
    if (assignmentId) {
      const lec = allLecturers.find(l => l.user_id === lecturerUserId);
      const a = lec && (lec.assignments || []).find(item => item.id === assignmentId);
      if (a) {
        document.getElementById('assignCourseSelect').value = a.subject_id;
        document.getElementById('assignProgramme').value = a.programme || 'General';
        document.getElementById('assignAcademicLevel').value = a.academic_level || 'All Levels';
        document.getElementById('assignSemester').value = a.semester || 'Semester 1';
        document.getElementById('assignAcademicYear').value = a.academic_year || '2025/2026';
      }
    }
    assignCourseModal.classList.add('active');
  }
  const openGlobalAssignBtn = document.getElementById('openAssignCourseGlobalBtn');
  if (openGlobalAssignBtn) openGlobalAssignBtn.onclick = () => openAssignModal(null, null);
  const closeAssignBtn = document.getElementById('closeAssignCourseModal');
  const cancelAssignBtn = document.getElementById('cancelAssignCourseBtn');
  if (closeAssignBtn) closeAssignBtn.onclick = () => assignCourseModal.classList.remove('active');
  if (cancelAssignBtn) cancelAssignBtn.onclick = () => assignCourseModal.classList.remove('active');

  const assignCourseForm = document.getElementById('assignCourseForm');
  if (assignCourseForm) {
    assignCourseForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('assignEditId').value;
      const fields = {
        lecturerUserId: document.getElementById('assignLecturerSelect').value,
        subjectId: document.getElementById('assignCourseSelect').value,
        programme: document.getElementById('assignProgramme').value.trim() || 'General',
        academicLevel: document.getElementById('assignAcademicLevel').value,
        semester: document.getElementById('assignSemester').value,
        academicYear: document.getElementById('assignAcademicYear').value.trim() || '2025/2026'
      };
      let res;
      if (editId) {
        res = await window.supaDB.updateLecturerAssignment(editId, {
          subject_id: fields.subjectId,
          programme: fields.programme,
          academic_level: fields.academicLevel,
          semester: fields.semester,
          academic_year: fields.academicYear
        });
      } else {
        res = await window.supaDB.assignLecturerCourse(fields);
      }
      if (res.error) return window.showToast && window.showToast('Assignment error: ' + res.error.message, 'error');
      if (window.showToast) window.showToast('Course assignment saved.', 'success');
      assignCourseModal.classList.remove('active');
      loadLecturersAndCourses();
    });
  }

  // Edit Lecturer Profile Modal
  const editLecModal = document.getElementById('editLecturerModal');
  function openEditLecturerModal(userId) {
    const lec = allLecturers.find(l => l.user_id === userId);
    if (!lec || !editLecModal) return;
    document.getElementById('editLecUserId').value = lec.user_id;
    document.getElementById('editLecStaffId').value = lec.staff_id || '';
    document.getElementById('editLecFullName').value = lec.full_name || '';
    document.getElementById('editLecPhone').value = lec.phone || '';
    document.getElementById('editLecDept').value = lec.department || '';
    document.getElementById('editLecTitle').value = lec.title || 'Lecturer';
    editLecModal.classList.add('active');
  }
  const closeEditLecBtn = document.getElementById('closeEditLecturerModal');
  const cancelEditLecBtn = document.getElementById('cancelEditLecturerBtn');
  if (closeEditLecBtn) closeEditLecBtn.onclick = () => editLecModal.classList.remove('active');
  if (cancelEditLecBtn) cancelEditLecBtn.onclick = () => editLecModal.classList.remove('active');

  const editLecForm = document.getElementById('editLecturerForm');
  if (editLecForm) {
    editLecForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const userId = document.getElementById('editLecUserId').value;
      const { error } = await window.supaDB.updateLecturerProfile(userId, {
        staff_id: document.getElementById('editLecStaffId').value.trim(),
        full_name: document.getElementById('editLecFullName').value.trim(),
        phone: document.getElementById('editLecPhone').value.trim(),
        department: document.getElementById('editLecDept').value.trim(),
        title: document.getElementById('editLecTitle').value.trim()
      });
      if (error) return window.showToast && window.showToast('Update failed: ' + error.message, 'error');
      if (window.showToast) window.showToast('Lecturer details updated.', 'success');
      editLecModal.classList.remove('active');
      loadLecturersAndCourses();
    });
  }

  // ─── Institution Reports & Audit Logs ─────────────────────────────────────
  async function loadReportsAndLogs() {
    const courseId = document.getElementById('auditCourseFilter') ? document.getElementById('auditCourseFilter').value : '';
    try {
      const [studentsRes, assessmentsRes, sessionsRes, logsRes] = await Promise.all([
        window.supaDB.getAllStudents(),
        window.supaDB.getCourseAssessments(),
        window.supaAttendance ? window.supaAttendance.getAttendanceSessions() : Promise.resolve({ data: [] }),
        window.supaDB.getAcademicAuditLogs({ limit: 100, courseId: courseId || undefined })
      ]);

      const activeLecs = allLecturers.filter(l => l.is_active).length;
      const activeAssigns = allLecturers.reduce((acc, l) => acc + (l.assignments || []).filter(a => a.is_active !== false).length, 0);
      document.getElementById('repLecturersCount').textContent = activeLecs;
      document.getElementById('repAssignmentsCount').textContent = activeAssigns;
      document.getElementById('repStudentsCount').textContent = (studentsRes.data || []).length;
      document.getElementById('repAssessmentsCount').textContent = (assessmentsRes.data || []).length;
      document.getElementById('repSessionsCount').textContent = (sessionsRes.data || []).length;

      const tbodyLogs = document.getElementById('auditLogsTableBody');
      const logs = logsRes.data || [];
      if (tbodyLogs) {
        if (!logs.length) {
          tbodyLogs.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-light);padding:20px;">No audit logs recorded yet.</td></tr>';
        } else {
          tbodyLogs.innerHTML = logs.map(log => `
            <tr>
              <td style="font-size:12px;">${new Date(log.created_at).toLocaleString()}</td>
              <td><div style="font-weight:600;font-size:12px;">${escHtml(log.actor_email || 'System')}</div><span class="badge badge-secondary" style="font-size:10px;">${escHtml(log.actor_role || '')}</span></td>
              <td><span class="badge badge-primary">${escHtml(log.action)}</span></td>
              <td style="font-size:12px;">${escHtml(log.entity_type)}</td>
              <td style="font-size:12px;">${escHtml(log.summary || '')}</td>
            </tr>
          `).join('');
        }
      }
    } catch (err) {
      console.error('Failed loading reports/audit logs:', err);
    }
  }
  const refreshLogsBtn = document.getElementById('refreshAuditLogsBtn');
  if (refreshLogsBtn) refreshLogsBtn.onclick = loadReportsAndLogs;
  const auditCourseFilter = document.getElementById('auditCourseFilter');
  if (auditCourseFilter) auditCourseFilter.onchange = loadReportsAndLogs;
});
>>>>>>> aedbf24 (Add TA feature, PWA icons, and DB migrations)
