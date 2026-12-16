(function () {
  'use strict';
  const { el, clear, api, toast } = W;
  const $ = (id) => document.getElementById(id);

  const TABS = [
    ['dash', 'Dashboard'], ['guests', 'Guests'], ['updates', 'Updates & Texts'], ['content', 'Site Content'],
    ['registry', 'Registry'], ['photos', 'Photos'], ['settings', 'Settings'],
  ];
  const TZS = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles',
    'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico', 'America/Mexico_City', 'America/Monterrey'];

  const S = { tab: 'dash', summary: null, rsvps: null, content: null, dirty: false, saveFn: null, pollTimer: null };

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
    if (S.booted) { go(S.tab, true); return; }
    S.booted = true;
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
    S.tab = tab;
    if (!fromHash) history.replaceState(null, '', '#' + tab);
    document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.id === 'tab-' + tab)));
    const v = clear(view());
    v.append(loading());
    window.scrollTo(0, 0);
    ({ dash: renderDash, guests: renderGuests, updates: renderUpdates, content: renderContent, registry: renderRegistry, photos: renderPhotos, settings: renderSettings })[tab]()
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
      tile('Updates posted', s.updates, 'News on the site', () => drill('Updates posted', (b) => updatesList(b)))));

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
        el('div', { class: 'small muted' }, fmtShort(batch.created_at) + (batch.kind === 'blast' ? ' · Text-only message' : ' · Site update')),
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
      field('Hashtag', inp('hashtag', 'text', { maxlength: 60, placeholder: '#ArleneSaysIDo' }))));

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
    const prev = el('div', { class: 'hero-prev' });
    const setPrev = (url) => { prev.style.backgroundImage = url ? `url("${url}")` : ''; prev.textContent = url ? '' : 'No photo — an elegant monogram is shown instead'; };
    setPrev(c.heroUrl);
    const file = el('input', { type: 'file', accept: 'image/*', class: 'sr-only', id: 'hero-file' });
    const status = el('div', { class: 'small muted' });
    file.addEventListener('change', async () => {
      const fl = file.files[0];
      if (!fl) return;
      status.textContent = 'Preparing photo…';
      try {
        const r = await Uploader.resize(fl, { max: 2400, thumb: 600, quality: 0.85 });
        status.textContent = 'Uploading…';
        const out = await Uploader.send('/api/admin/hero', r, {}, (p) => { status.textContent = `Uploading… ${Math.round(p * 100)}%`; });
        setPrev(out.heroUrl);
        status.textContent = 'Hero photo updated.';
        c.heroUrl = out.heroUrl;
        rm.classList.remove('hidden');
      } catch (e) { status.textContent = e.message; }
      file.value = '';
    });
    const rm = btn('Remove photo', async () => {
      if (!confirm('Remove the hero photo?')) return;
      try { await aapi('/api/admin/hero', { method: 'DELETE' }); setPrev(null); rm.classList.add('hidden'); toast('Hero photo removed'); } catch (e) { toast(e.message); }
    }, 'btn-link danger');
    if (!c.heroUrl) rm.classList.add('hidden');
    v.append(panel('Hero photo', 'The big photo at the top of the site. Landscape photos look best. Saves right away.', prev, file,
      el('div', { class: 'acts', style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, el('label', { for: 'hero-file', class: 'btn btn-sm', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } } }, c.heroUrl ? 'Replace photo' : 'Upload photo'), rm), status));

    v.append(el('div', { style: 'margin-top:10px' }, btn('Save changes', () => save(), 'btn btn-block')));

    async function save() {
      const payload = {};
      ['siteTitle', 'brideName', 'partnerName', 'tagline', 'hashtag', 'weddingDate', 'weddingTime', 'timezone', 'city',
        'ceremonyVenue', 'ceremonyAddress', 'ceremonyTime', 'receptionVenue', 'receptionAddress', 'receptionTime',
        'story', 'dressCode', 'travel', 'rsvpDeadline', 'maxParty'].forEach((k) => { payload[k] = f[k].value; });
      payload.mealOptions = meals.value;
      payload.rsvpForceOpen = force.checked;
      payload.schedule = sched;
      payload.faq = faq;
      const sb = $('savebar-btn');
      busy(sb, true, 'Saving…');
      try {
        const out = await aapi('/api/admin/content', { method: 'PUT', json: payload });
        S.content = out.content;
        setDirty(false);
        $('a-couple').textContent = out.content.couple;
        toast('Saved — the site is updated');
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

  // ---------- photos ----------
  async function photosList(b, mode) {
    const { photos } = await aapi('/api/admin/photos');
    const shown = photos.filter((p) => (mode === 'pending' ? !p.approved : mode === 'live' ? p.approved : true));
    clear(b);
    b.append(el('div', { class: 'count-line' }, `${shown.length} photo${shown.length === 1 ? '' : 's'}${mode === 'all' ? ` · ${photos.filter((p) => !p.approved).length} hidden or waiting` : ''}`));
    if (!shown.length) { b.append(el('div', { class: 'empty-state' }, 'No photos here.')); return; }
    const g = el('div', { class: 'pgrid' });
    shown.forEach((p) => {
      const card = el('div', { class: 'pcard' + (p.approved ? '' : ' off') },
        el('a', { class: 'im', href: `/photo/${p.id}/full`, target: '_blank', rel: 'noopener', 'aria-label': 'Open full photo' }, el('img', { src: `/photo/${p.id}/thumb`, alt: p.caption || 'Photo', loading: 'lazy' })),
        el('div', { class: 'meta' }, el('div', null, p.approved ? pill('Showing', 'yes') : pill('Hidden', 'gold')), el('div', { class: 'c' }, p.uploader ? `By ${p.uploader}` : 'Guest'), p.caption ? el('div', { class: 'c' }, p.caption) : null),
        el('div', { class: 'acts' },
          el('button', { type: 'button', class: 'ok', onclick: async () => { try { await aapi('/api/admin/photos/' + p.id, { method: 'PUT', json: { approved: !p.approved } }); toast(p.approved ? 'Hidden from album' : 'Approved'); photosList(b, mode); } catch (e) { toast(e.message); } } }, p.approved ? 'Hide' : 'Approve'),
          el('button', { type: 'button', class: 'del', onclick: async () => { if (!confirm('Delete this photo permanently?')) return; try { await aapi('/api/admin/photos/' + p.id, { method: 'DELETE' }); toast('Photo deleted'); photosList(b, mode); } catch (e) { toast(e.message); } } }, 'Delete')));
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

    v.append(panel('Your site', null,
      el('div', { class: 'copyrow' }, el('span', { class: 'code' }, s.siteUrl), btn('Copy link', async () => toast((await W.copyText(s.siteUrl)) ? 'Copied' : 'Copy failed'), 'btn-link')),
      el('div', { style: 'margin-top:16px' }, btn('Sign out', async () => { await api('/api/admin/logout', { method: 'POST' }).catch(() => {}); showLogin(); }, 'btn btn-ghost btn-sm'))));
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
