(function () {
  'use strict';
  const { el, clear, api, toast } = W;
  const $ = (id) => document.getElementById(id);

  const TABS = [
    ['dash', 'Dashboard'], ['guests', 'Guests'], ['seating', 'Seating'], ['updates', 'Updates & Texts'], ['qr', 'QR Code'], ['content', 'Site Content'],
    ['party', 'Wedding Party'], ['registry', 'Registry'], ['photos', 'Photos'], ['settings', 'Settings'],
  ];
  const TZS = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles',
    'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico', 'America/Mexico_City', 'America/Monterrey'];

  const S = { tab: 'dash', summary: null, rsvps: null, content: null, dirty: false, saveFn: null, pollTimer: null };
  W.setDirtyCheck(() => S.dirty); // auto-update (common.js) won't reload over unsaved edits

  // ---------- small UI helpers ----------
  const view = () => $('view');
  function head(title, ...acts) {
    return el('div', { class: 'a-h' }, el('h2', null, title), acts.length ? el('div', { class: 'acts' }, ...acts) : null);
  }
  function panel(title, sub, ...kids) {
    return el('section', { class: 'panel' }, title ? el('h3', null, title) : null, sub ? el('p', { class: 'sub' }, sub) : null, ...kids);
  }
  function field(labelText, input, hint) {
    if (!input.id) input.id = 'f' + Math.random().toString(36).slice(2, 9);
    return el('div', { class: 'field' }, el('label', { for: input.id }, labelText), input, hint ? el('div', { class: 'hint' }, hint) : null);
  }
  function input(type, value, attrs) {
    const i = el(type === 'textarea' ? 'textarea' : 'input', Object.assign(type === 'textarea' ? {} : { type }, attrs || {}));
    i.value = value == null ? '' : value;
    return i;
  }
  function toggle(title, desc, checked, onchange) {
    const cb = el('input', { type: 'checkbox', role: 'switch' });
    cb.checked = !!checked;
    cb.addEventListener('change', () => onchange(cb.checked, cb));
    return el('label', { class: 'toggle' }, el('div', null, el('div', { class: 't' }, title), desc ? el('div', { class: 'd' }, desc) : null),
      el('span', { class: 'switch' }, cb, el('span')));
  }
  function btn(text, onclick, cls) { return el('button', { type: 'button', class: cls || 'btn btn-sm', onclick }, text); }
  function busy(b, on, txt) {
    if (on) { b.dataset.label = b.textContent; b.disabled = true; b.textContent = txt || 'Working…'; } else { b.disabled = false; b.textContent = b.dataset.label || b.textContent; }
  }
  function loading() { return el('div', { class: 'loading-block' }, 'Loading…'); }
  function errBox(msg) { return el('div', { class: 'alert err', role: 'alert' }, msg); }
  function pill(text, kind) { return el('span', { class: 'pill ' + (kind || '') }, text); }
  function fmtShort(iso) { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function smsHref(num, body) { return `sms:${num}?&body=${encodeURIComponent(body || '')}`; }
  function segments(text) {
    const uni = /[^\x00-\x7F]/.test(text); // eslint-disable-line no-control-regex
    const len = text.length;
    if (uni) return len <= 70 ? 1 : Math.ceil(len / 67);
    return len <= 160 ? 1 : Math.ceil(len / 153);
  }

  function modal(title, body, actions) {
    const bg = el('div', { class: 'modal-bg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
    const close = () => { bg.remove(); document.body.style.overflow = ''; };
    const box = el('div', { class: 'modal' }, el('h3', null, title), body, el('div', { class: 'm-acts' }, ...(actions ? actions(close) : [btn('Close', close, 'btn btn-ghost btn-sm')])));
    bg.append(box);
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
    bg.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    document.body.append(bg);
    document.body.style.overflow = 'hidden';
    const f = box.querySelector('input, textarea, select, button');
    if (f) f.focus();
    return close;
  }

  // '3b5', '#3B5', '3b5167', '#3B5167' → '#3B5167'; anything else → null.
  function normHex(v) {
    let x = String(v || '').trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(x)) x = x.split('').map((ch) => ch + ch).join('');
    return /^[0-9a-fA-F]{6}$/.test(x) ? '#' + x.toUpperCase() : null;
  }
  // Built-in palettes, grouped. Each passes lib/theme.js contrast rules (text ≥7:1, primary ≥4.5:1 on the
  // background, button text ≥4.5:1, small labels ≥2.6:1 after the server darkens the accent).
  const PRESET_GROUPS = [
    ['Blues', [
      ['Slate Blue & Sage', { primary: '#3B5167', accent: '#8A9A7B', background: '#FFFFFF', text: '#3B5167' }],
      ['Dusty Blue & Silver', { primary: '#56708A', accent: '#9AA3AD', background: '#F6F8FA', text: '#2C333A' }],
      ['Navy & Gold', { primary: '#1F3057', accent: '#C29B48', background: '#FAF8F3', text: '#1E2330' }],
      ['Navy & Blush', { primary: '#22345C', accent: '#D8A7A1', background: '#FCF8F6', text: '#1F2433' }],
      ['Winter Ice Blue & Silver', { primary: '#40627E', accent: '#A9B4BE', background: '#F4F8FB', text: '#26323D' }],
    ]],
    ['Greens', [
      ['Sage & Gold', { primary: '#5E6B4E', accent: '#B8975A', background: '#FBF8F3', text: '#2F2F2C' }],
      ['Sage & Terracotta', { primary: '#56654A', accent: '#C0714F', background: '#FAF7F1', text: '#2D2F29' }],
      ['Emerald & Champagne', { primary: '#1F5E4A', accent: '#CDB37E', background: '#FAF7EF', text: '#22302B' }],
      ['Forest & Copper', { primary: '#2F4A36', accent: '#B87333', background: '#F8F6F0', text: '#232A24' }],
      ['Teal & Coral', { primary: '#1E6268', accent: '#E8836B', background: '#F8FBFA', text: '#1F2E30' }],
    ]],
    ['Reds & Pinks', [
      ['Burgundy & Blush', { primary: '#7A2E3B', accent: '#D9A5A0', background: '#FCF6F4', text: '#2F2628' }],
      ['Burgundy & Gold', { primary: '#6E2233', accent: '#C29B48', background: '#FBF7F2', text: '#2C2124' }],
      ['Blush & Gold', { primary: '#9C5B62', accent: '#C9A45C', background: '#FDF7F5', text: '#3A2B2D' }],
      ['Mauve & Dusty Rose', { primary: '#7D5466', accent: '#C9A0A4', background: '#FBF6F6', text: '#33272C' }],
      ['Sunset Orange & Pink', { primary: '#B04A2C', accent: '#E79BA5', background: '#FFF8F3', text: '#3A2620' }],
    ]],
    ['Purples', [
      ['Lavender & Sage', { primary: '#6E5A8A', accent: '#9AAA8A', background: '#F9F7FB', text: '#2E2A35' }],
      ['Lilac & Silver', { primary: '#6F5F8C', accent: '#A7A9B4', background: '#FAF8FC', text: '#2D2A36' }],
      ['Plum & Peach', { primary: '#5B2A4E', accent: '#E8A87C', background: '#FDF8F4', text: '#2C2129' }],
    ]],
    ['Neutrals', [
      ['Champagne & Ivory', { primary: '#7A6545', accent: '#CBB68C', background: '#FDFAF3', text: '#332C22' }],
      ['Black & White', { primary: '#1C1C1C', accent: '#8C8C8C', background: '#FFFFFF', text: '#1C1C1C' }],
      ['Black & Gold', { primary: '#1A1A1A', accent: '#B8974F', background: '#FBF9F4', text: '#1A1A1A' }],
    ]],
    ['Earth tones', [
      ['Terracotta & Cream', { primary: '#A2543A', accent: '#D6A77A', background: '#FBF5EC', text: '#3A2A22' }],
      ['Rust & Mustard', { primary: '#9A4524', accent: '#C9A033', background: '#FBF6EC', text: '#35261E' }],
      ['Desert Sand & Olive', { primary: '#5F6236', accent: '#C9AE84', background: '#FAF6EE', text: '#2F2E22' }],
    ]],
  ];
  function relLum(h) {
    const v = [1, 3, 5].map((i) => { const x = parseInt(h.slice(i, i + 2), 16) / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }
  function contrastRatio(a, b) { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // Tint the admin header with the wedding's primary color (values come from the server's validated theme).
  function tintHeader(t) {
    const top = document.querySelector('.a-top');
    if (!top || !t) return;
    ['--sage', '--on-primary', '--footer-accent'].forEach((k) => top.style.setProperty(k, t[k]));
  }

  function setDirty(on, saveFn) {
    S.dirty = on;
    if (saveFn) S.saveFn = saveFn;
    $('savebar').classList.toggle('show', on);
  }

  // ---------- auth ----------
  async function boot() {
    let me;
    try { me = await api('/api/admin/me'); } catch (e) { me = { admin: false }; }
    if (!me.admin) return showLogin();
    showApp();
  }
  function showLogin() {
    $('app').classList.add('hidden');
    $('login').classList.remove('hidden');
    $('pin').focus();
  }
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = e.target.querySelector('button');
    busy(b, true, 'Signing in…');
    $('login-err').classList.add('hidden');
    try {
      await api('/api/admin/login', { method: 'POST', json: { pin: $('pin').value } });
      $('pin').value = '';
      showApp();
    } catch (err) {
      $('login-err').textContent = err.message;
      $('login-err').classList.remove('hidden');
    } finally { busy(b, false); }
  });

  // Any 401 from an admin call sends you back to the login screen.
  async function aapi(url, opts) {
    try { return await api(url, opts); } catch (e) {
      if (e.status === 401) { showLogin(); }
      throw e;
    }
  }

  function showApp() {
    $('login').classList.add('hidden');
    $('app').classList.remove('hidden');
    const tabs = clear($('tabs'));
    TABS.forEach(([id, name]) => tabs.append(el('button', { type: 'button', role: 'tab', id: 'tab-' + id, 'aria-selected': 'false', onclick: () => go(id) }, name)));
    aapi('/api/admin/content').then((d) => { tintHeader(d.content.theme); if (d.content.couple) $('a-couple').textContent = d.content.couple; }).catch(() => {});
    if (S.booted) { go(S.tab, true); return; }
    S.booted = true;
    // Pull down to refresh (home-screen app): re-load the current tab's data, stay signed in.
    W.setRefresh(async () => {
      if (S.dirty) { toast('Save your changes first, then pull to refresh.'); return; }
      await go(S.tab, true);
      aapi('/api/admin/content').then((d) => { tintHeader(d.content.theme); if (d.content.couple) $('a-couple').textContent = d.content.couple; }).catch(() => {});
      toast('Updated');
    });
    $('savebar-btn').addEventListener('click', () => S.saveFn && S.saveFn());
    window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (t !== S.tab && TABS.some((x) => x[0] === t)) go(t, true); });
    const start = location.hash.slice(1);
    go(TABS.some((x) => x[0] === start) ? start : 'dash', true);
  }

  function go(tab, fromHash) {
    if (S.dirty && !confirm('You have unsaved changes. Leave without saving?')) return;
    setDirty(false);
    clearInterval(S.pollTimer);
    if (SEAT) SEAT.stop(); // live seating updates only run while the Seating tab is open
    S.tab = tab;
    if (!fromHash) history.replaceState(null, '', '#' + tab);
    document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.id === 'tab-' + tab)));
    const v = clear(view());
    v.append(loading());
    window.scrollTo(0, 0);
    return ({ dash: renderDash, guests: renderGuests, seating: () => SEAT.render(), updates: renderUpdates, qr: renderQr, content: renderContent, party: renderParty, registry: renderRegistry, photos: renderPhotos, settings: renderSettings })[tab]()
      .catch((e) => { clear(view()).append(errBox(e.message)); });
  }

  // Drill-down: a detail screen with a Back button to the tab it came from.
  function drill(title, build) {
    const from = S.tab;
    const y = window.scrollY;
    const v = clear(view());
    v.append(el('div', { class: 'backbar' }, el('button', { type: 'button', class: 'back', onclick: () => { go(from, true); setTimeout(() => window.scrollTo(0, y), 60); } }, 'Back'), el('h2', null, title)));
    const body = el('div');
    v.append(body);
    window.scrollTo(0, 0);
    Promise.resolve(build(body)).catch((e) => body.append(errBox(e.message)));
  }

  // ---------- seating (public/js/seating.js builds the tab from these helpers) ----------
  const SEAT = window.SeatingTab ? window.SeatingTab({ view, aapi, modal, drill, btn, panel, field, input, pill, busy, head, loading, errBox, go, fmtShort, getTab: () => S.tab }) : null;

  // ---------- dashboard ----------
  async function loadRsvps() { S.rsvps = (await aapi('/api/admin/rsvps')).rsvps; return S.rsvps; }

  async function renderDash() {
    const s = S.summary = await aapi('/api/admin/summary');
    $('a-couple').textContent = s.couple;
    const v = clear(view());
    if (s.pinIsDefault) {
      v.append(el('div', { class: 'banner warn' }, el('div', null, el('b', null, 'Using the default PIN (2026). '),
        'Anyone who guesses it can open admin. Set ', el('span', { class: 'code' }, 'ADMIN_PIN'), ' in Render → Environment. ',
        el('a', { href: '#settings', onclick: (e) => { e.preventDefault(); go('settings'); } }, 'How to change it'))));
    }
    const days = s.daysToGo;
    v.append(el('div', { class: 'countdown-card' },
      el('div', null, el('div', { class: 'l' }, days > 0 ? 'Days to go' : days === 0 ? 'Today' : 'Married'), el('div', { class: 'n' }, days == null ? '—' : String(Math.max(days, 0)))),
      el('div', { style: 'text-align:right' }, el('div', { class: 'd' }, s.weddingAt ? W.fmtDateISO(s.weddingAt, undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' }) : 'Set the date in Site Content'),
        el('div', { class: 'l' }, s.rsvpOpen ? `RSVPs open${s.rsvpDeadline ? ' · due ' + W.fmtDay(s.rsvpDeadline, { month: 'short', day: 'numeric' }) : ''}` : 'RSVPs closed'))));

    const tile = (k, val, sub, onclick) => el('button', { type: 'button', class: 'tile', onclick }, el('div', { class: 'k' }, k), el('div', { class: 'v' }, String(val)), sub ? el('div', { class: 's' }, sub) : null);
    v.append(el('div', { class: 'tiles' },
      tile('RSVPs received', s.rsvps, 'Tap to see everyone', () => drillGuests('All RSVPs', () => true)),
      tile('Attending', s.headcount, `guests from ${s.attending_rsvps} RSVP${s.attending_rsvps === 1 ? '' : 's'}`, () => drillGuests('Attending', (r) => r.attending)),
      tile('Not attending', s.declined, 'Regretfully declined', () => drillGuests('Not attending', (r) => !r.attending)),
      tile('Text opt-ins', s.opt_ins, s.texting ? 'Texting connected' : 'Texting not connected', () => drillGuests('Text opt-ins', (r) => r.smsOptIn && r.phone && !r.optedOut)),
      tile('Photos', s.photos, s.photos_pending ? `${s.photos_pending} hidden or waiting` : 'In the album', () => drill('Photos', (b) => photosList(b, 'all'))),
      tile('Updates posted', s.updates, 'News on the site', () => drill('Updates posted', (b) => updatesList(b))),
      tile('QR scans', s.qr_scans, 'Guests who scanned your QR code', () => drill('QR scans', (b) => qrScansList(b)))));

    v.append(el('div', { class: 'quick' },
      btn('Post an update', () => go('updates'), 'btn'),
      el('a', { class: 'btn btn-ghost', href: '/admin/export.csv' }, 'Download RSVPs (CSV)'),
      el('a', { class: 'btn btn-ghost', href: '/', target: '_blank', rel: 'noopener' }, 'View the site')));
  }

  async function drillGuests(title, filter) {
    drill(title, async (b) => {
      b.append(loading());
      const list = (await loadRsvps()).filter(filter);
      clear(b);
      const heads = list.filter((r) => r.attending).reduce((a, r) => a + r.partySize, 0);
      b.append(el('div', { class: 'count-line' }, `${list.length} RSVP${list.length === 1 ? '' : 's'}${heads ? ` · ${heads} attending guest${heads === 1 ? '' : 's'}` : ''}`));
      b.append(guestCards(list));
    });
  }

  // ---------- guests ----------
  function guestCards(list) {
    if (!list.length) return el('div', { class: 'empty-state' }, 'No guests here yet.');
    const wrap = el('div', { class: 'cards two' });
    list.forEach((r) => wrap.append(guestCard(r)));
    return wrap;
  }
  function guestCard(r) {
    const kv = el('dl', { class: 'kv' });
    const add = (k, v, full, node) => { if (v || node) kv.append(el('div', { class: full ? 'full' : null }, el('dt', null, k), el('dd', null, node || v))); };
    add('Phone', r.phone, false, r.phone ? el('a', { href: 'tel:' + r.phone }, W.prettyPhone(r.phone)) : null);
    add('Email', r.email, false, r.email ? el('a', { href: 'mailto:' + r.email }, r.email) : null);
    if (r.attending) {
      add('Party size', String(r.partySize));
      add('Meal', r.meal);
      add('Additional guests', r.guestNames, true);
      add('Dietary notes', r.dietary, true);
      add('Song request', r.song, true);
    }
    add('Message', r.message, true);
    add('Last updated', fmtShort(r.updatedAt));
    const pills = el('div', { class: 'pills' },
      r.attending ? pill(`Attending · ${r.partySize}`, 'yes') : pill('Declined', 'no'),
      r.smsOptIn && r.phone ? (r.optedOut ? pill('Replied STOP', 'red') : pill('Texts on', 'gold')) : null,
      r.source === 'admin' ? pill('Added by admin') : null);
    return el('article', { class: 'gcard' },
      el('div', { class: 'hd' }, el('div', { class: 'nm' }, r.name)), pills, kv,
      el('div', { class: 'acts' },
        btn('Edit', () => guestForm(r), 'btn-link'),
        r.phone ? el('a', { class: 'btn-link', href: smsHref(r.phone, '') }, 'Text') : null,
        btn('Delete', async () => {
          if (!confirm(`Delete ${r.name}'s RSVP? This can't be undone.`)) return;
          try { await aapi('/api/admin/rsvps/' + r.id, { method: 'DELETE' }); toast('RSVP deleted'); go(S.tab, true); } catch (e) { toast(e.message); }
        }, 'btn-link danger')));
  }

  function guestForm(r) {
    const isNew = !r;
    r = r || { attending: true, partySize: 1, smsOptIn: false };
    const meals = (S.content && S.content.mealOptions) || [];
    const f = {
      name: input('text', r.name, { maxlength: 120, autocomplete: 'off' }),
      phone: input('tel', r.phone ? W.prettyPhone(r.phone) : '', { maxlength: 20 }),
      email: input('email', r.email, { maxlength: 160 }),
      attending: el('select', null, el('option', { value: 'yes' }, 'Attending'), el('option', { value: 'no' }, 'Not attending')),
      partySize: input('number', r.partySize, { min: 1, max: 10, inputmode: 'numeric' }),
      guestNames: input('textarea', r.guestNames, { rows: 2, maxlength: 500 }),
      meal: el('select', null, el('option', { value: '' }, '—'), ...meals.map((m) => el('option', { value: m }, m))),
      dietary: input('text', r.dietary, { maxlength: 500 }),
      song: input('text', r.song, { maxlength: 200 }),
      message: input('textarea', r.message, { rows: 2, maxlength: 2000 }),
    };
    f.attending.value = r.attending ? 'yes' : 'no';
    f.meal.value = r.meal || '';
    const sms = el('input', { type: 'checkbox' });
    sms.checked = !!r.smsOptIn;
    const err = el('div', { class: 'alert err hidden', role: 'alert' });
    const body = el('div', null, err,
      field('Full name', f.name),
      el('div', { class: 'grid2' }, field('Phone', f.phone), field('Email', f.email), field('RSVP', f.attending), field('Party size', f.partySize)),
      field('Additional guests', f.guestNames),
      meals.length ? field('Meal', f.meal) : null,
      field('Dietary notes', f.dietary), field('Song request', f.song), field('Message', f.message),
      el('label', { class: 'check' }, sms, el('span', null, el('strong', null, 'Text updates'), 'Only check this if the guest agreed to receive texts.')));
    modal(isNew ? 'Add a guest' : 'Edit RSVP', body, (close) => [
      btn('Cancel', close, 'btn btn-ghost btn-sm'),
      btn(isNew ? 'Add guest' : 'Save', async (e) => {
        const b = e.currentTarget;
        busy(b, true, 'Saving…');
        err.classList.add('hidden');
        const payload = {
          name: f.name.value, phone: f.phone.value, email: f.email.value, attending: f.attending.value === 'yes',
          partySize: parseInt(f.partySize.value, 10) || 1, guestNames: f.guestNames.value, meal: f.meal.value,
          dietary: f.dietary.value, song: f.song.value, message: f.message.value, smsOptIn: sms.checked,
        };
        try {
          await aapi(isNew ? '/api/admin/rsvps' : '/api/admin/rsvps/' + r.id, { method: isNew ? 'POST' : 'PUT', json: payload });
          close();
          toast(isNew ? 'Guest added' : 'RSVP saved');
          go('guests', true);
        } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); busy(b, false); }
      }),
    ]);
  }

  async function renderGuests() {
    const [list, c] = await Promise.all([loadRsvps(), aapi('/api/admin/content')]);
    S.content = c.content;
    const v = clear(view());
    v.append(head('Guests', btn('+ Add guest', () => guestForm(null)), el('a', { class: 'btn btn-ghost btn-sm', href: '/admin/export.csv' }, 'Export CSV')));
    v.append(el('div', { class: 'banner info' }, el('div', null, 'These are the RSVPs that came in. Your full invited list (with sides, tables, reminders) is in ',
      el('a', { href: '#seating', onclick: (e) => { e.preventDefault(); go('seating'); } }, 'Seating → Guest list'), '.')));
    const search = input('search', '', { placeholder: 'Search name, phone, email…', 'aria-label': 'Search guests' });
    search.type = 'search';
    const filter = el('select', { 'aria-label': 'Filter guests' },
      el('option', { value: 'all' }, 'Everyone'), el('option', { value: 'yes' }, 'Attending'), el('option', { value: 'no' }, 'Not attending'),
      el('option', { value: 'sms' }, 'Text opt-ins'), el('option', { value: 'stop' }, 'Replied STOP'), el('option', { value: 'nophone' }, 'No phone number'));
    const count = el('div', { class: 'count-line' });
    const out = el('div');
    v.append(el('div', { class: 'toolbar' }, search, filter), count, out);
    function draw() {
      const q = search.value.trim().toLowerCase();
      const qd = q.replace(/\D/g, '');
      const fv = filter.value;
      const shown = list.filter((r) => {
        if (fv === 'yes' && !r.attending) return false;
        if (fv === 'no' && r.attending) return false;
        if (fv === 'sms' && !(r.smsOptIn && r.phone && !r.optedOut)) return false;
        if (fv === 'stop' && !r.optedOut) return false;
        if (fv === 'nophone' && r.phone) return false;
        if (!q) return true;
        return [r.name, r.email, r.guestNames].some((x) => (x || '').toLowerCase().includes(q)) || (qd.length >= 3 && (r.phone || '').includes(qd));
      });
      const heads = shown.filter((r) => r.attending).reduce((a, r) => a + r.partySize, 0);
      count.textContent = `${shown.length} of ${list.length} RSVP${list.length === 1 ? '' : 's'} · ${heads} attending guest${heads === 1 ? '' : 's'}`;
      clear(out).append(guestCards(shown));
    }
    search.addEventListener('input', draw);
    filter.addEventListener('change', draw);
    draw();
  }

  // ---------- updates & texts ----------
  function fallbackPanel(fb) {
    const nums = fb.recipients.map((r) => r.phone).join(', ');
    const box = el('div', { class: 'panel' },
      el('h3', null, 'Send it from your phone'),
      el('p', { class: 'sub' }, `Texting isn't connected yet, so here's everything you need to send it yourself — ${fb.recipients.length} guest${fb.recipients.length === 1 ? '' : 's'} opted in.`));
    if (!fb.recipients.length) { box.append(el('div', { class: 'empty-state' }, 'No guests have opted in to texts yet.')); return box; }
    box.append(el('div', { class: 'quick', style: 'margin-top:0;margin-bottom:14px' },
      btn('Copy all numbers', async () => toast((await W.copyText(nums)) ? `Copied ${fb.recipients.length} numbers` : 'Copy failed'), 'btn btn-sm'),
      btn('Copy message', async () => toast((await W.copyText(fb.message)) ? 'Message copied' : 'Copy failed'), 'btn btn-ghost btn-sm')));
    box.append(el('div', { class: 'field' }, el('span', { class: 'flabel' }, 'Message'), el('div', { class: 'code', style: 'display:block;padding:10px 12px;white-space:pre-wrap' }, fb.message)));
    box.append(el('p', { class: 'small muted' }, 'Tap a guest to open your Messages app with the text ready to send:'));
    const list = el('div', { class: 'recips' });
    fb.recipients.forEach((r) => list.append(el('div', { class: 'recip' },
      el('div', { class: 'who' }, el('b', null, r.name), el('span', null, W.prettyPhone(r.phone))),
      el('a', { class: 'btn btn-sm', href: smsHref(r.phone, fb.message) }, 'Text'))));
    box.append(list);
    return box;
  }

  function batchProgress(batchId, holder) {
    clearInterval(S.pollTimer);
    const status = el('div', { class: 'banner info' }, 'Sending texts…');
    clear(holder).append(status);
    const poll = async () => {
      try {
        const { batch } = await aapi('/api/admin/sms/batches/' + batchId);
        clear(status).append(el('div', null, el('b', null, batch.done ? 'Texts sent. ' : 'Sending texts… '),
          `${batch.sent} sent · ${batch.failed} failed · ${batch.total} total. `,
          el('a', { href: '#', onclick: (e) => { e.preventDefault(); drillBatch(batch.id); } }, 'See details')));
        if (batch.done) clearInterval(S.pollTimer);
      } catch { clearInterval(S.pollTimer); }
    };
    poll();
    S.pollTimer = setInterval(poll, 2000);
  }

  function drillBatch(id) {
    clearInterval(S.pollTimer);
    drill('Text results', async (b) => {
      const { batch, log } = await aapi('/api/admin/sms/batches/' + id);
      b.append(panel(null, null,
        el('div', { class: 'pills', style: 'margin:0 0 10px' }, pill(`${batch.sent} sent`, 'yes'), pill(`${batch.failed} failed`, batch.failed ? 'red' : 'no'), pill(`${batch.total} total`), batch.done ? null : pill('Still sending', 'gold')),
        el('div', { class: 'small muted' }, fmtShort(batch.created_at) + (batch.kind === 'blast' ? ' · Text-only message' : batch.kind === 'remind' ? ' · RSVP reminder' : ' · Site update')),
        el('p', { style: 'white-space:pre-wrap;margin:8px 0 0' }, batch.message)));
      const failed = log.filter((l) => l.status !== 'sent');
      const sel = el('select', { 'aria-label': 'Show' }, el('option', { value: 'failed' }, `Failed (${failed.length})`), el('option', { value: 'all' }, `Everyone (${log.length})`));
      if (!failed.length) sel.value = 'all';
      const out = el('div', { class: 'recips' });
      const draw = () => {
        const rows = sel.value === 'failed' ? failed : log;
        clear(out);
        if (!rows.length) out.append(el('div', { class: 'empty-state' }, 'Nothing failed. 🎉'));
        rows.forEach((l) => out.append(el('div', { class: 'recip' },
          el('div', { class: 'who' }, el('b', null, l.name || W.prettyPhone(l.phone)), el('span', null, W.prettyPhone(l.phone) + (l.error ? ' — ' + l.error : ''))),
          l.status === 'sent' ? pill('Sent', 'yes') : el('a', { class: 'btn btn-sm', href: smsHref(l.phone, batch.message) }, 'Text'))));
      };
      sel.addEventListener('change', draw);
      b.append(el('div', { class: 'field' }, sel), out);
      draw();
    });
  }

  async function updatesList(b, onChange) {
    const { updates } = await aapi('/api/admin/updates');
    clear(b);
    if (!updates.length) { b.append(el('div', { class: 'empty-state' }, 'No updates posted yet.')); return; }
    const list = el('div', { class: 'ulist' });
    updates.forEach((u) => list.append(el('div', { class: 'uitem' },
      el('div', { class: 'row' }, el('span', { class: 'small muted' }, fmtShort(u.created_at)), u.sent_as_text ? pill('Texted', 'gold') : null),
      el('p', null, u.body),
      el('div', { class: 'row' }, el('span'), btn('Delete', async () => {
        if (!confirm('Remove this update from the site?')) return;
        try { await aapi('/api/admin/updates/' + u.id, { method: 'DELETE' }); toast('Update removed'); updatesList(b, onChange); if (onChange) onChange(); } catch (e) { toast(e.message); }
      }, 'btn-link danger')))));
    b.append(list);
  }

  async function renderUpdates() {
    const [rec, batches, outs, summary] = await Promise.all([aapi('/api/admin/sms/recipients'), aapi('/api/admin/sms/batches'), aapi('/api/admin/sms/optouts'), aapi('/api/admin/summary')]);
    S.summary = summary;
    const preview = (t) => `${summary.couple} wedding update: ${t} ${summary.siteUrl}`;
    const texting = rec.texting;
    const n = rec.recipients.length;
    const v = clear(view());
    v.append(head('Updates & Texts'));
    if (!texting) {
      v.append(el('div', { class: 'banner warn' }, el('div', null, el('b', null, 'Texting isn\'t connected yet. '),
        'You can still post updates. When you tick "Also send as text", you\'ll get the guest numbers and message ready to send from your own phone. ',
        el('a', { href: '#settings', onclick: (e) => { e.preventDefault(); go('settings'); } }, 'How to connect automatic texts'))));
    }

    // Compose update
    const ta = input('textarea', '', { rows: 4, maxlength: 600, placeholder: 'e.g. The shuttle leaves the hotel at 3:15 PM sharp!' });
    const counter = el('div', { class: 'counter' });
    const sendText = el('input', { type: 'checkbox' });
    const result = el('div');
    const upd = () => {
      const t = ta.value.trim();
      const seg = t ? segments(preview(t)) : 0;
      counter.textContent = `${ta.value.length}/600` + (sendText.checked && t ? ` · ${seg} text${seg === 1 ? '' : 's'} per guest` : '');
    };
    ta.addEventListener('input', upd);
    sendText.addEventListener('change', upd);
    upd();
    const postBtn = btn('Post update', async () => {
      const body = ta.value.trim();
      if (!body) { toast('Write your update first'); ta.focus(); return; }
      if (sendText.checked && texting && !confirm(`Post this and text it to ${n} guest${n === 1 ? '' : 's'}?`)) return;
      busy(postBtn, true, 'Posting…');
      try {
        const out = await aapi('/api/admin/updates', { method: 'POST', json: { body, sendText: sendText.checked } });
        ta.value = ''; upd();
        toast('Update posted to the site');
        clear(result);
        if (out.fallback) result.append(fallbackPanel(out.fallback));
        else if (out.batchId) batchProgress(out.batchId, result);
        refreshUpdates();
      } catch (e) { toast(e.message); } finally { busy(postBtn, false); }
    }, 'btn');
    v.append(panel('Post an update', 'Updates appear at the top of the Updates section on the site, newest first.',
      field('Your update', ta), counter,
      el('label', { class: 'check', style: 'margin:10px 0 14px' }, sendText, el('span', null, el('strong', null, 'Also send as text'),
        `To ${n} guest${n === 1 ? '' : 's'} who opted in. They'll get: "${preview('…')}"`)),
      postBtn));
    v.append(result);

    // Text-only blast
    const bta = input('textarea', '', { rows: 3, maxlength: 600, placeholder: 'A quick text that won\'t be posted on the site' });
    const link = el('input', { type: 'checkbox' });
    link.checked = true;
    const bres = el('div');
    const bBtn = btn(texting ? `Send text to ${n}` : 'Get numbers & message', async () => {
      const message = bta.value.trim();
      if (!message) { toast('Write your message first'); bta.focus(); return; }
      if (texting && !confirm(`Text this to ${n} guest${n === 1 ? '' : 's'}?`)) return;
      busy(bBtn, true, 'Working…');
      try {
        const out = await aapi('/api/admin/sms/blast', { method: 'POST', json: { message, includeLink: link.checked } });
        clear(bres);
        if (out.fallback) bres.append(fallbackPanel(out.fallback));
        else { bta.value = ''; batchProgress(out.batchId, bres); }
      } catch (e) { toast(e.message); } finally { busy(bBtn, false); }
    }, 'btn btn-ghost');
    v.append(panel('Text-only message', 'Send a one-off text to everyone who opted in. It won\'t be posted on the site.',
      field('Message', bta), el('label', { class: 'check', style: 'margin-bottom:14px' }, link, el('span', null, el('strong', null, 'Include the site link'))), bBtn));
    v.append(bres);

    if (texting) {
      const tp = input('tel', '', { placeholder: 'Your mobile number' });
      v.append(panel('Send a test text to me', 'Make sure texting works before sending to guests.', field('Mobile number', tp),
        btn('Send test', async (e) => {
          const b = e.currentTarget; busy(b, true, 'Sending…');
          try { await aapi('/api/admin/sms/test', { method: 'POST', json: { phone: tp.value } }); toast('Test text sent'); } catch (ex) { toast(ex.message); } finally { busy(b, false); }
        }, 'btn btn-ghost btn-sm')));
    }

    // History
    const hist = el('div', { class: 'ulist' });
    if (!batches.batches.length) hist.append(el('div', { class: 'muted small' }, 'No texts sent through the app yet.'));
    batches.batches.forEach((bt) => hist.append(el('button', { type: 'button', class: 'batch', onclick: () => drillBatch(bt.id) },
      el('div', { class: 'm' }, el('div', null, bt.message), el('div', { class: 'small muted' }, fmtShort(bt.created_at))),
      el('div', { class: 'nums' }, pill(`${bt.sent} sent`, 'yes'), bt.failed ? pill(`${bt.failed} failed`, 'red') : null))));
    v.append(panel('Text history', 'Tap a send to see who got it and any failures.', hist));

    v.append(panel('Opt-outs', `${outs.optouts.length} number${outs.optouts.length === 1 ? '' : 's'} replied STOP and won't be texted.`,
      outs.optouts.length ? btn('See who', () => drill('Replied STOP', (b) => {
        const l = el('div', { class: 'recips' });
        outs.optouts.forEach((o) => l.append(el('div', { class: 'recip' }, el('div', { class: 'who' }, el('b', null, o.name || 'Unknown guest'), el('span', null, W.prettyPhone(o.phone))), el('span', { class: 'small muted' }, fmtShort(o.opted_out_at)))));
        b.append(l);
      }), 'btn-link') : null));

    const ul = el('div');
    v.append(panel('Posted updates', null, ul));
    function refreshUpdates() { updatesList(ul).catch((e) => ul.append(errBox(e.message))); }
    refreshUpdates();
  }

  // ---------- site content ----------
  async function renderContent() {
    const c = S.content = (await aapi('/api/admin/content')).content;
    const v = clear(view());
    v.append(head('Site Content', el('a', { class: 'btn btn-ghost btn-sm', href: '/', target: '_blank', rel: 'noopener' }, 'View site ↗')));
    const f = {};
    const mark = () => setDirty(true, save);
    const inp = (key, type, attrs) => { const i = input(type, c[key], attrs); i.addEventListener('input', mark); i.addEventListener('change', mark); f[key] = i; return i; };

    const tz = el('select');
    const zones = TZS.includes(c.timezone) ? TZS : [c.timezone, ...TZS];
    zones.forEach((z) => tz.append(el('option', { value: z }, z.replace('America/', '').replace('Pacific/', '').replace(/_/g, ' ') + ` (${z})`)));
    tz.value = c.timezone;
    tz.addEventListener('change', mark);
    f.timezone = tz;

    v.append(panel('The couple', null,
      el('div', { class: 'grid2' }, field('Bride\'s name', inp('brideName', 'text', { maxlength: 60 })), field('Partner\'s name', inp('partnerName', 'text', { maxlength: 60 }))),
      field('Site title', inp('siteTitle', 'text', { maxlength: 120 }), 'Shown in the browser tab and in link previews when the site is shared.'),
      field('Tagline above names', inp('tagline', 'text', { maxlength: 160 })),
      field('Hashtag', inp('hashtag', 'text', { maxlength: 60, placeholder: '#OurBigDay' })),
      field('Contact email', inp('contactEmail', 'email', { maxlength: 160, placeholder: 'you@example.com', autocomplete: 'email' }), 'Shown on the SMS Terms and Privacy pages and in the HELP text reply. Needed for text-message (carrier) approval.')));

    // Share by text: the invite guests (and you) text to family. It links to /rsvp, where each person ticks the
    // "Text me wedding updates" box themselves — sharing never signs anyone up.
    const shareInp = inp('shareMessage', 'textarea', { rows: 3, maxlength: 300 });
    if (!c.shareMessage) shareInp.value = c.shareMessageDefault || '';
    const shareCount = el('span', { class: 'muted' });
    const syncCount = () => { shareCount.textContent = `${shareInp.value.length}/300`; };
    shareInp.addEventListener('input', syncCount);
    syncCount();
    v.append(panel('Share by text', 'The invite guests send with "Share with family" (and that you send below). It links to the RSVP page, where people tick "Text me wedding updates" themselves.',
      field('Share message', shareInp, el('span', null, 'Fill-ins: ', el('span', { class: 'code' }, '{couple}'), ' ', el('span', { class: 'code' }, '{date}'), ' ', el('span', { class: 'code' }, '{link}'),
        ' — the RSVP link is added at the end if you leave {link} out. ', shareCount)),
      el('div', { class: 'btn-row', style: 'display:flex;flex-wrap:wrap;gap:10px' },
        btn('Reset to default', () => { shareInp.value = c.shareMessageDefault || ''; syncCount(); mark(); }, 'btn btn-ghost btn-sm'),
        window.Install ? btn('Share by text', () => { if (S.dirty) { toast('Save changes first, then share'); return; } window.Install.share(); }, 'btn btn-sm share-btn') : null)));

    v.append(panel('Date & place', null,
      el('div', { class: 'grid2' }, field('Wedding date', inp('weddingDate', 'date')), field('Start time (for the countdown)', inp('weddingTime', 'time'))),
      el('div', { class: 'grid2' }, field('Time zone', tz), field('City', inp('city', 'text', { maxlength: 120 })))));

    v.append(panel('Ceremony', null,
      field('Venue name', inp('ceremonyVenue', 'text', { maxlength: 160 })),
      field('Address', inp('ceremonyAddress', 'textarea', { rows: 2, maxlength: 300 }), 'Used for the "Get directions" button.'),
      field('Time', inp('ceremonyTime', 'time'))));
    v.append(panel('Reception', null,
      field('Venue name', inp('receptionVenue', 'text', { maxlength: 160 })),
      field('Address', inp('receptionAddress', 'textarea', { rows: 2, maxlength: 300 })),
      field('Time', inp('receptionTime', 'time'))));

    v.append(panel('Our story', 'Leave a blank line between paragraphs.', field('Story / announcement', inp('story', 'textarea', { rows: 8, maxlength: 6000 }))));
    v.append(panel('Good to know', null,
      field('Dress code', inp('dressCode', 'textarea', { rows: 2, maxlength: 300 })),
      field('Travel & hotel notes', inp('travel', 'textarea', { rows: 4, maxlength: 4000 }), 'Leave empty to hide this card.')));

    const meals = input('textarea', (c.mealOptions || []).join('\n'), { rows: 3, placeholder: 'One per line, e.g.\nChicken\nFish\nVegetarian' });
    meals.addEventListener('input', mark);
    const force = { checked: !!c.rsvpForceOpen };
    v.append(panel('RSVP', null,
      el('div', { class: 'grid2' }, field('Reply-by date', inp('rsvpDeadline', 'date')), field('Max party size (1–10)', inp('maxParty', 'number', { min: 1, max: 10, inputmode: 'numeric' }))),
      field('Meal options', meals, 'One per line. Leave empty to hide the meal question.'),
      toggle('Keep RSVPs open after the deadline', 'Turn on to keep accepting replies after the reply-by date.', c.rsvpForceOpen, (on) => { force.checked = on; mark(); })));

    // Schedule repeater
    const sched = (c.schedule || []).map((x) => ({ ...x }));
    const schedBox = el('div', { class: 'rep' });
    function drawSched() {
      clear(schedBox);
      if (!sched.length) schedBox.append(el('div', { class: 'muted small' }, 'No schedule items — the Schedule section is hidden.'));
      sched.forEach((it, i) => {
        const t = input('text', it.time, { maxlength: 40, placeholder: '4:00 PM' });
        const ti = input('text', it.title, { maxlength: 120, placeholder: 'Ceremony' });
        const n = input('text', it.note, { maxlength: 400, placeholder: 'Optional note' });
        t.oninput = () => { it.time = t.value; mark(); };
        ti.oninput = () => { it.title = ti.value; mark(); };
        n.oninput = () => { it.note = n.value; mark(); };
        schedBox.append(el('div', { class: 'rep-item' }, el('div', { class: 'grid2' }, field('Time', t), field('Title', ti)), field('Note', n),
          repActs(sched, i, drawSched, mark)));
      });
    }
    drawSched();
    v.append(panel('Schedule of the day', null, schedBox, btn('+ Add schedule item', () => { sched.push({ time: '', title: '', note: '' }); drawSched(); mark(); }, 'btn-link')));

    // FAQ repeater
    const faq = (c.faq || []).map((x) => ({ ...x }));
    const faqBox = el('div', { class: 'rep' });
    function drawFaq() {
      clear(faqBox);
      if (!faq.length) faqBox.append(el('div', { class: 'muted small' }, 'No questions — the Q&A section is hidden.'));
      faq.forEach((it, i) => {
        const q = input('text', it.q, { maxlength: 300 });
        const a = input('textarea', it.a, { rows: 3, maxlength: 2000 });
        q.oninput = () => { it.q = q.value; mark(); };
        a.oninput = () => { it.a = a.value; mark(); };
        faqBox.append(el('div', { class: 'rep-item' }, field('Question', q), field('Answer', a), repActs(faq, i, drawFaq, mark)));
      });
    }
    drawFaq();
    v.append(panel('Questions & answers', null, faqBox, btn('+ Add question', () => { faq.push({ q: '', a: '' }); drawFaq(); mark(); }, 'btn-link')));

    // Hero photo (saves immediately)
    let syncWmNote = null; // set by the watermark panel below
    let refreshIcon = null; // set by the App icon panel; redraws it after the cover photo / colors / names change
    let flRecolor = null; // set by the Flowers panel; recolors its thumbnails/preview when the colors change
    let heroPal = c.colors || {}; // becomes the live color picker values once that panel is built
    const hs = { style: c.heroStyle === 'background' ? 'background' : 'banner', opacity: Number(c.heroBgOpacity) || 0.12 };
    const prev = el('div', { class: 'hero-prev' });
    const hlayer = el('div', { class: 'wm-layer' });
    const hsample = el('div', { class: 'wm-sample' }, el('b', null, c.couple || 'The couple'), el('span', null, 'Names, date and countdown sit on the page, photo faint behind.'));
    // Banner: plain photo preview. See-through: the photo faint behind sample text on the page color (like the site).
    function drawHeroPrev() {
      const url = c.heroUrl;
      const see = hs.style === 'background' && !!url;
      prev.classList.toggle('see', see);
      if (see) {
        const pal = heroPal;
        prev.style.backgroundImage = '';
        prev.style.background = pal.background || '';
        prev.style.color = pal.text || '';
        hlayer.style.backgroundImage = `url("${url.replace(/"/g, '')}")`;
        hlayer.style.opacity = String(hs.opacity);
        clear(prev).append(hlayer, hsample);
      } else {
        prev.style.background = ''; prev.style.color = '';
        clear(prev);
        prev.style.backgroundImage = url ? `url("${url.replace(/"/g, '')}")` : '';
        prev.textContent = url ? '' : 'No photo — an elegant monogram is shown instead';
      }
    }
    const setPrev = (url) => { c.heroUrl = url; drawHeroPrev(); syncHeroCtl(); hlbl.textContent = url ? 'Replace photo' : 'Upload photo'; if (refreshIcon) refreshIcon(); };
    const file = el('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'hero-file' });
    const status = el('div', { class: 'small muted', role: 'status' });
    file.addEventListener('change', async () => {
      const fl = file.files[0];
      if (!fl) return;
      status.textContent = 'Preparing photo…';
      try {
        const r = await Uploader.resize(fl, { max: 2560 });
        status.textContent = 'Uploading…';
        const out = await Uploader.send('/api/admin/hero', r, {}, (p) => { status.textContent = `Uploading… ${Math.round(p * 100)}%`; });
        setPrev(out.heroUrl);
        status.textContent = 'Hero photo updated.';
        rm.classList.remove('hidden');
      } catch (e) { status.textContent = e.message; }
      file.value = '';
    });
    const rm = btn('Remove photo', async () => {
      if (!confirm('Remove the hero photo?')) return;
      try { await aapi('/api/admin/hero', { method: 'DELETE' }); setPrev(null); rm.classList.add('hidden'); toast('Hero photo removed'); } catch (e) { toast(e.message); }
    }, 'btn-link danger');
    if (!c.heroUrl) rm.classList.add('hidden');
    const heroPick = btn('Choose from album', async () => {
      const out = await pickFromAlbum('hero');
      if (!out) return;
      setPrev(out.heroUrl); status.textContent = 'Hero photo updated.'; rm.classList.remove('hidden');
    }, 'btn btn-ghost btn-sm');
    // Cover photo style: Banner (default) / See-through background (saves right away)
    let hTimer = null, hPending = {};
    const saveHero = (fields) => {
      clearTimeout(hTimer);
      Object.assign(hPending, fields); // merge, so a quick style tap + slider drag doesn't drop the style
      hTimer = setTimeout(async () => {
        const send = hPending; hPending = {};
        try {
          const out = await aapi('/api/admin/content', { method: 'PUT', json: send });
          if (out && out.content) { c.heroStyle = out.content.heroStyle; c.heroBgOpacity = out.content.heroBgOpacity; }
          status.textContent = 'Saved.';
        } catch (e) { status.textContent = e.message; }
      }, 350);
    };
    const hpct = el('output', { class: 'wm-pct' }, Math.round(hs.opacity * 100) + '%');
    const hslider = el('input', { type: 'range', min: 3, max: 30, step: 1, value: Math.round(hs.opacity * 100), 'aria-label': 'Cover background strength', class: 'range' });
    hslider.addEventListener('input', () => { hs.opacity = Number(hslider.value) / 100; hpct.textContent = hslider.value + '%'; drawHeroPrev(); saveHero({ heroBgOpacity: hs.opacity }); });
    const hStrength = el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Strength ', hpct), hslider,
      el('div', { class: 'hint' }, '3% is a whisper, 30% is bold. 12% is a good start.'));
    const hstyleSel = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Cover photo style' });
    const hstyleBtns = [['banner', 'Banner'], ['background', 'See-through background']].map(([val, label]) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': String(hs.style === val), 'data-val': val,
      onclick: () => {
        if (hs.style === val) return;
        hs.style = val; c.heroStyle = val;
        syncHeroCtl(); drawHeroPrev();
        saveHero({ heroStyle: val });
      },
    }, label));
    hstyleSel.append(...hstyleBtns);
    const hstyleHint = el('div', { class: 'hint' });
    function syncHeroCtl() {
      hstyleBtns.forEach((x) => x.setAttribute('aria-checked', String(x.dataset.val === hs.style)));
      hStrength.classList.toggle('hidden', hs.style !== 'background');
      hstyleHint.textContent = hs.style === 'background'
        ? (c.heroUrl ? 'The cover photo stays still behind every page, faint like a watermark. The top of the home page shows the names, date and countdown on the page colors.' : 'Add a cover photo to use it as the background.')
        : 'Big photo across the top of the home page.';
      if (typeof syncWmNote === 'function') syncWmNote();
    }
    const hlbl = el('label', { for: 'hero-file', class: 'btn btn-sm', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } } }, c.heroUrl ? 'Replace photo' : 'Upload photo');
    syncHeroCtl();
    drawHeroPrev();
    v.append(panel('Hero photo', 'The cover photo of the site. Landscape photos look best. Saves right away.', prev, file,
      el('div', { class: 'acts', style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, hlbl, heroPick, rm),
      el('div', { class: 'wm-ctl hero-ctl' }, el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Cover photo style'), hstyleSel, hstyleHint), hStrength),
      status));

    v.append(appIconPanel((fn) => { refreshIcon = fn; }));

    // ---------- wedding colors (saved with "Save changes") ----------
    const DEF = c.colorsDefault;
    const col = { ...c.colors };
    heroPal = col;
    const COLOR_FIELDS = [
      ['primary', 'Primary', 'Buttons, headings, footer'],
      ['accent', 'Accent', 'Lines, ornaments, small labels'],
      ['background', 'Background', 'Page background'],
      ['text', 'Text', 'Body text'],
    ];
    const pickers = {};
    const swatch = el('div', { class: 'cprev', 'aria-hidden': 'true' });
    const warn = el('div', { class: 'small cwarn hidden', role: 'status' });
    function drawSwatch() {
      const onP = contrastRatio('#FFFFFF', col.primary) >= 4.5 ? '#FFFFFF' : '#1E1E1C';
      swatch.style.background = col.background;
      swatch.style.color = col.text;
      const lab = el('div', { class: 'cp-label' }, 'We are getting married');
      lab.style.color = col.accent;
      const h = el('div', { class: 'cp-h' }, c.couple || 'The couple');
      h.style.color = col.primary;
      const rule = el('div', { class: 'cp-rule' });
      rule.style.background = col.accent;
      const b = el('span', { class: 'cp-btn' }, 'RSVP');
      b.style.background = col.primary; b.style.color = onP;
      const foot = el('div', { class: 'cp-foot' }, 'Thank you');
      foot.style.background = col.primary; foot.style.color = onP;
      clear(swatch).append(lab, h, rule, el('div', { class: 'cp-p' }, 'Join us as we celebrate our wedding day.'), b, foot);
      const tr = contrastRatio(col.text, col.background);
      warn.textContent = tr < 4.5 ? `Text vs background contrast is low (${tr.toFixed(1)}:1). The site darkens text automatically, but a darker text color reads best.` : '';
      warn.classList.toggle('hidden', tr >= 4.5);
    }
    function setColors(next) {
      Object.assign(col, next);
      COLOR_FIELDS.forEach(([k]) => { pickers[k].pick.value = col[k].toLowerCase(); pickers[k].hex.value = col[k]; pickers[k].showErr(false); });
      drawSwatch();
      if (typeof drawW === 'function') drawW();
      drawHeroPrev();
      mark();
    }
    const rows = el('div', { class: 'crows' });
    COLOR_FIELDS.forEach(([k, name, hint]) => {
      const pick = el('input', { type: 'color', value: col[k].toLowerCase(), 'aria-label': `${name} color picker` });
      const errId = 'cerr-' + k;
      const hex = el('input', { type: 'text', value: col[k], maxlength: 9, spellcheck: 'false', autocapitalize: 'characters', autocomplete: 'off', 'aria-label': `${name} hex value`, 'aria-describedby': errId, class: 'hexin' });
      const err = el('div', { class: 'cerr small hidden', id: errId, role: 'alert' });
      const showErr = (on) => {
        hex.classList.toggle('bad', on);
        hex.setAttribute('aria-invalid', on ? 'true' : 'false');
        err.textContent = on ? 'Use a hex color like #3B5167 or 3B5 (3 or 6 digits, 0–9 and A–F).' : '';
        err.classList.toggle('hidden', !on);
      };
      pick.addEventListener('input', () => { col[k] = pick.value.toUpperCase(); hex.value = col[k]; showErr(false); drawSwatch(); drawW(); drawHeroPrev(); mark(); });
      hex.addEventListener('input', () => {
        const x = normHex(hex.value);
        // Don't nag while typing the first few characters; show the error once it can't become valid.
        const partial = /^#?[0-9a-fA-F]{0,5}$/.test(hex.value.trim());
        showErr(!x && !partial);
        if (x) { col[k] = x; pick.value = x.toLowerCase(); drawSwatch(); drawW(); drawHeroPrev(); mark(); }
      });
      hex.addEventListener('change', () => {
        const x = normHex(hex.value);
        if (x) { hex.value = x; showErr(false); } else showErr(true);
      });
      pickers[k] = { pick, hex, showErr };
      rows.append(el('div', { class: 'crow' }, pick, el('div', { class: 'cmeta' }, el('b', null, name), el('span', null, hint)), hex, err));
    });
    const presetDot = (p) => {
      const dots = el('span', { class: 'dots', 'aria-hidden': 'true' });
      ['primary', 'accent', 'background'].forEach((k) => { const i = el('i'); i.style.background = p[k]; dots.append(i); });
      return dots;
    };
    const presets = el('div', { class: 'preset-groups' });
    PRESET_GROUPS.forEach(([group, list]) => {
      const grid = el('div', { class: 'presets', role: 'group', 'aria-label': group + ' palettes' });
      list.forEach(([name, p]) => grid.append(el('button', { type: 'button', class: 'preset', onclick: () => setColors(p) }, presetDot(p), el('span', null, name))));
      presets.append(el('div', { class: 'pgroup' }, el('div', { class: 'pgroup-h' }, group), grid));
    });
    // "My palettes": saved by the admin (or by the import). Tap to apply (then Save changes), × to delete.
    const mineLbl = el('div', { class: 'flabel' }, 'My palettes');
    const mine = el('div', { class: 'presets mine' });
    function drawMine(list) {
      clear(mine);
      mineLbl.classList.toggle('hidden', !list.length);
      mine.classList.toggle('hidden', !list.length);
      list.forEach((p) => {
        const dots = el('span', { class: 'dots', 'aria-hidden': 'true' });
        ['primary', 'accent', 'background'].forEach((k) => { const i = el('i'); i.style.background = p.colors[k]; dots.append(i); });
        mine.append(el('div', { class: 'preset-wrap' },
          el('button', { type: 'button', class: 'preset', onclick: () => setColors(p.colors) }, dots, el('span', null, p.name)),
          el('button', { type: 'button', class: 'preset-del', 'aria-label': `Delete palette ${p.name}`, onclick: async () => {
            if (!confirm(`Delete the palette "${p.name}"? The site's current colors don't change.`)) return;
            try { drawMine((await aapi('/api/admin/palettes/' + encodeURIComponent(p.id), { method: 'DELETE' })).palettes); toast('Palette deleted'); } catch (e) { toast(e.message); }
          } }, '×')));
      });
    }
    drawMine([]);
    aapi('/api/admin/palettes').then((d) => drawMine(d.palettes)).catch(() => {});
    const palName = el('input', { type: 'text', maxlength: 40, placeholder: 'Palette name, e.g. Our colors', 'aria-label': 'New palette name' });
    const palBtn = btn('Save as my palette', async () => {
      const name = palName.value.trim();
      if (!name) { palName.focus(); toast('Give the palette a name first.'); return; }
      if (Object.values(pickers).some((x) => x.hex.classList.contains('bad'))) { toast('Fix the color value marked in red first.'); return; }
      busy(palBtn, true, 'Saving…');
      try {
        const out = await aapi('/api/admin/palettes', { method: 'POST', json: { name, colors: { ...col } } });
        drawMine(out.palettes);
        palName.value = '';
        toast(out.updated ? 'Palette updated' : 'Palette saved');
      } catch (e) { toast(e.message); } finally { busy(palBtn, false); }
    }, 'btn btn-ghost btn-sm');
    drawSwatch();
    v.append(panel('Wedding colors', 'Match the site to the wedding colors. Tap a palette or pick any color (picker or hex), then Save changes.',
      mineLbl, mine, el('div', { class: 'flabel' }, 'Quick palettes'), presets, rows, swatch, warn,
      el('div', { class: 'pal-save' }, palName, palBtn),
      btn('Reset to default', () => setColors(DEF), 'btn-link')));

    // ---------- fancy flowers (saves right away; art in /js/florals.js, colored by the picker colors) ----------
    const FL = window.Florals;
    // Watercolor (realistic) sets live in the DB (imported or uploaded); register them so FL.node draws them as <img>.
    let wcData = { sets: [], customCount: 0, maxCustom: 20 };
    try { wcData = await aapi('/api/admin/florals'); } catch { /* picker still shows the drawn styles */ }
    if (FL && FL.register) FL.register(wcData.sets);
    const flc = Object.assign({ style: 'none', placement: 'hero', size: 'medium', opacity: 85, motion: false }, c.florals || {});
    const flStatus = el('div', { class: 'small muted', role: 'status' });
    let flTimer = null;
    const saveFl = () => {
      clearTimeout(flTimer);
      flTimer = setTimeout(async () => {
        try {
          const out = await aapi('/api/admin/content', { method: 'PUT', json: { florals: { ...flc } } });
          if (out && out.content) c.florals = out.content.florals;
          flStatus.textContent = 'Saved.';
        } catch (e) { flStatus.textContent = e.message; }
      }, 350);
    };
    const flPal = (node) => {
      node.style.setProperty('--sage', col.primary); node.style.setProperty('--gold', col.accent);
      node.style.setProperty('--ivory', col.background); node.style.setProperty('--ink', col.text);
    };
    // Style picker: None, then thumbnails grouped (Romantic Blooms / Garden & Greenery / Boho & Desert / Line Art) in
    // wrapping grids. Thumbnails are drawn only when scrolled near (IntersectionObserver) so the panel opens fast.
    const flStyles = el('div', { class: 'fl-picker', role: 'radiogroup', 'aria-label': 'Flower style' });
    const flLazy = 'IntersectionObserver' in window ? new IntersectionObserver((ents) => ents.forEach((en) => {
      if (!en.isIntersecting) return;
      flLazy.unobserve(en.target); drawThumb(en.target);
    }), { rootMargin: '300px 0px' }) : null;
    function drawThumb(t) { if (!t.firstChild && FL) { const n = FL.node(t.dataset.style, 'accent'); if (n) t.append(n); } }
    const flOpt = (val, label) => {
      const thumb = el('span', { class: 'fl-thumb', 'aria-hidden': 'true', 'data-style': val });
      if (val === 'none') thumb.append(el('span', { class: 'fl-none' }, 'No flowers'));
      else if (flLazy) flLazy.observe(thumb); else drawThumb(thumb);
      return el('button', {
        type: 'button', role: 'radio', class: 'fl-opt', 'aria-checked': String(flc.style === val), 'data-val': val,
        onclick: () => { if (flc.style === val) return; flc.style = val; syncFl(); saveFl(); },
      }, thumb, el('span', { class: 'fl-name' }, label));
    };
    const flBtns = [flOpt('none', 'None')];
    flStyles.append(el('div', { class: 'fl-styles' }, flBtns[0]));
    // "Watercolor (realistic)": real painted art from the DB, first because it looks the most natural.
    const wcHead = el('div', { class: 'fl-group-h' }, 'Watercolor (realistic)');
    const wcNote = el('div', { class: 'hint', style: 'margin:-2px 0 8px' }, 'Painted flower art — keeps its own colors (doesn\'t change with the wedding colors).');
    const wcGrid = el('div', { class: 'fl-styles' });
    let wcBtns = [];
    function buildWc() {
      flBtns.splice(0, flBtns.length, ...flBtns.filter((b) => !wcBtns.includes(b)));
      wcBtns = wcData.sets.map((x) => flOpt('wc:' + x.key, x.name));
      flBtns.push(...wcBtns);
      clear(wcGrid).append(...wcBtns);
      const any = wcBtns.length > 0;
      wcGrid.classList.toggle('hidden', !any);
      wcNote.textContent = any ? 'Painted flower art — keeps its own colors (doesn\'t change with the wedding colors).'
        : 'No painted flower sets yet — add your own with "Upload your own flowers" below.';
    }
    flStyles.append(wcHead, wcNote, wcGrid);
    buildWc();
    // The code-drawn styles stay available (saved choices keep working) but tucked away in a closed section.
    const illSum = el('summary', { class: 'fl-ill-sum' });
    const ill = el('details', { class: 'fl-ill' }, illSum);
    let illCount = 0;
    ((FL && FL.GROUPS) || []).forEach((g) => {
      const opts = FL.STYLES.filter((x) => x[2] === g).map(([val, label]) => flOpt(val, label));
      if (!opts.length) return;
      illCount += opts.length;
      flBtns.push(...opts);
      ill.append(el('div', { class: 'fl-group-h' }, g), el('div', { class: 'fl-styles' }, ...opts));
    });
    const syncIll = () => {
      const cur = FL && FL.STYLES.find((x) => x[0] === flc.style);
      illSum.textContent = `Illustrated styles (${illCount})` + (cur ? ` — in use: ${cur[1]}` : '');
    };
    flStyles.append(ill);
    const segOf = (label, key, opts) => {
      const box = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
      const bs = opts.map(([val, text]) => el('button', {
        type: 'button', role: 'radio', 'aria-checked': String(flc[key] === val), 'data-val': val,
        onclick: () => { if (flc[key] === val) return; flc[key] = val; syncFl(); saveFl(); },
      }, text));
      box.append(...bs);
      return { box, sync: () => bs.forEach((x) => x.setAttribute('aria-checked', String(x.dataset.val === flc[key]))) };
    };
    const flPlace = segOf('Where the flowers go', 'placement', [['hero', 'Hero only'], ['dividers', 'Hero + section dividers'], ['throughout', 'Throughout']]);
    const flSize = segOf('Flower size', 'size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]);
    const flPct = el('output', { class: 'wm-pct' }, flc.opacity + '%');
    const flOp = el('input', { type: 'range', min: 40, max: 100, step: 5, value: flc.opacity, 'aria-label': 'Flower opacity', class: 'range' });
    flOp.addEventListener('input', () => { flc.opacity = Number(flOp.value); flPct.textContent = flOp.value + '%'; drawFlPrev(); saveFl(); });
    const flMotion = toggle('Gentle motion', 'A slow, subtle sway on the flowers. Off for anyone whose phone asks for reduced motion.', flc.motion, (on) => { flc.motion = on; drawFlPrev(); saveFl(); });
    // Live preview: a mini home page — hero with corners, a divider, and a section with its corner accent.
    const flPrev = el('div', { class: 'flp', 'aria-hidden': 'true' });
    function drawFlPrev() {
      flPal(flPrev);
      flPrev.style.background = col.background; flPrev.style.color = col.text;
      clear(flPrev);
      const op = String(flc.opacity / 100), sc = { small: 0.75, medium: 1, large: 1.25 }[flc.size] || 1;
      flPrev.style.setProperty('--fl-op', op); flPrev.style.setProperty('--fl-scale', String(sc));
      const on = FL && FL.has(flc.style);
      const names = el('div', { class: 'flp-names' }, c.couple || 'The couple');
      names.style.color = col.primary;
      const hero = el('div', { class: 'flp-hero' });
      if (on) hero.append(el('div', { class: 'fl-layer flp-corners' }, FL.node(flc.style, 'corner', 'fl-corner tl'), FL.node(flc.style, 'corner', 'fl-corner br')));
      hero.append(el('div', { class: 'flp-in' }, el('div', { class: 'flp-label' }, 'We are getting married'), names, el('span', { class: 'flp-btn' }, 'RSVP')));
      const sec = el('div', { class: 'flp-sec' });
      if (on && flc.placement === 'throughout') sec.append(el('div', { class: 'fl-layer fl-sec flp-acc' }, FL.node(flc.style, 'accent', 'fl-accent')));
      const h = el('div', { class: 'flp-h' }, 'Our Story');
      h.style.color = col.primary;
      const orn = el('div', { class: 'flp-orn' });
      if (on && flc.placement !== 'hero') orn.append(FL.node(flc.style, 'divider'));
      else { orn.classList.add('plain'); orn.style.color = col.accent; }
      sec.append(el('div', { class: 'flp-in' }, h, orn, el('div', { class: 'flp-p' }, 'Section text sits here, clear of the flowers.')));
      flPrev.append(hero, sec);
      flPrev.classList.toggle('motion', on && flc.motion);
    }
    const flOpts = el('div', { class: 'fl-opts' },
      el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Where'), flPlace.box,
        el('div', { class: 'hint' }, 'Hero only: corners of the top of the home page (and page titles). Dividers: a small sprig under each section title. Throughout: plus a corner accent on each section.')),
      el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Size'), flSize.box),
      el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Opacity ', flPct), flOp, el('div', { class: 'hint' }, '40% is soft and faint, 100% is full color.')),
      flMotion);
    function syncFl() {
      syncIll();
      flBtns.forEach((x) => x.setAttribute('aria-checked', String(x.dataset.val === flc.style)));
      flPlace.sync(); flSize.sync();
      flOpts.classList.toggle('hidden', flc.style === 'none');
      drawFlPrev();
    }
    // Upload your own flowers: PNG/WebP with a transparent background → a new watercolor set (max 20).
    const wcName = input('text', '', { maxlength: 40, placeholder: 'e.g. Blush peonies', 'aria-label': 'Flower set name' });
    const wcFile = (label, hint) => {
      const inp = el('input', { type: 'file', accept: 'image/png,image/webp', 'aria-label': label });
      return { inp, box: el('label', { class: 'wc-file' }, el('span', { class: 'flabel' }, label), inp, el('span', { class: 'hint' }, hint)) };
    };
    const wcCorner = wcFile('Corner (required)', 'Flowers in the top-left; it\'s flipped for the bottom-right.');
    const wcDivider = wcFile('Divider (optional)', 'A wide sprig for under section titles.');
    const wcAccent = wcFile('Accent (optional)', 'Small corner piece; the corner is used if empty.');
    const wcMine = el('div', { class: 'wc-mine' });
    const wcCount = el('div', { class: 'small muted' });
    async function reloadWc() {
      wcData = await aapi('/api/admin/florals');
      if (FL && FL.register) FL.register(wcData.sets);
      buildWc(); drawWcMine(); syncFl();
    }
    function drawWcMine() {
      clear(wcMine);
      wcCount.textContent = `Your sets: ${wcData.customCount} of ${wcData.maxCustom}.`;
      wcData.sets.forEach((x) => {
        const th = el('span', { class: 'fl-thumb', 'aria-hidden': 'true' });
        const n = FL && FL.node('wc:' + x.key, 'accent');
        if (n) th.append(n);
        wcMine.append(el('div', { class: 'wc-row' }, th, el('span', { class: 'nm' }, x.name, x.custom ? '' : ' (imported)'),
          btn('Delete', async (e) => {
            if (!confirm(`Delete the flower set "${x.name}"? This can't be undone.${flc.style === 'wc:' + x.key ? ' The site is using it, so it will go back to no flowers.' : ''}`)) return;
            const b = e.currentTarget; busy(b, true, 'Deleting…');
            try {
              await aapi('/api/admin/florals/' + encodeURIComponent(x.key), { method: 'DELETE' });
              if (flc.style === 'wc:' + x.key) { flc.style = 'none'; c.florals = { ...flc }; }
              toast('Flower set deleted'); await reloadWc();
            } catch (ex) { toast(ex.message); busy(b, false); }
          }, 'btn-link')));
      });
    }
    const wcBtn = btn('Upload flower set', async (e) => {
      const b = e.currentTarget;
      const name = wcName.value.trim();
      const cf = wcCorner.inp.files[0];
      if (!name) { toast('Give the set a name'); wcName.focus(); return; }
      if (!cf) { toast('Pick a corner image'); return; }
      const big = [cf, wcDivider.inp.files[0], wcAccent.inp.files[0]].find((x) => x && x.size > 8 * 1024 * 1024);
      if (big) { toast('Each image must be 8 MB or less'); return; }
      const fd = new FormData();
      fd.append('name', name); fd.append('corner', cf);
      if (wcDivider.inp.files[0]) fd.append('divider', wcDivider.inp.files[0]);
      if (wcAccent.inp.files[0]) fd.append('accent', wcAccent.inp.files[0]);
      busy(b, true, 'Uploading…');
      try {
        const out = await aapi('/api/admin/florals', { method: 'POST', body: fd });
        wcName.value = ''; [wcCorner, wcDivider, wcAccent].forEach((x) => { x.inp.value = ''; });
        await reloadWc();
        flc.style = 'wc:' + out.set.key; syncFl(); saveFl();
        toast('Flower set added');
      } catch (ex) { toast(ex.message); } finally { busy(b, false); }
    }, 'btn btn-sm');
    const wcUp = el('details', { class: 'wc-up' }, el('summary', { class: 'flabel', style: 'cursor:pointer' }, 'Upload your own flowers'),
      el('p', { class: 'small', style: 'margin:8px 0 0' }, 'PNG or WebP with a transparent background, up to 8 MB each. Big images are resized to 1600px.'),
      field('Set name', wcName), el('div', { class: 'wc-files' }, wcCorner.box, wcDivider.box, wcAccent.box), wcBtn, wcCount, wcMine);
    drawWcMine();
    flRecolor = () => { flPal(flStyles); drawFlPrev(); };
    flPal(flStyles);
    syncFl();
    v.append(panel('Flowers', 'Painted watercolor flowers for the site — pick a set, or upload your own. None keeps the site plain. Saves right away.',
      flStyles, wcUp, flOpts, el('div', { class: 'flabel', style: 'margin-top:14px' }, 'Preview'), flPrev, flStatus));

    // ---------- background watermark photo (saves right away) ----------
    const wm = { url: c.watermarkUrl, opacity: c.watermarkOpacity, style: c.watermarkStyle };
    const wprev = el('div', { class: 'wm-prev' });
    const wlayer = el('div', { class: 'wm-layer' });
    wprev.append(wlayer, el('div', { class: 'wm-sample' }, el('b', null, c.couple || 'The couple'), el('span', null, 'Your page text sits on top of the photo like this.')));
    function drawW() {
      if (flRecolor) flRecolor();
      wprev.style.background = col.background;
      wprev.style.color = col.text;
      wlayer.style.backgroundImage = wm.url ? `url("${wm.url.replace(/"/g, '')}")` : '';
      wlayer.style.opacity = String(wm.opacity);
      wprev.classList.toggle('empty', !wm.url);
    }
    const wfile = el('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'wm-file' });
    const wstatus = el('div', { class: 'small muted', role: 'status' });
    const wpct = el('output', { class: 'wm-pct' }, Math.round(wm.opacity * 100) + '%');
    const slider = el('input', { type: 'range', min: 3, max: 30, step: 1, value: Math.round(wm.opacity * 100), 'aria-label': 'Watermark strength', class: 'range' });
    let wTimer = null, wPending = {};
    const saveWm = (fields) => {
      clearTimeout(wTimer);
      Object.assign(wPending, fields); // merge, so style + strength changed quickly both save
      wTimer = setTimeout(async () => {
        const send = wPending; wPending = {};
        try { await aapi('/api/admin/content', { method: 'PUT', json: send }); wstatus.textContent = 'Saved.'; } catch (e) { wstatus.textContent = e.message; }
      }, 350);
    };
    slider.addEventListener('input', () => { wm.opacity = Number(slider.value) / 100; wpct.textContent = slider.value + '%'; drawW(); saveWm({ watermarkOpacity: wm.opacity }); });
    const styleSel = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Watermark style' });
    const styleBtns = [['fixed', 'Fixed behind page'], ['scroll', 'Scroll with page']].map(([val, label]) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': String(wm.style === val), 'data-val': val,
      onclick: (e) => {
        wm.style = val;
        styleBtns.forEach((x) => x.setAttribute('aria-checked', String(x === e.currentTarget)));
        saveWm({ watermarkStyle: val });
      },
    }, label));
    styleSel.append(...styleBtns);
    const wctl = el('div', { class: 'wm-ctl' },
      el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Strength ', wpct), slider, el('div', { class: 'hint' }, '3% is a whisper, 30% is bold. 10% is a good start.')),
      el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Style'), styleSel, el('div', { class: 'hint' }, 'Fixed stays put while the page scrolls over it. Scroll moves with the page.')));
    const wlbl = el('label', { for: 'wm-file', class: 'btn btn-sm', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); wfile.click(); } } }, wm.url ? 'Replace photo' : 'Upload photo');
    const wrm = btn('Remove photo', async () => {
      if (!confirm('Remove the background watermark photo?')) return;
      try {
        await aapi('/api/admin/watermark', { method: 'DELETE' });
        wm.url = null; drawW(); syncWmNote(); wrm.classList.add('hidden'); wctl.classList.add('hidden'); wlbl.textContent = 'Upload photo';
        toast('Watermark removed');
      } catch (e) { toast(e.message); }
    }, 'btn-link danger');
    wfile.addEventListener('change', async () => {
      const fl = wfile.files[0];
      if (!fl) return;
      wstatus.textContent = 'Preparing photo…';
      try {
        const r = await Uploader.resize(fl, { max: 2000 });
        wstatus.textContent = 'Uploading…';
        const out = await Uploader.send('/api/admin/watermark', r, {}, (p) => { wstatus.textContent = `Uploading… ${Math.round(p * 100)}%`; });
        wm.url = out.watermarkUrl;
        drawW(); syncWmNote();
        wstatus.textContent = 'Watermark photo updated.';
        wrm.classList.remove('hidden'); wctl.classList.remove('hidden'); wlbl.textContent = 'Replace photo';
      } catch (e) { wstatus.textContent = e.message; }
      wfile.value = '';
    });
    const wpick = btn('Choose from album', async () => {
      const out = await pickFromAlbum('watermark');
      if (!out) return;
      wm.url = out.watermarkUrl; drawW(); syncWmNote(); wstatus.textContent = 'Watermark photo updated.';
      wrm.classList.remove('hidden'); wctl.classList.remove('hidden'); wlbl.textContent = 'Replace photo';
    }, 'btn btn-ghost btn-sm');
    if (!wm.url) { wrm.classList.add('hidden'); wctl.classList.add('hidden'); }
    drawW();
    // See-through cover photo takes precedence: only one background layer is ever shown.
    const wmNote = el('div', { class: 'wm-note hidden', role: 'status' }, 'Cover photo is being used as the background');
    syncWmNote = () => {
      const on = hs.style === 'background' && !!c.heroUrl;
      wmNote.textContent = 'Cover photo is being used as the background' + (on && wm.url ? ' — this watermark photo is kept but not shown until the cover goes back to Banner.' : '.');
      wmNote.classList.toggle('hidden', !on);
    };
    syncWmNote();
    v.append(panel('Background watermark photo', 'A faint photo behind every page (home, RSVP, photos). Saves right away.', wmNote, wprev, wfile,
      el('div', { class: 'wm-acts' }, wlbl, wpick, wrm), wctl, wstatus));

    v.append(el('div', { style: 'margin-top:10px' }, btn('Save changes', () => save(), 'btn btn-block')));

    async function save() {
      const payload = {};
      ['siteTitle', 'brideName', 'partnerName', 'tagline', 'hashtag', 'weddingDate', 'weddingTime', 'timezone', 'city',
        'ceremonyVenue', 'ceremonyAddress', 'ceremonyTime', 'receptionVenue', 'receptionAddress', 'receptionTime',
        'story', 'dressCode', 'travel', 'rsvpDeadline', 'maxParty', 'contactEmail', 'shareMessage'].forEach((k) => { payload[k] = f[k].value; });
      payload.mealOptions = meals.value;
      payload.rsvpForceOpen = force.checked;
      payload.schedule = sched;
      payload.faq = faq;
      if (Object.values(pickers).some((x) => x.hex.classList.contains('bad'))) { toast('Fix the color value marked in red first.'); return; }
      payload.colors = { ...col };
      const sb = $('savebar-btn');
      busy(sb, true, 'Saving…');
      try {
        const out = await aapi('/api/admin/content', { method: 'PUT', json: payload });
        S.content = out.content;
        setDirty(false);
        if (window.Install && out.shareText) window.Install.setShareText(out.shareText);
        $('a-couple').textContent = out.content.couple;
        tintHeader(out.content.theme);
        toast('Saved — the site is updated');
        if (refreshIcon) refreshIcon();
      } catch (e) { toast(e.message); } finally { busy(sb, false); }
    }
  }

  function repActs(arr, i, redraw, mark) {
    const mv = (d) => { const j = i + d; [arr[i], arr[j]] = [arr[j], arr[i]]; redraw(); mark(); };
    return el('div', { class: 'rep-acts' },
      el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move up', disabled: i === 0, onclick: () => mv(-1) }, '↑'),
      el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move down', disabled: i === arr.length - 1, onclick: () => mv(1) }, '↓'),
      el('button', { type: 'button', class: 'icon-btn danger', 'aria-label': 'Remove', onclick: () => { arr.splice(i, 1); redraw(); mark(); } }, '✕'));
  }

  // ---------- wedding party ----------
  const ROLE_CHIPS = ['Maid of Honor', 'Best Man', 'Bridesmaid', 'Groomsman', 'Flower Girl', 'Ring Bearer', 'Officiant', 'Parent of the Bride', 'Parent of the Groom'];
  const SIDES = [['bride', 'Bride\u2019s side'], ['groom', 'Groom\u2019s side'], ['both', 'Both']];
  function initialsOf(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  function partyAvatar(m) {
    return m.photoUrl ? el('span', { class: 'pa' }, el('img', { src: m.photoUrl, alt: '', loading: 'lazy' })) : el('span', { class: 'pa ini', 'aria-hidden': 'true' }, initialsOf(m.name));
  }
  async function renderParty() {
    const [{ party }, { content: c }] = await Promise.all([aapi('/api/admin/party'), aapi('/api/admin/content')]);
    const v = clear(view());
    v.append(head('Wedding Party', btn('+ Add member', () => editMember(null), 'btn btn-sm'),
      el('a', { class: 'btn btn-ghost btn-sm', href: '/#party', target: '_blank', rel: 'noopener' }, 'View on site ↗')));
    v.append(panel(null, null, toggle('Group by side', 'Show the bride\u2019s and groom\u2019s sides under their own headings. Off = one combined grid.', c.partyGroupBySide, async (on, cb) => {
      try { await aapi('/api/admin/content', { method: 'PUT', json: { partyGroupBySide: on } }); toast('Saved'); } catch (e) { cb.checked = !on; toast(e.message); }
    })));
    if (!party.length) {
      v.append(el('div', { class: 'empty-state' }, 'No one added yet — the Wedding Party section stays hidden until you add someone.'));
      return;
    }
    const list = el('div', { class: 'plist' });
    party.forEach((m, i) => {
      const side = SIDES.find((x) => x[0] === m.side);
      const move = async (dir) => { try { await aapi(`/api/admin/party/${m.id}/move`, { method: 'POST', json: { dir } }); renderParty(); } catch (e) { toast(e.message); } };
      list.append(el('div', { class: 'pmcard' },
        partyAvatar(m),
        el('div', { class: 'pminfo' }, el('div', { class: 'nm' }, m.name), el('div', { class: 'small muted' }, m.role || 'No role yet'),
          el('div', { class: 'pills' }, pill(side ? side[1] : 'Both', m.side === 'both' ? 'no' : 'yes'), m.bio ? pill('Has bio', 'gold') : null, m.photoUrl ? null : pill('No photo', 'no'))),
        el('div', { class: 'pmacts' },
          el('button', { type: 'button', class: 'icon-btn', 'aria-label': `Move ${m.name} up`, disabled: i === 0, onclick: () => move('up') }, '↑'),
          el('button', { type: 'button', class: 'icon-btn', 'aria-label': `Move ${m.name} down`, disabled: i === party.length - 1, onclick: () => move('down') }, '↓'),
          btn('Edit', () => editMember(m), 'btn-link'),
          btn('Delete', async () => {
            if (!confirm(`Remove ${m.name} from the wedding party?`)) return;
            try { await aapi(`/api/admin/party/${m.id}`, { method: 'DELETE' }); toast('Removed'); renderParty(); } catch (e) { toast(e.message); }
          }, 'btn-link danger'))));
    });
    v.append(list);
  }
  function editMember(m) {
    const isNew = !m;
    const d = m ? { ...m } : { name: '', role: '', bio: '', side: 'bride', photoUrl: null };
    const name = input('text', d.name, { maxlength: 80, autocomplete: 'off' });
    const role = input('text', d.role, { maxlength: 60, placeholder: 'e.g. Bridesmaid' });
    const chips = el('div', { class: 'chips' });
    ROLE_CHIPS.forEach((r) => chips.append(el('button', { type: 'button', class: 'chip', onclick: () => { role.value = r; } }, r)));
    const bio = input('textarea', d.bio, { rows: 3, maxlength: 600, placeholder: 'Optional — a line or two about them' });
    let side = d.side;
    const seg = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Side' });
    const segBtns = SIDES.map(([val, label]) => el('button', { type: 'button', role: 'radio', 'aria-checked': String(side === val), onclick: (e) => {
      side = val; segBtns.forEach((x) => x.setAttribute('aria-checked', String(x === e.currentTarget)));
    } }, label));
    seg.append(...segBtns);
    let pending = null; // resized square photo waiting to upload
    let removePhoto = false;
    const prev = el('div', { class: 'pa big' });
    const drawPrev = () => {
      clear(prev);
      const url = pending ? pending.preview : (!removePhoto && d.photoUrl);
      prev.classList.toggle('ini', !url);
      if (url) prev.append(el('img', { src: url, alt: '' })); else prev.append(initialsOf(name.value || '?'));
    };
    name.addEventListener('input', drawPrev);
    const pf = el('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'pm-file' });
    const pstat = el('div', { class: 'small muted', role: 'status' });
    pf.addEventListener('change', async () => {
      const fl = pf.files[0];
      if (!fl) return;
      pstat.textContent = 'Preparing photo…';
      try { pending = await Uploader.resize(fl, { max: 600, thumb: 300, square: true }); removePhoto = false; pstat.textContent = 'Photo ready — it uploads when you save.'; } catch (e) { pstat.textContent = e.message; }
      pf.value = '';
      drawPrev();
    });
    const rmp = btn('Remove photo', () => { pending = null; removePhoto = true; drawPrev(); pstat.textContent = 'Photo will be removed when you save.'; }, 'btn-link danger');
    drawPrev();
    const body = el('div', null,
      el('div', { class: 'pm-photo-row' }, prev, el('div', { class: 'pm-photo-acts' },
        el('label', { for: 'pm-file', class: 'btn btn-sm', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pf.click(); } } }, 'Choose photo'),
        d.photoUrl ? rmp : null, pstat)), pf,
      field('Name', name),
      field('Role', role), chips,
      el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Side'), seg),
      field('Short bio', bio));
    modal(isNew ? 'Add to the wedding party' : 'Edit member', body, (close) => [
      btn('Cancel', close, 'btn btn-ghost btn-sm'),
      btn(isNew ? 'Add' : 'Save', async (e) => {
        const b = e.currentTarget;
        busy(b, true, 'Saving…');
        try {
          const json = { name: name.value, role: role.value, bio: bio.value, side };
          let id = d.id;
          if (isNew) id = (await aapi('/api/admin/party', { method: 'POST', json })).id;
          else await aapi(`/api/admin/party/${id}`, { method: 'PUT', json });
          if (pending) await Uploader.send(`/api/admin/party/${id}/photo`, pending, {});
          else if (removePhoto && d.photoUrl) await aapi(`/api/admin/party/${id}/photo`, { method: 'DELETE' });
          close();
          toast(isNew ? 'Added' : 'Saved');
          renderParty();
        } catch (ex) { toast(ex.message); busy(b, false); }
      }),
    ]);
  }

  // ---------- registry ----------
  async function renderRegistry() {
    const c = S.content = (await aapi('/api/admin/content')).content;
    const list = (c.registry || []).map((x) => ({ ...x }));
    const v = clear(view());
    v.append(head('Registry', el('a', { class: 'btn btn-ghost btn-sm', href: '/#registry', target: '_blank', rel: 'noopener' }, 'View on site ↗')));
    const mark = () => setDirty(true, save);
    const box = el('div', { class: 'rep' });
    function draw() {
      clear(box);
      if (!list.length) box.append(el('div', { class: 'empty-state' }, 'No registries yet. Guests see "Registry coming soon".'));
      list.forEach((it, i) => {
        const n = input('text', it.name, { maxlength: 100, placeholder: 'e.g. Amazon, Target, Crate & Barrel' });
        const u = input('url', it.url, { maxlength: 1000, placeholder: 'https://…', inputmode: 'url' });
        const no = input('text', it.note, { maxlength: 300, placeholder: 'Optional note' });
        n.oninput = () => { it.name = n.value; mark(); };
        u.oninput = () => { it.url = u.value.trim(); mark(); };
        no.oninput = () => { it.note = no.value; mark(); };
        box.append(el('div', { class: 'rep-item' }, field('Store name', n), field('Registry link', u), field('Note', no),
          el('div', { class: 'rep-acts' },
            it.url && /^https?:\/\//i.test(it.url) ? el('a', { class: 'btn-link', href: it.url, target: '_blank', rel: 'noopener noreferrer' }, 'Test link ↗') : null,
            repActs(list, i, draw, mark))));
      });
    }
    draw();
    v.append(panel('Registry links', 'Each one shows as a card with a "View registry" button that opens in a new tab.', box,
      btn('+ Add registry', () => { list.push({ name: '', url: '', note: '' }); draw(); mark(); }, 'btn-link')));
    v.append(btn('Save registry', () => save(), 'btn btn-block'));
    async function save() {
      const sb = $('savebar-btn');
      busy(sb, true, 'Saving…');
      try {
        const out = await aapi('/api/admin/content', { method: 'PUT', json: { registry: list } });
        S.content = out.content;
        setDirty(false);
        toast('Registry saved');
      } catch (e) { toast(e.message); } finally { busy(sb, false); }
    }
  }

  // ---------- App icon (home-screen icon + favicons; saves right away) ----------
  // Source: Cover photo / Album photo / Monogram. Preview = the real generated PNGs (iPhone tile, Android circle,
  // browser tab). Photo icons: tap the photo to set the focal point, Zoom slider, "Smart crop" resets to automatic.
  function appIconPanel(register) {
    let d = null;
    const status = el('div', { class: 'small muted', role: 'status' });
    const srcSel = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'App icon source' });
    const srcBtns = [['cover', 'Cover photo'], ['album', 'Album photo'], ['monogram', 'Monogram']].map(([val, label]) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': 'false', 'data-val': val,
      onclick: async () => {
        if (!d || d.config.source === val) return;
        if (val === 'album' && !d.config.hasAlbumPhoto) { pickPhoto(); return; }
        await put({ source: val });
      },
    }, label));
    srcSel.append(...srcBtns);
    const pickBtn = btn('Choose from album', () => pickPhoto(), 'btn btn-ghost btn-sm');
    const srcHint = el('div', { class: 'hint' });

    // Previews
    const tileImg = el('img', { class: 'ai-tile', alt: 'Home-screen icon preview', width: 60, height: 60 });
    const tileLbl = el('span', { class: 'ai-lbl' });
    const maskImg = el('img', { class: 'ai-mask', alt: 'Android icon preview', width: 60, height: 60 });
    const maskLbl = el('span', { class: 'ai-lbl' });
    const favImg = el('img', { class: 'ai-fav', alt: '', width: 16, height: 16 });
    const tabTxt = el('span', { class: 'ai-tabt' });
    const phone = el('div', { class: 'ai-phone' },
      el('div', { class: 'ai-app' }, tileImg, tileLbl, el('span', { class: 'ai-cap' }, 'iPhone')),
      el('div', { class: 'ai-app' }, maskImg, maskLbl, el('span', { class: 'ai-cap' }, 'Android')));
    const tab = el('div', { class: 'ai-browser', 'aria-label': 'Browser tab preview' },
      el('div', { class: 'ai-tab' }, favImg, tabTxt, el('span', { class: 'ai-x', 'aria-hidden': 'true' }, '×')),
      el('div', { class: 'ai-bar' }));

    const initials = toggle('Add initials', 'Small initials in a soft white band at the bottom of the photo icon.', false, (on, cb) => {
      put({ initials: on }).then((ok) => { if (!ok) cb.checked = !on; });
    });
    const initCb = initials.querySelector('input');

    // Focus (photo icons)
    const fimg = el('img', { alt: 'Icon photo — tap to set the center of the icon', draggable: 'false' });
    const frame = el('div', { class: 'ai-frame', 'aria-hidden': 'true' });
    const fbox = el('div', { class: 'ai-focus', 'data-no-ptr': '' }, fimg, frame);
    fbox.addEventListener('click', (e) => {
      if (!d || !d.src) return;
      const r = fimg.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      // Move the frame right away so the tap feels instant; the server's crop replaces it when it answers.
      const w = d.crop ? d.crop.w : 0, h = d.crop ? d.crop.h : 0;
      frame.style.left = (Math.min(1 - w, Math.max(0, x - w / 2)) * 100) + '%';
      frame.style.top = (Math.min(1 - h, Math.max(0, y - h / 2)) * 100) + '%';
      put({ crop: { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, zoom: zoomVal() } });
    });
    const zpct = el('output', { class: 'wm-pct' }, '1.0×');
    const zoom = el('input', { type: 'range', min: 10, max: 30, step: 1, value: 10, 'aria-label': 'Icon zoom', class: 'range' });
    const zoomVal = () => Number(zoom.value) / 10;
    let zTimer = null;
    zoom.addEventListener('input', () => {
      zpct.textContent = zoomVal().toFixed(1) + '×';
      clearTimeout(zTimer);
      zTimer = setTimeout(() => {
        if (!d || !d.crop) return;
        // Keep the current center; only the size of the square changes.
        // Prefer the saved focus point: the drawn rect is clamped to the photo, so its center can differ (a tap
        // near the edge at 1× would otherwise be lost when zooming in).
        const fp = d.config.crop;
        const cx = fp ? fp.x : d.crop.x + d.crop.w / 2, cy = fp ? fp.y : d.crop.y + d.crop.h / 2;
        put({ crop: { x: Math.round(cx * 1000) / 1000, y: Math.round(cy * 1000) / 1000, zoom: zoomVal() } });
      }, 400);
    });
    const autoBtn = btn('Smart crop', () => put({ crop: null }), 'btn btn-ghost btn-sm');
    const cropBox = el('div', { class: 'ai-crop' },
      el('div', { class: 'flabel' }, 'Icon focus'),
      el('div', { class: 'hint' }, 'Tap the photo where the icon should be centered. The square shows what the icon shows.'),
      fbox,
      el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Zoom ', zpct), zoom),
      el('div', { class: 'ai-crop-acts' }, autoBtn, el('span', { class: 'small muted ai-auto' })));

    const body = el('div', { class: 'ai-wrap' },
      el('div', { class: 'field' }, el('div', { class: 'flabel' }, 'Icon made from'), srcSel, srcHint,
        el('div', { style: 'margin-top:8px' }, pickBtn)),
      el('div', { class: 'ai-prevs' }, phone, tab),
      initials, cropBox,
      el('p', { class: 'hint' }, 'Phones keep the icon they saved. To see a new icon on a phone: delete the home-screen shortcut, open the site in Safari / Chrome, then Share → Add to Home Screen again.'),
      status);

    function draw() {
      if (!d) return;
      const cfg = d.config;
      srcBtns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.val === cfg.source)));
      const photo = d.drawnFrom === 'photo';
      srcHint.textContent = d.error ? d.error
        : cfg.source === 'cover' && !d.hasCover ? 'No cover photo yet — the monogram is showing until you add one.'
          : cfg.source === 'cover' ? 'Uses the cover (hero) photo — changes by itself when the cover photo changes.'
            : cfg.source === 'album' ? 'Uses the photo you picked from the album.'
              : 'The couple\u2019s initials in the wedding colors.';
      pickBtn.textContent = cfg.hasAlbumPhoto ? 'Choose a different album photo' : 'Choose from album';
      tileImg.src = d.urls['apple-touch-icon.png'];
      maskImg.src = d.urls['icon-maskable-512.png'];
      favImg.src = d.urls['favicon-32.png'];
      tileLbl.textContent = d.appTitle; maskLbl.textContent = d.appTitle;
      tabTxt.textContent = d.tabTitle;
      initials.classList.toggle('hidden', !photo);
      initCb.checked = !!cfg.initials;
      cropBox.classList.toggle('hidden', !photo || !d.src);
      if (photo && d.src) {
        if (fimg.getAttribute('src') !== d.sourceUrl) fimg.src = d.sourceUrl;
        fbox.style.aspectRatio = d.src.w + ' / ' + d.src.h;
        frame.style.left = (d.crop.x * 100) + '%'; frame.style.top = (d.crop.y * 100) + '%';
        frame.style.width = (d.crop.w * 100) + '%'; frame.style.height = (d.crop.h * 100) + '%';
        const z = cfg.crop ? cfg.crop.zoom : 1;
        zoom.value = String(Math.round(z * 10)); zpct.textContent = z.toFixed(1) + '×';
        autoBtn.disabled = !cfg.crop;
        cropBox.querySelector('.ai-auto').textContent = cfg.crop ? 'Your focus point' : 'Smart crop (automatic)';
      }
      // The admin page's own tab icon follows along.
      document.querySelectorAll('link[rel="icon"][sizes="32x32"]').forEach((l) => { l.href = d.urls['favicon-32.png']; });
      document.querySelectorAll('link[rel="icon"][sizes="16x16"]').forEach((l) => { l.href = d.urls['favicon-16.png']; });
    }
    async function load() {
      try { d = await aapi('/api/admin/app-icon'); draw(); } catch (e) { status.textContent = e.message; }
    }
    let seq = 0;
    async function put(json) {
      const my = ++seq;
      status.textContent = 'Making the icon…';
      try {
        const out = await aapi('/api/admin/app-icon', { method: 'PUT', json });
        if (my !== seq) return true;
        d = out; draw(); status.textContent = 'Saved — the icon is updated.';
        return true;
      } catch (e) {
        if (my === seq) { status.textContent = e.message; draw(); }
        return false;
      }
    }
    async function pickPhoto() {
      const out = await pickFromAlbum('icon');
      if (!out) return;
      d = out; draw(); status.textContent = 'Saved — the icon is updated.';
    }
    register(load);
    load();
    return panel('App icon', 'The icon on phones\u2019 home screens and in browser tabs. Saves right away.', body);
  }

  // ---------- photos ----------
  // ---------- choose a cover / background photo from the album ----------
  const USE_AS = {
    icon: { url: '/api/admin/app-icon/from-photo', title: 'Choose a photo for the app icon', act: 'Use for app icon', done: 'App icon updated' },
    hero: { url: '/api/admin/hero/from-photo', title: 'Choose a cover photo', act: 'Use as cover photo', done: 'Cover photo updated' },
    watermark: { url: '/api/admin/watermark/from-photo', title: 'Choose a background photo', act: 'Use as background', done: 'Background photo updated' },
  };
  async function usePhotoAs(kind, id) {
    const out = await aapi(USE_AS[kind].url, { method: 'POST', json: { photoId: id } });
    toast(USE_AS[kind].done);
    return out;
  }
  // Opens a sheet: album thumbnails (paged) → tap one → preview → confirm. Resolves with the server reply, or null.
  function pickFromAlbum(kind) {
    const cfg = USE_AS[kind];
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const body = el('div', { class: 'picker' });
      const grid = el('div', { class: 'pk-grid' });
      const moreBtn = btn('Load more photos', () => loadPage(), 'btn btn-ghost btn-sm btn-block hidden');
      const listView = el('div', null, el('p', { class: 'sub' }, 'Tap a photo to preview it. Hidden photos can be used too.'), grid, moreBtn);
      const pv = el('div', { class: 'hidden' });
      body.append(listView, pv);
      let before = null;
      async function loadPage() {
        busy(moreBtn, true, 'Loading…');
        try {
          const d = await aapi('/api/admin/photos?limit=24' + (before ? '&before=' + before : ''));
          if (!d.photos.length && !before) grid.replaceWith(el('div', { class: 'empty-state' }, 'No photos in the album yet. Add some on the Photos tab.'));
          d.photos.forEach((p) => grid.append(el('button', { type: 'button', class: 'pk-item' + (p.approved ? '' : ' off'), 'aria-label': 'Preview photo' + (p.caption ? ': ' + p.caption : ''), onclick: () => preview(p) },
            squareImg(p, [[560, 180]], 32, ''), p.approved ? null : el('span', { class: 'pk-tag' }, 'Hidden'))));
          if (d.photos.length) before = d.photos[d.photos.length - 1].id;
          busy(moreBtn, false);
          moreBtn.classList.toggle('hidden', !d.more);
        } catch (e) { busy(moreBtn, false); toast(e.message); }
      }
      function preview(p) {
        const y = box ? box.scrollTop : 0;
        const use = btn(cfg.act, async () => {
          busy(use, true, 'Saving…');
          try { const out = await usePhotoAs(kind, p.id); finish(out); close(); } catch (e) { busy(use, false); toast(e.message); }
        }, 'btn btn-sm');
        clear(pv).append(
          el('div', { class: kind === 'hero' ? 'pk-prev hero' : 'pk-prev' }, el('img', { src: W.photoUrl(p, 'full'), alt: p.caption || 'Selected photo' })),
          el('p', { class: 'small muted' + (p.caption ? '' : ' hidden') }, p.caption || ''), // DOM append(null) would print "null"
          el('div', { class: 'pk-acts' }, btn('All photos', () => { pv.classList.add('hidden'); listView.classList.remove('hidden'); if (box) box.scrollTop = y; }, 'btn btn-ghost btn-sm'), use));
        listView.classList.add('hidden');
        pv.classList.remove('hidden');
        if (box) box.scrollTop = 0;
      }
      const closeM = modal(cfg.title, body, (c) => [btn('Cancel', c, 'btn btn-ghost btn-sm')]);
      const bg = document.querySelector('.modal-bg:last-of-type');
      const box = bg && bg.querySelector('.modal');
      if (box) box.classList.add('modal-wide');
      // modal() tries to focus the first button, which here is the still-hidden "Load more" — so focus Cancel,
      // or Escape (handled on the dialog) wouldn't close the picker.
      const cancelBtn = box && box.querySelector('.m-acts button');
      if (cancelBtn) cancelBtn.focus();
      // resolve null when closed any other way (Cancel, backdrop, Escape)
      const mo = new MutationObserver(() => { if (bg && !bg.isConnected) { mo.disconnect(); finish(null); } });
      mo.observe(document.body, { childList: true });
      function close() { closeM(); }
      loadPage();
    });
  }

  // Square, object-fit: cover tile (album picker, Photos tab): a landscape photo is drawn wider than the box, so
  // the srcset slot width is the box × aspect ratio. bp = [[minWidth, box px or calc()], …], phoneVw = box on phones.
  function squareImg(p, bp, phoneVw, alt) {
    const f = p.width && p.height ? Math.max(1, p.width / p.height) : 1;
    const slot = (v) => (typeof v === 'number' ? `${Math.round(v * f)}px` : `calc(${v.slice(5, -1)} * ${f.toFixed(3)})`);
    const sizes = bp.map(([mw, v]) => `(min-width: ${mw}px) ${slot(v)}`).concat(`${Math.round(phoneVw * f)}vw`).join(', ');
    return W.photoImg(p, sizes, alt);
  }

  async function photosList(b, mode) {
    const { photos } = await aapi('/api/admin/photos');
    const shown = photos.filter((p) => (mode === 'pending' ? !p.approved : mode === 'live' ? p.approved : true));
    clear(b);
    b.append(el('div', { class: 'count-line' }, `${shown.length} photo${shown.length === 1 ? '' : 's'}${mode === 'all' ? ` · ${photos.filter((p) => !p.approved).length} hidden or waiting` : ''}`));
    if (!shown.length) { b.append(el('div', { class: 'empty-state' }, 'No photos here.')); return; }
    const g = el('div', { class: 'pgrid' });
    shown.forEach((p) => {
      const card = el('div', { class: 'pcard' + (p.approved ? '' : ' off') },
        el('a', { class: 'im', href: W.photoUrl(p, 'full'), target: '_blank', rel: 'noopener', 'aria-label': 'Open full photo' }, squareImg(p, [[960, 265], [620, 'calc((100vw - 44px) / 3)']], 48, p.caption || 'Photo')),
        el('div', { class: 'meta' }, el('div', null, p.approved ? pill('Showing', 'yes') : pill('Hidden', 'gold')), el('div', { class: 'c' }, p.uploader ? `By ${p.uploader}` : 'Guest'), p.caption ? el('div', { class: 'c' }, p.caption) : null),
        el('div', { class: 'acts' },
          el('button', { type: 'button', class: 'ok', onclick: async () => { try { await aapi('/api/admin/photos/' + p.id, { method: 'PUT', json: { approved: !p.approved } }); toast(p.approved ? 'Hidden from album' : 'Approved'); photosList(b, mode); } catch (e) { toast(e.message); } } }, p.approved ? 'Hide' : 'Approve'),
          el('button', { type: 'button', class: 'del', onclick: async () => { if (!confirm('Delete this photo permanently?')) return; try { await aapi('/api/admin/photos/' + p.id, { method: 'DELETE' }); toast('Photo deleted'); photosList(b, mode); } catch (e) { toast(e.message); } } }, 'Delete'),
          el('button', { type: 'button', class: 'use', onclick: async (e) => { if (!confirm('Use this photo as the cover (hero) photo? It replaces the current one.')) return; const bt = e.currentTarget; busy(bt, true, 'Saving…'); try { await usePhotoAs('hero', p.id); } catch (er) { toast(er.message); } busy(bt, false); } }, 'Set as cover'),
          el('button', { type: 'button', class: 'use', onclick: async (e) => { if (!confirm('Use this photo as the faint background photo? It replaces the current one.')) return; const bt = e.currentTarget; busy(bt, true, 'Saving…'); try { await usePhotoAs('watermark', p.id); } catch (er) { toast(er.message); } busy(bt, false); } }, 'Set as background')));
      g.append(card);
    });
    b.append(g);
  }

  async function renderPhotos() {
    const c = S.content = (await aapi('/api/admin/content')).content;
    const v = clear(view());
    const file = el('input', { type: 'file', accept: 'image/*', multiple: true, class: 'sr-only', id: 'adm-files' });
    const status = el('div', { class: 'small muted', style: 'margin:6px 2px' });
    const out = el('div');
    const sel = el('select', { 'aria-label': 'Show photos' }, el('option', { value: 'all' }, 'All photos'), el('option', { value: 'pending' }, 'Hidden / waiting'), el('option', { value: 'live' }, 'Showing'));
    file.addEventListener('change', async () => {
      const files = [...file.files];
      let n = 0;
      for (const fl of files) {
        status.textContent = `Uploading ${n + 1} of ${files.length}…`;
        try { const r = await Uploader.resize(fl); await Uploader.send('/api/admin/photos', r, { name: '', caption: '' }); n++; } catch (e) { toast(e.message); }
      }
      status.textContent = `${n} photo${n === 1 ? '' : 's'} added.`;
      file.value = '';
      photosList(out, sel.value);
    });
    v.append(head('Photos', el('label', { for: 'adm-files', class: 'btn btn-sm', tabindex: '0' }, '+ Add photos'), el('a', { class: 'btn btn-ghost btn-sm', href: '/photos', target: '_blank', rel: 'noopener' }, 'View album ↗')), file, status);
    v.append(panel(null, null, toggle('Approve photos before they show', 'When on, guest uploads stay hidden until you approve them here.', c.photosRequireApproval, async (on, cb) => {
      try { await aapi('/api/admin/content', { method: 'PUT', json: { photosRequireApproval: on } }); toast(on ? 'New photos will wait for approval' : 'New photos show right away'); } catch (e) { cb.checked = !on; toast(e.message); }
    })));
    v.append(el('div', { class: 'field' }, sel), out);
    sel.addEventListener('change', () => photosList(out, sel.value));
    await photosList(out, 'all');
  }

  // ---------- settings ----------
  // ---------- QR code ----------
  async function qrScansList(b) {
    b.append(loading());
    const d = await aapi('/api/admin/qr/scans');
    clear(b);
    b.append(el('div', { class: 'count-line' }, `${d.total} scan${d.total === 1 ? '' : 's'} in all`),
      el('p', { class: 'muted small' }, 'Each phone counts once per 6 hours. Days are in the wedding\'s time zone.'));
    if (!d.days.length) { b.append(el('div', { class: 'empty-state' }, 'No scans yet. Print the sign or put the code on your invitations.')); return; }
    const list = el('div', { class: 'qr-days' });
    d.days.forEach((day) => list.append(el('div', { class: 'qr-day' },
      el('div', { class: 'qr-day-top' }, el('span', { class: 'qr-day-d' }, W.fmtDay(day.day, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })),
        el('span', { class: 'qr-day-n' }, String(day.total))),
      el('div', { class: 'qr-day-sub' }, Object.keys(day.byTarget).map((k) => `${d.labels[k] || k}: ${day.byTarget[k]}`).join(' · ')))));
    b.append(list);
  }

  async function renderQr() {
    const d = await aapi('/api/admin/qr');
    const v = clear(view());
    v.append(head('QR Code'));
    const st = { target: localStorage.getItem('qr-target') || 'rsvp', mono: localStorage.getItem('qr-mono') !== '0' };
    if (!d.targets.some((t) => t.key === st.target)) st.target = 'rsvp';
    const qs = () => `target=${st.target}${st.mono ? '&mono=1' : ''}`;
    const cur = () => d.targets.find((t) => t.key === st.target);

    const img = el('img', { class: 'qr-img', alt: 'QR code', width: '320', height: '320' });
    const linkTxt = el('span', { class: 'code' });
    const dlPng = el('a', { class: 'btn btn-sm' }, 'Download PNG');
    const dlSvg = el('a', { class: 'btn btn-ghost btn-sm' }, 'Download SVG');
    const sign = el('a', { class: 'btn btn-sm', target: '_blank', rel: 'noopener' }, 'Print sign');
    const sign4 = el('a', { class: 'btn btn-ghost btn-sm', target: '_blank', rel: 'noopener' }, 'Print 4 per page');
    function draw() {
      img.src = '/api/admin/qr.svg?' + qs();
      img.alt = 'QR code for ' + cur().short;
      linkTxt.textContent = cur().url;
      dlPng.href = '/api/admin/qr.png?' + qs() + '&download=1';
      dlSvg.href = '/api/admin/qr.svg?' + qs() + '&download=1';
      sign.href = '/admin/qr-sign?' + qs() + '&layout=5x7';
      sign4.href = '/admin/qr-sign?' + qs() + '&layout=4up';
      opts.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.k === st.target)));
    }
    const opts = el('div', { class: 'qr-targets', role: 'group', 'aria-label': 'Where the code goes' });
    const hints = { rsvp: 'Guests RSVP and can tick the box for text updates', home: 'The main wedding page', photos: 'Guests add their photos to the album' };
    d.targets.forEach((t) => opts.append(el('button', { type: 'button', class: 'qr-target', 'data-k': t.key, onclick: () => { st.target = t.key; localStorage.setItem('qr-target', t.key); draw(); } },
      el('b', null, t.key === 'rsvp' ? 'RSVP & texts' : t.label), el('span', null, hints[t.key] || ''))));

    v.append(panel('Where the code goes', 'Guests scan it with their phone camera. RSVP & texts is best for invitations and table signs.', opts,
      el('div', { style: 'margin-top:14px' }, toggle('Monogram in the middle', d.initials ? `Your initials (${d.initials}) in a small circle — the code still scans.` : 'Your initials in a small circle.', st.mono,
        (on) => { st.mono = on; localStorage.setItem('qr-mono', on ? '1' : '0'); draw(); }))));

    v.append(panel('Your QR code', d.color === '#000000' ? 'Drawn in black — your main wedding color is too light to scan reliably.' : 'Drawn in your main wedding color.',
      el('div', { class: 'qr-preview' }, img),
      el('div', { class: 'copyrow' }, linkTxt, btn('Copy link', async () => toast((await W.copyText(cur().url)) ? 'Copied' : 'Copy failed'), 'btn-link')),
      el('div', { class: 'qr-acts' }, dlPng, dlSvg, sign, sign4),
      el('p', { class: 'muted small', style: 'margin-top:10px' }, 'The sign is a 5×7 table card in your colors (with your flowers, if chosen). It also has 4×6 and 4-per-Letter-page sizes.')));

    v.append(panel('Scans', null, el('div', { class: 'tiles' },
      el('button', { type: 'button', class: 'tile', onclick: () => drill('QR scans', (b) => qrScansList(b)) },
        el('div', { class: 'k' }, 'QR scans'), el('div', { class: 'v' }, String(d.scans)), el('div', { class: 's' }, 'Tap to see by day')))));
    draw();
  }

  async function renderSettings() {
    const s = await aapi('/api/admin/settings');
    const v = clear(view());
    v.append(head('Settings'));
    const envs = el('div', { class: 'envs' });
    s.env.forEach((e) => envs.append(el('div', { class: 'env' }, el('span', { class: 'code' }, e.name), e.set ? pill('Set', 'yes') : pill('Not set', e.name === 'ADMIN_PIN' ? 'red' : 'no'), el('div', { class: 'note' }, e.note))));
    v.append(panel('Environment variables', 'These live in Render (never shown here). Values are hidden for safety.', envs));

    v.append(panel('Change the admin PIN', null,
      el('ol', { class: 'steps' },
        el('li', null, 'Open ', el('a', { href: 'https://dashboard.render.com', target: '_blank', rel: 'noopener' }, 'dashboard.render.com'), ' and click this wedding web service.'),
        el('li', null, 'Go to Environment → Add or edit the variable named ', el('span', { class: 'code' }, 'ADMIN_PIN'), '.'),
        el('li', null, 'Enter the new PIN (numbers are easiest on phones) and Save. Render redeploys automatically.'),
        el('li', null, 'Changing the PIN signs everyone out of admin.')),
      s.pinIsDefault ? el('div', { class: 'banner warn' }, 'The default PIN 2026 is in use right now — please change it.') : null));

    const hook = el('div', { class: 'copyrow' }, el('span', { class: 'code' }, s.webhookUrl), btn('Copy', async () => toast((await W.copyText(s.webhookUrl)) ? 'Copied' : 'Copy failed'), 'btn-link'));
    v.append(panel('Text messages', s.texting ? 'Automatic texting is connected through Twilio.' : 'Texting isn\'t connected yet — you can still send updates from your own phone using the "Send it from your phone" helper.',
      el('div', { class: 'pills', style: 'margin:0 0 12px' }, s.texting ? pill('Connected', 'yes') : pill('Not connected', 'gold')),
      el('p', { class: 'small' }, 'To turn on automatic texts, add these in Render → Environment:'),
      el('ol', { class: 'steps small' },
        el('li', null, el('span', { class: 'code' }, 'TWILIO_ACCOUNT_SID'), ' — from your Twilio console'),
        el('li', null, el('span', { class: 'code' }, 'TWILIO_AUTH_TOKEN'), ' — from your Twilio console'),
        el('li', null, el('span', { class: 'code' }, 'TWILIO_FROM_NUMBER'), ' — your Twilio number, like +19565551234'),
        el('li', null, 'Optional: ', el('span', { class: 'code' }, 'PUBLIC_URL'), ' — the site link put in texts, e.g. https://your-site.onrender.com')),
      el('p', { class: 'small', style: 'margin-top:12px' }, 'Then, in Twilio, set the number\'s "A message comes in" webhook to this URL (so STOP replies are recorded):'), hook));

    if (s.importFile) {
      const im = s.importStatus || {};
      const log = el('div', { class: 'implog' });
      (im.log || []).slice(-40).forEach((line) => log.append(el('div', null, line)));
      const stateText = im.state === 'running' ? `Running… ${im.done || 0}/${im.total || 0}` : im.state === 'done'
        ? `Finished ${im.finishedAt ? fmtShort(im.finishedAt) : ''} — ${im.ok || 0} added, ${im.skipped || 0} already there, ${im.failed || 0} failed` : 'Not run yet';
      v.append(panel('Import from the couple\'s old site', null,
        el('p', { class: 'small' }, 'Source file: ', el('span', { class: 'code' }, s.importFile)),
        el('div', { class: 'pills', style: 'margin:0 0 12px' }, pill(stateText, (im.state === 'done' ? (im.failed ? 'gold' : 'yes') : 'no') + ' wrap')),
        (im.log || []).length ? log : null,
        el('div', { style: 'margin-top:12px' }, btn('Run import again', async (e) => {
          const b = e.currentTarget;
          if (!confirm('Run the import again? Anything already imported is skipped.')) return;
          busy(b, true, 'Starting…');
          try { await aapi('/api/admin/import/run', { method: 'POST', json: {} }); toast('Import started — check back in a minute'); setTimeout(() => { if (S.tab === 'settings') renderSettings(); }, 3000); } catch (ex) { toast(ex.message); busy(b, false); }
        }, 'btn btn-ghost btn-sm'))));
    }

    if (s.floralsFile) {
      const fs2 = s.floralsStatus || {};
      const flog = el('div', { class: 'implog' });
      (fs2.log || []).slice(-40).forEach((line) => flog.append(el('div', null, line)));
      const ftext = fs2.state === 'running' ? 'Running…' : fs2.state === 'done'
        ? `Finished ${fs2.finishedAt ? fmtShort(fs2.finishedAt) : ''} — ${fs2.ok || 0} added/updated, ${fs2.skipped || 0} already there, ${fs2.failed || 0} failed` : 'Not run yet';
      v.append(panel('Import watercolor flowers', null,
        el('p', { class: 'small' }, 'Source file: ', el('span', { class: 'code' }, s.floralsFile)),
        el('div', { class: 'pills', style: 'margin:0 0 12px' }, pill(ftext, (fs2.state === 'done' ? (fs2.failed ? 'gold' : 'yes') : 'no') + ' wrap')),
        (fs2.log || []).length ? flog : null,
        el('div', { style: 'margin-top:12px' }, btn('Import flowers again', async (e) => {
          const b = e.currentTarget;
          if (!confirm('Run the flowers import again? Sets already imported from the same links are skipped.')) return;
          busy(b, true, 'Starting…');
          try { await aapi('/api/admin/florals/import/run', { method: 'POST', json: {} }); toast('Flowers import started'); setTimeout(() => { if (S.tab === 'settings') renderSettings(); }, 3000); } catch (ex) { toast(ex.message); busy(b, false); }
        }, 'btn btn-ghost btn-sm'))));
    }

    // Home-screen app popup (install.js) + install the admin itself + text the invite.
    const c = (await aapi('/api/admin/content')).content;
    const inst = window.Install;
    const installBtn = btn('Install admin app', () => {
      const r = inst ? inst.adminInstall() : 'unsupported';
      if (r === 'installed') toast('The admin is already on this home screen');
      else if (r === 'unsupported') toast('Open your browser menu and choose "Install app" or "Add to Home Screen"');
    }, 'btn btn-ghost btn-sm');
    v.append(panel('Home-screen app & sharing', null,
      toggle('Show \u2018Add to home screen\u2019 popup to guests', 'A small popup on the home, RSVP and photo pages that helps guests add the wedding app to their phone (once per visit; "Not now" hides it for 3 days).',
        c.installPrompt !== false, async (on, cb) => {
          try { const out = await aapi('/api/admin/content', { method: 'PUT', json: { installPrompt: on } }); if (out && out.content) S.content = out.content; toast(on ? 'Guests will see the popup' : 'Popup turned off'); } catch (e) { cb.checked = !on; toast(e.message); }
        }),
      el('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;margin-top:14px' }, installBtn,
        inst ? btn('Share by text', () => inst.share(), 'btn btn-ghost btn-sm share-btn') : null),
      el('p', { class: 'small muted', style: 'margin-top:10px' }, 'Share by text sends the invite from Site Content → Share by text. It links to the RSVP page; nobody is signed up for texts unless they tick the box there themselves.')));

    v.append(panel('Your site', null,
      el('div', { class: 'copyrow' }, el('span', { class: 'code' }, s.siteUrl), btn('Copy link', async () => toast((await W.copyText(s.siteUrl)) ? 'Copied' : 'Copy failed'), 'btn-link')),
      el('div', { style: 'margin-top:16px' }, btn('Sign out', async () => { await api('/api/admin/logout', { method: 'POST' }).catch(() => {}); showLogin(); }, 'btn btn-ghost btn-sm'))));
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
