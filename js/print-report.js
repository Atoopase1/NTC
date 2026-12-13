// ============================================
// PrepTrack - Shared report printing
// Prints from the current page. Pop-up windows that are closed after
// print() make phones drop the print dialog, because print() does not
// wait for the user there.
// ============================================

(() => {
  const ROOT_ID = 'printRoot';
  const STYLE_ID = 'printReportStyle';
  let originalTitle = null;

  window.escapePrintHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  // The report stays in the page until the user touches it again.
  // Removing it on a timer or on "afterprint" can blank the preview on Android.
  const cleanup = () => {
    document.removeEventListener('pointerdown', cleanup, true);
    document.removeEventListener('keydown', cleanup, true);
    document.documentElement.classList.remove('has-print-report');
    document.getElementById(ROOT_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    if (originalTitle !== null) document.title = originalTitle;
    originalTitle = null;
  };

  // iOS sets navigator.standalone only for apps opened from the Home Screen.
  const sharePdf = (title, blob) => {
    const name = `${title.replace(/[\\/:*?"<>|]+/g, '').trim() || 'report'}.pdf`;
    const file = new File([blob], name, { type: 'application/pdf' });
    if (!navigator.canShare?.({ files: [file] })) {
      window.showToast?.('To print, open PrepTrack in Safari and tap Print again.', 'error');
      return;
    }
    navigator.share({ files: [file], title }).catch(e => {
      if (e.name === 'AbortError') return; // the user closed the share sheet
      console.error(e);
      window.showToast?.('Could not open the report. Open PrepTrack in Safari to print.', 'error');
    });
  };

  // Must be called directly from a tap (no await before it), or iOS may block it.
  window.printReport = ({ title, html, pdf, css = '', page = 'size: A4 portrait; margin: 12mm;' }) => {
    cleanup();
    if (navigator.standalone === true && pdf) {
      sharePdf(title, pdf());
      return;
    }

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${ROOT_ID} { display: none; }
      @media print {
        @page { ${page} }
        html.has-print-report, html.has-print-report body {
          display: block !important; width: auto !important; height: auto !important;
          min-height: 0 !important; margin: 0 !important; padding: 0 !important;
          overflow: visible !important; position: static !important;
          background: #fff !important; color: #000 !important;
        }
        html.has-print-report body > *:not(#${ROOT_ID}) { display: none !important; }
        #${ROOT_ID} {
          display: block !important; font-family: Inter, Arial, sans-serif; color: #000;
          -webkit-print-color-adjust: exact; print-color-adjust: exact;
        }
        ${css}
      }`;

    const root = document.createElement('div');
    root.id = ROOT_ID;
    root.innerHTML = html;

    document.head.appendChild(style);
    document.body.appendChild(root);
    document.documentElement.classList.add('has-print-report');
    originalTitle = document.title;
    document.title = title; // default file name for "Save as PDF"

    document.addEventListener('pointerdown', cleanup, true);
    document.addEventListener('keydown', cleanup, true);
    window.print();
  };
})();
