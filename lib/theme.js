'use strict';
// Wedding colors: four admin-picked hex colors → the full set of CSS custom properties the public site uses.
// Only strict #RRGGBB values are ever accepted (no CSS injection); everything else is derived here.

const DEFAULT_COLORS = { primary: '#5E6B4E', accent: '#B8975A', background: '#FBF8F3', text: '#2F2F2C' };

// Exactly the hand-tuned values from style.css, so the default palette looks identical to before.
const DEFAULT_VARS = {
  '--sage': '#5E6B4E', '--sage-dark': '#48533B', '--sage-soft': '#E6E9DF', '--sage-ink': '#5E6B4E',
  '--gold': '#B8975A', '--gold-soft': '#E9DCC2', '--gold-dark': '#A5864D', '--gold-ink': '#B8975A',
  '--ivory': '#FBF8F3', '--ivory-2': '#F4EFE6', '--paper': '#FFFDF9', '--field': '#FFFFFF',
  '--ink': '#2F2F2C', '--muted': '#6E6B64', '--line': '#E4DCCD',
  '--on-primary': '#FFFFFF', '--on-accent': '#FFFFFF', '--footer-text': '#EEF0E8', '--footer-accent': '#E9DCC2',
};

const HEX = /^#[0-9a-fA-F]{6}$/;
function isHex(v) { return typeof v === 'string' && HEX.test(v); }

function rgb(hex) { return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); }
function hex(c) { return '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('').toUpperCase(); }
// t = 0 → a, t = 1 → b
function mix(a, b, t) { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); }
function lum(h) {
  const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function isLight(h) { return lum(h) > 0.4; }
// Push fg away from bg (toward black on light bg, white on dark bg) until it reaches the ratio.
function ensure(fg, bg, ratio) {
  if (contrast(fg, bg) >= ratio) return fg;
  const to = isLight(bg) ? '#000000' : '#FFFFFF';
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    const c = mix(fg, to, t);
    if (contrast(c, bg) >= ratio) return c;
  }
  return to;
}
// Readable text for a filled color: white when it holds ≥ 4.5:1, else a near-black.
function onColor(fill) { return contrast('#FFFFFF', fill) >= 4.5 ? '#FFFFFF' : (contrast('#1E1E1C', fill) >= contrast('#FFFFFF', fill) ? '#1E1E1C' : '#FFFFFF'); }

function normalize(colors) {
  const c = colors || {};
  const out = {};
  for (const k of Object.keys(DEFAULT_COLORS)) out[k] = isHex(c[k]) ? c[k].toUpperCase() : DEFAULT_COLORS[k];
  return out;
}
function isDefault(c) { return Object.keys(DEFAULT_COLORS).every((k) => c[k] === DEFAULT_COLORS[k]); }

function themeVars(colors) {
  const c = normalize(colors);
  if (isDefault(c)) return { ...DEFAULT_VARS };
  const { primary: P, accent: A, background: BG } = c;
  const light = isLight(BG);
  const T = ensure(c.text, BG, 7);
  const onP = onColor(P);
  return {
    '--sage': P,
    '--sage-dark': ensure(mix(P, light ? '#000000' : '#FFFFFF', 0.23), BG, 4.5), // headings
    '--sage-soft': mix(P, BG, 0.87),
    '--sage-ink': ensure(P, BG, 4.5), // links / text in primary
    '--gold': A,
    '--gold-soft': mix(A, BG, 0.7),
    '--gold-dark': mix(A, '#000000', 0.1),
    '--gold-ink': ensure(A, BG, 2.6), // small caps labels / accents as text
    '--ivory': BG,
    '--ivory-2': mix(BG, A, 0.1),
    '--paper': light ? mix(BG, '#FFFFFF', 0.5) : mix(BG, '#FFFFFF', 0.06),
    '--field': light ? '#FFFFFF' : mix(BG, '#FFFFFF', 0.1),
    '--ink': T,
    '--muted': ensure(mix(T, BG, 0.3), BG, 4.5),
    '--line': mix(A, BG, 0.72),
    '--on-primary': onP,
    '--on-accent': onColor(A),
    '--footer-text': mix(onP, P, 0.1),
    '--footer-accent': contrast(mix(A, BG, 0.7), P) >= 3 ? mix(A, BG, 0.7) : onP,
  };
}

function themeCss(colors) {
  const v = themeVars(colors);
  return ':root{' + Object.entries(v).map(([k, x]) => `${k}:${x}`).join(';') + '}';
}

module.exports = { DEFAULT_COLORS, isHex, isDefault, normalize, themeVars, themeCss, contrast };
