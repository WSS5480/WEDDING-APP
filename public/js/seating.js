// Admin → Seating: seating chart builder + the invited-guest list ("the general list") + reminders.
// Three layouts (Arlene picks; remembered in content.seatingView): A floor plan (drag tables), B two columns
// (tap a name, then a table), C auto-seat. Reorder seating rebuilds from the replies; Lock keeps a party/table put.
// Live: polls /api/admin/seating/version every 12s while the tab is open (paused when the page is hidden).
(function () {
  'use strict';
  window.SeatingTab = function (A) {
    const { el, clear, toast } = W;
    const { aapi, modal, drill, btn, panel, field, input, pill, busy, head, loading, errBox } = A;
    const ua = navigator.userAgent;
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const narrow = () => matchMedia('(max-width: 699px)').matches;
    const POLL_MS = 12000;
    const STAT = {
      yes: { icon: '✓', label: 'Attending', short: 'yes', cls: 'st-yes' },
      no: { icon: '✗', label: 'Can\'t make it', short: 'no', cls: 'st-no' },
      none: { icon: '○', label: 'No response', short: 'waiting', cls: 'st-none' },
    };
    const SIDE = { bride: 'Bride side', groom: 'Groom side', both: 'Both sides', unknown: 'Side not set' };
    const T = { d: null, v: null, timer: null, sel: null, redraw: null, sheet: null, busy: false, keepNR: true, autoMsg: null };

    // ---------- data ----------
    function index(d) {
      d.tById = new Map(d.tables.map((t) => [t.id, t]));
      d.gById = new Map(d.guests.map((g) => [g.id, g]));
      d.tables.forEach((t) => { t.ppl = []; t.used = 0; t.cnt = { yes: 0, no: 0, none: 0 }; });
      const rank = { yes: 0, none: 1, no: 2 };
      d.guests.forEach((g) => g.seats.forEach((s) => {
        const t = d.tById.get(s.tableId);
        if (!t) return;
        t.ppl.push({ g, n: s.seats });
        t.used += s.seats;
        t.cnt[g.status] += s.seats;
      }));
      d.tables.forEach((t) => t.ppl.sort((a, b) => rank[a.g.status] - rank[b.g.status] || a.g.name.localeCompare(b.g.name)));
      d.notSeated = d.guests.filter((g) => g.status !== 'no' && g.need > g.seated);
      d.notAttending = d.guests.filter((g) => g.status === 'no');
      return d;
    }
    async function load() {
      const d = await aapi('/api/admin/seating');
      T.d = index(d);
      T.v = d.v;
      return T.d;
    }
    // What changed between two loads (for the "Updated" flash).
    function diff(a, b) {
      const ids = new Set(), tids = new Set();
      const key = (g) => [g.status, g.coming, g.name, g.side, g.locked, g.remindCount, g.seats.map((s) => s.tableId + ':' + s.seats).join(',')].join('|');
      const old = new Map(a.guests.map((g) => [g.id, g]));
      b.guests.forEach((g) => {
        const o = old.get(g.id);
        if (!o || key(o) !== key(g)) { ids.add(g.id); g.seats.forEach((s) => tids.add(s.tableId)); if (o) o.seats.forEach((s) => tids.add(s.tableId)); }
      });
      const ot = new Map(a.tables.map((t) => [t.id, t]));
      b.tables.forEach((t) => { const o = ot.get(t.id); if (!o || o.name !== t.name || o.capacity !== t.capacity || o.locked !== t.locked || o.x !== t.x || o.y !== t.y) tids.add(t.id); });
      return { ids, tids, n: ids.size + (a.guests.length > b.guests.length ? a.guests.length - b.guests.length : 0) };
    }
    function flash(ch) {
      const nodes = [...ch.ids].flatMap((id) => [...document.querySelectorAll(`[data-gid="${id}"]`)])
        .concat([...ch.tids].flatMap((id) => [...document.querySelectorAll(`[data-tid="${id}"]`)]));
      nodes.forEach((n) => { n.classList.remove('flash'); void n.offsetWidth; n.classList.add('flash'); });
      setTimeout(() => nodes.forEach((n) => n.classList.remove('flash')), 2600);
      const bar = document.getElementById('st-live');
      if (bar) {
        bar.textContent = `Updated · ${ch.n || 1} change${ch.n === 1 ? '' : 's'}`;
        bar.classList.add('show');
        clearTimeout(bar._t);
        bar._t = setTimeout(() => bar.classList.remove('show'), 3000);
      }
    }
    async function refresh(live) {
      const prev = T.d;
      await load();
      if (T.sel && !T.d.gById.has(T.sel)) T.sel = null;
      if (T.redraw) T.redraw();
      if (T.sheet) T.sheet();
      if (live && prev) flash(diff(prev, T.d));
    }
    async function tick() {
      if (document.hidden || T.busy || !T.timer) return;
      try {
        const { v } = await aapi('/api/admin/seating/version');
        if (v !== T.v && !T.busy) await refresh(true);
      } catch { /* offline for a moment: try next time */ }
    }
    function onVis() { if (!document.hidden) tick(); }
    function startPoll() {
      stop();
      T.timer = setInterval(tick, POLL_MS);
      document.addEventListener('visibilitychange', onVis);
    }
    function stop() {
      clearInterval(T.timer);
      T.timer = null;
      document.removeEventListener('visibilitychange', onVis);
      T.redraw = null; T.sheet = null; T.sel = null;
      selBar();
    }
    // Run a change, then reload + redraw. Errors → toast; returns the response (or null).
    async function act(fn, okMsg) {
      T.busy = true;
      try {
        const out = await fn();
        await refresh(false);
        if (okMsg) toast(typeof okMsg === 'function' ? okMsg(out) : okMsg);
        return out;
      } catch (e) {
        toast(e.message);
        try { await refresh(false); } catch { /* ignore */ }
        return null;
      } finally { T.busy = false; }
    }
    const json = (method, body) => ({ method, json: body });

    // ---------- small pieces ----------
    const nm = (g) => (g.locked ? '🔒 ' : '') + g.name;
    function statusPill(g) {
      const s = STAT[g.status];
      const txt = g.status === 'yes' ? `${s.icon} ${s.label} · ${g.coming}` : `${s.icon} ${s.label}`;
      return el('span', { class: 'spill ' + s.cls }, txt);
    }
    function legend() {
      return el('div', { class: 'st-legend', 'aria-label': 'Color key' },
        ...['yes', 'no', 'none'].map((k) => el('span', { class: 'st-key' }, el('i', { class: 'dot s-' + k, 'aria-hidden': 'true' }), el('b', { class: STAT[k].cls + ' ic', 'aria-hidden': 'true' }, STAT[k].icon), STAT[k].label)),
        el('span', { class: 'st-key' }, el('i', { class: 'dot s-empty', 'aria-hidden': 'true' }), 'Empty seat'),
        el('span', { class: 'st-key' }, el('span', { 'aria-hidden': 'true' }, '🔒'), 'Locked (Reorder won\'t move it)'));
    }
    function counts(t) {
      return `${t.cnt.yes} yes · ${t.cnt.no} no · ${t.cnt.none} waiting`;
    }
    function tableLabel(t) {
      return `${t.name}, ${SIDE[t.side]}, ${t.used} of ${t.capacity} seats: ${counts(t)}${t.locked ? ', locked' : ''}`;
    }
    function smsHref(phone, body) { return `sms:${phone}${isIOS ? '&' : '?'}body=${encodeURIComponent(body)}`; }
    function remindText(g) {
      const d = T.d;
      let t = (d.remindMessage || '').trim() || d.remindDefault;
      if (!t.includes('{link}')) t += ' {link}';
      const vars = { name: g.name, couple: d.couple, date: d.dateText, link: g.link };
      return t.replace(/\{(name|couple|date|link)\}/g, (m, k) => vars[k] || '').replace(/[ \t]+([!.,?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
    }
    function tableOf(g) { return g.seats.map((s) => (T.d.tById.get(s.tableId) || {}).name).filter(Boolean).join(', '); }

    // Snackbar with an action (e.g. "Lock" right after a manual move).
    function snack(msg, actions) {
      let s = document.getElementById('st-snack');
      if (!s) { s = el('div', { id: 'st-snack', class: 'st-snack', role: 'status', 'aria-live': 'polite' }); document.body.append(s); }
      clear(s).append(el('span', { class: 'm' }, msg), ...(actions || []).map(([label, fn]) => btn(label, () => { s.classList.remove('show'); fn(); }, 'btn btn-sm')));
      s.classList.add('show');
      clearTimeout(s._t);
      s._t = setTimeout(() => s.classList.remove('show'), 7000);
    }
    const lockAction = (g) => ['Lock', () => act(() => aapi(`/api/admin/guests/${g.id}/lock`, json('PUT', { locked: true })), `${g.name} locked`)];

    // ---------- selection (tap a name, then a table) ----------
    function select(id) {
      T.sel = T.sel === id ? null : id;
      document.querySelectorAll('[data-sel]').forEach((n) => n.setAttribute('aria-pressed', String(+n.dataset.sel === T.sel)));
      document.body.classList.toggle('st-picking', !!T.sel);
      selBar();
    }
    function selBar() {
      let b = document.getElementById('st-selbar');
      const g = T.sel && T.d && T.d.gById.get(T.sel);
      document.body.classList.toggle('st-picking', !!g);
      if (!g) { if (b) b.remove(); return; }
      if (!b) { b = el('div', { id: 'st-selbar', class: 'st-selbar', role: 'region', 'aria-label': 'Seating a guest' }); document.body.append(b); }
      const want = Math.max(g.need, g.status === 'no' ? g.partySize : 1);
      clear(b).append(el('div', { class: 'st-selbar-in' },
        el('div', { class: 'm' }, el('b', null, nm(g)), ` (${want}) — tap a table${g.seated ? ', or another seated guest to swap' : ''}`),
        el('div', { class: 'a' },
          g.seated ? btn('Unseat', () => { const id = g.id; select(null); act(() => aapi('/api/admin/seating/assign', json('PUT', { guestId: id, tableId: null })), `${g.name} is not seated now`); }, 'btn btn-ghost btn-sm') : null,
          btn('Cancel', () => select(null), 'btn btn-ghost btn-sm'))));
    }
    // Seat the selected party at table t (whole party; offer a split when it doesn't fit).
    async function seatAt(t) {
      const g = T.d.gById.get(T.sel);
      if (!g) return;
      select(null);
      T.busy = true;
      try {
        await aapi('/api/admin/seating/assign', json('PUT', { guestId: g.id, tableId: t.id }));
        await refresh(false);
        snack(`${g.name} → ${t.name}`, [lockAction(g)]);
      } catch (e) {
        if (e.status === 409 && /free seat/.test(e.message) && !/has 0 free/.test(e.message) && confirm(`${e.message}\n\nSeat as many as fit at ${t.name} and the rest stay in "Not seated"?`)) {
          try { await aapi('/api/admin/seating/assign', json('PUT', { guestId: g.id, tableId: t.id, split: true })); snack(`Part of ${g.name} → ${t.name}`, [lockAction(g)]); } catch (e2) { toast(e2.message); }
        } else toast(e.message);
        await refresh(false).catch(() => {});
      } finally { T.busy = false; }
    }
    async function tapGuest(g, t) {
      // Something already picked: tapping a guest at another table seats/swaps there.
      if (T.sel && T.sel !== g.id) {
        const a = T.d.gById.get(T.sel);
        if (a && a.seated && g.seated && a.seats.length === 1 && g.seats.length === 1 && a.seats[0].tableId !== g.seats[0].tableId) {
          const ta = T.d.tById.get(a.seats[0].tableId), tb = T.d.tById.get(g.seats[0].tableId);
          modal('Swap seats?', el('p', null, `${a.name} (${ta.name}) ↔ ${g.name} (${tb.name})`), (close) => [
            btn('Cancel', () => { close(); }, 'btn btn-ghost btn-sm'),
            btn(`Move ${a.name} only`, () => { close(); seatAt(tb); }, 'btn btn-ghost btn-sm'),
            btn('Swap', async () => {
              close(); select(null);
              const out = await act(() => aapi('/api/admin/seating/swap', json('POST', { a: a.id, b: g.id })));
              if (out) snack(`Swapped ${a.name} and ${g.name}`, [lockAction(a)]);
            }, 'btn btn-sm')]);
          return;
        }
        if (t) { seatAt(t); return; }
      }
      select(g.id);
    }
    function chip(g, n) {
      const s = STAT[g.status];
      const b = el('button', { type: 'button', class: 'gchip ' + s.cls, 'data-gid': g.id, 'data-sel': g.id, 'aria-pressed': String(T.sel === g.id),
        'aria-label': `${g.name}${g.locked ? ' (locked)' : ''}, ${s.label}, ${n} seat${n === 1 ? '' : 's'}` },
      el('span', { class: 'ic', 'aria-hidden': 'true' }, s.icon), el('span', { class: 'n' }, nm(g)), el('span', { class: 'c' }, String(n)));
      return b;
    }

    // ---------- tab ----------
    async function render() {
      const v = clear(A.view());
      v.append(loading());
      await load();
      startPoll();
      clear(v);
      const root = el('div', { class: 'st-root' });
      v.append(root, el('div', { id: 'st-live', class: 'st-live', role: 'status', 'aria-live': 'polite' }));
      T.redraw = () => drawMain(root);
      drawMain(root);
    }
    function currentView() { return T.d.view || (narrow() ? 'columns' : 'floor'); }

    function drawMain(root) {
      const d = T.d;
      const keepScroll = window.scrollY;
      const view = currentView();
      // The auto-seat form keeps what was typed: only the top part redraws.
      const form = view === 'auto' && root.querySelector('.st-auto');
      clear(root);
      const people = (arr, f) => arr.reduce((s, g) => s + f(g), 0);
      const yes = d.guests.filter((g) => g.status === 'yes'), no = d.guests.filter((g) => g.status === 'no'), none = d.guests.filter((g) => g.status === 'none');
      const remindN = none.length;
      root.append(head('Seating',
        btn(`Guest list (${d.guests.length})`, () => openList('Guest list', () => true), 'btn btn-sm'),
        btn(`Remind no-response (${remindN})`, openRemind, 'btn-link'),
        el('a', { class: 'btn-link', href: '/admin/seating/print?kind=chart', target: '_blank', rel: 'noopener' }, 'Print chart'),
        el('a', { class: 'btn-link', href: '/admin/seating/print?kind=escort', target: '_blank', rel: 'noopener' }, 'Escort cards')));

      // Reorder + undo + "changes since" hint
      const stillSeatedNo = no.filter((g) => g.seated).length;
      const hintN = d.changes && d.changes.at ? d.changes.count : stillSeatedNo;
      const hintTxt = d.changes && d.changes.at
        ? `${hintN} change${hintN === 1 ? '' : 's'} since last reorder — Reorder?`
        : `${hintN} part${hintN === 1 ? 'y' : 'ies'} who can't make it still ${hintN === 1 ? 'has' : 'have'} seats — Reorder?`;
      root.append(el('div', { class: 'st-reorder' },
        btn('Reorder seating', openReorder, 'btn btn-sm'),
        d.undo ? btn(`Undo last ${d.undo.kind === 'auto' ? 'auto-seat' : 'reorder'}`, doUndo, 'btn-link') : null,
        hintN > 0 && d.tables.length ? el('button', { type: 'button', class: 'st-hint', onclick: openReorder }, hintTxt) : null));

      if (T.autoMsg) { root.append(T.autoMsg); }

      const tile = (cls, icon, k, val, sub, title, filter) => el('button', { type: 'button', class: 'tile st-tile ' + cls, onclick: () => openList(title, filter) },
        el('div', { class: 'k' }, el('span', { class: 'ic', 'aria-hidden': 'true' }, icon + ' '), k), el('div', { class: 'v' }, String(val)), el('div', { class: 's' }, sub));
      const nsPeople = people(d.notSeated, (g) => g.need - g.seated);
      root.append(el('div', { class: 'tiles st-tiles' },
        tile('st-yes', '✓', 'Attending', people(yes, (g) => g.coming), `${yes.length} part${yes.length === 1 ? 'y' : 'ies'} said yes`, 'Attending', (g) => g.status === 'yes'),
        tile('st-no', '✗', 'Can\'t make it', no.length, `${people(no, (g) => g.partySize)} invited`, 'Can\'t make it', (g) => g.status === 'no'),
        tile('st-none', '○', 'No response', none.length, `${people(none, (g) => g.partySize)} invited · tap to see`, 'No response yet', (g) => g.status === 'none'),
        tile('st-ns', '◌', 'Not seated', nsPeople, `${d.notSeated.length} part${d.notSeated.length === 1 ? 'y needs' : 'ies need'} seats`, 'Not seated', (g) => g.status !== 'no' && g.need > g.seated)));
      root.append(legend());

      const seg = el('div', { class: 'seg st-views', role: 'radiogroup', 'aria-label': 'Seating layout' });
      [['floor', 'Floor plan'], ['columns', 'Two columns'], ['auto', 'Auto-seat']].forEach(([k, label]) => seg.append(el('button', {
        type: 'button', role: 'radio', 'aria-checked': String(view === k),
        onclick: () => setView(k),
      }, label)));
      root.append(seg);

      const body = el('div', { class: 'st-body' });
      root.append(body);
      if (view === 'floor') drawFloor(body);
      else if (view === 'columns') drawColumns(body);
      else if (form) body.append(form);
      else drawAuto(body);
      if (view !== 'auto') drawLists(body);
      selBar();
      window.scrollTo(0, keepScroll);
    }
    async function setView(k) {
      T.d.view = k;
      T.autoMsg = null;
      T.redraw();
      T.busy = true; // a live reload mid-save would still say the old view
      try { await aapi('/api/admin/content', json('PUT', { seatingView: k })); } catch (e) { toast(e.message); } finally { T.busy = false; }
    }

    // Not seated + Not attending (below A and B)
    function drawLists(body) {
      const d = T.d;
      const ns = el('section', { class: 'panel st-ns' }, el('h3', null, `Not seated (${d.notSeated.reduce((s, g) => s + g.need - g.seated, 0)})`),
        el('p', { class: 'sub' }, d.tables.length ? 'Tap a name, then tap a table to seat them.' : 'Add tables (or use Auto-seat), then tap a name and a table.'));
      const nsl = el('div', { class: 'gchips' });
      if (!d.notSeated.length) nsl.append(el('div', { class: 'muted small' }, 'Everyone who needs a seat has one.'));
      d.notSeated.forEach((g) => { const b = chip(g, g.need - g.seated); b.addEventListener('click', () => tapGuest(g, null)); nsl.append(b); });
      ns.append(nsl);
      if (T.sel && d.gById.get(T.sel) && d.gById.get(T.sel).seated) ns.append(btn('Move the picked guest here (unseat)', () => { const id = T.sel; select(null); act(() => aapi('/api/admin/seating/assign', json('PUT', { guestId: id, tableId: null })), 'Not seated now'); }, 'btn-link'));
      body.append(ns);
      const na = el('section', { class: 'panel st-na' }, el('h3', null, `Not attending (${d.notAttending.length})`));
      if (!d.notAttending.length) na.append(el('div', { class: 'muted small' }, 'Nobody has declined.'));
      else {
        const l = el('div', { class: 'gchips' });
        d.notAttending.forEach((g) => l.append(el('span', { class: 'gchip st-no static', 'data-gid': g.id },
          el('span', { class: 'ic', 'aria-hidden': 'true' }, '✗'), el('span', { class: 'n' }, nm(g)),
          g.seated ? el('span', { class: 'c' }, 'still at ' + tableOf(g)) : null)));
        na.append(l);
        if (d.notAttending.some((g) => g.seated)) na.append(el('p', { class: 'small muted', style: 'margin:8px 0 0' }, 'Their seats show red until you tap Reorder seating.'));
      }
      body.append(na);
    }

    // ---------- A: floor plan ----------
    function drawFloor(body) {
      const d = T.d;
      const wrap = el('div', { class: 'fp-wrap' });
      const room = el('div', { class: 'fp', 'data-no-ptr': '', role: 'group', 'aria-label': 'Floor plan. Drag a table to move it; tap it to see its seats. Arrow keys move the focused table.' });
      room.append(
        el('div', { class: 'fp-side l', 'aria-hidden': 'true' }, 'Bride side'),
        el('div', { class: 'fp-side r', 'aria-hidden': 'true' }, 'Groom side'),
        el('div', { class: 'fp-mid', 'aria-hidden': 'true' }),
        el('div', { class: 'fp-head', 'aria-hidden': 'true' }, el('b', null, 'Head table'), el('small', null, d.couple)),
        el('div', { class: 'fp-dance', 'aria-hidden': 'true' }, 'Dance floor'));
      d.tables.forEach((t) => room.append(floorTable(t, room)));
      wrap.append(room);
      body.append(el('div', { class: 'st-actions' }, btn('+ Add table', () => tableForm(null), 'btn btn-sm'),
        el('span', { class: 'small muted' }, narrow() ? 'Drag a table to move it. Tap it for seats.' : 'Drag tables to arrange the room. Click one to see and assign its seats.')));
      body.append(wrap);
      if (!d.tables.length) body.append(el('div', { class: 'empty-state' }, 'No tables yet. Add one, or use Auto-seat.'));
      const size = () => { const w = room.clientWidth; room.style.setProperty('--d', Math.round(Math.max(54, Math.min(92, w * 0.085))) + 'px'); };
      size();
      if (window.ResizeObserver) new ResizeObserver(size).observe(room);
    }
    function seatDots(t) {
      const dots = [];
      t.ppl.forEach((p) => { for (let i = 0; i < p.n; i++) dots.push(p.g.status); });
      while (dots.length < t.capacity) dots.push('empty');
      return dots.slice(0, Math.max(t.capacity, dots.length));
    }
    function floorTable(t, room) {
      const dots = seatDots(t);
      const node = el('button', { type: 'button', class: `fp-t ${t.shape}${t.locked ? ' locked' : ''}${t.used > t.capacity ? ' over' : ''}`, 'data-tid': t.id, 'aria-label': tableLabel(t),
        style: `left:${t.x * 100}%;top:${t.y * 100}%` });
      const ring = el('span', { class: 'fp-ring', 'aria-hidden': 'true' });
      const n = dots.length;
      dots.forEach((s, i) => {
        let left, top;
        if (t.shape === 'round') {
          const a = (-90 + (360 * i) / n) * Math.PI / 180;
          left = 50 + Math.cos(a) * 62; top = 50 + Math.sin(a) * 62;
        } else {
          const topN = Math.ceil(n / 2), botN = n - topN;
          if (i < topN) { left = ((i + 0.5) / topN) * 100; top = -16; } else { left = ((i - topN + 0.5) / botN) * 100; top = 116; }
        }
        ring.append(el('i', { class: 'dot s-' + s, style: `left:${left}%;top:${top}%` }));
      });
      node.append(ring, el('span', { class: 'fp-in', 'aria-hidden': 'true' }, el('b', null, (t.locked ? '🔒 ' : '') + t.name), el('span', null, `${t.used}/${t.capacity}`)),
        el('span', { class: 'fp-cnt', 'aria-hidden': 'true' }, `✓${t.cnt.yes} ✗${t.cnt.no} ○${t.cnt.none}`));
      // Drag (mouse, pen, touch) vs tap.
      let start = null, moved = false, justDragged = false;
      node.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        start = { x: e.clientX, y: e.clientY, r: room.getBoundingClientRect() };
        moved = false;
        try { node.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      });
      node.addEventListener('pointermove', (e) => {
        if (!start) return;
        if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
        if (!moved) { moved = true; T.busy = true; node.classList.add('dragging'); }
        const x = Math.min(0.97, Math.max(0.03, (e.clientX - start.r.left) / start.r.width));
        const y = Math.min(0.97, Math.max(0.03, (e.clientY - start.r.top) / start.r.height));
        node.style.left = x * 100 + '%'; node.style.top = y * 100 + '%';
        node._pos = { x, y };
        e.preventDefault();
      });
      const end = async () => {
        if (!start) return;
        start = null;
        if (!moved) return;
        node.classList.remove('dragging');
        justDragged = true;
        setTimeout(() => { justDragged = false; }, 60);
        const p = node._pos;
        T.busy = false;
        await act(() => aapi('/api/admin/seating/tables/' + t.id, json('PUT', { x: +p.x.toFixed(4), y: +p.y.toFixed(4) })));
      };
      node.addEventListener('pointerup', end);
      node.addEventListener('pointercancel', end);
      node.addEventListener('click', () => {
        if (justDragged) return;
        if (T.sel) seatAt(t); else openTable(t.id);
      });
      // Keyboard: arrows move it (Shift = bigger steps), saved after a short pause.
      let kt = null;
      node.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 0.05 : 0.01;
        const dx = { ArrowLeft: -step, ArrowRight: step }[e.key] || 0, dy = { ArrowUp: -step, ArrowDown: step }[e.key] || 0;
        if (!dx && !dy) return;
        e.preventDefault();
        t.x = Math.min(0.97, Math.max(0.03, t.x + dx)); t.y = Math.min(0.97, Math.max(0.03, t.y + dy));
        node.style.left = t.x * 100 + '%'; node.style.top = t.y * 100 + '%';
        T.busy = true;
        clearTimeout(kt);
        kt = setTimeout(async () => { T.busy = false; await act(() => aapi('/api/admin/seating/tables/' + t.id, json('PUT', { x: +t.x.toFixed(4), y: +t.y.toFixed(4) }))); const n2 = document.querySelector(`.fp-t[data-tid="${t.id}"]`); if (n2) n2.focus(); }, 500);
      });
      return node;
    }

    // ---------- B: two columns ----------
    function drawColumns(body) {
      const d = T.d;
      const card = (t) => {
        const c = el('div', { class: `sc-t${t.locked ? ' locked' : ''}${t.used > t.capacity ? ' over' : ''}`, 'data-tid': t.id });
        c.append(el('button', { type: 'button', class: 'sc-th', 'aria-label': (T.sel ? 'Seat here: ' : 'Open ') + tableLabel(t), onclick: () => (T.sel ? seatAt(t) : openTable(t.id)) },
          el('b', null, (t.locked ? '🔒 ' : '') + t.name), el('span', { class: 'cap' }, `${t.used}/${t.capacity}`)));
        c.append(el('div', { class: 'sc-cnt' }, el('span', { class: 'st-yes ic' }, '✓'), ` ${t.cnt.yes} yes · `, el('span', { class: 'st-no ic' }, '✗'), ` ${t.cnt.no} no · `, el('span', { class: 'st-none ic' }, '○'), ` ${t.cnt.none} waiting`));
        const bar = el('div', { class: 'sc-dots', 'aria-hidden': 'true' });
        seatDots(t).forEach((s) => bar.append(el('i', { class: 'dot s-' + s })));
        c.append(bar);
        const chips = el('div', { class: 'gchips' });
        t.ppl.forEach((p) => { const b = chip(p.g, p.n); b.addEventListener('click', (e) => { e.stopPropagation(); tapGuest(p.g, t); }); chips.append(b); });
        if (!t.ppl.length) chips.append(el('span', { class: 'muted small' }, 'Empty'));
        c.append(chips);
        c.addEventListener('click', (e) => { if (T.sel && e.target === c) seatAt(t); });
        return c;
      };
      const col = (side) => {
        const ts = d.tables.filter((t) => t.side === side);
        const seats = ts.reduce((s, t) => s + t.used, 0), cap = ts.reduce((s, t) => s + t.capacity, 0);
        return el('section', { class: 'sc-col' }, el('h3', null, SIDE[side], el('small', null, ` ${seats}/${cap}`)),
          ...(ts.length ? ts.map(card) : [el('div', { class: 'muted small' }, 'No tables on this side yet.')]));
      };
      body.append(el('div', { class: 'st-actions' }, btn('+ Add table', () => tableForm(null), 'btn btn-sm'),
        el('span', { class: 'small muted' }, 'Tap a name, then a table. Tap two seated names to swap.')));
      body.append(el('div', { class: 'sc-cols' }, col('bride'), col('groom')));
      const both = d.tables.filter((t) => t.side === 'both');
      if (both.length) body.append(el('section', { class: 'sc-both' }, el('h3', null, 'Both sides'), el('div', { class: 'sc-grid' }, ...both.map(card))));
    }

    // ---------- C: auto-seat ----------
    function drawAuto(body) {
      const d = T.d;
      const needPeople = d.guests.filter((g) => g.status !== 'no' && !g.locked).reduce((s, g) => s + Math.max(0, g.need - g.seated), 0);
      const f = {
        tables: input('number', Math.max(d.tables.length, Math.ceil((needPeople + d.tables.reduce((s, t) => s + t.used, 0)) / 8)) || 1, { min: 1, max: 100, inputmode: 'numeric' }),
        seats: input('number', 8, { min: 2, max: 30, inputmode: 'numeric' }),
        shape: el('select', null, el('option', { value: 'round' }, 'Round'), el('option', { value: 'rect' }, 'Rectangle')),
        split: el('select', null, el('option', { value: 'sides' }, 'Bride left / groom right'), el('option', { value: 'mixed' }, 'Mixed')),
      };
      const keep = el('input', { type: 'checkbox' }); keep.checked = true;
      const reseat = el('input', { type: 'checkbox' });
      const sum = el('p', { class: 'small muted' });
      const upd = () => { sum.textContent = `${needPeople} ${needPeople === 1 ? 'person needs' : 'people need'} a seat (attending + no response). You have ${d.tables.length} table${d.tables.length === 1 ? '' : 's'} now. People who can't make it are skipped.`; };
      upd();
      const err = el('div', { class: 'alert err hidden', role: 'alert' });
      const run = btn('Auto-seat', async (e) => {
        const b = e.currentTarget;
        const payload = { tables: parseInt(f.tables.value, 10), seatsPerTable: parseInt(f.seats.value, 10), shape: f.shape.value, split: f.split.value, keepTogether: keep.checked, reseat: reseat.checked };
        err.classList.add('hidden');
        if (!(payload.tables >= 1 && payload.tables <= 100)) { err.textContent = 'Number of tables must be 1–100.'; err.classList.remove('hidden'); return; }
        if (!(payload.seatsPerTable >= 2 && payload.seatsPerTable <= 30)) { err.textContent = 'Seats per table must be 2–30.'; err.classList.remove('hidden'); return; }
        if (payload.reseat && !confirm('Re-seat everyone? Everybody comes off their tables and is seated again (locked guests and tables stay). You can Undo afterwards.')) return;
        busy(b, true, 'Seating…');
        T.busy = true;
        try {
          const out = await aapi('/api/admin/seating/auto', json('POST', payload));
          T.autoMsg = el('div', { class: 'banner info' }, el('div', null, el('b', null, `Seated ${out.seatedPeople} ${out.seatedPeople === 1 ? 'person' : 'people'} (${out.seatedParties} parties). `),
            out.tablesCreated ? `${out.tablesCreated} table${out.tablesCreated === 1 ? '' : 's'} added. ` : '',
            out.tablesRemoved ? `${out.tablesRemoved} empty table${out.tablesRemoved === 1 ? '' : 's'} removed. ` : '',
            out.left.length ? `${out.left.length} part${out.left.length === 1 ? 'y' : 'ies'} didn't fit (${out.left.slice(0, 4).map((x) => x.name).join(', ')}${out.left.length > 4 ? '…' : ''}) — add tables or seats. ` : 'Everyone fits. ',
            out.split.length ? `Split across tables: ${out.split.map((x) => x.name).join(', ')}. ` : '',
            'Adjust below — drag, tap to move, or Lock.'));
          const next = narrow() ? 'columns' : 'floor';
          T.d.view = next;
          await aapi('/api/admin/content', json('PUT', { seatingView: next })).catch(() => {});
          await refresh(false);
        } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); } finally { T.busy = false; busy(b, false); }
      }, 'btn');
      body.append(el('section', { class: 'panel st-auto' }, el('h3', null, 'Auto-seat'),
        el('p', { class: 'sub' }, 'Seats everyone who isn\'t seated yet. Nobody already seated is moved (unless you tick Re-seat everyone). Locked guests and tables never move.'),
        err,
        el('div', { class: 'grid2' }, field('Number of tables', f.tables), field('Seats per table', f.seats), field('Table shape', f.shape), field('Split', f.split)),
        el('label', { class: 'check' }, keep, el('span', null, el('strong', null, 'Keep parties together'), 'Each party sits at one table (parties that don\'t fit are listed).')),
        el('label', { class: 'check', style: 'margin-top:8px' }, reseat, el('span', null, el('strong', null, 'Re-seat everyone'), 'Start over: everyone comes off their tables first. Asks to confirm; Undo is available.')),
        sum, run));
    }

    // ---------- table sheet (tap a table) ----------
    function openTable(id) {
      const body = el('div', { class: 'st-sheet', tabindex: '-1' });
      let close = null;
      const build = () => {
        const t = T.d.tById.get(id);
        if (!t) { if (close) close(); return; }
        clear(body);
        body.append(el('div', { class: 'small muted' }, `${SIDE[t.side]} · ${t.shape === 'round' ? 'Round' : 'Rectangle'} · ${t.used} of ${t.capacity} seats`),
          el('div', { class: 'sc-cnt', style: 'margin:4px 0 10px' }, el('span', { class: 'st-yes ic' }, '✓'), ` ${t.cnt.yes} yes · `, el('span', { class: 'st-no ic' }, '✗'), ` ${t.cnt.no} no · `, el('span', { class: 'st-none ic' }, '○'), ` ${t.cnt.none} waiting`));
        const sel = T.sel && T.d.gById.get(T.sel);
        if (sel) body.append(el('div', { class: 'banner info' }, el('div', null, `Picked: ${sel.name}. `), btn('Seat here', () => { close(); seatAt(t); }, 'btn btn-sm')));
        const list = el('div', { class: 'recips' });
        if (!t.ppl.length) list.append(el('div', { class: 'muted small' }, 'Nobody here yet.'));
        t.ppl.forEach(({ g, n }) => list.append(el('div', { class: 'recip st-row', 'data-gid': g.id },
          el('div', { class: 'who' }, el('b', null, nm(g)), el('span', null, `${n} seat${n === 1 ? '' : 's'}${g.seated > n ? ` (party of ${g.seated}, split)` : ''}`), statusPill(g)),
          el('div', { class: 'st-row-a' },
            btn('Move', () => { close(); select(g.id); toast('Now tap the table to move them to'); }, 'btn-link'),
            btn(g.locked ? 'Unlock' : 'Lock', () => act(() => aapi(`/api/admin/guests/${g.id}/lock`, json('PUT', { locked: !g.locked })), g.locked ? 'Unlocked' : 'Locked'), 'btn-link'),
            btn('Remove', () => act(() => aapi('/api/admin/seating/assign', json('PUT', { guestId: g.id, tableId: null })), `${g.name} is not seated now`), 'btn-link danger')))));
        body.append(list);
        // Seat someone here
        const free = t.capacity - t.used;
        const q = input('search', '', { placeholder: 'Search not-seated guests…', 'aria-label': 'Search not-seated guests' });
        q.type = 'search';
        const pick = el('div', { class: 'recips' });
        const drawPick = () => {
          clear(pick);
          const s = q.value.trim().toLowerCase();
          const cands = T.d.notSeated.filter((g) => !s || g.name.toLowerCase().includes(s)).sort((a, b) => (a.side === t.side ? -1 : 0) - (b.side === t.side ? -1 : 0) || a.name.localeCompare(b.name));
          if (!cands.length) pick.append(el('div', { class: 'muted small' }, 'Nobody left to seat.'));
          cands.slice(0, 40).forEach((g) => {
            const need = g.need - g.seated;
            pick.append(el('div', { class: 'recip', 'data-gid': g.id },
              el('div', { class: 'who' }, el('b', null, nm(g)), el('span', null, `${SIDE[g.side]} · needs ${need}`), statusPill(g)),
              btn(need <= free ? 'Seat here' : free > 0 ? `Seat ${free} here` : 'Full', async () => {
                if (free <= 0) return;
                const out = await act(() => aapi('/api/admin/seating/assign', json('PUT', { guestId: g.id, tableId: t.id, split: need > free || g.seated > 0 })));
                if (out) snack(`${g.name} → ${t.name}`, [lockAction(g)]);
              }, 'btn btn-sm')));
          });
        };
        q.addEventListener('input', drawPick);
        drawPick();
        body.append(el('h4', { class: 'st-h4' }, `Seat someone here (${free} free)`), q, pick);
        body.append(el('div', { class: 'st-sheet-acts' },
          btn('Edit table', () => { close(); tableForm(t); }, 'btn-link'),
          btn(t.locked ? '🔓 Unlock table' : '🔒 Lock table', () => act(() => aapi('/api/admin/seating/tables/' + t.id, json('PUT', { locked: !t.locked })), t.locked ? 'Table unlocked' : 'Table locked — Reorder won\'t touch it'), 'btn-link'),
          btn('Delete table', () => {
            if (!confirm(`Delete ${t.name}? ${t.used ? `The ${t.used} people there go back to Not seated.` : ''}`)) return;
            close();
            act(() => aapi('/api/admin/seating/tables/' + t.id, { method: 'DELETE' }), 'Table deleted');
          }, 'btn-link danger')));
      };
      build();
      const t0 = T.d.tById.get(id);
      close = modal(t0.name, body);
      const mclose = close;
      close = () => { T.sheet = null; mclose(); };
      T.sheet = () => {
        if (!document.body.contains(body)) { T.sheet = null; return; }
        const hadFocus = body.contains(document.activeElement);
        build();
        // The rebuilt buttons replaced the focused one: keep focus in the sheet (Esc, Tab keep working).
        if (hadFocus || document.activeElement === document.body) body.focus({ preventScroll: true });
      };
      // Modal's own close (backdrop / Esc / Close) also clears the hook next time it runs (contains check above).
    }

    function tableForm(t) {
      const isNew = !t;
      const n = T.d.tables.length;
      t = t || { name: `Table ${n + 1}`, shape: 'round', capacity: 8, side: narrow() ? 'bride' : 'both' };
      const f = {
        name: input('text', t.name, { maxlength: 40 }),
        capacity: input('number', t.capacity, { min: 1, max: 30, inputmode: 'numeric' }),
        shape: el('select', null, el('option', { value: 'round' }, 'Round'), el('option', { value: 'rect' }, 'Rectangle')),
        side: el('select', null, el('option', { value: 'bride' }, 'Bride side'), el('option', { value: 'groom' }, 'Groom side'), el('option', { value: 'both' }, 'Both sides')),
      };
      f.shape.value = t.shape; f.side.value = t.side;
      const err = el('div', { class: 'alert err hidden', role: 'alert' });
      modal(isNew ? 'Add a table' : 'Edit table', el('div', null, err, field('Name or number', f.name), el('div', { class: 'grid2' }, field('Seats', f.capacity), field('Shape', f.shape)), field('Side', f.side)), (close) => [
        btn('Cancel', close, 'btn btn-ghost btn-sm'),
        btn(isNew ? 'Add table' : 'Save', async (e) => {
          const b = e.currentTarget;
          const cap = Number(f.capacity.value);
          const payload = { name: f.name.value, capacity: Number.isInteger(cap) ? cap : -1, shape: f.shape.value, side: f.side.value };
          busy(b, true, 'Saving…');
          err.classList.add('hidden');
          try {
            await aapi(isNew ? '/api/admin/seating/tables' : '/api/admin/seating/tables/' + t.id, json(isNew ? 'POST' : 'PUT', payload));
            close();
            await refresh(false);
            toast(isNew ? 'Table added' : 'Table saved');
          } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); busy(b, false); }
        })]);
    }

    // ---------- Reorder / Undo ----------
    async function openReorder() {
      const body = el('div');
      const keep = el('input', { type: 'checkbox' }); keep.checked = T.keepNR;
      const sumBox = el('div', { class: 'st-sum', 'aria-live': 'polite' }, 'Working out the new chart…');
      let ok = null;
      const preview = async () => {
        T.keepNR = keep.checked;
        clear(sumBox).append('Working out the new chart…');
        if (ok) ok.disabled = true;
        try {
          const { summary: s } = await aapi('/api/admin/seating/reorder', json('POST', { keepNoResponse: keep.checked, dryRun: true }));
          clear(sumBox).append(el('div', null,
            el('p', { class: 'st-sum-main' }, `Seat ${s.attendingPeople} attending in ${s.tablesUsed} table${s.tablesUsed === 1 ? '' : 's'} · remove ${s.removedPeople} not attending · ${s.noResponseNotSeated} no-response left in Not seated`),
            keep.checked && s.noResponseHeld ? el('p', { class: 'small' }, `${s.noResponseHeld} no-response part${s.noResponseHeld === 1 ? 'y keeps its' : 'ies keep their'} seats.`) : null,
            s.lockedParties || s.lockedTables ? el('p', { class: 'small' }, `🔒 ${s.lockedParties} locked part${s.lockedParties === 1 ? 'y' : 'ies'} and ${s.lockedTables} locked table${s.lockedTables === 1 ? '' : 's'} stay exactly as they are.`) : null,
            s.split.length ? el('p', { class: 'small warnline' }, `⚠ Bigger than any table, so split: ${s.split.map((x) => `${x.name} (${x.size})`).join(', ')}.`) : null,
            s.left.length ? el('p', { class: 'small warnline' }, `⚠ Not enough room for: ${s.left.map((x) => `${x.name} (${x.need})`).join(', ')} — add a table, then Reorder again.`) : null));
          if (ok) ok.disabled = false;
        } catch (e) { clear(sumBox).append(errBox(e.message)); }
      };
      keep.addEventListener('change', preview);
      body.append(el('p', { class: 'small muted' }, 'Rebuilds the chart from the replies: guests who can\'t make it come off, attending parties are re-seated together on their side (bride left, groom right), filling the seats that freed up. Your tables stay. You can Undo.'),
        sumBox,
        el('label', { class: 'check', style: 'margin-top:10px' }, keep, el('span', null, el('strong', null, 'Keep no-response guests in their seats'), 'Hold their seats until they reply.')));
      modal('Reorder seating?', body, (close) => {
        ok = btn('Reorder', async (e) => {
          busy(e.currentTarget, true, 'Reordering…');
          const out = await act(() => aapi('/api/admin/seating/reorder', json('POST', { keepNoResponse: keep.checked })));
          close();
          if (out) snack(`Reordered — ${out.summary.seatedPeople} seated`, [['Undo', doUndo]]);
        });
        ok.disabled = true;
        return [btn('Cancel', close, 'btn btn-ghost btn-sm'), ok];
      });
      preview();
    }
    async function doUndo() {
      const u = T.d.undo;
      if (!u) { toast('Nothing to undo'); return; }
      if (!confirm(`Undo the last ${u.kind === 'auto' ? 'auto-seat' : 'reorder'} (${A.fmtShort(u.at)})? The chart goes back to how it was before it.`)) return;
      T.autoMsg = null;
      await act(() => aapi('/api/admin/seating/undo', json('POST', {})), 'Chart restored');
    }

    // ---------- guest list (the general list) ----------
    function openList(title, base) {
      drill(title, (b) => {
        const q = input('search', '', { placeholder: 'Search name, phone, email…', 'aria-label': 'Search guests' });
        q.type = 'search';
        const filter = el('select', { 'aria-label': 'Show' },
          ...[['all', 'Everyone'], ['yes', '✓ Attending'], ['no', '✗ Can\'t make it'], ['none', '○ No response'], ['ns', 'Not seated'], ['unknown', 'Side not set'], ['bride', 'Bride side'], ['groom', 'Groom side'], ['both', 'Both sides'], ['locked', '🔒 Locked']]
            .map(([v, l]) => el('option', { value: v }, l)));
        const count = el('div', { class: 'count-line' });
        const out = el('div');
        b.append(el('div', { class: 'quick', style: 'margin:0 0 12px' },
          btn('+ Add guest', () => guestForm(null), 'btn btn-sm'), btn('Import list', importForm, 'btn btn-ghost btn-sm'), btn('Remind no-response', openRemind, 'btn btn-ghost btn-sm')));
        b.append(legend(), el('div', { class: 'toolbar' }, q, filter), count, out);
        const draw = () => {
          const s = q.value.trim().toLowerCase(), sd = s.replace(/\D/g, '');
          const fv = filter.value;
          const list = T.d.guests.filter(base).filter((g) => {
            if (fv === 'yes' || fv === 'no' || fv === 'none') { if (g.status !== fv) return false; } else if (fv === 'ns') { if (!(g.status !== 'no' && g.need > g.seated)) return false; } else if (fv === 'locked') { if (!g.locked) return false; } else if (fv !== 'all' && g.side !== fv) return false;
            if (!s) return true;
            return [g.name, g.email, g.rsvpName, g.guestNames].some((x) => (x || '').toLowerCase().includes(s)) || (sd.length >= 3 && (g.phone || '').includes(sd));
          });
          count.textContent = `${list.length} part${list.length === 1 ? 'y' : 'ies'} · ${list.reduce((n, g) => n + g.partySize, 0)} invited · ${list.filter((g) => g.status === 'yes').reduce((n, g) => n + g.coming, 0)} attending`;
          clear(out);
          if (!list.length) { out.append(el('div', { class: 'empty-state' }, T.d.guests.length ? 'Nobody here.' : 'No guests yet — add them or import your list.')); return; }
          const wrap = el('div', { class: 'cards two' });
          list.forEach((g) => wrap.append(guestCard(g)));
          out.append(wrap);
        };
        q.addEventListener('input', draw);
        filter.addEventListener('change', draw);
        T.redraw = draw;
        draw();
      });
    }
    function guestCard(g) {
      const kv = el('dl', { class: 'kv' });
      const add = (k, node) => { if (node) kv.append(el('div', null, el('dt', null, k), el('dd', null, node))); };
      add('Phone', g.phone ? el('a', { href: 'tel:' + g.phone }, W.prettyPhone(g.phone)) : 'No phone');
      add('Email', g.email ? el('a', { href: 'mailto:' + g.email }, g.email) : null);
      add('Invited', `${g.partySize} ${g.partySize === 1 ? 'guest' : 'guests'}`);
      add('Table', g.seated ? `${tableOf(g)}${g.need > g.seated && g.status !== 'no' ? ` (${g.need - g.seated} more need seats)` : ''}` : (g.status === 'no' ? '—' : 'Not seated'));
      if (g.rsvpName && g.rsvpName !== g.name) add('RSVP name', g.rsvpName);
      if (g.guestNames) add('Guests', g.guestNames);
      if (g.status === 'none') add('Reminded', g.remindedAt ? `${A.fmtShort(g.remindedAt)}${g.remindCount > 1 ? ` (${g.remindCount}×)` : ''}` : 'Not yet');
      const pills = el('div', { class: 'pills' }, statusPill(g), pill(SIDE[g.side], g.side === 'unknown' ? 'gold' : ''),
        g.statusBy === 'admin' ? pill('Marked by hand') : null, g.locked ? pill('🔒 Locked') : null);
      return el('article', { class: 'gcard st-card ' + STAT[g.status].cls, 'data-gid': g.id },
        el('div', { class: 'hd' }, el('div', { class: 'nm' }, g.name)), pills, kv,
        el('div', { class: 'acts' },
          btn('Edit', () => guestForm(g), 'btn-link'),
          btn('Mark reply', () => markForm(g), 'btn-link'),
          btn('Copy link', () => copyLink(g), 'btn-link'),
          g.phone && g.status === 'none' ? el('a', { class: 'btn-link', href: smsHref(g.phone, remindText(g)), onclick: () => tracked([g.id], 'text') }, 'Text') : null,
          btn(g.locked ? 'Unlock' : 'Lock', () => act(() => aapi(`/api/admin/guests/${g.id}/lock`, json('PUT', { locked: !g.locked })), g.locked ? 'Unlocked' : 'Locked'), 'btn-link'),
          btn('Delete', () => {
            if (!confirm(`Delete ${g.name} from the guest list?${g.rsvpId ? ' Their RSVP stays in the Guests tab.' : ''}`)) return;
            act(() => aapi('/api/admin/guests/' + g.id, { method: 'DELETE' }), 'Guest deleted');
          }, 'btn-link danger')));
    }
    async function copyLink(g) {
      const ok = await W.copyText(g.link);
      toast(ok ? `Copied ${g.name}'s RSVP link` : 'Copy failed — press and hold to copy');
      if (ok && g.status === 'none') tracked([g.id], 'copy');
    }
    function tracked(ids, via) {
      aapi('/api/admin/guests/reminded', json('POST', { ids, via })).then(() => refresh(false)).catch(() => {});
    }
    function guestForm(g) {
      const isNew = !g;
      g = g || { name: '', phone: '', email: '', side: 'bride', partySize: 1 };
      const f = {
        name: input('text', g.name, { maxlength: 120, autocomplete: 'off' }),
        phone: input('tel', g.phone ? W.prettyPhone(g.phone) : '', { maxlength: 20 }),
        email: input('email', g.email, { maxlength: 160 }),
        side: el('select', null, ...['bride', 'groom', 'both', 'unknown'].map((s) => el('option', { value: s }, SIDE[s]))),
        partySize: input('number', g.partySize, { min: 1, max: 20, inputmode: 'numeric' }),
      };
      f.side.value = g.side;
      const err = el('div', { class: 'alert err hidden', role: 'alert' });
      modal(isNew ? 'Add a guest' : 'Edit guest', el('div', null, err, field('Name (party name, e.g. "Garcia family")', f.name),
        el('div', { class: 'grid2' }, field('Mobile phone (optional)', f.phone), field('Email (optional)', f.email), field('Side', f.side), field('Invited party size', f.partySize)),
        el('p', { class: 'small muted' }, 'A phone number here does not sign anyone up for texts — only the guest can, by ticking the box on the RSVP page.')), (close) => [
        btn('Cancel', close, 'btn btn-ghost btn-sm'),
        btn(isNew ? 'Add guest' : 'Save', async (e) => {
          const b = e.currentTarget;
          const ps = Number(f.partySize.value);
          busy(b, true, 'Saving…');
          err.classList.add('hidden');
          try {
            await aapi(isNew ? '/api/admin/guests' : '/api/admin/guests/' + g.id, json(isNew ? 'POST' : 'PUT', { name: f.name.value, phone: f.phone.value, email: f.email.value, side: f.side.value, partySize: Number.isInteger(ps) ? ps : -1 }));
            close();
            await refresh(false);
            toast(isNew ? 'Guest added' : 'Guest saved');
          } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); busy(b, false); }
        })]);
    }
    function markForm(g) {
      const n = input('number', g.status === 'yes' ? g.coming : g.partySize, { min: 1, max: 20, inputmode: 'numeric' });
      const err = el('div', { class: 'alert err hidden', role: 'alert' });
      const send = async (close, status) => {
        const c = Number(n.value);
        if (status === 'yes' && !(Number.isInteger(c) && c >= 1 && c <= 20)) { err.textContent = 'How many are coming? (1–20)'; err.classList.remove('hidden'); return; }
        close();
        await act(() => aapi(`/api/admin/guests/${g.id}/status`, json('PUT', status === 'yes' ? { status, count: c } : { status })), 'Saved');
      };
      modal(`Mark ${g.name}`, el('div', null, err, el('p', { class: 'small muted' }, 'For replies that came by phone or in person. A later RSVP from the guest replaces this.'), field('How many are coming', n)), (close) => [
        btn('✓ Attending', () => send(close, 'yes'), 'btn btn-sm st-btn-yes'),
        btn('✗ Can\'t make it', () => send(close, 'no'), 'btn btn-sm st-btn-no'),
        g.manual ? btn('Clear hand mark', () => send(close, null), 'btn btn-ghost btn-sm') : null,
        btn('Cancel', close, 'btn btn-ghost btn-sm')].filter(Boolean));
    }
    function importForm() {
      const ta = input('textarea', '', { rows: 8, placeholder: 'name, phone, side, party size\nGarcia family, 956-555-0101, bride, 4\nJohn Smith, , groom, 2', 'aria-label': 'Guest list to import' });
      const file = el('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain', 'aria-label': 'CSV file' });
      file.addEventListener('change', async () => { const f = file.files[0]; if (!f) return; if (f.size > 200000) { toast('File too big (200 KB max)'); return; } ta.value = await f.text(); });
      const res = el('div');
      modal('Import guest list', el('div', null,
        el('p', { class: 'small muted' }, 'Paste from a spreadsheet, or pick a CSV file. Columns: name, phone (optional), side (bride / groom / both), party size. A header row is fine. Importing the same list again won\'t make duplicates.'),
        field('Paste here', ta), field('…or a CSV file', file), res), (close) => [
        btn('Close', close, 'btn btn-ghost btn-sm'),
        btn('Import', async (e) => {
          const b = e.currentTarget;
          busy(b, true, 'Importing…');
          clear(res);
          try {
            const out = await aapi('/api/admin/guests/import', json('POST', { text: ta.value }));
            res.append(el('div', { class: 'banner info' }, el('div', null, el('b', null, `Added ${out.added} · updated ${out.updated} · unchanged ${out.unchanged}`),
              out.errors.length ? ` · ${out.errors.length} row${out.errors.length === 1 ? '' : 's'} skipped:` : '')));
            if (out.errors.length) res.append(el('ul', { class: 'small st-errs' }, ...out.errors.slice(0, 50).map((x) => el('li', null, `Line ${x.line}${x.name ? ' (' + x.name + ')' : ''}: ${x.error}`))));
            await refresh(false);
          } catch (ex) { res.append(errBox(ex.message)); } finally { busy(b, false); }
        })]);
    }

    // ---------- remind non-responders (from Arlene's own phone) ----------
    function openRemind() {
      drill('Remind no-response guests', (b) => {
        const tplIn = input('textarea', T.d.remindMessage || T.d.remindDefault, { rows: 3, maxlength: 300, 'aria-label': 'Reminder message' });
        const prev = el('div', { class: 'code st-prev' });
        const err = el('div', { class: 'alert err hidden', role: 'alert' });
        const out = el('div');
        const smsBox = el('div');
        const updPrev = () => {
          const g = T.d.guests.find((x) => x.status === 'none') || { name: 'Garcia family', link: location.origin + '/rsvp?g=…' };
          const saved = T.d.remindMessage;
          T.d.remindMessage = tplIn.value;
          prev.textContent = remindText(g);
          T.d.remindMessage = saved;
        };
        tplIn.addEventListener('input', updPrev);
        b.append(el('div', { class: 'banner info' }, el('div', null, el('b', null, 'Sent from your own phone. '),
          'These guests haven\'t agreed to texts from the wedding number, so the app doesn\'t text them. Tap Text to open your Messages app with their personal RSVP link — when they reply through it, their seat and row turn green or red here by themselves.')));
        b.append(panel('Reminder message', 'Use {name}, {couple}, {date} and {link} (their personal RSVP link — added at the end if you leave it out).',
          err, field('Message', tplIn), el('div', { class: 'flabel small muted' }, 'Preview'), prev,
          el('div', { class: 'quick', style: 'margin-top:10px' },
            btn('Save message', async (e) => {
              const bb = e.currentTarget; busy(bb, true, 'Saving…'); err.classList.add('hidden');
              try { await aapi('/api/admin/content', json('PUT', { remindMessage: tplIn.value })); T.d.remindMessage = tplIn.value.trim() === T.d.remindDefault ? '' : tplIn.value.trim(); toast('Message saved'); draw(); } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); } finally { busy(bb, false); }
            }, 'btn btn-sm'),
            btn('Reset', () => { tplIn.value = T.d.remindDefault; updPrev(); }, 'btn btn-ghost btn-sm'))));
        b.append(smsBox, out);
        const draw = () => {
          updPrev();
          const list = T.d.guests.filter((g) => g.status === 'none');
          clear(smsBox);
          const opted = list.filter((g) => g.smsOk);
          if (T.d.texting && opted.length) {
            smsBox.append(panel('Already signed up for texts', `${opted.length} of these guests opted in to texts (and never replied STOP), so the app can text them their link.`,
              btn(`Text ${opted.length} through the app`, async (e) => {
                if (!confirm(`Text the reminder to ${opted.length} opted-in guest${opted.length === 1 ? '' : 's'}?`)) return;
                const bb = e.currentTarget; busy(bb, true, 'Sending…');
                try { const r = await aapi('/api/admin/guests/remind-sms', json('POST', { ids: opted.map((g) => g.id) })); toast(`Sending to ${r.recipientCount}`); await refresh(false); } catch (ex) { toast(ex.message); } finally { busy(bb, false); }
              }, 'btn btn-sm')));
          }
          clear(out);
          out.append(el('div', { class: 'count-line' }, `${list.length} part${list.length === 1 ? 'y' : 'ies'} with no response · ${list.filter((g) => g.remindedAt).length} reminded`));
          if (!list.length) { out.append(el('div', { class: 'empty-state' }, 'Everyone has replied. 🎉')); return; }
          out.append(el('div', { class: 'quick', style: 'margin:0 0 12px' }, btn(`Copy all links (${list.length})`, async () => {
            const txt = list.map((g) => `${g.name}: ${g.link}`).join('\n');
            if (await W.copyText(txt)) { toast(`Copied ${list.length} links`); tracked(list.map((g) => g.id), 'copyall'); } else toast('Copy failed');
          }, 'btn btn-sm')));
          const l = el('div', { class: 'recips' });
          list.forEach((g) => l.append(el('div', { class: 'recip st-rem', 'data-gid': g.id },
            el('div', { class: 'who' }, el('b', null, g.name), el('span', null, (g.phone ? W.prettyPhone(g.phone) : 'No phone — copy the link') + ' · ' + SIDE[g.side]),
              el('span', { class: 'rem' }, g.remindedAt ? `Reminded ${A.fmtShort(g.remindedAt)}${g.remindCount > 1 ? ` (${g.remindCount}×)` : ''}` : 'Not reminded yet')),
            el('div', { class: 'st-row-a' },
              g.phone ? el('a', { class: 'btn btn-sm', href: smsHref(g.phone, remindText(g)), onclick: () => tracked([g.id], 'text') }, 'Text') : null,
              btn('Copy link', () => copyLink(g), 'btn btn-ghost btn-sm')))));
          out.append(l);
        };
        T.redraw = draw;
        draw();
      });
    }

    return { render, stop };
  };
})();
