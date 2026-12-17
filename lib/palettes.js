'use strict';
// Saved ("my") color palettes, shown in Admin → Site Content → Wedding colors beside the built-in presets.
// Stored in settings key 'custom_palettes' as [{ id, name, colors: {primary, accent, background, text}, source }].
const crypto = require('crypto');
const db = require('./db');
const theme = require('./theme');

const KEY = 'custom_palettes';
const MAX = 20;
const KEYS = Object.keys(theme.DEFAULT_COLORS);

// Strict: an object with exactly-valid #RRGGBB for all 4 slots → uppercase copy, else null.
function cleanColors(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  if (!KEYS.every((k) => theme.isHex(x[k]))) return null;
  return Object.fromEntries(KEYS.map((k) => [k, x[k].toUpperCase()]));
}
function cleanName(n) {
  if (typeof n !== 'string') return '';
  return n.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}
async function list() {
  const v = await db.getSetting(KEY);
  return Array.isArray(v) ? v.filter((p) => p && p.id && cleanColors(p.colors)) : [];
}
// Same name (case-insensitive) updates that palette's colors instead of adding a second one.
async function add(name, colors, source) {
  const n = cleanName(name);
  const c = cleanColors(colors);
  if (!n) return { error: 'Give the palette a name.' };
  if (!c) return { error: 'Each color must be a hex value like #5E6B4E.' };
  const all = await list();
  const same = all.find((p) => p.name.toLowerCase() === n.toLowerCase());
  if (same) { same.colors = c; same.name = n; } else {
    if (all.length >= MAX) return { error: `You can keep up to ${MAX} palettes. Delete one first.` };
    all.push({ id: crypto.randomBytes(6).toString('hex'), name: n, colors: c, source: source || 'admin' });
  }
  await db.setSetting(KEY, all);
  return { palettes: all, updated: !!same };
}
async function remove(id) {
  const all = await list();
  const next = all.filter((p) => p.id !== String(id));
  if (next.length === all.length) return false;
  await db.setSetting(KEY, next);
  return true;
}
module.exports = { list, add, remove, cleanColors, MAX };
