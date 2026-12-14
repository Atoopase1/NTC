// ============================================
// PrepTrack - PDF reports
// iPhone Home Screen apps can ignore window.print(), so there we draw the
// report as a PDF and open the share sheet, which includes Print.
// Drawn on canvas so every character in a name renders, with no libraries.
// ============================================

(() => {
  const SCALE = 2; // canvas pixels per PDF point (144 dpi)
  const FONT = 'Inter, Arial, sans-serif';

  const newPage = (w, h) => {
    const canvas = document.createElement('canvas');
    canvas.width = w * SCALE;
    canvas.height = h * SCALE;
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    return { canvas, ctx };
  };

  // Wraps text to a width, splitting words that are too long on their own.
  const wrap = (ctx, text, width) => {
    const lines = [];
    let line = '';
    String(text).split(/\s+/).forEach(word => {
      const joined = line ? `${line} ${word}` : word;
      if (ctx.measureText(joined).width <= width) { line = joined; return; }
      if (line) lines.push(line);
      line = '';
      for (const ch of word) {
        if (line && ctx.measureText(line + ch).width > width) { lines.push(line); line = ''; }
        line += ch;
      }
    });
    lines.push(line);
    return lines;
  };

  // One full-page JPEG per PDF page.
  const toPdf = (pages, w, h) => {
    const parts = [];
    const offsets = [];
    let length = 0;
    const add = data => {
      const bytes = typeof data === 'string' ? Uint8Array.from(data, c => c.charCodeAt(0)) : data;
      parts.push(bytes);
      length += bytes.length;
    };
    const object = (id, body, stream) => {
      offsets[id] = length;
      add(`${id} 0 obj\n${body}\n`);
      if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); }
      add('endobj\n');
    };

    add('%PDF-1.4\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
    pages.forEach(({ canvas }, i) => {
      const id = 3 + i * 3;
      const jpeg = atob(canvas.toDataURL('image/jpeg', 0.92).split(',')[1]);
      const draw = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${id + 1} 0 R /Resources << /XObject << /P ${id + 2} 0 R >> >> >>`);
      object(id + 1, `<< /Length ${draw.length} >>`, draw);
      object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
    });

    const xref = length;
    const count = 3 + pages.length * 3;
    add(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let id = 1; id < count; id++) add(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  };

  // A4 portrait table. A short row stretches its last cell across the rest.
  const table = ({ title, subtitle, headings, rows, colWidths }) => {
    const W = 595, H = 842, M = 34, LINE = 13, PAD = 5;
    const fractions = Array.isArray(colWidths) && colWidths.length === headings.length
      ? colWidths
      : (headings.length === 4 ? [0.36, 0.24, 0.24, 0.16] : headings.map(() => 1 / Math.max(headings.length, 1)));
    const widths = fractions.map(f => f * (W - M * 2));
    const pages = [];
    let ctx, y;

    const row = (cells, header) => {
      ctx.font = `${header ? 700 : 400} 10px ${FONT}`;
      const cellWidths = cells.map((_, i) => i < cells.length - 1
        ? widths[i]
        : widths.slice(i).reduce((a, b) => a + b, 0));
      const lines = cells.map((c, i) => wrap(ctx, c, cellWidths[i] - PAD * 2));
      const height = Math.max(...lines.map(l => l.length)) * LINE + PAD * 2;
      if (!header && y + height > H - M) { startPage(); row(cells); return; }
      let x = M;
      cellWidths.forEach((cw, i) => {
        if (header) { ctx.fillStyle = '#eee'; ctx.fillRect(x, y, cw, height); }
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 0.6;
        ctx.strokeRect(x, y, cw, height);
        ctx.fillStyle = '#000';
        lines[i].forEach((text, n) => ctx.fillText(text, x + PAD, y + PAD + 10 + n * LINE));
        x += cw;
      });
      y += height;
    };

    const startPage = () => {
      const page = newPage(W, H);
      pages.push(page);
      ctx = page.ctx;
      y = M;
      if (pages.length === 1) {
        ctx.fillStyle = '#000';
        ctx.textAlign = 'center';
        ctx.font = `700 17px ${FONT}`;
        ctx.fillText(title, W / 2, y + 16);
        ctx.font = `400 9px ${FONT}`;
        ctx.fillText(subtitle, W / 2, y + 32);
        ctx.textAlign = 'left';
        y += 46;
      }
      row(headings, true);
      ctx.font = `400 10px ${FONT}`;
    };

    startPage();
    rows.forEach(cells => row(cells));
    return toPdf(pages, W, H);
  };

  // A4 landscape certificate, matching the printed design.
  const certificate = ({ name, indexNumber, subject, percentage, grade, score, total, date, isPass }) => {
    const W = 842, H = 595, mid = W / 2;
    const page = newPage(W, H);
    const { ctx } = page;
    ctx.textAlign = 'center';

    const text = (value, x, y, font, color) => {
      ctx.font = font;
      ctx.fillStyle = color;
      ctx.fillText(value, x, y);
    };
    // Shrinks a single line until it fits.
    const fit = (value, y, weight, size, family, color) => {
      do { ctx.font = `${weight} ${size}px ${family}`; }
      while (ctx.measureText(value).width > 680 && --size > 10);
      ctx.fillStyle = color;
      ctx.fillText(value, mid, y);
    };
    const line = (x1, x2, y, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
    };
    const box = (inset, width, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
    };

    box(28, 10, '#00BDFD');
    box(43, 2.5, '#f43f5e');

    text('CERTIFICATE OF ACHIEVEMENT', mid, 112, `800 34px ${FONT}`, '#1e1b4b');
    text('PrepTrack Exam Preparation Platform', mid, 140, `italic 400 15px ${FONT}`, '#00BDFD');
    text('This is to certify that', mid, 185, `400 15px ${FONT}`, '#4b5563');
    fit(name, 238, 700, 40, 'Georgia, serif', '#f43f5e');
    line(mid - 220, mid + 220, 254, '#e5e7eb');
    if (indexNumber) fit(`Index Number: ${indexNumber}`, 272, 400, 15, FONT, '#374151');
    text('has successfully completed the examination for', mid, 296, `400 15px ${FONT}`, '#4b5563');
    fit(subject, 326, 700, 21, FONT, '#1e1b4b');

    [[`${percentage}%`, 'SCORE'], [grade, 'GRADE'], [`${score} / ${total}`, 'CORRECT']].forEach(([value, label], i) => {
      const x = mid + (i - 1) * 150;
      text(value, x, 374, `800 27px ${FONT}`, '#1e1b4b');
      text(label, x, 392, `400 10px ${FONT}`, '#6b7280');
    });

    text('Atoopase', 180, 468, 'italic 400 22px Georgia, serif', '#000');
    text(date, W - 180, 468, `400 14px ${FONT}`, '#000');
    [[180, 'LEAD INSTRUCTOR'], [W - 180, 'DATE ISSUED']].forEach(([x, label]) => {
      line(x - 90, x + 90, 478, '#1e1b4b');
      text(label, x, 494, `400 10px ${FONT}`, '#6b7280');
    });

    ctx.fillStyle = isPass ? '#f43f5e' : '#6b7280';
    ctx.beginPath(); ctx.arc(mid, 492, 40, 0, Math.PI * 2); ctx.fill();
    text(isPass ? 'EXCELLENCE' : 'PARTICIPATION', mid, 490, `800 ${isPass ? 10 : 8.5}px ${FONT}`, '#fff');
    text('AWARD', mid, 503, `800 10px ${FONT}`, '#fff');

    return toPdf([page], W, H);
  };

  window.reportPdf = { table, certificate };
})();
