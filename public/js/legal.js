/* Privacy / SMS terms pages: fill the shared header/footer + watermark. */
(function () {
  'use strict';
  document.addEventListener('DOMContentLoaded', () => {
    W.api('/api/site').then((d) => W.fillChrome(d.content)).catch(() => {});
  });
})();
