'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');

const db = require('./lib/db');
const sms = require('./lib/sms');
const U = require('./lib/util');
const theme = require('./lib/theme');
const palettes = require('./lib/palettes');
const importer = require('./lib/importer');
const florals = require('./lib/florals');
const qr = require('./lib/qr');
const appicon = require('./lib/appicon');
const seating = require('./lib/seating');
const imaging = require('./lib/imaging');
// tw/mw = widths of the grid sizes, only once a photo has them (the browser builds its srcset from these).
const PHOTO_TWMW = `CASE WHEN variants=${imaging.VARIANTS_V} THEN thumb_w END AS tw, CASE WHEN variants=${imaging.VARIANTS_V} THEN medium_w END AS mw`;

const PORT = process.env.PORT || 3000;
const DEFAULT_PIN = '2026';
const ADMIN_PIN = (process.env.ADMIN_PIN || '').trim() || DEFAULT_PIN;
const PIN_IS_DEFAULT = !(process.env.ADMIN_PIN || '').trim();
const COOKIE = 'wsess';
const SESSION_DAYS = 30;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// ---------- basic security headers ----------
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'Content-Security-Policy': [
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "script-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  });
  next();
});

app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));

// Build id: pages carry it in <meta name="build">; common.js compares it with /api/version when the
// home-screen app is opened/resumed and reloads to pick up a new deploy. Render sets RENDER_GIT_COMMIT;
// elsewhere it's boot time + the page asset version (changes on every restart, which is harmless).
const ASSET_V = (/\?v=(\w+)/.exec(fs.readFileSync(path.join(__dirname, 'views', 'head.part'), 'utf8')) || [])[1] || '0';
const BUILD = String(process.env.RENDER_GIT_COMMIT || '').replace(/[^\w.-]/g, '').slice(0, 12) ||
  crypto.createHash('sha256').update(Date.now() + ':' + ASSET_V).digest('hex').slice(0, 12);
app.get('/api/version', (req, res) => res.set('Cache-Control', 'no-store').json({ v: BUILD }));

app.use(express.json({ limit: '300kb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 2, fields: 10 },
});

// ---------- helpers ----------
const ip = (req) => req.ip || req.socket.remoteAddress || 'unknown';
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

// "Share by text" invite (guest share buttons, install popup, admin). It invites the person to RSVP AND to tick the
// "Text me wedding updates" box themselves on /rsvp — sharing never signs anyone up (consent only from that box).
// Placeholders: {couple}, {date} ("on May 29, 2027" or empty), {link} (= PUBLIC_URL/rsvp?src=share; appended if missing).
const SHARE_MAX = 300;
const SHARE_DEFAULT = '{couple} are getting married {date}! \u{1F48D} RSVP and tap "Text me wedding updates" to get wedding texts: {link}';
function shareText(c, req) {
  const link = baseUrl(req) + '/rsvp?src=share';
  let dateText = '';
  const at = weddingAt(c);
  if (at) dateText = 'on ' + new Date(at).toLocaleDateString('en-US', { timeZone: U.isValidTz(c.timezone) ? c.timezone : 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' });
  let tpl = typeof c.shareMessage === 'string' && c.shareMessage.trim() ? c.shareMessage.trim() : SHARE_DEFAULT;
  if (!tpl.includes('{link}')) tpl += ' {link}';
  // One pass, so text the couple typed is never re-scanned.
  const vars = { couple: coupleName(c), date: dateText, link };
  return tpl.replace(/\{(couple|date|link)\}/g, (m, k) => vars[k]).replace(/[ \t]+([!.,?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}
function baseUrl(req) {
  const env = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (env) return env;
  return `${req.protocol}://${req.get('host')}`;
}

function coupleName(c) {
  const a = (c.brideName || 'Bride').trim();
  const b = (c.partnerName || '').trim();
  return b ? `${a} & ${b}` : a;
}

// Home-screen name: short couple name ("Arlene & Alec"), or the initials ("A & A") when that's too long to fit under an icon.
function initialsName(c) {
  const ini = U.initials(c.brideName, c.partnerName);
  return ini.length ? ini.join(' & ') : coupleName(c).slice(0, 12);
}
function appTitle(c) {
  const n = coupleName(c);
  return n.length <= 15 ? n : initialsName(c);
}

function weddingAt(c) {
  const d = U.zonedToUtc(c.weddingDate, c.weddingTime || '16:00', c.timezone);
  return d ? d.toISOString() : null;
}

function rsvpDeadlineAt(c) {
  if (!c.rsvpDeadline) return null;
  const d = U.zonedToUtc(c.rsvpDeadline, '23:59', c.timezone);
  return d ? d.toISOString() : null;
}

function rsvpIsOpen(c) {
  if (c.rsvpForceOpen) return true;
  const dl = rsvpDeadlineAt(c);
  if (!dl) return true;
  return Date.now() <= new Date(dl).getTime() + 59 * 1000;
}

function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG') return 'image/png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

// ---------- admin session ----------
let sessionKey = null;
async function getSessionKey() {
  if (sessionKey) return sessionKey;
  const secret = await db.getSetting('session_secret');
  sessionKey = crypto.createHash('sha256').update(ADMIN_PIN + ':' + secret).digest();
  return sessionKey;
}
function sign(key, payload) {
  return crypto.createHmac('sha256', key).update(payload).digest('base64url');
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) {
      const raw = p.slice(i + 1).trim();
      try { out[p.slice(0, i).trim()] = decodeURIComponent(raw); } catch { out[p.slice(0, i).trim()] = raw; }
    }
  });
  return out;
}
async function isAdmin(req) {
  const v = parseCookies(req)[COOKIE];
  if (!v) return false;
  const [exp, sig] = v.split('.');
  if (!exp || !sig || !/^\d+$/.test(exp) || +exp < Date.now()) return false;
  const expected = sign(await getSessionKey(), 'admin.' + exp);
  const a = Buffer.from(sig), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function sameOrigin(req) {
  const origin = req.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.get('host'); } catch { return false; }
}
const requireAdmin = wrap(async (req, res, next) => {
  if (!(await isAdmin(req))) return bad(res, 'Please sign in again.', 401);
  if (req.method !== 'GET' && !sameOrigin(req)) return bad(res, 'Bad origin', 403);
  next();
});

const loginFails = new Map(); // ip -> {count, until}
function pinMatches(pin) {
  const a = crypto.createHash('sha256').update(String(pin || '')).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PIN).digest();
  return crypto.timingSafeEqual(a, b);
}

// ---------- server-rendered HTML shells (title/OG tags for link previews) ----------
const htmlCache = {};
function readHtml(name) {
  if (!htmlCache[name] || process.env.NODE_ENV === 'development') {
    const v = (f) => fs.readFileSync(path.join(__dirname, 'views', f), 'utf8');
    htmlCache[name] = v(name)
      .replace('{{HEAD}}', v('head.part'))
      .replace('{{NAV}}', v('nav.part'))
      .replace('{{FOOTER}}', v('footer.part'));
  }
  return htmlCache[name];
}
// The RSVP text-consent wording. ONE source: the RSVP form and the public /sms-signup page both render this,
// so what carriers review is always exactly what guests tick. `couple` must already be HTML-escaped.
function smsConsentHtml(couple) {
  return `<strong>Text me wedding updates</strong>I agree to receive text updates about this wedding from ${couple} ` +
    '(event updates and reminders; message frequency varies, about 1–10 per month). Msg &amp; data rates may apply. ' +
    'Reply STOP to opt out, HELP for help. Not required to RSVP. See <a href="/terms" target="_blank" rel="noopener">SMS Terms</a> ' +
    'and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.';
}

async function sendPage(req, res, file, suffix) {
  const c = await db.getContent();
  const couple = coupleName(c);
  const title = (c.siteTitle || couple) + (suffix ? ` · ${suffix}` : '');
  let dateText = '';
  const at = weddingAt(c);
  if (at) {
    dateText = new Date(at).toLocaleDateString('en-US', { timeZone: c.timezone || 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' });
  }
  const desc = `${couple} are getting married${dateText ? ' on ' + dateText : ''}${c.city ? ' in ' + c.city : ''}. RSVP, details, registry and photos.`;
  const base = baseUrl(req);
  const ogImage = c.heroPhotoId ? `${base}/photo/${c.heroPhotoId}/full` : `${base}/og-default.svg`;
  // One pass over the template, so text the couple typed is never re-scanned for placeholders.
  const vars = {
    TITLE: U.escHtml(title),
    DESC: U.escHtml(desc),
    OG_IMAGE: U.escHtml(ogImage),
    URL: U.escHtml(base + req.path),
    COUPLE: U.escHtml(couple),
    SITE_TITLE: U.escHtml(c.siteTitle || couple),
    SITE_URL: U.escHtml(base),
    SMS_CONSENT: smsConsentHtml(U.escHtml(couple)),
    OPTIN_MSG: U.escHtml(sms.optInMessage(couple)),
    RSVP_URL: U.escHtml(base + '/rsvp?src=qr'),
    RSVP_SHORT: U.escHtml((base + '/rsvp').replace(/^https?:\/\//, '')),
    CONTACT: c.contactEmail ? `<a href="mailto:${U.escHtml(c.contactEmail)}">${U.escHtml(c.contactEmail)}</a>` : 'the couple through the RSVP page',
    // Wedding colors: only strict #RRGGBB values reach this (lib/theme.js), so the style block can't be injected into.
    THEME: `<style id="theme">${theme.themeCss(c.colors)}</style>`,
    THEME_COLOR: theme.normalize(c.colors).background,
    ICON_V: appicon.version(c),
    APP_TITLE: U.escHtml(appTitle(c)),
    // "Add to home screen" popup (public/js/install.js), admin → Settings toggle; default on.
    INSTALL_PROMPT: c.installPrompt === false ? 'off' : 'on',
    SHARE_TEXT: U.escHtml(shareText(c, req)),
    BUILD,
  };
  const html = readHtml(file).replace(/{{([A-Z_]+)}}/g, (m, k) => (k in vars ? vars[k] : m));
  res.set('Cache-Control', 'no-cache').type('html').send(html);
}

// ---------- QR code targets + scan counting ----------
// Admin → QR Code makes a code for one of these pages; the link carries ?src=qr so a scan can be counted.
const QR_TARGETS = { rsvp: { path: '/rsvp', label: 'RSVP & texts' }, home: { path: '/', label: 'Home page' }, photos: { path: '/photos', label: 'Photo album' } };
function qrTarget(v) { return Object.prototype.hasOwnProperty.call(QR_TARGETS, v) ? v : 'rsvp'; }
function qrLink(req, target) { return baseUrl(req) + QR_TARGETS[target].path + (QR_TARGETS[target].path.includes('?') ? '&' : '?') + 'src=qr'; }
function shortLink(req, target) { return (baseUrl(req) + QR_TARGETS[target].path).replace(/^https?:\/\//, '').replace(/\/$/, ''); }
// Counted once per phone per 6 hours (cookie), and never on the site's own reloads (?_r=, see common.js).
const QR_COOKIE = 'qrseen';
function countQrScan(target) {
  return wrap(async (req, res, next) => {
    if (req.query.src === 'qr' && !req.query._r && !parseCookies(req)[QR_COOKIE]) {
      res.append('Set-Cookie', `${QR_COOKIE}=1; Max-Age=${6 * 3600}; Path=/; SameSite=Lax; HttpOnly${req.secure ? '; Secure' : ''}`);
      try {
        const c = await db.getContent();
        const tz = U.isValidTz(c.timezone) ? c.timezone : 'America/Chicago';
        const day = new Date().toLocaleDateString('en-CA', { timeZone: tz }); // YYYY-MM-DD in the wedding's time zone
        await db.q(`INSERT INTO qr_scans(day, target, n) VALUES ($1, $2, 1)
                    ON CONFLICT (day, target) DO UPDATE SET n = qr_scans.n + 1`, [day, target]);
      } catch (e) { console.error('[qr] count failed', e.message); } // never block the page
    }
    next();
  });
}

app.get('/', countQrScan('home'), wrap((req, res) => sendPage(req, res, 'index.html')));
app.get('/rsvp', countQrScan('rsvp'), wrap((req, res) => sendPage(req, res, 'rsvp.html', 'RSVP')));
app.get('/photos', countQrScan('photos'), wrap((req, res) => sendPage(req, res, 'photos.html', 'Photos')));
app.get('/privacy', wrap((req, res) => sendPage(req, res, 'privacy.html', 'Privacy Policy')));
app.get('/terms', wrap((req, res) => sendPage(req, res, 'terms.html', 'SMS Terms')));
app.get('/sms-signup', wrap((req, res) => sendPage(req, res, 'sms-signup.html', 'Text updates')));
app.get('/admin', wrap(async (req, res) => {
  const c = await db.getContent();
  const vars = { BUILD, ICON_V: appicon.version(c), APP_TITLE: U.escHtml(initialsName(c) + ' Admin'), SHARE_TEXT: U.escHtml(shareText(c, req)) };
  res.set('Cache-Control', 'no-store').type('html').send(readHtml('admin.html').replace(/{{([A-Z_]+)}}/g, (m, k) => (k in vars ? vars[k] : m)));
}));

// Monogram favicon from the couple's initials.
function monogramSvg(c, size) {
  const ini = U.initials(c.brideName, c.partnerName);
  const text = ini.length ? U.escHtml(ini.join('&')) : 'A';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" rx="${size * 0.22}" fill="#5E6B4E"/>` +
    `<circle cx="${size / 2}" cy="${size / 2}" r="${size * 0.4}" fill="none" stroke="#B8975A" stroke-width="${size * 0.025}"/>` +
    `<text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" font-family="Georgia, 'Times New Roman', serif" ` +
    `font-size="${ini.length > 1 ? size * 0.32 : size * 0.5}" fill="#FBF8F3" letter-spacing="${size * 0.01}">${text}</text></svg>`;
}
app.get('/favicon.svg', wrap(async (req, res) => {
  const c = await db.getContent();
  res.set('Cache-Control', 'public, max-age=3600').type('image/svg+xml').send(monogramSvg(c, 64));
}));
// App icon files (lib/appicon.js): made from the cover/album photo or the monogram; regenerated on demand when the
// photo, crop, initials, names or colors change. Links carry ?v=<icon version>: a matching v is cached for a year,
// anything else (e.g. a phone asking for /apple-touch-icon.png on its own) for 5 minutes.
for (const name of Object.keys(appicon.FILES)) {
  app.get('/' + name, wrap(async (req, res) => {
    const c = await db.getContent();
    const f = await appicon.file(c, name);
    if (!f) return res.sendStatus(404);
    const fresh = req.query.v === appicon.version(c);
    res.set('Cache-Control', fresh ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
    res.type(f.mime).send(f.data);
  }));
}
// iOS also asks for this name.
app.get('/apple-touch-icon-precomposed.png', (req, res) => res.redirect(302, '/apple-touch-icon.png'));
function manifest(c, admin) {
  const v = appicon.version(c);
  const col = theme.normalize(c.colors);
  const name = c.siteTitle || coupleName(c);
  return {
    name: admin ? `${name} · Admin` : name,
    short_name: admin ? `${initialsName(c)} Admin` : initialsName(c),
    description: `${coupleName(c)} — wedding RSVP, details and photos.`,
    id: admin ? '/admin' : '/',
    start_url: admin ? '/admin' : '/',
    scope: admin ? '/admin' : '/',
    display: 'standalone',
    theme_color: col.primary,
    background_color: col.background,
    icons: [
      { src: `/icon-192.png?v=${v}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `/icon-512.png?v=${v}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `/icon-maskable-512.png?v=${v}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: `/apple-touch-icon.png?v=${v}`, sizes: '180x180', type: 'image/png', purpose: 'any' },
    ],
  };
}
app.get('/manifest.webmanifest', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-cache').type('application/manifest+json').send(JSON.stringify(manifest(await db.getContent(), false)));
}));
app.get('/admin.webmanifest', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-cache').type('application/manifest+json').send(JSON.stringify(manifest(await db.getContent(), true)));
}));
app.get('/og-default.svg', wrap(async (req, res) => {
  const c = await db.getContent();
  const couple = U.escHtml(coupleName(c));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#FBF8F3"/>` +
    `<rect x="30" y="30" width="1140" height="570" fill="none" stroke="#B8975A" stroke-width="2"/>` +
    `<text x="600" y="300" text-anchor="middle" font-family="Georgia, serif" font-size="84" fill="#5E6B4E">${couple}</text>` +
    `<text x="600" y="380" text-anchor="middle" font-family="Georgia, serif" font-size="30" letter-spacing="8" fill="#B8975A">WE'RE GETTING MARRIED</text></svg>`;
  res.set('Cache-Control', 'public, max-age=3600').type('image/svg+xml').send(svg);
}));

// Pass-through service worker (public/sw.js): no caching, needed for Chrome's install prompt. Always revalidated so
// a changed worker is picked up right away; never cached by the 1h static rule below.
const SW_JS = fs.readFileSync(path.join(__dirname, 'public', 'sw.js'));
app.get('/sw.js', (req, res) => {
  res.set({ 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
  res.type('application/javascript').send(SW_JS);
});

app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  maxAge: '1h',
  setHeaders: (res, p) => { if (p.endsWith('.html')) res.set('Cache-Control', 'no-cache'); },
}));

// ---------- public API ----------
const WM_MIN = 0.03, WM_MAX = 0.30, WM_DEFAULT = 0.10, HERO_BG_DEFAULT = 0.12;
function wmOpacity(v, def = WM_DEFAULT) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.round(Math.min(WM_MAX, Math.max(WM_MIN, n)) * 100) / 100;
}
// Fancy flowers: strict enums + numeric range. normFlorals() never throws (bad stored data → defaults).
// Must match the keys in public/js/florals.js STYLES.
const FL_STYLES = ['none', 'roses', 'peonies', 'ranunculus', 'anemones', 'hydrangea', 'magnolia', 'cherry', 'orchids', 'calla', 'tulips', 'romix',
  'eucalyptus', 'wildflowers', 'lavender', 'breath', 'olive', 'citrus', 'pampas', 'desert', 'bohomix', 'lineart', 'goldline'];
const FL_PLACEMENTS = ['hero', 'dividers', 'throughout'];
const FL_SIZES = ['small', 'medium', 'large'];
const FL_DEFAULT = { style: 'none', placement: 'hero', size: 'medium', opacity: 85, motion: false };
function normFlorals(f) {
  const x = f && typeof f === 'object' && !Array.isArray(f) ? f : {};
  const op = Number(x.opacity);
  return {
    style: FL_STYLES.includes(x.style) || florals.STYLE_RE.test(String(x.style)) ? x.style : FL_DEFAULT.style,
    placement: FL_PLACEMENTS.includes(x.placement) ? x.placement : FL_DEFAULT.placement,
    size: FL_SIZES.includes(x.size) ? x.size : FL_DEFAULT.size,
    opacity: Number.isInteger(op) && op >= 40 && op <= 100 ? op : FL_DEFAULT.opacity,
    motion: x.motion === true,
  };
}
function cleanFlorals(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return { error: 'Flowers settings must be an object.' };
  const keys = Object.keys(f);
  if (keys.some((k) => !Object.prototype.hasOwnProperty.call(FL_DEFAULT, k))) return { error: 'Unknown flowers setting.' };
  // `wc:<key>` = a watercolor (raster) set from floral_images; that it exists is checked by the caller (async).
  if (!FL_STYLES.includes(f.style) && !(typeof f.style === 'string' && florals.STYLE_RE.test(f.style))) return { error: 'Unknown flower style.' };
  if (!FL_PLACEMENTS.includes(f.placement)) return { error: 'Unknown flower placement.' };
  if (!FL_SIZES.includes(f.size)) return { error: 'Flower size must be small, medium or large.' };
  if (typeof f.opacity !== 'number' || !Number.isInteger(f.opacity) || f.opacity < 40 || f.opacity > 100) return { error: 'Flower opacity must be a whole number from 40 to 100.' };
  if (typeof f.motion !== 'boolean') return { error: 'Gentle motion must be on or off.' };
  return { data: { style: f.style, placement: f.placement, size: f.size, opacity: f.opacity, motion: f.motion } };
}

function publicContent(c) {
  const out = { ...c };
  out.couple = coupleName(c);
  out.initials = U.initials(c.brideName, c.partnerName);
  out.weddingAt = weddingAt(c);
  out.rsvpDeadlineAt = rsvpDeadlineAt(c);
  out.rsvpOpen = rsvpIsOpen(c);
  out.heroUrl = c.heroPhotoId ? `/photo/${c.heroPhotoId}/full` : null;
  // ?v= busts caches when the watermark is replaced (the id changes with every upload).
  out.watermarkUrl = c.watermarkPhotoId ? `/photo/${c.watermarkPhotoId}/full?v=${c.watermarkPhotoId}` : null;
  out.watermarkOpacity = wmOpacity(c.watermarkOpacity);
  out.watermarkStyle = c.watermarkStyle === 'scroll' ? 'scroll' : 'fixed';
  // Cover photo style: 'banner' (default) or 'background' = the hero photo faint + fixed behind every page.
  out.heroStyle = c.heroStyle === 'background' ? 'background' : 'banner';
  out.heroBgOpacity = wmOpacity(c.heroBgOpacity, HERO_BG_DEFAULT);
  const heroBg = out.heroStyle === 'background' && !!c.heroPhotoId;
  out.heroBanner = !!c.heroPhotoId && !heroBg; // home shows the big photo banner only in banner style
  // The one background layer every public page draws. See-through cover photo wins over a separate watermark.
  out.background = heroBg
    ? { url: `/photo/${c.heroPhotoId}/full?v=${c.heroPhotoId}`, opacity: out.heroBgOpacity, style: 'fixed', source: 'hero' }
    : out.watermarkUrl ? { url: out.watermarkUrl, opacity: out.watermarkOpacity, style: out.watermarkStyle, source: 'watermark' } : null;
  out.colors = theme.normalize(c.colors);
  out.colorsDefault = theme.DEFAULT_COLORS;
  out.theme = theme.themeVars(c.colors);
  out.partyGroupBySide = c.partyGroupBySide === true;
  out.installPrompt = c.installPrompt !== false;
  out.shareMessage = typeof c.shareMessage === 'string' ? c.shareMessage : '';
  out.shareMessageDefault = SHARE_DEFAULT;
  out.florals = normFlorals(c.florals);
  return out;
}

// Watercolor sets: attach the chosen set's image URLs (content.floralSet); a set that's gone → no flowers.
async function withFloralSet(content) {
  const st = content.florals && content.florals.style;
  if (typeof st === 'string' && st.startsWith('wc:')) {
    const set = await florals.setForStyle(st);
    if (set) content.floralSet = set;
    else content.florals = { ...content.florals, style: 'none' };
  }
  return content;
}

app.get('/api/site', wrap(async (req, res) => {
  const c = await db.getContent();
  const [updates, photos, count, party] = await Promise.all([
    db.q(`SELECT id, body, created_at FROM updates ORDER BY created_at DESC, id DESC LIMIT 30`),
    db.q(`SELECT id, uploader, caption, width, height, ${PHOTO_TWMW} FROM photos WHERE kind='album' AND approved ORDER BY id DESC LIMIT 8`),
    db.q(`SELECT count(*)::int AS n FROM photos WHERE kind='album' AND approved`),
    partyList(),
  ]);
  res.set('Cache-Control', 'no-cache');
  const content = await withFloralSet(publicContent(c));
  content.partyCount = party.length;
  res.json({ content, updates: updates.rows, photos: photos.rows, photoCount: count.rows[0].n, party });
}));

const rsvpLimiter = U.rateLimiter({ windowMs: 10 * 60 * 1000, max: 20 });
const RSVP_FIELDS = 'name, phone, email, attending, party_size, guest_names, meal, dietary, song, message, sms_opt_in, edit_token, updated_at';

function rsvpOut(r) {
  return {
    name: r.name, phone: r.phone, email: r.email, attending: r.attending, partySize: r.party_size,
    guestNames: r.guest_names, meal: r.meal, dietary: r.dietary, song: r.song, message: r.message,
    smsOptIn: r.sms_opt_in, editToken: r.edit_token, updatedAt: r.updated_at,
  };
}

// Shared validation for guest + admin RSVP writes. Returns {error} or {data}.
function validateRsvp(body, c, { admin = false } = {}) {
  const b = body || {};
  const name = U.clampStr(b.name, 120);
  if (!name) return { error: 'Please enter your full name.' };
  let phone = null;
  if (b.phone && String(b.phone).trim()) {
    phone = U.normalizePhone(b.phone);
    if (!phone) return { error: 'Please enter a valid 10-digit US phone number (or leave it blank).' };
  }
  const email = U.clampStr(b.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'That email address doesn\'t look right.' };
  if (typeof b.attending !== 'boolean') return { error: 'Please let us know if you can attend.' };
  const max = Math.min(Math.max(parseInt(c.maxParty, 10) || 6, 1), 10);
  let party = parseInt(b.partySize, 10);
  if (!b.attending) party = Number.isFinite(party) && party >= 1 ? Math.min(party, admin ? 10 : max) : 1;
  if (!Number.isFinite(party) || party < 1) party = 1;
  if (party > (admin ? 10 : max)) return { error: `Party size can be at most ${max}.` };
  const meals = Array.isArray(c.mealOptions) ? c.mealOptions : [];
  let meal = U.clampStr(b.meal, 80);
  if (!b.attending || !meals.length) meal = meal && meals.includes(meal) ? meal : '';
  else if (meal && !meals.includes(meal)) return { error: 'Please choose a meal from the list.' };
  const smsOptIn = b.smsOptIn === true;
  if (smsOptIn && !phone) return { error: 'Add your mobile number so we can text you updates.' };
  return {
    data: {
      name, phone, email, attending: b.attending, party_size: party,
      guest_names: U.clampStr(b.guestNames, 500),
      meal,
      dietary: U.clampStr(b.dietary, 500),
      song: U.clampStr(b.song, 200),
      message: U.clampStr(b.message, 2000),
      sms_opt_in: smsOptIn,
    },
  };
}

// Opt-in confirmation text (carriers/Twilio require one): only when opt-in is newly on — a new RSVP with the
// box ticked, the box going from off to on, or a new phone number while on. Unchanged saves never resend.
// Runs after the response; sms.sendOptInConfirmation never throws and skips STOP'd numbers / no Twilio.
function newlyOptedIn(prev, next) {
  if (!next.sms_opt_in || !next.phone) return false;
  return !prev || !prev.sms_opt_in || prev.phone !== next.phone;
}
function maybeConfirmOptIn(prev, next, c) {
  if (!newlyOptedIn(prev, next)) return;
  sms.sendOptInConfirmation({ rsvpId: next.id, name: next.name, phone: next.phone, couple: coupleName(c) })
    .catch((e) => console.error('[sms] opt-in confirmation', e.message));
}

app.post('/api/rsvp', wrap(async (req, res) => {
  if (!rsvpLimiter(ip(req))) return bad(res, 'Too many submissions — please try again in a few minutes.', 429);
  const c = await db.getContent();
  if (!rsvpIsOpen(c)) return bad(res, 'RSVPs are closed. Please reach out to the couple directly.', 403);
  const v = validateRsvp(req.body, c);
  if (v.error) return bad(res, v.error);
  const d = v.data;
  const editToken = typeof req.body.editToken === 'string' ? req.body.editToken.slice(0, 64) : '';

  // Personal invite link (/rsvp?g=TOKEN): links this RSVP to the invited party; a party that already replied
  // updates its reply. Unknown/deleted tokens are ignored (it's then a normal RSVP).
  const guestToken = typeof req.body.guestToken === 'string' && seating.TOKEN_RE.test(req.body.guestToken) ? req.body.guestToken : '';
  let target = null;
  let viaGuestToken = false;
  if (editToken) {
    const r = await db.q(`SELECT id FROM rsvps WHERE edit_token=$1`, [editToken]);
    target = r.rows[0] || null;
  }
  if (!target && guestToken) {
    const g = await seating.guestByToken(guestToken);
    if (g && g.rsvp_id) { target = { id: g.rsvp_id }; viaGuestToken = true; }
  }
  // The personal link never prefills phone / opt-in (consent stays the guest's own act). So a guest who replied
  // before and re-submits through it with the phone left blank keeps the phone + text opt-in they already had,
  // instead of silently losing them. Typing a phone (or a different one) uses exactly what they entered.
  if (viaGuestToken && !d.phone) {
    const r = await db.q(`SELECT phone, sms_opt_in FROM rsvps WHERE id=$1`, [target.id]);
    const old = r.rows[0];
    if (old && old.phone) { d.phone = old.phone; d.sms_opt_in = !!old.sms_opt_in; }
  }
  if (!target && d.phone) {
    // Same phone only updates when the name also matches; otherwise a stranger could overwrite a guest's RSVP.
    const r = await db.q(`SELECT id, name FROM rsvps WHERE phone=$1`, [d.phone]);
    const hit = r.rows[0];
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (hit && norm(hit.name) !== norm(d.name)) {
      return bad(res, 'That phone number already has an RSVP. Use the edit link you received, or contact the couple.', 409);
    }
    target = hit || null;
  }
  const vals = [d.name, d.phone, d.email, d.attending, d.party_size, d.guest_names, d.meal, d.dietary, d.song, d.message, d.sms_opt_in];
  let row;
  let prev = null; // the row's opt-in + phone before this save (null = new RSVP)
  try {
    if (target) {
      const r = await db.q(
        `WITH old AS (SELECT id, sms_opt_in, phone FROM rsvps WHERE id=$12 FOR UPDATE)
         UPDATE rsvps r SET name=$1, phone=$2, email=$3, attending=$4, party_size=$5, guest_names=$6, meal=$7,
           dietary=$8, song=$9, message=$10, sms_opt_in=$11, updated_at=now()
           FROM old WHERE r.id=old.id
         RETURNING ${RSVP_FIELDS.split(', ').map((f) => 'r.' + f).join(', ')}, r.id, old.sms_opt_in AS old_opt_in, old.phone AS old_phone`,
        [...vals, target.id]);
      row = r.rows[0];
      prev = { sms_opt_in: row.old_opt_in, phone: row.old_phone };
    } else {
      const token = crypto.randomBytes(18).toString('base64url');
      const r = await db.q(
        `INSERT INTO rsvps(name, phone, email, attending, party_size, guest_names, meal, dietary, song, message, sms_opt_in, edit_token)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${RSVP_FIELDS}, id`, [...vals, token]);
      row = r.rows[0];
    }
  } catch (e) {
    if (e.code === '23505') return bad(res, 'That phone number is already on another RSVP. Use the edit link you received, or contact the couple.', 409);
    throw e;
  }
  // Opting in again on the site clears a previous STOP — and counts as a new opt-in, so the confirmation goes out.
  if (d.sms_opt_in && d.phone) {
    const del = await db.q(`DELETE FROM sms_optouts WHERE phone=$1 RETURNING phone`, [d.phone]);
    if (del.rows.length) prev = null;
  }
  // Seating chart / guest list: link the reply to its invited party (a failure never fails the RSVP).
  try { await seating.linkRsvp(row.id, guestToken); } catch (e) { console.error('[seating] link rsvp', e.message); }
  res.json({ ok: true, updated: !!target, rsvp: rsvpOut(row) });
  maybeConfirmOptIn(prev, { id: row.id, name: d.name, phone: d.phone, sms_opt_in: d.sms_opt_in }, c);
}));

app.get('/api/rsvp/:token', wrap(async (req, res) => {
  const r = await db.q(`SELECT ${RSVP_FIELDS} FROM rsvps WHERE edit_token=$1`, [String(req.params.token).slice(0, 64)]);
  if (!r.rows.length) return bad(res, 'We couldn\'t find that RSVP. You can submit a new one below.', 404);
  res.set('Cache-Control', 'no-store').json({ rsvp: rsvpOut(r.rows[0]) });
}));

// Personal invite link: only the party name + invited size (never phone, email or the text opt-in).
app.get('/api/rsvp/guest/:token', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const g = await seating.guestByToken(String(req.params.token));
  if (!g) return bad(res, 'We couldn\'t find that invitation link — you can still RSVP below.', 404);
  res.json({ guest: { name: g.name, partySize: g.party_size, replied: !!g.rsvp_id } });
}));

// Photos
app.get('/api/photos', wrap(async (req, res) => {
  const before = parseInt(req.query.before, 10);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 24, 1), 60);
  const r = await db.q(
    `SELECT id, uploader, caption, width, height, created_at, ${PHOTO_TWMW} FROM photos
      WHERE kind='album' AND approved ${Number.isFinite(before) ? 'AND id < $2' : ''}
      ORDER BY id DESC LIMIT $1`,
    Number.isFinite(before) ? [limit + 1, before] : [limit + 1]
  );
  const rows = r.rows.slice(0, limit);
  res.set('Cache-Control', 'no-cache').json({ photos: rows, more: r.rows.length > limit });
}));

const photoLimiter = U.rateLimiter({ windowMs: 10 * 60 * 1000, max: 30 });
// Long-edge limits per kind for the server-side re-encode (album also gets the 1000px medium size for the grid).
const PHOTO_SIZES = {
  album: { max: 2560, medium: 1000, thumb: 600 },
  hero: { max: 2560, medium: 0, thumb: 600 },
  watermark: { max: 2000, medium: 0, thumb: 600 },
  party: { max: 600, medium: 0, thumb: 300, square: true },
};
async function savePhoto(req, kind, approved) {
  const full = req.files && req.files.full && req.files.full[0];
  const thumb = req.files && req.files.thumb && req.files.thumb[0];
  if (!full) return { error: 'No photo received.' };
  const mime = sniffImage(full.buffer);
  if (!mime) return { error: 'That file isn\'t a supported image (JPEG, PNG or WebP).' };
  const thumbBuf = thumb && sniffImage(thumb.buffer) ? thumb.buffer : full.buffer;
  let row = { full: full.buffer, thumb: thumbBuf, medium: null, mime,
    width: parseInt(req.body.width, 10) || null, height: parseInt(req.body.height, 10) || null, thumbW: null, mediumW: null, variants: 0 };
  // Re-encode with sharp (EXIF rotation, ICC kept, light sharpen after downscale, mozjpeg) and make the grid
  // sizes. If sharp can't read it, the browser's own JPEGs are stored as before — an upload never fails here.
  if (imaging.available()) {
    try {
      const v = await imaging.makeSizes(full.buffer, PHOTO_SIZES[kind] || PHOTO_SIZES.album);
      row = { full: v.full, thumb: v.thumb, medium: v.medium, mime: v.mime, width: v.width, height: v.height,
        thumbW: v.thumbW, mediumW: v.mediumW, variants: v.medium ? imaging.VARIANTS_V : 0 };
    } catch (e) { console.warn(`[photos] ${kind} upload stored as sent (${e.message})`); }
  }
  const r = await db.q(
    `INSERT INTO photos(kind, full_data, thumb_data, medium_data, mime, width, height, uploader, caption, approved, thumb_w, medium_w, variants)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, approved`,
    [kind, row.full, row.thumb, row.medium, row.mime, row.width, row.height, U.clampStr(req.body.name, 60), U.clampStr(req.body.caption, 200), approved,
      row.thumbW, row.mediumW, kind === 'album' ? row.variants : -1]
  );
  return { photo: r.rows[0] };
}
const photoFields = upload.fields([{ name: 'full', maxCount: 1 }, { name: 'thumb', maxCount: 1 }]);

app.post('/api/photos', (req, res, next) => {
  if (!photoLimiter(ip(req))) return bad(res, 'Lots of uploads! Please wait a few minutes and try again.', 429);
  next();
}, photoFields, wrap(async (req, res) => {
  const c = await db.getContent();
  const out = await savePhoto(req, 'album', !c.photosRequireApproval);
  if (out.error) return bad(res, out.error);
  res.json({ ok: true, id: out.photo.id, approved: out.photo.approved });
}));

// Sizes: full (never changes for an id), medium (1000px; falls back to full until it's made), thumb (600px once
// variants=2, else the old 500px one). URLs with ?v=<VARIANTS_V> are cached for a year (immutable) — but only
// when the bytes sent are that version's; a fallback gets 5 minutes so the real one replaces it soon.
const PHOTO_COL = { full: 'full_data', thumb: 'thumb_data', medium: 'COALESCE(medium_data, full_data)' };
app.get('/photo/:id/:size(full|medium|thumb)', wrap(async (req, res) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return res.sendStatus(404);
  const id = Number(req.params.id);
  const size = req.params.size;
  const r = await db.q(`SELECT ${PHOTO_COL[size]} AS data, mime, approved, kind, variants, medium_data IS NOT NULL AS has_medium FROM photos WHERE id=$1`, [id]);
  const p = r.rows[0];
  if (!p) return res.sendStatus(404);
  const visible = p.approved || ['hero', 'watermark', 'party', 'icon'].includes(p.kind);
  if (!visible && !(await isAdmin(req))) return res.sendStatus(404);
  const exact = size === 'full' || (size === 'medium' ? p.has_medium : p.variants === imaging.VARIANTS_V);
  const versioned = String(req.query.v || '') === String(imaging.VARIANTS_V);
  let cc = 'private, no-store';
  if (visible) cc = versioned && exact ? 'public, max-age=31536000, immutable' : (exact ? 'public, max-age=604800' : 'public, max-age=300');
  res.set('Cache-Control', cc);
  if (req.query.download) res.set('Content-Disposition', `attachment; filename="wedding-photo-${id}.jpg"`);
  res.type(size === 'full' ? p.mime : sniffImage(p.data) || p.mime).send(p.data);
}));

// Watercolor flower images (floral_images). Ids are never reused and the URL carries ?v=, so cache for a year.
app.get('/floral/:id', wrap(async (req, res) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return res.sendStatus(404);
  const img = await florals.getImage(Number(req.params.id));
  if (!img || !['image/png', 'image/webp'].includes(img.mime)) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.type(img.mime).send(img.data);
}));

// Twilio inbound webhook (STOP / START handling)
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'OPTOUT', 'REVOKE']);
const START_WORDS = new Set(['START', 'UNSTOP', 'YES', 'OPTIN']);
const HELP_WORDS = new Set(['HELP', 'INFO']);
app.post('/sms/inbound', express.urlencoded({ extended: false, limit: '50kb' }), wrap(async (req, res) => {
  const sig = req.get('x-twilio-signature');
  const urls = [
    `${baseUrl(req)}/sms/inbound`,
    `${req.protocol}://${req.get('host')}${req.originalUrl}`,
    `https://${req.get('host')}${req.originalUrl}`,
  ];
  if (!sms.validTwilioSignature(sig, urls, req.body || {})) {
    console.warn('[sms] inbound signature mismatch');
    return res.status(403).type('text/plain').send('forbidden');
  }
  const word = String((req.body && req.body.Body) || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  const phone = U.normalizePhone(req.body && req.body.From);
  if (phone && STOP_WORDS.has(word)) {
    await db.q(`INSERT INTO sms_optouts(phone) VALUES ($1) ON CONFLICT (phone) DO UPDATE SET opted_out_at=now()`, [phone]);
  } else if (phone && START_WORDS.has(word)) {
    await db.q(`DELETE FROM sms_optouts WHERE phone=$1`, [phone]);
  } else if (HELP_WORDS.has(word)) {
    const c = await db.getContent();
    const msg = `${coupleName(c)} wedding updates. Reply STOP to opt out. Msg & data rates may apply. Contact: ${c.contactEmail || baseUrl(req) + '/terms'}`;
    return res.type('text/xml').send(`<?xml version="1.0" encoding="UTF-8"?><Response><Message>${U.escHtml(msg)}</Message></Response>`);
  }
  res.type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
}));

// ---------- admin API ----------
app.post('/api/admin/login', wrap(async (req, res) => {
  const key = ip(req);
  const f = loginFails.get(key);
  if (f && f.until && f.until > Date.now()) {
    const mins = Math.ceil((f.until - Date.now()) / 60000);
    return bad(res, `Too many tries. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, 429);
  }
  if (!pinMatches(req.body && req.body.pin)) {
    const prev = f && !(f.until && f.until <= Date.now()) ? f.count : 0;
    const n = prev + 1;
    loginFails.set(key, { count: n, until: n >= 8 ? Date.now() + 15 * 60 * 1000 : 0 });
    if (n >= 8) return bad(res, 'Too many tries. Admin is locked for 15 minutes.', 429);
    return bad(res, `That PIN isn't right. ${8 - n} tries left.`, 401);
  }
  loginFails.delete(key);
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const val = `${exp}.${sign(await getSessionKey(), 'admin.' + exp)}`;
  const secure = req.secure ? '; Secure' : '';
  res.set('Set-Cookie', `${COOKIE}=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
  res.json({ ok: true });
}));

app.post('/api/admin/logout', (req, res) => {
  res.set('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

app.get('/api/admin/me', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ admin: await isAdmin(req), pinIsDefault: PIN_IS_DEFAULT });
}));

app.use('/api/admin', requireAdmin);
app.use('/admin/export.csv', requireAdmin);

app.get('/api/admin/summary', wrap(async (req, res) => {
  const c = await db.getContent();
  const r = await db.q(`
    SELECT
      (SELECT count(*) FROM rsvps)::int AS rsvps,
      (SELECT count(*) FROM rsvps WHERE attending)::int AS attending_rsvps,
      (SELECT coalesce(sum(party_size),0) FROM rsvps WHERE attending)::int AS headcount,
      (SELECT count(*) FROM rsvps WHERE NOT attending)::int AS declined,
      (SELECT count(*) FROM rsvps r WHERE sms_opt_in AND phone IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM sms_optouts o WHERE o.phone=r.phone))::int AS opt_ins,
      (SELECT count(*) FROM photos WHERE kind='album')::int AS photos,
      (SELECT count(*) FROM photos WHERE kind='album' AND NOT approved)::int AS photos_pending,
      (SELECT count(*) FROM updates)::int AS updates,
      (SELECT coalesce(sum(n),0) FROM qr_scans)::int AS qr_scans`);
  const at = weddingAt(c);
  res.json({
    ...r.rows[0],
    weddingAt: at,
    daysToGo: at ? Math.ceil((new Date(at).getTime() - Date.now()) / 864e5) : null,
    couple: coupleName(c),
    rsvpOpen: rsvpIsOpen(c),
    rsvpDeadline: c.rsvpDeadline,
    texting: sms.twilioConfigured(),
    pinIsDefault: PIN_IS_DEFAULT,
    siteUrl: baseUrl(req),
  });
}));

app.get('/api/admin/rsvps', wrap(async (req, res) => {
  const r = await db.q(`
    SELECT r.*, EXISTS (SELECT 1 FROM sms_optouts o WHERE o.phone=r.phone) AS opted_out
      FROM rsvps r ORDER BY r.updated_at DESC`);
  res.json({ rsvps: r.rows.map((x) => ({ id: x.id, ...rsvpOut(x), optedOut: x.opted_out, source: x.source, createdAt: x.created_at })) });
}));

app.post('/api/admin/rsvps', wrap(async (req, res) => {
  const c = await db.getContent();
  const v = validateRsvp(req.body, c, { admin: true });
  if (v.error) return bad(res, v.error);
  const d = v.data;
  try {
    const r = await db.q(
      `INSERT INTO rsvps(name, phone, email, attending, party_size, guest_names, meal, dietary, song, message, sms_opt_in, edit_token, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'admin') RETURNING id`,
      [d.name, d.phone, d.email, d.attending, d.party_size, d.guest_names, d.meal, d.dietary, d.song, d.message, d.sms_opt_in,
        crypto.randomBytes(18).toString('base64url')]);
    try { await seating.linkRsvp(r.rows[0].id, null); } catch (e) { console.error('[seating] link rsvp', e.message); }
    res.json({ ok: true, id: r.rows[0].id });
    maybeConfirmOptIn(null, { id: r.rows[0].id, name: d.name, phone: d.phone, sms_opt_in: d.sms_opt_in }, c);
  } catch (e) {
    if (e.code === '23505') return bad(res, 'Another guest already has that phone number.', 409);
    throw e;
  }
}));

app.put('/api/admin/rsvps/:id', wrap(async (req, res) => {
  const c = await db.getContent();
  const v = validateRsvp(req.body, c, { admin: true });
  if (v.error) return bad(res, v.error);
  const d = v.data;
  try {
    const r = await db.q(
      `WITH old AS (SELECT id, sms_opt_in, phone FROM rsvps WHERE id=$12 FOR UPDATE)
       UPDATE rsvps r SET name=$1, phone=$2, email=$3, attending=$4, party_size=$5, guest_names=$6, meal=$7,
         dietary=$8, song=$9, message=$10, sms_opt_in=$11, updated_at=now()
         FROM old WHERE r.id=old.id RETURNING r.id, old.sms_opt_in AS old_opt_in, old.phone AS old_phone`,
      [d.name, d.phone, d.email, d.attending, d.party_size, d.guest_names, d.meal, d.dietary, d.song, d.message, d.sms_opt_in,
        parseInt(req.params.id, 10)]);
    if (!r.rows.length) return bad(res, 'Guest not found.', 404);
    try { await seating.linkRsvp(r.rows[0].id, null); } catch (e) { console.error('[seating] link rsvp', e.message); }
    res.json({ ok: true });
    const o = r.rows[0];
    maybeConfirmOptIn({ sms_opt_in: o.old_opt_in, phone: o.old_phone }, { id: o.id, name: d.name, phone: d.phone, sms_opt_in: d.sms_opt_in }, c);
  } catch (e) {
    if (e.code === '23505') return bad(res, 'Another guest already has that phone number.', 409);
    throw e;
  }
}));

app.delete('/api/admin/rsvps/:id', wrap(async (req, res) => {
  await db.q(`DELETE FROM rsvps WHERE id=$1`, [parseInt(req.params.id, 10)]);
  res.json({ ok: true });
}));

app.get('/admin/export.csv', wrap(async (req, res) => {
  const r = await db.q(`
    SELECT r.*, EXISTS (SELECT 1 FROM sms_optouts o WHERE o.phone=r.phone) AS opted_out
      FROM rsvps r ORDER BY r.name`);
  const head = ['Name', 'Attending', 'Party size', 'Additional guests', 'Phone', 'Email', 'Meal', 'Dietary notes',
    'Song request', 'Message', 'Text updates', 'Replied STOP', 'Added by', 'Submitted', 'Last updated'];
  const lines = [head.map(U.csvCell).join(',')];
  for (const x of r.rows) {
    lines.push([
      x.name, x.attending ? 'Yes' : 'No', x.party_size, x.guest_names, U.prettyPhone(x.phone), x.email, x.meal,
      x.dietary, x.song, x.message, x.sms_opt_in ? 'Yes' : 'No', x.opted_out ? 'Yes' : 'No', x.source,
      new Date(x.created_at).toISOString(), new Date(x.updated_at).toISOString(),
    ].map(U.csvCell).join(','));
  }
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="rsvps-${new Date().toISOString().slice(0, 10)}.csv"`,
    'Cache-Control': 'no-store',
  });
  res.send('\ufeff' + lines.join('\r\n'));
}));

// Content
const STR_FIELDS = {
  siteTitle: 120, brideName: 60, partnerName: 60, city: 120, tagline: 160,
  ceremonyVenue: 160, ceremonyAddress: 300, receptionVenue: 160, receptionAddress: 300,
  story: 6000, dressCode: 300, hashtag: 60, travel: 4000,
};
function cleanContent(body) {
  const out = {};
  const b = body || {};
  for (const [k, max] of Object.entries(STR_FIELDS)) if (k in b) out[k] = U.clampStr(b[k], max);
  if ('brideName' in out && !out.brideName) return { error: 'Bride name can\'t be empty.' };
  for (const k of ['weddingDate', 'rsvpDeadline']) {
    if (k in b) {
      const v = String(b[k] || '').trim();
      if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: `${k === 'weddingDate' ? 'Wedding date' : 'RSVP deadline'} must be a date.` };
      if (k === 'weddingDate' && !v) return { error: 'Wedding date is required.' };
      out[k] = v;
    }
  }
  for (const k of ['weddingTime', 'ceremonyTime', 'receptionTime']) {
    if (k in b) {
      const v = String(b[k] || '').trim();
      if (v && !/^\d{1,2}:\d{2}$/.test(v)) return { error: 'Times must look like 16:00.' };
      out[k] = v;
    }
  }
  if ('timezone' in b) {
    if (!U.isValidTz(b.timezone)) return { error: 'Unknown time zone.' };
    out.timezone = String(b.timezone);
  }
  if ('maxParty' in b) {
    const n = parseInt(b.maxParty, 10);
    if (!(n >= 1 && n <= 10)) return { error: 'Max party size must be between 1 and 10.' };
    out.maxParty = n;
  }
  for (const k of ['rsvpForceOpen', 'photosRequireApproval', 'partyGroupBySide']) if (k in b) out[k] = b[k] === true;
  if ('shareMessage' in b) {
    if (typeof b.shareMessage !== 'string') return { error: 'Share message must be text.' };
    const m = b.shareMessage.replace(/\r\n?/g, '\n').trim();
    if (m.length > SHARE_MAX) return { error: `Share message must be ${SHARE_MAX} characters or less.` };
    // Control chars (C0 except \n, DEL, C1), line/paragraph separators, bidi overrides (could disguise the link),
    // and lone surrogates (encodeURIComponent throws on them, breaking the sms: link).
    if (/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]|\p{Cs}/u.test(m)) return { error: 'Share message has characters that aren\'t allowed.' };
    out.shareMessage = m === SHARE_DEFAULT ? '' : m; // '' = use the default (follows future default changes)
  }
  if ('remindMessage' in b) {
    if (typeof b.remindMessage !== 'string') return { error: 'Reminder message must be text.' };
    const m = b.remindMessage.replace(/\r\n?/g, '\n').trim();
    if (m.length > seating.REMIND_MAX) return { error: `Reminder message must be ${seating.REMIND_MAX} characters or less.` };
    if (/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]|\p{Cs}/u.test(m)) return { error: 'Reminder message has characters that aren\'t allowed.' };
    out.remindMessage = m === seating.REMIND_DEFAULT ? '' : m;
  }
  if ('seatingView' in b) {
    if (!(b.seatingView === null || ['floor', 'columns', 'auto'].includes(b.seatingView))) return { error: 'Seating view must be floor, columns or auto.' };
    out.seatingView = b.seatingView;
  }
  if ('installPrompt' in b) {
    if (typeof b.installPrompt !== 'boolean') return { error: 'The home-screen popup setting must be on or off.' };
    out.installPrompt = b.installPrompt;
  }
  if ('colors' in b) {
    if (b.colors === null) out.colors = null; // reset to default palette
    else {
      const x = b.colors;
      if (typeof x !== 'object' || Array.isArray(x)) return { error: 'Colors must be a set of hex values.' };
      const keys = Object.keys(theme.DEFAULT_COLORS);
      if (!keys.every((k) => theme.isHex(x[k]))) return { error: 'Each color must be a hex value like #5E6B4E.' };
      out.colors = Object.fromEntries(keys.map((k) => [k, x[k].toUpperCase()]));
    }
  }
  if ('contactEmail' in b) {
    const e = U.clampStr(b.contactEmail, 160);
    if (e && !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(e)) return { error: 'Contact email doesn\'t look right.' };
    out.contactEmail = e;
  }
  if ('watermarkOpacity' in b) {
    const n = Number(b.watermarkOpacity);
    if (!Number.isFinite(n) || n < WM_MIN - 1e-9 || n > WM_MAX + 1e-9) return { error: 'Watermark strength must be between 3% and 30%.' };
    out.watermarkOpacity = wmOpacity(n);
  }
  if ('watermarkStyle' in b) {
    if (!['fixed', 'scroll'].includes(b.watermarkStyle)) return { error: 'Unknown watermark style.' };
    out.watermarkStyle = b.watermarkStyle;
  }
  if ('heroStyle' in b) {
    if (!['banner', 'background'].includes(b.heroStyle)) return { error: 'Unknown cover photo style.' };
    out.heroStyle = b.heroStyle;
  }
  if ('heroBgOpacity' in b) {
    const n = typeof b.heroBgOpacity === 'number' ? b.heroBgOpacity : NaN;
    if (!Number.isFinite(n) || n < WM_MIN - 1e-9 || n > WM_MAX + 1e-9) return { error: 'Cover background strength must be between 3% and 30%.' };
    out.heroBgOpacity = wmOpacity(n, HERO_BG_DEFAULT);
  }
  if ('florals' in b) {
    const fl = cleanFlorals(b.florals);
    if (fl.error) return { error: fl.error };
    out.florals = fl.data;
  }
  if ('mealOptions' in b) {
    const arr = Array.isArray(b.mealOptions) ? b.mealOptions : String(b.mealOptions || '').split('\n');
    out.mealOptions = [...new Set(arr.map((x) => U.clampStr(x, 80)).filter(Boolean))].slice(0, 12);
  }
  if ('schedule' in b) {
    if (!Array.isArray(b.schedule)) return { error: 'Schedule must be a list.' };
    out.schedule = b.schedule.slice(0, 30).map((x) => ({
      time: U.clampStr(x && x.time, 40), title: U.clampStr(x && x.title, 120), note: U.clampStr(x && x.note, 400),
    })).filter((x) => x.time || x.title || x.note);
  }
  if ('faq' in b) {
    if (!Array.isArray(b.faq)) return { error: 'FAQ must be a list.' };
    out.faq = b.faq.slice(0, 30).map((x) => ({ q: U.clampStr(x && x.q, 300), a: U.clampStr(x && x.a, 2000) }))
      .filter((x) => x.q || x.a);
  }
  if ('registry' in b) {
    if (!Array.isArray(b.registry)) return { error: 'Registry must be a list.' };
    const list = [];
    for (const x of b.registry.slice(0, 30)) {
      const name = U.clampStr(x && x.name, 100);
      const url = U.clampStr(x && x.url, 1000);
      const note = U.clampStr(x && x.note, 300);
      if (!name && !url && !note) continue;
      if (!name) return { error: 'Each registry needs a store name.' };
      if (!U.isHttpUrl(url)) return { error: `The link for "${name}" must start with http:// or https://` };
      list.push({ name, url, note });
    }
    out.registry = list;
  }
  return { data: out };
}

app.get('/api/admin/content', wrap(async (req, res) => {
  res.json({ content: await withFloralSet(publicContent(await db.getContent())) });
}));

app.put('/api/admin/content', wrap(async (req, res) => {
  const v = cleanContent(req.body);
  if (v.error) return bad(res, v.error);
  if (v.data.florals && v.data.florals.style.startsWith('wc:') && !(await florals.setForStyle(v.data.florals.style))) return bad(res, 'That watercolor flower set doesn\'t exist (any more).');
  const c = await db.getContent();
  const next = { ...c, ...v.data };
  // Keep the site title in step with the names unless it was customized.
  if (c.siteTitle === coupleName(c) && (!('siteTitle' in v.data) || v.data.siteTitle === c.siteTitle)) next.siteTitle = coupleName(next);
  if (!next.siteTitle) next.siteTitle = coupleName(next);
  await db.setSetting('content', next);
  res.json({ ok: true, content: await withFloralSet(publicContent(next)), shareText: shareText(next, req) });
}));

app.post('/api/admin/hero', photoFields, wrap(async (req, res) => {
  const out = await savePhoto(req, 'hero', true);
  if (out.error) return bad(res, out.error);
  const c = await db.getContent();
  const old = c.heroPhotoId;
  await db.setSetting('content', { ...c, heroPhotoId: out.photo.id });
  if (old) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='hero'`, [old]);
  res.json({ ok: true, heroUrl: `/photo/${out.photo.id}/full` });
}));

// Saved color palettes ("Save as my palette"). Applying one only fills the color pickers; Save changes stores it.
app.get('/api/admin/palettes', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ palettes: await palettes.list(), max: palettes.MAX });
}));
app.post('/api/admin/palettes', wrap(async (req, res) => {
  const b = req.body || {};
  const out = await palettes.add(b.name, b.colors, 'admin');
  if (out.error) return bad(res, out.error, 400);
  res.json({ ok: true, palettes: out.palettes, updated: out.updated });
}));
app.delete('/api/admin/palettes/:id', wrap(async (req, res) => {
  if (!/^[0-9a-f]{12}$/.test(req.params.id)) return bad(res, 'Bad palette id.', 400);
  if (!(await palettes.remove(req.params.id))) return bad(res, 'That palette is gone already.', 404);
  res.json({ ok: true, palettes: await palettes.list() });
}));

app.delete('/api/admin/hero', wrap(async (req, res) => {
  const c = await db.getContent();
  if (c.heroPhotoId) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='hero'`, [c.heroPhotoId]);
  await db.setSetting('content', { ...c, heroPhotoId: null });
  res.json({ ok: true });
}));

// Background watermark photo (admin-only via /api/admin middleware; same type sniff + size cap as all photos).
app.post('/api/admin/watermark', photoFields, wrap(async (req, res) => {
  const out = await savePhoto(req, 'watermark', true);
  if (out.error) return bad(res, out.error);
  const c = await db.getContent();
  const old = c.watermarkPhotoId;
  const next = { ...c, watermarkPhotoId: out.photo.id };
  await db.setSetting('content', next);
  if (old) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='watermark'`, [old]);
  res.json({ ok: true, watermarkUrl: publicContent(next).watermarkUrl });
}));

app.delete('/api/admin/watermark', wrap(async (req, res) => {
  const c = await db.getContent();
  if (c.watermarkPhotoId) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='watermark'`, [c.watermarkPhotoId]);
  await db.setSetting('content', { ...c, watermarkPhotoId: null });
  res.json({ ok: true });
}));

// Use an album photo as the hero / watermark. Copies the bytes into a new hero/watermark row
// (never a reference), so deleting the album photo later can't break the cover or background.
// Same size rules as an upload (hero 2560px, watermark 2000px long edge); hidden photos allowed (admin only).
let sharpLib = null;
try { sharpLib = require('sharp'); } catch { /* optional */ }
async function copyAlbumPhoto(rawId, kind, maxEdge) {
  const id = typeof rawId === 'number' ? rawId : (typeof rawId === 'string' && /^\d{1,10}$/.test(rawId) ? Number(rawId) : NaN);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return { error: 'Pick a photo from the album.', status: 400 };
  const r = await db.q(`SELECT full_data, thumb_data, mime, width, height FROM photos WHERE id=$1 AND kind='album'`, [id]);
  const p = r.rows[0];
  if (!p) return { error: 'That photo isn\'t in the album any more.', status: 404 };
  let full = p.full_data, thumb = p.thumb_data, mime = sniffImage(p.full_data) || p.mime, w = p.width, h = p.height;
  if (!sniffImage(full)) return { error: 'That photo can\'t be used.', status: 400 };
  const tooBig = !w || !h || Math.max(w, h) > maxEdge;
  if (sharpLib && tooBig) {
    try {
      const out = await imaging.serial(() => sharpLib(full, { failOn: 'error', limitInputPixels: 60e6 }).rotate().keepIccProfile()
        .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true }).sharpen({ sigma: 0.5 })
        .jpeg({ quality: 88, mozjpeg: true }).toBuffer({ resolveWithObject: true }));
      full = out.data; mime = 'image/jpeg'; w = out.info.width; h = out.info.height;
    } catch (e) { console.warn('[from-photo] resize skipped:', e.message); }
  }
  const ins = await db.q(
    `INSERT INTO photos(kind, full_data, thumb_data, mime, width, height, uploader, caption, approved, variants)
     VALUES ($1,$2,$3,$4,$5,$6,'','',true,-1) RETURNING id`, [kind, full, thumb, mime, w, h]);
  return { id: ins.rows[0].id };
}

app.post('/api/admin/hero/from-photo', wrap(async (req, res) => {
  const out = await copyAlbumPhoto(req.body && req.body.photoId, 'hero', 2560);
  if (out.error) return bad(res, out.error, out.status);
  const c = await db.getContent();
  const old = c.heroPhotoId;
  await db.setSetting('content', { ...c, heroPhotoId: out.id });
  if (old) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='hero'`, [old]);
  res.json({ ok: true, heroUrl: `/photo/${out.id}/full` });
}));

app.post('/api/admin/watermark/from-photo', wrap(async (req, res) => {
  const out = await copyAlbumPhoto(req.body && req.body.photoId, 'watermark', 2000);
  if (out.error) return bad(res, out.error, out.status);
  const c = await db.getContent();
  const old = c.watermarkPhotoId;
  const next = { ...c, watermarkPhotoId: out.id };
  await db.setSetting('content', next);
  if (old) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='watermark'`, [old]);
  res.json({ ok: true, watermarkUrl: publicContent(next).watermarkUrl });
}));

// App icon (home-screen icon + favicons). Admin → Site Content → App icon.
async function iconInfo(c) {
  return { ...(await appicon.info(c)), appTitle: appTitle(c), tabTitle: c.siteTitle || coupleName(c) };
}
app.get('/api/admin/app-icon', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await iconInfo(await db.getContent()));
}));
app.put('/api/admin/app-icon', wrap(async (req, res) => {
  const c = await db.getContent();
  const v = appicon.clean(req.body, c);
  if (v.error) return bad(res, v.error);
  const next = { ...c, appIcon: v.data };
  await db.setSetting('content', next);
  res.json(await iconInfo(next));
}));
// Album photo → icon: copied into a photos row of kind 'icon' (≤1600px), so deleting the album photo later
// doesn't change the icon. Replaces the previous icon copy; the new photo starts with the smart crop.
app.post('/api/admin/app-icon/from-photo', wrap(async (req, res) => {
  const out = await copyAlbumPhoto(req.body && req.body.photoId, 'icon', 1600);
  if (out.error) return bad(res, out.error, out.status);
  const c = await db.getContent();
  const cur = appicon.norm(c.appIcon);
  const next = { ...c, appIcon: { ...cur, source: 'album', photoId: out.id } }; // a crop saved for another photo is ignored
  await db.setSetting('content', next);
  if (cur.photoId && cur.photoId !== out.id) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='icon'`, [cur.photoId]);
  res.json(await iconInfo(next));
}));

// Wedding party
const PARTY_SIDES = ['bride', 'groom', 'both'];
async function partyList() {
  const r = await db.q(`SELECT id, name, role, bio, side, photo_id FROM wedding_party ORDER BY sort, id`);
  return r.rows.map((m) => ({
    id: m.id, name: m.name, role: m.role, bio: m.bio, side: m.side,
    photoUrl: m.photo_id ? `/photo/${m.photo_id}/full?v=${m.photo_id}` : null,
  }));
}
function cleanMember(b) {
  const x = b || {};
  const name = U.clampStr(x.name, 80);
  if (!name) return { error: 'Please enter a name.' };
  const side = PARTY_SIDES.includes(x.side) ? x.side : 'both';
  return { data: { name, role: U.clampStr(x.role, 60), bio: U.clampStr(x.bio, 600), side } };
}
app.get('/api/admin/party', wrap(async (req, res) => {
  res.json({ party: await partyList() });
}));
app.post('/api/admin/party', wrap(async (req, res) => {
  const v = cleanMember(req.body);
  if (v.error) return bad(res, v.error);
  const n = await db.q(`SELECT count(*)::int AS n FROM wedding_party`);
  if (n.rows[0].n >= 40) return bad(res, 'That\'s the most the page can show (40).');
  const d = v.data;
  const r = await db.q(`INSERT INTO wedding_party(name, role, bio, side, sort)
    VALUES ($1,$2,$3,$4, COALESCE((SELECT max(sort) + 1 FROM wedding_party), 0)) RETURNING id`, [d.name, d.role, d.bio, d.side]);
  res.json({ ok: true, id: r.rows[0].id });
}));
app.put('/api/admin/party/:id', wrap(async (req, res) => {
  const v = cleanMember(req.body);
  if (v.error) return bad(res, v.error);
  const d = v.data;
  const r = await db.q(`UPDATE wedding_party SET name=$1, role=$2, bio=$3, side=$4 WHERE id=$5 RETURNING id`,
    [d.name, d.role, d.bio, d.side, parseInt(req.params.id, 10)]);
  if (!r.rows.length) return bad(res, 'Member not found.', 404);
  res.json({ ok: true });
}));
app.delete('/api/admin/party/:id', wrap(async (req, res) => {
  const r = await db.q(`DELETE FROM wedding_party WHERE id=$1 RETURNING photo_id`, [parseInt(req.params.id, 10)]);
  if (r.rows[0] && r.rows[0].photo_id) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='party'`, [r.rows[0].photo_id]);
  res.json({ ok: true });
}));
app.post('/api/admin/party/:id/move', wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const dir = req.body && req.body.dir === 'up' ? 'up' : 'down';
  const list = (await db.q(`SELECT id FROM wedding_party ORDER BY sort, id`)).rows.map((x) => x.id);
  const i = list.indexOf(id);
  if (i < 0) return bad(res, 'Member not found.', 404);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (j >= 0 && j < list.length) {
    [list[i], list[j]] = [list[j], list[i]];
    await db.q(`UPDATE wedding_party w SET sort = x.ord FROM unnest($1::int[]) WITH ORDINALITY AS x(id, ord) WHERE w.id = x.id`, [list]);
  }
  res.json({ ok: true });
}));
app.post('/api/admin/party/:id/photo', photoFields, wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const m = await db.q(`SELECT photo_id FROM wedding_party WHERE id=$1`, [id]);
  if (!m.rows.length) return bad(res, 'Member not found.', 404);
  const out = await savePhoto(req, 'party', true);
  if (out.error) return bad(res, out.error);
  await db.q(`UPDATE wedding_party SET photo_id=$1 WHERE id=$2`, [out.photo.id, id]);
  const old = m.rows[0].photo_id;
  if (old) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='party'`, [old]);
  res.json({ ok: true, photoUrl: `/photo/${out.photo.id}/full?v=${out.photo.id}` });
}));
app.delete('/api/admin/party/:id/photo', wrap(async (req, res) => {
  const r = await db.q(`UPDATE wedding_party w SET photo_id=NULL FROM (SELECT id, photo_id FROM wedding_party WHERE id=$1) o
    WHERE w.id=o.id RETURNING o.photo_id`, [parseInt(req.params.id, 10)]);
  if (r.rows[0] && r.rows[0].photo_id) await db.q(`DELETE FROM photos WHERE id=$1 AND kind='party'`, [r.rows[0].photo_id]);
  res.json({ ok: true });
}));

// Updates + texting
function textBody(c, text, url) {
  return `${coupleName(c)} wedding update: ${text}${url ? ' ' + url : ''}`;
}
async function fallbackInfo(message) {
  const recips = await sms.optedInRecipients();
  return { message, recipients: recips.map((r) => ({ id: r.id, name: r.name, phone: r.phone })) };
}

app.get('/api/admin/updates', wrap(async (req, res) => {
  const r = await db.q(`SELECT id, body, sent_as_text, created_at FROM updates ORDER BY created_at DESC, id DESC`);
  res.json({ updates: r.rows });
}));

app.post('/api/admin/updates', wrap(async (req, res) => {
  const body = U.clampStr(req.body && req.body.body, 600);
  if (!body) return bad(res, 'Write your update first.');
  const sendText = req.body.sendText === true;
  const c = await db.getContent();
  const configured = sms.twilioConfigured();
  const r = await db.q(`INSERT INTO updates(body, sent_as_text) VALUES ($1,$2) RETURNING id, body, created_at`,
    [body, sendText && configured]);
  const update = r.rows[0];
  const out = { ok: true, update, texting: configured };
  if (sendText) {
    const message = textBody(c, body, baseUrl(req));
    if (configured) {
      const recipients = await sms.optedInRecipients();
      out.batchId = await sms.startBatch({ kind: 'update', message, updateId: update.id, recipients });
      out.recipientCount = recipients.length;
    } else {
      out.fallback = await fallbackInfo(message);
    }
  }
  res.json(out);
}));

app.delete('/api/admin/updates/:id', wrap(async (req, res) => {
  await db.q(`DELETE FROM updates WHERE id=$1`, [parseInt(req.params.id, 10)]);
  res.json({ ok: true });
}));

app.get('/api/admin/sms/recipients', wrap(async (req, res) => {
  const c = await db.getContent();
  const text = U.clampStr(req.query.text, 600);
  res.json({ texting: sms.twilioConfigured(), ...(await fallbackInfo(text ? textBody(c, text, baseUrl(req)) : '')) });
}));

app.post('/api/admin/sms/blast', wrap(async (req, res) => {
  const text = U.clampStr(req.body && req.body.message, 600);
  if (!text) return bad(res, 'Write your message first.');
  const c = await db.getContent();
  const message = textBody(c, text, req.body.includeLink === false ? '' : baseUrl(req));
  if (!sms.twilioConfigured()) return res.json({ ok: true, texting: false, fallback: await fallbackInfo(message) });
  const recipients = await sms.optedInRecipients();
  const batchId = await sms.startBatch({ kind: 'blast', message, recipients });
  res.json({ ok: true, texting: true, batchId, recipientCount: recipients.length });
}));

app.post('/api/admin/sms/test', wrap(async (req, res) => {
  if (!sms.twilioConfigured()) return bad(res, 'Texting isn\'t connected yet.');
  const phone = U.normalizePhone(req.body && req.body.phone);
  if (!phone) return bad(res, 'Enter a valid 10-digit US mobile number.');
  const c = await db.getContent();
  try {
    await sms.sendOne(phone, `${coupleName(c)}: this is a test text from your wedding site. ${baseUrl(req)}`);
    res.json({ ok: true });
  } catch (e) {
    bad(res, 'Twilio said: ' + e.message, 502);
  }
}));

app.get('/api/admin/sms/batches', wrap(async (req, res) => {
  const r = await db.q(`SELECT * FROM sms_batches ORDER BY id DESC LIMIT 50`);
  res.json({ batches: r.rows });
}));

app.get('/api/admin/sms/batches/:id', wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const b = await db.q(`SELECT * FROM sms_batches WHERE id=$1`, [id]);
  if (!b.rows.length) return bad(res, 'Not found', 404);
  const l = await db.q(`SELECT id, name, phone, status, error, created_at FROM sms_log WHERE batch_id=$1 ORDER BY id`, [id]);
  res.json({ batch: b.rows[0], log: l.rows });
}));

app.get('/api/admin/sms/optouts', wrap(async (req, res) => {
  const r = await db.q(`SELECT o.phone, o.opted_out_at, r.name FROM sms_optouts o LEFT JOIN rsvps r ON r.phone=o.phone ORDER BY o.opted_out_at DESC`);
  res.json({ optouts: r.rows });
}));

// ---------- Seating chart + invited-guest list (lib/seating.js) ----------
function weddingDateText(c) {
  const at = weddingAt(c);
  return at ? 'on ' + new Date(at).toLocaleDateString('en-US', { timeZone: U.isValidTz(c.timezone) ? c.timezone : 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' }) : '';
}
const send = (res, out) => (out && out.error ? res.status(out.code || 400).json({ error: out.error, ...(out.free != null ? { free: out.free } : {}) }) : res.json({ ok: true, ...out }));
const idParam = (req, res) => { const id = seating.parseId(req.params.id); if (!id) bad(res, 'Bad id.'); return id; };

app.get('/api/admin/seating/version', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ v: await seating.version() });
}));
app.get('/api/admin/seating', wrap(async (req, res) => {
  const [v, st, c, undoInfo] = await Promise.all([seating.version(), seating.loadAll(), db.getContent(), seating.undoInfo()]);
  const base = baseUrl(req);
  st.guests.forEach((g) => { g.link = `${base}/rsvp?g=${g.token}`; });
  res.set('Cache-Control', 'no-store').json({
    v, ...st,
    changes: await seating.changesSinceReorder(st.guests),
    undo: undoInfo,
    view: ['floor', 'columns', 'auto'].includes(c.seatingView) ? c.seatingView : null,
    remindMessage: typeof c.remindMessage === 'string' ? c.remindMessage : '',
    remindDefault: seating.REMIND_DEFAULT,
    couple: coupleName(c), brideName: c.brideName || '', partnerName: c.partnerName || '', dateText: weddingDateText(c),
    texting: sms.twilioConfigured(),
  });
}));

app.post('/api/admin/guests', wrap(async (req, res) => {
  const v = seating.cleanGuest(req.body);
  if (v.error) return bad(res, v.error);
  send(res, await seating.addGuest(v.data));
}));
app.put('/api/admin/guests/:id', wrap(async (req, res) => {
  const id = idParam(req, res); if (!id) return;
  const v = seating.cleanGuest(req.body);
  if (v.error) return bad(res, v.error);
  send(res, await seating.updateGuest(id, v.data));
}));
app.delete('/api/admin/guests/:id', wrap(async (req, res) => {
  const id = idParam(req, res); if (!id) return;
  send(res, await seating.deleteGuest(id));
}));
app.put('/api/admin/guests/:id/status', wrap(async (req, res) => {
  const id = idParam(req, res); if (!id) return;
  const v = seating.cleanMark(req.body);
  if (v.error) return bad(res, v.error);
  send(res, await seating.markGuest(id, v.data));
}));
app.put('/api/admin/guests/:id/lock', wrap(async (req, res) => {
  const id = idParam(req, res); if (!id) return;
  const v = seating.cleanLock(req.body);
  if (v.error) return bad(res, v.error);
  send(res, await seating.lockGuest(id, v.data.locked));
}));
app.post('/api/admin/guests/import', wrap(async (req, res) => {
  const e = seating.onlyKeys(req.body, ['text']);
  if (e) return bad(res, e);
  const p = seating.parseImport(req.body.text, await db.getContent());
  if (p.error) return bad(res, p.error);
  const out = await seating.importGuests(p.rows);
  res.json({ ok: true, ...out, errors: [...p.errors, ...out.errors].sort((a, b) => a.line - b.line) });
}));
// Reminder taps are tracked so the list shows who was reminded and when.
app.post('/api/admin/guests/reminded', wrap(async (req, res) => {
  const e = seating.onlyKeys(req.body, ['ids', 'via']);
  if (e) return bad(res, e);
  const ids = req.body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || !ids.every((x) => Number.isInteger(x) && x > 0 && x < 2 ** 31)) return bad(res, 'ids must be a list of guest ids.');
  if (!['text', 'copy', 'copyall'].includes(req.body.via)) return bad(res, 'via must be text, copy or copyall.');
  res.json({ ok: true, marked: await seating.markReminded([...new Set(ids)]) });
}));
// Twilio reminders ONLY to no-response guests whose number already opted in to texts (and never replied STOP).
// Everyone else is reminded from the couple's own phone (sms: links) — they never agreed to texts from us.
app.post('/api/admin/guests/remind-sms', wrap(async (req, res) => {
  const e = seating.onlyKeys(req.body, ['ids']);
  if (e) return bad(res, e);
  if (!sms.twilioConfigured()) return bad(res, 'Texting isn\'t connected.');
  const c = await db.getContent();
  const st = await seating.loadAll();
  let list = st.guests.filter((g) => g.status === 'none' && g.smsOk && g.phone);
  if (req.body.ids !== undefined) {
    if (!Array.isArray(req.body.ids) || !req.body.ids.every((x) => Number.isInteger(x) && x > 0)) return bad(res, 'ids must be a list of guest ids.');
    const want = new Set(req.body.ids);
    list = list.filter((g) => want.has(g.id));
  }
  if (!list.length) return bad(res, 'Nobody to text — no-response guests who opted in to texts: 0.');
  const base = baseUrl(req);
  const vars = (g) => ({ name: g.name, couple: coupleName(c), date: weddingDateText(c), link: `${base}/rsvp?g=${g.token}` });
  const recipients = list.map((g) => ({ id: null, name: g.name, phone: g.phone, message: seating.remindText(c.remindMessage, vars(g)) }));
  const batchId = await sms.startBatch({ kind: 'remind', message: seating.remindText(c.remindMessage, { ...vars(list[0]), name: '{name}', link: base + '/rsvp?g=…' }), recipients });
  await seating.markReminded(list.map((g) => g.id));
  res.json({ ok: true, batchId, recipientCount: recipients.length });
}));

app.post('/api/admin/seating/tables', wrap(async (req, res) => {
  const v = seating.cleanTable(req.body, false);
  if (v.error) return bad(res, v.error);
  send(res, await seating.addTable(v.data));
}));
app.put('/api/admin/seating/tables/:id', wrap(async (req, res) => {
  const id = idParam(req, res); if (!id) return;
  const v = seating.cleanTable(req.body, true);
  if (v.error) return bad(res, v.error);
  send(res, await seating.updateTable(id, v.data));
}));
app.delete('/api/admin/seating/tables/:id', wrap(async (req, res) => {
  const id = idParam(req, res); if (!id) return;
  send(res, await seating.deleteTable(id));
}));
app.put('/api/admin/seating/assign', wrap(async (req, res) => {
  const v = seating.cleanAssign(req.body);
  if (v.error) return bad(res, v.error);
  send(res, await seating.assign(v.data));
}));
app.post('/api/admin/seating/swap', wrap(async (req, res) => {
  const v = seating.cleanSwap(req.body);
  if (v.error) return bad(res, v.error);
  send(res, await seating.swap(v.data));
}));
app.post('/api/admin/seating/auto', wrap(async (req, res) => {
  const v = seating.cleanAuto(req.body);
  if (v.error) return bad(res, v.error);
  send(res, await seating.autoSeat(v.data));
}));
app.post('/api/admin/seating/reorder', wrap(async (req, res) => {
  const v = seating.cleanReorder(req.body);
  if (v.error) return bad(res, v.error);
  send(res, await seating.reorder(v.data));
}));
app.post('/api/admin/seating/undo', wrap(async (req, res) => {
  const e = seating.onlyKeys(req.body || {}, []);
  if (e) return bad(res, e);
  send(res, await seating.undo());
}));

// Printable seating chart (tables + names) and alphabetical escort-card list, in the wedding theme.
// "Can't make it" parties are left off both.
const sortKey = (n) => String(n).replace(/^the\s+/i, '').toLowerCase();
app.get('/admin/seating/print', wrap(async (req, res) => {
  if (!(await isAdmin(req))) return res.redirect(302, '/admin#seating');
  const kind = req.query.kind === 'escort' ? 'escort' : 'chart';
  const c = await db.getContent();
  const st = await seating.loadAll();
  const couple = coupleName(c);
  const esc = U.escHtml;
  const sideLabel = { bride: `Bride side${c.brideName ? ' · ' + c.brideName : ''}`, groom: `Groom side${c.partnerName ? ' · ' + c.partnerName : ''}`, both: 'Both sides' };
  const byId = new Map(st.tables.map((t) => [t.id, t]));
  const left = st.guests.filter((g) => g.status === 'no' && g.seated).length;
  let body = '';
  if (kind === 'chart') {
    for (const side of ['bride', 'groom', 'both']) {
      const ts = st.tables.filter((t) => t.side === side);
      if (!ts.length) continue;
      body += `<section class="sp-side"><h2>${esc(sideLabel[side])}</h2><div class="sp-tables">`;
      for (const t of ts) {
        const ppl = st.guests.filter((g) => g.status !== 'no').flatMap((g) => g.seats.filter((s) => s.tableId === t.id).map((s) => ({ g, n: s.seats })));
        const used = ppl.reduce((n, x) => n + x.n, 0);
        body += `<article class="sp-t"><h3>${esc(t.name)}</h3><div class="sp-cap">${used} of ${t.capacity} seats</div><ul>` +
          (ppl.length ? ppl.sort((a, b) => sortKey(a.g.name).localeCompare(sortKey(b.g.name))).map((x) => `<li>${esc(x.g.name)}${x.n > 1 ? ` <span>(${x.n})</span>` : ''}${x.g.status === 'none' ? ' <i>no reply yet</i>' : ''}</li>`).join('') : '<li class="sp-empty">—</li>') +
          `</ul></article>`;
      }
      body += `</div></section>`;
    }
    if (!st.tables.length) body = '<p class="sp-none">No tables yet — build the chart in Admin → Seating.</p>';
  } else {
    const rows = st.guests.filter((g) => g.status !== 'no' && g.seated)
      .sort((a, b) => sortKey(a.name).localeCompare(sortKey(b.name)))
      .map((g) => `<li><span class="nm">${esc(g.name)}${g.seated > 1 ? ` <small>(${g.seated})</small>` : ''}</span><span class="dots" aria-hidden="true"></span><span class="tb">${g.seats.map((s) => esc((byId.get(s.tableId) || {}).name || '')).join(', ')}</span></li>`);
    body = rows.length ? `<ol class="sp-escort">${rows.join('')}</ol>` : '<p class="sp-none">Nobody is seated yet — build the chart in Admin → Seating.</p>';
  }
  const vars = {
    TITLE: esc(`${couple} · ${kind === 'chart' ? 'Seating chart' : 'Escort cards'}`),
    THEME: `<style id="theme">${theme.themeCss(c.colors)}</style>`,
    KIND: kind,
    COUPLE: esc(couple),
    HEADING: kind === 'chart' ? 'Seating chart' : 'Find your table',
    WHEN: esc(weddingDateText(c).replace(/^on /, '')),
    BODY: body,
    NOTE: left ? `<p class="sp-note">${left} part${left === 1 ? 'y' : 'ies'} who can't make it ${left === 1 ? 'is' : 'are'} left off. Tap Reorder in Admin → Seating to free their seats.</p>` : '',
    CHART_CUR: kind === 'chart' ? ' aria-current="page"' : '',
    ESCORT_CUR: kind === 'escort' ? ' aria-current="page"' : '',
    ICON_V: appicon.version(c),
    BUILD,
  };
  const html = readHtml('seating-print.html').replace(/{{([A-Z_]+)}}/g, (m, k) => (k in vars ? vars[k] : m));
  res.set('Cache-Control', 'no-store').type('html').send(html);
}));

// Photos admin
app.get('/api/admin/photos', wrap(async (req, res) => {
  // No params → every album photo (Photos tab). ?limit=&before= → one page (album picker), newest first.
  if (req.query.limit === undefined) {
    const r = await db.q(`SELECT id, uploader, caption, approved, width, height, created_at, ${PHOTO_TWMW} FROM photos WHERE kind='album' ORDER BY id DESC`);
    return res.json({ photos: r.rows });
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 24, 1), 60);
  const before = Math.min(parseInt(req.query.before, 10), 2147483647); // int4 id: bigger would make Postgres throw (500)
  const r = await db.q(
    `SELECT id, uploader, caption, approved, width, height, ${PHOTO_TWMW} FROM photos
      WHERE kind='album' ${Number.isFinite(before) ? 'AND id < $2' : ''} ORDER BY id DESC LIMIT $1`,
    Number.isFinite(before) ? [limit + 1, before] : [limit + 1]);
  res.json({ photos: r.rows.slice(0, limit), more: r.rows.length > limit });
}));
app.put('/api/admin/photos/:id', wrap(async (req, res) => {
  await db.q(`UPDATE photos SET approved=$1 WHERE id=$2 AND kind='album'`, [req.body.approved === true, parseInt(req.params.id, 10)]);
  res.json({ ok: true });
}));
app.delete('/api/admin/photos/:id', wrap(async (req, res) => {
  await db.q(`DELETE FROM photos WHERE id=$1 AND kind='album'`, [parseInt(req.params.id, 10)]);
  res.json({ ok: true });
}));
app.post('/api/admin/photos', photoFields, wrap(async (req, res) => {
  const out = await savePhoto(req, 'album', true);
  if (out.error) return bad(res, out.error);
  res.json({ ok: true, id: out.photo.id });
}));

// Watercolor flower sets (admin). Custom uploads: PNG/WebP, 8 MB each, max 20 sets.
const floralUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: florals.MAX_UPLOAD, files: 3, fields: 5 } })
  .fields([{ name: 'corner', maxCount: 1 }, { name: 'divider', maxCount: 1 }, { name: 'accent', maxCount: 1 }]);
app.get('/api/admin/florals', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ sets: await florals.listSets(), customCount: await florals.countCustom(), maxCustom: florals.MAX_CUSTOM });
}));
app.post('/api/admin/florals', floralUpload, wrap(async (req, res) => {
  const f = (k) => (req.files && req.files[k] && req.files[k][0] ? req.files[k][0].buffer : null);
  const out = await florals.createCustom(req.body && req.body.name, { corner: f('corner'), divider: f('divider'), accent: f('accent') });
  if (out.error) return bad(res, out.error);
  res.json({ ok: true, set: out.set });
}));
app.delete('/api/admin/florals/:key', wrap(async (req, res) => {
  const out = await florals.deleteSet(req.params.key);
  if (out.error) return bad(res, out.error, out.code || 400);
  res.json({ ok: true });
}));
// One-time watercolor import from FLORALS_IMPORT_FILE (JSON {"florals":[...]}), re-runnable from Settings.
const FLORALS_IMPORT_FILE = String(process.env.FLORALS_IMPORT_FILE || '').trim();
app.post('/api/admin/florals/import/run', wrap(async (req, res) => {
  if (!FLORALS_IMPORT_FILE) return bad(res, 'FLORALS_IMPORT_FILE isn\'t set.', 404);
  if (florals.isRunning()) return bad(res, 'A flowers import is already running.', 409);
  florals.runFileImport(FLORALS_IMPORT_FILE, __dirname).catch((e) => console.error('[florals]', e));
  res.json({ ok: true });
}));

// One-time import of the couple's old site (IMPORT_FILE env, e.g. data/knot-import-arlene.json).
const IMPORT_FILE = String(process.env.IMPORT_FILE || '').trim();
const importCtx = { rootDir: __dirname, clean: (b) => cleanContent(b) };
app.post('/api/admin/import/run', wrap(async (req, res) => {
  if (!IMPORT_FILE) return bad(res, 'IMPORT_FILE isn\'t set.', 404);
  if (importer.isRunning()) return bad(res, 'An import is already running.', 409);
  importer.runImport(IMPORT_FILE, importCtx).catch((e) => console.error('[import]', e));
  res.json({ ok: true });
}));

// Public QR images — RSVP target only, no monogram (for invitations and the Twilio campaign form).
// Cached in memory per link + color; browsers/CDNs may keep them 1 hour.
const publicQrCache = new Map();
async function publicQr(req, kind) {
  const c = await db.getContent();
  const o = { text: qrLink(req, 'rsvp'), colors: c.colors, initials: null };
  const key = kind + '|' + o.text + '|' + qr.moduleColor(c.colors);
  if (!publicQrCache.has(key)) {
    if (publicQrCache.size > 20) publicQrCache.clear();
    publicQrCache.set(key, kind === 'png' ? await qr.png(o, 1200) : '<?xml version="1.0" encoding="UTF-8"?>\n' + qr.svg(o));
  }
  return publicQrCache.get(key);
}
app.get('/qr.png', wrap(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600').type('image/png').send(await publicQr(req, 'png'));
}));
app.get('/qr.svg', wrap(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600').type('image/svg+xml').send(await publicQr(req, 'svg'));
}));

// ---------- QR code (admin) ----------
function qrOpts(req, c) {
  const target = qrTarget(req.query.target);
  const mono = req.query.mono === '1';
  return { target, text: qrLink(req, target), colors: c.colors, initials: mono ? U.initials(c.brideName, c.partnerName) : null };
}
app.get('/api/admin/qr', wrap(async (req, res) => {
  const c = await db.getContent();
  const targets = Object.keys(QR_TARGETS).map((k) => ({ key: k, label: QR_TARGETS[k].label, url: qrLink(req, k), short: shortLink(req, k) }));
  const s = await db.q(`SELECT coalesce(sum(n),0)::int AS total FROM qr_scans`);
  res.set('Cache-Control', 'no-store').json({
    targets, couple: coupleName(c), initials: U.initials(c.brideName, c.partnerName).join(' & '),
    color: qr.moduleColor(c.colors), scans: s.rows[0].total,
  });
}));
app.get('/api/admin/qr/scans', wrap(async (req, res) => {
  const r = await db.q(`SELECT to_char(day, 'YYYY-MM-DD') AS day, target, n FROM qr_scans ORDER BY day DESC, target`);
  const days = [];
  r.rows.forEach((x) => {
    let d = days[days.length - 1];
    if (!d || d.day !== x.day) { d = { day: x.day, total: 0, byTarget: {} }; days.push(d); }
    d.total += x.n;
    d.byTarget[x.target] = x.n;
  });
  res.set('Cache-Control', 'no-store').json({ total: days.reduce((a, d) => a + d.total, 0), days, labels: Object.fromEntries(Object.keys(QR_TARGETS).map((k) => [k, QR_TARGETS[k].label])) });
}));
function qrFileName(c, target, ext) {
  const base = (coupleName(c).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'wedding').slice(0, 40);
  return `${base}-qr-${target}.${ext}`;
}
app.get('/api/admin/qr.svg', wrap(async (req, res) => {
  const c = await db.getContent();
  const o = qrOpts(req, c);
  if (req.query.download === '1') res.attachment(qrFileName(c, o.target, 'svg'));
  res.set('Cache-Control', 'no-store').type('image/svg+xml').send('<?xml version="1.0" encoding="UTF-8"?>\n' + qr.svg(o));
}));
app.get('/api/admin/qr.png', wrap(async (req, res) => {
  const c = await db.getContent();
  const o = qrOpts(req, c);
  if (req.query.download === '1') res.attachment(qrFileName(c, o.target, 'png'));
  res.set('Cache-Control', 'no-store').type('image/png').send(await qr.png(o, 1200));
}));

// Printable table-card sign (admin-only page). Layouts: 5x7 (one card), 4x6 (one card), 4up (four on Letter).
const SIGN_LAYOUTS = ['5x7', '4x6', '4up'];
const SIGN_CAPTION = {
  rsvp: 'Scan to RSVP & get wedding updates by text',
  home: 'Scan to visit our wedding website',
  photos: 'Scan to share your photos with us',
};
app.get('/admin/qr-sign', wrap(async (req, res) => {
  if (!(await isAdmin(req))) return res.redirect(302, '/admin#qr');
  const c = await db.getContent();
  const o = qrOpts(req, c);
  const layout = SIGN_LAYOUTS.includes(req.query.layout) ? req.query.layout : '5x7';
  const couple = coupleName(c);
  const at = weddingAt(c);
  const dateText = at ? new Date(at).toLocaleDateString('en-US', { timeZone: c.timezone || 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '';
  const qs = `target=${o.target}${req.query.mono === '1' ? '&mono=1' : ''}`;
  const consent = o.target === 'rsvp'
    ? `<p class="qs-consent">By opting in on the RSVP page you agree to receive wedding update texts from ${U.escHtml(couple)}. Msg frequency varies (about 1–10/month). Msg &amp; data rates may apply. Reply STOP to opt out, HELP for help.</p>`
    : '';
  const card = `<article class="qs-card">
  <div class="qs-fl tl" aria-hidden="true"></div><div class="qs-fl tr" aria-hidden="true"></div>
  <div class="qs-inner">
    <div class="qs-eyebrow">${o.target === 'photos' ? 'Share the moment' : 'Please scan'}</div>
    <h1 class="qs-names">${U.escHtml(couple)}</h1>
    ${dateText ? `<div class="qs-when">${U.escHtml(dateText)}${c.city ? ' · ' + U.escHtml(c.city) : ''}</div>` : ''}
    <div class="qs-rule" aria-hidden="true"></div>
    <img class="qs-code" src="/api/admin/qr.svg?${qs}" alt="QR code linking to ${U.escHtml(shortLink(req, o.target))}">
    <p class="qs-cta">${SIGN_CAPTION[o.target]}</p>
    <p class="qs-short">${U.escHtml(shortLink(req, o.target))}</p>
    ${consent}
  </div>
</article>`;
  const vars = {
    TITLE: U.escHtml(`${couple} · QR sign`),
    THEME: `<style id="theme">${theme.themeCss(c.colors)}</style>`,
    LAYOUT: layout,
    PAGE: { '5x7': '@page { size: 5in 7in; margin: 0; }', '4x6': '@page { size: 4in 6in; margin: 0; }', '4up': '@page { size: letter portrait; margin: 0; }' }[layout],
    CARDS: layout === '4up' ? card.repeat(4) : card,
    LAYOUTS: SIGN_LAYOUTS.map((l) => `<a href="/admin/qr-sign?${qs}&amp;layout=${l}"${l === layout ? ' aria-current="page"' : ''}>${{ '5x7': '5×7 card', '4x6': '4×6 card', '4up': '4 per Letter page' }[l]}</a>`).join(''),
    ICON_V: appicon.version(c),
    HINT: { '5x7': 'Print at 100% (no “fit to page”) on 5×7 card stock — or on Letter paper and trim along the frame.', '4x6': 'Print at 100% on 4×6 photo paper or card stock.', '4up': 'Print at 100% on Letter paper, then cut along the light lines — four 4×5¼ in cards.' }[layout],
    BUILD,
  };
  const html = readHtml('qr-sign.html').replace(/{{([A-Z_]+)}}/g, (m, k) => (k in vars ? vars[k] : m));
  res.set('Cache-Control', 'no-store').type('html').send(html);
}));

app.get('/api/admin/settings', wrap(async (req, res) => {
  const set = (k) => !!(process.env[k] && String(process.env[k]).trim());
  res.json({
    env: [
      { name: 'ADMIN_PIN', set: set('ADMIN_PIN'), note: set('ADMIN_PIN') ? 'Custom PIN in use' : 'Not set — using default PIN 2026' },
      { name: 'DATABASE_URL', set: set('DATABASE_URL'), note: set('DATABASE_URL') ? 'Connected' : 'Not set — using local default' },
      { name: 'TWILIO_ACCOUNT_SID', set: set('TWILIO_ACCOUNT_SID'), note: 'Optional — for automatic texts' },
      { name: 'TWILIO_AUTH_TOKEN', set: set('TWILIO_AUTH_TOKEN'), note: 'Optional — for automatic texts' },
      { name: 'TWILIO_FROM_NUMBER', set: set('TWILIO_FROM_NUMBER'), note: 'Optional — Twilio number like +19565551234' },
      { name: 'PUBLIC_URL', set: set('PUBLIC_URL'), note: set('PUBLIC_URL') ? process.env.PUBLIC_URL : 'Optional — link used in texts' },
      { name: 'IMPORT_FILE', set: set('IMPORT_FILE'), note: set('IMPORT_FILE') ? `Imports ${IMPORT_FILE} once on start` : 'Optional — one-time import of old wedding-site data' },
      { name: 'FLORALS_IMPORT_FILE', set: set('FLORALS_IMPORT_FILE'), note: set('FLORALS_IMPORT_FILE') ? `Imports watercolor flowers from ${FLORALS_IMPORT_FILE} once on start` : 'Optional — one-time import of watercolor flower art' },
    ],
    texting: sms.twilioConfigured(),
    pinIsDefault: PIN_IS_DEFAULT,
    siteUrl: baseUrl(req),
    webhookUrl: `${baseUrl(req)}/sms/inbound`,
    importFile: IMPORT_FILE || null,
    importStatus: IMPORT_FILE ? await importer.getStatus(IMPORT_FILE) : null,
    floralsFile: FLORALS_IMPORT_FILE || null,
    floralsStatus: FLORALS_IMPORT_FILE ? await florals.getFileStatus(FLORALS_IMPORT_FILE) : null,
  });
}));

// ---------- errors ----------
app.use('/api', (req, res) => bad(res, 'Not found', 404));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? (req.path.startsWith('/api/admin/florals') ? 'That image is too large (8 MB max).' : 'That photo is too large (6 MB max).') : 'Upload problem: ' + err.message;
    return bad(res, msg, 413);
  }
  if (err.type === 'entity.too.large') return bad(res, 'That request is too large.', 413);
  if (err.type === 'entity.parse.failed') return bad(res, 'Bad request.', 400);
  console.error('[error]', req.method, req.path, err);
  if (res.headersSent) return;
  bad(res, 'Something went wrong on our end. Please try again.', 500);
});
app.use((req, res) => res.status(404).type('html').send(
  '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found</title>' +
  '<body style="font-family:Georgia,serif;background:#FBF8F3;color:#333;text-align:center;padding:4rem 1rem">' +
  '<h1 style="font-weight:400;color:#5E6B4E">Page not found</h1><p><a href="/" style="color:#B8975A">Back to the wedding site</a></p>'));

db.init()
  // Never blocks boot: on failure the done-flag isn't set, so the next boot tries again (it skips RSVPs already linked).
  .then(() => seating.backfill().then((n) => { if (n) console.log(`[seating] linked ${n} existing RSVPs to the guest list`); })
    .catch((e) => console.error('[seating] backfill failed (will retry next boot):', e.message)))
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Wedding site listening on :${PORT}${PIN_IS_DEFAULT ? ' (WARNING: ADMIN_PIN not set, using default)' : ''}`);
      // Runs in the background after we're listening, so /healthz answers right away.
      if (IMPORT_FILE) setTimeout(() => importer.maybeAutoRun(IMPORT_FILE, importCtx), 1000);
      if (FLORALS_IMPORT_FILE) setTimeout(() => florals.maybeAutoRunFile(FLORALS_IMPORT_FILE, __dirname), 1500);
      // One-time: medium + sharper thumb for album photos stored before those sizes existed (one at a time).
      setTimeout(() => imaging.backfill().catch(() => {}), 3000);
    });
  })
  .catch((e) => {
    console.error('Failed to initialize database:', e);
    process.exit(1);
  });
