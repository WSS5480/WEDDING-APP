'use strict';
// Real painted watercolor floral art (raster PNG/WebP with transparency), stored in Postgres table floral_images.
// A "set" = { key, name, corner (required), divider?, accent? } — one row per part. Style value on the site: `wc:<key>`.
// Sources: admin uploads (custom sets, key `u-<hex>`, max 20) and import JSON `florals` arrays (by URL).
// Every image is normalized with sharp: max 1600px long edge, alpha kept, stored as WebP. Images with no real alpha
// (e.g. JPGs on white) get near-white turned transparent so they sit cleanly on any page color.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

let sharp = null;
try { sharp = require('sharp'); } catch { /* without sharp, florals can't be processed */ }

const KEY_RE = /^[a-z0-9-]{1,40}$/;
const STYLE_RE = /^wc:[a-z0-9-]{1,40}$/;
const PARTS = ['corner', 'divider', 'accent'];
const MAX_SIDE = 1600;
const MAX_UPLOAD = 8 * 1024 * 1024;
const MAX_CUSTOM = 20;
const isCustomKey = (k) => /^u-/.test(k);

function cleanName(v) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return s.length >= 1 && s.length <= 40 ? s : null;
}

// ---------- image processing ----------
// Near-white → transparent, for art that came without an alpha channel. Per pixel: d = 255 - min(r,g,b) (how far the
// lightest channel is from white). alpha ramps smoothly from 0 at d≤LO (paper white / JPEG noise) to 1 at d≥HI
// (real color stays fully opaque); never below d/255 so the un-premultiply below stays in range (no dark fringes).
// Colors are un-premultiplied against white: F = 255 - (255 - C) / a, so the art looks the same on white and has no
// white halo on colored pages.
const WHITE_LO = 6, WHITE_HI = 48;
function whiteToAlpha(rgb, n) {
  const out = Buffer.alloc(n * 4);
  for (let i = 0, j = 0; i < n * 3; i += 3, j += 4) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    const d = 255 - Math.min(r, g, b);
    let a;
    if (d <= WHITE_LO) a = 0;
    else {
      const t = Math.min(1, (d - WHITE_LO) / (WHITE_HI - WHITE_LO));
      a = Math.max(t * t * (3 - 2 * t), d / 255);
    }
    if (a <= 0) { out[j] = 255; out[j + 1] = 255; out[j + 2] = 255; out[j + 3] = 0; continue; }
    const un = (c) => Math.max(0, Math.min(255, Math.round(255 - (255 - c) / a)));
    out[j] = un(r); out[j + 1] = un(g); out[j + 2] = un(b); out[j + 3] = Math.round(a * 255);
  }
  return out;
}

// → { data, mime, width, height, cleaned }
async function processFloral(buf) {
  if (!sharp) throw new Error('image resizer (sharp) not available');
  const base = () => sharp(buf, { failOn: 'error', limitInputPixels: 60e6 }).rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true });
  const meta = await sharp(buf, { failOn: 'error', limitInputPixels: 60e6 }).metadata();
  if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw new Error('not a JPEG/PNG/WebP image');
  let realAlpha = false;
  if (meta.hasAlpha) {
    // Check the alpha on the resized image (≤1600px), not the full-size decode — a 60 MP stats() pass costs ~100+ MB RAM.
    const a = await base().ensureAlpha().extractChannel(3).raw().toBuffer();
    let min = 255;
    for (let i = 0; i < a.length && min >= 250; i++) if (a[i] < min) min = a[i];
    realAlpha = min < 250; // an alpha channel that's all opaque counts as none
  }
  let out;
  if (realAlpha) {
    out = await base().ensureAlpha().webp({ quality: 90, alphaQuality: 100, effort: 4 }).toBuffer({ resolveWithObject: true });
  } else {
    const raw = await base().flatten({ background: '#ffffff' }).removeAlpha().toColorspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const { width, height } = raw.info;
    const rgba = whiteToAlpha(raw.data, width * height);
    out = await sharp(rgba, { raw: { width, height, channels: 4 } }).webp({ quality: 90, alphaQuality: 100, effort: 4 }).toBuffer({ resolveWithObject: true });
  }
  return { data: out.data, mime: 'image/webp', width: out.info.width, height: out.info.height, cleaned: !realAlpha };
}

// ---------- reads ----------
const url = (r) => `/floral/${r.id}?v=${new Date(r.created_at).getTime().toString(36)}`;
function group(rows) {
  const sets = new Map();
  for (const r of rows) {
    let s = sets.get(r.set_key);
    if (!s) { s = { key: r.set_key, name: r.name, custom: isCustomKey(r.set_key), corner: null, divider: null, accent: null, at: r.created_at }; sets.set(r.set_key, s); }
    s[r.part] = { url: url(r), w: r.width, h: r.height };
    if (r.part === 'corner') s.name = r.name;
  }
  return [...sets.values()].filter((s) => s.corner).map(({ at, ...s }) => s); // eslint-disable-line no-unused-vars
}
const COLS = 'id, set_key, part, name, width, height, source_url, created_at';
async function listSets() {
  return group((await db.q(`SELECT ${COLS} FROM floral_images ORDER BY set_key LIKE 'u-%', created_at, id`)).rows);
}
async function getSet(key) {
  if (!KEY_RE.test(String(key))) return null;
  return group((await db.q(`SELECT ${COLS} FROM floral_images WHERE set_key=$1 ORDER BY id`, [key])).rows)[0] || null;
}
async function getImage(id) {
  return (await db.q(`SELECT data, mime FROM floral_images WHERE id=$1`, [id])).rows[0] || null;
}
// The set a `wc:<key>` style points to, or null.
async function setForStyle(style) {
  return typeof style === 'string' && STYLE_RE.test(style) ? getSet(style.slice(3)) : null;
}

// ---------- writes ----------
// parts: { corner: img, divider?: img|null, accent?: img|null } (img from processFloral + optional source)
// Parts given as `undefined` are left alone; `null` deletes that part.
async function savePart(client, key, part, name, img, source) {
  await client.query(`DELETE FROM floral_images WHERE set_key=$1 AND part=$2`, [key, part]);
  if (!img) return;
  await client.query(`INSERT INTO floral_images(set_key, part, name, data, mime, width, height, source_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [key, part, name, img.data, img.mime, img.width, img.height, source || null]);
}
async function withTx(fn) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}
async function countCustom() {
  return (await db.q(`SELECT count(DISTINCT set_key)::int AS n FROM floral_images WHERE set_key LIKE 'u-%'`)).rows[0].n;
}

// Admin upload → new custom set. files: { corner: Buffer, divider?: Buffer, accent?: Buffer }
async function createCustom(name, files) {
  const nm = cleanName(name);
  if (!nm) return { error: 'Give the flower set a name (1–40 characters).' };
  if (!files.corner) return { error: 'The corner image is required.' };
  for (const p of PARTS) {
    const b = files[p];
    if (!b) continue;
    if (b.length > MAX_UPLOAD) return { error: `The ${p} image is over 8 MB.` };
    const isPng = b.length > 8 && b[0] === 0x89 && b.slice(1, 4).toString() === 'PNG';
    const isWebp = b.length > 12 && b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP';
    if (!isPng && !isWebp) return { error: `The ${p} image must be a PNG or WebP (with a transparent background).` };
  }
  if ((await countCustom()) >= MAX_CUSTOM) return { error: `You can keep up to ${MAX_CUSTOM} of your own flower sets — delete one first.` };
  const imgs = {};
  for (const p of PARTS) {
    if (!files[p]) continue;
    try { imgs[p] = await processFloral(files[p]); } catch (e) { return { error: `The ${p} image couldn't be read (${e.message}).` }; }
  }
  const key = 'u-' + crypto.randomBytes(5).toString('hex');
  await withTx(async (cl) => { for (const p of PARTS) if (imgs[p]) await savePart(cl, key, p, nm, imgs[p], null); });
  return { set: await getSet(key) };
}

async function deleteSet(key) {
  if (!KEY_RE.test(String(key))) return { error: 'Bad flower set id.' };
  const r = await db.q(`DELETE FROM floral_images WHERE set_key=$1`, [key]);
  if (!r.rowCount) return { error: 'That flower set is already gone.', code: 404 };
  // If the site was using it, fall back to no flowers.
  const c = await db.getContent();
  if (c.florals && c.florals.style === 'wc:' + key) await db.setSetting('content', { ...c, florals: { ...c.florals, style: 'none' } });
  return { ok: true };
}

// ---------- import (`florals` array: [{key, name, corner: url, divider?: url, accent?: url}]) ----------
// Idempotent by source_url: a part already stored for that key from the same URL isn't downloaded again; a changed URL
// replaces that part; a part dropped from the file is removed. Keys `u-…` are reserved for admin uploads.
async function importList(list, log) {
  const { download } = require('./importer'); // lazy: importer also requires this file
  const res = { ok: 0, skipped: 0, failed: 0 };
  if (!Array.isArray(list)) { log('florals: not a list — skipped'); return res; }
  for (const raw of list.slice(0, 50)) {
    const x = raw && typeof raw === 'object' ? raw : {};
    const key = String(x.key || '').trim();
    const label = `flowers "${key || '?'}"`;
    try {
      if (!KEY_RE.test(key) || isCustomKey(key)) throw new Error('key must be 1–40 of a-z 0-9 - (not starting with u-)');
      const name = cleanName(x.name);
      if (!name) throw new Error('name must be 1–40 characters');
      const urls = {};
      for (const p of PARTS) {
        const u = x[p] == null || x[p] === '' ? null : String(x[p]).trim();
        if (u && !/^https?:\/\//i.test(u)) throw new Error(`${p} must be an http(s) URL`);
        urls[p] = u;
      }
      if (!urls.corner) throw new Error('corner URL is required');
      const cur = (await db.q(`SELECT part, name, source_url FROM floral_images WHERE set_key=$1`, [key])).rows;
      const have = Object.fromEntries(cur.map((r) => [r.part, r.source_url]));
      const sameName = cur.every((r) => r.name === name);
      const todo = PARTS.filter((p) => (urls[p] || null) !== (have[p] || null));
      if (!todo.length && sameName) { res.skipped += 1; log(`${label} — already there`); continue; }
      const imgs = {};
      for (const p of todo) {
        if (!urls[p]) { imgs[p] = null; continue; }
        imgs[p] = await processFloral(await download(urls[p]));
        log(`   ${key} ${p}: ${imgs[p].width}×${imgs[p].height}${imgs[p].cleaned ? ', white background removed' : ', transparent'}`);
      }
      await withTx(async (cl) => {
        for (const p of todo) await savePart(cl, key, p, name, imgs[p], urls[p]);
        await cl.query(`UPDATE floral_images SET name=$2 WHERE set_key=$1`, [key, name]);
      });
      res.ok += 1; log(`${label} — ok`);
    } catch (e) {
      res.failed += 1; log(`${label} — FAILED: ${e.message}`);
    }
  }
  return res;
}

// ---------- one-time env-driven import: FLORALS_IMPORT_FILE ----------
const statusKey = (f) => `florals_import_status:${f}`;
const doneKey = (f) => `florals_import_done:${f}`;
let running = false;
function resolveFile(file, rootDir) {
  const p = path.resolve(rootDir, file);
  if (!p.startsWith(path.resolve(rootDir) + path.sep)) throw new Error('FLORALS_IMPORT_FILE must be inside the app folder');
  return p;
}
async function runFileImport(file, rootDir) {
  if (running) return { started: false };
  running = true;
  const st = { state: 'running', file, startedAt: new Date().toISOString(), log: [] };
  const log = (m) => { console.log(`[florals] ${m}`); st.log.push(m); if (st.log.length > 120) st.log.splice(0, st.log.length - 120); };
  const save = () => db.setSetting(statusKey(file), st).catch(() => {});
  try {
    await save();
    const data = JSON.parse(fs.readFileSync(resolveFile(file, rootDir), 'utf8'));
    const list = Array.isArray(data) ? data : data && data.florals;
    log(`start ${file} (${Array.isArray(list) ? list.length : 0} set(s))`);
    const r = await importList(list || [], log);
    Object.assign(st, r, { state: 'done', finishedAt: new Date().toISOString() });
    log(`finished: ${r.ok} added/updated, ${r.skipped} already there, ${r.failed} failed`);
    await save();
    await db.setSetting(doneKey(file), { at: st.finishedAt, ...r });
  } catch (e) {
    st.state = 'done'; st.finishedAt = new Date().toISOString(); st.failed = (st.failed || 0) + 1;
    log(`stopped: ${e.message}`);
    await save();
  } finally { running = false; }
  return { started: true };
}
async function maybeAutoRunFile(file, rootDir) {
  if (!file) return;
  try {
    if (await db.getSetting(doneKey(file))) return;
    await runFileImport(file, rootDir);
  } catch (e) { console.error('[florals] auto-run error', e.message); }
}
async function getFileStatus(file) { return (await db.getSetting(statusKey(file))) || null; }

module.exports = {
  KEY_RE, STYLE_RE, MAX_CUSTOM, MAX_UPLOAD, processFloral, whiteToAlpha, listSets, getSet, getImage, setForStyle,
  createCustom, deleteSet, importList, runFileImport, maybeAutoRunFile, getFileStatus, isRunning: () => running, countCustom,
};
