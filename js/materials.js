// Set up PDF.js worker
if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

document.addEventListener('DOMContentLoaded', async () => {
  const materialsGrid = document.getElementById('materialsGrid');
  const searchInput = document.getElementById('searchMaterials');
  const filterBtns = document.querySelectorAll('.filter-btn');
  const subjectFilter = document.getElementById('subjectFilter');
  const categoryFilter = document.getElementById('categoryFilter');
  const yearFilter = document.getElementById('yearFilter');
  const lecturerFilter = document.getElementById('lecturerFilter');
  const mainEl = document.querySelector('main.dashboard-main');
  const isPastQuestions = !!(mainEl && mainEl.dataset.materialsMode === 'past-questions');
  const SAVED_STORAGE_KEY = isPastQuestions ? 'preptrack_saved_past_questions' : 'preptrack_saved_materials';
  const defaultCategory = isPastQuestions ? 'Past Questions' : 'Lesson Materials';
  
  let allMaterials = [];
  let lecturerCtx = null; // set for students on Study Resources (see js/lecturer-selection.js)
  let savedIds = JSON.parse(localStorage.getItem(SAVED_STORAGE_KEY) || '[]');
  
  // Social State
  let allLikes = [];
  let allComments = [];
  let profileMap = {};
  let currentUser = null;
  let currentUserId = null;
  let isAdmin = false;

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function isVideoAutoplayOn() {
    if (window.PrepTrackPrefs && typeof window.PrepTrackPrefs.isVideoAutoplayEnabled === 'function') {
      return window.PrepTrackPrefs.isVideoAutoplayEnabled();
    }
    try {
      const raw = localStorage.getItem('preptrack_accessibility_v1');
      if (!raw) return true;
      const parsed = JSON.parse(raw);
      return parsed.videoAutoplay !== false;
    } catch (e) {
      return true;
    }
  }

  // Viewer Elements
  const modals = {
    image: document.getElementById('modalImage'),
    pdf: document.getElementById('modalPdf'),
    text: document.getElementById('modalText'),
    video: document.getElementById('modalVideo'),
    mediaDetail: document.getElementById('modalMediaDetail')
  };

  let videoReturnPostId = null;

  function closeMediaDetailModal() {
    const modal = modals.mediaDetail;
    if (!modal) return;
    modal.classList.remove('active');
    document.body.classList.remove('iv-modal-open');
    if (window._destroyMdvPanzoom) window._destroyMdvPanzoom();
    const stage = document.getElementById('mdvMediaStage');
    if (stage) stage.innerHTML = '';
    const zoomBar = document.getElementById('mdvZoomToolbar');
    if (zoomBar) zoomBar.style.display = 'none';
  }

  function stopModalVideoPlayback() {
    const container = document.getElementById('videoPlayerContainer');
    const video = document.getElementById('videoPlayer');
    if (video) {
      if (video.tagName === 'IFRAME') {
        video.src = '';
      } else if (typeof video.pause === 'function') {
        video.pause();
        video.removeAttribute('src');
        if (typeof video.load === 'function') video.load();
      }
    }
    if (container) container.innerHTML = '';
  }

  function closeVideoModal({ restoreDetail = false } = {}) {
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    const modal = modals.video || document.getElementById('modalVideo');
    if (modal) modal.classList.remove('active');
    document.body.classList.remove('iv-modal-open');
    stopModalVideoPlayback();
    const returnId = videoReturnPostId;
    videoReturnPostId = null;
    if (restoreDetail && returnId && typeof window.openMediaDetailModal === 'function') {
      window.openMediaDetailModal(returnId);
    }
  }
  
  // Close buttons
  document.querySelectorAll('.close-modal').forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.viewer-modal');
      if (modal && modal.id === 'modalPdf' && window.PrepTrackReader) {
        window.PrepTrackReader.close();
        return;
      }
      if (modal && modal.id === 'modalMediaDetail') {
        closeMediaDetailModal();
        return;
      }
      if (modal && modal.id === 'modalVideo') {
        closeVideoModal({ restoreDetail: false });
        return;
      }
      if (modal) modal.classList.remove('active');
      document.body.classList.remove('iv-modal-open');
      // Reset image panels when closing image viewer
      if (window._resetImagePanels) window._resetImagePanels();
      stopModalVideoPlayback();
    });
  });

  document.getElementById('videoBackBtn')?.addEventListener('click', () => {
    closeVideoModal({ restoreDetail: true });
  });

  // ESC key handler for video and other modals
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const activeModal = document.querySelector('.viewer-modal.active');
      if (activeModal) {
        if (activeModal.id === 'modalPdf' && window.PrepTrackReader) {
          window.PrepTrackReader.close();
          return;
        }
        if (activeModal.id === 'modalMediaDetail') {
          closeMediaDetailModal();
          return;
        }
        if (activeModal.id === 'modalVideo') {
          closeVideoModal({ restoreDetail: false });
          return;
        }
        activeModal.classList.remove('active');
        document.body.classList.remove('iv-modal-open');
        if (window._resetImagePanels) window._resetImagePanels();
        stopModalVideoPlayback();
      }
    }
  });

  async function loadData() {
    materialsGrid.innerHTML = Array(6).fill(`
      <div class="skel-card">
        <div class="skeleton skel-img"></div>
        <div class="skel-body">
          <div class="skeleton skeleton-title"></div>
          <div class="skeleton skeleton-text"></div>
        </div>
      </div>
    `).join('');

    try {
      const loaderFn = isPastQuestions ? window.supaDB && window.supaDB.getPastQuestions : window.supaDB && window.supaDB.getLessons;
      if (window.supaDB && loaderFn) {
        // Fetch current user
        if (window.supaAuth && window.supaAuth.getCurrentUser) {
          currentUser = await window.supaAuth.getCurrentUser();
          currentUserId = currentUser ? currentUser.id : null;
          const permName = isPastQuestions ? 'manage_past_questions' : 'manage_lessons';
          isAdmin = !!(currentUser && (
            currentUser.email === 'atoopase@gmail.com' ||
            (localStorage.getItem('preptrack_is_admin') === 'true' && window.hasAdminPermission && window.hasAdminPermission(permName))
          ));
        }
        
        // Fetch public display names via safe RPC (fail silently)
        try {
          if (window.supaDB && typeof window.supaDB.getPublicDisplayNames === 'function') {
            const profiles = await window.supaDB.getPublicDisplayNames();
            if (Array.isArray(profiles)) {
              profiles.forEach(p => { profileMap[p.id] = p.full_name; });
            }
          }
        } catch(e) { console.warn('Profiles fetch failed:', e); }
        
        // Fetch materials first (critical)
        const res = await loaderFn();
        allMaterials = res.data || [];

        // Students only see resources from their selected lecturers (Study Resources only).
        // Staff accounts, or a database without the lecturer-selection migration, are left unscoped.
        lecturerCtx = null;
        if (!isPastQuestions && window.PrepTrackLecturers) {
          try {
            lecturerCtx = await window.PrepTrackLecturers.load();
            allMaterials = lecturerCtx.filterLessons(allMaterials);
          } catch (lecErr) {
            console.warn('Lecturer scoping skipped:', lecErr);
            lecturerCtx = null;
          }
        }
        
        // Fetch social data (fail silently if tables not yet created)
        try {
          const likesLoader = isPastQuestions ? window.supaDB.getAllPastQuestionLikes : window.supaDB.getAllLessonLikes;
          if (likesLoader) {
            const likesRes = await likesLoader();
            allLikes = likesRes.data || [];
          }
        } catch(e) { console.warn('Likes table not ready yet:', e.message); allLikes = []; }
        
        try {
          const commentsLoader = isPastQuestions ? window.supaDB.getAllPastQuestionComments : window.supaDB.getAllLessonComments;
          if (commentsLoader) {
            const commentsRes = await commentsLoader();
            allComments = commentsRes.data || [];
          }
        } catch(e) { console.warn('Comments table not ready yet:', e.message); allComments = []; }
        
        populateSubjectFilter(allMaterials);
        populateCategoryFilter(allMaterials);
        populateYearFilter(allMaterials);
        populateLecturerFilter();
        if (lecturerCtx && lecturerCtx.active && allMaterials.length === 0) {
          renderLecturerEmptyState();
        } else {
          renderGrid(allMaterials);
        }

        const targetPostId = new URLSearchParams(window.location.search).get('post');
        if (targetPostId) {
          setTimeout(() => {
            const targetEl = document.getElementById(`post-${targetPostId}`);
            if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 200);
        }
      } else {
        throw new Error('Supabase DB not initialized');
      }
    } catch (e) {
      console.error(e);
      materialsGrid.innerHTML = `<div class="empty-state"><p>Failed to load ${isPastQuestions ? 'past questions' : 'materials'}.</p></div>`;
    }
  }

  function populateSubjectFilter(materials) {
    if (!subjectFilter) return;
    const subjects = new Set();
    materials.forEach(m => {
      if (m.subject) {
        subjects.add(m.subject);
      }
    });

    subjectFilter.innerHTML = '<option value="all">All Subjects</option>';
    
    Array.from(subjects).sort().forEach(subject => {
      const option = document.createElement('option');
      option.value = subject;
      option.textContent = subject;
      subjectFilter.appendChild(option);
    });
  }

  function populateCategoryFilter(materials) {
    if (!categoryFilter) return;
    const baseCategories = (window.PrepTrackDocs && window.PrepTrackDocs.RESOURCE_CATEGORIES)
      ? window.PrepTrackDocs.RESOURCE_CATEGORIES.filter(c => c !== 'Past Questions')
      : ['Lesson Materials', 'Lecture Notes', 'Handouts', 'Assignments', 'Reference Materials', 'Other'];
    const cats = new Set(baseCategories);
    materials.forEach(m => {
      if (m.category && m.category !== 'Past Questions') cats.add(m.category);
    });
    const current = categoryFilter.value || 'all';
    categoryFilter.innerHTML = '<option value="all">All Categories</option>';
    Array.from(cats).forEach(cat => {
      const option = document.createElement('option');
      option.value = cat;
      option.textContent = cat;
      categoryFilter.appendChild(option);
    });
    if (Array.from(categoryFilter.options).some(o => o.value === current)) {
      categoryFilter.value = current;
    }
  }

  function populateYearFilter(materials) {
    if (!yearFilter) return;
    const years = new Set();
    materials.forEach(m => {
      if (m.year) {
        years.add(String(m.year).trim());
      }
    });

    yearFilter.innerHTML = '<option value="all">All Years</option>';
    Array.from(years).sort((a, b) => b.localeCompare(a)).forEach(yr => {
      const option = document.createElement('option');
      option.value = yr;
      option.textContent = yr;
      yearFilter.appendChild(option);
    });
  }

  function populateLecturerFilter() {
    if (!lecturerFilter) return;
    if (isPastQuestions || !lecturerCtx || !lecturerCtx.active) {
      lecturerFilter.style.display = 'none';
      return;
    }
    lecturerFilter.innerHTML = '<option value="all">All My Lecturers</option>';
    lecturerCtx.selectedLecturers.forEach(l => {
      const option = document.createElement('option');
      option.value = l.id;
      option.textContent = l.name;
      lecturerFilter.appendChild(option);
    });
    lecturerFilter.disabled = lecturerCtx.selectedLecturers.length === 0;
    lecturerFilter.style.display = '';
  }

  function renderLecturerEmptyState() {
    const noneChosen = lecturerCtx.selectedIds.size === 0;
    materialsGrid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <p style="font-weight:600; margin-bottom:6px;">${noneChosen ? 'Choose your lecturers to see study resources' : 'No resources from your selected lecturers yet'}</p>
        <p style="color:var(--text-light); margin:0 0 16px;">${noneChosen
          ? 'Study resources are shown from the lecturers you select on your dashboard.'
          : 'Check back soon, or change who you follow on your dashboard.'}</p>
        <a href="dashboard.html#my-lecturers" class="btn btn-primary">${noneChosen ? 'Choose lecturers' : 'Manage my lecturers'}</a>
      </div>`;
  }

  function getWordCount(str) {
    return str ? str.split(/\s+/).length : 0;
  }

  function estimateReadTime(wordCount) {
    const mins = Math.max(1, Math.ceil(wordCount / 200));
    return `${mins} min read`;
  }
  
  function getYouTubeId(url) {
    if (!url) return null;
    const regExp = /^.*((youtu.be\/)|(v\/)|(\/u\/\w\/)|(embed\/)|(watch\?)|(shorts\/)|(live\/))\??v?=?([^#&?]*).*/;
    const match = url.match(regExp);
    return (match && match[9] && match[9].length === 11) ? match[9] : null;
  }

  function isDirectVideo(url) {
    if (!url) return false;
    const lower = url.toLowerCase().split('?')[0];
    return /\.(mp4|webm|ogg|mov|avi|mkv)$/.test(lower);
  }

  function getYouTubeEmbedUrl(videoId) {
    const safeId = encodeURIComponent(videoId);
    return `https://www.youtube.com/embed/${safeId}?autoplay=1&loop=1&playlist=${safeId}&playsinline=1&rel=0&modestbranding=1&enablejsapi=1`;
  }

  function configureLoopingVideo(videoEl) {
    videoEl.controls = true;
    videoEl.autoplay = true;
    videoEl.loop = true;
    videoEl.playsInline = true;
    videoEl.addEventListener('ended', () => {
      videoEl.currentTime = 0;
      videoEl.play().catch(() => {});
    });
    const tryPlay = () => {
      const p = videoEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          videoEl.muted = true;
          videoEl.play().catch(() => {});
        });
      }
    };
    if (videoEl.readyState >= 2) tryPlay();
    else videoEl.addEventListener('loadeddata', tryPlay, { once: true });
  }

  window.handleVideoCardClick = (postId) => {
    if (window.innerWidth >= 768 && modals.mediaDetail && typeof window.openMediaDetailModal === 'function') {
      window.openMediaDetailModal(postId);
      return;
    }
    const d = (window._videoUrlMap && window._videoUrlMap[postId])
      || allMaterials.find(m => String(m.id) === String(postId));
    if (d) openVideoModal(d);
  };

  function classifyMaterialType(item) {
    if (!item) return { type: 'text', isDriveDoc: false };
    const isDriveDoc = item.source_type === 'google_drive' ||
      !!(item.drive_url && /drive\.google\.com|docs\.google\.com/i.test(item.drive_url)) ||
      !!(item.media_url && /drive\.google\.com|docs\.google\.com/i.test(item.media_url));
    let type = (item.media_type || 'text').toLowerCase();
    if (isDriveDoc) {
      type = 'pdf';
    } else if (type === 'text' && item.media_url) {
      if (item.media_url.match(/\.(jpeg|jpg|gif|png|webp|svg|bmp)(\?.*)?$/i)) {
        type = 'image';
      } else if (item.media_url.match(/\.pdf(\?.*)?$/i)) {
        type = 'pdf';
      }
    }
    return { type, isDriveDoc };
  }

  function renderPostDescriptionHtml(item, isArticle = false) {
    const raw = (item.content || item.description || '').trim();
    if (!raw) return '';
    return `
      <div class="post-caption-row mat-doc-desc-row" onclick="event.stopPropagation()">
        <div class="post-desc-toolbar">
          <span class="post-desc-label">${isArticle ? 'Notes' : 'Description'}</span>
          <div class="post-desc-font-controls" role="group" aria-label="Adjust description text size">
            <button type="button" class="post-desc-font-btn post-desc-font-dec" onclick="event.stopPropagation(); window.adjustPostDescFont(-2)" title="Decrease text size" aria-label="Decrease description text size">A-</button>
            <button type="button" class="post-desc-font-btn post-desc-font-inc" onclick="event.stopPropagation(); window.adjustPostDescFont(2)" title="Increase text size" aria-label="Increase description text size">A+</button>
          </div>
        </div>
        <div class="post-caption-text" id="caption-${item.id}">${escapeHtml(raw)}</div>
        <button type="button" class="post-more-btn" id="readmore-${item.id}" onclick="event.stopPropagation(); window.toggleDocCaption('${item.id}')" style="display:none;">More</button>
      </div>
    `;
  }

  function renderGrid(items) {
    if (items.length === 0) {
      materialsGrid.innerHTML = `<div class="empty-state"><p>No ${isPastQuestions ? 'past questions' : 'materials'} found.</p></div>`;
      return;
    }

    // Build safe lookup maps for materials & video URLs
    window._videoUrlMap = window._videoUrlMap || {};
    window._materialItemMap = window._materialItemMap || {};

    materialsGrid.innerHTML = items.map(item => {
      window._materialItemMap[item.id] = item;
      const isSaved = savedIds.includes(item.id);
      const bookmarkClass = isSaved ? 'saved' : '';
      const bookmarkIcon = isSaved ? 
        `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>` : 
        `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>`;

      let cardHtml = '';
      const isDriveDoc = item.source_type === 'google_drive' ||
        !!(item.drive_url && /drive\.google\.com|docs\.google\.com/i.test(item.drive_url)) ||
        !!(item.media_url && /drive\.google\.com|docs\.google\.com/i.test(item.media_url));
      let type = (item.media_type || 'text').toLowerCase();
      
      // Auto-detect images, PDFs, or Google Drive links stored in DB
      if (isDriveDoc) {
        type = 'pdf';
      } else if (type === 'text' && item.media_url) {
        if (item.media_url.match(/\.(jpeg|jpg|gif|png|webp|svg|bmp)(\?.*)?$/i)) {
          type = 'image';
        } else if (item.media_url.match(/\.pdf(\?.*)?$/i)) {
          type = 'pdf';
        }
      }
      const itemCategory = item.category || defaultCategory;
      const categoryBadgeHtml = itemCategory ? `<span class="mat-category-pill">${itemCategory}</span>` : '';
      const yearBadgeHtml = item.year ? `<span class="mat-meta-item" style="background:var(--primary-ghost);color:var(--primary);padding:2px 8px;border-radius:99px;font-weight:700;">${item.year}</span>` : '';
      
      // Bookmark button HTML
      const btnHtml = `<button class="mat-bookmark ${bookmarkClass}" data-id="${item.id}" onclick="event.stopPropagation(); toggleSave('${item.id}')">${bookmarkIcon}</button>`;

      const likes = allLikes.filter(l => l.lesson_id === item.id);
      const hasLiked = currentUserId && likes.some(l => l.user_id === currentUserId);
      const commentsCount = allComments.filter(c => c.lesson_id === item.id).length;
      
      const actionsHtml = `
              <div class="post-actions">
                <button class="post-action-btn like-btn ${hasLiked ? 'liked' : ''}" onclick="event.stopPropagation(); window.togglePostLike('${item.id}')">
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="${hasLiked ? '#00BDFD' : 'none'}" stroke="${hasLiked ? '#00BDFD' : '#718096'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>
                  <span id="like-count-${item.id}">${likes.length}</span>
                </button>
                <button class="post-action-btn comment-btn" onclick="event.stopPropagation(); window.toggleComments('${item.id}')">
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#718096" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
                  <span id="comment-count-${item.id}">${commentsCount}</span>
                </button>
                <button class="post-action-btn share-btn" onclick="event.stopPropagation(); window.sharePost('${item.id}')">
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#718096" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>
                  <span class="share-label">Share</span>
                </button>
                ${(item.media_url && !isDriveDoc) ? `
                <button class="post-action-btn download-btn" onclick="event.stopPropagation(); window.downloadMedia('${item.media_url}', '${(item.title || 'download').replace(/'/g, "\\'")}')" title="Download">
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#718096" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                </button>
                ` : ''}
                ${isAdmin ? `
                <button class="post-action-btn admin-btn edit-btn" onclick="event.stopPropagation(); window.editPost('${item.id}')" title="Edit">
                  <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#3182ce" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                </button>
                <button class="post-action-btn admin-btn delete-btn" onclick="event.stopPropagation(); window.deletePost('${item.id}')" title="Delete">
                  <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#e53e3e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                </button>
                ` : ''}
              </div>
              
              <div class="post-comments-section" id="comments-section-${item.id}" style="display:none;" onclick="event.stopPropagation()">
                <div class="comments-list" id="comments-list-${item.id}"></div>
                <div class="comment-input-wrapper">
                  <input type="text" id="comment-input-${item.id}" class="comment-input" placeholder="Write a comment..." onkeypress="if(event.key==='Enter') window.submitComment('${item.id}')">
                  <button class="comment-submit-btn" onclick="window.submitComment('${item.id}')">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
                  </button>
                </div>
              </div>
      `;

      if (type === 'image') {
        cardHtml = `
          <div class="mat-card feed-item social-post" id="post-${item.id}" onclick="openImage('${item.id}')">
            ${btnHtml}
            <div class="post-image-wrapper">
              <img class="post-img" src="${item.media_url}" alt="${escapeHtml(item.title || item.subtopic)}" loading="lazy">
            </div>
            <div class="post-content-wrapper">
              <h3 class="post-title">${escapeHtml(item.title || item.subtopic)}</h3>
              ${(item.subject || item.year || itemCategory) ? `<div class="mat-meta-row" style="margin-bottom:6px;flex-wrap:wrap;">${item.subject ? `<span class="mat-meta-item">${escapeHtml(item.subject)}</span>` : ''}${categoryBadgeHtml}${yearBadgeHtml}</div>` : ''}
              ${renderPostDescriptionHtml(item)}
              ${actionsHtml}
            </div>
          </div>
        `;
      }
      else if (type === 'video') {
        const ytId = getYouTubeId(item.media_url);
        const directVid = !ytId && isDirectVideo(item.media_url);
        const thumb = ytId ? `https://img.youtube.com/vi/${ytId}/maxresdefault.jpg` : 'https://images.unsplash.com/photo-1611162617474-5b21e879e113?w=800&q=80';
        const caption = (item.content || item.description || '').trim();
        // Store item safely in map — avoids apostrophe/special char issues in onclick
        window._videoUrlMap[item.id] = item;

        const mediaInner = directVid
          ? `
              <video class="feed-autoplay-video" data-video-post="${item.id}" src="${escapeHtml(item.media_url)}" muted playsinline loop preload="metadata"></video>
              <div class="mat-play-btn feed-play-overlay" style="position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); z-index:10; width:48px; height:48px; background:rgba(0,0,0,0.45); backdrop-filter:blur(4px); border-radius:50%; display:flex; align-items:center; justify-content:center; color:white; pointer-events:none;">
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" style="margin-left:4px;"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
              </div>
              <div class="feed-video-controls" onclick="event.stopPropagation()">
                <button type="button" class="feed-video-ctrl-btn" title="Mute / Unmute" aria-label="Toggle sound" onclick="window.toggleFeedVideoMute('${item.id}', this)">
                  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>
                </button>
              </div>
            `
          : `
              <div class="mat-play-btn" style="position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); z-index:10; width:48px; height:48px; background:rgba(255,255,255,0.2); backdrop-filter:blur(4px); border-radius:50%; display:flex; align-items:center; justify-content:center; color:white;">
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" style="margin-left:4px;"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
              </div>
              <div class="post-img" style="position:absolute; inset:0; background-image: url('${thumb}'); background-size:cover; background-position:center;"></div>
              <div style="position:absolute; inset:0; background:rgba(0,0,0,0.2); z-index:5; pointer-events:none;"></div>
              ${ytId ? `<div class="feed-yt-mount" data-yt-id="${escapeHtml(ytId)}" data-video-post="${item.id}" style="display:none;"></div>` : ''}
            `;
        
        cardHtml = `
          <div class="mat-card feed-item social-post" id="post-${item.id}" data-video-id="${item.id}" data-autoplay-kind="${directVid ? 'direct' : (ytId ? 'youtube' : '')}" onclick="(function(el){var c=el.closest('[data-video-id]');if(c&&window.handleVideoCardClick)window.handleVideoCardClick(c.dataset.videoId);})(this)">
            ${btnHtml}
            <div class="feed-media-wrap post-image-wrapper">
              <div class="mat-badge-top" style="position:absolute; top:12px; left:12px; z-index:12; background:rgba(0,0,0,0.6); padding:4px 8px; border-radius:4px; color:white; font-size:0.75rem; font-weight:600; display:flex; align-items:center; gap:4px; backdrop-filter:blur(4px);">
                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg> Video
              </div>
              ${mediaInner}
            </div>
            <div class="feed-content-wrap post-content-wrapper">
              <h3 class="feed-title post-title">${escapeHtml(item.title || item.subtopic)}</h3>
              <div class="mat-meta-row" style="margin-bottom:8px;flex-wrap:wrap;">
                <span class="mat-meta-item">${escapeHtml(item.subject || 'Resource')}</span>
                ${categoryBadgeHtml}
                ${yearBadgeHtml}
              </div>
              ${renderPostDescriptionHtml(item)}
              ${actionsHtml}
            </div>
          </div>
        `;
      }
      else if (type === 'pdf' || type === 'document') {
        const parsedDrive = isDriveDoc && window.PrepTrackDocs
          ? window.PrepTrackDocs.parseGoogleDriveUrl(item.drive_url || item.media_url || '')
          : null;
        const driveDocType = item.drive_doc_type || (parsedDrive && parsedDrive.driveDocType) || 'pdf';
        const driveLabel = driveDocType === 'doc' ? 'Google Docs' : driveDocType === 'slides' ? 'Google Slides' : 'Drive PDF';
        const driveThumb = parsedDrive && parsedDrive.thumbnailUrl ? parsedDrive.thumbnailUrl : null;
        const docDescription = (item.content || item.description || '').trim();

        const previewHtml = isDriveDoc
          ? `
            <div class="mat-pdf-preview mat-drive-preview" style="padding-top:0;">
              <div class="mat-drive-preview-badge">
                <span class="mat-drive-type-chip">${driveLabel}</span>
                ${driveThumb ? `<img class="mat-drive-thumb" src="${driveThumb}" alt="${escapeHtml(item.title || 'Document preview')}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'">` : ''}
                <div style="color:var(--primary);opacity:0.85;">
                  <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
                </div>
                <span style="font-size:12px;font-weight:600;color:var(--text-light);">Open in PrepTrack Reader</span>
              </div>
            </div>
          `
          : `
            <div class="mat-pdf-preview" data-pdf="${item.media_url}">
              <canvas class="mat-pdf-canvas"></canvas>
            </div>
          `;

        cardHtml = `
          <div class="mat-card mat-pdf-card social-post" id="post-${item.id}" onclick="openDocumentById('${item.id}')">
            ${btnHtml}
            ${previewHtml}
            <div class="mat-pdf-info post-content-wrapper">
              <h3 class="mat-pdf-title post-title">${escapeHtml(item.title || item.subtopic)}</h3>
              <div class="mat-meta-row" style="flex-wrap:wrap;">
                <span class="mat-meta-item"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg> ${isDriveDoc ? driveLabel : 'PDF'}</span>
                ${!isDriveDoc ? '<span class="mat-meta-item page-count-span">...</span>' : ''}
                ${item.subject ? `<span class="mat-meta-item">${escapeHtml(item.subject)}</span>` : ''}
                ${categoryBadgeHtml}
                ${yearBadgeHtml}
              </div>
              ${renderPostDescriptionHtml(item)}
              ${actionsHtml}
            </div>
          </div>
        `;
      }
      else {
        // Text / Article
        const content = item.content || item.description || '';
        const readTime = estimateReadTime(getWordCount(content));
        
        cardHtml = `
          <div class="mat-card mat-text-card social-post" id="post-${item.id}" onclick="openText('${item.id}')">
            ${btnHtml}
            <div class="post-content-wrapper">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:var(--space-md);">
                <div class="mat-text-badge" style="margin-bottom:0;"><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg> Article</div>
                ${categoryBadgeHtml}
              </div>
              <h3 class="mat-text-title post-title">${escapeHtml(item.title || item.subtopic)}</h3>
              ${renderPostDescriptionHtml(item, true)}
              <div class="mat-text-footer">
                <div class="mat-meta-row" style="flex-wrap:wrap;">
                  <span>${readTime}</span>
                  <span>•</span>
                  <span>${item.subject || 'General'}</span>
                  ${yearBadgeHtml}
                </div>
              </div>
              ${actionsHtml}
            </div>
          </div>
        `;
      }

      return cardHtml; // Always return inside the map callback
    }).join('');

    // Trigger PDF rendering
    setTimeout(renderPdfThumbnails, 100);
    // Sync description font sizes & check overflow for "More" buttons
    syncPostDescFontButtons();
    setTimeout(checkCaptions, 150);
    // Attach scroll-based video autoplay observer
    setupFeedVideoAutoplay();
  }

  let feedVideoObserver = null;
  let activeAutoplayCard = null;

  function playFeedVideoCard(card) {
    if (!card || !isVideoAutoplayOn()) return;
    const kind = card.dataset.autoplayKind;
    if (kind === 'direct') {
      const vid = card.querySelector('video.feed-autoplay-video');
      const overlay = card.querySelector('.feed-play-overlay');
      if (vid) {
        vid.loop = true;
        if (!vid.dataset.loopBound) {
          vid.dataset.loopBound = '1';
          vid.addEventListener('ended', () => {
            if (activeAutoplayCard === card && isVideoAutoplayOn()) {
              vid.currentTime = 0;
              vid.play().catch(() => {});
            }
          });
        }
        if (vid.paused) {
          vid.play().then(() => {
            if (overlay) overlay.style.display = 'none';
          }).catch(() => {
            if (overlay) overlay.style.display = 'flex';
          });
        } else if (overlay) {
          overlay.style.display = 'none';
        }
      }
    } else if (kind === 'youtube') {
      const ytMount = card.querySelector('.feed-yt-mount');
      const ytId = ytMount && ytMount.dataset.ytId;
      if (ytMount && ytId && !ytMount.innerHTML) {
        const safeId = encodeURIComponent(ytId);
        ytMount.style.display = 'block';
        ytMount.innerHTML = `<iframe src="https://www.youtube.com/embed/${safeId}?autoplay=1&mute=1&loop=1&playlist=${safeId}&playsinline=1&rel=0&modestbranding=1&enablejsapi=1" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen title="Video preview"></iframe>`;
      }
    }
  }

  function pauseFeedVideoCard(card) {
    if (!card) return;
    if (activeAutoplayCard === card) activeAutoplayCard = null;
    const vid = card.querySelector('video.feed-autoplay-video');
    if (vid) {
      try { vid.pause(); } catch (e) {}
      const overlay = card.querySelector('.feed-play-overlay');
      if (overlay) overlay.style.display = 'flex';
    }
    const ytMount = card.querySelector('.feed-yt-mount');
    if (ytMount && ytMount.innerHTML) {
      ytMount.innerHTML = '';
      ytMount.style.display = 'none';
    }
  }

  function pauseAllFeedVideos(exceptCard = null) {
    document.querySelectorAll('.social-post[data-autoplay-kind]').forEach(card => {
      if (card !== exceptCard) pauseFeedVideoCard(card);
    });
  }

  function setupFeedVideoAutoplay() {
    if (feedVideoObserver) {
      feedVideoObserver.disconnect();
      feedVideoObserver = null;
    }
    activeAutoplayCard = null;
    if (!isVideoAutoplayOn()) {
      pauseAllFeedVideos();
      return;
    }

    const videoCards = Array.from(document.querySelectorAll('.social-post[data-autoplay-kind="direct"], .social-post[data-autoplay-kind="youtube"]'));
    if (!videoCards.length || typeof IntersectionObserver !== 'function') return;

    const visibleRatios = new Map();

    feedVideoObserver = new IntersectionObserver((entries) => {
      if (!isVideoAutoplayOn()) return;
      entries.forEach(entry => {
        const card = entry.target;
        const ratio = entry.isIntersecting ? entry.intersectionRatio : 0;
        visibleRatios.set(card, ratio);
        if (ratio < 0.15) {
          pauseFeedVideoCard(card);
        }
      });

      // Keep playing the current active video until scrolled past (< 0.2),
      // unless another video becomes clearly dominant in the viewport.
      const activeRatio = activeAutoplayCard ? (visibleRatios.get(activeAutoplayCard) || 0) : 0;
      let bestCard = null;
      let bestRatio = 0;
      visibleRatios.forEach((r, c) => {
        if (r > bestRatio) {
          bestRatio = r;
          bestCard = c;
        }
      });

      if (activeAutoplayCard && activeRatio >= 0.2) {
        if (bestCard && bestCard !== activeAutoplayCard && bestRatio >= 0.55 && bestRatio > activeRatio + 0.15) {
          pauseAllFeedVideos(bestCard);
          activeAutoplayCard = bestCard;
          playFeedVideoCard(bestCard);
        } else {
          playFeedVideoCard(activeAutoplayCard);
        }
      } else if (bestCard && bestRatio >= 0.4) {
        pauseAllFeedVideos(bestCard);
        activeAutoplayCard = bestCard;
        playFeedVideoCard(bestCard);
      }
    }, { threshold: [0, 0.15, 0.35, 0.5, 0.75] });

    videoCards.forEach(card => feedVideoObserver.observe(card));
  }

  window.addEventListener('preptrack:prefs-changed', () => {
    setupFeedVideoAutoplay();
  });

  window.toggleFeedVideoMute = (postId, btn) => {
    const card = document.getElementById(`post-${postId}`);
    const vid = card && card.querySelector('video.feed-autoplay-video');
    if (!vid) return;
    vid.muted = !vid.muted;
    if (!vid.muted && vid.paused) vid.play().catch(() => {});
    if (btn) {
      btn.innerHTML = vid.muted
        ? '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>';
    }
  };

  window.toggleDocCaption = (postId) => {
    const item = (window._materialItemMap && window._materialItemMap[postId]) || allMaterials.find(m => String(m.id) === String(postId));
    const hasMedia = item && (item.media_url || item.drive_url || classifyMaterialType(item).type !== 'text');
    if (window.innerWidth >= 768 && hasMedia && document.getElementById('modalMediaDetail')) {
      window.openMediaDetailModal(postId);
      return;
    }
    const captionEl = document.getElementById(`caption-${postId}`);
    const btn = document.getElementById(`readmore-${postId}`);
    if (!captionEl) return;
    const isExpanded = captionEl.classList.toggle('expanded');
    if (btn) btn.textContent = isExpanded ? 'Less' : 'More';
  };

  // --- PDF Thumbnail Rendering ---
  async function renderPdfThumbnails() {
    if (!window.pdfjsLib) return;
    const previews = document.querySelectorAll('.mat-pdf-preview');
    
    for (const preview of previews) {
      const url = preview.getAttribute('data-pdf');
      const canvas = preview.querySelector('.mat-pdf-canvas');
      const countSpan = preview.parentElement.querySelector('.page-count-span');
      
      if (!url || !canvas) continue;
      
      try {
        const loadingTask = pdfjsLib.getDocument(url);
        const pdf = await loadingTask.promise;
        
        if (countSpan) countSpan.textContent = `${pdf.numPages} Pages`;

        const page = await pdf.getPage(1);
        const scale = 0.5; // thumbnail scale
        const viewport = page.getViewport({scale: scale});
        
        const context = canvas.getContext('2d');
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        
        await page.render({
          canvasContext: context,
          viewport: viewport
        }).promise;
      } catch (err) {
        console.warn('PDF Render failed:', err);
        // Fallback styling
        canvas.style.display = 'none';
        preview.innerHTML = `<div style="font-size:40px; color:#cbd5e1;"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg></div>`;
      }
    }
  }

  // --- Global Viewer Functions ---
  let panzoomInstance = null;
  
  // Gallery State
  let currentImageGallery = [];
  let currentImageIndex = -1;

  function isImageMaterial(item) {
    if (!item) return false;
    const isDrive = item.source_type === 'google_drive' ||
      !!(item.drive_url && /drive\.google\.com|docs\.google\.com/i.test(item.drive_url)) ||
      !!(item.media_url && /drive\.google\.com|docs\.google\.com/i.test(item.media_url));
    if (isDrive) return false;
    const mt = (item.media_type || '').toLowerCase();
    if (mt === 'image') return true;
    if ((!mt || mt === 'text') && item.media_url) {
      return /\.(jpeg|jpg|gif|png|webp|svg|bmp)(\?.*)?$/i.test(item.media_url);
    }
    return false;
  }

  window.openImage = (id) => {
    // Determine the current gallery (all visible image posts)
    const galleryItems = Array.from(materialsGrid.querySelectorAll('.social-post')).map(card => {
      const btn = card.querySelector('.mat-bookmark');
      const matId = btn && btn.getAttribute('data-id');
      return matId ? allMaterials.find(m => m.id === matId) : null;
    }).filter(isImageMaterial);
    
    // Fallback if not found in grid
    if (galleryItems.length === 0) {
      const item = allMaterials.find(m => m.id === id);
      if (item) galleryItems.push(item);
    }
    
    currentImageGallery = galleryItems;
    currentImageIndex = currentImageGallery.findIndex(m => m.id === id);
    
    if (currentImageIndex === -1) return;
    
    if (window._resetImagePanels) window._resetImagePanels();
    renderImageModal();
    document.body.classList.add('iv-modal-open');
    modals.image.classList.add('active');
  };

  function setupChunkedText(content, textEl, btnContainer) {
    if (!textEl) return;
    
    // Disable any CSS line clamping since we handle chunking manually
    textEl.classList.add('expanded');
    
    const words = (content || '').trim().split(/\s+/).filter(w => w.length > 0);
    const CHUNK_SIZE = 50;
    
    if (words.length <= CHUNK_SIZE) {
      textEl.textContent = content;
      if (btnContainer) btnContainer.style.display = 'none';
      return;
    }
    
    let currentWords = CHUNK_SIZE;
    textEl.textContent = words.slice(0, currentWords).join(' ') + '...';
    
    if (btnContainer) {
      btnContainer.style.display = 'flex';
      btnContainer.style.justifyContent = 'space-between';
      btnContainer.style.gap = '10px';
      btnContainer.style.margin = '15px auto';
      btnContainer.style.width = '100%';
      btnContainer.style.maxWidth = '300px';

      btnContainer.innerHTML = '';
      
      const lessBtn = document.createElement('button');
      lessBtn.className = 'image-read-more-btn';
      lessBtn.textContent = 'Less (50 words)';
      lessBtn.style.flex = '1';
      
      const moreBtn = document.createElement('button');
      moreBtn.className = 'image-read-more-btn';
      moreBtn.textContent = 'More (50 words)';
      moreBtn.style.flex = '1';
      
      btnContainer.appendChild(lessBtn);
      btnContainer.appendChild(moreBtn);
      
      function updateButtons() {
        if (currentWords <= CHUNK_SIZE) {
          lessBtn.style.visibility = 'hidden';
          lessBtn.style.pointerEvents = 'none';
        } else {
          lessBtn.style.visibility = 'visible';
          lessBtn.style.pointerEvents = 'auto';
        }
        
        if (currentWords >= words.length) {
          moreBtn.style.visibility = 'hidden';
          moreBtn.style.pointerEvents = 'none';
        } else {
          moreBtn.style.visibility = 'visible';
          moreBtn.style.pointerEvents = 'auto';
        }
      }
      
      updateButtons();
      
      moreBtn.onclick = (e) => {
        if (e) e.stopPropagation();
        if (currentWords >= words.length) return;
        currentWords += CHUNK_SIZE;
        if (currentWords >= words.length) {
          textEl.textContent = content;
        } else {
          textEl.textContent = words.slice(0, currentWords).join(' ') + '...';
        }
        updateButtons();
      };
      
      lessBtn.onclick = (e) => {
        if (e) e.stopPropagation();
        if (currentWords <= CHUNK_SIZE) return;
        currentWords -= CHUNK_SIZE;
        textEl.textContent = words.slice(0, currentWords).join(' ') + '...';
        updateButtons();
      };
    }
  }

  function renderImageModal() {
    if (currentImageIndex < 0 || currentImageIndex >= currentImageGallery.length) return;
    const item = currentImageGallery[currentImageIndex];
    
    const titleElModal = document.getElementById('modalImageTitle');
    if (titleElModal) titleElModal.textContent = item.title || item.subtopic || 'Image Viewer';
    
    const downloadBtn = document.getElementById('imageDownloadBtn');
    if (downloadBtn) downloadBtn.dataset.url = item.media_url;

    const img = document.getElementById('viewerImg');
    img.src = item.media_url;
    
    // Update Details
    const titleEl = document.getElementById('imageViewerTitle');
    const descEl = document.getElementById('imageViewerDesc');
    const detailsContainer = document.getElementById('imageViewerDetails');
    
    if (titleEl && descEl && detailsContainer) {
      titleEl.textContent = item.title || item.subtopic || 'Image';
      detailsContainer.style.display = 'block';
      
      const readMoreBtn = document.getElementById('imageViewerReadMore');
      setupChunkedText(item.description || item.content || '', descEl, readMoreBtn);
    }
    
    // Update Badge & Navigation
    const badge = document.getElementById('imageCountBadge');
    const btnPrev = document.getElementById('imageNavPrev');
    const btnNext = document.getElementById('imageNavNext');
    
    if (currentImageGallery.length > 1) {
      badge.style.display = 'block';
      badge.textContent = `${currentImageIndex + 1} / ${currentImageGallery.length}`;
      btnPrev.style.display = 'flex';
      btnNext.style.display = 'flex';
      
      // Update states
      btnPrev.style.opacity = currentImageIndex > 0 ? '1' : '0.5';
      btnPrev.style.pointerEvents = currentImageIndex > 0 ? 'auto' : 'none';
      
      btnNext.style.opacity = currentImageIndex < currentImageGallery.length - 1 ? '1' : '0.5';
      btnNext.style.pointerEvents = currentImageIndex < currentImageGallery.length - 1 ? 'auto' : 'none';
    } else {
      badge.style.display = 'none';
      btnPrev.style.display = 'none';
      btnNext.style.display = 'none';
    }
    
    if (panzoomInstance) {
      panzoomInstance.destroy();
      panzoomInstance = null;
    }
    if (window.Panzoom && img) {
      panzoomInstance = Panzoom(img, {
        minScale: 1,
        maxScale: 5,
        step: 0.4,
        disablePan: true,
        animate: true
      });
      setZoomUI(1);
    }
  }

  // Navigation handlers
  window.nextImageGallery = () => {
    if (currentImageIndex < currentImageGallery.length - 1) {
      currentImageIndex++;
      renderImageModal();
    }
  };
  
  window.prevImageGallery = () => {
    if (currentImageIndex > 0) {
      currentImageIndex--;
      renderImageModal();
    }
  };

  // Add event listeners for navigation buttons if they exist
  const btnPrev = document.getElementById('imageNavPrev');
  const btnNext = document.getElementById('imageNavNext');
  if (btnPrev) btnPrev.addEventListener('click', (e) => { e.stopPropagation(); window.prevImageGallery(); });
  if (btnNext) btnNext.addEventListener('click', (e) => { e.stopPropagation(); window.nextImageGallery(); });

  // ---- New Two-Panel Image Viewer Interactions ----
  const ivImagePanel = document.getElementById('ivImagePanel');
  const ivDetailsPanel = document.getElementById('imageViewerScroll');
  const ivDragHandle = ivDetailsPanel ? ivDetailsPanel.querySelector('.iv-drag-handle') : null;

  // Toggle details panel open/closed
  function toggleDetailsPanel(forceOpen) {
    if (!ivDetailsPanel || !ivImagePanel) return;
    const isOpen = ivDetailsPanel.classList.contains('expanded');
    if (forceOpen === undefined) forceOpen = !isOpen;
    if (forceOpen) {
      ivDetailsPanel.classList.add('expanded');
      ivImagePanel.classList.add('shrunk');
    } else {
      ivDetailsPanel.classList.remove('expanded');
      ivImagePanel.classList.remove('shrunk');
    }
  }

  // Reset panel state when modal opens
  window._resetImagePanels = function() {
    if (ivDetailsPanel) ivDetailsPanel.classList.remove('expanded');
    if (ivImagePanel) ivImagePanel.classList.remove('shrunk');
    if (ivDetailsPanel) ivDetailsPanel.scrollTop = 0;
  };

  // Click drag handle to toggle
  if (ivDragHandle) {
    ivDragHandle.addEventListener('click', () => toggleDetailsPanel());
  }

  // ── Zoom Toolbar (+ / - / Reset / Pinch / Double-Tap) ─────────
  const ivZoomInBtn    = document.getElementById('ivZoomInBtn');
  const ivZoomOutBtn   = document.getElementById('ivZoomOutBtn');
  const ivZoomResetBtn = document.getElementById('ivZoomResetBtn');
  const ivPanzoomStage = document.querySelector('.iv-panzoom-stage');
  const viewerImgEl    = document.getElementById('viewerImg');
  let isClampingPan = false;

  function clampPanzoomToStage(pz, imgEl, stageEl, scale) {
    if (!pz || !stageEl || !imgEl || isClampingPan) return;
    if (scale <= 1.03) {
      const pan = pz.getPan();
      if (Math.abs(pan.x) > 1 || Math.abs(pan.y) > 1) {
        isClampingPan = true;
        pz.pan(0, 0, { animate: false, force: true });
        isClampingPan = false;
      }
      return;
    }
    const imgW = imgEl.offsetWidth || 0;
    const imgH = imgEl.offsetHeight || 0;
    const stageW = stageEl.clientWidth || 0;
    const stageH = stageEl.clientHeight || 0;
    if (!imgW || !imgH || !stageW || !stageH) return;
    const maxX = Math.max(0, (imgW * scale - stageW) / (2 * scale));
    const maxY = Math.max(0, (imgH * scale - stageH) / (2 * scale));
    const pan = pz.getPan();
    const clampedX = Math.max(-maxX, Math.min(maxX, pan.x));
    const clampedY = Math.max(-maxY, Math.min(maxY, pan.y));
    if (Math.abs(clampedX - pan.x) > 1 || Math.abs(clampedY - pan.y) > 1) {
      isClampingPan = true;
      pz.pan(clampedX, clampedY, { animate: false, force: true });
      isClampingPan = false;
    }
  }

  function setZoomUI(scale) {
    const s = Math.max(1, Number(scale) || 1);
    const pct = Math.round(s * 100);
    if (ivZoomResetBtn) {
      ivZoomResetBtn.textContent = `${pct}%`;
      ivZoomResetBtn.title = s > 1.03 ? 'Reset zoom to fit' : 'Fit to screen (100%)';
    }
    if (ivZoomOutBtn) ivZoomOutBtn.disabled = s <= 1.03;
    if (ivZoomInBtn) ivZoomInBtn.disabled = s >= 4.95;
  }

  function clampZoomedPan(scale) {
    clampPanzoomToStage(panzoomInstance, viewerImgEl, ivPanzoomStage, scale);
  }

  if (ivZoomInBtn) {
    ivZoomInBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!panzoomInstance) return;
      const next = Math.min(5, (panzoomInstance.getScale() || 1) + 0.5);
      panzoomInstance.zoom(next, { animate: true });
    });
  }

  if (ivZoomOutBtn) {
    ivZoomOutBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!panzoomInstance) return;
      const cur = panzoomInstance.getScale() || 1;
      const next = cur - 0.5;
      if (next <= 1.05) {
        panzoomInstance.reset({ animate: true });
      } else {
        panzoomInstance.zoom(next, { animate: true });
      }
    });
  }

  if (ivZoomResetBtn) {
    ivZoomResetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (panzoomInstance) {
        panzoomInstance.reset({ animate: true });
      }
    });
  }

  // Sync zoom controls, clamp pan within frame, and lock panning at 1x so scrolling never shakes
  if (viewerImgEl) {
    viewerImgEl.addEventListener('load', () => {
      if (panzoomInstance) {
        panzoomInstance.setOptions({ disablePan: true });
        panzoomInstance.reset({ animate: false });
      }
      setZoomUI(1);
    });
    viewerImgEl.addEventListener('panzoomchange', (e) => {
      const scale = (e.detail && e.detail.scale) || (panzoomInstance ? panzoomInstance.getScale() : 1);
      const zoomed = scale > 1.03;
      setZoomUI(scale);
      if (panzoomInstance) {
        panzoomInstance.setOptions({ disablePan: !zoomed });
        clampZoomedPan(scale);
      }
    });
    viewerImgEl.addEventListener('panzoompan', (e) => {
      const scale = (e.detail && e.detail.scale) || (panzoomInstance ? panzoomInstance.getScale() : 1);
      clampZoomedPan(scale);
    });
    viewerImgEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      if (!panzoomInstance) return;
      if (panzoomInstance.getScale() > 1.05) {
        panzoomInstance.reset({ animate: true });
      } else {
        panzoomInstance.zoomToPoint(2.5, { clientX: e.clientX, clientY: e.clientY }, { animate: true });
      }
    });
  }

  // Reset zoom state whenever a new image is opened
  const _origReset = window._resetImagePanels;
  window._resetImagePanels = function() {
    if (_origReset) _origReset();
    if (panzoomInstance) {
      panzoomInstance.setOptions({ disablePan: true });
      panzoomInstance.reset({ animate: false });
    }
    setZoomUI(1);
  };

  // ── Font Size Settings ────────────────────────────────────
  const IV_FONT_KEY    = 'ntc_iv_font_size';
  const IV_FONT_MIN    = 12;
  const IV_FONT_MAX    = 24;
  const IV_FONT_STEP   = 2;

  let ivFontSize = parseInt(localStorage.getItem(IV_FONT_KEY)) || 15;

  const ivFontSettingsBtn = document.getElementById('ivFontSettingsBtn');
  const ivFontControls    = document.getElementById('ivFontControls');
  const ivFontDecrease    = document.getElementById('ivFontDecrease');
  const ivFontIncrease    = document.getElementById('ivFontIncrease');
  const ivFontLabel       = document.getElementById('ivFontLabel');
  const ivDescEl          = document.getElementById('imageViewerDesc');
  
  const trFontSettingsBtn = document.getElementById('trFontSettingsBtn');
  const trFontControls    = document.getElementById('trFontControls');
  const trFontDecrease    = document.getElementById('trFontDecrease');
  const trFontIncrease    = document.getElementById('trFontIncrease');
  const trFontLabel       = document.getElementById('trFontLabel');
  const trDescEl          = document.getElementById('trBody');

  function syncPostDescFontButtons() {
    document.querySelectorAll('.post-desc-font-dec').forEach(btn => {
      btn.disabled = ivFontSize <= IV_FONT_MIN;
    });
    document.querySelectorAll('.post-desc-font-inc').forEach(btn => {
      btn.disabled = ivFontSize >= IV_FONT_MAX;
    });
  }

  function applyIvFontSize() {
    document.documentElement.style.setProperty('--pt-post-desc-size', ivFontSize + 'px');
    if (ivDescEl) ivDescEl.style.fontSize = ivFontSize + 'px';
    if (trDescEl) trDescEl.style.fontSize = ivFontSize + 'px';
    
    if (ivFontLabel) ivFontLabel.textContent = ivFontSize + 'px';
    if (ivFontDecrease) ivFontDecrease.disabled = ivFontSize <= IV_FONT_MIN;
    if (ivFontIncrease) ivFontIncrease.disabled = ivFontSize >= IV_FONT_MAX;
    
    if (trFontLabel) trFontLabel.textContent = ivFontSize + 'px';
    if (trFontDecrease) trFontDecrease.disabled = ivFontSize <= IV_FONT_MIN;
    if (trFontIncrease) trFontIncrease.disabled = ivFontSize >= IV_FONT_MAX;

    const mdvSizeLabel = document.getElementById('mdvFontSizeLabel');
    if (mdvSizeLabel) mdvSizeLabel.textContent = ivFontSize + 'px';

    syncPostDescFontButtons();
    localStorage.setItem(IV_FONT_KEY, ivFontSize);
    setTimeout(checkCaptions, 20);
  }

  // ── Desktop Split-View Media + Scrollable Description Modal ─────
  let mdvPanzoom = null;
  window._destroyMdvPanzoom = () => {
    if (mdvPanzoom) {
      mdvPanzoom.destroy();
      mdvPanzoom = null;
    }
  };

  function setMdvZoomUI(scale) {
    const s = Math.max(1, Number(scale) || 1);
    const resetBtn = document.getElementById('mdvZoomResetBtn');
    const outBtn = document.getElementById('mdvZoomOutBtn');
    const inBtn = document.getElementById('mdvZoomInBtn');
    if (resetBtn) resetBtn.textContent = `${Math.round(s * 100)}%`;
    if (outBtn) outBtn.disabled = s <= 1.03;
    if (inBtn) inBtn.disabled = s >= 4.95;
  }

  document.getElementById('mdvCloseBtn')?.addEventListener('click', closeMediaDetailModal);
  document.getElementById('mdvBackdrop')?.addEventListener('click', closeMediaDetailModal);
  document.getElementById('mdvFontDecBtn')?.addEventListener('click', () => window.adjustPostDescFont(-2));
  document.getElementById('mdvFontIncBtn')?.addEventListener('click', () => window.adjustPostDescFont(2));
  document.getElementById('mdvZoomInBtn')?.addEventListener('click', () => {
    if (!mdvPanzoom) return;
    mdvPanzoom.zoom(Math.min(5, (mdvPanzoom.getScale() || 1) + 0.5), { animate: true });
  });
  document.getElementById('mdvZoomOutBtn')?.addEventListener('click', () => {
    if (!mdvPanzoom) return;
    const next = (mdvPanzoom.getScale() || 1) - 0.5;
    if (next <= 1.05) mdvPanzoom.reset({ animate: true });
    else mdvPanzoom.zoom(next, { animate: true });
  });
  document.getElementById('mdvZoomResetBtn')?.addEventListener('click', () => {
    if (mdvPanzoom) mdvPanzoom.reset({ animate: true });
  });

  window.openMediaDetailModal = async (postId) => {
    const item = (window._materialItemMap && window._materialItemMap[postId]) || allMaterials.find(m => String(m.id) === String(postId));
    const modal = modals.mediaDetail;
    const stage = document.getElementById('mdvMediaStage');
    const zoomBar = document.getElementById('mdvZoomToolbar');
    if (!item || !modal || !stage) return;

    pauseAllFeedVideos();
    window._destroyMdvPanzoom();
    stage.innerHTML = '';
    if (zoomBar) zoomBar.style.display = 'none';

    const { type, isDriveDoc } = classifyMaterialType(item);
    const title = item.title || item.subtopic || 'Resource';
    const desc = (item.content || item.description || '').trim();
    const itemCategory = item.category || defaultCategory;

    const titleEl = document.getElementById('mdvTitle');
    const badgesEl = document.getElementById('mdvMetaBadges');
    const descBody = document.getElementById('mdvDescBody');
    const descScroll = document.getElementById('mdvDescScroll');
    const openFullBtn = document.getElementById('mdvOpenFullBtn');
    const downloadBtn = document.getElementById('mdvDownloadBtn');

    if (titleEl) titleEl.textContent = title;
    if (descBody) descBody.textContent = desc || 'No description provided.';
    if (descScroll) descScroll.scrollTop = 0;

    const badges = [];
    if (item.subject) badges.push(`<span class="mat-meta-item">${escapeHtml(item.subject)}</span>`);
    if (itemCategory) badges.push(`<span class="mat-category-pill">${escapeHtml(itemCategory)}</span>`);
    if (item.year) badges.push(`<span class="mat-meta-item">${escapeHtml(item.year)}</span>`);
    if (badgesEl) badgesEl.innerHTML = badges.join('');

    if (openFullBtn) {
      openFullBtn.style.display = 'none';
      openFullBtn.onclick = null;
    }
    if (downloadBtn) {
      if (item.media_url && !isDriveDoc) {
        downloadBtn.style.display = 'inline-flex';
        downloadBtn.onclick = () => window.downloadMedia(item.media_url, title);
      } else {
        downloadBtn.style.display = 'none';
        downloadBtn.onclick = null;
      }
    }

    if (type === 'image') {
      const img = document.createElement('img');
      img.src = item.media_url;
      img.alt = title;
      stage.appendChild(img);
      if (zoomBar) zoomBar.style.display = 'inline-flex';
      setMdvZoomUI(1);
      if (window.Panzoom) {
        mdvPanzoom = Panzoom(img, { minScale: 1, maxScale: 5, step: 0.4, disablePan: true, animate: true });
        img.addEventListener('load', () => {
          if (mdvPanzoom) {
            mdvPanzoom.setOptions({ disablePan: true });
            mdvPanzoom.reset({ animate: false });
          }
          setMdvZoomUI(1);
        });
        img.addEventListener('panzoomchange', (e) => {
          const scale = (e.detail && e.detail.scale) || (mdvPanzoom ? mdvPanzoom.getScale() : 1);
          const zoomed = scale > 1.03;
          setMdvZoomUI(scale);
          if (mdvPanzoom) {
            mdvPanzoom.setOptions({ disablePan: !zoomed });
            clampPanzoomToStage(mdvPanzoom, img, stage, scale);
          }
        });
        img.addEventListener('panzoompan', (e) => {
          const scale = (e.detail && e.detail.scale) || (mdvPanzoom ? mdvPanzoom.getScale() : 1);
          clampPanzoomToStage(mdvPanzoom, img, stage, scale);
        });
        img.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          if (!mdvPanzoom) return;
          if (mdvPanzoom.getScale() > 1.05) mdvPanzoom.reset({ animate: true });
          else mdvPanzoom.zoomToPoint(2.5, { clientX: e.clientX, clientY: e.clientY }, { animate: true });
        });
        stage.onwheel = (e) => {
          if (!mdvPanzoom) return;
          e.preventDefault();
          mdvPanzoom.zoomWithWheel(e);
        };
      }
    } else if (type === 'video') {
      stage.onwheel = null;
      const ytId = getYouTubeId(item.media_url);
      if (ytId) {
        const iframe = document.createElement('iframe');
        iframe.className = 'mdv-yt-frame';
        iframe.src = getYouTubeEmbedUrl(ytId);
        iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
        iframe.allowFullscreen = true;
        iframe.title = title;
        stage.appendChild(iframe);
      } else if (isDirectVideo(item.media_url)) {
        const vid = document.createElement('video');
        vid.src = item.media_url;
        configureLoopingVideo(vid);
        stage.appendChild(vid);
      } else if (item.media_url) {
        stage.innerHTML = `<div class="mdv-pdf-preview-wrap"><p>Preview not available inline.</p><a href="${escapeHtml(item.media_url)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">Open Video</a></div>`;
      }
      if (openFullBtn) {
        openFullBtn.textContent = 'Expand Video';
        openFullBtn.style.display = 'inline-flex';
        openFullBtn.onclick = () => {
          closeMediaDetailModal();
          openVideoModal(item, { returnToPostId: item.id, fullscreen: true });
        };
      }
    } else if (type === 'pdf' || type === 'document') {
      stage.onwheel = null;
      if (openFullBtn) {
        openFullBtn.textContent = 'Open Full Reader';
        openFullBtn.style.display = 'inline-flex';
        openFullBtn.onclick = () => { closeMediaDetailModal(); window.openDocumentById(item.id); };
      }
      if (isDriveDoc) {
        const docsUtil = window.PrepTrackDocs;
        const rawUrl = item.drive_url || item.media_url || item.embed_url || '';
        const parsed = docsUtil ? docsUtil.parseGoogleDriveUrl(rawUrl) : null;
        const embedUrl = item.embed_url || (parsed && parsed.valid ? parsed.embedUrl : null);
        if (embedUrl) {
          const iframe = document.createElement('iframe');
          iframe.src = embedUrl;
          iframe.allow = 'autoplay; fullscreen';
          iframe.allowFullscreen = true;
          iframe.title = title;
          stage.appendChild(iframe);
        } else {
          stage.innerHTML = `<div class="mdv-pdf-preview-wrap"><p>Google Drive preview unavailable.</p></div>`;
        }
      } else {
        stage.innerHTML = `<div class="mdv-pdf-preview-wrap"><div class="spinner spinner-lg"></div><p>Loading PDF preview...</p></div>`;
        if (window.pdfjsLib && item.media_url) {
          try {
            const pdf = await pdfjsLib.getDocument(item.media_url).promise;
            if (!modal.classList.contains('active')) return;
            const page = await pdf.getPage(1);
            const vp = page.getViewport({ scale: 1.25 });
            const canvas = document.createElement('canvas');
            canvas.className = 'mdv-pdf-preview-canvas';
            canvas.width = vp.width;
            canvas.height = vp.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
            if (!modal.classList.contains('active')) return;
            stage.innerHTML = `<div class="mdv-pdf-preview-wrap"></div>`;
            const wrap = stage.querySelector('.mdv-pdf-preview-wrap');
            wrap.appendChild(canvas);
            const badge = document.createElement('span');
            badge.style.cssText = 'font-size:12px;color:rgba(255,255,255,0.75);';
            badge.textContent = `Page 1 of ${pdf.numPages}`;
            wrap.appendChild(badge);
          } catch (e) {
            stage.innerHTML = `<div class="mdv-pdf-preview-wrap"><p>Click "Open Full Reader" below to view this PDF.</p></div>`;
          }
        }
      }
    } else if (item.media_url) {
      stage.onwheel = null;
      stage.innerHTML = `<div class="mdv-pdf-preview-wrap"><a href="${escapeHtml(item.media_url)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">Open Attachment</a></div>`;
    }

    applyIvFontSize();
    document.body.classList.add('iv-modal-open');
    modal.classList.add('active');
  };

  window.adjustPostDescFont = (delta) => {
    const next = Math.max(IV_FONT_MIN, Math.min(IV_FONT_MAX, ivFontSize + delta));
    if (next === ivFontSize) return;
    ivFontSize = next;
    applyIvFontSize();
  };

  // Apply saved size on load
  applyIvFontSize();

  if (ivFontSettingsBtn) {
    ivFontSettingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = ivFontControls && ivFontControls.style.display !== 'none';
      if (ivFontControls) ivFontControls.style.display = open ? 'none' : 'flex';
      ivFontSettingsBtn.classList.toggle('active', !open);
    });
  }

  if (trFontSettingsBtn) {
    trFontSettingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = trFontControls && trFontControls.style.display !== 'none';
      if (trFontControls) trFontControls.style.display = open ? 'none' : 'flex';
      trFontSettingsBtn.classList.toggle('active', !open);
    });
  }

  const handleFontDecrease = (e) => {
    e.stopPropagation();
    if (ivFontSize > IV_FONT_MIN) { ivFontSize -= IV_FONT_STEP; applyIvFontSize(); }
  };

  const handleFontIncrease = (e) => {
    e.stopPropagation();
    if (ivFontSize < IV_FONT_MAX) { ivFontSize += IV_FONT_STEP; applyIvFontSize(); }
  };

  if (ivFontDecrease) ivFontDecrease.addEventListener('click', handleFontDecrease);
  if (trFontDecrease) trFontDecrease.addEventListener('click', handleFontDecrease);
  if (ivFontIncrease) ivFontIncrease.addEventListener('click', handleFontIncrease);
  if (trFontIncrease) trFontIncrease.addEventListener('click', handleFontIncrease);

  // Touch swipe on details panel: swipe up = expand, swipe down = collapse
  let detailsTouchStartY = 0;
  let detailsTouchStartScrollTop = 0;
  if (ivDetailsPanel) {
    ivDetailsPanel.addEventListener('touchstart', e => {
      detailsTouchStartY = e.changedTouches[0].clientY;
      detailsTouchStartScrollTop = ivDetailsPanel.scrollTop;
    }, { passive: true });

    ivDetailsPanel.addEventListener('touchend', e => {
      const dy = detailsTouchStartY - e.changedTouches[0].clientY;
      // Only detect as swipe if panel hasn't scrolled internally
      if (Math.abs(dy) > 40 && detailsTouchStartScrollTop === 0) {
        if (dy > 0) {
          toggleDetailsPanel(true); // swipe up = expand
        } else {
          toggleDetailsPanel(false); // swipe down = collapse
        }
      }
    }, { passive: true });

    // Collapse when scrolled back to top AND user swipes down
    ivDetailsPanel.addEventListener('scroll', () => {
      // nothing needed here - swipe handles collapse
    }, { passive: true });
  }

  // Mouse scroll on the image panel: down = expand details, up = collapse (debounced to prevent shaking)
  let lastWheelToggleAt = 0;
  if (ivImagePanel) {
    ivImagePanel.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        if (panzoomInstance) {
          e.preventDefault();
          panzoomInstance.zoomWithWheel(e);
        }
        return;
      }
      if (panzoomInstance && panzoomInstance.getScale() > 1.03) return;
      e.preventDefault();
      const now = Date.now();
      if (Math.abs(e.deltaY) < 15 || now - lastWheelToggleAt < 280) return;
      lastWheelToggleAt = now;
      if (e.deltaY > 0) {
        toggleDetailsPanel(true);
      } else {
        toggleDetailsPanel(false);
      }
    }, { passive: false });
  }

  // Swipe detection on image panel for gallery navigation (ignore multi-touch pinch gestures)
  let touchStartX = 0;
  let touchEndX = 0;
  let touchStartY2 = 0;
  let isPinching = false;
  if (ivImagePanel) {
    ivImagePanel.addEventListener('touchstart', e => {
      if (e.touches && e.touches.length > 1) {
        isPinching = true;
        return;
      }
      isPinching = false;
      touchStartX = e.changedTouches[0].screenX;
      touchStartY2 = e.changedTouches[0].screenY;
    }, { passive: true });

    ivImagePanel.addEventListener('touchmove', e => {
      if (e.touches && e.touches.length > 1) isPinching = true;
    }, { passive: true });
    
    ivImagePanel.addEventListener('touchend', e => {
      if (isPinching || (e.touches && e.touches.length > 0)) {
        if (!e.touches || e.touches.length === 0) isPinching = false;
        return;
      }
      if (panzoomInstance && panzoomInstance.getScale() > 1.03) return;
      touchEndX = e.changedTouches[0].screenX;
      const dy = touchStartY2 - e.changedTouches[0].screenY;
      const dx = touchStartX - touchEndX;
      // Vertical swipe up on image = open details
      if (dy > 60 && Math.abs(dy) > Math.abs(dx)) {
        toggleDetailsPanel(true);
        return;
      }
      handleSwipe();
    }, { passive: true });
  }

  function handleSwipe() {
    if (currentImageGallery.length <= 1) return;
    // Don't swipe if zoomed in
    if (panzoomInstance && panzoomInstance.getScale() > 1.05) return;
    
    const diff = touchStartX - touchEndX;
    const threshold = 50; // minimum distance to be considered a swipe
    
    if (diff > threshold) {
      // Swiped left -> next image
      window.nextImageGallery();
    } else if (diff < -threshold) {
      // Swiped right -> prev image
      window.prevImageGallery();
    }
  }

  function openVideoModal(lesson, options) {
    pauseAllFeedVideos();
    const modal = modals.video || document.getElementById('modalVideo');
    if (!modal) return;
    const opts = (options && typeof options === 'object') ? options : {};
    videoReturnPostId = opts.returnToPostId || null;
    
    // Stop any existing playback
    stopModalVideoPlayback();
    const existingContainer = document.getElementById('videoPlayerContainer');
    
    const url = (typeof lesson === 'string' ? lesson : (lesson && lesson.media_url)) || '';
    const title = (typeof lesson === 'object' && lesson ? (lesson.title || lesson.subtopic) : (typeof options === 'string' ? options : '')) || 'Video';
    
    // Set title
    const titleEl = document.getElementById('videoModalTitle');
    if (titleEl) titleEl.textContent = title;
    
    // Show/hide YouTube / external video link
    const ytLink = document.getElementById('videoYtLink');
    const ytLabel = ytLink ? ytLink.querySelector('.video-yt-label') : null;
    const ytId = getYouTubeId(url);
    
    if (ytLink) {
      if (ytId) {
        ytLink.href = `https://www.youtube.com/watch?v=${ytId}`;
        if (ytLabel) ytLabel.textContent = 'Open on YouTube';
        ytLink.style.display = 'inline-flex';
      } else if (url) {
        ytLink.href = url;
        if (ytLabel) ytLabel.textContent = 'Open Video';
        else ytLink.textContent = 'Open Video';
        ytLink.style.display = 'inline-flex';
      } else {
        ytLink.style.display = 'none';
      }
    }
    
    // Show loading
    const loadingEl = document.getElementById('videoLoadingIndicator');
    const errorEl = document.getElementById('videoErrorState');
    const errorMsg = document.getElementById('videoErrorMsg');
    const errorLink = document.getElementById('videoErrorLink');
    if (loadingEl) loadingEl.style.display = 'flex';
    if (errorEl) errorEl.style.display = 'none';
    
    document.body.classList.add('iv-modal-open');
    modal.classList.add('active');
    if (opts.fullscreen && modal.requestFullscreen && !document.fullscreenElement) {
      modal.requestFullscreen().catch(() => {});
    }
    
    if (ytId) {
      // YouTube embed
      const iframe = document.createElement('iframe');
      iframe.id = 'videoPlayer';
      iframe.src = getYouTubeEmbedUrl(ytId);
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
      iframe.allowFullscreen = true;
      iframe.style.cssText = 'width:100%;height:100%;border:none;';
      iframe.onload = () => { if (loadingEl) loadingEl.style.display = 'none'; };
      iframe.onerror = () => {
        if (loadingEl) loadingEl.style.display = 'none';
        if (errorEl) errorEl.style.display = 'flex';
        if (errorMsg) errorMsg.textContent = 'This video could not be embedded. It may be restricted.';
        if (errorLink) { errorLink.href = `https://www.youtube.com/watch?v=${ytId}`; errorLink.textContent = 'Watch on YouTube'; errorLink.style.display = 'inline-flex'; }
      };
      if (existingContainer) existingContainer.appendChild(iframe);
      // Fallback: hide loading after 10s if onload never fires
      setTimeout(() => { if (loadingEl) loadingEl.style.display = 'none'; }, 10000);
    } else if (isDirectVideo(url)) {
      // HTML5 video
      const video = document.createElement('video');
      video.id = 'videoPlayer';
      video.src = url;
      configureLoopingVideo(video);
      video.style.cssText = 'width:100%;height:100%;background:#000;object-fit:contain;';
      video.onloadedmetadata = () => { if (loadingEl) loadingEl.style.display = 'none'; };
      video.onerror = () => {
        if (loadingEl) loadingEl.style.display = 'none';
        if (errorEl) errorEl.style.display = 'flex';
        if (errorMsg) errorMsg.textContent = 'This video format could not be played in your browser.';
        if (errorLink && url) { errorLink.href = url; errorLink.textContent = 'Download Video'; errorLink.style.display = 'inline-flex'; }
      };
      if (existingContainer) existingContainer.appendChild(video);
    } else if (url) {
      // Unsupported URL
      if (loadingEl) loadingEl.style.display = 'none';
      if (errorEl) errorEl.style.display = 'flex';
      if (errorMsg) errorMsg.textContent = 'This video cannot be played directly. Click below to open it.';
      if (errorLink) { errorLink.href = url; errorLink.textContent = 'Open Video'; errorLink.style.display = 'inline-flex'; }
    } else {
      if (loadingEl) loadingEl.style.display = 'none';
      if (errorEl) errorEl.style.display = 'flex';
      if (errorMsg) errorMsg.textContent = 'No video URL provided for this lesson.';
    }
  }

  window.openVideoModal = openVideoModal;
  window.openVideo = openVideoModal;

  window.openText = (id) => {
    const item = allMaterials.find(m => m.id === id);
    if (!item) return;
    
    document.getElementById('modalTextTitle').textContent = item.title || item.subtopic;
    document.getElementById('trTitle').textContent = item.title || item.subtopic;
    document.getElementById('trSubject').textContent = [item.subject || 'Resource', item.year].filter(Boolean).join(' • ');
    
    const trDownloadBtn = document.getElementById('trDownloadBtn');
    if (trDownloadBtn) {
      if (item.media_url) {
        trDownloadBtn.style.display = 'inline-flex';
        trDownloadBtn.dataset.url = item.media_url;
        trDownloadBtn.dataset.title = item.title || item.subtopic || 'material';
      } else {
        trDownloadBtn.style.display = 'none';
      }
    }

    const content = item.content || item.description || '';
    document.getElementById('trTime').textContent = estimateReadTime(getWordCount(content));
    setupChunkedText(content, document.getElementById('trBody'), document.getElementById('trReadMoreBtn'));
    
    modals.text.classList.add('active');
  };

  window.openDocumentById = (id) => {
    const item = (window._materialItemMap && window._materialItemMap[id]) || allMaterials.find(m => String(m.id) === String(id));
    if (!item) return;
    if (window.PrepTrackReader && window.PrepTrackReader.openDocument) {
      window.PrepTrackReader.openDocument(item);
    } else {
      window.openPdf(item.media_url, item.title || item.subtopic);
    }
  };

  window.openPdf = async (url, title) => {
    if (window.PrepTrackReader && window.PrepTrackReader.openDocument) {
      window.PrepTrackReader.openDocument(url, title);
    }
  };

  window.toggleSave = (id) => {
    const index = savedIds.indexOf(id);
    if (index > -1) {
      savedIds.splice(index, 1);
    } else {
      savedIds.push(id);
    }
    localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedIds));
    applyFilters(); // Re-render to update bookmark icons
  };
  // --- Social Interactions --- //

  // Re-check caption overflow after render or font resize
  function checkCaptions() {
    document.querySelectorAll('.post-caption-text, .mat-text-snippet').forEach(el => {
      const id = el.id.replace('caption-', '').replace('snippet-', '');
      const btn = document.getElementById(`readmore-${id}`);
      if (!btn) return;
      if (el.classList.contains('expanded')) {
        btn.style.display = 'inline-block';
        btn.textContent = 'Less';
      } else if (el.scrollHeight > el.clientHeight + 2) {
        btn.style.display = 'inline-block';
        btn.textContent = 'More';
      } else {
        btn.style.display = 'none';
      }
    });
  }

  window.togglePostLike = async (postId) => {
    if (!currentUser) {
      window.showToast('Please log in to like posts.', 'warning');
      return;
    }
    const btn = document.querySelector(`#post-${postId} .like-btn`);
    const countSpan = document.getElementById(`like-count-${postId}`);
    
    // Optimistic UI update
    const isLiked = btn.classList.contains('liked');
    let count = parseInt(countSpan.textContent) || 0;
    
    if (isLiked) {
      btn.classList.remove('liked');
      btn.querySelector('svg').setAttribute('fill', 'none');
      btn.querySelector('svg').setAttribute('stroke', '#718096');
      countSpan.textContent = Math.max(0, count - 1);
      allLikes = allLikes.filter(l => !(l.lesson_id === postId && l.user_id === currentUserId));
    } else {
      btn.classList.add('liked');
      btn.querySelector('svg').setAttribute('fill', '#00BDFD');
      btn.querySelector('svg').setAttribute('stroke', '#00BDFD');
      countSpan.textContent = count + 1;
      allLikes.push({ lesson_id: postId, user_id: currentUserId });
    }
    
    // Server update
    const item = allMaterials.find(m => m.id === postId);
    const toggleLikeFn = isPastQuestions ? window.supaDB && window.supaDB.togglePastQuestionLike : window.supaDB && window.supaDB.toggleLessonLike;
    if (window.supaDB && toggleLikeFn) {
      const res = await toggleLikeFn(postId, currentUserId, item && item._storage);
      if (res.error) {
        window.showToast('Failed to save like.', 'error');
        // Revert UI on failure
        applyFilters(); 
      }
    }
  };

  window.toggleComments = async (postId) => {
    const section = document.getElementById(`comments-section-${postId}`);
    if (!section) return;
    if (section.style.display === 'none' || section.style.display === '') {
      section.style.display = 'block';
      // Always fetch fresh comments when opening
      try {
        const item = allMaterials.find(m => m.id === postId);
        const commentsFn = isPastQuestions ? window.supaDB && window.supaDB.getPastQuestionComments : window.supaDB && window.supaDB.getLessonComments;
        if (window.supaDB && commentsFn) {
          const { data } = await commentsFn(postId, item && item._storage);
          if (data) {
            // Merge these fresh comments into global state (replace for this post)
            allComments = allComments.filter(c => c.lesson_id !== postId).concat(data);
          }
        }
      } catch(e) { console.warn('Could not fetch comments:', e.message); }
      renderComments(postId);
    } else {
      section.style.display = 'none';
    }
  };

  function renderComments(postId) {
    const list = document.getElementById(`comments-list-${postId}`);
    if (!list) return;
    
    const postComments = allComments.filter(c => c.lesson_id === postId);
    if (postComments.length === 0) {
      list.innerHTML = '<div style="color:var(--text-light); font-size:12px; padding:10px 0;">No comments yet. Be the first!</div>';
      return;
    }
    
    // Build thread tree
    const rootComments = postComments.filter(c => !c.parent_id);
    const replies = postComments.filter(c => c.parent_id);
    
    let html = '';
    rootComments.forEach(c => {
      const cReplies = replies.filter(r => r.parent_id === c.id);
      html += generateCommentHtml(c, cReplies);
    });
    list.innerHTML = html;
  }

  function generateCommentHtml(comment, replies = [], isReply = false) {
    const name = profileMap[comment.user_id] || 'Student';
    const avatar = name.charAt(0);
    const time = new Date(comment.created_at).toLocaleString();
    
    let repliesHtml = '';
    if (replies.length > 0) {
      repliesHtml = `<div class="comment-replies">` + replies.map(r => generateCommentHtml(r, [], true)).join('') + `</div>`;
    }
    
    return `
      <div class="comment-item ${isReply ? 'is-reply' : ''}" id="comment-${comment.id}">
        <div class="comment-avatar">${avatar}</div>
        <div class="comment-content">
          <div class="comment-header">
            <span class="comment-name">${name}</span>
            <span class="comment-time">${time}</span>
          </div>
          <div class="comment-text">${comment.content}</div>
          <div class="comment-actions">
            <button onclick="window.replyToComment('${comment.lesson_id}', '${comment.id}', '${name}')">Reply</button>
            ${isAdmin ? `<button style="color:var(--danger)" onclick="window.deleteComment('${comment.id}', '${comment.lesson_id}')">Delete</button>` : ''}
          </div>
          ${repliesHtml}
        </div>
      </div>
    `;
  }

  window.replyToComment = (postId, parentId, parentName) => {
    if (!currentUser) {
      window.showToast('Please log in to reply.', 'warning');
      return;
    }
    const input = document.getElementById(`comment-input-${postId}`);
    if (input) {
      input.value = `@${parentName} `;
      input.dataset.parentId = parentId;
      input.focus();
    }
  };

  window.submitComment = async (postId) => {
    if (!currentUser) {
      window.showToast('Please log in to comment.', 'warning');
      return;
    }
    const input = document.getElementById(`comment-input-${postId}`);
    if (!input) return;
    const content = input.value.trim();
    if (!content) return;
    
    const parentId = input.dataset.parentId || null;
    input.value = '';
    input.disabled = true;
    
    const item = allMaterials.find(m => m.id === postId);
    const addCommentFn = isPastQuestions ? window.supaDB && window.supaDB.addPastQuestionComment : window.supaDB && window.supaDB.addLessonComment;
    if (window.supaDB && addCommentFn) {
      const { data, error } = await addCommentFn(postId, currentUserId, content, parentId, item && item._storage);
      if (error) {
        window.showToast('Failed to post comment.', 'error');
      } else if (data) {
        allComments.push(data);
        const countSpan = document.getElementById(`comment-count-${postId}`);
        if (countSpan) {
          const currentCount = parseInt(countSpan.textContent) || 0;
          countSpan.textContent = currentCount + 1;
        }
        renderComments(postId);
      }
    }
    input.disabled = false;
    delete input.dataset.parentId;
  };

  window.deleteComment = async (commentId, postId) => {
    if (!isAdmin) return;
    if (!confirm('Delete this comment?')) return;
    
    const item = allMaterials.find(m => m.id === postId);
    if (isPastQuestions && window.supaDB && window.supaDB.deletePastQuestionComment) {
      const { error } = await window.supaDB.deletePastQuestionComment(commentId, item && item._storage);
      if (!error) {
        allComments = allComments.filter(c => c.id !== commentId && c.parent_id !== commentId);
        renderComments(postId);
        const countSpan = document.getElementById(`comment-count-${postId}`);
        if (countSpan) countSpan.textContent = allComments.filter(c => c.lesson_id === postId).length;
      }
      return;
    }

    const client = window.getSupabaseClient ? window.getSupabaseClient() : null;
    if (client) {
      const { error } = await client.from('lesson_comments').delete().eq('id', commentId);
      if (!error) {
        allComments = allComments.filter(c => c.id !== commentId && c.parent_id !== commentId);
        renderComments(postId);
        const countSpan = document.getElementById(`comment-count-${postId}`);
        if (countSpan) countSpan.textContent = allComments.filter(c => c.lesson_id === postId).length;
      }
    }
  };

  window.sharePost = async (postId) => {
    const url = window.location.href.split('?')[0] + '?post=' + postId;
    if (navigator.share) {
      try {
        await navigator.share({
          title: isPastQuestions ? 'PrepTrack Past Question' : 'PrepTrack Material',
          url: url
        });
      } catch (err) {
        console.log('Share dismissed');
      }
    } else {
      navigator.clipboard.writeText(url).then(() => {
        window.showToast('Link copied to clipboard!', 'success');
      });
    }
  };

  window.downloadMedia = async (url, title) => {
    try {
      window.showToast('Starting download...', 'success');
      const response = await fetch(url);
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      
      // Clean up title for filename
      let safeTitle = (title || 'download').replace(/[^a-z0-9]/gi, '_').toLowerCase();
      // Try to get extension from URL
      const extMatch = url.match(/\.([a-zA-Z0-9]+)(?:\?|$)/);
      const ext = extMatch ? extMatch[1] : 'jpg';
      
      a.download = `${safeTitle}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
    } catch (e) {
      console.warn('Blob download failed, falling back to direct link:', e);
      // Fallback: just open in new tab and let browser handle it
      const a = document.createElement('a');
      a.href = url;
      a.download = title || 'download';
      a.target = '_blank';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  window.editPost = (postId) => {
    const target = isPastQuestions ? `admin-past-questions.html?edit=${encodeURIComponent(postId)}` : `admin-lessons.html?edit=${encodeURIComponent(postId)}`;
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl(target) : target);
  };

  window.deletePost = async (postId) => {
    if (!isAdmin) return;
    if (!confirm('Are you sure you want to delete this post?')) return;
    const item = allMaterials.find(m => m.id === postId);
    const storageTarget = item && item.source_type !== 'google_drive' ? (item.storage_path || item.media_url) : null;
    const deleteFn = isPastQuestions ? window.supaDB && window.supaDB.deletePastQuestion : window.supaDB && window.supaDB.deleteLesson;
    if (window.supaDB && deleteFn) {
      const { error } = await (isPastQuestions ? deleteFn(postId, item && item._storage, storageTarget) : deleteFn(postId, storageTarget));
      if (!error) {
        allMaterials = allMaterials.filter(m => m.id !== postId);
        applyFilters();
        window.showToast('Post deleted.', 'success');
      }
    }
  };


  // --- Filtering & Search ---
  let currentFilter = 'all';

  function applyFilters() {
    const query = searchInput.value.toLowerCase();
    const selectedSubject = subjectFilter ? subjectFilter.value : 'all';
    const selectedCategory = categoryFilter ? categoryFilter.value : 'all';
    const selectedYear = yearFilter ? yearFilter.value : 'all';
    const selectedLecturer = lecturerFilter ? lecturerFilter.value : 'all';
    
    const filtered = allMaterials.filter(item => {
      // Filter by type
      const isDriveDoc = item.source_type === 'google_drive' ||
        !!(item.drive_url && /drive\.google\.com|docs\.google\.com/i.test(item.drive_url)) ||
        !!(item.media_url && /drive\.google\.com|docs\.google\.com/i.test(item.media_url));
      let type = (item.media_type || 'text').toLowerCase();
      if (isDriveDoc) {
        type = 'pdf';
      } else if (type === 'text' && item.media_url) {
        if (item.media_url.match(/\.(jpeg|jpg|gif|png|webp|svg|bmp)(\?.*)?$/i)) {
          type = 'image';
        } else if (item.media_url.match(/\.pdf(\?.*)?$/i)) {
          type = 'pdf';
        }
      }
      
      let matchesType = true;
      
      if (currentFilter === 'pdfs') matchesType = (type === 'pdf' || type === 'document' || item.source_type === 'pdf_upload' || isDriveDoc);
      else if (currentFilter === 'images') matchesType = (type === 'image');
      else if (currentFilter === 'videos') matchesType = (type === 'video');
      else if (currentFilter === 'text') matchesType = (type === 'text' || !item.media_type);
      else if (currentFilter === 'saved') matchesType = savedIds.includes(item.id);

      // Filter by subject
      let matchesSubject = true;
      if (selectedSubject !== 'all') {
        matchesSubject = (item.subject === selectedSubject);
      }

      // Filter by category
      let matchesCategory = true;
      if (selectedCategory !== 'all') {
        matchesCategory = ((item.category || defaultCategory) === selectedCategory);
      }

      // Filter by year
      let matchesYear = true;
      if (selectedYear !== 'all') {
        matchesYear = (String(item.year || '').trim() === selectedYear);
      }

      // Filter by lecturer
      let matchesLecturer = true;
      if (selectedLecturer !== 'all') {
        matchesLecturer = Array.isArray(item._lecturerIds) && item._lecturerIds.includes(selectedLecturer);
      }

      // Filter by search
      const textToSearch = `${item.title} ${item.subtopic} ${item.description} ${item.content} ${item.subject} ${item.category || ''} ${item.year || ''}`.toLowerCase();
      const matchesSearch = textToSearch.includes(query);

      return matchesType && matchesSearch && matchesSubject && matchesCategory && matchesYear && matchesLecturer;
    });

    renderGrid(filtered);
  }

  filterBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      filterBtns.forEach(b => b.classList.remove('active'));
      e.target.classList.add('active');
      currentFilter = e.target.dataset.filter;
      applyFilters();
    });
  });

  searchInput.addEventListener('input', applyFilters);
  if (subjectFilter) {
    subjectFilter.addEventListener('change', applyFilters);
  }
  if (categoryFilter) {
    categoryFilter.addEventListener('change', applyFilters);
  }
  if (yearFilter) {
    yearFilter.addEventListener('change', applyFilters);
  }
  if (lecturerFilter) {
    lecturerFilter.addEventListener('change', applyFilters);
  }

  // Init
  loadData();
});
