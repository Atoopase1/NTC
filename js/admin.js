// ============================================
// PREPTRACK - Admin Logic
// Subjects, Resources & Past Questions (PDF uploads,
// Google Drive links, Media/Text, Drafts, Edit/Replace/Delete)
// ============================================

document.addEventListener('DOMContentLoaded', async () => {

  // Protect route: Quick local check first (for performance), then verify with server
  const quickCheck = localStorage.getItem('preptrack_is_admin') || localStorage.getItem('ntc_is_admin');
  const quickTa = localStorage.getItem('preptrack_is_ta') === 'true' || localStorage.getItem('ntc_is_ta') === 'true';
  if (quickCheck !== 'true' && !quickTa) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  let isScopedTA = false;
  let taUserId = null;
  let taAllowedSubjectNames = new Set();

  if (window.supaAuth && typeof window.supaAuth.getUserAccessContext === 'function') {
    try {
      const accessContext = await window.supaAuth.getUserAccessContext();
      if (!accessContext.user || accessContext.isBlocked || accessContext.isSuspended) {
        window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('login.html') : 'login.html');
        return;
      }
      const taMatCourses = (accessContext.taCourses || []).filter(c => c.can_post_materials);
      if (accessContext.isSuperAdmin || accessContext.isAdmin) {
        isScopedTA = false;
      } else if (accessContext.isTA && taMatCourses.length > 0) {
        isScopedTA = true;
        taUserId = accessContext.effectiveUserId || accessContext.user.id;
        taAllowedSubjectNames = new Set(taMatCourses.map(c => String(c.subject_name || '').trim().toLowerCase()));
        const subjTabBtn = document.querySelector('.admin-tab[data-tab="manage-subjects"]');
        if (subjTabBtn) subjTabBtn.style.display = 'none';
        const lecNames = [...new Set(taMatCourses.map(c => c.lecturer_name).filter(Boolean))];
        const subEl = document.querySelector('.admin-header-title p');
        if (subEl) {
          subEl.textContent = lecNames.length
            ? `TA Materials Manager — Serving ${lecNames.join(', ')} (assigned courses only).`
            : 'TA Materials Manager — Post and manage resources for your granted courses only.';
        }
      } else {
        localStorage.removeItem('preptrack_is_admin');
        localStorage.removeItem('ntc_is_admin');
        window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
        return;
      }
    } catch (e) { console.warn('Access verification error:', e); }
  }

  if (window.pdfjsLib && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  const docsUtil = window.PrepTrackDocs || null;
  const mainEl = document.querySelector('main.dashboard-main');
  const isPastQuestions = !!(mainEl && mainEl.dataset.adminMode === 'past-questions');
  const defaultCategory = isPastQuestions ? 'Past Questions' : 'Lesson Materials';
  const itemLabel = isPastQuestions ? 'Past Question' : 'Lesson';
  const itemLabelLower = isPastQuestions ? 'past question' : 'lesson';
  const itemLabelPlural = isPastQuestions ? 'past questions' : 'lessons';

  const escapeHtml = (str) => String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  // ─── Admin Tabs ─────────────────────────────────────────────────────────────
  const adminTabs = document.querySelectorAll('.admin-tab');
  const tabContents = document.querySelectorAll('.tab-content');

  let editingItem = null; // Full object when editing
  let allLoadedRows = [];

  adminTabs.forEach(btn => {
    btn.addEventListener('click', () => {
      const tabId = btn.getAttribute('data-tab');
      adminTabs.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      const target = document.getElementById(tabId);
      if (target) target.classList.add('active');
    });
  });

  // ─── Subjects ────────────────────────────────────────────────────────────────
  const loadSubjects = async () => {
    let subjects = await window.supaDB.getSubjects();
    subjects = Array.isArray(subjects) ? subjects : [];
    if (isScopedTA) {
      subjects = subjects.filter(s => taAllowedSubjectNames.has(String(s.name || '').trim().toLowerCase()));
    }
    renderSubjectsTable(subjects);
    populateTopicDropdowns(subjects);
  };

  const renderSubjectsTable = (subjects) => {
    const tbody = document.getElementById('subjectsTableBody');
    if (!tbody) return;
    if (!subjects.length) {
      tbody.innerHTML = '<tr><td colspan="2" style="text-align:center;color:var(--text-light);">No subjects yet.</td></tr>';
      return;
    }
    tbody.innerHTML = subjects.map(s => `
      <tr>
        <td><strong>${escapeHtml(s.name)}</strong></td>
        <td>
          <div class="table-actions">
            <button class="btn-icon edit" data-id="${escapeHtml(s.id)}" data-name="${escapeHtml(s.name)}" title="Edit Subject">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>
            </button>
            <button class="btn-icon delete" data-id="${escapeHtml(s.id)}" data-name="${escapeHtml(s.name)}" title="Delete Subject">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.btn-icon.edit').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const oldName = btn.getAttribute('data-name');
        const newName = prompt('Edit Subject Name:', oldName);
        if (newName !== null && newName.trim() !== '' && newName.trim() !== oldName) {
          btn.disabled = true;
          const { error } = await window.supaDB.updateSubject(id, newName.trim());
          if (error) {
            alert('Failed to update subject: ' + error.message);
            btn.disabled = false;
          } else {
            loadSubjects();
            if (window.showToast) window.showToast('Subject updated!', 'success');
          }
        }
      });
    });

    tbody.querySelectorAll('.btn-icon.delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const name = btn.getAttribute('data-name');
        if (!confirm(`Are you sure you want to delete "${name || 'this subject'}"?`)) return;
        btn.disabled = true;
        const { error } = await window.supaDB.deleteSubject(id, name);
        if (error) {
          alert('Failed to delete subject: ' + error.message);
          btn.disabled = false;
        } else {
          loadSubjects();
        }
      });
    });
  };

  const populateTopicDropdowns = (subjects) => {
    ['lessonTopic'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const current = el.value;
      el.innerHTML = '<option value="" disabled selected>Select subject...</option>'
        + subjects.map(s => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)}</option>`).join('');
      if (current) el.value = current;
    });
  };

  const addSubjectForm = document.getElementById('addSubjectForm');
  if (addSubjectForm) {
    addSubjectForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('subjectName');
      const name = input.value.trim();
      if (!name) return;
      const btn = addSubjectForm.querySelector('button[type="submit"]');
      const originalText = btn.textContent;
      btn.textContent = 'Adding...';
      btn.disabled = true;
      try {
        const { error } = await window.supaDB.addSubject(name);
        if (error) throw error;
        input.value = '';
        await loadSubjects();
        if (window.showToast) window.showToast('Subject added!', 'success');
      } catch (err) {
        alert('Failed to add subject: ' + (err.message || 'Unknown error'));
      } finally {
        btn.textContent = originalText;
        btn.disabled = false;
      }
    });
  }

  // ─── Manage Table Helpers ───────────────────────────────────────────────────
  const manageSearchInput = document.getElementById('manageSearchInput');
  const manageCategoryFilter = document.getElementById('manageCategoryFilter');
  const manageStatusFilter = document.getElementById('manageStatusFilter');

  function getSourceDisplay(item) {
    if (item.source_type === 'google_drive') {
      if (item.drive_doc_type === 'doc') return { cls: 'badge-drive', label: 'Google Docs' };
      if (item.drive_doc_type === 'slides') return { cls: 'badge-drive', label: 'Google Slides' };
      return { cls: 'badge-drive', label: 'Drive PDF' };
    }
    if (item.source_type === 'pdf_upload' || item.media_type === 'pdf' || (item.media_url && /\.pdf(\?.*)?$/i.test(item.media_url))) {
      return { cls: 'badge-pdf', label: 'PDF Upload' };
    }
    if (item.media_type === 'video') return { cls: 'badge-video', label: 'Video' };
    if (item.media_type === 'image') return { cls: 'badge-image', label: 'Image' };
    if (item.media_type === 'audio') return { cls: 'badge-audio', label: 'Audio' };
    if (item.source_type === 'link') return { cls: 'badge-doc', label: 'Link' };
    return { cls: 'badge-text', label: 'Text' };
  }

  const loadLessons = async () => {
    const tbody = document.getElementById('lessonsTableBody');
    if (!tbody) return;
    const colSpan = isPastQuestions ? 8 : 7;
    tbody.innerHTML = `<tr><td colspan="${colSpan}" style="text-align:center;color:var(--text-light);">Loading...</td></tr>`;
    const fetcher = isPastQuestions ? window.supaDB.getPastQuestions : window.supaDB.getLessons;
    const { data, error } = await fetcher({ includeDrafts: true });
    if (error || !data) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" style="text-align:center;color:var(--danger);">Failed to load ${itemLabelPlural}.</td></tr>`;
      return;
    }
    allLoadedRows = isScopedTA
      ? data.filter(l => taAllowedSubjectNames.has(String(l.subject || l.topic || '').trim().toLowerCase()))
      : data;
    renderFilteredManageTable();
  };

  function renderFilteredManageTable() {
    const tbody = document.getElementById('lessonsTableBody');
    if (!tbody) return;
    const colSpan = isPastQuestions ? 8 : 7;

    const query = (manageSearchInput?.value || '').trim().toLowerCase();
    const catFilter = manageCategoryFilter?.value || 'all';
    const statusFilter = manageStatusFilter?.value || 'all';

    const filtered = allLoadedRows.filter(item => {
      const matchesCat = catFilter === 'all' || (item.category || defaultCategory) === catFilter;
      const itemStatus = item.status === 'draft' ? 'draft' : 'published';
      const matchesStatus = statusFilter === 'all' || itemStatus === statusFilter;
      const haystack = `${item.subject || ''} ${item.title || ''} ${item.category || ''} ${item.year || ''} ${item.file_name || ''}`.toLowerCase();
      const matchesSearch = !query || haystack.includes(query);
      return matchesCat && matchesStatus && matchesSearch;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" style="text-align:center;color:var(--text-light);">No matching ${itemLabelPlural} found.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(l => {
      const src = getSourceDisplay(l);
      const itemStatus = l.status === 'draft' ? 'draft' : 'published';
      const statusBadge = itemStatus === 'draft'
        ? '<span class="badge-type badge-draft">Draft</span>'
        : '<span class="badge-type badge-published">Published</span>';
      const date = new Date(l.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      const studentPage = (l.category === 'Past Questions' || isPastQuestions) ? 'past-questions.html' : 'resources.html';
      const previewHref = l.source_type === 'google_drive'
        ? (l.embed_url || l.drive_url || l.media_url)
        : (l.media_url || `${studentPage}?post=${encodeURIComponent(l.id)}`);
      const toggleTitle = itemStatus === 'draft' ? 'Publish now' : 'Move to Draft';

      const canModifyRow = !isScopedTA || !taUserId || String(l.created_by || '') === String(taUserId);
      return `
        <tr>
          <td><strong>${escapeHtml(l.subject || '—')}</strong></td>
          <td>
            <div>${escapeHtml(l.title || l.subtopic || '—')}</div>
            ${l.file_name ? `<div style="font-size:11px;color:var(--text-light);">${escapeHtml(l.file_name)}</div>` : ''}
          </td>
          <td>${escapeHtml(l.category || defaultCategory)}</td>
          ${isPastQuestions ? `<td>${escapeHtml(l.year || '—')}</td>` : ''}
          <td><span class="badge-type ${src.cls}">${escapeHtml(src.label)}</span></td>
          <td>${statusBadge}</td>
          <td>${date}</td>
          <td>
            <div class="table-actions">
              ${previewHref ? `<a href="${escapeHtml(previewHref)}" target="_blank" rel="noopener" class="btn-icon" title="Preview"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></a>` : ''}
              ${canModifyRow ? `
              <button class="btn-icon toggle-status" data-id="${escapeHtml(l.id)}" data-status="${itemStatus}" title="${toggleTitle}">
                ${itemStatus === 'draft'
                  ? '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
                  : '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'}
              </button>
              <button class="btn-icon edit-lesson" data-id="${escapeHtml(l.id)}" title="Edit / Replace">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>
              </button>
              <button class="btn-icon delete" data-id="${escapeHtml(l.id)}" title="Delete">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              </button>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.btn-icon.toggle-status').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const currentStatus = btn.getAttribute('data-status');
        const nextStatus = currentStatus === 'draft' ? 'published' : 'draft';
        const rowItem = allLoadedRows.find(l => String(l.id) === String(id));
        if (!rowItem) return;
        btn.disabled = true;
        const updater = (isPastQuestions || rowItem._storage === 'past_questions' || rowItem._storage === 'lessons') && isPastQuestions
          ? window.supaDB.updatePastQuestion
          : window.supaDB.updateLesson;
        const { error } = await updater(id, { status: nextStatus }, rowItem._storage);
        if (error) {
          alert('Failed to update status: ' + error.message);
          btn.disabled = false;
        } else {
          if (window.showToast) window.showToast(nextStatus === 'published' ? 'Resource published!' : 'Moved to Draft.', 'success');
          await loadLessons();
        }
      });
    });

    tbody.querySelectorAll('.btn-icon.edit-lesson').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const item = allLoadedRows.find(l => String(l.id) === String(id));
        if (item) populateEditForm(item);
      });
    });

    tbody.querySelectorAll('.btn-icon.delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm(`Delete this ${itemLabelLower}? This will also remove any uploaded PDF file.`)) return;
        const id = btn.getAttribute('data-id');
        const rowItem = allLoadedRows.find(l => String(l.id) === String(id));
        btn.disabled = true;
        const storageTarget = rowItem && rowItem.source_type !== 'google_drive'
          ? (rowItem.storage_path || rowItem.media_url)
          : null;
        const deleter = isPastQuestions ? window.supaDB.deletePastQuestion : window.supaDB.deleteLesson;
        const { error } = await (isPastQuestions
          ? deleter(id, rowItem && rowItem._storage, storageTarget)
          : deleter(id, storageTarget));
        if (error) {
          alert('Failed: ' + error.message);
          btn.disabled = false;
        } else {
          if (window.showToast) window.showToast(`${itemLabel} deleted.`, 'success');
          await loadLessons();
        }
      });
    });
  }

  manageSearchInput && manageSearchInput.addEventListener('input', renderFilteredManageTable);
  manageCategoryFilter && manageCategoryFilter.addEventListener('change', renderFilteredManageTable);
  manageStatusFilter && manageStatusFilter.addEventListener('change', renderFilteredManageTable);

  // ─── Material Type & Document Source Switchers ──────────────────────────────
  const typePills = document.querySelectorAll('.type-pill');
  const documentSourceSection = document.getElementById('documentSourceSection');
  const fileUploadSection = document.getElementById('fileUploadSection');
  const linkSection = document.getElementById('linkSection');
  const textSection = document.getElementById('textSection');

  const docSourceOptions = document.querySelectorAll('.doc-source-option');
  const pdfUploadPanel = document.getElementById('pdfUploadPanel');
  const driveLinkPanel = document.getElementById('driveLinkPanel');
  const publishStatusEl = document.getElementById('publishStatus');

  let currentMaterialType = 'document';
  let currentDocSource = 'pdf_upload';

  const updateSubmitButtonLabel = () => {
    const btnSubmit = document.getElementById('publishBtn');
    if (!btnSubmit) return;
    const isDraft = publishStatusEl && publishStatusEl.value === 'draft';
    if (editingItem) {
      btnSubmit.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg> ${isDraft ? `Save Draft ${itemLabel}` : `Update ${itemLabel}`}`;
    } else {
      btnSubmit.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg> ${isDraft ? 'Save as Draft' : `Publish ${itemLabel}`}`;
    }
  };

  publishStatusEl && publishStatusEl.addEventListener('change', updateSubmitButtonLabel);

  const switchMaterialType = (type) => {
    currentMaterialType = type;
    typePills.forEach(p => {
      const isMatch = p.getAttribute('data-type') === type;
      p.classList.toggle('active', isMatch);
      const r = p.querySelector('input[type="radio"]');
      if (r && isMatch) r.checked = true;
    });
    if (documentSourceSection) documentSourceSection.style.display = type === 'document' ? '' : 'none';
    if (fileUploadSection) fileUploadSection.style.display = type === 'file' ? '' : 'none';
    if (linkSection) linkSection.style.display = type === 'link' ? '' : 'none';
    if (textSection) textSection.style.display = type === 'text' ? '' : 'none';
  };

  const switchDocSource = (source) => {
    currentDocSource = source;
    docSourceOptions.forEach(opt => {
      const isMatch = opt.getAttribute('data-doc-source') === source;
      opt.classList.toggle('active', isMatch);
      const r = opt.querySelector('input[type="radio"]');
      if (r && isMatch) r.checked = true;
    });
    if (pdfUploadPanel) pdfUploadPanel.style.display = source === 'pdf_upload' ? '' : 'none';
    if (driveLinkPanel) driveLinkPanel.style.display = source === 'google_drive' ? '' : 'none';
  };

  typePills.forEach(pill => {
    pill.addEventListener('click', () => {
      switchMaterialType(pill.getAttribute('data-type'));
    });
  });

  docSourceOptions.forEach(opt => {
    opt.addEventListener('click', () => {
      switchDocSource(opt.getAttribute('data-doc-source'));
    });
  });

  switchMaterialType('document');
  switchDocSource('pdf_upload');

  // ─── Dedicated PDF Upload Controls ──────────────────────────────────────────
  let selectedPdfFile = null;
  const pdfDropZone = document.getElementById('pdfDropZone');
  const pdfFileInput = document.getElementById('pdfFileInput');
  const pdfBrowseBtn = document.getElementById('pdfBrowseBtn');
  const pdfFilePreview = document.getElementById('pdfFilePreview');
  const pdfValidationMsg = document.getElementById('pdfValidationMsg');
  const replacePdfBtn = document.getElementById('replacePdfBtn');
  const removePdfBtn = document.getElementById('removePdfBtn');

  const setBanner = (el, type, text) => {
    if (!el) return;
    if (!text) {
      el.className = 'validation-banner';
      el.textContent = '';
      return;
    }
    el.className = `validation-banner visible ${type}`;
    el.textContent = text;
  };

  const handlePdfSelect = async (file) => {
    setBanner(pdfValidationMsg, '', '');
    if (!file) return;

    if (docsUtil && docsUtil.validatePdfFile) {
      const check = await docsUtil.validatePdfFile(file);
      if (!check.valid) {
        selectedPdfFile = null;
        if (pdfFileInput) pdfFileInput.value = '';
        setBanner(pdfValidationMsg, 'error', check.error);
        return;
      }
    } else if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setBanner(pdfValidationMsg, 'error', 'Only PDF (.pdf) files are supported.');
      return;
    } else if (file.size > 50 * 1024 * 1024) {
      setBanner(pdfValidationMsg, 'error', 'PDF is too large. Maximum file size is 50MB.');
      return;
    }

    selectedPdfFile = file;
    if (pdfDropZone) pdfDropZone.style.display = 'none';
    const nameEl = document.getElementById('pdfFilePreviewName');
    const sizeEl = document.getElementById('pdfFilePreviewSize');
    const sizeStr = docsUtil ? docsUtil.formatFileSize(file.size) : (file.size / (1024 * 1024)).toFixed(1) + ' MB';

    if (nameEl) nameEl.textContent = file.name;
    if (sizeEl) sizeEl.textContent = `${sizeStr} • Checking PDF pages...`;
    if (pdfFilePreview) pdfFilePreview.style.display = 'flex';

    // Try reading page count with PDF.js for admin feedback
    if (window.pdfjsLib) {
      try {
        const objUrl = URL.createObjectURL(file);
        const doc = await pdfjsLib.getDocument(objUrl).promise;
        if (sizeEl) sizeEl.textContent = `${doc.numPages} page${doc.numPages === 1 ? '' : 's'} • ${sizeStr}`;
        setBanner(pdfValidationMsg, 'success', `Valid PDF ready to upload (${doc.numPages} pages, ${sizeStr}).`);
        URL.revokeObjectURL(objUrl);
      } catch (e) {
        if (sizeEl) sizeEl.textContent = sizeStr;
        setBanner(pdfValidationMsg, 'success', `Valid PDF selected (${sizeStr}).`);
      }
    } else {
      if (sizeEl) sizeEl.textContent = sizeStr;
      setBanner(pdfValidationMsg, 'success', `Valid PDF selected (${sizeStr}).`);
    }
  };

  if (pdfDropZone) {
    pdfBrowseBtn && pdfBrowseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pdfFileInput && pdfFileInput.click();
    });
    pdfDropZone.addEventListener('click', () => pdfFileInput && pdfFileInput.click());
    pdfDropZone.addEventListener('dragover', (e) => { e.preventDefault(); pdfDropZone.classList.add('drag-over'); });
    pdfDropZone.addEventListener('dragleave', () => pdfDropZone.classList.remove('drag-over'));
    pdfDropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      pdfDropZone.classList.remove('drag-over');
      const file = e.dataTransfer.files[0];
      if (file) handlePdfSelect(file);
    });

    pdfFileInput && pdfFileInput.addEventListener('change', () => {
      if (pdfFileInput.files[0]) handlePdfSelect(pdfFileInput.files[0]);
    });

    replacePdfBtn && replacePdfBtn.addEventListener('click', () => {
      pdfFileInput && pdfFileInput.click();
    });

    removePdfBtn && removePdfBtn.addEventListener('click', () => {
      selectedPdfFile = null;
      if (pdfFileInput) pdfFileInput.value = '';
      if (pdfFilePreview) pdfFilePreview.style.display = 'none';
      if (pdfDropZone) pdfDropZone.style.display = '';
      setBanner(pdfValidationMsg, '', '');
    });
  }

  // ─── Google Drive Link Verification & Preview ──────────────────────────────
  const driveLinkInput = document.getElementById('driveLinkInput');
  const verifyDriveBtn = document.getElementById('verifyDriveBtn');
  const driveValidationBanner = document.getElementById('driveValidationBanner');
  const driveEmbedPreviewWrap = document.getElementById('driveEmbedPreviewWrap');
  const driveEmbedPreviewLabel = document.getElementById('driveEmbedPreviewLabel');
  const driveEmbedPreviewFrame = document.getElementById('driveEmbedPreviewFrame');
  let verifiedDriveInfo = null;
  let driveVerifyTimer = null;

  const verifyDriveLink = async (showPreview = true) => {
    const raw = (driveLinkInput?.value || '').trim();
    if (!raw) {
      verifiedDriveInfo = null;
      setBanner(driveValidationBanner, '', '');
      if (driveEmbedPreviewWrap) driveEmbedPreviewWrap.style.display = 'none';
      if (driveEmbedPreviewFrame) driveEmbedPreviewFrame.src = 'about:blank';
      return null;
    }

    const parsed = docsUtil ? docsUtil.parseGoogleDriveUrl(raw) : { valid: false, error: 'Document utilities not loaded.' };
    if (!parsed.valid) {
      verifiedDriveInfo = null;
      setBanner(driveValidationBanner, 'error', parsed.error);
      if (driveEmbedPreviewWrap) driveEmbedPreviewWrap.style.display = 'none';
      if (driveEmbedPreviewFrame) driveEmbedPreviewFrame.src = 'about:blank';
      return parsed;
    }

    setBanner(driveValidationBanner, 'warning', `Detected ${parsed.label}. Checking embed preview...`);
    const check = docsUtil && docsUtil.checkDriveEmbeddability
      ? await docsUtil.checkDriveEmbeddability(parsed)
      : { ...parsed, embeddable: true, message: `${parsed.label} ready to embed.` };

    verifiedDriveInfo = check;
    if (check.warning) {
      setBanner(driveValidationBanner, 'warning', check.message);
    } else {
      setBanner(driveValidationBanner, 'success', check.message);
    }

    if (showPreview && driveEmbedPreviewWrap && driveEmbedPreviewFrame) {
      if (driveEmbedPreviewLabel) {
        driveEmbedPreviewLabel.textContent = `${check.label} Preview`;
      }
      if (driveEmbedPreviewFrame.src !== check.embedUrl) {
        driveEmbedPreviewFrame.src = check.embedUrl;
      }
      driveEmbedPreviewWrap.style.display = '';
    }
    return check;
  };

  if (verifyDriveBtn) {
    verifyDriveBtn.addEventListener('click', () => verifyDriveLink(true));
  }
  if (driveLinkInput) {
    driveLinkInput.addEventListener('input', () => {
      clearTimeout(driveVerifyTimer);
      driveVerifyTimer = setTimeout(() => verifyDriveLink(true), 450);
    });
    driveLinkInput.addEventListener('paste', () => {
      setTimeout(() => verifyDriveLink(true), 50);
    });
  }

  // ─── General Media / Other File Drag & Drop ────────────────────────────────
  let selectedFile = null;
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('lessonFile');
  const browseBtn = document.getElementById('browseBtn');
  const filePreview = document.getElementById('filePreview');
  const removeFileBtn = document.getElementById('removeFileBtn');

  const getFileIcon = (type) => {
    const t = String(type || '');
    if (t.startsWith('image/')) return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;
    if (t.startsWith('video/')) return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>`;
    if (t.startsWith('audio/')) return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
  };

  const handleFileSelect = (file) => {
    const maxSize = 50 * 1024 * 1024;
    if (file.size > maxSize) { alert('File is too large. Maximum size is 50MB.'); return; }
    selectedFile = file;
    if (dropZone) dropZone.style.display = 'none';
    const iconEl = document.getElementById('filePreviewIcon');
    const nameEl = document.getElementById('filePreviewName');
    const sizeEl = document.getElementById('filePreviewSize');
    if (iconEl) iconEl.innerHTML = getFileIcon(file.type);
    if (nameEl) nameEl.textContent = file.name;
    if (sizeEl) {
      sizeEl.textContent = file.size > 1024 * 1024
        ? (file.size / (1024 * 1024)).toFixed(1) + ' MB'
        : (file.size / 1024).toFixed(0) + ' KB';
    }
    if (filePreview) filePreview.style.display = 'flex';
  };

  if (dropZone) {
    browseBtn && browseBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fileInput && fileInput.click(); });
    dropZone.addEventListener('click', () => fileInput && fileInput.click());
    dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('drag-over'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const file = e.dataTransfer.files[0];
      if (file) handleFileSelect(file);
    });
    fileInput && fileInput.addEventListener('change', () => {
      if (fileInput.files[0]) handleFileSelect(fileInput.files[0]);
    });
    removeFileBtn && removeFileBtn.addEventListener('click', () => {
      selectedFile = null;
      if (fileInput) fileInput.value = '';
      if (filePreview) filePreview.style.display = 'none';
      dropZone.style.display = '';
    });
  }

  const getMediaType = (file) => {
    if (!file) return 'text';
    if (file.type.startsWith('video/')) return 'video';
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) return 'pdf';
    return 'text';
  };

  // ─── Edit Form Population ───────────────────────────────────────────────────
  function populateEditForm(item) {
    editingItem = item;
    selectedPdfFile = null;
    selectedFile = null;

    const topicSelect = document.getElementById('lessonTopic');
    if (topicSelect && item.subject) {
      if (!topicSelect.querySelector(`option[value="${CSS.escape(item.subject)}"]`)) {
        const opt = document.createElement('option');
        opt.value = item.subject;
        opt.textContent = item.subject;
        topicSelect.appendChild(opt);
      }
      topicSelect.value = item.subject;
    }

    const catSelect = document.getElementById('resourceCategory');
    if (catSelect) {
      const cat = item.category || defaultCategory;
      if (catSelect.querySelector(`option[value="${CSS.escape(cat)}"]`)) {
        catSelect.value = cat;
      }
    }

    const pqYearInput = document.getElementById('pqYear');
    if (pqYearInput) pqYearInput.value = item.year || '';

    const statusSelect = document.getElementById('publishStatus');
    if (statusSelect) statusSelect.value = item.status === 'draft' ? 'draft' : 'published';

    const titleInput = document.getElementById('lessonSubtopic');
    if (titleInput) titleInput.value = item.title || item.subtopic || '';

    const isPdf = item.source_type === 'pdf_upload' || item.media_type === 'pdf' || (item.media_url && /\.pdf(\?.*)?$/i.test(item.media_url));
    const isDrive = item.source_type === 'google_drive' || (item.media_url && /drive\.google\.com|docs\.google\.com/i.test(item.media_url));

    if (isDrive) {
      switchMaterialType('document');
      switchDocSource('google_drive');
      if (driveLinkInput) driveLinkInput.value = item.drive_url || item.media_url || '';
      if (document.getElementById('lessonDescription')) document.getElementById('lessonDescription').value = item.content || '';
      if (document.getElementById('lessonContent')) document.getElementById('lessonContent').value = '';
      verifyDriveLink(true);
    } else if (isPdf && item.media_url) {
      switchMaterialType('document');
      switchDocSource('pdf_upload');
      if (pdfDropZone) pdfDropZone.style.display = 'none';
      const fileName = item.file_name || item.media_url.split('/').pop().split('?')[0] || 'Existing PDF';
      const sizeStr = item.file_size && docsUtil ? `${docsUtil.formatFileSize(item.file_size)} • ` : '';
      document.getElementById('pdfFilePreviewName').textContent = fileName;
      document.getElementById('pdfFilePreviewSize').textContent = `${sizeStr}Uploaded PDF (keep or click Replace PDF)`;
      if (pdfFilePreview) pdfFilePreview.style.display = 'flex';
      setBanner(pdfValidationMsg, '', '');
      if (document.getElementById('lessonDescription')) document.getElementById('lessonDescription').value = item.content || '';
      if (document.getElementById('lessonContent')) document.getElementById('lessonContent').value = '';
    } else if (item.media_url && (item.media_type === 'video' || item.media_type === 'image' || item.media_type === 'audio' || item.source_type === 'file')) {
      if (item.media_type === 'video' && /youtube\.com|youtu\.be|vimeo\.com/i.test(item.media_url)) {
        switchMaterialType('link');
        document.getElementById('lessonLink').value = item.media_url || '';
      } else {
        switchMaterialType('file');
        const fileName = item.file_name || item.media_url.split('/').pop().split('?')[0] || 'Existing File';
        if (dropZone) dropZone.style.display = 'none';
        document.getElementById('filePreviewIcon').innerHTML = getFileIcon(item.mime_type || item.media_type || '');
        document.getElementById('filePreviewName').textContent = fileName;
        document.getElementById('filePreviewSize').textContent = '(Will keep existing file unless changed)';
        if (filePreview) filePreview.style.display = 'flex';
      }
      if (document.getElementById('lessonDescription')) document.getElementById('lessonDescription').value = item.content || '';
      if (document.getElementById('lessonContent')) document.getElementById('lessonContent').value = '';
    } else if (item.source_type === 'link' || item.media_url) {
      switchMaterialType('link');
      document.getElementById('lessonLink').value = item.media_url || '';
      if (document.getElementById('lessonDescription')) document.getElementById('lessonDescription').value = item.content || '';
      if (document.getElementById('lessonContent')) document.getElementById('lessonContent').value = '';
    } else {
      switchMaterialType('text');
      if (document.getElementById('lessonContent')) document.getElementById('lessonContent').value = item.content || '';
      if (document.getElementById('lessonDescription')) document.getElementById('lessonDescription').value = '';
    }

    updateSubmitButtonLabel();
    document.querySelector('[data-tab="add-lesson"]')?.click();
  }

  // ─── Publish / Update Form Submit ───────────────────────────────────────────
  const addLessonForm = document.getElementById('addLessonForm');
  if (addLessonForm) {
    addLessonForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('publishBtn');
      const originalHTML = btn.innerHTML;
      const subject = document.getElementById('lessonTopic')?.value;
      const category = document.getElementById('resourceCategory')?.value || defaultCategory;
      const title = document.getElementById('lessonSubtopic')?.value.trim();
      const year = document.getElementById('pqYear')?.value.trim() || '';
      const status = document.getElementById('publishStatus')?.value === 'draft' ? 'draft' : 'published';
      const description = document.getElementById('lessonDescription')?.value.trim() || '';

      if (!subject || !title) {
        if (window.showToast) window.showToast('Please fill in Subject and Title.', 'error');
        return;
      }

      btn.disabled = true;
      btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="animation:spin 1s linear infinite;margin-right:6px;"><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="4.93" y1="4.93" x2="7.76" y2="7.76"/><line x1="16.24" y1="16.24" x2="19.07" y2="19.07"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/><line x1="4.93" y1="19.07" x2="7.76" y2="16.24"/><line x1="16.24" y1="7.76" x2="19.07" y2="4.93"/></svg> Saving...';

      try {
        let payload = {
          subject,
          title,
          year,
          category,
          status,
          description
        };

        const oldStoragePath = editingItem && editingItem.source_type !== 'google_drive'
          ? (editingItem.storage_path || editingItem.media_url || null)
          : null;

        if (currentMaterialType === 'document') {
          if (currentDocSource === 'pdf_upload') {
            payload.content = description;
            payload.source_type = 'pdf_upload';
            payload.drive_url = null;
            payload.embed_url = null;
            payload.drive_doc_type = null;

            if (selectedPdfFile) {
              if (docsUtil && docsUtil.validatePdfFile) {
                const check = await docsUtil.validatePdfFile(selectedPdfFile);
                if (!check.valid) throw new Error(check.error);
              }
              const progressEl = document.getElementById('pdfUploadProgress');
              const barEl = document.getElementById('pdfUploadBar');
              const pctEl = document.getElementById('pdfUploadPercent');
              if (progressEl) progressEl.style.display = '';

              const uploader = (category === 'Past Questions' || isPastQuestions)
                ? window.supaDB.uploadPastQuestionFile
                : window.supaDB.uploadLessonFile;
              const { url, path, error: uploadError } = await uploader(selectedPdfFile, subject, (pct) => {
                if (barEl) barEl.style.width = pct + '%';
                if (pctEl) pctEl.textContent = pct + '%';
              });

              setTimeout(() => { if (progressEl) progressEl.style.display = 'none'; }, 500);
              if (uploadError) throw uploadError;

              payload.media_url = url;
              payload.storage_path = path;
              payload.media_type = 'pdf';
              payload.file_name = selectedPdfFile.name;
              payload.file_size = selectedPdfFile.size;
              payload.mime_type = 'application/pdf';
              if (oldStoragePath) payload.old_storage_path = oldStoragePath;
            } else if (editingItem && editingItem.media_url && editingItem.source_type !== 'google_drive') {
              payload.media_url = editingItem.media_url;
              payload.storage_path = editingItem.storage_path || null;
              payload.media_type = 'pdf';
              payload.file_name = editingItem.file_name || null;
              payload.file_size = editingItem.file_size || null;
              payload.mime_type = editingItem.mime_type || 'application/pdf';
            } else {
              throw new Error('Please select or drag & drop a PDF file to upload.');
            }
          } else {
            // Google Drive document link
            const rawDriveUrl = (driveLinkInput?.value || '').trim();
            const parsed = docsUtil ? docsUtil.parseGoogleDriveUrl(rawDriveUrl) : null;
            if (!parsed || !parsed.valid) {
              throw new Error((parsed && parsed.error) || 'Please enter a valid Google Drive, Google Docs, or Google Slides URL.');
            }
            payload.content = description;
            payload.source_type = 'google_drive';
            payload.media_type = 'pdf';
            payload.media_url = parsed.originalUrl;
            payload.drive_url = parsed.originalUrl;
            payload.embed_url = parsed.embedUrl;
            payload.drive_doc_type = parsed.driveDocType;
            payload.storage_path = null;
            payload.file_name = null;
            payload.file_size = null;
            payload.mime_type = null;
            if (oldStoragePath) payload.old_storage_path = oldStoragePath;
          }
        } else if (currentMaterialType === 'file') {
          payload.content = description;
          payload.source_type = 'file';
          payload.drive_url = null;
          payload.embed_url = null;
          payload.drive_doc_type = null;

          if (selectedFile) {
            const progressEl = document.getElementById('uploadProgress');
            const barEl = document.getElementById('uploadBar');
            const pctEl = document.getElementById('uploadPercent');
            if (progressEl) progressEl.style.display = '';

            const uploader = (category === 'Past Questions' || isPastQuestions)
              ? window.supaDB.uploadPastQuestionFile
              : window.supaDB.uploadLessonFile;
            const { url, path, error: uploadError } = await uploader(selectedFile, subject, (pct) => {
              if (barEl) barEl.style.width = pct + '%';
              if (pctEl) pctEl.textContent = pct + '%';
            });

            setTimeout(() => { if (progressEl) progressEl.style.display = 'none'; }, 500);
            if (uploadError) throw uploadError;

            payload.media_url = url;
            payload.storage_path = path;
            payload.media_type = getMediaType(selectedFile);
            payload.file_name = selectedFile.name;
            payload.file_size = selectedFile.size;
            payload.mime_type = selectedFile.type || null;
            if (payload.media_type === 'pdf') payload.source_type = 'pdf_upload';
            if (oldStoragePath) payload.old_storage_path = oldStoragePath;
          } else if (editingItem && editingItem.media_url) {
            payload.media_url = editingItem.media_url;
            payload.storage_path = editingItem.storage_path || null;
            payload.media_type = undefined;
          } else {
            throw new Error('Please select a file to upload.');
          }
        } else if (currentMaterialType === 'link') {
          const linkUrl = document.getElementById('lessonLink')?.value.trim();
          if (!linkUrl) throw new Error('Please enter an external URL.');
          payload.content = description;
          payload.media_url = linkUrl;
          payload.storage_path = null;

          const parsedDrive = docsUtil ? docsUtil.parseGoogleDriveUrl(linkUrl) : null;
          if (parsedDrive && parsedDrive.valid) {
            payload.source_type = 'google_drive';
            payload.media_type = 'pdf';
            payload.drive_url = parsedDrive.originalUrl;
            payload.embed_url = parsedDrive.embedUrl;
            payload.drive_doc_type = parsedDrive.driveDocType;
          } else if (/youtube\.com|youtu\.be|vimeo\.com/i.test(linkUrl)) {
            payload.source_type = 'link';
            payload.media_type = 'video';
          } else if (/\.pdf(\?.*)?$/i.test(linkUrl)) {
            payload.source_type = 'link';
            payload.media_type = 'pdf';
          } else {
            payload.source_type = 'link';
            payload.media_type = 'link';
          }
          if (oldStoragePath) payload.old_storage_path = oldStoragePath;
        } else {
          const textBody = document.getElementById('lessonContent')?.value.trim();
          if (!textBody) throw new Error('Please write some text notes.');
          payload.content = textBody;
          payload.media_type = 'text';
          payload.source_type = 'text';
          payload.media_url = null;
          payload.storage_path = null;
          payload.drive_url = null;
          payload.embed_url = null;
          payload.drive_doc_type = null;
          if (oldStoragePath) payload.old_storage_path = oldStoragePath;
        }

        if (editingItem) {
          const usePq = isPastQuestions || editingItem._storage === 'past_questions' || editingItem._storage === 'lessons';
          const updater = (isPastQuestions && usePq) ? window.supaDB.updatePastQuestion : window.supaDB.updateLesson;
          const { error } = await updater(editingItem.id, payload, editingItem._storage);
          if (error) throw error;
          if (window.showToast) window.showToast(`${itemLabel} updated successfully!`, 'success');
        } else {
          const routeToPastQuestions = (category === 'Past Questions');
          const creator = routeToPastQuestions ? window.supaDB.createPastQuestion : window.supaDB.createLesson;
          const { error } = await creator(payload);
          if (error) throw error;
          const msg = status === 'draft'
            ? `${itemLabel} saved as draft.`
            : `${category} published successfully!`;
          if (window.showToast) window.showToast(msg, 'success');
        }

        window.resetLessonForm();
        await loadLessons();
        document.querySelector('[data-tab="manage-lessons"]')?.click();
      } catch (err) {
        console.error(err);
        if (window.showToast) window.showToast(err.message || 'Failed to save resource.', 'error');
      } finally {
        btn.disabled = false;
        if (!editingItem) updateSubmitButtonLabel();
        else btn.innerHTML = originalHTML;
      }
    });
  }

  // ─── Reset Form ─────────────────────────────────────────────────────────────
  window.resetLessonForm = () => {
    addLessonForm && addLessonForm.reset();
    editingItem = null;
    verifiedDriveInfo = null;
    selectedPdfFile = null;
    selectedFile = null;

    const catSelect = document.getElementById('resourceCategory');
    if (catSelect) catSelect.value = defaultCategory;
    const statusSelect = document.getElementById('publishStatus');
    if (statusSelect) statusSelect.value = 'published';

    if (pdfFileInput) pdfFileInput.value = '';
    if (pdfFilePreview) pdfFilePreview.style.display = 'none';
    if (pdfDropZone) pdfDropZone.style.display = '';
    setBanner(pdfValidationMsg, '', '');
    const pdfProgress = document.getElementById('pdfUploadProgress');
    if (pdfProgress) pdfProgress.style.display = 'none';

    if (driveLinkInput) driveLinkInput.value = '';
    setBanner(driveValidationBanner, '', '');
    if (driveEmbedPreviewWrap) driveEmbedPreviewWrap.style.display = 'none';
    if (driveEmbedPreviewFrame) driveEmbedPreviewFrame.src = 'about:blank';

    if (fileInput) fileInput.value = '';
    if (filePreview) filePreview.style.display = 'none';
    if (dropZone) dropZone.style.display = '';
    const progressEl = document.getElementById('uploadProgress');
    if (progressEl) progressEl.style.display = 'none';

    switchMaterialType('document');
    switchDocSource('pdf_upload');
    updateSubmitButtonLabel();
  };

  // ─── Logout ─────────────────────────────────────────────────────────────────
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      if (window.supaAuth) await window.supaAuth.signOut();
    });
  }

  // ─── Init ───────────────────────────────────────────────────────────────────
  await loadSubjects();
  await loadLessons();

  const editParam = new URLSearchParams(window.location.search).get('edit');
  if (editParam) {
    const editBtn = document.querySelector(`.btn-icon.edit-lesson[data-id="${CSS.escape(editParam)}"]`);
    if (editBtn) editBtn.click();
  }
});
