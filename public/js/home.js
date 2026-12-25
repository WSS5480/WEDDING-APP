(function () {
  'use strict';
  const { el, clear, icon, api } = W;
  const $ = (id) => document.getElementById(id);

  function renderHero(c) {
    const hero = document.querySelector('.hero');
    // Banner style only; in "see-through" style the cover photo is the faint page background (common.js).
    if (c.heroUrl && c.heroBanner !== false) {
      hero.classList.add('has-photo');
      $('hero-photo').style.backgroundImage = `url("${c.heroUrl.replace(/"/g, '')}")`;
    }
    const ini = c.initials || [];
    clear($('monogram')).append(ini[0] || 'A', ini[1] ? el('span', { class: 'amp' }, '&') : '', ini[1] || '');
    $('hero-tagline').textContent = c.tagline || 'We are getting married';
    const h1 = clear($('hero-names'));
    h1.append(c.brideName || 'Bride');
    if (c.partnerName) h1.append(el('span', { class: 'amp' }, '&'), c.partnerName);
    $('hero-date').textContent = W.fmtDay(c.weddingDate);
    $('hero-city').textContent = c.city || '';
    if (!c.rsvpOpen) $('hero-rsvp').classList.add('hidden');
    startCountdown(c.weddingAt);
  }

  function startCountdown(iso) {
    const box = $('countdown');
    if (!iso) { box.classList.add('hidden'); return; }
    const target = new Date(iso).getTime();
    const unit = (n, lbl) => el('div', { class: 'unit' }, String(n), el('small', null, lbl));
    function tick() {
      const ms = target - Date.now();
      clear(box);
      if (ms <= 0) {
        box.classList.add('done');
        box.textContent = ms > -864e5 ? 'Today is the day!' : 'Just married!';
        return false;
      }
      const d = Math.floor(ms / 864e5);
      const h = Math.floor((ms % 864e5) / 36e5);
      const m = Math.floor((ms % 36e5) / 6e4);
      box.setAttribute('aria-label', `${d} days, ${h} hours and ${m} minutes to go`);
      box.append(unit(d, d === 1 ? 'Day' : 'Days'), unit(h, h === 1 ? 'Hour' : 'Hours'), unit(m, 'Min'));
      return true;
    }
    if (tick()) setInterval(tick, 15000);
  }

  function renderStory(c) {
    const box = clear($('story-text'));
    const ps = W.paragraphs(c.story);
    if (ps.length) box.append(...ps);
    else box.append(el('p', { class: 'empty' }, 'Our story is coming soon.'));
  }

  function renderUpdates(list) {
    const ul = clear($('updates-list'));
    $('updates-empty').classList.toggle('hidden', list.length > 0);
    const SHOW = 4;
    list.forEach((u, i) => {
      const isNew = Date.now() - new Date(u.created_at).getTime() < 3 * 864e5;
      const li = el('li', { class: 'update reveal' + (isNew ? ' new' : '') + (i >= SHOW ? ' hidden older' : '') },
        el('time', { class: 'label', datetime: u.created_at }, W.fmtStamp(u.created_at)),
        el('p', null, u.body));
      ul.append(li);
    });
    const more = $('updates-more');
    if (list.length > SHOW) {
      more.classList.remove('hidden');
      more.querySelector('button').onclick = () => {
        ul.querySelectorAll('.older').forEach((n) => { n.classList.remove('hidden'); n.classList.add('in'); });
        more.classList.add('hidden');
      };
    }
  }

  function eventCard(label, title, time, venue, address) {
    return el('article', { class: 'event reveal' },
      el('div', { class: 'label' }, label),
      el('h3', null, title),
      time ? el('div', { class: 'when' }, W.fmtTime(time)) : null,
      venue ? el('div', { class: 'venue' }, venue) : null,
      address ? el('address', null, address) : el('address', null, 'Address coming soon'),
      address ? el('a', { class: 'btn btn-ghost btn-sm', href: W.mapsUrl(address), target: '_blank', rel: 'noopener noreferrer' }, W.icon('pin'), 'Get directions') : null);
  }

  function renderDetails(c) {
    const ev = clear($('events'));
    ev.append(
      eventCard(W.fmtDay(c.weddingDate, { weekday: 'long', month: 'long', day: 'numeric' }), 'Ceremony', c.ceremonyTime, c.ceremonyVenue, c.ceremonyAddress),
      eventCard('To follow', 'Reception', c.receptionTime, c.receptionVenue, c.receptionAddress)
    );
    const facts = clear($('facts'));
    if (c.dressCode) facts.append(el('div', { class: 'fact reveal' }, el('div', { class: 'label' }, 'Attire'), el('h3', null, 'Dress Code'), el('p', { class: 'pre' }, c.dressCode)));
    if (c.travel) facts.append(el('div', { class: 'fact reveal' }, el('div', { class: 'label' }, 'Out of town?'), el('h3', null, 'Travel & Hotels'), ...W.paragraphs(c.travel).map((p) => { p.className = 'pre'; return p; })));
    if (facts.children.length === 1) facts.style.gridTemplateColumns = '1fr';

    const sched = (c.schedule || []).filter((s) => s.title || s.time);
    $('schedule-wrap').classList.toggle('hidden', !sched.length);
    const ul = clear($('schedule'));
    sched.forEach((s) => ul.append(el('li', null,
      el('div', { class: 't' }, s.time || ''),
      el('div', { class: 'tt' }, s.title || ''),
      s.note ? el('div', { class: 'n' }, s.note) : null)));

    const faq = (c.faq || []).filter((f) => f.q);
    $('faq-wrap').classList.toggle('hidden', !faq.length);
    const fbox = clear($('faq'));
    faq.forEach((f) => fbox.append(el('details', null, el('summary', null, f.q), el('div', { class: 'a' }, f.a || ''))));
  }

  function renderRsvp(c) {
    const line = $('rsvp-line');
    const btn = $('rsvp-btn');
    if (c.rsvpOpen) {
      line.textContent = c.rsvpDeadline ? `Please reply by ${W.fmtDay(c.rsvpDeadline, { month: 'long', day: 'numeric', year: 'numeric' })}` : 'We hope you can join us.';
    } else {
      line.textContent = 'RSVPs are now closed. Thank you to everyone who replied!';
      line.classList.add('closed');
      btn.classList.add('hidden');
    }
  }

  function renderRegistry(c) {
    const box = clear($('registry-list'));
    const list = c.registry || [];
    box.classList.toggle('many', list.length >= 3);
    $('registry-intro').classList.toggle('hidden', !list.length);
    if (!list.length) {
      box.style.display = 'block';
      box.append(el('div', { class: 'soon' }, 'Registry coming soon', el('small', null, 'Check back for links to our registry.')));
      return;
    }
    list.forEach((r) => box.append(el('article', { class: 'reg reveal' },
      el('div', { class: 'gift' }, icon('gift')),
      el('h3', null, r.name),
      r.note ? el('p', null, r.note) : null,
      el('a', { class: 'btn btn-sm', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, 'View registry',
        el('span', { class: 'sr-only' }, ` for ${r.name} (opens in a new tab)`)))));
  }

  // Drawn width of a tile in .grid.wide inside .wrap (max 980px): 4 columns from 1040px, 3 from 720px, 2 from 370px.
  const HOME_SIZES = '(min-width: 1040px) 235px, (min-width: 720px) calc(33.3vw - 23px), (min-width: 370px) calc(50vw - 25px), calc(100vw - 40px)';
  function renderPhotos(photos, total) {
    const grid = clear($('photo-grid'));
    $('photos-empty').classList.toggle('hidden', photos.length > 0);
    $('photos-all').textContent = total > 0 ? `See all ${total} photo${total === 1 ? '' : 's'}` : 'Open the album';
    photos.forEach((p) => {
      const img = W.photoImg(p, HOME_SIZES, p.caption || (p.uploader ? `Photo shared by ${p.uploader}` : 'Wedding photo'));
      const done = () => img.classList.add('loaded');
    img.addEventListener('load', done);
    img.addEventListener('error', done);
    if (img.complete) done();
      grid.append(el('a', { class: 'ph', href: `/photos?open=${p.id}` }, img));
    });
  }

  // ---------- wedding party ----------
  function initialsOf(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  function avatar(m, cls) {
    if (m.photoUrl) {
      return el('span', { class: cls }, el('img', { src: m.photoUrl, alt: '', loading: 'lazy', decoding: 'async', width: 600, height: 600 }));
    }
    return el('span', { class: cls + ' initials', 'aria-hidden': 'true' }, initialsOf(m.name));
  }
  let partyDlg = null;
  function openMember(m) {
    if (!partyDlg) {
      partyDlg = el('dialog', { class: 'pm', 'aria-labelledby': 'pm-name' });
      partyDlg.addEventListener('click', (e) => { if (e.target === partyDlg) partyDlg.close(); });
      document.body.append(partyDlg);
    }
    clear(partyDlg).append(el('div', { class: 'pm-in' },
      el('button', { type: 'button', class: 'pm-x', 'aria-label': 'Close', onclick: () => partyDlg.close() }, '\u00d7'),
      avatar(m, 'pm-photo'),
      el('h3', { id: 'pm-name' }, m.name),
      m.role ? el('div', { class: 'label' }, m.role) : null,
      m.bio ? el('p', { class: 'pm-bio' }, m.bio) : null));
    partyDlg.showModal();
  }
  function renderParty(list, c) {
    const sec = $('party');
    const box = clear($('party-groups'));
    sec.classList.toggle('hidden', !list.length);
    if (!list.length) return;
    const grid = (members) => {
      const g = el('ul', { class: 'party' });
      members.forEach((m) => g.append(el('li', null, el('button', { type: 'button', class: 'pmem', onclick: () => openMember(m) },
        avatar(m, 'pav'), el('span', { class: 'pn' }, m.name), m.role ? el('span', { class: 'pr' }, m.role) : null))));
      return g;
    };
    const bride = list.filter((m) => m.side === 'bride');
    const groom = list.filter((m) => m.side === 'groom');
    if (c.partyGroupBySide && (bride.length || groom.length)) {
      const both = list.filter((m) => m.side === 'both');
      const nm = (n, fb) => (n ? `${n}\u2019s side` : fb);
      [[nm(c.brideName, 'Bride\u2019s side'), bride], [nm(c.partnerName, 'Groom\u2019s side'), groom], ['Together', both]]
        .filter(([, m]) => m.length)
        .forEach(([t, m]) => box.append(el('div', { class: 'party-group' }, el('h3', { class: 'party-h' }, t), grid(m))));
    } else {
      box.append(grid(list));
    }
  }

  async function load() {
    document.querySelectorAll('[data-ornament]').forEach((n) => n.appendChild(icon('leaf')));
    try {
      const data = await api('/api/site');
      const c = data.content;
      W.fillChrome(c);
      renderHero(c);
      renderStory(c);
      renderParty(data.party || [], c);
      renderUpdates(data.updates || []);
      renderDetails(c);
      renderRsvp(c);
      renderRegistry(c);
      renderPhotos(data.photos || [], data.photoCount || 0);
    } catch (e) {
      clear($('hero-names')).append('We\u2019ll be right back');
      $('hero-date').textContent = e.message;
    }
    W.initReveal();
  }
  document.addEventListener('DOMContentLoaded', load);
})();
