// Printable QR sign: Print button + the chosen flowers (Site Content → Flowers) in the top corners.
(function () {
  'use strict';
  document.addEventListener('DOMContentLoaded', () => {
    const p = document.getElementById('qs-print');
    if (p) p.addEventListener('click', () => window.print());
    const F = window.Florals;
    if (!F) return;
    fetch('/api/site', { credentials: 'same-origin' }).then((r) => r.json()).then((d) => {
      const c = (d && d.content) || {};
      if (F.register && c.floralSet) F.register([c.floralSet]);
      const fl = c.florals || {};
      if (!F.has(fl.style)) return;
      document.body.style.setProperty('--fl-op', String(Math.min(100, Math.max(40, Number(fl.opacity) || 85)) / 100));
      document.querySelectorAll('.qs-card').forEach((card) => {
        card.querySelectorAll('.qs-fl').forEach((spot) => {
          const n = F.node(fl.style, 'corner');
          if (n) { if (n.tagName === 'IMG') n.loading = 'eager'; spot.append(n); }
        });
        card.classList.add('has-fl');
      });
    }).catch(() => {});
  });
})();
