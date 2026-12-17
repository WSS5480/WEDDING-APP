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
  }

  // Faint full-page background photo. A real element (not background-attachment: fixed, which iOS Safari ignores).
  function applyWatermark(c) {
    const body = document.body;
    let layer = document.getElementById('watermark');
    if (!c.watermarkUrl) {
      if (layer) layer.remove();
      body.classList.remove('has-watermark', 'wm-scroll');
      return;
    }
    if (!layer) {
      layer = el('div', { id: 'watermark', class: 'watermark', 'aria-hidden': 'true' });
      body.insertBefore(layer, body.firstChild);
    }
    const op = Math.min(0.3, Math.max(0.03, Number(c.watermarkOpacity) || 0.1));
    layer.style.backgroundImage = `url("${String(c.watermarkUrl).replace(/["\\\n\r]/g, '')}")`;
    body.style.setProperty('--wm-opacity', String(op));
    body.classList.add('has-watermark');
    body.classList.toggle('wm-scroll', c.watermarkStyle === 'scroll');
  }

  window.W = { el, clear, icon, api, fmtTime, fmtDateISO, fmtDay, fmtStamp, paragraphs, mapsUrl, prettyPhone, coupleNode, toast, copyText, initNav, initReveal, fillChrome };
  document.addEventListener('DOMContentLoaded', initNav);
})();
