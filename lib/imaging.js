'use strict';
// Server-side photo sizes (sharp). Album photos are stored in three sizes so the grid can use srcset:
//   full   ≤2560px long edge (uploads/imports; older Knot photos are 1334×2000 and stay as they are)
//   medium ≤1000px long edge, mozjpeg q86 — phones at 2–3× and wide desktops
//   thumb  ≤600px long edge,  mozjpeg q82 — 1× desktops, admin pickers
// photos.variants: 0 = only what was stored originally (old rows), 2 = medium + new thumb made here, -1 = failed (not retried).
// Everything runs one image at a time (a promise queue + sharp.concurrency(1)) to stay well inside 512 MB.
const db = require('./db');

let sharp = null;
try { sharp = require('sharp'); } catch { /* optional: without it uploads are stored as the browser sent them */ }
if (sharp) { sharp.cache(false); sharp.concurrency(1); }

const VARIANTS_V = 2; // bump only together with the ?v= the browser puts on thumb/medium URLs (common.js PHOTO_V)
const SIZES = { full: 2560, medium: 1000, thumb: 600 };
const Q = { full: 88, medium: 86, thumb: 82 };
const MAX_PIXELS = 60e6; // same cap as the importer: a decoded 60 MP image is already ~180 MB

// One image job at a time across uploads, imports and the backfill.
let chain = Promise.resolve();
function serial(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

const input = (buf) => sharp(buf, { failOn: 'error', limitInputPixels: MAX_PIXELS }).rotate().keepIccProfile();

// Downscale to `edge` (never enlarge) + light unsharp mask, mozjpeg. Alpha is flattened onto white.
async function encode(buf, edge, quality, { square = false, srcW = 0, srcH = 0 } = {}) {
  let img = input(buf).flatten({ background: '#ffffff' });
  const shrinks = square || !srcW || !srcH || Math.max(srcW, srcH) > edge;
  if (square) img = img.resize({ width: edge, height: edge, fit: 'cover', position: 'centre', withoutEnlargement: true });
  else img = img.resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true });
  if (shrinks) img = img.sharpen({ sigma: 0.5 });
  return img.jpeg({ quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });
}

// Upright size of an image (EXIF orientation 5–8 swaps width/height).
async function uprightSize(buf) {
  const m = await sharp(buf, { failOn: 'error', limitInputPixels: MAX_PIXELS }).metadata();
  const swap = m.orientation >= 5 && m.orientation <= 8;
  return { w: swap ? m.height : m.width, h: swap ? m.width : m.height, orientation: m.orientation || 1, format: m.format };
}

// Make every size from one source image.
// opts: { max (full edge), medium (edge or 0 = none), thumb (edge), square }
// → { full, medium|null, thumb, width, height, thumbW, mediumW|null, mime }
// The full image is re-encoded only when it has to change (bigger than max, rotated, not JPEG) or when the
// mozjpeg copy comes out smaller; an already-right-sized browser JPEG is kept byte-for-byte (no second
// generation of JPEG loss for nothing).
function makeSizes(buf, opts = {}) {
  const o = { max: SIZES.full, medium: SIZES.medium, thumb: SIZES.thumb, square: false, ...opts };
  return serial(async () => {
    if (!sharp) throw new Error('no image resizer');
    const src = await uprightSize(buf);
    const must = o.square || src.format !== 'jpeg' || src.orientation !== 1 || Math.max(src.w, src.h) > o.max;
    let full = buf, width = src.w, height = src.h;
    const enc = await encode(buf, o.max, Q.full, { square: o.square, srcW: src.w, srcH: src.h });
    if (must || enc.data.length < buf.length) { full = enc.data; width = enc.info.width; height = enc.info.height; }
    // Medium + thumb come from the (upright, already right-sized) full image.
    const med = o.medium ? await encode(full, o.medium, Q.medium, { srcW: width, srcH: height }) : null;
    const th = await encode(full, o.thumb, Q.thumb, { srcW: width, srcH: height });
    return {
      full, width, height, mime: 'image/jpeg',
      medium: med ? med.data : null, mediumW: med ? med.info.width : null,
      thumb: th.data, thumbW: th.info.width,
    };
  });
}

// Medium + new thumb for one existing row, from its full image (no change to full_data).
function variantsFromFull(full) {
  return serial(async () => {
    const src = await uprightSize(full);
    const med = await encode(full, SIZES.medium, Q.medium, { srcW: src.w, srcH: src.h });
    const th = await encode(full, SIZES.thumb, Q.thumb, { srcW: src.w, srcH: src.h });
    return { medium: med.data, mediumW: med.info.width, thumb: th.data, thumbW: th.info.width, width: src.w, height: src.h };
  });
}

// One-time backfill for album photos stored before the medium size existed. Runs in the background after the
// server is listening: one photo at a time (reads one full_data row, writes it back), short pause between.
// Idempotent (only variants=0 rows; the UPDATE re-checks it), never throws, resumes on the next boot if stopped.
let backfilling = false;
const state = { running: false, done: 0, failed: 0, left: null, finishedAt: null };
async function backfill({ pauseMs = 150, log = console.log } = {}) {
  if (!sharp || backfilling) return state;
  backfilling = true; state.running = true;
  try {
    const n = await db.q(`SELECT count(*)::int AS n FROM photos WHERE kind='album' AND variants=0`);
    state.left = n.rows[0].n;
    if (state.left) log(`[photos] making sharper grid sizes for ${state.left} album photo(s)…`);
    for (;;) {
      const r = await db.q(`SELECT id, full_data FROM photos WHERE kind='album' AND variants=0 ORDER BY id DESC LIMIT 1`);
      const row = r.rows[0];
      if (!row) break;
      try {
        const v = await variantsFromFull(row.full_data);
        await db.q(`UPDATE photos SET medium_data=$2, thumb_data=$3, medium_w=$4, thumb_w=$5, variants=$6,
                      width=COALESCE(width, $7), height=COALESCE(height, $8)
                    WHERE id=$1 AND variants=0`, [row.id, v.medium, v.thumb, v.mediumW, v.thumbW, VARIANTS_V, v.width, v.height]);
        state.done += 1;
      } catch (e) {
        state.failed += 1;
        log(`[photos] photo ${row.id}: couldn't make grid sizes (${e.message}) — keeps its old thumbnail`);
        await db.q(`UPDATE photos SET variants=-1 WHERE id=$1 AND variants=0`, [row.id]);
      }
      state.left = Math.max(0, (state.left || 0) - 1);
      await new Promise((res) => setTimeout(res, pauseMs));
    }
    if (state.done || state.failed) log(`[photos] grid sizes done: ${state.done} made, ${state.failed} failed`);
  } catch (e) {
    log(`[photos] grid-size backfill stopped (${e.message}) — it picks up again on the next start`);
  } finally {
    backfilling = false; state.running = false; state.finishedAt = new Date().toISOString();
  }
  return state;
}

module.exports = { available: () => !!sharp, makeSizes, variantsFromFull, backfill, state, VARIANTS_V, SIZES, serial };
