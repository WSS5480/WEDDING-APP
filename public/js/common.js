/* Shared helpers for every page. No innerHTML with user data — build DOM with el(). */
(function () {
  'use strict';

  // el('div', {class: 'x', onclick: fn}, 'text', childNode, [more])
  function el(tag, attrs) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k === 'html') throw new Error('html attr not allowed');
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(v));
      }
    }
    for (let i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }
  function append(node, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach((x) => append(node, x));
    else if (c instanceof Node) node.appendChild(c);
    else node.appendChild(document.createTextNode(String(c)));
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

  // Static SVG icons (trusted markup only).
  const ICONS = {
    leaf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M12 21c0-6 0-10 6-15-7 0-11 4-11 9 0 3 2 5 5 6z"/><path d="M12 21c-1-4-3-7-6-9"/></svg>',
    gift: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true" width="22" height="22"><rect x="3" y="9" width="18" height="12" rx="1"/><path d="M3 13h18M12 9v12"/><path d="M12 9c-2-4-6-4-6-1.5S10 9 12 9zm0 0c2-4 6-4 6-1.5S14 9 12 9z"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" width="18" height="18"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>',
    camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true" width="30" height="30"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  };
  function icon(name) {
    const t = document.createElement('template');
    t.innerHTML = ICONS[name] || '';
    return t.content.firstChild;
  }

  async function api(url, opts) {
    const o = Object.assign({ headers: {} }, opts || {});
    if (o.json !== undefined) {
      o.body = JSON.stringify(o.json);
      o.headers['Content-Type'] = 'application/json';
      delete o.json;
    }
    o.credentials = 'same-origin';
    let res;
    try {
      res = await fetch(url, o);
    } catch (e) {
      throw new Error('We couldn\'t reach the server. Check your connection and try again.');
    }
    let data = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('json')) data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error((data && data.error) || `Something went wrong (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function fmtTime(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
    if (!m) return hhmm || '';
    let h = +m[1];
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m[2]} ${ap}`;
  }
  function fmtDateISO(iso, tz, opts) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString('en-US', Object.assign({ timeZone: tz || undefined }, opts || { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
    } catch { return new Date(iso).toDateString(); }
  }
  // "2027-06-12" -> Saturday, June 12, 2027 (calendar date, no tz shift)
  function fmtDay(ymd, opts) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
    if (!m) return ymd || '';
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)).toLocaleDateString('en-US', Object.assign({ timeZone: 'UTC' }, opts || { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
  }
  function fmtStamp(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  function paragraphs(text) {
    return String(text || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => el('p', null, p));
  }
  function mapsUrl(address) {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address);
  }
  function prettyPhone(e164) {
    const d = String(e164 || '').replace(/^\+1/, '');
    return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (e164 || '');
  }
  function coupleNode(c, cls) {
    const a = c.brideName || 'Bride';
    const b = c.partnerName || '';
    return el('span', { class: cls || null }, a, b ? [el('span', { class: 'amp' }, ' & '), b] : null);
  }

  let toastTimer;
  function toast(msg) {
    let t = document.querySelector('.toast');
    if (!t) { t = el('div', { class: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = el('textarea', { style: 'position:fixed;top:-1000px;opacity:0' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      return ok;
    }
  }

  // Sticky nav + mobile menu
  function initNav() {
    const nav = document.querySelector('.nav');
    const btn = document.querySelector('.menu-btn');
    const menu = document.querySelector('.mobile-menu');
    if (nav) {
      const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 8);
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }
    if (btn && menu) {
      const close = () => { btn.setAttribute('aria-expanded', 'false'); menu.classList.remove('open'); };
      btn.addEventListener('click', () => {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(open));
        menu.classList.toggle('open', open);
      });
      menu.addEventListener('click', (e) => { if (e.target.closest('a')) close(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    }
  }

  function initReveal(root) {
    const items = (root || document).querySelectorAll('.reveal:not(.in)');
    if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      items.forEach((n) => n.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    items.forEach((n) => io.observe(n));
  }

  // Fill shared header/footer bits from site content.
  function fillChrome(c) {
    document.querySelectorAll('[data-brand]').forEach((n) => { clear(n).appendChild(coupleNode(c)); });
    document.querySelectorAll('[data-footer-names]').forEach((n) => { clear(n).appendChild(coupleNode(c)); });
    document.querySelectorAll('[data-footer-date]').forEach((n) => {
      n.textContent = [fmtDay(c.weddingDate, { month: 'long', day: 'numeric', year: 'numeric' }), c.city].filter(Boolean).join(' · ');
    });
    document.querySelectorAll('[data-hashtag]').forEach((n) => { n.textContent = c.hashtag || ''; n.classList.toggle('hidden', !c.hashtag); });
    document.querySelectorAll('[data-party-link]').forEach((n) => n.classList.toggle('hidden', !(c.partyCount > 0)));
    applyWatermark(c);
    applyFlorals(c);
  }

  // Fancy flowers (admin → Site Content → Flowers). Purely decorative: aria-hidden, pointer-events none, drawn
  // under the text (z-index), clipped by their containers so they never widen the page. Idempotent.
  const FL_SCALE = { small: 0.75, medium: 1, large: 1.25 };
  function applyFlorals(c) {
    const F = window.Florals;
    const fl = (c && c.florals) || {};
    const body = document.body;
    document.querySelectorAll('.fl-layer, .fl-div').forEach((n) => n.remove());
    document.querySelectorAll('.ornament.fl-on').forEach((n) => { n.classList.remove('fl-on'); n.querySelectorAll('.fl').forEach((x) => x.remove()); });
    body.classList.remove('fl-on', 'fl-throughout', 'fl-motion', 'fl-raster');
    if (F && F.register && c && c.floralSet) F.register([c.floralSet]);
    if (!F || !F.has(fl.style)) return;
    body.classList.toggle('fl-raster', /^wc:/.test(fl.style));
    const st = fl.style, where = fl.placement;
    body.classList.add('fl-on');
    body.classList.toggle('fl-throughout', where === 'throughout');
    body.classList.toggle('fl-motion', fl.motion === true);
    body.style.setProperty('--fl-op', String(Math.min(100, Math.max(40, Number(fl.opacity) || 85)) / 100));
    body.style.setProperty('--fl-scale', String(FL_SCALE[fl.size] || 1));
    const layer = (cls, ...svgs) => el('div', { class: 'fl-layer ' + cls, 'aria-hidden': 'true' }, svgs);
    // Home hero: top-left + bottom-right corner arrangements.
    const hero = document.querySelector('.hero');
    if (hero) {
      const ph = hero.querySelector('.hero-photo');
      hero.insertBefore(layer('fl-hero', F.node(st, 'corner', 'fl-corner tl'), F.node(st, 'corner', 'fl-corner br')), ph ? ph.nextSibling : hero.firstChild);
    }
    // Other pages: their page heading is the "hero" — a small accent in each top corner.
    document.querySelectorAll('.page-head').forEach((ph) => {
      ph.classList.add('fl-head');
      ph.prepend(layer('fl-sec fl-pagehead', F.node(st, 'accent', 'fl-accent')), layer('fl-sec right fl-pagehead', F.node(st, 'accent', 'fl-accent')));
    });
    if (where === 'hero') return;
    // Section dividers: the sprig replaces the small leaf ornament; pages without one get a sprig under the title.
    document.querySelectorAll('[data-ornament]').forEach((n) => { const d = F.node(st, 'divider'); if (d) { n.classList.add('fl-on'); n.appendChild(d); } });
    document.querySelectorAll('.page-head h1').forEach((h) => { const d = F.node(st, 'divider'); if (d) h.after(el('div', { class: 'fl-div', 'aria-hidden': 'true' }, d)); });
    if (where !== 'throughout' || !hero) return;
    // Throughout: a corner accent on each home section, alternating sides.
    document.querySelectorAll('main > .section').forEach((sec, i) => {
      sec.prepend(layer('fl-sec' + (i % 2 ? ' right' : ''), F.node(st, 'accent', 'fl-accent')));
    });
  }

  // Faint full-page background photo. A real element (not background-attachment: fixed, which iOS Safari ignores).
  // c.background is the one layer to draw: the cover photo in "see-through" style, else the watermark photo.
  function applyWatermark(c) {
    const body = document.body;
    const bg = c.background || (c.watermarkUrl ? { url: c.watermarkUrl, opacity: c.watermarkOpacity, style: c.watermarkStyle, source: 'watermark' } : null);
    let layer = document.getElementById('watermark');
    body.classList.toggle('hero-bg', !!(bg && bg.source === 'hero'));
    if (!bg || !bg.url) {
      if (layer) layer.remove();
      body.classList.remove('has-watermark', 'wm-scroll');
      return;
    }
    if (!layer) {
      layer = el('div', { id: 'watermark', class: 'watermark', 'aria-hidden': 'true' });
      body.insertBefore(layer, body.firstChild);
    }
    const op = Math.min(0.3, Math.max(0.03, Number(bg.opacity) || 0.1));
    layer.style.backgroundImage = `url("${String(bg.url).replace(/["\\\n\r]/g, '')}")`;
    body.style.setProperty('--wm-opacity', String(op));
    body.classList.add('has-watermark');
    body.classList.toggle('wm-scroll', bg.style === 'scroll');
  }

  // ---------- pull down to refresh ----------
  // Browsers already do this natively in a normal tab, so ours only runs where there's no native one:
  // the site saved to the iPhone/Android home screen (standalone). That way a pull never refreshes twice.
  // localStorage 'ptr' = 'on' forces it on (testing). Pages may set a handler with W.setRefresh(fn → promise);
  // the default is a full reload.
  let refreshFn = null;
  function setRefresh(fn) { refreshFn = fn; }
  // Owner decision 2026-12-16 ("Both"): custom pull-to-refresh on admin AND the guest pages, on any touch
  // device (browser tab or home screen). The browser's own pull-refresh is turned off (overscroll-behavior in
  // style.css/admin.css) so one pull never refreshes twice.
  function ptrWanted() {
    try { if (localStorage.getItem('ptr') === 'on') return true; } catch { /* ignore */ }
    return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  }
  // Is something open on top of the page (modal, lightbox, upload sheet, menu) that owns the touch?
  function overlayOpen() {
    return document.body.style.overflow === 'hidden' ||
      !!document.querySelector('.modal-bg, .lb.open, .sheet.open, .mobile-menu.open, .wi-bg');
  }
  // Touch started inside something that scrolls on its own and isn't at its top, or a control that drags.
  function blockedTarget(t) {
    for (let n = t; n && n !== document.body && n.nodeType === 1; n = n.parentElement) {
      if (n.matches('input, textarea, select, [contenteditable], [data-no-ptr]')) return true;
      const oy = getComputedStyle(n).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight && n.scrollTop > 0) return true;
    }
    return false;
  }
  // Has the visitor typed into a form that is still showing? (default refresh = reload would lose it)
  let typedIn = null;
  function formTyped() {
    return !!(typedIn && typedIn.isConnected && typedIn.offsetParent !== null);
  }
  // Tracked on every device: pull-to-refresh and auto-update both avoid wiping a half-typed form.
  document.addEventListener('input', (e) => { const f = e.target.closest && e.target.closest('form'); if (f) typedIn = f; }, true);
  function initPullRefresh() {
    if (!ptrWanted()) return;
    const THRESHOLD = 70; // px the indicator must travel before letting go refreshes
    const MAX = 110;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ind = el('div', { class: 'ptr' + (still ? ' still' : ''), 'aria-hidden': 'true' }, el('div', { class: 'ptr-dot' }, el('span', { class: 'ptr-arrow' }, '↓')));
    const live = el('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    document.body.append(ind, live);
    let y0 = null, x0 = null, pull = 0, active = false, busyNow = false;
    const atTop = () => (window.scrollY || document.documentElement.scrollTop || 0) <= 0;
    const draw = (d) => {
      ind.style.transform = `translate(-50%, ${Math.round(d - 56)}px)`;
      ind.style.opacity = d > 4 ? String(Math.min(1, d / THRESHOLD)) : '0';
      ind.classList.toggle('ready', d >= THRESHOLD);
      if (!still) ind.querySelector('.ptr-arrow').style.transform = `rotate(${Math.min(180, (d / THRESHOLD) * 180)}deg)`;
    };
    const reset = () => { ind.classList.remove('spin', 'ready', 'dragging'); draw(0); };
    document.addEventListener('touchstart', (e) => {
      y0 = x0 = null; active = false; pull = 0;
      if (busyNow || e.touches.length !== 1 || !atTop() || overlayOpen() || blockedTarget(e.target)) return;
      y0 = e.touches[0].clientY; x0 = e.touches[0].clientX;
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (y0 == null) return;
      if (e.touches.length !== 1 || overlayOpen()) { y0 = null; if (active) { active = false; reset(); } return; }
      const dy = e.touches[0].clientY - y0;
      const dx = e.touches[0].clientX - x0;
      if (!active) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { y0 = null; return; } // sideways swipe: not ours
        if (dy < 0 || !atTop()) { y0 = null; return; } // scrolling up / page moved: not ours
        // At the top, a downward drag has nothing to scroll: claim it from the first pixel so iPhone Safari
        // (which ignores overscroll-behavior on older iOS) never starts its own refresh as well.
        if (dy < 8) { if (dy > 0 && e.cancelable) e.preventDefault(); return; }
        active = true;
        ind.classList.add('dragging');
      }
      pull = Math.min(MAX, Math.max(0, (dy - 8) * 0.6));
      if (e.cancelable) e.preventDefault(); // hold the page still while pulling (no rubber-band)
      draw(pull);
    }, { passive: false });
    const end = async () => {
      if (!active) { y0 = null; return; }
      active = false; y0 = null;
      ind.classList.remove('dragging');
      if (pull < THRESHOLD) { reset(); return; }
      busyNow = true;
      ind.classList.add('spin');
      draw(THRESHOLD);
      live.textContent = 'Refreshing…';
      try {
        // A new deploy is out and nothing unsaved: load the new version instead of just re-fetching data.
        const nv = refreshFn && !isDirty() ? await serverBuild() : null;
        if (nv && myBuild() && nv !== myBuild()) { hardReload(); return; }
        if (refreshFn) { await refreshFn(); live.textContent = 'Updated.'; } else if (formTyped()) {
          // A reload would wipe what a guest typed (e.g. a half-filled RSVP), so don't.
          toast('Finish (or send) the form first, then pull to refresh.'); live.textContent = '';
        } else { hardReload(); return; }
      } catch { live.textContent = ''; }
      await new Promise((r) => setTimeout(r, still ? 0 : 250));
      busyNow = false;
      reset();
    };
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', () => { if (active) { active = false; y0 = null; reset(); } }, { passive: true });
  }

  // ---------- hard reload + auto-update ----------
  // iPhone home-screen apps keep the page alive in memory (and in the back/forward cache), so after a deploy
  // they kept running the old page until force-closed. location.reload() there can also show a cached copy.
  // So: reload by navigating to a unique URL (?_r=…, stripped again on load), and check /api/version whenever
  // the app is opened/resumed.
  function hardReload() {
    const u = new URL(location.href);
    u.searchParams.set('_r', Date.now().toString(36));
    location.replace(u.pathname + u.search + u.hash);
  }
  (function stripReloadParam() {
    try {
      const u = new URL(location.href);
      if (!u.searchParams.has('_r')) return;
      u.searchParams.delete('_r');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch { /* ignore */ }
  })();
  function myBuild() {
    const m = document.querySelector('meta[name="build"]');
    const v = m ? m.getAttribute('content') : '';
    return v && !v.includes('{') ? v : '';
  }
  async function serverBuild() {
    try {
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const t = ctl ? setTimeout(() => ctl.abort(), 6000) : 0;
      const r = await fetch('/api/version', { cache: 'no-store', credentials: 'same-origin', signal: ctl ? ctl.signal : undefined });
      clearTimeout(t);
      if (!r.ok) return null;
      const d = await r.json();
      return d && typeof d.v === 'string' ? d.v : null;
    } catch { return null; }
  }
  // Pages with their own unsaved state (admin) register a check here.
  let dirtyFn = null;
  function setDirtyCheck(fn) { dirtyFn = fn; }
  function isDirty() { try { return !!(dirtyFn && dirtyFn()); } catch { return false; } }

  const CHECK_GAP = 30 * 1000;       // at most one version check per 30s
  const LOOP_PAUSE = 10 * 60 * 1000; // reloaded for this version but still old → stop for 10 min
  let lastCheck = 0, checking = false, updateToasted = false;
  async function checkForUpdate() {
    const mine = myBuild();
    if (!mine || checking || document.visibilityState === 'hidden') return;
    const now = Date.now();
    if (now - lastCheck < CHECK_GAP) return;
    lastCheck = now;
    checking = true;
    try {
      const v = await serverBuild();
      if (!v || v === mine) return;
      if (isDirty()) {
        if (!updateToasted) { updateToasted = true; toast('Update available — save, then pull down to refresh'); }
        return;
      }
      if (formTyped()) return; // a guest is mid-form (e.g. RSVP): don't wipe it
      let g = null;
      try { g = JSON.parse(localStorage.getItem('wv-reload') || 'null'); } catch { g = null; }
      if (g && g.v === v && Date.now() - g.at < LOOP_PAUSE) return; // already reloaded for this one: no loop
      try { localStorage.setItem('wv-reload', JSON.stringify({ v, at: Date.now() })); } catch { /* ignore */ }
      hardReload();
    } finally { checking = false; }
  }
  function initAutoUpdate() {
    if (!myBuild()) return;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
    window.addEventListener('pageshow', (e) => { if (e.persisted) lastCheck = 0; checkForUpdate(); });
    window.addEventListener('focus', checkForUpdate);
    setInterval(checkForUpdate, 5 * 60 * 1000);
  }

  // Album photo <img> sources. Server sizes: thumb (600px long edge), medium (1000px), full (≤2560; older imports
  // 2000). tw/mw come from the API once a photo has the new sizes; until then: the old 500px thumb + full.
  // `sizes` = how wide the tile is drawn, so phones at 2–3× and wide desktops pick a sharp candidate without
  // pulling the full photo for every tile. ?v= matches lib/imaging.js VARIANTS_V (1-year immutable cache).
  const PHOTO_V = 2;
  function photoUrl(p, size) {
    if (size === 'full') return `/photo/${p.id}/full?v=${PHOTO_V}`;
    return p.tw && p.mw ? `/photo/${p.id}/${size}?v=${PHOTO_V}` : `/photo/${p.id}/thumb`;
  }
  function photoSources(p, sizes) {
    const fw = p.width && p.height ? Number(p.width) : 0;
    const list = [];
    const add = (url, w) => { if (w > 0 && !list.some((c) => c[1] === w)) list.push([url, w]); };
    let src;
    if (p.tw && p.mw) {
      add(photoUrl(p, 'thumb'), p.tw); add(photoUrl(p, 'medium'), p.mw);
      if (fw > p.mw) add(photoUrl(p, 'full'), fw);
      src = photoUrl(p, 'medium');
    } else {
      src = `/photo/${p.id}/thumb`;
      if (fw) { add(src, Math.round(fw * Math.min(1, 500 / Math.max(fw, Number(p.height))))); add(photoUrl(p, 'full'), fw); }
    }
    // Order matters for lazy images: loading/sizes/srcset before src.
    return list.length > 1 ? { sizes, srcset: list.map((c) => `${c[0]} ${c[1]}w`).join(', '), src } : { src };
  }
  // Grid tile image: lazy, async decode, width/height so the masonry doesn't jump while photos load.
  function photoImg(p, sizes, alt, extra) {
    const s = photoSources(p, sizes);
    return el('img', Object.assign({ loading: 'lazy', decoding: 'async', width: p.width || null, height: p.height || null,
      alt: alt == null ? '' : alt, sizes: s.sizes, srcset: s.srcset, src: s.src }, extra || {}));
  }

  window.W = { photoUrl, photoSources, photoImg, el, clear, icon, api, fmtTime, fmtDateISO, fmtDay, fmtStamp, paragraphs, mapsUrl, prettyPhone, coupleNode, toast, copyText, initNav, initReveal, fillChrome, applyFlorals, setRefresh, setDirtyCheck, hardReload, checkForUpdate };
  document.addEventListener('DOMContentLoaded', initNav);
  document.addEventListener('DOMContentLoaded', initPullRefresh);
  document.addEventListener('DOMContentLoaded', initAutoUpdate);
})();
