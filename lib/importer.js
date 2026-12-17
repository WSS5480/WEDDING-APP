'use strict';
// One-time importer for a couple's existing wedding-site data (e.g. their Knot site), from a JSON file in the repo.
// Runs on the server (Render can reach the image hosts). Idempotent: party members, registry items and photos that
// already exist (by name / url / source_url) are skipped. Failures are logged and skipped — never crashes the app.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const theme = require('./theme');
const palettes = require('./palettes');

let sharp = null;
try { sharp = require('sharp'); } catch { /* optional: without it images are stored as downloaded (8 MB cap) */ }
if (sharp) { sharp.cache(false); sharp.concurrency(1); } // keep memory low on a 512 MB instance

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_DOWNLOAD = 25 * 1024 * 1024;
const MAX_RAW = 8 * 1024 * 1024;
const CONTENT_KEYS = ['brideName', 'partnerName', 'siteTitle', 'weddingDate', 'timezone', 'city', 'story', 'hashtag'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let running = false;
const opts = { timeoutMs: 20000, retries: 3, delayMs: 400, retryDelayMs: 1500 };

function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

async function download(url) {
  if (!/^https?:\/\//i.test(String(url))) throw new Error('not an http(s) URL');
  let lastErr;
  for (let attempt = 0; attempt <= opts.retries; attempt++) {
    if (attempt) await sleep(opts.retryDelayMs * attempt);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5' },
        redirect: 'follow',
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const len = Number(res.headers.get('content-length') || 0);
      if (len > MAX_DOWNLOAD) { res.body?.cancel().catch(() => {}); throw new Error('file too large'); }
      const type = String(res.headers.get('content-type') || '').toLowerCase();
      if (type && !/^(image\/|application\/octet-stream|binary\/)/.test(type)) {
        res.body?.cancel().catch(() => {});
        throw new Error(`not an image (${type.split(';')[0]})`);
      }
      // Stream with a running cap so a missing or wrong Content-Length can't buffer more than MAX_DOWNLOAD
      // (Render free instances have 512 MB). Throwing inside for-await cancels the body.
      const chunks = [];
      let total = 0;
      for await (const chunk of res.body) {
        total += chunk.length;
        if (total > MAX_DOWNLOAD) throw new Error('file too large');
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    } catch (e) {
      lastErr = e;
      if (/HTTP 4\d\d|file too large|not an image/.test(e.message) && !/HTTP 429/.test(e.message)) break; // not worth retrying
    }
  }
  throw lastErr || new Error('download failed');
}

// → { full, thumb, mime, width, height }
async function processImage(buf, { max = 2000, thumb = 500, square = false } = {}) {
  if (sharp) {
    // ~60 MP cap: a decoded image that big is already ~180 MB; sharp's default (268 MP) could OOM a 512 MB instance.
    const base = () => sharp(buf, { failOn: 'error', limitInputPixels: 60e6 }).rotate();
    const box = (n) => (square ? { width: n, height: n, fit: 'cover', position: 'centre' } : { width: n, height: n, fit: 'inside', withoutEnlargement: true });
    const full = await base().resize(box(max)).jpeg({ quality: 85, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    const th = await base().resize(box(thumb)).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
    return { full: full.data, thumb: th, mime: 'image/jpeg', width: full.info.width, height: full.info.height };
  }
  const mime = sniff(buf);
  if (!mime) throw new Error('not a JPEG/PNG/WebP image');
  if (buf.length > MAX_RAW) throw new Error('image over 8 MB and no resizer available');
  return { full: buf, thumb: buf, mime, width: null, height: null };
}

async function insertPhoto(kind, img, sourceUrl, uploader) {
  const r = await db.q(
    `INSERT INTO photos(kind, full_data, thumb_data, mime, width, height, uploader, caption, approved, source_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'',true,$8) RETURNING id`,
    [kind, img.full, img.thumb, img.mime, img.width, img.height, String(uploader || '').slice(0, 60), sourceUrl]);
  return r.rows[0].id;
}

const statusKey = (file) => `import_status:${file}`;
const doneKey = (file) => `import_done:${file}`;
const themeKey = (file) => `import_theme_done:${file}`;

// Wedding colors from the import file's `theme` (4 strict #RRGGBB). Runs ONCE per file (settings key
// import_theme_done:<file>): saves it as a palette (named `themeName`) and applies it only if the site's colors
// were never customized (unset or the default palette). A theme the admin picked is never overwritten, and
// resetting to default later doesn't bring it back (the key is set either way).
async function applyTheme(file, ctx, data) {
  if (!data) data = JSON.parse(fs.readFileSync(resolveFile(file, ctx.rootDir), 'utf8'));
  if (!data || data.theme == null) return 'none';
  const colors = palettes.cleanColors(data.theme);
  if (!colors) { console.log('[import] theme skipped: needs primary/accent/background/text as #RRGGBB'); return 'invalid'; }
  if (await db.getSetting(themeKey(file))) return 'done-before';
  const name = (typeof data.themeName === 'string' && data.themeName.trim()) || 'Imported colors';
  const p = await palettes.add(name, colors, 'import');
  if (p.error) console.log(`[import] theme palette not saved: ${p.error}`);
  const c = await db.getContent();
  const untouched = !c.colors || theme.isDefault(theme.normalize(c.colors));
  if (untouched) await db.setSetting('content', { ...c, colors });
  await db.setSetting(themeKey(file), { at: new Date().toISOString(), applied: untouched, colors });
  console.log(`[import] theme ${untouched ? 'applied' : 'kept the admin\'s colors (saved as a palette only)'}`);
  return untouched ? 'applied' : 'kept';
}

async function getStatus(file) { return (await db.getSetting(statusKey(file))) || null; }
function isRunning() { return running; }

function resolveFile(file, rootDir) {
  const p = path.resolve(rootDir, file);
  if (!p.startsWith(path.resolve(rootDir) + path.sep)) throw new Error('IMPORT_FILE must be inside the app folder');
  return p;
}

// ctx.clean(body) → { data } | { error }: the server's own content validator, so imported values obey the same rules.
async function runImport(file, ctx) {
  if (running) return { started: false, reason: 'An import is already running.' };
  running = true;
  const st = { state: 'running', file, startedAt: new Date().toISOString(), total: 0, done: 0, ok: 0, skipped: 0, failed: 0, log: [] };
  const log = (msg) => {
    console.log(`[import] ${msg}`);
    st.log.push(msg);
    if (st.log.length > 200) st.log.splice(0, st.log.length - 200);
  };
  const save = () => db.setSetting(statusKey(file), st).catch(() => {});
  try {
    const data = JSON.parse(fs.readFileSync(resolveFile(file, ctx.rootDir), 'utf8'));
    const firstRun = !(await db.getSetting(doneKey(file)));
    const party = Array.isArray(data.party) ? data.party : [];
    const registry = Array.isArray(data.registry) ? data.registry : [];
    const album = (Array.isArray(data.album) ? data.album : []).slice();
    if (data.extraHeroPhoto) album.unshift({ url: data.extraHeroPhoto, uploaderName: (album[0] && album[0].uploaderName) || '' });
    const floralList = Array.isArray(data.florals) ? data.florals : [];
    st.total = (data.content ? 1 : 0) + (data.heroPhoto ? 1 : 0) + (registry.length ? 1 : 0) + party.length + album.length + (floralList.length ? 1 : 0);
    log(`start ${file} (${firstRun ? 'first run' : 're-run'}; ${sharp ? 'resizing with sharp' : 'no resizer'})`);
    await save();
    const step = async (label, fn) => {
      st.done += 1;
      try {
        const r = await fn();
        if (r === 'skip') { st.skipped += 1; log(`${st.done}/${st.total} ${label} — already there`); } else { st.ok += 1; log(`${st.done}/${st.total} ${label} — ok`); }
      } catch (e) {
        st.failed += 1;
        log(`${st.done}/${st.total} ${label} — FAILED: ${e.message}`);
      }
      await save();
    };

    // 1) site text. First run: set the fields. Re-runs: only fill fields still empty or at their defaults.
    if (data.content) {
      await step('site content', async () => {
        const c = await db.getContent();
        const defs = db.defaultContent();
        const pick = {};
        for (const k of CONTENT_KEYS) {
          if (!(k in data.content)) continue;
          if (c[k] === data.content[k]) continue;
          if (firstRun || !c[k] || c[k] === defs[k]) pick[k] = data.content[k];
        }
        if (!Object.keys(pick).length) return 'skip';
        const v = ctx.clean(pick);
        if (v.error) throw new Error(v.error);
        await db.setSetting('content', { ...c, ...v.data });
      });
    }

    // 1b) wedding colors (one time; never over colors the admin picked)
    if (data.theme != null) {
      try { log(`theme — ${await applyTheme(file, ctx, data)}`); } catch (e) { log(`theme — FAILED: ${e.message}`); }
    }

    // 2) hero photo
    if (data.heroPhoto) {
      await step('hero photo', async () => {
        const c = await db.getContent();
        if (c.heroPhotoId) {
          const cur = await db.q(`SELECT source_url FROM photos WHERE id=$1`, [c.heroPhotoId]);
          if (cur.rows[0] && cur.rows[0].source_url === data.heroPhoto) return 'skip';
          if (!firstRun) return 'skip'; // they picked their own hero since — keep it
        }
        const img = await processImage(await download(data.heroPhoto), { max: 2400, thumb: 600 });
        const id = await insertPhoto('hero', img, data.heroPhoto, '');
        const c2 = await db.getContent();
        const old = c2.heroPhotoId;
        await db.setSetting('content', { ...c2, heroPhotoId: id });
        if (old) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='hero'`, [old]);
        await sleep(opts.delayMs);
      });
    }

    // 3) registry
    if (registry.length) {
      await step(`registry (${registry.length})`, async () => {
        const c = await db.getContent();
        const have = new Set((c.registry || []).map((x) => String(x.url).trim().toLowerCase()));
        const add = [];
        for (const x of registry) {
          if (!x || !x.url || have.has(String(x.url).trim().toLowerCase())) continue;
          const v = ctx.clean({ registry: [x] }); // same rules as the admin form, one item at a time
          if (v.error) { log(`   registry item skipped: ${v.error}`); continue; }
          add.push(...v.data.registry);
          have.add(String(x.url).trim().toLowerCase());
        }
        if (!add.length) return 'skip';
        const c2 = await db.getContent();
        await db.setSetting('content', { ...c2, registry: [...(c2.registry || []), ...add].slice(0, 30) });
      });
    }

    // 4) wedding party, in order
    for (const m of party) {
      const name = String((m && m.name) || '').trim().slice(0, 80);
      await step(`party: ${name || '(no name)'}`, async () => {
        if (!name) throw new Error('missing name');
        const ex = await db.q(`SELECT id, photo_id FROM wedding_party WHERE lower(name)=lower($1) OR (source_url IS NOT NULL AND source_url=$2) LIMIT 1`, [name, m.photo || '']);
        if (ex.rows.length) {
          // Already there. If an earlier run couldn't get the photo, try once more; never replace a photo.
          if (ex.rows[0].photo_id || !m.photo) return 'skip';
          const img = await processImage(await download(m.photo), { max: 600, thumb: 300, square: true });
          const pid = await insertPhoto('party', img, m.photo, '');
          await db.q(`UPDATE wedding_party SET photo_id=$1 WHERE id=$2 AND photo_id IS NULL`, [pid, ex.rows[0].id]);
          await sleep(opts.delayMs);
          return;
        }
        const side = ['bride', 'groom', 'both'].includes(m.side) ? m.side : 'both';
        const r = await db.q(`INSERT INTO wedding_party(name, role, bio, side, sort, source_url)
          VALUES ($1,$2,$3,$4, COALESCE((SELECT max(sort) + 1 FROM wedding_party), 0), $5) RETURNING id`,
          [name, String(m.role || '').slice(0, 60), String(m.bio || '').slice(0, 600), side, m.photo || null]);
        if (m.photo) {
          try {
            const img = await processImage(await download(m.photo), { max: 600, thumb: 300, square: true });
            const pid = await insertPhoto('party', img, m.photo, '');
            await db.q(`UPDATE wedding_party SET photo_id=$1 WHERE id=$2`, [pid, r.rows[0].id]);
          } catch (e) {
            st.failed += 1; st.ok -= 1; // counted as ok by step(); the member exists but the photo didn't make it
            log(`   photo for ${name} failed (${e.message}) — added with initials`);
          }
          await sleep(opts.delayMs);
        }
      });
    }

    // 5) album — newest-first on the site, so add in reverse to keep the original site's order.
    for (let i = album.length - 1; i >= 0; i--) {
      const a = album[i] || {};
      await step(`album photo ${i + 1}/${album.length}`, async () => {
        if (!a.url) throw new Error('missing url');
        const ex = await db.q(`SELECT 1 FROM photos WHERE source_url=$1 AND kind='album' LIMIT 1`, [a.url]);
        if (ex.rows.length) return 'skip';
        const img = await processImage(await download(a.url), { max: 2000, thumb: 500 });
        await insertPhoto('album', img, a.url, a.uploaderName || '');
        await sleep(opts.delayMs);
      });
    }

    // 6) watercolor flower sets (`florals` array) — see lib/florals.js
    if (floralList.length) {
      await step(`watercolor flowers (${floralList.length})`, async () => {
        const r = await require('./florals').importList(floralList, log);
        if (r.failed) throw new Error(`${r.failed} set(s) failed`);
        if (!r.ok) return 'skip';
      });
    }

    st.state = 'done';
    st.finishedAt = new Date().toISOString();
    log(`finished: ${st.ok} added, ${st.skipped} already there, ${st.failed} failed`);
    await save();
    await db.setSetting(doneKey(file), { at: st.finishedAt, ok: st.ok, skipped: st.skipped, failed: st.failed });
    return { started: true, status: st };
  } catch (e) {
    st.state = 'done';
    st.finishedAt = new Date().toISOString();
    st.failed += 1;
    log(`stopped: ${e.message}`);
    await save();
    return { started: true, status: st };
  } finally {
    running = false;
  }
}

async function maybeAutoRun(file, ctx) {
  if (!file) return;
  try {
    // The theme step also runs for imports that finished before it existed.
    try { await applyTheme(file, ctx); } catch (e) { console.error('[import] theme error', e.message); }
    if (await db.getSetting(doneKey(file))) return;
    await runImport(file, ctx);
  } catch (e) { console.error('[import] auto-run error', e.message); }
}

module.exports = { runImport, maybeAutoRun, applyTheme, getStatus, isRunning, opts, download };
