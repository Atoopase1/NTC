// ============================================
// PREPTRACK - Integrated Document Reader
// Supports:
//   1. Uploaded PDFs via PDF.js (zoom, fullscreen, page nav,
//      continuous scroll, thumbnails, text search, mobile-responsive)
//   2. Google Drive PDFs, Google Docs & Google Slides via embedded
//      preview inside the same PrepTrack reader shell.
// ============================================

(function (root) {
  'use strict';

  if (root.pdfjsLib && !root.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    root.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  let state = {
    mode: null, // 'pdf' | 'drive'
    item: null,
    pdfDoc: null,
    renderToken: 0,
    numPages: 0,
    currentPage: 1,
    zoomMode: 'fit', // 'fit' or numeric string e.g. '1', '1.25'
    numericScale: 1.0,
    pageSlots: [], // { pageNum, wrapper, canvas, textLayer, renderedScale, rendering, pageObj }
    thumbSlots: [], // { pageNum, el, canvas, rendered }
    pageObserver: null,
    thumbObserver: null,
    pageTextCache: new Map(), // pageNum -> { fullText, items }
    searchQuery: '',
    searchMatches: [], // [{ pageNum, occurrenceInPage }]
    activeMatchIndex: -1,
    thumbsOpen: false,
    driveLoadTimer: null,
    resizeTimer: null
  };

  function el(id) {
    return document.getElementById(id);
  }

  function clearPdfState() {
    state.renderToken++;
    if (state.pageObserver) {
      state.pageObserver.disconnect();
      state.pageObserver = null;
    }
    if (state.thumbObserver) {
      state.thumbObserver.disconnect();
      state.thumbObserver = null;
    }
    if (state.pdfDoc && typeof state.pdfDoc.destroy === 'function') {
      try { state.pdfDoc.destroy(); } catch (e) {}
    }
    state.pdfDoc = null;
    state.numPages = 0;
    state.currentPage = 1;
    state.pageSlots = [];
    state.thumbSlots = [];
    state.pageTextCache.clear();
    state.searchQuery = '';
    state.searchMatches = [];
    state.activeMatchIndex = -1;

    const pdfContainer = el('pdfContainer');
    if (pdfContainer) pdfContainer.innerHTML = '';
    const thumbsList = el('pdfThumbnailsList');
    if (thumbsList) thumbsList.innerHTML = '';
    const searchInput = el('pdfSearchInput');
    if (searchInput) searchInput.value = '';
    const searchCount = el('pdfSearchCount');
    if (searchCount) searchCount.textContent = '';
  }

  function clearDriveState() {
    clearTimeout(state.driveLoadTimer);
    const frame = el('driveViewerFrame');
    if (frame) {
      frame.onload = null;
      frame.onerror = null;
      frame.src = 'about:blank';
    }
    const errEl = el('driveErrorState');
    if (errEl) errEl.style.display = 'none';
    const loadEl = el('driveLoadingState');
    if (loadEl) loadEl.style.display = 'none';
  }

  function setReaderDescription(item) {
    const bar = el('docReaderDescBar');
    const textEl = el('docReaderDescText');
    const toggleBtn = el('docReaderDescToggle');
    if (!bar || !textEl) return;
    const desc = String((item && (item.content || item.description)) || '').trim();
    if (!desc) {
      bar.style.display = 'none';
      textEl.textContent = '';
      textEl.classList.remove('expanded');
      if (toggleBtn) toggleBtn.style.display = 'none';
      return;
    }
    textEl.textContent = desc;
    textEl.classList.remove('expanded');
    bar.style.display = 'flex';
    if (toggleBtn) {
      toggleBtn.textContent = 'Read more';
      const needsToggle = desc.length > 140 || desc.includes('\n');
      toggleBtn.style.display = needsToggle ? 'inline-block' : 'none';
    }
  }

  function closeReader() {
    const modal = el('modalPdf');
    if (modal) modal.classList.remove('active');
    if (document.fullscreenElement === modal && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    clearPdfState();
    clearDriveState();
    setReaderDescription(null);
    state.mode = null;
    state.item = null;
  }

  function updateFullscreenIcon() {
    const btn = el('docFullscreenBtn');
    const modal = el('modalPdf');
    if (!btn || !modal) return;
    const isFs = document.fullscreenElement === modal;
    btn.title = isFs ? 'Exit Fullscreen' : 'Fullscreen';
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML = isFs
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  }

  function toggleFullscreen() {
    const modal = el('modalPdf');
    if (!modal) return;
    if (document.fullscreenElement === modal) {
      document.exitFullscreen && document.exitFullscreen().catch(() => {});
    } else if (modal.requestFullscreen) {
      modal.requestFullscreen().catch(() => {});
    } else if (modal.webkitRequestFullscreen) {
      modal.webkitRequestFullscreen();
    }
  }

  function setThumbsOpen(open) {
    state.thumbsOpen = !!open;
    const panel = el('pdfThumbnailsPanel');
    const btn = el('pdfThumbToggleBtn');
    if (panel) panel.classList.toggle('open', state.thumbsOpen);
    if (btn) btn.classList.toggle('active', state.thumbsOpen);
  }

  function setActivePageUI(pageNum) {
    const clamped = Math.max(1, Math.min(state.numPages || 1, pageNum));
    state.currentPage = clamped;

    const input = el('pdfPageInput');
    if (input && document.activeElement !== input) {
      input.value = String(clamped);
    }
    const prevBtn = el('pdfPrevPageBtn');
    const nextBtn = el('pdfNextPageBtn');
    if (prevBtn) prevBtn.disabled = clamped <= 1;
    if (nextBtn) nextBtn.disabled = clamped >= state.numPages;

    state.thumbSlots.forEach(slot => {
      slot.el.classList.toggle('active', slot.pageNum === clamped);
    });
  }

  function scrollToPage(pageNum) {
    const slot = state.pageSlots.find(s => s.pageNum === pageNum);
    if (!slot || !slot.wrapper) return;
    slot.wrapper.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActivePageUI(pageNum);
    ensurePageRendered(slot);
  }

  async function computeScaleForPage(page) {
    const container = el('pdfContainer');
    const unscaled = page.getViewport({ scale: 1 });
    if (state.zoomMode === 'fit') {
      const containerWidth = container ? Math.max(280, container.clientWidth - 36) : 800;
      const maxFitWidth = Math.min(containerWidth, 980);
      return Math.max(0.45, Math.min(2.5, maxFitWidth / unscaled.width));
    }
    const parsed = parseFloat(state.zoomMode);
    return Number.isFinite(parsed) ? Math.max(0.5, Math.min(3.0, parsed)) : 1.25;
  }

  function updateSlotDimensions(slot, page) {
    const scale = state.numericScale;
    const viewport = page.getViewport({ scale });
    slot.wrapper.style.width = `${Math.floor(viewport.width)}px`;
    slot.wrapper.style.height = `${Math.floor(viewport.height)}px`;
  }

  async function ensurePageRendered(slot) {
    if (!state.pdfDoc || !slot) return;
    if (slot.rendering) return;
    if (slot.renderedScale === state.numericScale) {
      if (state.searchQuery) applySearchHighlightToSlot(slot);
      return;
    }

    slot.rendering = true;
    const token = state.renderToken;

    try {
      const page = slot.pageObj || await state.pdfDoc.getPage(slot.pageNum);
      slot.pageObj = page;
      if (token !== state.renderToken) return;

      const scale = state.numericScale;
      const viewport = page.getViewport({ scale });
      const outputScale = Math.min(window.devicePixelRatio || 1, 2.5);

      slot.wrapper.style.width = `${Math.floor(viewport.width)}px`;
      slot.wrapper.style.height = `${Math.floor(viewport.height)}px`;

      const canvas = slot.canvas;
      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      const ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      const renderContext = {
        canvasContext: ctx,
        viewport,
        transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null
      };

      await page.render(renderContext).promise;
      if (token !== state.renderToken) return;

      // Render selectable/searchable text layer
      await renderTextLayerForSlot(slot, page, viewport, token);
      slot.renderedScale = scale;
      slot.wrapper.classList.add('rendered');

      if (state.searchQuery) {
        applySearchHighlightToSlot(slot);
      }
    } catch (err) {
      console.warn(`PDF page ${slot.pageNum} render warning:`, err);
    } finally {
      slot.rendering = false;
    }
  }

  async function renderTextLayerForSlot(slot, page, viewport, token) {
    if (!slot.textLayer) return;
    slot.textLayer.innerHTML = '';
    slot.textLayer.style.width = `${Math.floor(viewport.width)}px`;
    slot.textLayer.style.height = `${Math.floor(viewport.height)}px`;
    slot.textLayer.style.setProperty('--scale-factor', String(viewport.scale));

    try {
      const textContent = await page.getTextContent();
      if (token !== state.renderToken) return;

      if (!state.pageTextCache.has(slot.pageNum)) {
        state.pageTextCache.set(slot.pageNum, textContent);
      }

      if (root.pdfjsLib && typeof root.pdfjsLib.renderTextLayer === 'function') {
        const task = root.pdfjsLib.renderTextLayer({
          textContentSource: textContent,
          container: slot.textLayer,
          viewport,
          textDivs: []
        });
        if (task && task.promise) await task.promise;
      }
    } catch (e) {
      // Text layer is optional enhancement; canvas stays visible
    }
  }

  async function renderThumbnail(slot) {
    if (!state.pdfDoc || !slot || slot.rendered) return;
    slot.rendered = true;
    const token = state.renderToken;
    try {
      const page = await state.pdfDoc.getPage(slot.pageNum);
      if (token !== state.renderToken) return;
      const viewport = page.getViewport({ scale: 0.28 });
      const canvas = slot.canvas;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
    } catch (e) {
      slot.rendered = false;
    }
  }

  function applySearchHighlightToSlot(slot) {
    if (!slot || !slot.textLayer) return;
    const spans = slot.textLayer.querySelectorAll('span');
    const q = state.searchQuery.trim().toLowerCase();
    const activeMatch = state.searchMatches[state.activeMatchIndex];

    let matchCounterOnPage = 0;
    spans.forEach(span => {
      const raw = span.textContent || '';
      if (!q) {
        if (span.dataset.origText !== undefined) {
          span.textContent = span.dataset.origText;
          delete span.dataset.origText;
        }
        return;
      }
      if (span.dataset.origText === undefined) {
        span.dataset.origText = raw;
      }
      const orig = span.dataset.origText;
      const lower = orig.toLowerCase();
      if (!lower.includes(q)) {
        span.textContent = orig;
        return;
      }

      const frag = document.createDocumentFragment();
      let idx = 0;
      while (idx < orig.length) {
        const foundAt = lower.indexOf(q, idx);
        if (foundAt === -1) {
          frag.appendChild(document.createTextNode(orig.slice(idx)));
          break;
        }
        if (foundAt > idx) {
          frag.appendChild(document.createTextNode(orig.slice(idx, foundAt)));
        }
        const mark = document.createElement('mark');
        mark.className = 'pdf-search-highlight';
        if (activeMatch && activeMatch.pageNum === slot.pageNum && activeMatch.occurrenceInPage === matchCounterOnPage) {
          mark.classList.add('active');
        }
        mark.textContent = orig.slice(foundAt, foundAt + q.length);
        frag.appendChild(mark);
        matchCounterOnPage++;
        idx = foundAt + q.length;
      }
      span.innerHTML = '';
      span.appendChild(frag);
    });
  }

  async function runPdfSearch(query) {
    state.searchQuery = String(query || '').trim();
    state.searchMatches = [];
    state.activeMatchIndex = -1;

    const countEl = el('pdfSearchCount');
    if (!state.searchQuery || !state.pdfDoc) {
      state.pageSlots.forEach(applySearchHighlightToSlot);
      if (countEl) countEl.textContent = '';
      return;
    }

    const q = state.searchQuery.toLowerCase();
    const token = state.renderToken;
    if (countEl) countEl.textContent = 'Searching...';

    for (let p = 1; p <= state.numPages; p++) {
      if (token !== state.renderToken) return;
      let textContent = state.pageTextCache.get(p);
      if (!textContent) {
        try {
          const page = await state.pdfDoc.getPage(p);
          textContent = await page.getTextContent();
          state.pageTextCache.set(p, textContent);
        } catch (e) {
          continue;
        }
      }
      let occ = 0;
      (textContent.items || []).forEach(item => {
        const str = String(item.str || '').toLowerCase();
        let pos = 0;
        while (pos < str.length) {
          const found = str.indexOf(q, pos);
          if (found === -1) break;
          state.searchMatches.push({ pageNum: p, occurrenceInPage: occ });
          occ++;
          pos = found + q.length;
        }
      });
    }

    if (token !== state.renderToken) return;

    if (state.searchMatches.length === 0) {
      if (countEl) countEl.textContent = '0 matches';
      state.pageSlots.forEach(applySearchHighlightToSlot);
      return;
    }

    state.activeMatchIndex = 0;
    await jumpToSearchMatch(0);
  }

  async function jumpToSearchMatch(index) {
    if (!state.searchMatches.length) return;
    const total = state.searchMatches.length;
    state.activeMatchIndex = ((index % total) + total) % total;
    const match = state.searchMatches[state.activeMatchIndex];
    const countEl = el('pdfSearchCount');
    if (countEl) countEl.textContent = `${state.activeMatchIndex + 1} / ${total}`;

    const slot = state.pageSlots.find(s => s.pageNum === match.pageNum);
    if (slot) {
      scrollToPage(match.pageNum);
      await ensurePageRendered(slot);
      state.pageSlots.forEach(applySearchHighlightToSlot);
      const activeMark = slot.textLayer && slot.textLayer.querySelector('mark.pdf-search-highlight.active');
      if (activeMark) {
        activeMark.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  async function applyZoom(newZoomMode) {
    state.zoomMode = newZoomMode;
    const zoomSelect = el('pdfZoomSelect');
    if (zoomSelect) {
      const optExists = Array.from(zoomSelect.options).some(o => o.value === String(newZoomMode));
      if (optExists) zoomSelect.value = String(newZoomMode);
    }

    if (!state.pdfDoc || !state.pageSlots.length) return;
    const firstPage = state.pageSlots[0].pageObj || await state.pdfDoc.getPage(1);
    state.pageSlots[0].pageObj = firstPage;
    state.numericScale = await computeScaleForPage(firstPage);

    const anchorPage = state.currentPage;
    for (const slot of state.pageSlots) {
      slot.renderedScale = null;
      if (slot.pageObj) {
        updateSlotDimensions(slot, slot.pageObj);
      } else {
        const vp = firstPage.getViewport({ scale: state.numericScale });
        slot.wrapper.style.width = `${Math.floor(vp.width)}px`;
        slot.wrapper.style.height = `${Math.floor(vp.height)}px`;
      }
    }

    // Re-render current and adjacent pages first
    const priorityNums = [anchorPage, anchorPage - 1, anchorPage + 1].filter(n => n >= 1 && n <= state.numPages);
    for (const n of priorityNums) {
      const slot = state.pageSlots.find(s => s.pageNum === n);
      if (slot) await ensurePageRendered(slot);
    }
    const anchorSlot = state.pageSlots.find(s => s.pageNum === anchorPage);
    if (anchorSlot) anchorSlot.wrapper.scrollIntoView({ block: 'start' });
  }

  function stepZoom(delta) {
    const steps = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5];
    const current = state.numericScale || 1.0;
    if (delta > 0) {
      const next = steps.find(s => s > current + 0.04) || steps[steps.length - 1];
      applyZoom(String(next));
    } else {
      const prev = [...steps].reverse().find(s => s < current - 0.04) || steps[0];
      applyZoom(String(prev));
    }
  }

  function setupScrollTracking() {
    const pdfContainer = el('pdfContainer');
    if (!pdfContainer) return;

    if (state.pageObserver) state.pageObserver.disconnect();
    state.pageObserver = new IntersectionObserver((entries) => {
      let bestEntry = null;
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const pageNum = parseInt(entry.target.dataset.pageNum, 10);
          const slot = state.pageSlots.find(s => s.pageNum === pageNum);
          if (slot) ensurePageRendered(slot);
          if (!bestEntry || entry.intersectionRatio > bestEntry.intersectionRatio) {
            bestEntry = entry;
          }
        }
      });
      if (bestEntry) {
        const pageNum = parseInt(bestEntry.target.dataset.pageNum, 10);
        if (pageNum) setActivePageUI(pageNum);
      }
    }, {
      root: pdfContainer,
      rootMargin: '350px 0px',
      threshold: [0.1, 0.35, 0.65]
    });

    state.pageSlots.forEach(slot => state.pageObserver.observe(slot.wrapper));
  }

  function setupThumbnailObserver() {
    const list = el('pdfThumbnailsList');
    if (!list) return;
    if (state.thumbObserver) state.thumbObserver.disconnect();
    state.thumbObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const pageNum = parseInt(entry.target.dataset.pageNum, 10);
          const slot = state.thumbSlots.find(s => s.pageNum === pageNum);
          if (slot) renderThumbnail(slot);
        }
      });
    }, {
      root: el('pdfThumbnailsPanel'),
      rootMargin: '200px 0px',
      threshold: 0.05
    });
    state.thumbSlots.forEach(slot => state.thumbObserver.observe(slot.el));
  }

  async function openUploadedPdf(item) {
    state.mode = 'pdf';
    state.item = item;
    clearPdfState();
    clearDriveState();

    const modal = el('modalPdf');
    const pdfContainer = el('pdfContainer');
    const driveContainer = el('driveViewerContainer');
    const pdfToolbar = el('pdfToolbar');
    const driveToolbar = el('driveToolbar');
    const downloadBtn = el('pdfDownloadBtn');
    const searchBar = el('pdfSearchBar');

    if (pdfToolbar) pdfToolbar.style.display = 'flex';
    if (driveToolbar) driveToolbar.style.display = 'none';
    if (pdfContainer) pdfContainer.style.display = 'flex';
    if (driveContainer) driveContainer.style.display = 'none';
    if (searchBar) searchBar.style.display = 'none';
    setThumbsOpen(window.innerWidth >= 1024);

    if (downloadBtn) {
      downloadBtn.style.display = 'flex';
      downloadBtn.dataset.url = item.media_url;
    }

    el('modalPdfTitle').textContent = item.title || item.subtopic || 'PDF Document';
    const metaEl = el('docReaderMeta');
    if (metaEl) {
      metaEl.textContent = [item.subject, item.category, item.year, 'PDF Document'].filter(Boolean).join(' • ');
    }
    setReaderDescription(item);

    if (modal) modal.classList.add('active');
    updateFullscreenIcon();

    pdfContainer.innerHTML = '<div class="doc-reader-loading"><div class="spinner spinner-lg"></div><p>Loading PDF document...</p></div>';
    const token = ++state.renderToken;

    try {
      if (!root.pdfjsLib) throw new Error('PDF.js viewer library failed to load.');
      const loadingTask = root.pdfjsLib.getDocument({ url: item.media_url, withCredentials: false });
      const pdfDoc = await loadingTask.promise;
      if (token !== state.renderToken) {
        pdfDoc.destroy && pdfDoc.destroy();
        return;
      }

      state.pdfDoc = pdfDoc;
      state.numPages = pdfDoc.numPages;
      state.zoomMode = 'fit';

      const zoomSelect = el('pdfZoomSelect');
      if (zoomSelect) zoomSelect.value = 'fit';
      const pageCountEl = el('pdfPageCount');
      if (pageCountEl) pageCountEl.textContent = String(pdfDoc.numPages);
      const pageInput = el('pdfPageInput');
      if (pageInput) {
        pageInput.max = String(pdfDoc.numPages);
        pageInput.value = '1';
      }

      const firstPage = await pdfDoc.getPage(1);
      if (token !== state.renderToken) return;
      state.numericScale = await computeScaleForPage(firstPage);
      const defaultViewport = firstPage.getViewport({ scale: state.numericScale });

      pdfContainer.innerHTML = '';
      const thumbsList = el('pdfThumbnailsList');
      if (thumbsList) thumbsList.innerHTML = '';

      for (let p = 1; p <= pdfDoc.numPages; p++) {
        const wrapper = document.createElement('div');
        wrapper.className = 'pdf-page-container';
        wrapper.dataset.pageNum = String(p);
        wrapper.style.width = `${Math.floor(defaultViewport.width)}px`;
        wrapper.style.height = `${Math.floor(defaultViewport.height)}px`;

        const canvas = document.createElement('canvas');
        canvas.className = 'pdf-page-canvas';

        const textLayer = document.createElement('div');
        textLayer.className = 'textLayer';

        const pageBadge = document.createElement('div');
        pageBadge.className = 'pdf-page-badge';
        pageBadge.textContent = `Page ${p}`;

        wrapper.appendChild(canvas);
        wrapper.appendChild(textLayer);
        wrapper.appendChild(pageBadge);
        pdfContainer.appendChild(wrapper);

        state.pageSlots.push({
          pageNum: p,
          wrapper,
          canvas,
          textLayer,
          renderedScale: null,
          rendering: false,
          pageObj: p === 1 ? firstPage : null
        });

        if (thumbsList) {
          const thumbEl = document.createElement('button');
          thumbEl.type = 'button';
          thumbEl.className = `pdf-thumb-item${p === 1 ? ' active' : ''}`;
          thumbEl.dataset.pageNum = String(p);
          const thumbCanvas = document.createElement('canvas');
          const thumbLabel = document.createElement('span');
          thumbLabel.textContent = String(p);
          thumbEl.appendChild(thumbCanvas);
          thumbEl.appendChild(thumbLabel);
          thumbEl.addEventListener('click', () => {
            scrollToPage(p);
            if (window.innerWidth < 768) setThumbsOpen(false);
          });
          thumbsList.appendChild(thumbEl);
          state.thumbSlots.push({ pageNum: p, el: thumbEl, canvas: thumbCanvas, rendered: false });
        }
      }

      setActivePageUI(1);
      setupScrollTracking();
      setupThumbnailObserver();
      // Immediately render first 2 pages for instant readability
      if (state.pageSlots[0]) await ensurePageRendered(state.pageSlots[0]);
      if (state.pageSlots[1]) ensurePageRendered(state.pageSlots[1]);
    } catch (e) {
      if (token !== state.renderToken) return;
      console.error('PDF viewer error:', e);
      pdfContainer.innerHTML = `
        <div class="doc-reader-error">
          <svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          <h3>Unable to render PDF</h3>
          <p>The document may be corrupted, restricted, or temporarily unreachable.</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:12px;">
            <button type="button" class="btn btn-primary" onclick="window.PrepTrackReader.retry()">Retry</button>
            <button type="button" class="btn btn-outline" onclick="window.downloadMedia('${String(item.media_url || '').replace(/'/g, "\\'")}', '${String(item.title || 'document').replace(/'/g, "\\'")}')">Download PDF</button>
          </div>
        </div>
      `;
    }
  }

  function showDriveError(title, message) {
    const loadEl = el('driveLoadingState');
    const errEl = el('driveErrorState');
    const errTitle = el('driveErrorTitle');
    const errMsg = el('driveErrorMsg');
    if (loadEl) loadEl.style.display = 'none';
    if (errTitle) errTitle.textContent = title || 'Document Cannot Be Embedded';
    if (errMsg) errMsg.textContent = message || 'This Google Drive document could not be displayed inside PrepTrack. Check that the link is valid and sharing permissions allow viewing.';
    if (errEl) errEl.style.display = 'flex';
  }

  function openGoogleDrive(item) {
    state.mode = 'drive';
    state.item = item;
    clearPdfState();
    clearDriveState();

    const modal = el('modalPdf');
    const pdfContainer = el('pdfContainer');
    const driveContainer = el('driveViewerContainer');
    const pdfToolbar = el('pdfToolbar');
    const driveToolbar = el('driveToolbar');
    const downloadBtn = el('pdfDownloadBtn');
    const searchBar = el('pdfSearchBar');
    const thumbsPanel = el('pdfThumbnailsPanel');

    if (pdfToolbar) pdfToolbar.style.display = 'none';
    if (driveToolbar) driveToolbar.style.display = 'flex';
    if (pdfContainer) pdfContainer.style.display = 'none';
    if (driveContainer) driveContainer.style.display = 'flex';
    if (searchBar) searchBar.style.display = 'none';
    if (thumbsPanel) thumbsPanel.classList.remove('open');
    if (downloadBtn) downloadBtn.style.display = 'none';

    const docsUtil = root.PrepTrackDocs;
    const rawUrl = item.drive_url || item.media_url || item.embed_url || '';
    const parsed = docsUtil ? docsUtil.parseGoogleDriveUrl(rawUrl) : null;
    const embedUrl = item.embed_url || (parsed && parsed.valid ? parsed.embedUrl : null);

    let typeLabel = 'Google Drive Document';
    if ((item.drive_doc_type || (parsed && parsed.driveDocType)) === 'doc') typeLabel = 'Google Docs';
    else if ((item.drive_doc_type || (parsed && parsed.driveDocType)) === 'slides') typeLabel = 'Google Slides';
    else if ((item.drive_doc_type || (parsed && parsed.driveDocType)) === 'pdf') typeLabel = 'Google Drive PDF';

    el('modalPdfTitle').textContent = item.title || item.subtopic || typeLabel;
    const metaEl = el('docReaderMeta');
    if (metaEl) {
      metaEl.textContent = [item.subject, item.category, item.year, typeLabel].filter(Boolean).join(' • ');
    }
    const driveTypeBadge = el('driveTypeBadge');
    if (driveTypeBadge) driveTypeBadge.textContent = typeLabel;
    setReaderDescription(item);

    if (modal) modal.classList.add('active');
    updateFullscreenIcon();

    if (!embedUrl || (parsed && !parsed.valid && !item.embed_url)) {
      showDriveError(
        'Document Cannot Be Embedded',
        (parsed && parsed.error) || 'This Google Drive link cannot be embedded inside PrepTrack. Please notify your instructor.'
      );
      return;
    }

    const loadEl = el('driveLoadingState');
    const errEl = el('driveErrorState');
    const frame = el('driveViewerFrame');
    if (loadEl) loadEl.style.display = 'flex';
    if (errEl) errEl.style.display = 'none';

    if (frame) {
      let loaded = false;
      frame.onload = () => {
        loaded = true;
        clearTimeout(state.driveLoadTimer);
        if (loadEl) loadEl.style.display = 'none';
      };
      frame.onerror = () => {
        clearTimeout(state.driveLoadTimer);
        showDriveError(
          'Unable to Access Google Drive Document',
          'This document could not be embedded. It may require permission from the owner or have embedding restricted.'
        );
      };
      state.driveLoadTimer = setTimeout(() => {
        if (!loaded) {
          if (loadEl) loadEl.style.display = 'none';
        }
      }, 12000);
      frame.src = embedUrl;
    }
  }

  function openDocument(itemOrUrl, fallbackTitle) {
    if (typeof itemOrUrl === 'string') {
      const raw = itemOrUrl;
      const docsUtil = root.PrepTrackDocs;
      const parsed = docsUtil ? docsUtil.parseGoogleDriveUrl(raw) : null;
      if (parsed && parsed.valid) {
        return openGoogleDrive({
          title: fallbackTitle || parsed.label,
          drive_url: raw,
          embed_url: parsed.embedUrl,
          drive_doc_type: parsed.driveDocType,
          source_type: 'google_drive'
        });
      }
      return openUploadedPdf({
        title: fallbackTitle || 'PDF Document',
        media_url: raw,
        source_type: 'pdf_upload'
      });
    }

    const item = itemOrUrl;
    if (!item) return;

    const isDrive = item.source_type === 'google_drive' ||
      (item.drive_url && /drive\.google\.com|docs\.google\.com/i.test(item.drive_url)) ||
      (item.media_url && /drive\.google\.com|docs\.google\.com/i.test(item.media_url));

    if (isDrive) {
      openGoogleDrive(item);
    } else {
      openUploadedPdf(item);
    }
  }

  function bindEvents() {
    document.addEventListener('fullscreenchange', updateFullscreenIcon);

    el('docFullscreenBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFullscreen();
    });

    el('pdfThumbToggleBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      setThumbsOpen(!state.thumbsOpen);
    });

    el('pdfPrevPageBtn')?.addEventListener('click', () => {
      if (state.currentPage > 1) scrollToPage(state.currentPage - 1);
    });

    el('pdfNextPageBtn')?.addEventListener('click', () => {
      if (state.currentPage < state.numPages) scrollToPage(state.currentPage + 1);
    });

    el('pdfPageInput')?.addEventListener('change', (e) => {
      const val = parseInt(e.target.value, 10);
      if (Number.isFinite(val)) {
        const target = Math.max(1, Math.min(state.numPages || 1, val));
        scrollToPage(target);
      } else {
        e.target.value = String(state.currentPage);
      }
    });

    el('pdfZoomOutBtn')?.addEventListener('click', () => stepZoom(-1));
    el('pdfZoomInBtn')?.addEventListener('click', () => stepZoom(1));
    el('pdfZoomSelect')?.addEventListener('change', (e) => applyZoom(e.target.value));

    const searchBar = el('pdfSearchBar');
    const searchInput = el('pdfSearchInput');
    let searchTimer = null;

    el('pdfSearchToggleBtn')?.addEventListener('click', () => {
      if (!searchBar) return;
      const open = searchBar.style.display === 'flex';
      searchBar.style.display = open ? 'none' : 'flex';
      if (!open && searchInput) {
        searchInput.focus();
      } else if (open) {
        runPdfSearch('');
      }
    });

    el('pdfSearchCloseBtn')?.addEventListener('click', () => {
      if (searchBar) searchBar.style.display = 'none';
      if (searchInput) searchInput.value = '';
      runPdfSearch('');
    });

    searchInput?.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runPdfSearch(searchInput.value), 250);
    });

    searchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (state.searchMatches.length) {
          jumpToSearchMatch(state.activeMatchIndex + (e.shiftKey ? -1 : 1));
        } else {
          runPdfSearch(searchInput.value);
        }
      }
    });

    el('pdfSearchPrevBtn')?.addEventListener('click', () => {
      jumpToSearchMatch(state.activeMatchIndex - 1);
    });

    el('pdfSearchNextBtn')?.addEventListener('click', () => {
      jumpToSearchMatch(state.activeMatchIndex + 1);
    });

    el('driveReloadBtn')?.addEventListener('click', () => {
      if (state.item) openGoogleDrive(state.item);
    });

    el('driveRetryBtn')?.addEventListener('click', () => {
      if (state.item) openGoogleDrive(state.item);
    });

    el('drivePermissionInfoBtn')?.addEventListener('click', () => {
      showDriveError(
        'Access Restricted or Unavailable',
        'Google Drive enforces the document owner’s sharing permissions. If you see a sign-in or access denied message, please ask your instructor to set sharing to "Anyone with the link can view".'
      );
    });

    el('docReaderDescToggle')?.addEventListener('click', () => {
      const textEl = el('docReaderDescText');
      const btn = el('docReaderDescToggle');
      if (!textEl || !btn) return;
      const expanded = textEl.classList.toggle('expanded');
      btn.textContent = expanded ? 'Show less' : 'Read more';
    });

    window.addEventListener('resize', () => {
      if (state.mode === 'pdf' && state.zoomMode === 'fit' && el('modalPdf')?.classList.contains('active')) {
        clearTimeout(state.resizeTimer);
        state.resizeTimer = setTimeout(() => applyZoom('fit'), 200);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }

  root.PrepTrackReader = {
    openDocument,
    openPdf: openDocument,
    close: closeReader,
    retry: () => state.item && openDocument(state.item)
  };
})(window);
