/* Fancy flowers: original botanical SVG artwork drawn in code (no images, no clip art).
   Every color is a CSS variable (see .fl in style.css), derived from the wedding colors, so the art recolors itself
   with any palette. Static, trusted markup only — no user data ever goes into these SVGs.
   Florals.node(style, part) → <svg> element. part: 'corner' (hero corner, anchored top-left; the bottom-right one is
   the same art rotated 180°), 'divider' (section divider sprig), 'accent' (small corner accent for sections/cards). */
(function () {
  'use strict';

  const STYLES = [
    ['roses', 'Garden Roses'],
    ['peonies', 'Peonies'],
    ['eucalyptus', 'Eucalyptus & Greenery'],
    ['wildflowers', 'Wildflowers'],
    ['lineart', 'Line-Art Botanicals'],
  ];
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
      this.push(`<path d="${shape}" transform="${at(x, y, deg)}" style="fill:var(--fl-bg);stroke:var(--fl-ink)" class="ln"/>`);
      return;
    }
    this.push(`<path d="${shape}" transform="${at(x, y, deg)}" fill="${this.grad(fam)}" opacity="${r1(op * 100) / 100}" style="stroke:var(--fl-${fam}-deep);stroke-opacity:.22;stroke-width:.7"/>`);
  };
  Ctx.prototype.stem = function (d, w, tone) {
    if (this.line) { this.push(`<path d="${d}" class="ln" style="fill:none;stroke:var(--fl-ink)"/>`); return; }
    this.push(`<path d="${d}" style="fill:none;stroke:var(--fl-${tone || 'leaf-deep'});stroke-width:${w};stroke-linecap:round;stroke-opacity:.8"/>`);
  };
  Ctx.prototype.leaf = function (x, y, deg, L, W, tone, op) {
    const bend = this.rand(-W * 0.25, W * 0.25);
    const d = leafShape(L, W, bend);
    if (this.line) {
      this.push(`<g transform="${at(x, y, deg)}"><path d="${d}" class="ln" style="fill:var(--fl-bg);stroke:var(--fl-ink)"/>` +
        `<path d="M0 0Q${r1(bend * 0.5 + W * 0.1)} ${r1(-L * 0.5)} ${r1(bend * 0.6)} ${r1(-L * 0.92)}" class="ln" style="fill:none;stroke:var(--fl-ink);stroke-opacity:.7"/></g>`);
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
        this.push(`<ellipse cx="${r1(cx)}" cy="${r1(cy)}" rx="${r1(R)}" ry="${r1(R * 0.92)}" transform="rotate(${r1(ang * DEG)} ${r1(cx)} ${r1(cy)})" class="ln" style="fill:var(--fl-bg);stroke:var(--fl-ink)"/>`);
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
      this.push(`<path d="M${r1(cx - h)} ${r1(cy + h * 0.2)}Q${r1(cx)} ${r1(cy - h * 1.3)} ${r1(cx + h)} ${r1(cy)}M${r1(cx - h * 0.5)} ${r1(cy + h * 0.6)}Q${r1(cx + h * 0.3)} ${r1(cy + h * 0.2)} ${r1(cx + h * 0.4)} ${r1(cy - h * 0.6)}" class="ln" style="fill:none;stroke:var(--fl-ink)"/>`);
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
      for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; this.push(`<circle cx="${r1(x + Math.cos(a) * R * 0.12)}" cy="${r1(y + Math.sin(a) * R * 0.12)}" r="${r1(R * 0.025)}" style="fill:var(--fl-ink)"/>`); }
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
      if (this.line) { this.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rr)}" class="ln" style="fill:var(--fl-bg);stroke:var(--fl-ink)"/>`); continue; }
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
    if (this.line) { this.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 0.24)}" class="ln" style="fill:var(--fl-bg);stroke:var(--fl-ink)"/>`); return; }
    this.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 0.26)}" style="fill:var(--fl-a-deep);opacity:.85"/>` +
      `<circle cx="${r1(x - R * 0.07)}" cy="${r1(y - R * 0.07)}" r="${r1(R * 0.1)}" style="fill:var(--fl-a-light);opacity:.7"/>`);
  };
  Ctx.prototype.cosmos = function (x, y, R, fam, rot) {
    for (let i = 0; i < 8; i++) {
      const a = (rot || 0) + 45 * i + this.rand(-6, 6);
      this.petal(rufflePetal(R * this.rand(0.9, 1.05), R * 0.36, 0), x, y, a, fam, 0.72);
    }
    if (this.line) { this.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 0.18)}" class="ln" style="fill:var(--fl-bg);stroke:var(--fl-ink)"/>`); return; }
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
          ? `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rr)}" class="ln" style="fill:var(--fl-bg);stroke:var(--fl-ink)"/>`
          : `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rr)}" style="fill:var(--fl-w-mid);stroke:var(--fl-a-mid);stroke-width:.6;opacity:.95"/>`);
      }
    }
  };
  Ctx.prototype.grass = function (p0, p1, p2, w) {
    if (this.line) { this.stem(`M${r1(p0[0])} ${r1(p0[1])}Q${r1(p1[0])} ${r1(p1[1])} ${r1(p2[0])} ${r1(p2[1])}`); return; }
    const d = `M${r1(p0[0] - w)} ${r1(p0[1])}Q${r1(p1[0])} ${r1(p1[1])} ${r1(p2[0])} ${r1(p2[1])}Q${r1(p1[0] + w)} ${r1(p1[1] + w)} ${r1(p0[0] + w)} ${r1(p0[1])}Z`;
    this.push(`<path d="${d}" style="fill:var(--fl-leaf);opacity:.55"/>`);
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
  };

  // Gradients use CSS variables via classes, so they recolor with the theme (stops inherit from the <svg>).
  function defs(id) {
    const fam = (k, a, b, c2) => `<linearGradient id="${id}-${k}" x1="0" y1="1" x2="0" y2="0">` +
      `<stop offset="0" style="stop-color:var(--fl-${a})"/><stop offset=".5" style="stop-color:var(--fl-${b})"/><stop offset="1" style="stop-color:var(--fl-${c2})"/></linearGradient>`;
    return '<defs>' + fam('a', 'a-deep', 'a-mid', 'a-light') + fam('b', 'b-deep', 'b-mid', 'b-light') +
      fam('w', 'w-deep', 'w-mid', 'w') + fam('leaf', 'leaf-deep', 'leaf', 'leaf-light') + fam('euc', 'euc-deep', 'euc', 'euc-light') +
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
    const c = new Ctx('__ID__', style === 'lineart', SEEDS[part] + style.length);
    art(c);
    const [w, h] = VIEW[part];
    cache[key] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" class="fl fl-${style} fl-${part}" aria-hidden="true" focusable="false" preserveAspectRatio="xMinYMin meet">` +
      defs('__ID__') + `<g filter="url(#__ID__-wc)">${c.out.join('')}</g></svg>`;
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

  window.Florals = { STYLES, node, markup, has: (s) => typeof s === 'string' && Object.prototype.hasOwnProperty.call(ART, s) };
})();
