'use strict';

// Normalize a US phone number to E.164 (+1XXXXXXXXXX). Returns null if invalid.
function normalizePhone(input) {
  if (input == null) return null;
  const s = String(input).trim();
  if (!s) return null;
  let digits = s.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  if (digits.length !== 10) return null;
  if (/^[01]/.test(digits)) return null; // US area codes never start with 0/1
  return '+1' + digits;
}

function prettyPhone(e164) {
  if (!e164) return '';
  const d = e164.replace(/^\+1/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : e164;
}

function isHttpUrl(u) {
  try {
    const p = new URL(String(u));
    return p.protocol === 'http:' || p.protocol === 'https:';
  } catch {
    return false;
  }
}

// Offset (ms) of a time zone at a given UTC instant.
function tzOffsetMs(utcMs, tz) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

// Convert a wall-clock date ("2027-06-12") + time ("16:00") in tz to a UTC Date.
function zonedToUtc(dateStr, timeStr, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  if (!m) return null;
  const t = /^(\d{1,2}):(\d{2})$/.exec(timeStr || '') || [null, '0', '00'];
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +t[1], +t[2]);
  let zone = tz;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = 'America/Chicago'; }
  let off = tzOffsetMs(guess, zone);
  let utc = guess - off;
  const off2 = tzOffsetMs(utc, zone);
  if (off2 !== off) utc = guess - off2;
  return new Date(utc);
}

function isValidTz(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function initials(a, b) {
  const f = (s) => (String(s || '').trim()[0] || '').toUpperCase();
  return [f(a), f(b)].filter(Boolean);
}

function clampStr(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

// Simple in-memory fixed-window rate limiter.
function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return function check(key) {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) { h = { count: 0, reset: now + windowMs }; hits.set(key, h); }
    h.count++;
    return h.count <= max;
  };
}

function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralize spreadsheet formulas
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

module.exports = {
  normalizePhone, prettyPhone, isHttpUrl, zonedToUtc, isValidTz, escHtml, initials,
  clampStr, rateLimiter, csvCell,
};
