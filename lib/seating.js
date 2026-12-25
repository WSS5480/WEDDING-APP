'use strict';
// Invited-guest list + seating chart (admin → Seating). One list feeds the chart, the general list, reminders
// and the print-outs. A "guest" is an invited PARTY (one row per household/invitation, party_size seats).
// Status comes from the linked RSVP or an admin hand-mark (whichever is newer): yes / no / none.
// Seats: seat_assignments(guest, table, seats) — a party normally sits at one table; it is split only when it is
// bigger than every table (Reorder), when auto-seat runs with "keep parties together" off, or when the admin
// seats part of a party at a nearly full table.
// Locks: a locked party or table is never touched by Reorder / Auto-seat (manual changes still work).
const crypto = require('crypto');
const db = require('./db');
const U = require('./util');

const SIDES = ['bride', 'groom', 'both', 'unknown'];
const TABLE_SIDES = ['bride', 'groom', 'both'];
const SHAPES = ['round', 'rect'];
const MAX_GUESTS = 2000;
const MAX_TABLES = 200;
const MAX_PARTY = 20;
const MAX_CAP = 30;
const IMPORT_MAX_ROWS = 1000;
const IMPORT_MAX_CHARS = 200000;

const newToken = () => crypto.randomBytes(18).toString('base64url');
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const normName = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
function parseId(v) { const s = String(v == null ? '' : v); return /^[1-9]\d{0,8}$/.test(s) ? +s : null; }
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// Strict body check: a plain object with only known keys.
function onlyKeys(b, allowed) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Bad request.';
  for (const k of Object.keys(b)) if (!allowed.includes(k)) return `Unknown field "${String(k).slice(0, 40)}".`;
  return null;
}
const intIn = (v, lo, hi) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isId = (v) => intIn(v, 1, 2 ** 31 - 1);
// Text the guest list keeps: no control / bidi / separator characters (they'd garble cards, prints and texts).
const BAD_CHARS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]|\p{Cs}/u; // eslint-disable-line no-control-regex

// Serialize every seating write (one small lock) so two phones can't overfill a table.
async function tx(fn) {
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(731107)');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// ---------- status ----------
function statusOf(g) {
  const hasR = g.rsvp_id != null && g.r_att != null;
  const manualWins = g.manual_status && (!hasR || (g.manual_at && g.r_at && new Date(g.manual_at) > new Date(g.r_at)));
  if (manualWins) return { status: g.manual_status, coming: g.manual_status === 'yes' ? (g.manual_count || g.party_size) : 0, by: 'admin' };
  if (hasR) return { status: g.r_att ? 'yes' : 'no', coming: g.r_att ? g.r_party : 0, by: 'rsvp' };
  return { status: 'none', coming: 0, by: null };
}
// Seats a party should have: everyone coming (yes), the invitation size (no response yet), none (can't make it).
function needOf(st, g) { return st.status === 'yes' ? st.coming : st.status === 'none' ? g.party_size : 0; }
const stKey = (g) => (g.status === 'yes' ? 'yes:' + g.coming : g.status);

const GUEST_SQL = `
  SELECT g.*, r.attending AS r_att, r.party_size AS r_party, r.updated_at AS r_at, r.name AS r_name,
         r.guest_names AS r_guest_names, r.meal AS r_meal
    FROM guests g LEFT JOIN rsvps r ON r.id = g.rsvp_id`;

async function loadAll(cq) {
  const run = cq ? (t, p) => cq.query(t, p) : db.q;
  // One pg client can't run queries in parallel (inside a transaction); the pool can.
  const all = cq ? async (ps) => { const out = []; for (const p of ps) out.push(await p()); return out; } : (ps) => Promise.all(ps.map((p) => p()));
  const [t, g, a, opt] = await all([
    () => run(`SELECT id, name, shape, capacity, side, x, y, sort, locked FROM seating_tables ORDER BY sort, id`),
    () => run(`${GUEST_SQL} ORDER BY lower(g.name), g.id`),
    () => run(`SELECT guest_id, table_id, seats FROM seat_assignments ORDER BY table_id, guest_id`),
    () => run(`SELECT r.phone FROM rsvps r WHERE r.sms_opt_in AND r.phone IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM sms_optouts o WHERE o.phone = r.phone)`),
  ]);
  const okPhones = new Set(opt.rows.map((x) => x.phone));
  const byGuest = new Map();
  for (const x of a.rows) {
    if (!byGuest.has(x.guest_id)) byGuest.set(x.guest_id, []);
    byGuest.get(x.guest_id).push({ tableId: x.table_id, seats: x.seats });
  }
  const guests = g.rows.map((row) => {
    const st = statusOf(row);
    const seats = byGuest.get(row.id) || [];
    const seated = seats.reduce((s, x) => s + x.seats, 0);
    return {
      id: row.id, name: row.name, phone: row.phone, email: row.email, side: row.side, partySize: row.party_size,
      token: row.token, rsvpId: row.rsvp_id, status: st.status, coming: st.coming, statusBy: st.by,
      manual: row.manual_status || null, need: needOf(st, row), seated, seats, locked: row.locked,
      remindedAt: row.reminded_at, remindCount: row.remind_count, source: row.source,
      smsOk: !!(row.phone && okPhones.has(row.phone)),
      rsvpName: row.r_name || null, guestNames: row.r_guest_names || '', meal: row.r_meal || '',
      updatedAt: row.updated_at,
    };
  });
  return { tables: t.rows.map((x) => ({ id: x.id, name: x.name, shape: x.shape, capacity: x.capacity, side: x.side, x: x.x, y: x.y, sort: x.sort, locked: x.locked })), guests };
}

// What changed since the last Reorder (new replies, changed counts) — drives the "3 changes — Reorder?" hint.
async function changesSinceReorder(guests) {
  const base = await db.getSetting('seating_reorder_base');
  if (!base || !base.st) return { count: 0, at: null };
  let n = 0;
  for (const g of guests) if ((base.st[g.id] || 'none') !== stKey(g)) n++;
  return { count: n, at: base.at };
}

// Cheap change marker for the admin's live view (polled every ~12s while Seating is open).
async function version() {
  const r = await db.q(`SELECT md5(concat_ws('|',
      (SELECT count(*) || ':' || coalesce(max(updated_at)::text, '') FROM rsvps),
      (SELECT count(*) || ':' || coalesce(max(updated_at)::text, '') FROM guests),
      (SELECT count(*) || ':' || coalesce(max(updated_at)::text, '') FROM seating_tables),
      (SELECT count(*) || ':' || coalesce(sum(seats), 0) || ':' || coalesce(max(updated_at)::text, '') FROM seat_assignments),
      (SELECT coalesce(max(updated_at)::text, '') FROM settings WHERE key IN ('seating_undo', 'seating_reorder_base'))
    )) AS v`);
  return r.rows[0].v.slice(0, 16);
}

// A party that now needs fewer seats (e.g. invited 4, RSVP'd yes for 2) gives back the extra seats, smallest
// pieces first. "Can't make it" keeps its seats (shown red) until the couple taps Reorder.
async function trimSeats(c, guestId) {
  const g = (await c.query(`${GUEST_SQL} WHERE g.id = $1`, [guestId])).rows[0];
  if (!g) return;
  const st = statusOf(g);
  if (st.status === 'no') return;
  const need = needOf(st, g);
  const rows = (await c.query(`SELECT table_id, seats FROM seat_assignments WHERE guest_id = $1 ORDER BY seats, table_id DESC`, [guestId])).rows;
  let extra = rows.reduce((s, x) => s + x.seats, 0) - need;
  for (const r of rows) {
    if (extra <= 0) break;
    if (r.seats <= extra) {
      await c.query(`DELETE FROM seat_assignments WHERE guest_id = $1 AND table_id = $2`, [guestId, r.table_id]);
      extra -= r.seats;
    } else {
      await c.query(`UPDATE seat_assignments SET seats = seats - $3, updated_at = now() WHERE guest_id = $1 AND table_id = $2`, [guestId, r.table_id, extra]);
      extra = 0;
    }
  }
}

// ---------- RSVP → invited guest ----------
// Personal link (/rsvp?g=TOKEN) first; else phone; else exact name (case/space-insensitive, only when exactly one
// unlinked guest has it); else a new guest with side "unknown" for the admin to set.
async function guestByToken(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const r = await db.q(`SELECT id, name, party_size, rsvp_id FROM guests WHERE token = $1`, [token]);
  return r.rows[0] || null;
}

async function linkRsvp(rsvpId, guestToken) {
  return tx(async (c) => {
    const r = (await c.query(`SELECT id, name, phone, email, party_size FROM rsvps WHERE id = $1`, [rsvpId])).rows[0];
    if (!r) return null;
    let gid = null;
    if (typeof guestToken === 'string' && TOKEN_RE.test(guestToken)) {
      const g = (await c.query(`SELECT id, rsvp_id FROM guests WHERE token = $1`, [guestToken])).rows[0];
      if (g && (g.rsvp_id == null || g.rsvp_id === r.id)) {
        await c.query(`UPDATE guests SET rsvp_id = NULL, updated_at = now() WHERE rsvp_id = $1 AND id <> $2`, [r.id, g.id]);
        gid = g.id;
      }
    }
    if (!gid) {
      const cur = (await c.query(`SELECT id FROM guests WHERE rsvp_id = $1`, [r.id])).rows[0];
      if (cur) gid = cur.id;
    }
    if (!gid && r.phone) {
      const g = (await c.query(`SELECT id FROM guests WHERE phone = $1 AND rsvp_id IS NULL`, [r.phone])).rows[0];
      if (g) gid = g.id;
    }
    if (!gid) {
      const all = (await c.query(`SELECT id, name FROM guests WHERE rsvp_id IS NULL`)).rows.filter((g) => normName(g.name) === normName(r.name));
      if (all.length === 1) gid = all[0].id;
    }
    if (gid) {
      await c.query(`UPDATE guests SET rsvp_id = $2, updated_at = now() WHERE id = $1`, [gid, r.id]);
    } else {
      const phoneFree = r.phone ? !(await c.query(`SELECT 1 FROM guests WHERE phone = $1`, [r.phone])).rows.length : false;
      const ins = await c.query(
        `INSERT INTO guests(name, phone, email, side, party_size, token, rsvp_id, source)
         VALUES ($1, $2, $3, 'unknown', $4, $5, $6, 'rsvp') RETURNING id`,
        [r.name.slice(0, 120), phoneFree ? r.phone : null, (r.email || '').slice(0, 160), Math.min(Math.max(r.party_size || 1, 1), MAX_PARTY), newToken(), r.id]);
      gid = ins.rows[0].id;
    }
    await trimSeats(c, gid);
    return gid;
  });
}

// Once, on the first boot with this feature: every existing RSVP joins the guest list (new ones as side "unknown").
async function backfill() {
  if (await db.getSetting('guests_backfill_done')) return 0;
  const r = await db.q(`SELECT r.id FROM rsvps r WHERE NOT EXISTS (SELECT 1 FROM guests g WHERE g.rsvp_id = r.id) ORDER BY r.id`);
  for (const x of r.rows) await linkRsvp(x.id, null);
  await db.setSetting('guests_backfill_done', { at: new Date().toISOString(), linked: r.rows.length });
  return r.rows.length;
}

// ---------- guests (admin) ----------
function cleanGuest(b) {
  const err = onlyKeys(b, ['name', 'phone', 'email', 'side', 'partySize']);
  if (err) return { error: err };
  if (typeof b.name !== 'string') return { error: 'Name is required.' };
  const name = b.name.trim();
  if (!name) return { error: 'Name is required.' };
  if (name.length > 120) return { error: 'Name must be 120 characters or less.' };
  if (BAD_CHARS.test(name)) return { error: 'Name has characters that aren\'t allowed.' };
  let phone = null;
  if (b.phone != null && b.phone !== '') {
    if (typeof b.phone !== 'string') return { error: 'Phone must be text.' };
    phone = U.normalizePhone(b.phone);
    if (!phone) return { error: 'Phone must be a 10-digit US number (or leave it blank).' };
  }
  let email = '';
  if (b.email != null && b.email !== '') {
    if (typeof b.email !== 'string') return { error: 'Email must be text.' };
    email = b.email.trim();
    if (email.length > 160 || !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email)) return { error: 'That email address doesn\'t look right.' };
  }
  if (!SIDES.includes(b.side)) return { error: 'Side must be bride, groom, both or unknown.' };
  if (!intIn(b.partySize, 1, MAX_PARTY)) return { error: `Party size must be a whole number from 1 to ${MAX_PARTY}.` };
  return { data: { name, phone, email, side: b.side, party_size: b.partySize } };
}

async function addGuest(d) {
  return tx(async (c) => {
    const n = (await c.query(`SELECT count(*)::int AS n FROM guests`)).rows[0].n;
    if (n >= MAX_GUESTS) return { error: `The list is full (${MAX_GUESTS} parties max).`, code: 400 };
    if (d.phone && (await c.query(`SELECT 1 FROM guests WHERE phone = $1`, [d.phone])).rows.length) return { error: 'Another guest already has that phone number.', code: 409 };
    const r = await c.query(`INSERT INTO guests(name, phone, email, side, party_size, token, source) VALUES ($1,$2,$3,$4,$5,$6,'admin') RETURNING id`,
      [d.name, d.phone, d.email, d.side, d.party_size, newToken()]);
    return { id: r.rows[0].id };
  });
}

async function updateGuest(id, d) {
  return tx(async (c) => {
    if (d.phone && (await c.query(`SELECT 1 FROM guests WHERE phone = $1 AND id <> $2`, [d.phone, id])).rows.length) return { error: 'Another guest already has that phone number.', code: 409 };
    const r = await c.query(`UPDATE guests SET name=$2, phone=$3, email=$4, side=$5, party_size=$6, updated_at=now() WHERE id=$1 RETURNING id`,
      [id, d.name, d.phone, d.email, d.side, d.party_size]);
    if (!r.rows.length) return { error: 'Guest not found.', code: 404 };
    await trimSeats(c, id);
    return { ok: true };
  });
}

async function deleteGuest(id) {
  const r = await db.q(`DELETE FROM guests WHERE id = $1 RETURNING id`, [id]);
  return { deleted: r.rows.length > 0 };
}

// Admin hand-mark: yes (with how many are coming) / no / null = clear (back to the RSVP or "no response").
function cleanMark(b) {
  const err = onlyKeys(b, ['status', 'count']);
  if (err) return { error: err };
  if (!(b.status === 'yes' || b.status === 'no' || b.status === null)) return { error: 'Status must be yes, no or null.' };
  if (own(b, 'count') && b.count !== null && !intIn(b.count, 1, MAX_PARTY)) return { error: `Count must be a whole number from 1 to ${MAX_PARTY}.` };
  if (b.status !== 'yes' && own(b, 'count') && b.count !== null) return { error: 'Count only goes with yes.' };
  return { data: { status: b.status, count: b.status === 'yes' && intIn(b.count, 1, MAX_PARTY) ? b.count : null } };
}
async function markGuest(id, d) {
  return tx(async (c) => {
    const r = await c.query(`UPDATE guests SET manual_status=$2::text, manual_count=$3, manual_at=CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, updated_at=now() WHERE id=$1 RETURNING id`,
      [id, d.status, d.count]);
    if (!r.rows.length) return { error: 'Guest not found.', code: 404 };
    await trimSeats(c, id);
    return { ok: true };
  });
}

function cleanLock(b) {
  const err = onlyKeys(b, ['locked']);
  if (err) return { error: err };
  if (typeof b.locked !== 'boolean') return { error: 'locked must be true or false.' };
  return { data: { locked: b.locked } };
}
async function lockGuest(id, locked) {
  const r = await db.q(`UPDATE guests SET locked=$2, updated_at=now() WHERE id=$1 RETURNING id`, [id, locked]);
  return r.rows.length ? { ok: true } : { error: 'Guest not found.', code: 404 };
}

// Reminder taps (Text / Copy link / Copy all). A second tap within a minute doesn't count again.
async function markReminded(ids) {
  if (!ids.length) return 0;
  const r = await db.q(`UPDATE guests SET remind_count = remind_count + CASE WHEN reminded_at IS NULL OR reminded_at < now() - interval '60 seconds' THEN 1 ELSE 0 END,
      reminded_at = now(), updated_at = now() WHERE id = ANY($1::int[]) RETURNING id`, [ids]);
  return r.rows.length;
}

// ---------- import (paste / CSV) ----------
function parseDelimited(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delim = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
  const rows = [];
  let row = [], cell = '', inQ = false, line = 1, rowLine = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else { if (ch === '\n') line++; cell += ch; }
    } else if (ch === '"' && cell.trim() === '') { inQ = true; cell = ''; } else if (ch === delim) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push({ line: rowLine, cells: row }); row = []; cell = ''; line++; rowLine = line;
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push({ line: rowLine, cells: row }); }
  return rows.map((r) => ({ line: r.line, cells: r.cells.map((x) => x.trim()) })).filter((r) => r.cells.some((x) => x !== ''));
}
const HEAD = {
  name: ['name', 'names', 'guest', 'guest name', 'guests name', 'party name', 'full name', 'household', 'invitee'],
  phone: ['phone', 'mobile', 'cell', 'phone number', 'mobile phone', 'cell phone', 'mobile number', 'telephone'],
  side: ['side', 'bride or groom', 'bride/groom'],
  size: ['party size', 'size', 'count', 'guests', 'party', 'seats', 'number', '#', 'qty', 'number of guests', 'headcount'],
  email: ['email', 'e-mail', 'email address'],
};
function parseSide(v, c) {
  const s = normName(v).replace(/[’']/g, '').replace(/\s*side$/, '');
  if (!s || s === 'unknown' || s === '?') return 'unknown';
  if (['b', 'bride', 'brides'].includes(s)) return 'bride';
  if (['g', 'groom', 'grooms'].includes(s)) return 'groom';
  if (['both', 'shared', 'mutual', 'b&g', 'bg', 'either', 'both sides'].includes(s)) return 'both';
  const bn = normName(c && c.brideName), pn = normName(c && c.partnerName);
  if (bn && (s === bn || s === bn + 's')) return 'bride';
  if (pn && (s === pn || s === pn + 's')) return 'groom';
  return null;
}
function parseImport(text, content) {
  if (typeof text !== 'string' || !text.trim()) return { error: 'Paste your list first.' };
  if (text.length > IMPORT_MAX_CHARS) return { error: 'That list is too long (200,000 characters max). Split it into parts.' };
  const rows = parseDelimited(text.replace(/^\uFEFF/, ''));
  if (!rows.length) return { error: 'Paste your list first.' };
  let map = { name: 0, phone: 1, side: 2, size: 3, email: 4 };
  const h = rows[0].cells.map((x) => normName(x).replace(/[:*]/g, ''));
  if (h.some((x) => HEAD.name.includes(x))) {
    map = {};
    for (const [k, names] of Object.entries(HEAD)) map[k] = h.findIndex((x) => names.includes(x));
    rows.shift();
  }
  if (rows.length > IMPORT_MAX_ROWS) return { error: `Up to ${IMPORT_MAX_ROWS} rows at a time.` };
  const out = [], errors = [];
  const seenPhone = new Set(), seenName = new Set();
  const get = (r, k) => (map[k] != null && map[k] >= 0 ? (r.cells[map[k]] || '') : '');
  for (const r of rows) {
    const name = get(r, 'name');
    const fail = (error) => errors.push({ line: r.line, name: name.slice(0, 60), error });
    if (!name) { fail('Missing name.'); continue; }
    if (name.length > 120) { fail('Name is longer than 120 characters.'); continue; }
    if (BAD_CHARS.test(name)) { fail('Name has characters that aren\'t allowed.'); continue; }
    const rawPhone = get(r, 'phone');
    let phone = null;
    if (rawPhone) { phone = U.normalizePhone(rawPhone); if (!phone) { fail(`Phone "${rawPhone.slice(0, 30)}" isn't a 10-digit US number.`); continue; } }
    const side = parseSide(get(r, 'side'), content);
    if (!side) { fail(`Side "${get(r, 'side').slice(0, 30)}" should be bride, groom or both.`); continue; }
    const rawSize = get(r, 'size');
    let size = 1;
    if (rawSize) { if (!/^\d{1,2}$/.test(rawSize) || +rawSize < 1 || +rawSize > MAX_PARTY) { fail(`Party size "${rawSize.slice(0, 10)}" should be 1–${MAX_PARTY}.`); continue; } size = +rawSize; }
    const email = get(r, 'email');
    if (email && (email.length > 160 || !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email))) { fail('Email doesn\'t look right.'); continue; }
    if (phone && seenPhone.has(phone)) { fail('Same phone as an earlier row.'); continue; }
    if (!phone && seenName.has(normName(name))) { fail('Listed twice.'); continue; }
    if (phone) seenPhone.add(phone);
    seenName.add(normName(name));
    out.push({ line: r.line, name, phone, side, party_size: size, email });
  }
  return { rows: out, errors };
}

// Same list pasted again changes nothing: rows match existing guests by phone, else by name (only if exactly one).
async function importGuests(rows) {
  return tx(async (c) => {
    const existing = (await c.query(`SELECT id, name, phone, email, side, party_size FROM guests`)).rows;
    const byPhone = new Map(existing.filter((g) => g.phone).map((g) => [g.phone, g]));
    const byName = new Map();
    existing.forEach((g) => { const k = normName(g.name); byName.set(k, byName.has(k) ? 'many' : g); });
    let added = 0, updated = 0, unchanged = 0;
    const errors = [];
    let count = existing.length;
    for (const r of rows) {
      let g = r.phone ? byPhone.get(r.phone) : null;
      if (!g) { const n = byName.get(normName(r.name)); if (n && n !== 'many' && (!r.phone || !n.phone)) g = n; }
      if (g) {
        const next = { side: r.side === 'unknown' ? g.side : r.side, party_size: r.party_size, email: r.email || g.email, phone: g.phone || r.phone };
        if (next.side === g.side && next.party_size === g.party_size && next.email === g.email && next.phone === g.phone) { unchanged++; continue; }
        if (!g.phone && next.phone && byPhone.has(next.phone)) next.phone = null;
        await c.query(`UPDATE guests SET side=$2, party_size=$3, email=$4, phone=$5, updated_at=now() WHERE id=$1`, [g.id, next.side, next.party_size, next.email, next.phone]);
        Object.assign(g, next);
        if (next.phone) byPhone.set(next.phone, g);
        await trimSeats(c, g.id);
        updated++;
      } else {
        if (count >= MAX_GUESTS) { errors.push({ line: r.line, name: r.name.slice(0, 60), error: `The list is full (${MAX_GUESTS} max).` }); continue; }
        const ins = await c.query(`INSERT INTO guests(name, phone, email, side, party_size, token, source) VALUES ($1,$2,$3,$4,$5,$6,'import') RETURNING id`,
          [r.name, r.phone, r.email, r.side, r.party_size, newToken()]);
        const ng = { id: ins.rows[0].id, name: r.name, phone: r.phone, email: r.email, side: r.side, party_size: r.party_size };
        if (r.phone) byPhone.set(r.phone, ng);
        const k = normName(r.name);
        byName.set(k, byName.has(k) ? 'many' : ng);
        count++;
        added++;
      }
    }
    return { added, updated, unchanged, errors };
  });
}

// ---------- tables ----------
function cleanTable(b, partial) {
  const err = onlyKeys(b, partial ? ['name', 'shape', 'capacity', 'side', 'x', 'y', 'locked'] : ['name', 'shape', 'capacity', 'side', 'x', 'y']);
  if (err) return { error: err };
  const out = {};
  if (!partial || own(b, 'name')) {
    if (typeof b.name !== 'string' || !b.name.trim()) return { error: 'Table name is required.' };
    if (b.name.trim().length > 40) return { error: 'Table name must be 40 characters or less.' };
    if (BAD_CHARS.test(b.name)) return { error: 'Table name has characters that aren\'t allowed.' };
    out.name = b.name.trim();
  }
  if (!partial || own(b, 'shape')) { if (!SHAPES.includes(b.shape)) return { error: 'Shape must be round or rect.' }; out.shape = b.shape; }
  if (!partial || own(b, 'capacity')) { if (!intIn(b.capacity, 1, MAX_CAP)) return { error: `Seats must be a whole number from 1 to ${MAX_CAP}.` }; out.capacity = b.capacity; }
  if (!partial || own(b, 'side')) { if (!TABLE_SIDES.includes(b.side)) return { error: 'Table side must be bride, groom or both.' }; out.side = b.side; }
  if (own(b, 'locked')) { if (typeof b.locked !== 'boolean') return { error: 'locked must be true or false.' }; out.locked = b.locked; }
  if (own(b, 'x') !== own(b, 'y')) return { error: 'Send both x and y.' };
  for (const k of ['x', 'y']) {
    if (own(b, k)) {
      if (typeof b[k] !== 'number' || !Number.isFinite(b[k]) || b[k] < 0 || b[k] > 1) return { error: 'Position must be between 0 and 1.' };
      out[k] = Math.round(b[k] * 10000) / 10000;
    }
  }
  if (partial && !Object.keys(out).length) return { error: 'Nothing to change.' };
  return { data: out };
}

async function addTable(d) {
  return tx(async (c) => {
    const n = (await c.query(`SELECT count(*)::int AS n, coalesce(max(sort), 0) AS s FROM seating_tables`)).rows[0];
    if (n.n >= MAX_TABLES) return { error: `${MAX_TABLES} tables max.`, code: 400 };
    const pos = d.x != null && d.y != null ? { x: d.x, y: d.y } : freeSpot(d.side, (await c.query(`SELECT x, y FROM seating_tables`)).rows);
    const r = await c.query(`INSERT INTO seating_tables(name, shape, capacity, side, x, y, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [d.name, d.shape, d.capacity, d.side, pos.x, pos.y, n.s + 1]);
    return { id: r.rows[0].id };
  });
}

async function updateTable(id, d) {
  return tx(async (c) => {
    const t = (await c.query(`SELECT id FROM seating_tables WHERE id = $1`, [id])).rows[0];
    if (!t) return { error: 'Table not found.', code: 404 };
    if (d.capacity != null) {
      const used = (await c.query(`SELECT coalesce(sum(seats), 0)::int AS n FROM seat_assignments WHERE table_id = $1`, [id])).rows[0].n;
      if (d.capacity < used) return { error: `${used} seats are taken at this table — move someone first.`, code: 409 };
    }
    const keys = Object.keys(d); // validated keys only (cleanTable)
    await c.query(`UPDATE seating_tables SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => d[k])]);
    return { ok: true };
  });
}

async function deleteTable(id) {
  const r = await db.q(`DELETE FROM seating_tables WHERE id = $1 RETURNING id`, [id]);
  return { deleted: r.rows.length > 0 };
}

// Seat a party at a table. Default: the whole party moves there (needs room for all). split:true seats as many as
// fit there and keeps the party's other seats. tableId null = take the party off every table.
function cleanAssign(b) {
  const err = onlyKeys(b, ['guestId', 'tableId', 'split']);
  if (err) return { error: err };
  if (!isId(b.guestId)) return { error: 'Pick a guest.' };
  if (!(b.tableId === null || isId(b.tableId))) return { error: 'Pick a table.' };
  if (own(b, 'split') && typeof b.split !== 'boolean') return { error: 'split must be true or false.' };
  return { data: { guestId: b.guestId, tableId: b.tableId, split: b.split === true } };
}
const wantOf = (g) => { const st = statusOf(g); return Math.max(needOf(st, g), st.status === 'no' ? g.party_size : 1); };
async function assign(d) {
  return tx(async (c) => {
    const g = (await c.query(`${GUEST_SQL} WHERE g.id = $1`, [d.guestId])).rows[0];
    if (!g) return { error: 'Guest not found.', code: 404 };
    if (d.tableId === null) { await c.query(`DELETE FROM seat_assignments WHERE guest_id = $1`, [g.id]); return { ok: true, seats: 0 }; }
    const t = (await c.query(`SELECT id, name, capacity FROM seating_tables WHERE id = $1`, [d.tableId])).rows[0];
    if (!t) return { error: 'Table not found.', code: 404 };
    const want = wantOf(g);
    const mine = (await c.query(`SELECT table_id, seats FROM seat_assignments WHERE guest_id = $1`, [g.id])).rows;
    const here = (mine.find((x) => x.table_id === t.id) || { seats: 0 }).seats;
    const used = (await c.query(`SELECT coalesce(sum(seats), 0)::int AS n FROM seat_assignments WHERE table_id = $1`, [t.id])).rows[0].n;
    const free = t.capacity - used + here;
    if (!d.split) {
      if (here === want && mine.length === 1) return { ok: true, seats: want, unchanged: true };
      if (free < want) return { error: `${t.name} has ${free} free seat${free === 1 ? '' : 's'} — this party needs ${want}.`, code: 409, free };
      await c.query(`DELETE FROM seat_assignments WHERE guest_id = $1 AND table_id <> $2`, [g.id, t.id]);
      await c.query(`INSERT INTO seat_assignments(guest_id, table_id, seats) VALUES ($1,$2,$3)
        ON CONFLICT (guest_id, table_id) DO UPDATE SET seats = EXCLUDED.seats, updated_at = now()`, [g.id, t.id, want]);
      return { ok: true, seats: want };
    }
    const elsewhere = mine.filter((x) => x.table_id !== t.id).reduce((s, x) => s + x.seats, 0);
    const n = Math.min(free, want - elsewhere);
    if (n <= 0) return { error: free <= 0 ? `${t.name} is full.` : 'This party already has all its seats.', code: 409, free };
    await c.query(`INSERT INTO seat_assignments(guest_id, table_id, seats) VALUES ($1,$2,$3)
      ON CONFLICT (guest_id, table_id) DO UPDATE SET seats = EXCLUDED.seats, updated_at = now()`, [g.id, t.id, n]);
    return { ok: true, seats: n };
  });
}

// Swap two seated parties (each at one table). Checks both tables still fit afterwards.
function cleanSwap(b) {
  const err = onlyKeys(b, ['a', 'b']);
  if (err) return { error: err };
  if (!isId(b.a) || !isId(b.b) || b.a === b.b) return { error: 'Pick two different guests.' };
  return { data: { a: b.a, b: b.b } };
}
async function swap(d) {
  return tx(async (c) => {
    const rows = (await c.query(`SELECT guest_id, table_id, seats FROM seat_assignments WHERE guest_id = ANY($1::int[])`, [[d.a, d.b]])).rows;
    const ra = rows.filter((x) => x.guest_id === d.a), rb = rows.filter((x) => x.guest_id === d.b);
    if (ra.length !== 1 || rb.length !== 1) return { error: 'Both parties need to be seated at one table each to swap.', code: 409 };
    const A = ra[0], B = rb[0];
    if (A.table_id === B.table_id) return { ok: true, unchanged: true };
    const tb = (await c.query(`SELECT t.id, t.name, t.capacity, coalesce((SELECT sum(seats) FROM seat_assignments s WHERE s.table_id = t.id), 0)::int AS used
      FROM seating_tables t WHERE t.id = ANY($1::int[])`, [[A.table_id, B.table_id]])).rows;
    const ta = tb.find((t) => t.id === A.table_id), tbb = tb.find((t) => t.id === B.table_id);
    if (ta.used - A.seats + B.seats > ta.capacity) return { error: `${ta.name} would be over its ${ta.capacity} seats.`, code: 409 };
    if (tbb.used - B.seats + A.seats > tbb.capacity) return { error: `${tbb.name} would be over its ${tbb.capacity} seats.`, code: 409 };
    await c.query(`UPDATE seat_assignments SET table_id = $2, updated_at = now() WHERE guest_id = $1`, [d.a, B.table_id]);
    await c.query(`UPDATE seat_assignments SET table_id = $2, updated_at = now() WHERE guest_id = $1`, [d.b, A.table_id]);
    return { ok: true };
  });
}

// ---------- undo snapshot (last Reorder / Auto-seat) ----------
async function snapshot(c, kind) {
  const t = (await c.query(`SELECT id, name, shape, capacity, side, x, y, sort, locked FROM seating_tables ORDER BY id`)).rows;
  const a = (await c.query(`SELECT guest_id, table_id, seats FROM seat_assignments`)).rows.map((x) => [x.guest_id, x.table_id, x.seats]);
  await c.query(`INSERT INTO settings(key, value, updated_at) VALUES ('seating_undo', $1, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ kind, at: new Date().toISOString(), tables: t, assign: a })]);
}
async function undoInfo() {
  const s = await db.getSetting('seating_undo');
  return s && s.at ? { kind: s.kind, at: s.at } : null;
}
// Put the tables and seats back exactly as they were before the last Reorder / Auto-seat. Guests deleted since
// stay deleted; tables deleted since come back (empty unless the snapshot seats someone there).
async function undo() {
  return tx(async (c) => {
    const s = (await c.query(`SELECT value FROM settings WHERE key = 'seating_undo'`)).rows[0];
    if (!s || !s.value || !s.value.at) return { error: 'Nothing to undo.', code: 409 };
    const snap = s.value;
    const now = (await c.query(`SELECT id FROM seating_tables`)).rows.map((x) => x.id);
    const keep = new Set(snap.tables.map((t) => t.id));
    for (const id of now) if (!keep.has(id)) await c.query(`DELETE FROM seating_tables WHERE id = $1`, [id]);
    const idMap = new Map();
    for (const t of snap.tables) {
      const r = await c.query(`UPDATE seating_tables SET name=$2, shape=$3, capacity=$4, side=$5, x=$6, y=$7, sort=$8, locked=$9, updated_at=now() WHERE id=$1 RETURNING id`,
        [t.id, t.name, t.shape, t.capacity, t.side, t.x, t.y, t.sort, t.locked]);
      if (r.rows.length) idMap.set(t.id, t.id);
      else {
        const ins = await c.query(`INSERT INTO seating_tables(name, shape, capacity, side, x, y, sort, locked) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [t.name, t.shape, t.capacity, t.side, t.x, t.y, t.sort, t.locked]);
        idMap.set(t.id, ins.rows[0].id);
      }
    }
    await c.query(`DELETE FROM seat_assignments`);
    const guests = new Set((await c.query(`SELECT id FROM guests`)).rows.map((x) => x.id));
    for (const [g, t, n] of snap.assign) {
      if (!guests.has(g) || !idMap.has(t)) continue;
      await c.query(`INSERT INTO seat_assignments(guest_id, table_id, seats) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [g, idMap.get(t), n]);
    }
    await c.query(`DELETE FROM settings WHERE key = 'seating_undo'`);
    return { ok: true, kind: snap.kind };
  });
}

// ---------- floor-plan spots (fractions of the room, 0–1) ----------
// Room: head table across the top, dance floor in the middle, bride side left, groom side right.
function gridSpots(k, x0, x1, y0, y1) {
  if (k <= 0) return [];
  const w = x1 - x0, h = y1 - y0;
  const cols = Math.min(k, Math.max(1, Math.round(Math.sqrt((k * w) / h))));
  const rows = Math.ceil(k / cols);
  const out = [];
  for (let i = 0; i < k; i++) {
    const r = Math.floor(i / cols), col = i % cols;
    out.push({ x: +(x0 + (w * (col + 0.5)) / cols).toFixed(4), y: +(y0 + (h * (r + 0.5)) / rows).toFixed(4) });
  }
  return out;
}
function sideSpots(side, k) {
  if (side === 'bride') return gridSpots(k, 0.04, 0.35, 0.2, 0.96);
  if (side === 'groom') return gridSpots(k, 0.65, 0.96, 0.2, 0.96);
  return gridSpots(k, 0.38, 0.62, 0.5, 0.96);
}
function mixedSpots(k) {
  let spots = [];
  for (let n = k + 2, tries = 0; tries < 40 && spots.length < k; tries++, n += 2) {
    spots = gridSpots(n, 0.05, 0.95, 0.2, 0.96).filter((p) => !(Math.abs(p.x - 0.5) < 0.17 && p.y < 0.45));
  }
  return spots.slice(0, k);
}
// A spot for one new table on its side that isn't right on top of another table.
function freeSpot(side, taken) {
  for (let k = 4; k <= 60; k += 2) {
    const s = sideSpots(side, k).find((p) => taken.every((t) => Math.hypot(t.x - p.x, t.y - p.y) > 0.13));
    if (s) return s;
  }
  return side === 'groom' ? { x: 0.8, y: 0.6 } : side === 'bride' ? { x: 0.2, y: 0.6 } : { x: 0.5, y: 0.7 };
}

// Shared seat-filling. tables: [{id, side, capacity}], free: Map(tableId → free seats). Parties: bigger first,
// bride → groom → both → unknown. Best fit (the fullest table that still fits the whole party) so seats freed
// by declines get used. A party bigger than every table is split across the roomiest tables (flagged).
function fill(c, items, tables, free, { mixed, keepTogether, splitBig }) {
  const order = { bride: 0, groom: 1, both: 2, unknown: 3 };
  items.sort((a, b) => order[a.g.side] - order[b.g.side] || b.rem - a.rem || a.g.name.localeCompare(b.g.name));
  const open = tables.filter((t) => !t.locked);
  const candFor = (g) => {
    if (mixed) return open;
    if (g.side === 'bride' || g.side === 'groom') return open.filter((t) => t.side === g.side || t.side === 'both');
    const room = (s) => open.filter((t) => t.side === s).reduce((n, t) => n + free.get(t.id), 0);
    const first = room('bride') >= room('groom') ? 'bride' : 'groom';
    return [...open.filter((t) => t.side === 'both'), ...open.filter((t) => t.side === first), ...open.filter((t) => t.side !== first && t.side !== 'both')];
  };
  const out = { people: 0, parties: 0, left: [], split: [], writes: [] };
  const put = (g, t, n) => { out.writes.push([g.id, t.id, n]); free.set(t.id, free.get(t.id) - n); out.people += n; };
  for (const item of items) {
    const { g } = item;
    let rem = item.rem;
    const cand = candFor(g);
    const homeIds = new Set((item.home || []).map((s) => s.tableId));
    const home = cand.find((t) => homeIds.has(t.id) && free.get(t.id) >= rem);
    const fit = home || cand.filter((t) => free.get(t.id) >= rem).sort((a, b) => free.get(a.id) - free.get(b.id) || a.sort - b.sort)[0];
    if (fit) { put(g, fit, rem); out.parties++; continue; }
    const biggest = cand.reduce((m, t) => Math.max(m, t.capacity), 0);
    const maySplit = !keepTogether || (splitBig && rem > biggest);
    if (!maySplit) { out.left.push({ id: g.id, name: g.name, need: rem }); continue; }
    const roomy = cand.filter((t) => free.get(t.id) > 0).sort((a, b) => free.get(b.id) - free.get(a.id));
    const before = rem;
    for (const t of roomy) { if (rem <= 0) break; const n = Math.min(rem, free.get(t.id)); put(g, t, n); rem -= n; }
    if (rem < before) out.split.push({ id: g.id, name: g.name, size: before });
    if (rem > 0) out.left.push({ id: g.id, name: g.name, need: rem }); else out.parties++;
  }
  return out;
}
async function writeSeats(c, writes) {
  for (const [g, t, n] of writes) {
    await c.query(`INSERT INTO seat_assignments(guest_id, table_id, seats) VALUES ($1,$2,$3)
      ON CONFLICT (guest_id, table_id) DO UPDATE SET seats = seat_assignments.seats + EXCLUDED.seats, updated_at = now()`, [g, t, n]);
  }
}
async function saveReorderBase(c, guests) {
  const st = {};
  guests.forEach((g) => { st[g.id] = stKey(g); });
  await c.query(`INSERT INTO settings(key, value, updated_at) VALUES ('seating_reorder_base', $1, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ at: new Date().toISOString(), st })]);
}

// ---------- Reorder: rebuild the chart from the current replies ----------
// Can't make it → off the chart ("Not attending"). Attending → re-seated, each party together at one table with its
// RSVP count, on its side (bride left, groom right, both anywhere left). No response → kept in their seats
// (keepNoResponse, default) or moved to "Not seated". Locked parties and locked tables are never touched.
// Uses the existing tables (no new ones); dryRun returns the summary for the confirm dialog.
function cleanReorder(b) {
  const err = onlyKeys(b, ['keepNoResponse', 'dryRun']);
  if (err) return { error: err };
  if (typeof b.keepNoResponse !== 'boolean') return { error: 'keepNoResponse must be true or false.' };
  if (own(b, 'dryRun') && typeof b.dryRun !== 'boolean') return { error: 'dryRun must be true or false.' };
  return { data: { keepNoResponse: b.keepNoResponse, dryRun: b.dryRun === true } };
}
async function reorder(o) {
  return tx(async (c) => {
    const st = await loadAll(c);
    const lockedT = new Set(st.tables.filter((t) => t.locked).map((t) => t.id));
    const free = new Map(st.tables.map((t) => [t.id, t.capacity]));
    const keepRows = []; // [g, t, n] that stay as they are
    let removed = 0, removedPeople = 0, noResp = 0, noRespSeated = 0;
    const items = [];
    for (const g of st.guests) {
      const fixed = g.locked ? g.seats : g.seats.filter((s) => lockedT.has(s.tableId));
      fixed.forEach((s) => { keepRows.push([g.id, s.tableId, s.seats]); free.set(s.tableId, free.get(s.tableId) - s.seats); });
      if (g.locked) continue;
      const fixedN = fixed.reduce((s, x) => s + x.seats, 0);
      const loose = g.seats.filter((s) => !lockedT.has(s.tableId));
      if (g.status === 'no') { if (loose.length) { removed++; removedPeople += loose.reduce((s, x) => s + x.seats, 0); } continue; }
      if (g.status === 'none') {
        noResp++;
        if (o.keepNoResponse) {
          loose.forEach((s) => { keepRows.push([g.id, s.tableId, s.seats]); free.set(s.tableId, free.get(s.tableId) - s.seats); });
          if (loose.length || fixedN) noRespSeated++;
        }
        continue;
      }
      const rem = g.coming - fixedN;
      if (rem > 0) items.push({ g, rem, home: [] });
    }
    for (const [k, v] of free) if (v < 0) free.set(k, 0); // a table over capacity before (shouldn't happen)
    const r = fill(c, items, st.tables, free, { mixed: false, keepTogether: true, splitBig: true });
    const attendingPeople = st.guests.filter((g) => g.status === 'yes').reduce((s, g) => s + g.coming, 0);
    const usedTables = new Set([...keepRows.filter(([g]) => st.guests.find((x) => x.id === g && x.status === 'yes')).map((x) => x[1]), ...r.writes.map((x) => x[1])]);
    const summary = {
      attendingPeople, attendingParties: st.guests.filter((g) => g.status === 'yes').length,
      seatedPeople: r.people + keepRows.filter(([g]) => (st.guests.find((x) => x.id === g) || {}).status === 'yes').reduce((s, x) => s + x[2], 0),
      tablesUsed: usedTables.size, removedParties: removed, removedPeople,
      noResponse: noResp, noResponseHeld: o.keepNoResponse ? noRespSeated : 0, noResponseNotSeated: noResp - (o.keepNoResponse ? noRespSeated : 0),
      left: r.left, split: r.split, lockedParties: st.guests.filter((g) => g.locked).length, lockedTables: lockedT.size,
    };
    if (o.dryRun) return { ok: true, dryRun: true, summary };
    await snapshot(c, 'reorder');
    await c.query(`DELETE FROM seat_assignments`);
    await writeSeats(c, keepRows);
    await writeSeats(c, r.writes);
    await saveReorderBase(c, st.guests);
    return { ok: true, summary };
  });
}

// ---------- Auto-seat ----------
function cleanAuto(b) {
  const err = onlyKeys(b, ['tables', 'seatsPerTable', 'shape', 'split', 'keepTogether', 'reseat']);
  if (err) return { error: err };
  if (!intIn(b.tables, 1, 100)) return { error: 'Number of tables must be 1–100.' };
  if (!intIn(b.seatsPerTable, 2, MAX_CAP)) return { error: `Seats per table must be 2–${MAX_CAP}.` };
  if (!SHAPES.includes(b.shape)) return { error: 'Shape must be round or rect.' };
  if (!['sides', 'mixed'].includes(b.split)) return { error: 'Split must be sides or mixed.' };
  if (typeof b.keepTogether !== 'boolean' || typeof b.reseat !== 'boolean') return { error: 'keepTogether and reseat must be true or false.' };
  return { data: b };
}

// Seats everyone not seated yet (attending + no response; "can't make it" is skipped) without moving anyone,
// adding tables up to the count asked for. reseat = start over (locked parties/tables stay as they are).
async function autoSeat(o) {
  return tx(async (c) => {
    const st = await loadAll(c);
    await snapshot(c, 'auto');
    const lockedT = new Set(st.tables.filter((t) => t.locked).map((t) => t.id));
    let tables = st.tables.slice();
    let guests = st.guests;
    let removed = 0, created = 0;
    if (o.reseat) {
      await c.query(`DELETE FROM seat_assignments s USING guests g WHERE g.id = s.guest_id AND NOT g.locked
        AND NOT EXISTS (SELECT 1 FROM seating_tables t WHERE t.id = s.table_id AND t.locked)`);
      guests = guests.map((g) => {
        const seats = g.locked ? g.seats : g.seats.filter((s) => lockedT.has(s.tableId));
        return { ...g, seats, seated: seats.reduce((n, s) => n + s.seats, 0) };
      });
      // Keep the first N unlocked tables (names kept), apply size/shape, drop the extra ones that are now empty.
      const occupied = new Set(guests.flatMap((g) => g.seats.map((s) => s.tableId)));
      const open = tables.filter((t) => !t.locked);
      for (const t of open.slice(Math.max(0, o.tables - lockedT.size))) {
        if (occupied.has(t.id)) continue;
        await c.query(`DELETE FROM seating_tables WHERE id = $1`, [t.id]);
        tables = tables.filter((x) => x.id !== t.id);
        removed++;
      }
      tables.filter((t) => !t.locked).forEach((t) => { t.capacity = Math.max(o.seatsPerTable, 1); t.shape = o.shape; });
    }
    const todo = guests.filter((g) => g.status !== 'no' && !g.locked && g.need > g.seated).map((g) => ({ g, rem: g.need - g.seated, home: g.seats }));
    const used = new Map();
    guests.forEach((g) => g.seats.forEach((s) => used.set(s.tableId, (used.get(s.tableId) || 0) + s.seats)));
    // Too-small capacity after a resize on a table someone still sits at (locked party): keep it big enough.
    tables.forEach((t) => { if ((used.get(t.id) || 0) > t.capacity) t.capacity = used.get(t.id); });
    const addN = Math.max(0, Math.min(o.tables, MAX_TABLES) - tables.length);
    const demand = { bride: 0, groom: 0 };
    todo.forEach(({ g, rem }) => { if (g.side === 'bride' || g.side === 'groom') demand[g.side] += rem; else { demand.bride += rem / 2; demand.groom += rem / 2; } });
    const freeOn = (side) => tables.filter((t) => !t.locked && (t.side === side || t.side === 'both')).reduce((s, t) => s + (side === t.side ? 1 : 0.5) * Math.max(0, t.capacity - (used.get(t.id) || 0)), 0);
    let nb = 0;
    if (o.split === 'sides') {
      const gapB = Math.max(0, demand.bride - freeOn('bride')), gapG = Math.max(0, demand.groom - freeOn('groom'));
      nb = gapB + gapG > 0 ? Math.round((addN * gapB) / (gapB + gapG)) : Math.ceil(addN / 2);
    }
    let maxNum = tables.reduce((m, t) => { const x = /^Table (\d+)$/.exec(t.name); return x ? Math.max(m, +x[1]) : m; }, 0);
    const taken = new Set(tables.map((t) => t.name));
    let sort = tables.reduce((m, t) => Math.max(m, t.sort), 0);
    for (let i = 0; i < addN; i++) {
      const side = o.split === 'mixed' ? 'both' : i < nb ? 'bride' : 'groom';
      let name;
      do { name = `Table ${++maxNum}`; } while (taken.has(name));
      taken.add(name);
      const r = await c.query(`INSERT INTO seating_tables(name, shape, capacity, side, x, y, sort) VALUES ($1,$2,$3,$4,0.5,0.6,$5) RETURNING id`,
        [name, o.shape, o.seatsPerTable, side, ++sort]);
      tables.push({ id: r.rows[0].id, name, shape: o.shape, capacity: o.seatsPerTable, side, sort, x: 0.5, y: 0.6, locked: false, fresh: true });
      created++;
    }
    // Sides + spots: a redo lays out every unlocked table; otherwise only the new ones get spots.
    const open = tables.filter((t) => !t.locked);
    if (o.reseat) {
      if (o.split === 'mixed') open.forEach((t) => { t.side = 'both'; });
      else {
        const nB = Math.round((open.length * (demand.bride || 1)) / ((demand.bride || 1) + (demand.groom || 1)));
        open.forEach((t, i) => { t.side = i < nB ? 'bride' : 'groom'; });
      }
    }
    const lay = o.reseat ? open : tables.filter((t) => t.fresh);
    if (o.split === 'mixed' && o.reseat) mixedSpots(lay.length).forEach((p, i) => Object.assign(lay[i], p));
    else if (o.reseat) {
      for (const side of TABLE_SIDES) {
        const mine = lay.filter((t) => t.side === side);
        sideSpots(side, mine.length).forEach((p, i) => Object.assign(mine[i], p));
      }
    } else {
      // A side with no tables yet gets a neat grid; a side that's already arranged gets each new table in the
      // nearest open spot (existing tables never move).
      const taken = tables.filter((t) => !t.fresh).map((t) => ({ x: t.x, y: t.y }));
      for (const side of TABLE_SIDES) {
        const mine = lay.filter((t) => t.side === side);
        if (!mine.length) continue;
        if (!tables.some((t) => !t.fresh && t.side === side)) {
          const spots = side === 'both' && o.split === 'mixed' ? mixedSpots(mine.length) : sideSpots(side, mine.length);
          mine.forEach((t, i) => { Object.assign(t, spots[i]); taken.push({ x: t.x, y: t.y }); });
        } else for (const t of mine) { Object.assign(t, freeSpot(t.side, taken)); taken.push({ x: t.x, y: t.y }); }
      }
    }
    for (const t of lay) await c.query(`UPDATE seating_tables SET x=$2, y=$3, side=$4, capacity=$5, shape=$6, updated_at=now() WHERE id=$1`, [t.id, t.x, t.y, t.side, t.capacity, t.shape]);
    const free = new Map(tables.map((t) => [t.id, t.capacity - (used.get(t.id) || 0)]));
    const r = fill(c, todo, tables, free, { mixed: o.split === 'mixed', keepTogether: o.keepTogether, splitBig: false });
    await writeSeats(c, r.writes);
    return {
      ok: true, seatedPeople: r.people, seatedParties: r.parties, left: r.left, split: r.split, tablesCreated: created, tablesRemoved: removed,
      declinedSkipped: guests.filter((g) => g.status === 'no' && g.seated === 0).length,
    };
  });
}

// ---------- reminders ----------
const REMIND_MAX = 300;
const REMIND_DEFAULT = 'Hi {name}! {couple} are getting married {date} and would love to know if you can make it. Please RSVP here: {link}';
function remindText(tpl, vars) {
  let t = typeof tpl === 'string' && tpl.trim() ? tpl.trim() : REMIND_DEFAULT;
  if (!t.includes('{link}')) t += ' {link}';
  return t.replace(/\{(name|couple|date|link)\}/g, (m, k) => vars[k] || '').replace(/[ \t]+([!.,?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}

module.exports = {
  SIDES, TABLE_SIDES, SHAPES, MAX_PARTY, REMIND_MAX, REMIND_DEFAULT, BAD_CHARS, TOKEN_RE,
  parseId, onlyKeys, loadAll, version, changesSinceReorder, statusOf, guestByToken, linkRsvp, backfill,
  cleanGuest, addGuest, updateGuest, deleteGuest, cleanMark, markGuest, cleanLock, lockGuest, markReminded,
  parseImport, importGuests, cleanTable, addTable, updateTable, deleteTable, cleanAssign, assign, cleanSwap, swap,
  cleanReorder, reorder, cleanAuto, autoSeat, undo, undoInfo, remindText,
};
