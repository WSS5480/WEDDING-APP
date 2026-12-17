/* Fancy flowers: original botanical SVG artwork drawn in code (no images, no clip art).
   Every color is a CSS variable (see .fl in style.css), derived from the wedding colors, so the art recolors itself
   with any palette. Static, trusted markup only — no user data ever goes into these SVGs.
   Florals.node(style, part) → <svg> element. part: 'corner' (hero corner, anchored top-left; the bottom-right one is
   the same art rotated 180°), 'divider' (section divider sprig), 'accent' (small corner accent for sections/cards). */
(function () {
  'use strict';

  // [key, label, group] — the admin picker groups thumbnails by GROUPS. Keys must match server.js FL_STYLES.
  const GROUPS = ['Romantic Blooms', 'Garden & Greenery', 'Boho & Desert', 'Line Art'];
  const STYLES = [
    ['roses', 'Garden Roses', 0], ['peonies', 'Peonies', 0], ['ranunculus', 'Ranunculus', 0], ['anemones', 'Anemones', 0],
    ['hydrangea', 'Hydrangea', 0], ['magnolia', 'Magnolia', 0], ['cherry', 'Cherry Blossom', 0], ['orchids', 'Orchids', 0],
    ['calla', 'Calla Lilies', 0], ['tulips', 'Tulips', 0], ['romix', 'Romantic Mix', 0],
    ['eucalyptus', 'Eucalyptus & Greenery', 1], ['wildflowers', 'Wildflowers', 1], ['lavender', 'Lavender Sprigs', 1],
    ['breath', "Baby's Breath & Greenery", 1], ['olive', 'Olive Branch', 1], ['citrus', 'Citrus Blossom & Leaves', 1],
    ['pampas', 'Pampas & Dried Florals', 2], ['desert', 'Desert Botanicals', 2], ['bohomix', 'Boho Mix', 2],
    ['lineart', 'Line-Art Botanicals', 3], ['goldline', 'Gold-Leaf Line Art', 3],
  ].map(([k, l, g]) => [k, l, GROUPS[g]]);
  const VIEW = { corner: [400, 400], divider: [260, 64], accent: [220, 220] };

  // ---------- tiny helpers ----------
  const r1 = (n) => Math.round(n * 10) / 10;
  const DEG = 180 / Math.PI;
  function rng(seed) { // mulberry32 — deterministic, so the art is identical on every load
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const qpt = (a, b, c, t) => { const u = 1 - t; return [u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]]; };
  const qang = (a, b, c, t) => Math.atan2(2 * (1 - t) * (b[1] - a[1]) + 2 * t * (c[1] - b[1]), 2 * (1 - t) * (b[0] - a[0]) + 2 * t * (c[0] - b[0]));

  // ---------- shapes (local coords: base at 0,0, tip at 0,-L) ----------
  function cupPetal(L, W, sk) {
    sk = sk || 0;
    return `M0 0C${r1(W + sk)} ${r1(-L * 0.1)} ${r1(W * 1.18 + sk)} ${r1(-L * 0.72)} ${r1(W * 0.55 + sk)} ${r1(-L * 0.96)}` +
      `Q${r1(sk * 0.6)} ${r1(-L * 1.05)} ${r1(-W * 0.55 + sk)} ${r1(-L * 0.96)}C${r1(-W * 1.18 + sk)} ${r1(-L * 0.72)} ${r1(-W + sk)} ${r1(-L * 0.1)} 0 0Z`;
  }
  function rufflePetal(L, W, sk) {
    sk = sk || 0;
    return `M0 0C${r1(W * 1.1 + sk)} ${r1(-L * 0.12)} ${r1(W * 1.25 + sk)} ${r1(-L * 0.7)} ${r1(W * 0.72 + sk)} ${r1(-L * 0.93)}` +
      `Q${r1(W * 0.52 + sk)} ${r1(-L * 0.84)} ${r1(W * 0.3 + sk)} ${r1(-L * 0.99)}Q${r1(sk * 0.5)} ${r1(-L * 0.9)} ${r1(-W * 0.28 + sk)} ${r1(-L * 1.0)}` +
      `Q${r1(-W * 0.5 + sk)} ${r1(-L * 0.86)} ${r1(-W * 0.74 + sk)} ${r1(-L * 0.92)}C${r1(-W * 1.25 + sk)} ${r1(-L * 0.68)} ${r1(-W * 1.1 + sk)} ${r1(-L * 0.12)} 0 0Z`;
  }
  function leafShape(L, W, bend) {
    const b = bend || 0;
    return `M0 0C${r1(W + b)} ${r1(-L * 0.18)} ${r1(W * 0.95 + b)} ${r1(-L * 0.68)} ${r1(b * 0.6)} ${r1(-L)}` +
      `C${r1(-W * 0.85 + b)} ${r1(-L * 0.7)} ${r1(-W * 1.02 + b * 0.4)} ${r1(-L * 0.2)} 0 0Z`;
  }
  const at = (x, y, deg, s) => `translate(${r1(x)} ${r1(y)}) rotate(${r1(deg)})${s && s !== 1 ? ` scale(${r1(s * 100) / 100})` : ''}`;

  // ---------- drawing context ----------
  function Ctx(id, line, seed) {
    this.id = id; this.line = !!line; this.rnd = rng(seed || 7); this.out = [];
  }
  Ctx.prototype.rand = function (a, b) { return a + (b - a) * this.rnd(); };
  Ctx.prototype.push = function (s) { this.out.push(s); };
  Ctx.prototype.grad = function (fam) { return `url(#${this.id}-${fam})`; };

  // A petal with watercolor layering: gradient body + a soft inner wash + a faint edge line.
  Ctx.prototype.petal = function (shape, x, y, deg, fam, op) {
    if (this.line) {
      this.push(`<path d="${shape}" transform="${at(x, y, deg)}" style="fill:var(--fl-bg);stroke:${this.ink}" class="ln"/>`);
      return;
    }
    this.push(`<path d="${shape}" transform="${at(x, y, deg)}" fill="${this.grad(fam)}" opacity="${r1(op * 100) / 100}" style="stroke:var(--fl-${fam}-deep);stroke-opacity:.22;stroke-width:.7"/>`);
  };
  Ctx.prototype.stem = function (d, w, tone) {
    if (this.line) { this.push(`<path d="${d}" class="ln" style="fill:none;stroke:${this.ink}"/>`); return; }
    this.push(`<path d="${d}" style="fill:none;stroke:var(--fl-${tone || 'leaf-deep'});stroke-width:${w};stroke-linecap:round;stroke-opacity:.8"/>`);
  };
  Ctx.prototype.leaf = function (x, y, deg, L, W, tone, op) {
    const bend = this.rand(-W * 0.25, W * 0.25);
    const d = leafShape(L, W, bend);
    if (this.line) {
      this.push(`<g transform="${at(x, y, deg)}"><path d="${d}" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>` +
        `<path d="M0 0Q${r1(bend * 0.5 + W * 0.1)} ${r1(-L * 0.5)} ${r1(bend * 0.6)} ${r1(-L * 0.92)}" class="ln" style="fill:none;stroke:${this.ink};stroke-opacity:.7"/></g>`);
      return;
    }
    const t = tone || 'leaf';
    this.push(`<g transform="${at(x, y, deg)}" opacity="${op || 0.9}"><path d="${d}" fill="${this.grad(t)}"/>` +
      // lighter half — the "two-tone" watercolor leaf
      `<path d="M0 0C${r1(W * 0.9 + bend)} ${r1(-L * 0.2)} ${r1(W * 0.85 + bend)} ${r1(-L * 0.66)} ${r1(bend * 0.6)} ${r1(-L)}Q${r1(bend * 0.5 + W * 0.1)} ${r1(-L * 0.5)} 0 0Z" style="fill:var(--fl-bg);opacity:.22"/>` +
      `<path d="M0 0Q${r1(bend * 0.5 + W * 0.1)} ${r1(-L * 0.5)} ${r1(bend * 0.6)} ${r1(-L * 0.95)}" style="fill:none;stroke:var(--fl-${t}-deep);stroke-width:.8;stroke-opacity:.55"/></g>`);
  };
  // Leafy branch along a quadratic curve: alternating leaves shrinking toward the tip, plus a tip leaf.
  Ctx.prototype.branch = function (p0, p1, p2, o) {
    o = Object.assign({ n: 7, L: 34, W: 11, spread: 42, tone: 'leaf', stemW: 1.6, start: 0.14, op: 0.9 }, o || {});
    this.stem(`M${r1(p0[0])} ${r1(p0[1])}Q${r1(p1[0])} ${r1(p1[1])} ${r1(p2[0])} ${r1(p2[1])}`, o.stemW);
    for (let i = 0; i < o.n; i++) {
      const t = o.start + (0.96 - o.start) * (i / Math.max(1, o.n - 1));
      const p = qpt(p0, p1, p2, t);
      const a = qang(p0, p1, p2, t) * DEG + 90;
      const side = i % 2 ? 1 : -1;
      const s = 1 - t * 0.45;
      this.leaf(p[0], p[1], a + side * (o.spread + this.rand(-8, 8)), o.L * s * this.rand(0.85, 1.1), o.W * s, o.tone, o.op);
    }
    const a = qang(p0, p1, p2, 1) * DEG + 90;
    this.leaf(p2[0], p2[1], a, o.L * 0.6, o.W * 0.6, o.tone, o.op);
  };
  // Silver-dollar eucalyptus: round coin leaves overlapping a gently curved stem.
  Ctx.prototype.eucalyptus = function (p0, p1, p2, o) {
    o = Object.assign({ n: 9, R: 15 }, o || {});
    this.stem(`M${r1(p0[0])} ${r1(p0[1])}Q${r1(p1[0])} ${r1(p1[1])} ${r1(p2[0])} ${r1(p2[1])}`, 1.3, 'euc-deep');
    for (let i = 0; i < o.n; i++) {
      const t = 0.1 + 0.9 * (i / (o.n - 1));
      const p = qpt(p0, p1, p2, t);
      const ang = qang(p0, p1, p2, t);
      const side = i % 2 ? 1 : -1;
      const R = o.R * (1 - t * 0.5) * this.rand(0.88, 1.08);
      const off = R * 0.8;
      const cx = p[0] + Math.cos(ang + side * Math.PI / 2) * off;
      const cy = p[1] + Math.sin(ang + side * Math.PI / 2) * off;
      if (this.line) {
        this.push(`<ellipse cx="${r1(cx)}" cy="${r1(cy)}" rx="${r1(R)}" ry="${r1(R * 0.92)}" transform="rotate(${r1(ang * DEG)} ${r1(cx)} ${r1(cy)})" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>`);
      } else {
        this.push(`<ellipse cx="${r1(cx)}" cy="${r1(cy)}" rx="${r1(R)}" ry="${r1(R * 0.84)}" transform="rotate(${r1(ang * DEG + side * 20)} ${r1(cx)} ${r1(cy)})" fill="${this.grad('euc')}" opacity="${r1(this.rand(0.5, 0.84) * 100) / 100}" style="stroke:var(--fl-euc-deep);stroke-opacity:.28;stroke-width:.7"/>` +
          `<ellipse cx="${r1(cx - R * 0.22)}" cy="${r1(cy - R * 0.2)}" rx="${r1(R * 0.55)}" ry="${r1(R * 0.4)}" transform="rotate(${r1(ang * DEG)} ${r1(cx)} ${r1(cy)})" style="fill:var(--fl-bg);opacity:.16"/>` +
          `<path d="M${r1(p[0])} ${r1(p[1])}L${r1(cx)} ${r1(cy)}" style="stroke:var(--fl-euc-deep);stroke-opacity:.35;stroke-width:.6"/>`);
      }
    }
  };
  // Garden rose seen from above: rings of cupped petals that deepen toward a tight, curled heart.
  // Inner rings drift slightly off-centre for a natural three-quarter look; outer petals get a light rolled edge.
  Ctx.prototype.rose = function (x, y, R, fam, rot) {
    rot = rot || 0;
    const tilt = (rot + 40) / DEG;
    const rings = [[6, 1, 0.6, 0.6, 1], [5, 0.8, 0.55, 0.72, 1], [5, 0.6, 0.5, 0.8, 0], [4, 0.42, 0.46, 0.86, 0], [3, 0.26, 0.5, 0.92, 0]];
    rings.forEach(([n, l, w, op, curl], k) => {
      const ox = x + Math.cos(tilt) * R * 0.035 * k, oy = y + Math.sin(tilt) * R * 0.035 * k;
      for (let i = 0; i < n; i++) {
        const a = rot + k * 31 + (360 / n) * i + this.rand(-9, 9);
        const L = R * l * this.rand(0.9, 1.07);
        const W = L * w * this.rand(0.92, 1.08);
        this.petal(cupPetal(L, W, this.rand(-L * 0.08, L * 0.08)), ox, oy, a, fam, op);
        if (curl && !this.line) {
          this.push(`<path d="M${r1(-W * 0.5)} ${r1(-L * 0.86)}Q${r1(-W * 0.1)} ${r1(-L * 0.98)} ${r1(W * 0.3)} ${r1(-L * 0.93)}" transform="${at(ox, oy, a)}" style="fill:none;stroke:var(--fl-bg);stroke-width:${r1(Math.max(0.6, R * 0.022))};stroke-linecap:round;opacity:.38"/>`);
        }
      }
    });
    const cx = x + Math.cos(tilt) * R * 0.16, cy = y + Math.sin(tilt) * R * 0.16, h = R * 0.13;
    if (this.line) {
      this.push(`<path d="M${r1(cx - h)} ${r1(cy + h * 0.2)}Q${r1(cx)} ${r1(cy - h * 1.3)} ${r1(cx + h)} ${r1(cy)}M${r1(cx - h * 0.5)} ${r1(cy + h * 0.6)}Q${r1(cx + h * 0.3)} ${r1(cy + h * 0.2)} ${r1(cx + h * 0.4)} ${r1(cy - h * 0.6)}" class="ln" style="fill:none;stroke:${this.ink}"/>`);
    } else {
      this.push(`<ellipse cx="${r1(cx)}" cy="${r1(cy)}" rx="${r1(h * 1.15)}" ry="${r1(h * 0.9)}" style="fill:var(--fl-${fam}-deep);opacity:.42"/>` +
        `<path d="M${r1(cx - h)} ${r1(cy + h * 0.2)}Q${r1(cx)} ${r1(cy - h * 1.3)} ${r1(cx + h)} ${r1(cy)}M${r1(cx - h * 0.5)} ${r1(cy + h * 0.6)}Q${r1(cx + h * 0.3)} ${r1(cy + h * 0.2)} ${r1(cx + h * 0.4)} ${r1(cy - h * 0.6)}" style="fill:none;stroke:var(--fl-${fam}-deep);stroke-width:${r1(Math.max(0.7, R * 0.028))};stroke-linecap:round;opacity:.6"/>`);
    }
  };
  // A loose fan of leaves radiating from one point (tucked behind a bloom).
  Ctx.prototype.spray = function (x, y, angles, L, W, tone) {
    angles.forEach((a, i) => this.leaf(x, y, a + this.rand(-6, 6), L * this.rand(0.85, 1.12) * (i % 2 ? 0.86 : 1), W, tone || 'leaf', 0.88));
  };
  // Peony: many ruffled, translucent petals building a full, airy bloom with a few stamens.
  Ctx.prototype.peony = function (x, y, R, fam, rot) {
    rot = rot || 0;
    const rings = [[8, 1, 0.5, 0.42], [8, 0.86, 0.5, 0.5], [7, 0.7, 0.5, 0.6], [6, 0.52, 0.5, 0.7], [5, 0.34, 0.55, 0.8]];
    rings.forEach(([n, l, w, op], k) => {
      for (let i = 0; i < n; i++) {
        const a = rot + k * 23 + (360 / n) * i + this.rand(-10, 10);
        const L = R * l * this.rand(0.88, 1.08);
        const ox = this.rand(-R * 0.04, R * 0.04), oy = this.rand(-R * 0.04, R * 0.04);
        this.petal(rufflePetal(L, L * w, this.rand(-L * 0.1, L * 0.1)), x + ox, y + oy, a, fam, op);
      }
    });
    if (this.line) {
      for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; this.push(`<circle cx="${r1(x + Math.cos(a) * R * 0.12)}" cy="${r1(y + Math.sin(a) * R * 0.12)}" r="${r1(R * 0.025)}" style="fill:${this.ink}"/>`); }
      return;
    }
    for (let i = 0; i < 11; i++) {
      const a = this.rand(0, Math.PI * 2), d = this.rand(0, R * 0.14);
      this.push(`<circle cx="${r1(x + Math.cos(a) * d)}" cy="${r1(y + Math.sin(a) * d)}" r="${r1(R * this.rand(0.022, 0.04))}" style="fill:var(--fl-a-deep);opacity:.7"/>`);
    }
  };
  // Closed bud: two overlapping petals, three slim sepals hugging its base, short curved stem behind.
  // (x, y) = base of the bud; deg = direction the tip points (0 = up).
  Ctx.prototype.bud = function (x, y, R, deg, fam) {
    const rad = (deg + 90) / DEG; // backwards
    const sx = x + Math.cos(rad) * R * 2.4, sy = y + Math.sin(rad) * R * 2.4;
    const bend = (deg + 180) / DEG;
    this.stem(`M${r1(x)} ${r1(y)}Q${r1((x + sx) / 2 + Math.cos(bend) * R * 0.5)} ${r1((y + sy) / 2 + Math.sin(bend) * R * 0.5)} ${r1(sx)} ${r1(sy)}`, 1.2);
    this.petal(cupPetal(R * 1.75, R * 0.6, -R * 0.06), x, y, deg - 6, fam, 0.88);
    this.petal(cupPetal(R * 1.5, R * 0.44, R * 0.12), x, y, deg + 12, fam, 0.75);
    [-26, 22, -2].forEach((s) => this.leaf(x, y, deg + s, R * (s === -2 ? 0.75 : 1.0), R * 0.2, 'leaf', 0.95));
  };
  Ctx.prototype.berries = function (x, y, n, R, tone) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + this.rand(-0.4, 0.4), d = i ? this.rand(R * 1.2, R * 2.1) : 0;
      const cx = x + Math.cos(a) * d, cy = y + Math.sin(a) * d, rr = R * this.rand(0.75, 1.05);
      if (this.line) { this.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rr)}" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>`); continue; }
      this.push(`<path d="M${r1(x)} ${r1(y)}L${r1(cx)} ${r1(cy)}" style="stroke:var(--fl-leaf-deep);stroke-width:.6;stroke-opacity:.5"/>` +
        `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rr)}" style="fill:var(--fl-${tone || 'b'}-mid);opacity:.85"/>` +
        `<circle cx="${r1(cx - rr * 0.3)}" cy="${r1(cy - rr * 0.3)}" r="${r1(rr * 0.3)}" style="fill:var(--fl-bg);opacity:.55"/>`);
    }
  };
  // Wildflowers
  Ctx.prototype.daisy = function (x, y, R, fam, rot) {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = (rot || 0) + (360 / n) * i + this.rand(-5, 5);
      const L = R * this.rand(0.85, 1.05);
      this.petal(`M0 0C${r1(L * 0.2)} ${r1(-L * 0.3)} ${r1(L * 0.17)} ${r1(-L * 0.85)} 0 ${r1(-L)}C${r1(-L * 0.17)} ${r1(-L * 0.85)} ${r1(-L * 0.2)} ${r1(-L * 0.3)} 0 0Z`, x, y, a, fam, 0.8);
    }
    if (this.line) { this.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 0.24)}" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>`); return; }
    this.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 0.26)}" style="fill:var(--fl-a-deep);opacity:.85"/>` +
      `<circle cx="${r1(x - R * 0.07)}" cy="${r1(y - R * 0.07)}" r="${r1(R * 0.1)}" style="fill:var(--fl-a-light);opacity:.7"/>`);
  };
  Ctx.prototype.cosmos = function (x, y, R, fam, rot) {
    for (let i = 0; i < 8; i++) {
      const a = (rot || 0) + 45 * i + this.rand(-6, 6);
      this.petal(rufflePetal(R * this.rand(0.9, 1.05), R * 0.36, 0), x, y, a, fam, 0.72);
    }
    if (this.line) { this.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 0.18)}" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>`); return; }
    for (let i = 0; i < 8; i++) { const a = i * 0.785; this.push(`<circle cx="${r1(x + Math.cos(a) * R * 0.13)}" cy="${r1(y + Math.sin(a) * R * 0.13)}" r="${r1(R * 0.05)}" style="fill:var(--fl-a-deep)"/>`); }
    this.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 0.1)}" style="fill:var(--fl-a-mid)"/>`);
  };
  Ctx.prototype.spike = function (p0, p1, p2, n, R, fam) { // lavender / veronica
    this.stem(`M${r1(p0[0])} ${r1(p0[1])}Q${r1(p1[0])} ${r1(p1[1])} ${r1(p2[0])} ${r1(p2[1])}`, 1.1);
    for (let i = 0; i < n; i++) {
      const t = 0.42 + 0.58 * (i / (n - 1));
      const p = qpt(p0, p1, p2, t), a = qang(p0, p1, p2, t) * DEG + 90;
      const s = 1 - (i / n) * 0.55;
      [-1, 1].forEach((side) => {
        const L = R * 1.6 * s;
        this.petal(`M0 0C${r1(L * 0.4)} ${r1(-L * 0.2)} ${r1(L * 0.35)} ${r1(-L * 0.85)} 0 ${r1(-L)}C${r1(-L * 0.35)} ${r1(-L * 0.85)} ${r1(-L * 0.4)} ${r1(-L * 0.2)} 0 0Z`, p[0], p[1], a + side * 32, fam, 0.75);
      });
    }
  };
  Ctx.prototype.breath = function (x, y, ang, len) { // baby's breath spray
    const a0 = ang / DEG;
    const ex = x + Math.cos(a0) * len, ey = y + Math.sin(a0) * len;
    this.stem(`M${r1(x)} ${r1(y)}L${r1(ex)} ${r1(ey)}`, 0.8);
    for (let i = 0; i < 6; i++) {
      const t = 0.35 + 0.65 * (i / 5), bx = x + (ex - x) * t, by = y + (ey - y) * t;
      const b = a0 + (i % 2 ? 1 : -1) * this.rand(0.35, 0.7), bl = len * this.rand(0.18, 0.3);
      const fx = bx + Math.cos(b) * bl, fy = by + Math.sin(b) * bl;
      this.stem(`M${r1(bx)} ${r1(by)}L${r1(fx)} ${r1(fy)}`, 0.6);
      for (let k = 0; k < 3; k++) {
        const cx = fx + this.rand(-4.5, 4.5), cy = fy + this.rand(-4.5, 4.5), rr = this.rand(2.2, 3.4);
        this.push(this.line
          ? `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rr)}" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>`
          : `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rr)}" style="fill:var(--fl-w-mid);stroke:var(--fl-a-mid);stroke-width:.6;opacity:.95"/>`);
      }
    }
  };
  Ctx.prototype.grass = function (p0, p1, p2, w) {
    if (this.line) { this.stem(`M${r1(p0[0])} ${r1(p0[1])}Q${r1(p1[0])} ${r1(p1[1])} ${r1(p2[0])} ${r1(p2[1])}`); return; }
    const d = `M${r1(p0[0] - w)} ${r1(p0[1])}Q${r1(p1[0])} ${r1(p1[1])} ${r1(p2[0])} ${r1(p2[1])}Q${r1(p1[0] + w)} ${r1(p1[1] + w)} ${r1(p0[0] + w)} ${r1(p0[1])}Z`;
    this.push(`<path d="${d}" style="fill:var(--fl-leaf);opacity:.55"/>`);
  };

  // ---------- more shapes + primitives (shared by the newer styles) ----------
  // S`...` = template that rounds every number to 0.1 (keeps markup small).
  const S = (s, ...v) => s.reduce((o, x, i) => o + x + (i < v.length ? (typeof v[i] === 'number' ? r1(v[i]) : v[i]) : ''), '');
  const roundP = (L, W) => S`M0 0C${W} ${-L * 0.12} ${W * 1.2} ${-L * 0.8} 0 ${-L}C${-W * 1.2} ${-L * 0.8} ${-W} ${-L * 0.12} 0 0Z`;
  const pointP = (L, W, sk) => S`M0 0C${W} ${-L * 0.2} ${W * 0.85 + (sk || 0) * 0.5} ${-L * 0.66} ${sk || 0} ${-L}C${-W * 0.85 + (sk || 0) * 0.5} ${-L * 0.66} ${-W} ${-L * 0.2} 0 0Z`;
  const notchP = (L, W) => S`M0 0C${W} ${-L * 0.2} ${W * 1.15} ${-L * 0.8} ${W * 0.48} ${-L * 0.98}Q${W * 0.16} ${-L * 1.0} 0 ${-L * 0.86}Q${-W * 0.16} ${-L * 1.0} ${-W * 0.48} ${-L * 0.98}C${-W * 1.15} ${-L * 0.8} ${-W} ${-L * 0.2} 0 0Z`;
  const tulipP = (L, W) => S`M0 0C${W} ${-L * 0.08} ${W * 1.1} ${-L * 0.78} ${W * 0.22} ${-L * 1.0}Q0 ${-L * 1.08} ${-W * 0.22} ${-L * 1.0}C${-W * 1.1} ${-L * 0.78} ${-W} ${-L * 0.08} 0 0Z`;
  const Q = (a, b, c) => S`M${a[0]} ${a[1]}Q${b[0]} ${b[1]} ${c[0]} ${c[1]}`;
  const polar = (x, y, deg, d) => [x + Math.sin(deg / DEG) * d, y - Math.cos(deg / DEG) * d]; // 0deg = up

  Ctx.prototype.ink = 'var(--fl-ink)';
  Ctx.prototype.wrap = function (tf, fn) { this.push(`<g transform="${tf}">`); fn(); this.push('</g>'); };
  // Draw fn, then again mirrored (default: across the corner diagonal) — the rng moves on, so the copy differs a little.
  Ctx.prototype.mirror = function (fn, tf) { fn(); this.wrap(tf || 'matrix(0 1 1 0 0 0)', fn); };
  Ctx.prototype.dot = function (x, y, r, fill, op) {
    if (this.line) { this.push(S`<circle cx="${x}" cy="${y}" r="${r}" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>`); return; }
    this.push(S`<circle cx="${x}" cy="${y}" r="${r}" style="fill:${fill};opacity:${op == null ? 1 : op}"/>`);
  };
  Ctx.prototype.ring = function (x, y, n, L, W, shape, fam, op, rot, jit) {
    for (let i = 0; i < n; i++) this.petal(shape(L * this.rand(0.9, 1.06), W), x, y, rot + (360 / n) * i + this.rand(-jit, jit), fam, op);
  };
  // Fine radiating filaments with a dot at each tip (one path for all the lines).
  Ctx.prototype.stamens = function (x, y, n, len, col, dr) {
    let d = ''; const tips = [];
    for (let i = 0; i < n; i++) {
      const a = (360 / n) * i + this.rand(-12, 12), l = len * this.rand(0.62, 1);
      const p = polar(x, y, a, l); d += S`M${x} ${y}L${p[0]} ${p[1]}`; tips.push(p);
    }
    const c = this.line ? this.ink : col;
    this.push(`<path d="${d}" style="fill:none;stroke:${c};stroke-width:.6;opacity:.7"/>`);
    tips.forEach((p) => this.push(S`<circle cx="${p[0]}" cy="${p[1]}" r="${dr}" style="fill:${c};opacity:.85"/>`));
  };
  // Woody branch through points, smoothed, tapering toward the end.
  Ctx.prototype.twig = function (pts, w) {
    const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n = pts.length;
    let prev = pts[0];
    for (let i = 1; i < n; i++) {
      const end = i === n - 1 ? pts[i] : m(pts[i], pts[i + 1]);
      const d = i === n - 1 ? S`M${prev[0]} ${prev[1]}L${end[0]} ${end[1]}` : S`M${prev[0]} ${prev[1]}Q${pts[i][0]} ${pts[i][1]} ${end[0]} ${end[1]}`;
      this.stem(d, r1(w * (1 - 0.62 * (i - 1) / Math.max(1, n - 2))), 'wood');
      prev = end;
    }
  };
  Ctx.prototype.fruit = function (x, y, rx, ry, deg, fam) {
    if (this.line) { this.push(S`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${deg} ${x} ${y})" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>`); return; }
    this.push(S`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${deg} ${x} ${y})" fill="${this.grad(fam)}" style="stroke:var(--fl-${fam}-deep);stroke-opacity:.3;stroke-width:.6"/>` +
      S`<ellipse cx="${x - rx * 0.3}" cy="${y - ry * 0.35}" rx="${rx * 0.32}" ry="${ry * 0.22}" transform="rotate(${deg} ${x} ${y})" style="fill:var(--fl-bg);opacity:.45"/>`);
  };
  // Five-petal blossom (cherry: notched petals; citrus: pointed waxy petals).
  Ctx.prototype.five = function (x, y, R, fam, rot, shape, w, st) {
    this.ring(x, y, 5, R, R * w, shape, fam, 0.84, rot || 0, 7);
    this.stamens(x, y, 9, R * 0.5, st || 'var(--fl-a-deep)', Math.max(0.7, R * 0.05));
    this.dot(x, y, R * 0.12, st ? 'var(--fl-leaf)' : 'var(--fl-a-deep)', 0.8);
  };
  Ctx.prototype.ranunculus = function (x, y, R, fam, rot) {
    rot = rot || 0;
    for (let k = 0; k < 7; k++) {
      const l = R * (1 - k * 0.125);
      this.ring(x, y, 12 - k, l, l * 0.52, roundP, fam, 0.45 + k * 0.07, rot + k * 19, 6);
    }
    this.dot(x, y, R * 0.11, 'var(--fl-leaf-deep)', 0.5);
    this.dot(x - R * 0.03, y - R * 0.03, R * 0.05, 'var(--fl-leaf-light)', 0.85);
  };
  // Magnolia, side view: base at (x, y), opening toward deg.
  Ctx.prototype.magnolia = function (x, y, R, deg, fam) {
    fam = fam || 'bl';
    this.wrap(at(x, y, deg), () => {
      [[-36, 0.95, -0.16], [36, 0.95, 0.16], [0, 1.06, 0.02]].forEach(([a, l, sk]) => this.petal(pointP(R * l, R * l * 0.24, R * sk), 0, 0, a, fam, 0.62));
      this.push(S`<ellipse cx="0" cy="${-R * 0.36}" rx="${R * 0.07}" ry="${R * 0.2}" style="fill:var(--fl-a-deep);opacity:.5"/>`);
      this.petal(pointP(R * 0.92, R * 0.25, -R * 0.2), -R * 0.04, 0, -12, fam, 0.9);
      this.petal(pointP(R * 0.9, R * 0.25, R * 0.2), R * 0.04, 0, 12, fam, 0.9);
      this.petal(pointP(R * 0.86, R * 0.2, R * 0.03), 0, 0, 2, fam, 0.75);
      [-24, 24].forEach((a) => this.leaf(0, R * 0.04, 180 + a, R * 0.2, R * 0.07, 'dry', 0.9));
    });
  };
  Ctx.prototype.mbud = function (x, y, R, deg) { this.petal(pointP(R, R * 0.3, R * 0.08), x, y, deg, 'dry', 0.9); };
  // Moth orchid, face on.
  Ctx.prototype.orchid = function (x, y, R, fam, rot) {
    rot = rot || 0;
    [0, 126, -126].forEach((a) => this.petal(pointP(R * 0.95, R * 0.27), x, y, rot + a, fam, 0.82));
    [-70, 70].forEach((a) => this.petal(roundP(R * 0.86, R * 0.5), x, y, rot + a, fam, 0.9));
    const L = R * 0.5;
    this.petal(S`M0 0C${L * 0.5} ${-L * 0.1} ${L * 0.6} ${-L * 0.75} ${L * 0.2} ${-L}Q0 ${-L * 0.88} ${-L * 0.2} ${-L}C${-L * 0.6} ${-L * 0.75} ${-L * 0.5} ${-L * 0.1} 0 0Z`, x, y, rot + 180, 'b', 0.9);
    this.dot(x, y - R * 0.04, R * 0.1, 'var(--fl-w)', 0.95);
    this.dot(x, y + R * 0.08, R * 0.06, 'var(--fl-a-deep)', 0.7);
  };
  // Lavender spike: whorls of tiny buds on the upper half of a slim stem.
  Ctx.prototype.lavender = function (p0, p1, p2, R, fam) {
    this.stem(Q(p0, p1, p2), 0.9, 'euc-deep');
    const n = Math.max(7, Math.round(Math.hypot(p2[0] - p0[0], p2[1] - p0[1]) * 0.42 / (R * 0.95)));
    for (let i = 0; i < n; i++) {
      const t = 0.58 + 0.42 * (i / (n - 1)), p = qpt(p0, p1, p2, t), a = qang(p0, p1, p2, t) * DEG + 90, s = (1 - (i / n) * 0.5) * this.rand(0.85, 1.12);
      (i % 2 ? [-1, 1] : [-1, 1, 0]).forEach((k) => this.petal(roundP(R * s * (k ? 1 : 1.2), R * s * 0.48), p[0] + this.rand(-1, 1), p[1] + this.rand(-1, 1), a + k * this.rand(36, 58), k ? fam : 'w', k ? 0.72 : 0.6));
    }
  };
  Ctx.prototype.bow = function (x, y, s, deg) {
    this.wrap(at(x, y, deg), () => {
      [-1, 1].forEach((k) => {
        this.petal(S`M0 0C${k * s * 0.4} ${-s * 0.95} ${k * s * 1.55} ${-s * 0.85} ${k * s * 1.3} ${-s * 0.1}C${k * s * 1.15} ${s * 0.3} ${k * s * 0.5} ${s * 0.15} 0 0Z`, 0, 0, 0, 'a', 0.85);
        this.petal(S`M0 0Q${k * s * 0.25} ${s * 0.75} ${k * s * 0.75} ${s * 1.65}L${k * s * 0.45} ${s * 1.6}Q${k * s * 0.08} ${s * 0.85} 0 0Z`, 0, 0, 0, 'a', 0.8);
      });
      this.dot(0, 0, s * 0.22, 'var(--fl-a-deep)', 0.75);
    });
  };
  Ctx.prototype.fern = function (p0, p1, p2, L, tone) {
    this.stem(Q(p0, p1, p2), 0.9);
    for (let i = 0; i < 17; i++) {
      const t = 0.06 + 0.92 * (i / 16), p = qpt(p0, p1, p2, t), a = qang(p0, p1, p2, t) * DEG + 90, s = 1 - t * 0.72;
      [-1, 1].forEach((k) => this.petal(pointP(L * s, L * s * 0.26, k * L * s * 0.08), p[0], p[1], a + k * 64, tone || 'leaf', 0.8));
    }
  };
  // Calla lily, side view: base at (x, y), opening toward deg — slim trumpet, open mouth, back rim sweeping up to a tip.
  Ctx.prototype.calla = function (x, y, L, deg, fam) {
    const W = L * 0.7, lx = -W * 0.52, ly = -L * 0.72, rx = W * 0.5, ry = -L * 0.66;
    const back = S`C${-W * 0.56} ${-L * 0.98} ${-W * 0.1} ${-L * 1.06} ${W * 0.26} ${-L * 1.32}C${W * 0.24} ${-L * 1.04} ${W * 0.52} ${-L * 0.9} ${rx} ${ry}`;
    this.wrap(at(x, y, deg), () => {
      this.petal(S`M${-W * 0.05} 0C${-W * 0.06} ${-L * 0.32} ${-W * 0.2} ${-L * 0.56} ${lx} ${ly}` + back + S`C${W * 0.2} ${-L * 0.52} ${W * 0.07} ${-L * 0.3} ${W * 0.05} 0Z`, 0, 0, 0, fam, 0.92);
      if (this.line) { this.push(S`<path d="M${lx} ${ly}Q0 ${-L * 0.56} ${rx} ${ry}" class="ln" style="fill:none;stroke:${this.ink}"/>`); return; }
      this.push(S`<path d="M${lx} ${ly}` + back + S`Q0 ${-L * 0.54} ${lx} ${ly}Z" style="fill:var(--fl-${fam}-deep);opacity:.18"/>`);
      this.stem(S`M${-W * 0.02} ${-L * 0.68}Q${W * 0.04} ${-L * 0.8} ${W * 0.06} ${-L * 0.94}`, Math.max(1.4, L * 0.06), 'a-mid');
      this.push(S`<path d="M${lx} ${ly}Q0 ${-L * 0.54} ${rx} ${ry}" style="fill:none;stroke:var(--fl-${fam}-deep);stroke-width:.8;opacity:.45"/>`);
    });
  };
  // Hydrangea head: four-petal florets on a sunflower spiral, outer ones first so the dome builds up.
  Ctx.prototype.hydrangea = function (x, y, R, fam, n) {
    n = n || 32;
    this.dot(x, y, R * 0.92, `var(--fl-${fam === 'w' ? 'w-mid' : fam + '-light'})`, 0.35);
    for (let i = n - 1; i >= 0; i--) {
      const r = R * 0.88 * Math.sqrt((i + 0.5) / n), a = i * 2.39996;
      const fx = x + Math.cos(a) * r, fy = y + Math.sin(a) * r, s = R * 0.2 * (1 - 0.18 * r / R);
      this.ring(fx, fy, 4, s, s * 0.62, roundP, i % 5 === 2 ? 'w' : fam, this.rand(0.62, 0.86), this.rand(0, 90), 8);
      this.dot(fx, fy, s * 0.12, `var(--fl-${fam}-deep)`, 0.6);
    }
  };
  // Tulip, side view: base at (x, y), opening toward deg.
  Ctx.prototype.tulip = function (x, y, L, deg, fam) {
    this.wrap(at(x, y, deg), () => {
      this.petal(tulipP(L, L * 0.42), 0, 0, 0, fam, 0.62);
      this.petal(tulipP(L * 0.96, L * 0.3), -L * 0.06, 0, -12, fam, 0.88);
      this.petal(tulipP(L * 0.96, L * 0.3), L * 0.06, 0, 12, fam, 0.88);
    });
  };
  Ctx.prototype.anemone = function (x, y, R, fam, rot) {
    this.ring(x, y, 6, R, R * 0.6, roundP, fam, 0.86, rot || 0, 8);
    if (this.line) {
      this.push(S`<circle cx="${x}" cy="${y}" r="${R * 0.24}" class="ln" style="fill:var(--fl-bg);stroke:${this.ink}"/>`);
      this.stamens(x, y, 16, R * 0.42, '', Math.max(0.8, R * 0.025));
      return;
    }
    this.stamens(x, y, 22, R * 0.4, 'var(--fl-dark)', Math.max(0.8, R * 0.035));
    this.dot(x, y, R * 0.25, 'var(--fl-dark)', 0.92);
    this.dot(x - R * 0.06, y - R * 0.07, R * 0.08, 'var(--fl-bg)', 0.22);
  };
  // Pampas plume: many fine strands fanning forward off a curved stem (one path).
  Ctx.prototype.plume = function (p0, p1, p2, len) {
    this.stem(Q(p0, p1, p2), 1, 'dry-deep');
    let d = '';
    for (let i = 0; i < 90; i++) {
      const t = 0.3 + 0.7 * (i / 89), p = qpt(p0, p1, p2, t), a = qang(p0, p1, p2, t);
      const env = Math.pow(Math.sin(Math.PI * Math.min(0.97, (t - 0.28) / 0.74)), 0.7);
      [-1, 1].forEach((k) => {
        const l = len * env * this.rand(0.6, 1.1), b = a + k * this.rand(0.35, 0.75);
        d += S`M${p[0]} ${p[1]}Q${p[0] + Math.cos(b) * l * 0.6} ${p[1] + Math.sin(b) * l * 0.6} ${p[0] + Math.cos(b + k * 0.25) * l} ${p[1] + Math.sin(b + k * 0.25) * l}`;
      });
    }
    this.push(`<path d="${d}" style="fill:none;stroke:var(--fl-dry);stroke-width:.75;stroke-linecap:round;opacity:.7"/>`);
  };
  // Dried sun-palm fan: base at (x, y), fanning toward deg.
  Ctx.prototype.palm = function (x, y, R, deg) {
    this.wrap(at(x, y, deg), () => {
      this.stem(S`M0 0L0 ${R * 0.5}`, 2, 'dry-deep');
      const p1 = polar(0, 0, -62, R), p2 = polar(0, 0, 62, R);
      this.petal(S`M0 0L${p1[0]} ${p1[1]}A${R} ${R} 0 0 1 ${p2[0]} ${p2[1]}Z`, 0, 0, 0, 'dry', 0.4);
      let d = '';
      for (let i = 0; i < 19; i++) { const a = -62 + (124 / 18) * i, p = polar(0, 0, a, R * this.rand(0.9, 1.12)), q = polar(0, 0, a + 3.4, R * this.rand(0.97, 1.08)); d += S`M0 0L${p[0]} ${p[1]}M${R * 0.15 * Math.sin(a / DEG)} ${-R * 0.15 * Math.cos(a / DEG)}L${q[0]} ${q[1]}`; }
      this.push(`<path d="${d}" style="fill:none;stroke:var(--fl-dry-deep);stroke-width:.8;opacity:.55"/>`);
    });
  };
  Ctx.prototype.bunny = function (x, y, r, deg) {
    this.wrap(at(x, y, deg), () => {
      this.push(S`<ellipse cx="0" cy="${-r}" rx="${r * 0.55}" ry="${r}" fill="${this.grad('w')}" style="stroke:var(--fl-dry);stroke-opacity:.5;stroke-width:.6"/>`);
      let d = '';
      for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, ex = Math.cos(a) * r * 0.55, ey = -r + Math.sin(a) * r; d += S`M${ex} ${ey}l${Math.cos(a) * r * 0.35} ${Math.sin(a) * r * 0.3}`; }
      this.push(`<path d="${d}" style="fill:none;stroke:var(--fl-dry);stroke-width:.6;opacity:.6"/>`);
    });
  };
  // Echeveria rosette from above: rings of fleshy pointed leaves with blushing tips.
  Ctx.prototype.echeveria = function (x, y, R, rot) {
    [[9, 1, 0.4], [8, 0.8, 0.42], [7, 0.6, 0.45], [6, 0.42, 0.5], [4, 0.25, 0.55]].forEach(([n, l, w], k) => {
      for (let i = 0; i < n; i++) {
        const a = (rot || 0) + k * 22 + (360 / n) * i + this.rand(-6, 6), L = R * l * this.rand(0.92, 1.05);
        this.petal(pointP(L, L * w), x, y, a, 'euc', 0.7 + k * 0.06);
        const tp = polar(x, y, a, L * 0.94);
        this.dot(tp[0], tp[1], Math.max(0.8, L * 0.05), 'var(--fl-a-deep)', 0.55);
      }
    });
  };
  // Agave: long pointed leaves fanned from a base.
  Ctx.prototype.agave = function (x, y, L, deg, spread, n) {
    for (let i = 0; i < n; i++) {
      const a = deg - spread + (2 * spread * i) / (n - 1), l = L * (1 - Math.abs(i / (n - 1) - 0.5) * 0.5) * this.rand(0.85, 1.05);
      this.petal(pointP(l, l * 0.1, this.rand(-l * 0.06, l * 0.06)), x, y, a, 'euc', 0.6);
    }
  };
  // Prickly-pear pad with areoles; optional cup-shaped cactus flower on top.
  Ctx.prototype.pad = function (x, y, R, deg, fam) {
    this.petal(roundP(R * 2, R * 0.78), x, y, deg, 'leaf', 0.82);
    for (let i = 0; i < 7; i++) { const p = polar(x, y, deg + this.rand(-22, 22), R * this.rand(0.35, 1.7)); this.dot(p[0], p[1], 0.9, 'var(--fl-dry-deep)', 0.7); }
    if (!fam) return;
    const t = polar(x, y, deg, R * 1.94);
    [-58, 58, -30, 30, 0].forEach((a) => this.petal(cupPetal(R * 0.95, R * 0.3), t[0], t[1], deg + a, fam, 0.82));
    this.stamens(t[0], t[1], 7, R * 0.45, 'var(--fl-a-deep)', 0.9);
  };
  Ctx.prototype.goldLeaf = function (x, y, deg, L, W) {
    this.push(`<path d="${leafShape(L, W, 0)}" transform="${at(x, y, deg)}" style="fill:${this.ink};opacity:.85"/>`);
  };

  // ---------- arrangements ----------
  // Corners hug the top-left: a cluster of blooms in the corner, foliage trailing along the top and left edges.
  const ART = {
    roses: {
      corner(c) {
        c.branch([92, 40], [230, 4], [384, 44], { n: 9, L: 38, W: 12 });
        c.branch([40, 92], [4, 230], [44, 384], { n: 9, L: 38, W: 12 });
        c.branch([90, 96], [160, 128], [208, 118], { n: 4, L: 26, W: 9 });
        c.spray(84, 80, [62, 92, 118, 146, 176, 204], 92, 20);
        c.spray(178, 44, [74, 106, 134], 62, 15);
        c.berries(252, 54, 6, 4.2, 'b');
        c.berries(56, 250, 6, 4.2, 'b');
        c.bud(300, 64, 12, 168, 'a');
        c.bud(64, 300, 11, 100, 'b');
        c.rose(178, 42, 42, 'b', 20);
        c.rose(44, 176, 40, 'w', 50);
        c.rose(80, 78, 66, 'a', 0);
      },
      divider(c) {
        c.branch([118, 34], [70, 20], [16, 34], { n: 6, L: 20, W: 7 });
        c.branch([142, 34], [190, 20], [244, 34], { n: 6, L: 20, W: 7 });
        c.bud(98, 38, 6, -70, 'b');
        c.bud(162, 38, 6, 70, 'b');
        c.rose(130, 32, 22, 'a', 10);
      },
      accent(c) {
        c.branch([14, 20], [110, -4], [206, 26], { n: 7, L: 26, W: 9 });
        c.branch([20, 14], [-4, 110], [24, 206], { n: 7, L: 26, W: 9 });
        c.bud(150, 24, 9, 70, 'b');
        c.rose(102, 34, 26, 'b', 30);
        c.rose(52, 52, 40, 'a', 0);
      },
    },
    peonies: {
      corner(c) {
        c.branch([96, 44], [230, 0], [384, 48], { n: 8, L: 46, W: 17 });
        c.branch([44, 96], [0, 230], [48, 384], { n: 8, L: 46, W: 17 });
        c.spray(84, 84, [80, 118, 152, 190], 104, 22);
        c.eucalyptus([60, 70], [170, 140], [232, 128], { n: 6, R: 12 });
        c.bud(296, 66, 13, 166, 'a');
        c.bud(66, 296, 12, 104, 'b');
        c.peony(196, 46, 48, 'a', 15);
        c.rose(48, 186, 36, 'w', 40);
        c.peony(84, 84, 82, 'b', 0);
      },
      divider(c) {
        c.branch([114, 34], [66, 18], [12, 36], { n: 5, L: 24, W: 9 });
        c.branch([146, 34], [194, 18], [248, 36], { n: 5, L: 24, W: 9 });
        c.peony(130, 32, 26, 'b', 0);
      },
      accent(c) {
        c.branch([16, 22], [110, -6], [206, 30], { n: 6, L: 32, W: 12 });
        c.branch([22, 16], [-6, 110], [30, 206], { n: 6, L: 32, W: 12 });
        c.bud(118, 40, 10, 76, 'a');
        c.peony(56, 56, 50, 'b', 0);
      },
    },
    eucalyptus: {
      corner(c) {
        c.branch([70, 40], [220, 6], [360, 58], { n: 8, L: 42, W: 8, spread: 28 });
        c.branch([40, 70], [6, 220], [58, 360], { n: 8, L: 42, W: 8, spread: 28 });
        c.eucalyptus([40, 22], [210, -8], [388, 30], { n: 17, R: 15 });
        c.eucalyptus([22, 40], [-8, 210], [30, 388], { n: 17, R: 15 });
        c.eucalyptus([44, 44], [120, 74], [190, 92], { n: 8, R: 12 });
        c.eucalyptus([44, 44], [74, 120], [92, 190], { n: 8, R: 12 });
        c.spray(40, 40, [96, 122, 148, 174], 70, 9);
        c.berries(112, 58, 7, 4.2, 'w');
        c.berries(58, 112, 7, 4.2, 'w');
        c.berries(228, 46, 5, 3.4, 'a');
        c.berries(46, 228, 5, 3.4, 'a');
      },
      divider(c) {
        c.eucalyptus([126, 34], [70, 16], [10, 34], { n: 8, R: 10 });
        c.eucalyptus([134, 34], [190, 16], [250, 34], { n: 8, R: 10 });
        c.berries(130, 34, 5, 3.4, 'a');
      },
      accent(c) {
        c.branch([10, 36], [100, 6], [190, 40], { n: 6, L: 28, W: 7, spread: 30 });
        c.eucalyptus([24, 14], [110, -4], [210, 22], { n: 11, R: 13 });
        c.eucalyptus([14, 24], [-4, 110], [22, 210], { n: 11, R: 13 });
        c.eucalyptus([24, 24], [70, 50], [100, 100], { n: 6, R: 10 });
        c.berries(70, 50, 6, 3.8, 'w');
      },
    },
    wildflowers: {
      corner(c) {
        c.grass([0, 20], [160, 10], [330, 60], 1.6);
        c.grass([20, 0], [10, 160], [60, 330], 1.6);
        c.branch([70, 44], [190, 12], [300, 30], { n: 6, L: 34, W: 8, spread: 34 });
        c.branch([44, 70], [12, 190], [30, 300], { n: 6, L: 34, W: 8, spread: 34 });
        c.spray(60, 60, [66, 98, 128, 158, 192], 92, 8);
        c.spike([40, 30], [200, 6], [350, 30], 10, 7, 'b');
        c.spike([30, 40], [6, 200], [30, 350], 10, 7, 'b');
        c.breath(40, 40, 22, 150);
        c.breath(40, 40, 68, 150);
        c.breath(40, 40, 45, 120);
        c.cosmos(214, 66, 30, 'a', 12);
        c.cosmos(66, 214, 28, 'b', 30);
        c.daisy(152, 40, 26, 'w', 0);
        c.daisy(40, 150, 24, 'w', 10);
        c.daisy(136, 124, 16, 'w', 20);
        c.cosmos(88, 88, 42, 'a', 0);
        c.berries(176, 104, 5, 3.6, 'b');
      },
      divider(c) {
        c.grass([126, 36], [80, 24], [20, 34], 1.4);
        c.grass([134, 36], [180, 24], [240, 34], 1.4);
        c.spike([120, 36], [80, 22], [40, 30], 6, 3.2, 'b');
        c.spike([140, 36], [180, 22], [220, 30], 6, 3.2, 'b');
        c.daisy(102, 34, 10, 'w', 0);
        c.daisy(158, 34, 10, 'w', 15);
        c.cosmos(130, 32, 17, 'a', 0);
      },
      accent(c) {
        c.grass([0, 16], [100, 4], [200, 34], 2);
        c.grass([16, 0], [4, 100], [34, 200], 2);
        c.spray(34, 34, [70, 110, 150, 190], 70, 7);
        c.spike([24, 22], [110, 4], [196, 22], 8, 5.5, 'b');
        c.spike([22, 24], [4, 110], [22, 196], 8, 5.5, 'b');
        c.breath(26, 26, 45, 100);
        c.daisy(118, 36, 20, 'w', 0);
        c.daisy(36, 118, 18, 'w', 12);
        c.cosmos(96, 92, 15, 'b', 20);
        c.cosmos(52, 52, 36, 'a', 0);
      },
    },
    lineart: {
      corner(c) {
        c.branch([92, 40], [230, 4], [380, 42], { n: 9, L: 36, W: 11 });
        c.branch([40, 92], [4, 230], [42, 380], { n: 9, L: 36, W: 11 });
        c.spray(84, 80, [70, 110, 160, 196], 88, 18);
        c.branch([90, 96], [160, 128], [214, 116], { n: 4, L: 26, W: 9 });
        c.berries(256, 54, 5, 4, 'b');
        c.bud(300, 62, 12, 168, 'a');
        c.bud(62, 300, 11, 100, 'a');
        c.rose(176, 46, 40, 'a', 20);
        c.rose(46, 174, 36, 'a', 50);
        c.rose(80, 80, 62, 'a', 0);
      },
      divider(c) {
        c.branch([118, 34], [70, 18], [14, 34], { n: 6, L: 20, W: 7 });
        c.branch([142, 34], [190, 18], [246, 34], { n: 6, L: 20, W: 7 });
        c.rose(130, 32, 20, 'a', 10);
      },
      accent(c) {
        c.branch([14, 20], [110, -4], [206, 26], { n: 7, L: 26, W: 9 });
        c.branch([20, 14], [-4, 110], [24, 206], { n: 7, L: 26, W: 9 });
        c.bud(140, 28, 9, 70, 'a');
        c.rose(56, 56, 40, 'a', 0);
      },
    },
    ranunculus: {
      corner(c) {
        c.mirror(() => c.branch([92, 40], [230, 4], [384, 44], { n: 9, L: 36, W: 12 }));
        c.spray(82, 80, [64, 96, 124, 150, 178, 206], 88, 19);
        c.eucalyptus([70, 64], [170, 124], [232, 120], { n: 6, R: 11 });
        c.bud(300, 62, 11, 168, 'a');
        c.bud(62, 300, 11, 100, 'b');
        c.ranunculus(184, 44, 40, 'a', 10);
        c.ranunculus(44, 184, 36, 'w', 30);
        c.ranunculus(82, 80, 64, 'b', 0);
      },
      divider(c) {
        c.mirror(() => { c.branch([116, 34], [68, 18], [14, 34], { n: 6, L: 20, W: 7 }); c.bud(96, 40, 6, -72, 'a'); }, 'matrix(-1 0 0 1 260 0)');
        c.ranunculus(130, 32, 21, 'b', 0);
      },
      accent(c) {
        c.mirror(() => c.branch([14, 20], [110, -4], [206, 26], { n: 7, L: 26, W: 9 }));
        c.bud(156, 26, 8, 72, 'a');
        c.ranunculus(106, 34, 24, 'a', 20);
        c.ranunculus(52, 52, 40, 'b', 0);
      },
    },
    magnolia: {
      corner(c) {
        c.mirror(() => {
          c.twig([[12, 12], [90, 40], [190, 22], [290, 46], [392, 30]], 4.5);
          c.twig([[190, 22], [226, 4], [262, 0]], 2);
          c.leaf(140, 34, 70, 58, 20, 'leaf', 0.85);
          c.leaf(250, 38, 118, 52, 18, 'leaf', 0.85);
          c.mbud(262, 2, 20, 74);
          c.mbud(390, 30, 18, 96);
          c.magnolia(318, 46, 42, 118);
        });
        c.spray(40, 40, [104, 136, 166], 86, 24);
        c.magnolia(70, 70, 96, 135);
      },
      divider(c) {
        c.twig([[14, 44], [80, 34], [130, 48], [190, 34], [246, 42]], 2.6);
        c.leaf(84, 36, -60, 30, 10, 'leaf', 0.85);
        c.leaf(176, 38, 64, 30, 10, 'leaf', 0.85);
        c.mbud(18, 44, 12, -84);
        c.mbud(244, 42, 12, 90);
        c.magnolia(130, 52, 40, 0);
      },
      accent(c) {
        c.mirror(() => { c.twig([[8, 8], [80, 26], [150, 14], [214, 26]], 3); c.leaf(110, 22, 76, 40, 13, 'leaf', 0.85); c.mbud(212, 26, 14, 96); });
        c.magnolia(40, 40, 70, 135);
      },
    },
    cherry: {
      corner(c) {
        const side = () => {
          c.twig([[12, 12], [70, 34], [140, 22], [222, 46], [300, 38], [388, 60]], 4);
          c.twig([[140, 22], [170, 4], [200, -2]], 1.8);
          c.twig([[222, 46], [250, 70], [262, 92]], 1.8);
          [[170, 6, 15], [262, 90, 12], [300, 38, 14], [350, 52, 11], [118, 30, 13]].forEach(([x, y, r], i) => c.five(x, y, r, i % 2 ? 'w' : 'a', i * 20, notchP, 0.55));
          [[200, -2], [388, 60], [236, 52]].forEach(([x, y]) => { c.dot(x, y, 4, 'var(--fl-a-mid)', 0.85); c.dot(x - 1, y - 1, 1.5, 'var(--fl-bg)', 0.6); });
        };
        c.mirror(side);
        c.five(62, 58, 30, 'a', 0, notchP, 0.55);
        c.five(104, 34, 21, 'w', 30, notchP, 0.55);
        c.five(36, 104, 21, 'b', 14, notchP, 0.55);
        c.five(96, 92, 17, 'w', 50, notchP, 0.55);
      },
      divider(c) {
        c.twig([[10, 40], [70, 30], [130, 40], [190, 28], [250, 38]], 2.4);
        [[40, 34, 8, 'w'], [96, 32, 10, 'a'], [130, 38, 13, 'a'], [166, 32, 10, 'w'], [222, 34, 8, 'a']].forEach(([x, y, r, f], i) => c.five(x, y, r, f, i * 25, notchP, 0.55));
      },
      accent(c) {
        c.mirror(() => { c.twig([[8, 8], [80, 26], [150, 14], [214, 30]], 3); c.five(150, 16, 13, 'w', 20, notchP, 0.55); c.five(206, 30, 9, 'a', 0, notchP, 0.55); });
        c.five(48, 46, 26, 'a', 0, notchP, 0.55);
        c.five(84, 78, 15, 'w', 30, notchP, 0.55);
      },
    },
    orchids: {
      corner(c) {
        c.spray(8, 8, [108, 132, 160], 112, 26);
        const arch = (p0, p1, p2, rot) => {
          c.stem(Q(p0, p1, p2), 1.6);
          [[0.3, 30], [0.5, 27], [0.68, 23]].forEach(([t, r]) => { const p = qpt(p0, p1, p2, t); c.orchid(p[0], p[1], r, 'bl', rot + c.rand(-10, 10)); });
          [[0.82, 8], [0.9, 6], [0.97, 4.5]].forEach(([t, r]) => { const p = qpt(p0, p1, p2, t); c.fruit(p[0], p[1], r, r * 0.8, 0, 'a'); });
        };
        arch([40, 30], [220, -14], [392, 70], 0);
        arch([30, 40], [-14, 220], [70, 392], -90);
        c.orchid(74, 72, 50, 'bl', -20);
      },
      divider(c) {
        c.stem('M10 36Q130 14 250 36', 1.2);
        [[0.03, 3.5], [0.1, 5], [0.9, 5], [0.97, 3.5]].forEach(([t, r]) => { const p = qpt([10, 36], [130, 14], [250, 36], t); c.fruit(p[0], p[1], r, r * 0.8, 0, 'a'); });
        c.orchid(84, 30, 16, 'bl', -14);
        c.orchid(176, 30, 16, 'bl', 14);
        c.orchid(130, 30, 21, 'bl', 0);
      },
      accent(c) {
        c.spray(6, 6, [108, 140, 168], 80, 22);
        c.stem('M30 22Q130 -6 210 40', 1.3);
        c.orchid(110, 20, 21, 'bl', 6);
        c.orchid(160, 24, 16, 'bl', 14);
        c.fruit(200, 34, 4.5, 3.6, 0, 'a');
        c.orchid(48, 48, 34, 'bl', -20);
      },
    },
    lavender: {
      corner(c) {
        c.mirror(() => {
          c.leaf(26, 26, 86, 150, 5, 'euc', 0.75);
          c.leaf(26, 26, 98, 120, 4.5, 'euc', 0.75);
          [[394, 30, 'b'], [356, 58, 'a'], [330, 10, 'b'], [300, 80, 'b'], [262, 40, 'a']].forEach(([x, y, f]) => c.lavender([24, 24], [(24 + x) / 2, (24 + y) / 2 - 8], [x, y], 8.5, f));
        });
        c.bow(46, 46, 22, 135);
      },
      divider(c) {
        c.mirror(() => {
          c.leaf(130, 40, -82, 80, 3.5, 'euc', 0.75);
          c.lavender([130, 40], [80, 30], [12, 32], 5, 'b');
          c.lavender([130, 40], [84, 42], [34, 50], 4.6, 'a');
        }, 'matrix(-1 0 0 1 260 0)');
        c.bow(130, 40, 11, 0);
      },
      accent(c) {
        c.mirror(() => [[214, 18, 'b'], [190, 44, 'a'], [160, 8, 'b']].forEach(([x, y, f]) => c.lavender([14, 14], [(14 + x) / 2, (14 + y) / 2 - 5], [x, y], 6.5, f)));
        c.bow(30, 30, 15, 135);
      },
    },
    breath: {
      corner(c) {
        c.mirror(() => {
          c.fern([30, 26], [200, 0], [380, 40], 30);
          c.branch([60, 50], [170, 60], [250, 90], { n: 5, L: 30, W: 9 });
        });
        [8, 22, 36, 54, 68, 82].forEach((a, i) => c.breath(20, 20, a, [210, 170, 120, 120, 170, 210][i]));
        c.berries(90, 70, 6, 4, 'w');
        c.berries(70, 96, 5, 3.6, 'w');
        [30, 60].forEach((a) => c.breath(20, 20, a, 90));
      },
      divider(c) {
        c.mirror(() => { c.fern([124, 36], [70, 24], [12, 36], 12); c.breath(130, 38, -160, 60); }, 'matrix(-1 0 0 1 260 0)');
        c.breath(130, 40, -90, 26);
      },
      accent(c) {
        c.mirror(() => c.fern([14, 14], [110, -4], [208, 26], 20));
        [12, 32, 58, 78].forEach((a, i) => c.breath(12, 12, a, [140, 100, 100, 140][i]));
      },
    },
    olive: {
      corner(c) {
        c.mirror(() => {
          c.branch([20, 26], [200, 0], [392, 44], { n: 13, L: 46, W: 7, spread: 32, tone: 'euc', stemW: 1.5 });
          c.branch([40, 34], [180, 24], [300, 64], { n: 7, L: 40, W: 6, spread: 36, tone: 'leaf', stemW: 1.1 });
          [[150, 30, 9], [168, 40, 8], [262, 46, 8.5], [330, 52, 7.5]].forEach(([x, y, r]) => c.fruit(x, y, r * 0.78, r, 30, 'b'));
        });
        c.branch([30, 30], [110, 90], [176, 116], { n: 6, L: 40, W: 7, spread: 34, tone: 'euc' });
        c.fruit(100, 74, 8, 10, -30, 'b');
        c.fruit(116, 88, 7, 9, -40, 'a');
      },
      divider(c) {
        c.mirror(() => { c.branch([128, 36], [74, 22], [12, 36], { n: 8, L: 22, W: 4, spread: 32, tone: 'euc', stemW: 1 }); c.fruit(110, 38, 4.4, 5.6, 20, 'b'); }, 'matrix(-1 0 0 1 260 0)');
        c.fruit(130, 30, 4.6, 6, 0, 'a');
      },
      accent(c) {
        c.mirror(() => { c.branch([10, 16], [110, -4], [212, 30], { n: 9, L: 32, W: 5, spread: 32, tone: 'euc', stemW: 1.2 }); c.fruit(120, 16, 6, 7.5, 30, 'b'); });
      },
    },
    calla: {
      corner(c) {
        c.mirror(() => {
          c.leaf(12, 24, 86, 170, 16, 'leaf', 0.75);
          c.stem('M0 34Q130 20 250 44', 2.4, 'leaf');
          c.stem('M0 40Q160 48 330 34', 2.2, 'leaf');
          c.calla(250, 44, 66, 104, 'bl');
          c.calla(330, 34, 54, 86, 'a');
        });
        c.stem('M10 10L66 66', 2.6, 'leaf');
        c.spray(14, 14, [110, 160], 90, 20);
        c.calla(66, 66, 92, 135, 'bl');
      },
      divider(c) {
        c.stem('M30 40Q130 52 222 36', 1.8, 'leaf');
        c.stem('M38 38Q130 54 230 40', 1.8, 'leaf');
        c.leaf(130, 46, -80, 60, 9, 'leaf', 0.8);
        c.leaf(130, 46, 80, 60, 9, 'leaf', 0.8);
        c.calla(34, 40, 30, -80, 'bl');
        c.calla(226, 38, 30, 84, 'a');
      },
      accent(c) {
        c.mirror(() => { c.stem('M0 22Q90 12 170 30', 1.8, 'leaf'); c.calla(170, 30, 42, 102, 'a'); });
        c.calla(30, 30, 64, 135, 'bl');
      },
    },
    hydrangea: {
      corner(c) {
        c.mirror(() => c.branch([92, 40], [230, 4], [384, 44], { n: 8, L: 42, W: 15 }));
        c.spray(84, 84, [70, 106, 140, 180, 206], 104, 28);
        [[250, 50], [300, 36]].forEach(([x, y]) => c.ring(x, y, 4, 7, 4.3, roundP, 'a', 0.8, 20, 8));
        c.hydrangea(190, 46, 40, 'a', 26);
        c.hydrangea(46, 188, 38, 'w', 26);
        c.hydrangea(84, 82, 72, 'b');
      },
      divider(c) {
        c.mirror(() => c.branch([114, 34], [66, 18], [12, 36], { n: 5, L: 22, W: 8 }), 'matrix(-1 0 0 1 260 0)');
        c.hydrangea(130, 32, 25, 'b', 26);
      },
      accent(c) {
        c.mirror(() => c.branch([14, 22], [110, -4], [206, 28], { n: 6, L: 30, W: 11 }));
        c.hydrangea(116, 32, 22, 'a', 18);
        c.hydrangea(52, 52, 44, 'b', 34);
      },
    },
    tulips: {
      corner(c) {
        const fam = ['b', 'a', 'w', 'b', 'a'];
        [[6, 360], [22, 290], [45, 170], [68, 290], [84, 360]].forEach(([a, L], i) => {
          const r = a / DEG, ex = 12 + Math.cos(r) * L, ey = 12 + Math.sin(r) * L;
          c.stem(S`M12 12Q${12 + Math.cos(r + 0.05) * L * 0.5} ${12 + Math.sin(r + 0.05) * L * 0.5} ${ex} ${ey}`, 2, 'leaf');
          c.leaf(12, 12, a + 90 + (i < 2 ? 5 : i > 2 ? -5 : 8), L * 0.5, i === 2 ? 9 : 14, 'leaf', 0.75);
          c.tulip(ex, ey, i === 2 ? 64 : 56, a + 90, fam[i]);
        });
      },
      divider(c) {
        c.leaf(130, 56, -70, 70, 8, 'leaf', 0.8);
        c.leaf(130, 56, 70, 70, 8, 'leaf', 0.8);
        c.stem('M130 58Q100 50 70 44', 1.4, 'leaf');
        c.stem('M130 58Q160 50 190 44', 1.4, 'leaf');
        c.tulip(70, 44, 24, -76, 'a');
        c.tulip(190, 44, 24, 76, 'a');
        c.tulip(130, 54, 34, 0, 'b');
      },
      accent(c) {
        [[8, 200], [45, 110], [82, 200]].forEach(([a, L], i) => {
          const r = a / DEG, ex = 8 + Math.cos(r) * L, ey = 8 + Math.sin(r) * L;
          c.stem(S`M8 8L${ex} ${ey}`, 1.6, 'leaf');
          c.leaf(8, 8, a + 90 + (i === 1 ? 10 : 0), L * 0.55, i === 1 ? 7 : 10, 'leaf', 0.8);
          c.tulip(ex, ey, i === 1 ? 46 : 38, a + 90, i === 1 ? 'b' : 'a');
        });
      },
    },
    anemones: {
      corner(c) {
        c.mirror(() => c.branch([92, 40], [230, 4], [384, 44], { n: 9, L: 34, W: 10 }));
        c.spray(80, 80, [66, 100, 130, 160, 196], 90, 17);
        c.mirror(() => { c.stem('M180 44Q250 30 300 58', 1.2); c.dot(300, 58, 7, 'var(--fl-dark)', 0.85); c.dot(298, 56, 2.2, 'var(--fl-bg)', 0.3); });
        c.anemone(186, 44, 38, 'a', 10);
        c.anemone(44, 184, 34, 'b', 30);
        c.anemone(82, 80, 62, 'w', 0);
      },
      divider(c) {
        c.mirror(() => c.branch([116, 34], [68, 18], [14, 34], { n: 6, L: 20, W: 7 }), 'matrix(-1 0 0 1 260 0)');
        c.anemone(130, 32, 22, 'w', 10);
      },
      accent(c) {
        c.mirror(() => c.branch([14, 20], [110, -4], [206, 26], { n: 7, L: 26, W: 9 }));
        c.anemone(110, 32, 22, 'a', 20);
        c.anemone(52, 52, 40, 'w', 0);
      },
    },
    citrus: {
      corner(c) {
        c.mirror(() => {
          c.branch([60, 30], [220, 6], [390, 46], { n: 9, L: 46, W: 18, spread: 46, stemW: 1.6 });
          c.five(244, 34, 15, 'w', 10, pointP, 0.34, 'var(--fl-a-mid)');
          c.mbud(300, 50, 13, 120);
        });
        c.spray(60, 60, [70, 110, 160, 200], 96, 36);
        c.fruit(150, 66, 26, 26, 0, 'a');
        c.fruit(66, 150, 22, 22, 0, 'a');
        c.five(58, 56, 30, 'w', 0, pointP, 0.34, 'var(--fl-a-mid)');
        c.five(110, 30, 18, 'w', 30, pointP, 0.34, 'var(--fl-a-mid)');
        c.five(30, 110, 18, 'w', 12, pointP, 0.34, 'var(--fl-a-mid)');
      },
      divider(c) {
        c.mirror(() => c.branch([120, 36], [70, 22], [14, 36], { n: 5, L: 24, W: 10, spread: 46 }), 'matrix(-1 0 0 1 260 0)');
        c.fruit(150, 38, 10, 10, 0, 'a');
        c.five(118, 32, 15, 'w', 0, pointP, 0.34, 'var(--fl-a-mid)');
      },
      accent(c) {
        c.mirror(() => c.branch([20, 16], [110, -4], [206, 30], { n: 6, L: 34, W: 13, spread: 46 }));
        c.fruit(108, 44, 17, 17, 0, 'a');
        c.five(46, 44, 26, 'w', 0, pointP, 0.34, 'var(--fl-a-mid)');
      },
    },
    pampas: {
      corner(c) {
        c.mirror(() => {
          c.plume([16, 30], [200, 0], [388, 36], 30);
          c.plume([24, 40], [170, 40], [300, 92], 24);
          c.branch([40, 50], [120, 30], [230, 22], { n: 6, L: 30, W: 6, spread: 34, tone: 'dry' });
          c.stem('M40 46Q190 60 262 52', 0.8, 'dry-deep');
          c.bunny(262, 52, 11, 96);
          c.stem('M40 46Q150 90 200 104', 0.7, 'dry-deep');
          c.dot(200, 104, 6, 'var(--fl-a-mid)', 0.9);
          c.dot(198, 102, 2, 'var(--fl-bg)', 0.45);
        });
        c.palm(26, 26, 86, 135);
      },
      divider(c) {
        c.mirror(() => { c.plume([126, 40], [80, 24], [8, 32], 14); c.bunny(116, 42, 6, -70); }, 'matrix(-1 0 0 1 260 0)');
        c.palm(130, 52, 32, 0);
      },
      accent(c) {
        c.mirror(() => { c.plume([10, 20], [110, 0], [212, 26], 20); c.bunny(150, 46, 8, 104); c.stem('M30 34Q100 50 150 46', 0.7, 'dry-deep'); });
        c.palm(16, 16, 62, 135);
      },
    },
    desert: {
      corner(c) {
        c.mirror(() => {
          c.agave(18, 30, 230, 88, 14, 4);
          c.pad(214, 40, 24, 100, 'b');
          c.pad(306, 34, 17, 80, 'a');
        });
        c.echeveria(176, 46, 28, 10);
        c.echeveria(46, 172, 26, 30);
        c.echeveria(78, 76, 56, 0);
      },
      divider(c) {
        c.mirror(() => { c.agave(130, 40, 110, -84, 8, 3); c.pad(96, 34, 10, -60, 'a'); }, 'matrix(-1 0 0 1 260 0)');
        c.echeveria(130, 34, 22, 0);
      },
      accent(c) {
        c.mirror(() => c.agave(10, 20, 150, 90, 12, 3));
        c.pad(128, 30, 17, 100, 'b');
        c.echeveria(52, 50, 40, 0);
      },
    },
    goldline: {
      corner(c) {
        c.mirror(() => {
          c.branch([92, 40], [230, 4], [384, 44], { n: 9, L: 34, W: 10 });
          [[156, 22, -40], [214, 34, 150], [300, 30, -30], [348, 50, 160]].forEach(([x, y, a]) => c.goldLeaf(x, y, a, 18, 5.5));
          c.berries(262, 54, 4, 3.2);
        });
        c.spray(80, 80, [70, 104, 140, 176, 200], 86, 16);
        c.five(182, 46, 30, 'a', 12, roundP, 0.5);
        c.five(46, 180, 26, 'a', 30, roundP, 0.5);
        c.anemone(80, 78, 58, 'a', 0);
        [[130, 120, -45], [118, 136, 40]].forEach(([x, y, a]) => c.goldLeaf(x, y, a, 22, 6));
      },
      divider(c) {
        c.mirror(() => { c.branch([116, 34], [68, 18], [14, 34], { n: 6, L: 20, W: 6 }); c.goldLeaf(60, 26, -60, 12, 3.6); }, 'matrix(-1 0 0 1 260 0)');
        c.anemone(130, 32, 20, 'a', 10);
      },
      accent(c) {
        c.mirror(() => { c.branch([14, 20], [110, -4], [206, 26], { n: 7, L: 26, W: 8 }); c.goldLeaf(140, 18, -40, 15, 4.5); });
        c.five(112, 34, 18, 'a', 10, roundP, 0.5);
        c.anemone(52, 52, 38, 'a', 0);
      },
    },
    romix: {
      corner(c) {
        c.mirror(() => {
          c.eucalyptus([60, 24], [220, -4], [388, 36], { n: 14, R: 13 });
          c.branch([92, 44], [220, 20], [340, 64], { n: 7, L: 34, W: 11 });
        });
        c.spray(84, 84, [70, 104, 140, 176, 204], 100, 22);
        c.bud(296, 66, 12, 166, 'a');
        c.bud(66, 296, 11, 104, 'b');
        c.hydrangea(150, 118, 22, 'w', 22);
        c.rose(190, 44, 40, 'a', 20);
        c.ranunculus(46, 186, 36, 'w', 20);
        c.peony(84, 84, 76, 'b', 0);
      },
      divider(c) {
        c.mirror(() => { c.eucalyptus([118, 34], [70, 18], [12, 34], { n: 6, R: 8 }); c.ranunculus(104, 36, 11, 'w', 0); }, 'matrix(-1 0 0 1 260 0)');
        c.rose(130, 32, 21, 'a', 10);
      },
      accent(c) {
        c.mirror(() => c.eucalyptus([24, 14], [110, -4], [210, 22], { n: 10, R: 12 }));
        c.ranunculus(112, 34, 20, 'w', 10);
        c.rose(96, 74, 18, 'a', 30);
        c.peony(52, 52, 44, 'b', 0);
      },
    },
    bohomix: {
      corner(c) {
        c.palm(24, 24, 92, 135);
        c.mirror(() => {
          c.plume([20, 40], [190, 4], [384, 34], 24);
          c.branch([70, 50], [170, 60], [250, 92], { n: 6, L: 30, W: 6, spread: 34, tone: 'dry' });
          c.bunny(300, 64, 10, 100);
          c.stem('M80 60Q220 72 300 64', 0.7, 'dry-deep');
        });
        c.anemone(184, 46, 30, 'a', 0);
        c.anemone(46, 182, 27, 'b', 20);
        c.echeveria(80, 78, 50, 0);
      },
      divider(c) {
        c.mirror(() => { c.plume([124, 38], [80, 24], [10, 32], 12); c.anemone(100, 36, 9, 'a', 0); }, 'matrix(-1 0 0 1 260 0)');
        c.echeveria(130, 34, 21, 0);
      },
      accent(c) {
        c.palm(14, 14, 64, 135);
        c.mirror(() => c.plume([8, 22], [110, 0], [212, 26], 15));
        c.anemone(112, 36, 18, 'a', 0);
        c.echeveria(52, 50, 36, 0);
      },
    },
  };

  // Gradients use CSS variables via classes, so they recolor with the theme (stops inherit from the <svg>).
  function defs(id, w, h) {
    const fam = (k, a, b, c2) => `<linearGradient id="${id}-${k}" x1="0" y1="1" x2="0" y2="0">` +
      `<stop offset="0" style="stop-color:var(--fl-${a})"/><stop offset=".5" style="stop-color:var(--fl-${b})"/><stop offset="1" style="stop-color:var(--fl-${c2})"/></linearGradient>`;
    return '<defs>' + fam('a', 'a-deep', 'a-mid', 'a-light') + fam('b', 'b-deep', 'b-mid', 'b-light') +
      fam('w', 'w-deep', 'w-mid', 'w') + fam('leaf', 'leaf-deep', 'leaf', 'leaf-light') + fam('euc', 'euc-deep', 'euc', 'euc-light') + fam('dry', 'dry-deep', 'dry', 'dry-light') + fam('bl', 'a-mid', 'w-mid', 'w') +
      // metallic sheen for Gold-Leaf Line Art: bands of light across the whole drawing
      `<linearGradient id="${id}-gold" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${w}" y2="${h}">` +
      ['gold-deep', 'gold-light', 'gold', 'gold-deep', 'gold-light', 'gold'].map((v, i) => `<stop offset="${(i / 5).toFixed(2)}" style="stop-color:var(--fl-${v})"/>`).join('') + '</linearGradient>' +
      `<filter id="${id}-wc" x="-3%" y="-3%" width="106%" height="106%"><feTurbulence type="fractalNoise" baseFrequency=".045" numOctaves="2" seed="4" result="n"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="n" scale="3.2" xChannelSelector="R" yChannelSelector="G"/></filter></defs>`;
  }

  const SEEDS = { corner: 11, divider: 5, accent: 23 };
  const cache = {};
  let uid = 0;
  function markup(style, part) {
    const key = style + ':' + part;
    if (cache[key]) return cache[key];
    const art = Object.prototype.hasOwnProperty.call(ART, style) && ART[style][part];
    if (!art) return '';
    const c = new Ctx('__ID__', style === 'lineart' || style === 'goldline', SEEDS[part] + style.length);
    if (style === 'goldline') c.ink = 'url(#__ID__-gold)';
    art(c);
    const [w, h] = VIEW[part];
    cache[key] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" class="fl fl-${style} fl-${part}" aria-hidden="true" focusable="false" preserveAspectRatio="xMinYMin meet">` +
      defs('__ID__', w, h) + (style === 'goldline' ? `<g>${c.out.join('')}</g></svg>` : `<g filter="url(#__ID__-wc)">${c.out.join('')}</g></svg>`);
    return cache[key];
  }
  function node(style, part, cls) {
    const m = markup(style, part);
    if (!m) return null;
    const t = document.createElement('template');
    t.innerHTML = m.replace(/__ID__/g, 'fl' + (++uid));
    const svg = t.content.firstChild;
    if (cls) cls.split(' ').forEach((x) => x && svg.classList.add(x));
    return svg;
  }

  // ---------- watercolor (realistic) sets: real painted PNG/WebP art from the server (/floral/:id) ----------
  // Style value `wc:<key>`. register([{key, name, corner:{url,w,h}, divider?, accent?}]) — accent falls back to the corner
  // image (the CSS sizes it down); divider falls back to the accent/corner art. Rendered as <img> (decorative).
  const WC = {};
  function register(sets) {
    (Array.isArray(sets) ? sets : [sets]).forEach((x) => {
      if (x && typeof x.key === 'string' && /^[a-z0-9-]{1,40}$/.test(x.key) && x.corner && x.corner.url) WC['wc:' + x.key] = x;
    });
  }
  const isWc = (s) => typeof s === 'string' && Object.prototype.hasOwnProperty.call(WC, s);
  function wcNode(style, part, cls) {
    const set = WC[style];
    const pic = (part === 'divider' ? set.divider || set.accent : part === 'accent' ? set.accent : null) || set.corner;
    if (!pic || !/^\/floral\/\d+(\?v=[a-z0-9]+)?$/.test(pic.url)) return null;
    const img = document.createElement('img');
    img.alt = ''; img.setAttribute('aria-hidden', 'true'); img.decoding = 'async'; img.draggable = false;
    // Hero corners load right away; dividers/accents further down the page load lazily.
    if (part !== 'corner') img.loading = 'lazy';
    if (pic.w && pic.h) { img.width = pic.w; img.height = pic.h; }
    img.src = pic.url;
    img.className = `fl fl-wc fl-${part}`;
    if (cls) cls.split(' ').forEach((x) => x && img.classList.add(x));
    return img;
  }
  function anyNode(style, part, cls) { return isWc(style) ? wcNode(style, part, cls) : node(style, part, cls); }

  window.Florals = {
    STYLES, GROUPS, node: anyNode, markup, register, wcSets: () => Object.keys(WC).map((k) => WC[k]),
    has: (s) => typeof s === 'string' && (Object.prototype.hasOwnProperty.call(ART, s) || isWc(s)),
  };
})();
