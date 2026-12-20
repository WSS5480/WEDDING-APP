'use strict';
// QR codes for guests to scan (admin → QR Code). Drawn here as SVG from the `qrcode` module matrix so the
// same art goes to the SVG download, the PNG (sharp) and the printable sign. Error correction is always H
// (30% recovery), which is what lets the optional monogram badge sit over the middle.
// The monogram is drawn from glyph outlines (lib/monogram-glyphs.json — Cormorant Garamond 500, SIL OFL,
// generated from public/fonts), so it never depends on fonts being installed on the server.
const QRCode = require('qrcode');
const sharp = require('sharp');
const theme = require('./theme');
const GLYPHS = require('./monogram-glyphs.json');

const QUIET = 4; // modules of white border (the QR spec minimum)
const BADGE = 0.26; // badge diameter as a share of the symbol width — ~5% of the area, well inside H's 30%

// Module color: the wedding primary when it has strong contrast on white, else black.
function moduleColor(colors) {
  const p = theme.normalize(colors).primary;
  return theme.contrast(p, '#FFFFFF') >= 4.5 ? p : '#000000';
}

const n1 = (v) => (Math.round(v * 100) / 100).toString();

// Initials as SVG path data, centered on (cx, cy) with cap height `cap`.
function initialsPath(letters, cx, cy, cap) {
  const chars = [];
  letters.forEach((l, i) => { if (i) chars.push('&'); chars.push(l); });
  const list = chars.map((ch) => GLYPHS.glyphs[ch]).filter(Boolean);
  if (!list.length) return null;
  const s = cap / (GLYPHS.capHeight || 625);
  const gap = 18; // font units of extra space around the ampersand
  const amp = (i) => chars[i] === '&';
  let width = 0;
  list.forEach((g, i) => { width += g.w + (amp(i) ? gap * 2 : 0); });
  let x = cx - (width * s) / 2;
  const base = cy + cap / 2;
  const parts = [];
  list.forEach((g, i) => {
    const sc = amp(i) ? s * 0.82 : s; // slightly smaller ampersand, like a monogram
    const off = amp(i) ? gap * s + (g.w * (s - sc)) / 2 : 0;
    parts.push(`<path transform="translate(${n1(x + off)} ${n1(base)}) scale(${n1(sc * 1000) / 1000})" d="${g.d}"/>`);
    x += (g.w + (amp(i) ? gap * 2 : 0)) * s;
  });
  return { svg: parts.join(''), width: width * s };
}

// opts: { text, colors, initials: ['A','A'] | null, px: optional pixel size for width/height attributes }
function svg(opts) {
  const q = QRCode.create(opts.text, { errorCorrectionLevel: 'H' });
  const n = q.modules.size;
  const size = n + QUIET * 2;
  const color = moduleColor(opts.colors);
  const letters = Array.isArray(opts.initials) ? opts.initials.filter((c) => GLYPHS.glyphs[c]).slice(0, 2) : [];
  const mono = letters.length > 0;
  const c = size / 2;
  const r = (n * BADGE) / 2;
  const hidden = (row, col) => {
    if (!mono) return false;
    // Knock out every module the badge (plus a half-module margin) touches, so no half-covered modules remain.
    const dx = Math.max(Math.abs(col + QUIET + 0.5 - c) - 0.5, 0);
    const dy = Math.max(Math.abs(row + QUIET + 0.5 - c) - 0.5, 0);
    return Math.hypot(dx, dy) < r + 0.5;
  };
  // One path: horizontal runs of dark modules per row.
  let d = '';
  for (let row = 0; row < n; row++) {
    let col = 0;
    while (col < n) {
      if (q.modules.get(row, col) && !hidden(row, col)) {
        const start = col;
        while (col < n && q.modules.get(row, col) && !hidden(row, col)) col++;
        d += `M${start + QUIET} ${row + QUIET}h${col - start}v1h${start - col}z`;
      } else col++;
    }
  }
  let badge = '';
  if (mono) {
    const ini = initialsPath(letters, c, c, r * (letters.length > 1 ? 0.62 : 0.9));
    let cap = r * (letters.length > 1 ? 0.62 : 0.9);
    let art = ini;
    // Keep the letters inside the ring.
    if (ini && ini.width > r * 1.45) { cap *= (r * 1.45) / ini.width; art = initialsPath(letters, c, c, cap); }
    badge = `<circle cx="${n1(c)}" cy="${n1(c)}" r="${n1(r)}" fill="#FFFFFF"/>` +
      `<circle cx="${n1(c)}" cy="${n1(c)}" r="${n1(r - 0.45)}" fill="none" stroke="${color}" stroke-width="0.32"/>` +
      `<circle cx="${n1(c)}" cy="${n1(c)}" r="${n1(r - 0.95)}" fill="none" stroke="${color}" stroke-width="0.12"/>` +
      (art ? `<g fill="${color}">${art.svg}</g>` : '');
  }
  const dims = opts.px ? ` width="${opts.px}" height="${opts.px}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"${dims} shape-rendering="crispEdges">` +
    `<rect width="${size}" height="${size}" fill="#FFFFFF"/>` +
    `<path fill="${color}" d="${d}"/>` +
    (badge ? `<g shape-rendering="geometricPrecision">${badge}</g>` : '') +
    '</svg>';
}

async function png(opts, px = 1200) {
  return sharp(Buffer.from(svg({ ...opts, px })), { density: 72 })
    .resize(px, px)
    .flatten({ background: '#FFFFFF' })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

module.exports = { svg, png, moduleColor, initialsPath };
