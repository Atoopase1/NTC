/* UENR Campus Map — compact vertical tab on the right screen edge.
   Self-contained: injects its own CSS + markup, adapts to PrepTrack's theme,
   and lazy-loads the real map (campus-tour.html?mini=1) only when first opened. */
(function () {
    if (document.getElementById('gmCmap')) return;

    var inPages = /\/pages\//.test(window.location.pathname);
    var fullMapUrl = inPages ? 'campus-tour.html' : 'pages/campus-tour.html';
    var miniMapUrl = fullMapUrl + '?mini=1&v=4';

    var css = '' +
    '.gm-cmap{--cmap-accent:#00BDFD;--cmap-card:#ffffff;--cmap-bg3:#E6F6FE;--cmap-text:#0F1E26;--cmap-text2:#4A6270;--cmap-border:#D5E7F0;position:fixed;top:34%;right:0;z-index:280;width:min(86vw,340px);transform:translateX(100%);transition:transform .35s cubic-bezier(.22,.9,.3,1);font-family:var(--font-family,"Inter",sans-serif)}' +
    '[data-theme="dark"] .gm-cmap{--cmap-accent:#00BDFD;--cmap-card:#111C26;--cmap-bg3:#182734;--cmap-text:#ECF6FC;--cmap-text2:#9CB4C4;--cmap-border:#223544}' +
    '.gm-cmap.open{transform:translateX(0)}' +
    '.gm-cmap.gm-hidden{transform:translateX(calc(100% + 56px))}' +
    '.gm-cmap-tab{position:absolute;left:-42px;top:0;width:42px;padding:0;border:2px solid var(--cmap-accent);border-right:0;cursor:pointer;background:linear-gradient(var(--cmap-accent),var(--cmap-accent)) 0 0/100% 44px no-repeat var(--cmap-card);color:var(--cmap-text);border-radius:18px 0 0 18px;box-shadow:-3px 3px 14px rgba(0,0,0,.22);display:flex;flex-direction:column;align-items:center;overflow:hidden;-webkit-tap-highlight-color:transparent}' +
    '.gm-cmap-cap{width:100%;height:42px;background:var(--cmap-accent);color:#fff;display:flex;align-items:center;justify-content:center;border-radius:0;flex-shrink:0}' +
    '.gm-cmap-cap svg{width:22px;height:22px;fill:#fff;stroke:none}' +
    '.gm-cmap-tab span{writing-mode:vertical-rl;font-size:.76rem;font-weight:700;letter-spacing:.04em;white-space:nowrap;padding:12px 0}' +
    '.gm-cmap-tab .gm-cmap-ic{width:20px;height:20px;margin-bottom:12px;color:var(--cmap-accent);flex-shrink:0}' +
    '.gm-cmap-panel{background:var(--cmap-card);color:var(--cmap-text);border:2px solid var(--cmap-accent);border-right:0;border-radius:0 0 0 16px;box-shadow:-6px 6px 28px rgba(0,0,0,.28);overflow:hidden;display:flex;flex-direction:column}' +
    '.gm-cmap-head{display:flex;align-items:center;justify-content:space-between;padding:.6rem .75rem;border-bottom:1px solid var(--cmap-border);font-weight:700;font-size:.82rem}' +
    '.gm-cmap-head em{font-style:normal;color:var(--cmap-accent)}' +
    '.gm-cmap-x{background:none;border:0;color:var(--cmap-text2);font-size:1.3rem;line-height:1;cursor:pointer;padding:0 .2rem}' +
    '.gm-cmap-frame{height:min(46vh,320px);background:var(--cmap-bg3);position:relative}' +
    '.gm-cmap-frame iframe{width:100%;height:100%;border:0;display:block}' +
    '.gm-cmap-load{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--cmap-text2);font-size:.8rem;pointer-events:none}' +
    '.gm-cmap-foot{padding:.6rem .75rem}' +
    '.gm-cmap-open{display:block;text-align:center;text-decoration:none;background:var(--cmap-accent);color:#fff;font-weight:700;font-size:.85rem;padding:.65rem;border-radius:10px}' +
    '[data-theme="dark"] .gm-cmap-open{color:#000}';
    var st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);

    var pin = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a8 8 0 0 0-8 8c0 6 8 12 8 12s8-6 8-12a8 8 0 0 0-8-8zm0 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/></svg>';
    var mapIc = '<svg class="gm-cmap-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3z"/><path d="M9 3v15M15 6v15"/></svg>';
    var box = document.createElement('div');
    box.id = 'gmCmap';
    box.className = 'gm-cmap';
    box.innerHTML =
        '<button type="button" class="gm-cmap-tab" id="gmCmapTab" aria-expanded="false" aria-controls="gmCmapPanel"><div class="gm-cmap-cap">' + pin + '</div><span>UENR Campus Map</span>' + mapIc + '</button>' +
        '<div class="gm-cmap-panel" id="gmCmapPanel" role="dialog" aria-label="UENR Campus Map">' +
            '<div class="gm-cmap-head"><div>UENR <em>Campus Map</em></div><button type="button" class="gm-cmap-x" id="gmCmapX" aria-label="Close map">&times;</button></div>' +
            '<div class="gm-cmap-frame" id="gmCmapFrame"><div class="gm-cmap-load">Loading map&hellip;</div></div>' +
            '<div class="gm-cmap-foot"><a class="gm-cmap-open" href="' + fullMapUrl + '">Open Full Map</a></div>' +
        '</div>';
    document.body.appendChild(box);

    var loaded = false;
    function setOpen(o) {
        box.classList.toggle('open', o);
        document.getElementById('gmCmapTab').setAttribute('aria-expanded', o ? 'true' : 'false');
        if (o && !loaded) {
            loaded = true;
            var f = document.createElement('iframe');
            f.src = miniMapUrl;
            f.title = 'UENR Campus Map';
            f.loading = 'lazy';
            f.onload = function () { var l = box.querySelector('.gm-cmap-load'); if (l) l.remove(); };
            document.getElementById('gmCmapFrame').appendChild(f);
        }
    }
    document.getElementById('gmCmapTab').addEventListener('click', function () { setOpen(!box.classList.contains('open')); });
    document.getElementById('gmCmapX').addEventListener('click', function () { setOpen(false); });
    document.addEventListener('click', function (e) {
        if (box.classList.contains('open') && !box.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setOpen(false); });

    /* Always visible. It only slides away while the user is actively scrolling (finger / wheel),
       then comes back 2 seconds after the scrolling stops. */
    var hideTimer = null, lastAct = 0, sx = 0, sy = 0, moving = false;
    function hideNow() {
        if (box.classList.contains('open')) return;
        box.classList.add('gm-hidden');
        lastAct = Date.now();
    }
    function showSoon() {
        lastAct = Date.now();
        clearTimeout(hideTimer);
        hideTimer = setTimeout(function () { box.classList.remove('gm-hidden'); }, 2000);
    }
    document.addEventListener('touchstart', function (e) {
        var t = e.touches[0]; if (!t) return;
        sx = t.clientX; sy = t.clientY; moving = false;
    }, { passive: true });
    document.addEventListener('touchmove', function (e) {
        var t = e.touches[0]; if (!t) return;
        var dy = Math.abs(t.clientY - sy), dx = Math.abs(t.clientX - sx);
        if (dy > 10 && dy > dx) { moving = true; clearTimeout(hideTimer); hideNow(); }
    }, { passive: true });
    function endTouch() { if (moving) { moving = false; showSoon(); } }
    document.addEventListener('touchend', endTouch, { passive: true });
    document.addEventListener('touchcancel', endTouch, { passive: true });
    window.addEventListener('wheel', function () { hideNow(); showSoon(); }, { passive: true });
    window.addEventListener('pageshow', function () { box.classList.remove('gm-hidden'); });
    document.addEventListener('visibilitychange', function () { box.classList.remove('gm-hidden'); });
    setInterval(function () {
        if (box.classList.contains('gm-hidden') && Date.now() - lastAct > 3500) box.classList.remove('gm-hidden');
    }, 1000);
})();
