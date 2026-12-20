/* "Add to home screen" popup (guest pages: home, RSVP, photos) + the admin's "Install admin app" button.
   - Android / Chrome / Edge (desktop too): we catch `beforeinstallprompt`, keep the browser's own bar from showing,
     and show OUR popup; its Install button calls the saved event's prompt().
   - iPhone / iPad Safari has no install API: the same popup with the Share → "Add to Home Screen" → Add steps.
     iOS in another browser / an in-app browser (Instagram, Facebook, Google app…): "Open this page in Safari", with Copy link.
   - Never when already installed (standalone), never on a browser that can't install, never twice in one page view,
     at most once per visit (sessionStorage) on its own timer; "Not now" / Esc / ✕ hide it for 3 days (localStorage).
   - Off when admin → Settings → "Show 'Add to home screen' popup to guests" is off (<meta name="install-prompt">).
   Also registers /sw.js — a pass-through service worker (no caching) that Chrome needs before it offers install. */
(function () {
  'use strict';
  const { el } = window.W || {};
  const SNOOZE_KEY = 'wi-snooze';
  const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;
  const SESSION_KEY = 'wi-shown';
  const DELAY_MS = 4000;

  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // iOS browsers that aren't Safari (they can't all add to the home screen; Safari always can).
  const iosOther = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|YaBrowser|DuckDuckGo|Instagram|FBAN|FBAV|FB_IAB|FBIOS|Line\/|Snapchat|TikTok|musical_ly|Twitter|LinkedInApp|Pinterest|MicroMessenger/i.test(ua);

  let deferred = null;     // the saved beforeinstallprompt event
  let shownThisView = false;
  let openSheet = null;    // { close }
  let installed = false;

  function standalone() {
    try {
      if (navigator.standalone === true) return true;
      return ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'].some((m) => matchMedia(`(display-mode: ${m})`).matches);
    } catch { return false; }
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } }
  function snoozed() {
    const t = Number(lsGet(SNOOZE_KEY));
    return Number.isFinite(t) && t > 0 && Date.now() - t < SNOOZE_MS;
  }
  function snooze() { lsSet(SNOOZE_KEY, String(Date.now())); }

  const meta = document.querySelector('meta[name="install-prompt"]');
  const guestPage = !!meta; // admin has no such meta → manual button only
  const enabled = guestPage && meta.getAttribute('content') === 'on';
  const couple = (meta && meta.getAttribute('data-couple')) || '';

  // ---------- service worker (pass-through) ----------
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {}); });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // no browser mini-bar; we show our own popup
    deferred = e;
    if (enabled) setTimeout(() => maybeShow('auto'), 0);
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    if (openSheet) openSheet.close(false);
  });

  // Which popup this browser gets, or null.
  function mode() {
    if (installed || standalone()) return null;
    if (deferred) return 'prompt';
    if (isIOS) return iosOther ? 'ios-other' : 'ios';
    return null; // desktop/Android without install support
  }
  function busyPage() {
    const a = document.activeElement;
    if (a && a.matches && a.matches('input, textarea, select, [contenteditable]')) return true; // typing
    return document.body.style.overflow === 'hidden' ||
      !!document.querySelector('.modal-bg, .lb.open, .sheet.open, .mobile-menu.open, .wi-bg');
  }

  let readyAt = 0; // when the ~4s delay is over
  function maybeShow(why) {
    if (!enabled || shownThisView || snoozed()) return false;
    const m = mode();
    if (!m) return false;
    if (why === 'auto') {
      if (location.pathname === '/rsvp') return false;   // on RSVP we wait for a successful reply instead
      if (ssGet(SESSION_KEY)) return false;              // once per visit
      if (!readyAt || Date.now() < readyAt) return false; // the timer will call again
      if (busyPage()) { setTimeout(() => maybeShow('auto'), 3000); return false; }
    } else if (busyPage()) {
      setTimeout(() => maybeShow(why), 1500);
      return false;
    }
    shownThisView = true;
    ssSet(SESSION_KEY, '1');
    show(m, why === 'rsvp' ? 'rsvp' : 'guest');
    return true;
  }

  // ---------- popup ----------
  function svg(markup) {
    const t = document.createElement('template');
    t.innerHTML = markup; // trusted static markup only
    return t.content.firstChild;
  }
  const SHARE = '<svg class="wi-glyph" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5v11"/><path d="M8.2 7.2 12 3.5l3.8 3.7"/><path d="M9 10H6.8A1.3 1.3 0 0 0 5.5 11.3v8A1.3 1.3 0 0 0 6.8 20.6h10.4a1.3 1.3 0 0 0 1.3-1.3v-8A1.3 1.3 0 0 0 17.2 10H15"/></svg>';
  const ADDBOX = '<svg class="wi-glyph" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M12 8.5v7M8.5 12h7"/></svg>';

  function iconUrl() {
    const l = document.querySelector('link[rel="apple-touch-icon"]');
    return l ? l.getAttribute('href') : '/apple-touch-icon.png';
  }

  // kind: 'guest' | 'rsvp' | 'admin'
  function show(m, kind) {
    if (openSheet) return;
    const admin = kind === 'admin';
    const name = admin ? 'the wedding admin' : (couple || 'the wedding');
    const title = admin ? 'Install the admin app' : kind === 'rsvp' ? 'Want the app for updates?' : 'Get the wedding app';
    const lead = admin
      ? 'Add the admin to your home screen to check RSVPs and send updates in one tap.'
      : `Add ${name} to your home screen for RSVP, updates and photos.`;
    const prev = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    const titleId = 'wi-title-' + Math.random().toString(36).slice(2, 8);
    const leadId = titleId + '-d';

    let body;
    const acts = [];
    let primary;
    const close = (doSnooze) => {
      if (!openSheet) return;
      openSheet = null;
      if (doSnooze && !admin) snooze();
      document.removeEventListener('keydown', onKey, true);
      bg.classList.remove('in');
      document.body.style.overflow = prevOverflow;
      const done = () => bg.remove();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) done(); else setTimeout(done, 220);
      if (prev && prev.focus && prev.isConnected) { try { prev.focus({ preventScroll: true }); } catch { /* ignore */ } }
    };

    if (m === 'prompt') {
      body = el('p', { class: 'wi-lead', id: leadId }, lead);
      primary = el('button', { type: 'button', class: 'btn wi-btn', onclick: async () => {
        const ev = deferred;
        if (!ev) { close(false); return; }
        deferred = null; // prompt() works once per event
        try {
          ev.prompt();
          const choice = await ev.userChoice;
          close(!(choice && choice.outcome === 'accepted'));
        } catch { close(false); }
      } }, 'Install');
      acts.push(primary);
    } else if (m === 'ios') {
      body = el('div', null,
        el('p', { class: 'wi-lead', id: leadId }, lead),
        el('ol', { class: 'wi-steps' },
          el('li', null, el('span', { class: 'wi-n', 'aria-hidden': 'true' }, '1'),
            el('span', null, 'Tap the Share icon ', svg(SHARE), el('span', { class: 'sr-only' }, '(a square with an arrow pointing up)'),
              ' in Safari\u2019s toolbar (if you don\u2019t see it, tap \u2022\u2022\u2022 first).')),
          el('li', null, el('span', { class: 'wi-n', 'aria-hidden': 'true' }, '2'),
            el('span', null, 'Scroll down and tap ', el('strong', null, 'Add to Home Screen'), ' ', svg(ADDBOX), '.')),
          el('li', null, el('span', { class: 'wi-n', 'aria-hidden': 'true' }, '3'),
            el('span', null, 'Tap ', el('strong', null, 'Add'), ' (top right).'))));
      primary = el('button', { type: 'button', class: 'btn wi-btn', onclick: () => close(false) }, 'Got it');
      acts.push(primary);
    } else { // ios-other
      body = el('div', null,
        el('p', { class: 'wi-lead', id: leadId }, lead),
        el('p', { class: 'wi-note' }, el('strong', null, 'Open this page in Safari'), ' to add it to your home screen. Copy the link, then paste it into Safari.'));
      primary = el('button', { type: 'button', class: 'btn wi-btn', onclick: async () => {
        const url = location.origin + location.pathname;
        const ok = window.W && W.copyText ? await W.copyText(url) : false;
        if (window.W && W.toast) W.toast(ok ? 'Link copied — now open Safari and paste it' : 'Press and hold the address bar to copy the link');
      } }, 'Copy link');
      acts.push(primary);
    }
    // Secondary: text the invite (RSVP + text sign-up link) to family.
    if (!admin && shareMessage()) acts.push(el('button', { type: 'button', class: 'btn btn-ghost wi-btn share-btn', onclick: () => share() }, svg(SHARE_ICON), 'Share by text'));
    const later = el('button', { type: 'button', class: 'btn btn-ghost wi-btn', onclick: () => close(true) }, admin ? 'Close' : 'Not now');
    acts.push(later);

    const card = el('div', { class: 'wi-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, 'aria-describedby': leadId },
      el('button', { type: 'button', class: 'wi-x', 'aria-label': 'Close', onclick: () => close(true) }, window.W && W.icon ? W.icon('close') : '\u00d7'),
      el('div', { class: 'wi-head' },
        el('img', { class: 'wi-icon', src: iconUrl(), alt: '', width: '60', height: '60', decoding: 'async' }),
        el('div', { class: 'wi-tt' }, el('div', { class: 'label wi-label' }, couple && !admin ? couple : 'Home screen app'), el('h2', { id: titleId }, title))),
      body,
      el('div', { class: 'wi-acts' }, acts));
    const bg = el('div', { class: 'wi-bg', 'data-no-ptr': '' }, card);
    bg.addEventListener('click', (e) => { if (e.target === bg) close(true); });

    function focusables() {
      return [...card.querySelectorAll('button, a[href], [tabindex]:not([tabindex="-1"])')].filter((n) => !n.disabled && n.offsetParent !== null);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      if (e.key === 'Tab') {
        const f = focusables();
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && (document.activeElement === first || !card.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !card.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
      }
    }
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(bg);
    document.body.style.overflow = 'hidden';
    openSheet = { close };
    requestAnimationFrame(() => {
      bg.classList.add('in');
      try { primary.focus({ preventScroll: true }); } catch { primary.focus(); }
    });
  }

  // ---------- share by text ----------
  // The invite text comes from the server (<meta name="share-text">: admin's Share message, with the PUBLIC_URL
  // /rsvp?src=share link). It asks the person to RSVP and tick "Text me wedding updates" THEMSELVES — sharing never
  // signs anyone up. Phones: native share sheet when there is one, else an sms: link. Desktop: copy + toast.
  const isAndroid = /Android/i.test(ua);
  let shareOverride = null; // admin sets the fresh text after saving the Share message
  function shareMessage() {
    if (shareOverride) return shareOverride;
    const m = document.querySelector('meta[name="share-text"]');
    return (m && m.getAttribute('content')) || '';
  }
  function smsHref(text) {
    // iOS wants sms:&body=, Android sms:?body=
    return (isIOS ? 'sms:&body=' : 'sms:?body=') + encodeURIComponent(text);
  }
  async function share() {
    const text = shareMessage();
    if (!text) return 'none';
    if (navigator.share && (isIOS || isAndroid || navigator.maxTouchPoints > 0)) {
      try {
        // Text only (the link is inside it): passing `url` too makes Messages show the link twice.
        await navigator.share({ text });
        return 'shared';
      } catch (e) {
        if (e && e.name === 'AbortError') return 'cancelled';
        // fall through to sms / copy
      }
    }
    if (isIOS || isAndroid) { location.href = smsHref(text); return 'sms'; }
    const ok = window.W && W.copyText ? await W.copyText(text) : false;
    if (window.W && W.toast) W.toast(ok ? 'Invite copied — paste it into a text or email' : 'Couldn\u2019t copy — select the text and copy it');
    return ok ? 'copied' : 'failed';
  }
  const SHARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5h16v10H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/></svg>';
  function shareButton(label, cls) {
    return el('button', { type: 'button', class: (cls || 'btn btn-ghost btn-sm') + ' share-btn', onclick: () => share() }, svg(SHARE_ICON), label || 'Share with family');
  }

  // ---------- public hooks ----------
  window.Install = {
    // rsvp.js calls this after a successful reply: a good moment to offer the app.
    offer(why) { return maybeShow(why || 'rsvp'); },
    // Admin → Settings → "Install admin app".
    adminInstall() {
      if (standalone()) return 'installed';
      if (deferred) { show('prompt', 'admin'); return 'shown'; }
      if (isIOS) { show(iosOther ? 'ios-other' : 'ios', 'admin'); return 'shown'; }
      return 'unsupported';
    },
    canInstall() { return !standalone() && (!!deferred || isIOS); },
    share,
    shareButton,
    smsHref,
    shareMessage,
    setShareText(t) { shareOverride = typeof t === 'string' && t ? t : null; },
    isStandalone: standalone,
  };

  // Fill "Share with family" slots (home RSVP card, RSVP thank-you) — works even when the popup is turned off.
  function fillShareSlots() {
    if (!shareMessage()) return;
    document.querySelectorAll('[data-share-slot]').forEach((n) => {
      if (n.querySelector('.share-btn')) return;
      n.appendChild(shareButton(n.getAttribute('data-share-label') || 'Share with family'));
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fillShareSlots); else fillShareSlots();

  if (enabled) {
    const start = () => {
      readyAt = Date.now() + DELAY_MS;
      setTimeout(() => maybeShow('auto'), DELAY_MS + 20);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  }
})();
