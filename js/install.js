// ============================================
// PrepTrack - "Install app" button
// Android and desktop Chrome/Edge: opens the browser's install prompt.
// iPhone, iPad and other browsers: shows the steps, since they have no prompt.
// ============================================

(() => {
  const installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // No button inside the installed app, or on top of a running exam.
  if (installed || /\/exam(\.html)?$/.test(location.pathname)) return;

  const DISMISSED = 'preptrack_install_dismissed';
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isInApp = /FBAN|FBAV|Instagram|Line\/|; wv\)/.test(ua);
  let deferredPrompt = null;
  let bar = null;

  const dismissed = () => { try { return sessionStorage.getItem(DISMISSED) === '1'; } catch { return false; } };

  const steps = () => {
    if (isInApp) return ['Open the menu of this in-app browser.', `Choose “Open in ${isIOS ? 'Safari' : 'Chrome'}”.`, 'Tap “Install app” there.'];
    if (isIOS) return ['Tap the Share button in your browser. It may be inside the “…” menu.', 'Choose “Add to Home Screen”. Scroll down or tap “View More” if you don’t see it.', 'Tap “Add”.'];
    return ['Open your browser menu.', 'Choose “Install app” or “Add to Home screen”.', 'If neither is there, PrepTrack may already be installed, or you need Chrome, Edge or Safari.'];
  };

  const showSteps = () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'pt-install-dialog';
    dialog.setAttribute('aria-labelledby', 'ptInstallTitle');
    dialog.innerHTML = `
      <h2 id="ptInstallTitle">Install PrepTrack</h2>
      <ol>${steps().map(s => `<li>${s}</li>`).join('')}</ol>
      <button type="button">Close</button>`;
    dialog.querySelector('button').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.showModal();
  };

  const install = async () => {
    if (!deferredPrompt) { showSteps(); return; }
    const prompt = deferredPrompt;
    deferredPrompt = null; // a prompt can only be used once
    prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === 'accepted') bar?.remove();
  };

  const show = () => {
    if (bar || dismissed()) return;
    const style = document.createElement('style');
    style.textContent = `
      .pt-install { position: fixed; z-index: 900; left: 16px; bottom: calc(16px + env(safe-area-inset-bottom, 0px));
        display: flex; align-items: center; border-radius: 999px; background: #0A1118; color: #fff;
        box-shadow: 0 6px 20px rgba(0,0,0,.3); }
      .pt-install button { background: none; border: 0; color: inherit; cursor: pointer; font: 700 14px Inter, Arial, sans-serif; min-height: 48px; }
      .pt-install .pt-install-go { display: flex; align-items: center; gap: 8px; padding: 0 6px 0 16px; }
      .pt-install img { width: 24px; height: 24px; }
      .pt-install .pt-install-x { font-size: 22px; font-weight: 400; width: 44px; }
      .pt-install-dialog { margin: auto; width: min(360px, calc(100vw - 32px)); border: 0; border-radius: 16px; padding: 24px;
        background: #fff; color: #111827; font: 15px/1.5 Inter, Arial, sans-serif; }
      .pt-install-dialog::backdrop { background: rgba(0,0,0,.55); }
      .pt-install-dialog h2 { margin: 0 0 12px; font-size: 19px; color: #111827; }
      .pt-install-dialog ol { margin: 0 0 20px; padding-left: 20px; list-style: decimal; }
      .pt-install-dialog li { margin-bottom: 8px; list-style: decimal; }
      .pt-install-dialog button { width: 100%; min-height: 44px; border: 0; border-radius: 10px; background: #0A1118; color: #fff; font: 700 15px Inter, Arial, sans-serif; cursor: pointer; }
      @media print { .pt-install, .pt-install-dialog { display: none !important; } }`;
    document.head.appendChild(style);

    bar = document.createElement('div');
    bar.className = 'pt-install';
    bar.innerHTML = `
      <button type="button" class="pt-install-go"><img src="/icons/icon-192.png" alt="">Install app</button>
      <button type="button" class="pt-install-x" aria-label="Hide install button">×</button>`;
    bar.querySelector('.pt-install-go').addEventListener('click', install);
    bar.querySelector('.pt-install-x').addEventListener('click', () => {
      try { sessionStorage.setItem(DISMISSED, '1'); } catch { /* private mode */ }
      bar.remove();
    });
    document.body.appendChild(bar);
  };

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    if (document.body) show();
  });
  window.addEventListener('appinstalled', () => bar?.remove());
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
  else show();
})();
