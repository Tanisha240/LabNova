// Minimal dependency-free PDF 1.4 writer (A4, Helvetica) for invoices and reports.
// Only ASCII text is emitted; callers pass plain strings and we sanitise unsupported glyphs.

export const PAGE = { width: 595.28, height: 841.89, margin: 40, bottom: 52 };

const NAVY = [16 / 255, 27 / 255, 53 / 255];
const INK = [0.18, 0.22, 0.3];
const MUTED = [0.48, 0.52, 0.58];
const LEAF = [0.875, 1, 0]; // #DFFF00 accent
const WHITE = [1, 1, 1];
const LINE = [0.88, 0.9, 0.93];
const ZEBRA = [0.972, 0.976, 0.98];

export const PDF_COLORS = { NAVY, INK, MUTED, LEAF, WHITE, LINE, ZEBRA };

const num = (n) => String(Math.round(Number(n) * 100) / 100);

/** Replace glyphs outside WinAnsi printable ASCII with safe equivalents. */
export function sanitizeText(value) {
  return String(value ?? '')
    .replace(/₹/g, 'INR ')
    .replace(/[–—]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, '-')
    .replace(/…/g, '...')
    .replace(/\u00a0/g, ' ')
    .replace(/\t/g, '  ')
    .replace(/[^\x20-\x7E\n]/g, '?');
}

const escPdf = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const rgb = (c) => `${num(c[0])} ${num(c[1])} ${num(c[2])}`;

/** Approximate Helvetica text width in points (good enough for layout/truncation). */
export function textWidth(value, size = 10, bold = false) {
  return String(value ?? '').length * size * (bold ? 0.56 : 0.5);
}

export function truncateText(value, maxWidth, size = 10, bold = false) {
  let s = String(value ?? '');
  if (maxWidth <= 0) return '';
  if (textWidth(s, size, bold) <= maxWidth) return s;
  while (s.length > 1 && textWidth(`${s}...`, size, bold) > maxWidth) s = s.slice(0, -1);
  return `${s}...`;
}

export function wrapText(value, maxWidth, size = 10, bold = false) {
  const out = [];
  for (const rawLine of String(value ?? '').split(/\r?\n/)) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (let word of words) {
      while (textWidth(word, size, bold) > maxWidth && word.length > 1) {
        // hard-break a single word that cannot fit on a line
        let cut = word.length;
        while (cut > 1 && textWidth(word.slice(0, cut), size, bold) > maxWidth) cut -= 1;
        if (line) { out.push(line); line = ''; }
        out.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, bold) <= maxWidth) line = candidate;
      else { if (line) out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  return out;
}

export function createPdf({ title = 'LabNova document', author = 'LabNova', subject = '' } = {}) {
  const pages = [[]];
  let current = pages[0];

  const doc = {
    y: PAGE.margin,
    footerText: '',
    pageWidth: PAGE.width,
    pageHeight: PAGE.height,
    margin: PAGE.margin,

    addPage() {
      current = [];
      pages.push(current);
      doc.y = PAGE.margin;
      return doc.y;
    },

    ensureSpace(height) {
      if (doc.y + height > PAGE.height - PAGE.bottom) { doc.addPage(); return true; }
      return false;
    },

    /** yTop is distance from the top of the page to the top of the text line. */
    text(value, x, yTop, opts = {}) {
      const size = opts.size || 10;
      const bold = Boolean(opts.bold);
      const color = opts.color || NAVY;
      let str = sanitizeText(value).replace(/\n/g, ' ');
      if (opts.maxWidth) str = truncateText(str, opts.maxWidth, size, bold);
      const w = textWidth(str, size, bold);
      let tx = x;
      if (opts.align === 'right') tx = x + (opts.maxWidth || 0) - w;
      else if (opts.align === 'center') tx = x + ((opts.maxWidth || 0) - w) / 2;
      const py = PAGE.height - (yTop + size * 0.8);
      current.push(`BT /F${bold ? 2 : 1} ${num(size)} Tf ${rgb(color)} rg 1 0 0 1 ${num(tx)} ${num(py)} Tm (${escPdf(str)}) Tj ET`);
      return w;
    },

    /** Wrapped text. Returns the next y position below the last line. */
    paragraph(value, x, yTop, maxWidth, opts = {}) {
      const size = opts.size || 9;
      const lineHeight = size * (opts.lineHeight || 1.4);
      const lines = opts.maxLines
        ? wrapText(sanitizeText(value), maxWidth, size, opts.bold).slice(0, opts.maxLines)
        : wrapText(sanitizeText(value), maxWidth, size, opts.bold);
      let yy = yTop;
      for (const line of lines) {
        doc.text(line, x, yy, { size, bold: opts.bold, color: opts.color || INK, maxWidth });
        yy += lineHeight;
      }
      return yy;
    },

    rect(x, yTop, w, h, opts = {}) {
      const py = PAGE.height - yTop - h;
      if (opts.fill) current.push(`${rgb(opts.fill)} rg ${num(x)} ${num(py)} ${num(w)} ${num(h)} re f`);
      if (opts.stroke) current.push(`${rgb(opts.stroke)} RG ${num(opts.lineWidth || 0.7)} w ${num(x)} ${num(py)} ${num(w)} ${num(h)} re S`);
    },

    line(x1, yTop1, x2, yTop2, opts = {}) {
      current.push(`${rgb(opts.color || LINE)} RG ${num(opts.width || 0.7)} w ${num(x1)} ${num(PAGE.height - yTop1)} m ${num(x2)} ${num(PAGE.height - yTop2)} l S`);
    },

    toBuffer() {
      const total = pages.length;
      const footerLineY = PAGE.height - 36;
      const footerTextY = footerLineY + 8;
      pages.forEach((ops, i) => {
        ops.push(`${rgb(LINE)} RG 0.7 w ${num(PAGE.margin)} ${num(PAGE.height - footerLineY)} m ${num(PAGE.width - PAGE.margin)} ${num(PAGE.height - footerLineY)} l S`);
        const footer = sanitizeText(doc.footerText || 'LabNova');
        ops.push(`BT /F1 8 Tf ${rgb(MUTED)} rg 1 0 0 1 ${num(PAGE.margin)} ${num(PAGE.height - (footerTextY + 6.4))} Tm (${escPdf(footer)}) Tj ET`);
        const pageLabel = `Page ${i + 1} of ${total}`;
        const px = PAGE.width - PAGE.margin - textWidth(pageLabel, 8, false);
        ops.push(`BT /F1 8 Tf ${rgb(MUTED)} rg 1 0 0 1 ${num(px)} ${num(PAGE.height - (footerTextY + 6.4))} Tm (${escPdf(pageLabel)}) Tj ET`);
      });

      const chunks = [];
      const offsets = [];
      let offset = 0;
      const push = (str) => { const buf = Buffer.from(str, 'latin1'); chunks.push(buf); offset += buf.length; };
      const addObj = (id, body) => { offsets[id] = offset; push(`${id} 0 obj\n${body}\nendobj\n`); };

      const F1 = 3, F2 = 4;
      const pageIds = pages.map((_, i) => 5 + i * 2);
      const infoId = 5 + pages.length * 2;
      const stamp = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;

      push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
      addObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
      addObj(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`);
      addObj(F1, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
      addObj(F2, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

      pages.forEach((ops, i) => {
        const pageId = pageIds[i];
        const contentId = pageId + 1;
        const content = ops.join('\n');
        addObj(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE.width)} ${num(PAGE.height)}] /Resources << /Font << /F1 ${F1} 0 R /F2 ${F2} 0 R >> >> /Contents ${contentId} 0 R >>`);
        addObj(contentId, `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
      });
      addObj(infoId, `<< /Title (${escPdf(sanitizeText(title))}) /Author (${escPdf(sanitizeText(author))}) /Subject (${escPdf(sanitizeText(subject))}) /Producer (LabNova) /CreationDate (D:${stamp}) >>`);

      const xrefOffset = offset;
      let xref = `xref\n0 ${infoId + 1}\n0000000000 65535 f \n`;
      for (let id = 1; id <= infoId; id++) xref += `${String(offsets[id] || 0).padStart(10, '0')} 00000 n \n`;
      push(xref);
      push(`trailer\n<< /Size ${infoId + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
      return Buffer.concat(chunks);
    }
  };

  doc.footerText = `${sanitizeText(title)} · LabNova`;
  return doc;
}

/**
 * Draw a simple table with repeating headers across pages.
 * columns: [{ key, label, width (relative weight), align }]
 * formatValue(value, column) -> display string (optional).
 */
export function drawTable(doc, { columns, rows, x = PAGE.margin, width = PAGE.width - PAGE.margin * 2, y = doc.y, fontSize = 8, headerFontSize = 8, rowHeight = 18, headerHeight = 20, formatValue = (v) => (v === null || v === undefined ? '' : String(v)), emptyText = 'No records found' }) {
  const weights = columns.map((c) => Number(c.width) || 1);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / totalWeight) * width);
  const bottom = PAGE.height - PAGE.bottom;
  let cy = y;

  const drawHeader = () => {
    doc.rect(x, cy, width, headerHeight, { fill: NAVY });
    let cx = x;
    columns.forEach((col, i) => {
      const pad = 4;
      const label = truncateText(sanitizeText(col.label), widths[i] - pad * 2, headerFontSize, true);
      let tx = cx + pad;
      if (col.align === 'right') tx = cx + widths[i] - pad - textWidth(label, headerFontSize, true);
      else if (col.align === 'center') tx = cx + (widths[i] - textWidth(label, headerFontSize, true)) / 2;
      doc.text(label, tx, cy + (headerHeight - headerFontSize) / 2, { size: headerFontSize, bold: true, color: WHITE });
      cx += widths[i];
    });
    cy += headerHeight;
  };

  const ensure = (h) => {
    if (cy + h > bottom) {
      doc.addPage();
      cy = doc.y;
      drawHeader();
    }
  };

  ensure(headerHeight * 2);
  drawHeader();

  if (!rows.length) {
    doc.text(emptyText, x + 4, cy + 6, { size: fontSize, color: MUTED });
    doc.y = cy + rowHeight;
    return doc.y;
  }

  rows.forEach((row, rowIndex) => {
    ensure(rowHeight);
    if (rowIndex % 2 === 1) doc.rect(x, cy, width, rowHeight, { fill: ZEBRA });
    doc.line(x, cy + rowHeight, x + width, cy + rowHeight, { color: LINE, width: 0.5 });
    let cx = x;
    columns.forEach((col, i) => {
      const pad = 4;
      const raw = formatValue(row[col.key], col);
      const value = truncateText(sanitizeText(raw), widths[i] - pad * 2, fontSize, false);
      let tx = cx + pad;
      if (col.align === 'right') tx = cx + widths[i] - pad - textWidth(value, fontSize, false);
      else if (col.align === 'center') tx = cx + (widths[i] - textWidth(value, fontSize, false)) / 2;
      doc.text(value, tx, cy + (rowHeight - fontSize) / 2, { size: fontSize, color: INK });
      cx += widths[i];
    });
    cy += rowHeight;
  });

  doc.y = cy;
  return cy;
}
