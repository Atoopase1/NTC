<<<<<<< HEAD
// ============================================
// PREPTRACK - Profile Logic
// Handles profile updates, password changes, stats
// ============================================

document.addEventListener('DOMContentLoaded', () => {
  if (!document.getElementById('profileDisplayName')) return;

  const profileForm = document.getElementById('profileForm');
  const passwordForm = document.getElementById('passwordForm');
  const avatarUpload = document.getElementById('avatarUpload');
  
  initProfile();

  /**
   * Keep only results for subjects the student selected in "My Courses".
   * If the preferences table can't be read, the list is left unfiltered
   * rather than hiding everything.
   */
  async function filterToSelectedSubjects(history, userId) {
    try {
      const client = window.getSupabaseClient ? window.getSupabaseClient() : window.supabaseClient;
      if (!client || !history || history.length === 0) return history;

      const { data, error } = await client
        .from('student_course_preferences')
        .select('subjects(name)')
        .eq('user_id', userId);
      if (error) {
        console.warn('Could not load selected courses; showing unfiltered history:', error.message);
        return history;
      }

      const norm = v => String(v || '').trim().toLowerCase();
      const selected = new Set(
        (data || []).map(r => norm(r.subjects && r.subjects.name)).filter(Boolean)
      );
      return history.filter(r => selected.has(norm(r.subject)));
    } catch (e) {
      console.warn('Selected-subject filter failed:', e);
      return history;
    }
  }

  async function initProfile() {
    // ── Load exam history from Supabase ────────────────────────────
    let history = [];
    
    if (window.supaAuth && window.supaDB) {
      try {
        const user = await window.supaAuth.getCurrentUser();
        if (user) {
          history = await window.supaDB.getExamHistory(user.id);
          history = await filterToSelectedSubjects(history, user.id);

          const academicEl = document.getElementById('studentAcademicRecordSection');
          if (academicEl && window.PrepTrackAcademicProfile) {
            const accessContext = window.supaAuth.getUserAccessContext
              ? await window.supaAuth.getUserAccessContext()
              : { user, profile: null, role: 'student' };
            const stuObj = accessContext.profile || {
              id: user.id,
              full_name: (user.user_metadata && user.user_metadata.full_name) || user.email,
              email: user.email
            };
            window.PrepTrackAcademicProfile.render(academicEl, {
              student: stuObj,
              accessContext,
              isOwnProfile: true
            });
          }
        }
      } catch(e) {
        console.warn('Could not fetch exam history from Supabase:', e);
      }
    }
    
    // Fallback to localStorage ONLY if Supabase is completely unavailable
    if (!window.supaAuth && (!history || history.length === 0)) {
      try {
        const local = JSON.parse((localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results')) || '[]');
        if (local.length > 0) history = local;
      } catch(e) {}
    }
    
    // ── Stats ───────────────────────────────────────────────────────
    const examsEl = document.getElementById('profileExamsCount');
    if (examsEl) examsEl.textContent = history.length;
    
    if (history.length > 0) {
      const avgScore = Math.round(
        history.reduce((acc, r) => acc + (r.percentage || 0), 0) / history.length
      );
      const avgEl = document.getElementById('profileAvgScore');
      if (avgEl) avgEl.textContent = `${avgScore}%`;
      
      // ── Exam History Table ────────────────────────────────────────
      const historyContainer = document.getElementById('profileExamHistory');
      if (historyContainer) {
        let html = '';
        history.forEach((exam, idx) => {
          const date = new Date(exam.date || exam.created_at).toLocaleDateString('en-GB', {
            day: 'numeric', month: 'short', year: 'numeric'
          });
          const passClass = exam.percentage >= 50 ? 'success' : 'danger';
          const passLabel = exam.percentage >= 50 ? 'PASSED' : 'FAILED';
          
          html += `
            <div style="margin-bottom: var(--space-md); padding: var(--space-md) var(--space-lg); border-left: 4px solid var(--${passClass}); border-radius: 0 var(--radius-md) var(--radius-md) 0; background: var(--surface-hover); display: flex; justify-content: space-between; align-items: center; gap: var(--space-md); flex-wrap: wrap;">
              <div style="flex:1; min-width: 200px;">
                <div style="display:flex; align-items:center; gap: var(--space-sm); margin-bottom: 6px;">
                  <span style="font-size: var(--text-xs); font-weight: 700; padding: 2px 10px; border-radius: 99px; background: var(--${passClass}); color: white;">${passLabel}</span>
                  <h4 style="margin:0; font-size: var(--text-base);">${escapeHtml(exam.title || exam.subject)}</h4>
                </div>
                <div style="font-size: var(--text-xs); color: var(--text-light); display: flex; gap: 16px; flex-wrap: wrap;">
                  <span>${escapeHtml(exam.subject || '—')}</span>
                  <span>${date}</span>
                  <span>Score: <strong>${exam.score}/${exam.total}</strong> (${exam.percentage}%)</span>
                </div>
              </div>
            </div>
          `;
        });
        historyContainer.innerHTML = html;
      }
    } else {
      const avgEl = document.getElementById('profileAvgScore');
      if (avgEl) avgEl.textContent = '—';
      const historyContainer = document.getElementById('profileExamHistory');
      if (historyContainer) {
        historyContainer.innerHTML = `
          <div style="text-align: center; padding: var(--space-xl); color: var(--text-light);">
            <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" style="margin-bottom: 12px; opacity: 0.4;"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/></svg>
            <p style="margin: 0; font-size: var(--text-sm);">No exams yet for your selected courses. Choose your courses under My Courses, and your results will appear here.</p>
          </div>
        `;
      }
    }

    
    let userData = {
      fullName: '',
      email: '',
      phone: '',
      dob: '',
      school: '',
      avatar_url: null
    };
    
    if (window.supaAuth && window.supaDB) {
      const user = await window.supaAuth.getCurrentUser();
      if (user) {
        if (user.user_metadata && user.user_metadata.avatar_url) {
          userData.avatar_url = user.user_metadata.avatar_url;
        }
        if (user.user_metadata && user.user_metadata.full_name) {
          userData.fullName = user.user_metadata.full_name;
        }
        const profile = await window.supaDB.getProfile(user.id);
        if (profile) {
          userData.fullName = profile.full_name || userData.fullName;
          userData.email = profile.email || user.email;
          userData.phone = profile.phone || '';
          userData.dob = profile.dob || '';
          userData.school = profile.school || '';
          userData.avatar_url = profile.avatar_url || userData.avatar_url;
        } else {
          userData.email = user.email;
        }
      }
    } else {
      const storedUser = JSON.parse((localStorage.getItem('preptrack_user') || localStorage.getItem('ntc_user')) || '{}');
      userData.email = storedUser.email || 'student@example.com';
      userData.fullName = storedUser.fullName || '';
      userData.phone = storedUser.phone || '';
    }
    
    // Fill forms
    if (document.getElementById('profileName')) document.getElementById('profileName').value = userData.fullName;
    if (document.getElementById('profileEmail')) document.getElementById('profileEmail').value = userData.email;
    if (document.getElementById('profilePhone')) document.getElementById('profilePhone').value = userData.phone;
    if (document.getElementById('profileDob')) document.getElementById('profileDob').value = userData.dob;
    if (document.getElementById('profileSchool')) document.getElementById('profileSchool').value = userData.school;
    
    // Display names
    const displayName = userData.fullName || userData.email.split('@')[0];
    document.getElementById('profileDisplayName').textContent = displayName;
    document.getElementById('profileDisplayEmail').textContent = userData.email;
    
    // Display avatar
    const avatarInitials = document.getElementById('profileAvatarInitials');
    const avatarTextSpan = document.getElementById('profileAvatarText') || avatarInitials;
    if (userData.avatar_url) {
      if (avatarTextSpan !== avatarInitials) avatarTextSpan.style.display = 'none';
      avatarInitials.style.backgroundImage = `url(${userData.avatar_url})`;
      avatarInitials.style.backgroundSize = 'cover';
      avatarInitials.style.backgroundPosition = 'center';
      avatarInitials.style.border = '2px solid var(--primary)';
    } else {
      const initText = displayName.substring(0, 2).toUpperCase();
      if (avatarTextSpan !== avatarInitials) {
        avatarTextSpan.textContent = initText;
      } else {
        avatarInitials.textContent = initText;
      }
    }
  }

  // Handle Profile Update
  if (profileForm) {
    profileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const btn = profileForm.querySelector('button[type="submit"]');
      const originalText = btn.innerHTML;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-color: white; border-top-color: transparent;"></span>';
      btn.disabled = true;
      
      const fullName = document.getElementById('profileName').value;
      const phone = document.getElementById('profilePhone').value;
      const dob = document.getElementById('profileDob') ? document.getElementById('profileDob').value : '';
      const school = document.getElementById('profileSchool') ? document.getElementById('profileSchool').value : '';
      
      try {
        if (window.supaAuth && window.supaDB) {
          const user = await window.supaAuth.getCurrentUser();
          if (user) {
            const { error } = await window.supaDB.updateProfile(user.id, {
              full_name: fullName,
              phone,
              dob,
              school,
              updated_at: new Date().toISOString()
            });
            if (error) throw error;
            window.showToast('Profile updated successfully', 'success');
          }
        } else {
          // Mock update
          const storedUser = JSON.parse((localStorage.getItem('preptrack_user') || localStorage.getItem('ntc_user')) || '{}');
          storedUser.fullName = fullName;
          storedUser.phone = phone;
          localStorage.setItem('preptrack_user', JSON.stringify(storedUser)); localStorage.setItem('ntc_user', JSON.stringify(storedUser));
          window.showToast('Profile updated successfully (Demo)', 'success');
        }
        
        // Update display (safe — fullName is always defined here)
        const displayName = fullName || document.getElementById('profileDisplayEmail').textContent.split('@')[0];
        document.getElementById('profileDisplayName').textContent = displayName;
        const initialsEl = document.getElementById('profileAvatarText') || document.getElementById('profileAvatarInitials');
        if (initialsEl && initialsEl.style.display !== 'none') {
           initialsEl.textContent = (fullName || 'U').substring(0, 2).toUpperCase();
        }
        
        // Update name in navbar if it exists
        const userNames = document.querySelectorAll('.user-name');
        userNames.forEach(el => el.textContent = fullName);
        
      } catch (err) {
        console.error(err);
        window.showToast('Failed to update profile: ' + (err.message || 'Unknown error'), 'error');
      } finally {
        btn.innerHTML = originalText;
        btn.disabled = false;
      }
    });
  }

  // Handle Password Change
  if (passwordForm) {
    passwordForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const currentPassword = document.getElementById('currentPassword').value;
      const newPassword = document.getElementById('newPassword').value;
      const confirmNewPassword = document.getElementById('confirmNewPassword').value;
      
      if (newPassword !== confirmNewPassword) {
        window.showToast('New passwords do not match', 'error');
        return;
      }
      
      if (newPassword.length < 6) {
        window.showToast('Password must be at least 6 characters', 'error');
        return;
      }
      
      const btn = passwordForm.querySelector('button[type="submit"]');
      const originalText = btn.innerHTML;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-color: white; border-top-color: transparent;"></span>';
      btn.disabled = true;
      
      try {
        if (window.supaAuth) {
          const { error } = await window.supabaseClient.auth.updateUser({
            password: newPassword
          });
          
          if (error) throw error;
          window.showToast('Password updated successfully', 'success');
          passwordForm.reset();
        } else {
          // Mock update
          setTimeout(() => {
            window.showToast('Password updated successfully (Demo)', 'success');
            passwordForm.reset();
            btn.innerHTML = originalText;
            btn.disabled = false;
          }, 1000);
          return;
        }
      } catch (err) {
        console.error(err);
        window.showToast(err.message || 'Failed to update password', 'error');
      }
      
      btn.innerHTML = originalText;
      btn.disabled = false;
    });
  }

  // Avatar Upload
  if (avatarUpload) {
    avatarUpload.addEventListener('change', async (e) => {
      if (e.target.files && e.target.files[0]) {
        const file = e.target.files[0];
        const initials = document.getElementById('profileAvatarInitials');
        const avatarContainer = initials;
        
        // Show loading state
        window.showToast('Uploading profile photo...', 'info');
        
        try {
          let newUrl = null;
          
          if (window.supaAuth && window.supaDB && window.supaDB.uploadAvatar) {
            const user = await window.supaAuth.getCurrentUser();
            if (user) {
              const { url, error } = await window.supaDB.uploadAvatar(user.id, file);
              if (error) throw error;
              
              // Update profile in DB
              await window.supaDB.updateProfile(user.id, { avatar_url: url });
              newUrl = url;
            }
          } else {
            // Mock upload
            const reader = new FileReader();
            newUrl = await new Promise((resolve) => {
              reader.onload = (ev) => resolve(ev.target.result);
              reader.readAsDataURL(file);
            });
            const storedUser = JSON.parse((localStorage.getItem('preptrack_user') || localStorage.getItem('ntc_user')) || '{}');
            storedUser.avatar_url = newUrl;
            localStorage.setItem('preptrack_user', JSON.stringify(storedUser)); localStorage.setItem('ntc_user', JSON.stringify(storedUser));
          }
          
          if (newUrl) {
            localStorage.setItem('preptrack_admin_avatar', newUrl);
            localStorage.setItem('preptrack_user_avatar', newUrl);

            // Update profile page avatar
            initials.style.display = 'none';
            avatarContainer.style.backgroundImage = `url('${newUrl}')`;
            avatarContainer.style.backgroundSize = 'cover';
            avatarContainer.style.backgroundPosition = 'center';
            avatarContainer.style.border = '2px solid var(--primary)';
            
            // Update all navbar avatars
            const allAvatars = document.querySelectorAll('.avatar, .user-avatar, #userAvatar');
            allAvatars.forEach(av => {
              if (av !== avatarContainer && !av.closest('.user-dropdown-menu')) {
                if (av.tagName === 'IMG') {
                  av.src = newUrl;
                  av.style.display = 'inline-block';
                } else {
                  av.innerHTML = `<img src="${newUrl}" alt="Profile" style="width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;">`;
                  av.style.background = 'transparent';
                  av.style.border = 'none';
                  av.style.overflow = 'hidden';
                }
              }
            });

            if (window.syncUserAndAdminAvatar) {
              window.syncUserAndAdminAvatar();
            }
            
            window.showToast('Profile photo updated', 'success');
          }
        } catch (err) {
          console.error(err);
          window.showToast('Failed to upload photo', 'error');
        }
      }
    });
  }
  
  // Global function to open Review Modal
  window.openReviewModal = (historyIndex) => {
    const historyStr = (localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results'));
    if (!historyStr) return;
    
    const history = JSON.parse(historyStr);
    const examResult = history[historyIndex];
    if (!examResult || !examResult.reviewData) {
      window.showToast('Detailed review data not available for this exam.', 'error');
      return;
    }
    
    const container = document.getElementById('reviewModalContent');
    let html = '<div class="review-list">';
    const letters = ['A', 'B', 'C', 'D'];
    
    examResult.reviewData.forEach((item, index) => {
      const isCorrect = item.isCorrect;
      const statusClass = isCorrect ? 'correct-q' : 'wrong-q';
      
      let optionsHtml = '';
      item.options.forEach((opt, optIndex) => {
        let optClass = 'review-option';
        let icon = '';
        
        if (optIndex === item.correctAnswer) {
          optClass += ' correct-answer';
          icon = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent); margin-left: auto;"><polyline points="20 6 9 17 4 12"></polyline></svg>';
        } else if (optIndex === item.userAnswer && !isCorrect) {
          optClass += ' wrong-answer';
          icon = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--danger); margin-left: auto;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
        }
        
        optionsHtml += `
          <div class="${optClass}">
            <span style="font-weight: 700; width: 24px;">${letters[optIndex]}.</span> 
            ${opt}
            ${icon}
          </div>
        `;
      });
      
      html += `
        <div class="review-item">
          <div class="review-question-header">
            <div class="review-question-num ${statusClass}">Q${index + 1}</div>
            <div style="font-size: var(--text-xs); color: var(--text-lighter); margin-left: auto;">
              ${isCorrect ? 'Correct +1' : 'Incorrect 0'}
            </div>
          </div>
          <div class="review-question-text">${item.question}</div>
          <div class="review-options">
            ${optionsHtml}
          </div>
        </div>
      `;
    });
    
    html += '</div>';
    container.innerHTML = html;
    
    window.openModal('reviewModal');
  };

  function escapeHtml(text) {
    if (!text) return '';
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }
});
=======
// ============================================
// PREPTRACK - Profile Logic
// Handles profile updates, password changes, stats
// ============================================

document.addEventListener('DOMContentLoaded', () => {
  if (!document.getElementById('profileDisplayName')) return;

  const profileForm = document.getElementById('profileForm');
  const passwordForm = document.getElementById('passwordForm');
  const avatarUpload = document.getElementById('avatarUpload');
  
  const DETAIL_FIELDS = {
    // form field id -> profile column
    profileName: 'full_name', profileIndexNumber: 'index_number', profileProgramme: 'programme',
    profileLevel: 'academic_level', profileTitle: 'title', profileSurname: 'surname',
    profileOtherNames: 'other_names', profileDob: 'dob', profileGender: 'gender',
    profileMarital: 'marital_status', profileCountry: 'country', profilePhone: 'phone',
    profileRegion: 'region', profileAddress: 'address'
  };

  const el = id => document.getElementById(id);
  const formValue = id => (el(id) ? String(el(id).value || '').trim().replace(/\s+/g, ' ') : '');

  // A saved value that is not one of the list options (for example a level an admin typed) is still shown.
  const setField = (id, value) => {
    const input = el(id);
    if (!input) return;
    value = value || '';
    if (input.tagName === 'SELECT' && value && ![...input.options].some(o => o.value === value)) {
      input.add(new Option(value, value));
    }
    input.value = value;
  };

  const formatDob = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return iso || '';
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${parseInt(m[3], 10)} ${months[parseInt(m[2], 10) - 1]} ${m[1]}`;
  };

  // Fills the "My Details" panel from what is in the form.
  const renderDetails = () => {
    const show = (id, value) => { if (el(id)) el(id).textContent = value || '—'; };
    show('_infoName', formValue('profileName'));
    show('_infoIndex', formValue('profileIndexNumber'));
    show('_infoProgramme', formValue('profileProgramme'));
    show('_infoLevel', formValue('profileLevel'));
    show('_infoTitle', formValue('profileTitle'));
    show('_infoSurname', formValue('profileSurname'));
    show('_infoOtherNames', formValue('profileOtherNames'));
    show('_infoDob', formatDob(formValue('profileDob')));
    show('_infoGender', formValue('profileGender'));
    show('_infoMarital', formValue('profileMarital'));
    show('_infoCountry', formValue('profileCountry'));
    show('_infoEmail', formValue('profileEmail'));
    show('_infoPhone', formValue('profilePhone'));
    show('_infoAddress', formValue('profileAddress'));
    show('_infoRegion', formValue('profileRegion'));
  };

  // ── In-place editing of "My Details" ─────────────────────────────
  // The same list switches between view and edit. While editing, the Edit
  // buttons (pencil in the card and "Edit Profile" in Quick Actions) turn into
  // Save buttons; tapping them saves, and Cancel puts back the old values.
  const detailsPanel = el('securityWidget');
  const topEditBtn = el('editDetailsIconBtn');
  const quickEditBtn = el('showProfileFormBtn');
  const topCancelBtn = el('cancelEditBtn');
  let editing = false;
  let snapshot = {};

  const setEditing = (on) => {
    editing = on;
    detailsPanel?.classList.toggle('is-editing', on);
    if (topEditBtn) {
      topEditBtn.classList.toggle('is-save', on);
      topEditBtn.setAttribute('aria-label', on ? 'Save details' : 'Edit details');
      topEditBtn.title = on ? 'Save details' : 'Edit details';
    }
    if (quickEditBtn) {
      quickEditBtn.classList.toggle('is-save', on);
      const label = quickEditBtn.querySelector('.action-label');
      if (label) label.textContent = on ? 'Save Changes' : 'Edit Profile';
    }
    if (topCancelBtn) topCancelBtn.hidden = !on;
    if (on) {
      snapshot = {};
      Object.keys(DETAIL_FIELDS).forEach(id => { if (el(id)) snapshot[id] = el(id).value; });
      detailsPanel?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const first = el('profileName');
      if (first) setTimeout(() => first.focus({ preventScroll: true }), 50);
    }
  };

  const cancelEditing = () => {
    Object.entries(snapshot).forEach(([id, value]) => setField(id, value));
    renderDetails();
    setEditing(false);
  };

  const onEditOrSave = () => {
    if (!editing) { setEditing(true); return; }
    if (profileForm.requestSubmit) profileForm.requestSubmit();
    else profileForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  };

  topEditBtn?.addEventListener('click', onEditOrSave);
  quickEditBtn?.addEventListener('click', onEditOrSave);
  topCancelBtn?.addEventListener('click', cancelEditing);
  el('_cancelProfileForm')?.addEventListener('click', cancelEditing);

  initProfile();

  /**
   * Keep only results for subjects the student selected in "My Courses".
   * If the preferences table can't be read, the list is left unfiltered
   * rather than hiding everything.
   */
  async function filterToSelectedSubjects(history, userId) {
    try {
      const client = window.getSupabaseClient ? window.getSupabaseClient() : window.supabaseClient;
      if (!client || !history || history.length === 0) return history;

      const { data, error } = await client
        .from('student_course_preferences')
        .select('subjects(name)')
        .eq('user_id', userId);
      if (error) {
        console.warn('Could not load selected courses; showing unfiltered history:', error.message);
        return history;
      }

      const norm = v => String(v || '').trim().toLowerCase();
      const selected = new Set(
        (data || []).map(r => norm(r.subjects && r.subjects.name)).filter(Boolean)
      );
      return history.filter(r => selected.has(norm(r.subject)));
    } catch (e) {
      console.warn('Selected-subject filter failed:', e);
      return history;
    }
  }

  async function initProfile() {
    // ── Load exam history from Supabase ────────────────────────────
    let history = [];
    
    if (window.supaAuth && window.supaDB) {
      try {
        const user = await window.supaAuth.getCurrentUser();
        if (user) {
          history = await window.supaDB.getExamHistory(user.id);
          history = await filterToSelectedSubjects(history, user.id);

          const academicEl = document.getElementById('studentAcademicRecordSection');
          if (academicEl && window.PrepTrackAcademicProfile) {
            const accessContext = window.supaAuth.getUserAccessContext
              ? await window.supaAuth.getUserAccessContext()
              : { user, profile: null, role: 'student' };
            const stuObj = accessContext.profile || {
              id: user.id,
              full_name: (user.user_metadata && user.user_metadata.full_name) || user.email,
              email: user.email
            };
            window.PrepTrackAcademicProfile.render(academicEl, {
              student: stuObj,
              accessContext,
              isOwnProfile: true
            });
          }
        }
      } catch(e) {
        console.warn('Could not fetch exam history from Supabase:', e);
      }
    }
    
    // Fallback to localStorage ONLY if Supabase is completely unavailable
    if (!window.supaAuth && (!history || history.length === 0)) {
      try {
        const local = JSON.parse((localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results')) || '[]');
        if (local.length > 0) history = local;
      } catch(e) {}
    }
    
    // ── Stats ───────────────────────────────────────────────────────
    const examsEl = document.getElementById('profileExamsCount');
    if (examsEl) examsEl.textContent = history.length;
    
    if (history.length > 0) {
      const avgScore = Math.round(
        history.reduce((acc, r) => acc + (r.percentage || 0), 0) / history.length
      );
      const avgEl = document.getElementById('profileAvgScore');
      if (avgEl) avgEl.textContent = `${avgScore}%`;
      
      // ── Exam History Table ────────────────────────────────────────
      const historyContainer = document.getElementById('profileExamHistory');
      if (historyContainer) {
        let html = '';
        history.forEach((exam, idx) => {
          const date = new Date(exam.date || exam.created_at).toLocaleDateString('en-GB', {
            day: 'numeric', month: 'short', year: 'numeric'
          });
          const passClass = exam.percentage >= 50 ? 'success' : 'danger';
          const passLabel = exam.percentage >= 50 ? 'PASSED' : 'FAILED';
          
          html += `
            <div style="margin-bottom: var(--space-md); padding: var(--space-md) var(--space-lg); border-left: 4px solid var(--${passClass}); border-radius: 0 var(--radius-md) var(--radius-md) 0; background: var(--surface-hover); display: flex; justify-content: space-between; align-items: center; gap: var(--space-md); flex-wrap: wrap;">
              <div style="flex:1; min-width: 200px;">
                <div style="display:flex; align-items:center; gap: var(--space-sm); margin-bottom: 6px;">
                  <span style="font-size: var(--text-xs); font-weight: 700; padding: 2px 10px; border-radius: 99px; background: var(--${passClass}); color: white;">${passLabel}</span>
                  <h4 style="margin:0; font-size: var(--text-base);">${escapeHtml(exam.title || exam.subject)}</h4>
                </div>
                <div style="font-size: var(--text-xs); color: var(--text-light); display: flex; gap: 16px; flex-wrap: wrap;">
                  <span>${escapeHtml(exam.subject || '—')}</span>
                  <span>${date}</span>
                  <span>Score: <strong>${exam.score}/${exam.total}</strong> (${exam.percentage}%)</span>
                </div>
              </div>
            </div>
          `;
        });
        historyContainer.innerHTML = html;
      }
    } else {
      const avgEl = document.getElementById('profileAvgScore');
      if (avgEl) avgEl.textContent = '—';
      const historyContainer = document.getElementById('profileExamHistory');
      if (historyContainer) {
        historyContainer.innerHTML = `
          <div style="text-align: center; padding: var(--space-xl); color: var(--text-light);">
            <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" style="margin-bottom: 12px; opacity: 0.4;"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/></svg>
            <p style="margin: 0; font-size: var(--text-sm);">No exams yet for your selected courses. Choose your courses under My Courses, and your results will appear here.</p>
          </div>
        `;
      }
    }

    
    let userData = {
      fullName: '',
      email: '',
      phone: '',
      dob: '',
      indexNumber: '',
      avatar_url: null
    };
    
    if (window.supaAuth && window.supaDB) {
      const user = await window.supaAuth.getCurrentUser();
      if (user) {
        if (user.user_metadata && user.user_metadata.avatar_url) {
          userData.avatar_url = user.user_metadata.avatar_url;
        }
        if (user.user_metadata && user.user_metadata.full_name) {
          userData.fullName = user.user_metadata.full_name;
        }
        if (user.user_metadata && user.user_metadata.index_number) {
          userData.indexNumber = user.user_metadata.index_number;
        }
        const profile = await window.supaDB.getProfile(user.id);
        if (profile) {
          userData.fullName = profile.full_name || userData.fullName;
          userData.email = profile.email || user.email;
          userData.phone = profile.phone || '';
          userData.dob = profile.dob || '';
          userData.indexNumber = profile.index_number || '';
          userData.profile = profile;
          userData.avatar_url = profile.avatar_url || userData.avatar_url;
        } else {
          userData.email = user.email;
        }
      }
    } else {
      const storedUser = JSON.parse((localStorage.getItem('preptrack_user') || localStorage.getItem('ntc_user')) || '{}');
      userData.email = storedUser.email || 'student@example.com';
      userData.fullName = storedUser.fullName || '';
      userData.phone = storedUser.phone || '';
    }
    
    // Fill forms
    if (document.getElementById('profileName')) document.getElementById('profileName').value = userData.fullName;
    if (document.getElementById('profileEmail')) document.getElementById('profileEmail').value = userData.email;
    if (document.getElementById('profilePhone')) document.getElementById('profilePhone').value = userData.phone;
    if (document.getElementById('profileDob')) document.getElementById('profileDob').value = userData.dob;
    const saved = userData.profile || {};
    Object.entries(DETAIL_FIELDS).forEach(([id, column]) => {
      if (['profileName', 'profilePhone', 'profileDob', 'profileIndexNumber'].includes(id)) return; // set above
      setField(id, saved[column]);
    });
    if (document.getElementById('profileIndexNumber')) document.getElementById('profileIndexNumber').value = userData.indexNumber;
    renderDetails();
    
    // Display names
    const displayName = userData.fullName || userData.email.split('@')[0];
    document.getElementById('profileDisplayName').textContent = displayName;
    document.getElementById('profileDisplayEmail').textContent = userData.email;
    
    // Display avatar
    const avatarInitials = document.getElementById('profileAvatarInitials');
    const avatarTextSpan = document.getElementById('profileAvatarText') || avatarInitials;
    if (userData.avatar_url) {
      if (avatarTextSpan !== avatarInitials) avatarTextSpan.style.display = 'none';
      avatarInitials.style.backgroundImage = `url(${userData.avatar_url})`;
      avatarInitials.style.backgroundSize = 'cover';
      avatarInitials.style.backgroundPosition = 'center';
      avatarInitials.style.border = '2px solid var(--primary)';
    } else {
      const initText = displayName.substring(0, 2).toUpperCase();
      if (avatarTextSpan !== avatarInitials) {
        avatarTextSpan.textContent = initText;
      } else {
        avatarInitials.textContent = initText;
      }
    }
  }

  // Handle Profile Update
  if (profileForm) {
    profileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const btn = profileForm.querySelector('button[type="submit"]');
      const originalText = btn.innerHTML;
      const saveTriggers = [btn, topEditBtn, quickEditBtn, topCancelBtn].filter(Boolean);
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-color: white; border-top-color: transparent;"></span>';
      saveTriggers.forEach(b => { b.disabled = true; });
      
      const other = formValue('profileOtherNames');
      const surname = formValue('profileSurname');
      // If the name box is empty, build it from the personal details.
      const fullName = formValue('profileName') || [other, surname].filter(Boolean).join(' ');
      const phone = formValue('profilePhone');
      const orNull = id => formValue(id) || null;

      try {
        if (window.supaAuth && window.supaDB) {
          const user = await window.supaAuth.getCurrentUser();
          if (user) {
            const indexNumber = formValue('profileIndexNumber');
            const { error } = await window.supaDB.updateProfile(user.id, {
              full_name: fullName,
              phone: phone || null,
              dob: orNull('profileDob'),
              index_number: indexNumber || null,
              programme: orNull('profileProgramme'),
              academic_level: orNull('profileLevel'),
              title: orNull('profileTitle'),
              surname: surname || null,
              other_names: other || null,
              gender: orNull('profileGender'),
              marital_status: orNull('profileMarital'),
              country: orNull('profileCountry'),
              address: orNull('profileAddress'),
              region: orNull('profileRegion'),
              updated_at: new Date().toISOString()
            });
            if (error) throw error;
            if (indexNumber) {
              // Keep the sign-in metadata in step, as the attendance page does.
              try { await window.getSupabaseClient?.()?.auth?.updateUser({ data: { index_number: indexNumber } }); } catch (_) { /* best effort */ }
            }
            if (el('profileName')) el('profileName').value = fullName;
            window.showToast('Profile updated successfully', 'success');
          }
        } else {
          // Mock update
          const storedUser = JSON.parse((localStorage.getItem('preptrack_user') || localStorage.getItem('ntc_user')) || '{}');
          storedUser.fullName = fullName;
          storedUser.phone = phone;
          localStorage.setItem('preptrack_user', JSON.stringify(storedUser)); localStorage.setItem('ntc_user', JSON.stringify(storedUser));
          window.showToast('Profile updated successfully (Demo)', 'success');
        }
        
        renderDetails();
        setEditing(false); // back to view mode; Save turns back into Edit

        // Update display (safe — fullName is always defined here)
        const displayName = fullName || document.getElementById('profileDisplayEmail').textContent.split('@')[0];
        document.getElementById('profileDisplayName').textContent = displayName;
        const initialsEl = document.getElementById('profileAvatarText') || document.getElementById('profileAvatarInitials');
        if (initialsEl && initialsEl.style.display !== 'none') {
           initialsEl.textContent = (fullName || 'U').substring(0, 2).toUpperCase();
        }
        
        // Update name in navbar if it exists
        const userNames = document.querySelectorAll('.user-name');
        userNames.forEach(el => el.textContent = fullName);
        
      } catch (err) {
        console.error(err);
        window.showToast('Failed to update profile: ' + (err.message || 'Unknown error'), 'error');
      } finally {
        btn.innerHTML = originalText;
        saveTriggers.forEach(b => { b.disabled = false; });
      }
    });
  }

  // Handle Password Change
  if (passwordForm) {
    passwordForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const currentPassword = document.getElementById('currentPassword').value;
      const newPassword = document.getElementById('newPassword').value;
      const confirmNewPassword = document.getElementById('confirmNewPassword').value;
      
      if (newPassword !== confirmNewPassword) {
        window.showToast('New passwords do not match', 'error');
        return;
      }
      
      if (newPassword.length < 6) {
        window.showToast('Password must be at least 6 characters', 'error');
        return;
      }
      
      const btn = passwordForm.querySelector('button[type="submit"]');
      const originalText = btn.innerHTML;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-color: white; border-top-color: transparent;"></span>';
      btn.disabled = true;
      
      try {
        if (window.supaAuth) {
          const { error } = await window.supabaseClient.auth.updateUser({
            password: newPassword
          });
          
          if (error) throw error;
          window.showToast('Password updated successfully', 'success');
          passwordForm.reset();
        } else {
          // Mock update
          setTimeout(() => {
            window.showToast('Password updated successfully (Demo)', 'success');
            passwordForm.reset();
            btn.innerHTML = originalText;
            btn.disabled = false;
          }, 1000);
          return;
        }
      } catch (err) {
        console.error(err);
        window.showToast(err.message || 'Failed to update password', 'error');
      }
      
      btn.innerHTML = originalText;
      btn.disabled = false;
    });
  }

  // Avatar Upload
  if (avatarUpload) {
    avatarUpload.addEventListener('change', async (e) => {
      if (e.target.files && e.target.files[0]) {
        const file = e.target.files[0];
        const initials = document.getElementById('profileAvatarInitials');
        const avatarContainer = initials;
        
        // Show loading state
        window.showToast('Uploading profile photo...', 'info');
        
        try {
          let newUrl = null;
          
          if (window.supaAuth && window.supaDB && window.supaDB.uploadAvatar) {
            const user = await window.supaAuth.getCurrentUser();
            if (user) {
              const { url, error } = await window.supaDB.uploadAvatar(user.id, file);
              if (error) throw error;
              
              // Update profile in DB
              await window.supaDB.updateProfile(user.id, { avatar_url: url });
              newUrl = url;
            }
          } else {
            // Mock upload
            const reader = new FileReader();
            newUrl = await new Promise((resolve) => {
              reader.onload = (ev) => resolve(ev.target.result);
              reader.readAsDataURL(file);
            });
            const storedUser = JSON.parse((localStorage.getItem('preptrack_user') || localStorage.getItem('ntc_user')) || '{}');
            storedUser.avatar_url = newUrl;
            localStorage.setItem('preptrack_user', JSON.stringify(storedUser)); localStorage.setItem('ntc_user', JSON.stringify(storedUser));
          }
          
          if (newUrl) {
            localStorage.setItem('preptrack_admin_avatar', newUrl);
            localStorage.setItem('preptrack_user_avatar', newUrl);

            // Update profile page avatar
            initials.style.display = 'none';
            avatarContainer.style.backgroundImage = `url('${newUrl}')`;
            avatarContainer.style.backgroundSize = 'cover';
            avatarContainer.style.backgroundPosition = 'center';
            avatarContainer.style.border = '2px solid var(--primary)';
            
            // Update all navbar avatars
            const allAvatars = document.querySelectorAll('.avatar, .user-avatar, #userAvatar');
            allAvatars.forEach(av => {
              if (av !== avatarContainer && !av.closest('.user-dropdown-menu')) {
                if (av.tagName === 'IMG') {
                  av.src = newUrl;
                  av.style.display = 'inline-block';
                } else {
                  av.innerHTML = `<img src="${newUrl}" alt="Profile" style="width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;">`;
                  av.style.background = 'transparent';
                  av.style.border = 'none';
                  av.style.overflow = 'hidden';
                }
              }
            });

            if (window.syncUserAndAdminAvatar) {
              window.syncUserAndAdminAvatar();
            }
            
            window.showToast('Profile photo updated', 'success');
          }
        } catch (err) {
          console.error(err);
          window.showToast('Failed to upload photo', 'error');
        }
      }
    });
  }
  
  // Global function to open Review Modal
  window.openReviewModal = (historyIndex) => {
    const historyStr = (localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results'));
    if (!historyStr) return;
    
    const history = JSON.parse(historyStr);
    const examResult = history[historyIndex];
    if (!examResult || !examResult.reviewData) {
      window.showToast('Detailed review data not available for this exam.', 'error');
      return;
    }
    
    const container = document.getElementById('reviewModalContent');
    let html = '<div class="review-list">';
    const letters = ['A', 'B', 'C', 'D'];
    
    examResult.reviewData.forEach((item, index) => {
      const isCorrect = item.isCorrect;
      const statusClass = isCorrect ? 'correct-q' : 'wrong-q';
      
      let optionsHtml = '';
      item.options.forEach((opt, optIndex) => {
        let optClass = 'review-option';
        let icon = '';
        
        if (optIndex === item.correctAnswer) {
          optClass += ' correct-answer';
          icon = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent); margin-left: auto;"><polyline points="20 6 9 17 4 12"></polyline></svg>';
        } else if (optIndex === item.userAnswer && !isCorrect) {
          optClass += ' wrong-answer';
          icon = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--danger); margin-left: auto;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
        }
        
        optionsHtml += `
          <div class="${optClass}">
            <span style="font-weight: 700; width: 24px;">${letters[optIndex]}.</span> 
            ${opt}
            ${icon}
          </div>
        `;
      });
      
      html += `
        <div class="review-item">
          <div class="review-question-header">
            <div class="review-question-num ${statusClass}">Q${index + 1}</div>
            <div style="font-size: var(--text-xs); color: var(--text-lighter); margin-left: auto;">
              ${isCorrect ? 'Correct +1' : 'Incorrect 0'}
            </div>
          </div>
          <div class="review-question-text">${item.question}</div>
          <div class="review-options">
            ${optionsHtml}
          </div>
        </div>
      `;
    });
    
    html += '</div>';
    container.innerHTML = html;
    
    window.openModal('reviewModal');
  };

  function escapeHtml(text) {
    if (!text) return '';
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }
});
>>>>>>> aedbf24 (Add TA feature, PWA icons, and DB migrations)
