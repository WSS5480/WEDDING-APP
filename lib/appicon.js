'use strict';
// The site's app icon: iPhone/Android home-screen icon, manifest icons, browser-tab favicons.
// Made from the cover (hero) photo, a photo picked from the album (copied into a photos row of kind 'icon'),
// or the monogram (initials drawn from glyph OUTLINES — lib/monogram-glyphs.json — so no server fonts needed).
//
// content.appIcon = { source: 'cover'|'album'|'monogram', photoId: <photos.id of kind 'icon'>|null,
//                     initials: boolean, crop: { photoId, x, y, zoom } | null }
// crop = a manual focal point (x, y = 0–1 of the photo) + zoom (1–3) for ONE photo; when the photo changes it no
// longer applies and the smart crop (sharp position 'attention') is used again.
//
// Generated files live in app_icon_files; settings key `app_icon_state` remembers which inputs they were made
// from (`key`). Every request compares the current inputs' key with that and regenerates when they differ, so a
// new hero photo, new colors or new names update the icon by themselves — no hooks needed in other routes.
const crypto = require('crypto');
const sharp = require('sharp');
const db = require('./db');
const theme = require('./theme');
const U = require('./util');
const { initialsPath } = require('./qr');
const GLYPHS = require('./monogram-glyphs.json');

const GEN = 1; // bump when the drawing changes, so stored icons are redrawn on the next request
const SOURCES = ['cover', 'album', 'monogram'];
const ZOOM_MIN = 1, ZOOM_MAX = 3;
const FILES = {
  'apple-touch-icon.png': { size: 180, mime: 'image/png' },
  'icon-192.png': { size: 192, mime: 'image/png' },
  'icon-512.png': { size: 512, mime: 'image/png' },
  'icon-maskable-512.png': { size: 512, mime: 'image/png', maskable: true },
  'favicon-32.png': { size: 32, mime: 'image/png', fav: true },
  'favicon-16.png': { size: 16, mime: 'image/png', fav: true },
  'favicon.ico': { size: 48, mime: 'image/x-icon', ico: true },
};

const n1 = (v) => (Math.round(v * 100) / 100).toString();
const isInt = (v) => Number.isInteger(v) && v > 0 && v <= 2147483647;

// Never throws: bad stored data → defaults.
function norm(raw) {
  const x = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const cr = x.crop && typeof x.crop === 'object' ? x.crop : null;
  const okNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  return {
    source: SOURCES.includes(x.source) ? x.source : 'cover',
    photoId: isInt(x.photoId) ? x.photoId : null,
    initials: x.initials === true,
    crop: cr && isInt(cr.photoId) && okNum(cr.x, 0, 1) && okNum(cr.y, 0, 1) && okNum(cr.zoom, ZOOM_MIN, ZOOM_MAX)
      ? { photoId: cr.photoId, x: cr.x, y: cr.y, zoom: cr.zoom } : null,
  };
}

// What the icon is actually drawn from right now.
function effective(c) {
  const cfg = norm(c.appIcon);
  let photoId = null;
  if (cfg.source === 'cover' && isInt(c.heroPhotoId)) photoId = c.heroPhotoId;
  if (cfg.source === 'album' && cfg.photoId) photoId = cfg.photoId;
  const crop = photoId && cfg.crop && cfg.crop.photoId === photoId ? cfg.crop : null;
  return { cfg, kind: photoId ? 'photo' : 'monogram', photoId, crop, initials: cfg.initials };
}

function inputsKey(c) {
  const e = effective(c);
  const parts = {
    GEN, kind: e.kind, photoId: e.photoId, crop: e.crop && [e.crop.x, e.crop.y, e.crop.zoom].map((v) => Math.round(v * 1000)),
    initials: e.kind === 'photo' && e.initials, letters: U.initials(c.brideName, c.partnerName), colors: theme.normalize(c.colors),
  };
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
// Short version for ?v= cache busting. Changes whenever the icon would.
function version(c) { return inputsKey(c).slice(0, 10); }

// ---------- drawing ----------
function palette(c) {
  const col = theme.normalize(c.colors);
  const vars = theme.themeVars(c.colors);
  return { primary: col.primary, accent: col.accent, background: col.background, onPrimary: vars['--on-primary'] || '#FFFFFF', text: col.text };
}

// Letters (with an ampersand between two) as SVG paths, scaled down until they fit maxW.
function letterArt(letters, cx, cy, cap, maxW) {
  let art = initialsPath(letters, cx, cy, cap);
  if (art && art.width > maxW) art = initialsPath(letters, cx, cy, cap * (maxW / art.width));
  return art;
}

// Monogram icon. `inset` = share of the size the art keeps inside (maskable icons keep it in the 80% safe zone).
function monogramSvg(c, size, { inset = 1, small = false } = {}) {
  const p = palette(c);
  const letters = U.initials(c.brideName, c.partnerName).filter((ch) => GLYPHS.glyphs[ch]);
  const cx = size / 2;
  const k = size * inset;
  let rings = '';
  if (!small) {
    rings = `<circle cx="${n1(cx)}" cy="${n1(cx)}" r="${n1(k * 0.41)}" fill="none" stroke="${p.accent}" stroke-width="${n1(k * 0.022)}"/>` +
      `<circle cx="${n1(cx)}" cy="${n1(cx)}" r="${n1(k * 0.375)}" fill="none" stroke="${p.accent}" stroke-opacity="0.55" stroke-width="${n1(k * 0.008)}"/>`;
  }
  const two = letters.length > 1;
  const cap = small ? k * (two ? 0.36 : 0.62) : k * (two ? 0.2 : 0.34);
  const art = letters.length ? letterArt(letters, cx, cx, cap, small ? k * 0.9 : k * 0.6) : null;
  // Tiny favicons: thicken the hairline serif strokes so the letters survive 16–32px.
  const bold = small ? ` stroke="${p.onPrimary}" stroke-width="${size <= 16 ? 70 : 45}" stroke-linejoin="round"` : '';
  const glyphs = art ? `<g fill="${p.onPrimary}"${bold}>${art.svg}</g>`
    : `<circle cx="${n1(cx)}" cy="${n1(cx)}" r="${n1(k * 0.06)}" fill="${p.onPrimary}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" fill="${p.primary}"/>${rings}${glyphs}</svg>`;
}

// Soft white band across the bottom with small initials, over a photo icon. `box` = the square the icon art fills
// (the whole icon, or the safe zone of a maskable icon).
function bandSvg(c, size, box) {
  const p = palette(c);
  const letters = U.initials(c.brideName, c.partnerName).filter((ch) => GLYPHS.glyphs[ch]);
  if (!letters.length) return null;
  const { x, y, s } = box;
  const top = y + s * 0.70, full = y + s * 0.80;
  const ink = theme.contrast(p.primary, '#FFFFFF') >= 3 ? p.primary : '#1E1E1C';
  const art = letterArt(letters, x + s / 2, y + s * 0.885, s * 0.095, s * 0.52);
  if (!art) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<defs><linearGradient id="b" x1="0" y1="${n1(top)}" x2="0" y2="${n1(y + s)}" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="#FFFFFF" stop-opacity="0"/>` +
    `<stop offset="${n1((full - top) / (y + s - top))}" stop-color="#FFFFFF" stop-opacity="0.84"/>` +
    `<stop offset="1" stop-color="#FFFFFF" stop-opacity="0.9"/></linearGradient></defs>` +
    `<rect x="0" y="${n1(top)}" width="${size}" height="${n1(size - top)}" fill="url(#b)"/>` +
    `<g fill="${ink}" stroke="${ink}" stroke-width="16" stroke-linejoin="round">${art.svg}</g></svg>`;
}

const roundMask = (size) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${n1(size * 0.2)}" fill="#000"/></svg>`);

async function rounded(buf, size) {
  return sharp(buf).ensureAlpha().composite([{ input: roundMask(size), blend: 'dest-in' }]).png({ compressionLevel: 9 }).toBuffer();
}

// Loads the photo (EXIF-rotated, ≤1600px) and works out the square crop.
async function preparePhoto(photoId, crop) {
  const r = await db.q(`SELECT full_data FROM photos WHERE id=$1`, [photoId]);
  if (!r.rows[0]) throw new Error('photo missing');
  const base = await sharp(r.rows[0].full_data, { failOn: 'error', limitInputPixels: 60e6 }).rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true });
  const W = base.info.width, H = base.info.height, short = Math.min(W, H);
  let cx, cy, s, auto = false;
  if (crop) {
    s = short / crop.zoom; cx = crop.x * W; cy = crop.y * H;
  } else {
    // Smart crop: sharp's attention strategy (skin tones, saturation, detail) picks where the square goes.
    const a = await sharp(base.data).resize(256, 256, { fit: 'cover', position: 'attention' }).toBuffer({ resolveWithObject: true });
    const sc = 256 / short;
    const left = -(a.info.cropOffsetLeft || 0) / sc, top = -(a.info.cropOffsetTop || 0) / sc;
    s = short; cx = left + s / 2; cy = top + s / 2; auto = true;
  }
  s = Math.max(16, Math.min(short, Math.round(s)));
  const l = Math.round(Math.min(W - s, Math.max(0, cx - s / 2)));
  const t = Math.round(Math.min(H - s, Math.max(0, cy - s / 2)));
  return { buf: base.data, W, H, l, t, s, auto };
}

async function photoIcon(ph, c, size, { band, fav }) {
  let img = await sharp(ph.buf).extract({ left: ph.l, top: ph.t, width: ph.s, height: ph.s })
    .resize(size, size, { kernel: 'lanczos3' }).toBuffer();
  if (band) {
    const b = bandSvg(c, size, { x: 0, y: 0, s: size });
    if (b) img = await sharp(img).composite([{ input: Buffer.from(b) }]).toBuffer();
  }
  if (fav) return rounded(img, size);
  return sharp(img).flatten({ background: '#FFFFFF' }).png({ compressionLevel: 9 }).toBuffer();
}

// Maskable: the same crop shrunk into the 80% safe zone, and the photo carries on to the edges (bleed) — where the
// photo runs out, its edge is mirrored and blurred — so any mask shape (circle, squircle) still shows the subject whole.
async function photoMaskable(ph, c, size, band) {
  const inner = Math.round(size * 0.8), off = Math.round((size - inner) / 2);
  const k = inner / ph.s;
  const sw = Math.max(1, Math.round(ph.W * k)), sh = Math.max(1, Math.round(ph.H * k));
  const wl = Math.round(ph.l * k) - off, wt = Math.round(ph.t * k) - off; // window's top-left in the scaled photo
  const pad = { left: Math.max(0, -wl), top: Math.max(0, -wt), right: Math.max(0, wl + size - sw), bottom: Math.max(0, wt + size - sh) };
  const scaled = await sharp(ph.buf).resize(sw, sh, { kernel: 'lanczos3' }).toBuffer();
  const any = pad.left || pad.top || pad.right || pad.bottom;
  // Mirrored edge, softly blurred (so it reads as background, not a reflection), with the real photo on top.
  const ext = any ? await sharp(await sharp(scaled).extend({ ...pad, extendWith: 'mirror' }).blur(Math.max(1, size / 40)).toBuffer())
    .composite([{ input: scaled, left: pad.left, top: pad.top }]).toBuffer() : scaled;
  let img = await sharp(ext).extract({ left: wl + pad.left, top: wt + pad.top, width: size, height: size }).toBuffer();
  if (band) {
    const b = bandSvg(c, size, { x: off, y: off, s: inner });
    if (b) img = await sharp(img).composite([{ input: Buffer.from(b) }]).toBuffer();
  }
  return sharp(img).flatten({ background: '#FFFFFF' }).png({ compressionLevel: 9 }).toBuffer();
}

async function monoIcon(c, size, { maskable, fav }) {
  const small = size <= 32;
  const svg = monogramSvg(c, size, { inset: maskable ? 0.8 : 1, small });
  const img = await sharp(Buffer.from(svg), { density: Math.max(72, Math.round(72 * (512 / size) / 4)) }).resize(size, size).png().toBuffer();
  if (fav) return rounded(img, size);
  return sharp(img).flatten({ background: palette(c).primary }).png({ compressionLevel: 9 }).toBuffer();
}

// .ico with PNG-compressed entries (supported by every current browser and Windows Vista+).
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2); head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

async function draw(c) {
  const e = effective(c);
  let ph = null, error = null;
  if (e.kind === 'photo') {
    try { ph = await preparePhoto(e.photoId, e.crop); } catch (err) {
      error = 'That photo couldn\'t be used for the icon, so the monogram is showing.';
      console.warn('[appicon] photo failed, using monogram:', err.message);
    }
  }
  const out = {};
  const make = async (size, o = {}) => (ph
    ? (o.maskable ? photoMaskable(ph, c, size, e.initials) : photoIcon(ph, c, size, { band: e.initials && !o.fav, fav: o.fav }))
    : monoIcon(c, size, o));
  for (const [name, f] of Object.entries(FILES)) {
    if (f.ico) continue;
    out[name] = await make(f.size, { maskable: f.maskable, fav: f.fav });
  }
  const ico48 = await make(48, { fav: true });
  out['favicon.ico'] = ico([{ size: 16, data: out['favicon-16.png'] }, { size: 32, data: out['favicon-32.png'] }, { size: 48, data: ico48 }]);
  const state = {
    kind: ph ? 'photo' : 'monogram', photoId: ph ? e.photoId : null, error,
    crop: ph ? { x: ph.l / ph.W, y: ph.t / ph.H, w: ph.s / ph.W, h: ph.s / ph.H, auto: ph.auto } : null,
    src: ph ? { w: ph.W, h: ph.H } : null,
  };
  return { files: out, state };
}

// ---------- storage + cache ----------
let mem = null; // { key, state, files: Map(name → {data, mime}) }
let inflight = null; // { key, promise }

async function loadStored(key) {
  const st = await db.getSetting('app_icon_state');
  if (!st || st.key !== key) return null;
  const r = await db.q(`SELECT name, data, mime FROM app_icon_files`);
  const files = new Map(r.rows.map((x) => [x.name, { data: x.data, mime: x.mime }]));
  if (!Object.keys(FILES).every((n) => files.has(n))) return null;
  return { key, state: st, files };
}

async function generate(c, key) {
  const { files, state } = await draw(c);
  const full = { ...state, key, v: key.slice(0, 10), at: new Date().toISOString() };
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM app_icon_files');
    for (const [name, data] of Object.entries(files)) {
      await client.query(`INSERT INTO app_icon_files(name, data, mime) VALUES ($1, $2, $3)`, [name, data, FILES[name].mime]);
    }
    await client.query(`INSERT INTO settings(key, value, updated_at) VALUES ('app_icon_state', $1, now())
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [JSON.stringify(full)]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { client.release(); }
  return { key, state: full, files: new Map(Object.entries(files).map(([n, d]) => [n, { data: d, mime: FILES[n].mime }])) };
}

// Makes sure the stored icons match the current content; returns { key, state, files }.
async function ensure(c) {
  const key = inputsKey(c);
  if (mem && mem.key === key) return mem;
  if (inflight && inflight.key === key) return inflight.promise;
  const promise = (async () => {
    const got = (await loadStored(key)) || (await generate(c, key));
    mem = got;
    return got;
  })();
  inflight = { key, promise };
  try { return await promise; } finally { if (inflight && inflight.promise === promise) inflight = null; }
}

async function file(c, name) {
  if (!Object.prototype.hasOwnProperty.call(FILES, name)) return null;
  const got = await ensure(c);
  return got.files.get(name) || null;
}

// ---------- admin input ----------
// PUT body: any of { source, initials, crop } — nothing else. crop = { x, y, zoom } (0–1, 0–1, 1–3) or null.
function clean(body, c) {
  const b = body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'Send the icon settings as an object.' };
  const keys = Object.keys(b);
  if (!keys.length || keys.some((k) => !['source', 'initials', 'crop'].includes(k))) return { error: 'Unknown icon setting.' };
  const cur = norm(c.appIcon);
  const next = { ...cur };
  if ('source' in b) {
    if (!SOURCES.includes(b.source)) return { error: 'Icon source must be cover, album or monogram.' };
    if (b.source === 'album' && !cur.photoId) return { error: 'Choose a photo from the album first.' };
    next.source = b.source;
  }
  if ('initials' in b) {
    if (typeof b.initials !== 'boolean') return { error: 'Initials must be on or off.' };
    next.initials = b.initials;
  }
  if ('crop' in b) {
    if (b.crop === null) next.crop = null;
    else {
      const x = b.crop;
      if (!x || typeof x !== 'object' || Array.isArray(x)) return { error: 'Crop must be an object.' };
      if (Object.keys(x).some((k) => !['x', 'y', 'zoom'].includes(k))) return { error: 'Unknown crop setting.' };
      const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
      if (!num(x.x, 0, 1) || !num(x.y, 0, 1)) return { error: 'Focus point must be inside the photo.' };
      if (!num(x.zoom, ZOOM_MIN, ZOOM_MAX)) return { error: `Zoom must be between ${ZOOM_MIN} and ${ZOOM_MAX}.` };
      const e = effective({ ...c, appIcon: next });
      if (!e.photoId) return { error: 'The monogram has no photo to crop.' };
      const r3 = (v) => Math.round(v * 1000) / 1000;
      next.crop = { photoId: e.photoId, x: r3(x.x), y: r3(x.y), zoom: Math.round(x.zoom * 100) / 100 };
    }
  }
  return { data: next };
}

// For the admin panel.
async function info(c) {
  const got = await ensure(c);
  const e = effective(c);
  const v = got.state.v;
  const heroId = isInt(c.heroPhotoId) ? c.heroPhotoId : null;
  return {
    config: { source: e.cfg.source, initials: e.cfg.initials, hasAlbumPhoto: !!e.cfg.photoId, crop: e.crop ? { x: e.crop.x, y: e.crop.y, zoom: e.crop.zoom } : null },
    drawnFrom: got.state.kind, // 'photo' | 'monogram'
    error: got.state.error || null,
    hasCover: !!heroId,
    sourceUrl: got.state.kind === 'photo' ? `/photo/${got.state.photoId}/full?v=${got.state.photoId}` : null,
    albumThumb: e.cfg.photoId ? `/photo/${e.cfg.photoId}/full?v=${e.cfg.photoId}` : null,
    crop: got.state.crop, src: got.state.src,
    v,
    urls: Object.fromEntries(Object.keys(FILES).map((n) => [n, `/${n}?v=${v}`])),
  };
}

module.exports = { FILES, norm, effective, version, ensure, file, clean, info, ZOOM_MIN, ZOOM_MAX };
