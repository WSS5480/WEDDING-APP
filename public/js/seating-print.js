// Printable seating chart / escort-card list: just the Print button (CSP: no inline scripts).
(function () {
  'use strict';
  document.addEventListener('DOMContentLoaded', () => {
    const p = document.getElementById('sp-print');
    if (p) p.addEventListener('click', () => window.print());
  });
})();
