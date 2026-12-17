/* Client-side photo resizing + upload with progress. */
(function () {
  'use strict';

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve({ img, url });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This photo format isn\'t supported by your browser.')); };
      img.src = url;
    });
  }

  function toBlob(canvas, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Couldn\'t process this photo.'))), 'image/jpeg', quality);
    });
  }

  // square: center-crop to a square first (wedding-party headshots).
  function draw(img, maxEdge, square) {
    let sx = 0, sy = 0, w0 = img.naturalWidth, h0 = img.naturalHeight;
    if (square) {
      const side = Math.min(w0, h0);
      sx = Math.round((w0 - side) / 2); sy = Math.round((h0 - side) / 2); w0 = h0 = side;
    }
    const scale = Math.min(1, maxEdge / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, w0, h0, 0, 0, w, h);
    return c;
  }

  // Browsers apply EXIF orientation when drawing <img>, so output is upright.
  async function resize(file, opts) {
    const o = Object.assign({ max: 2000, thumb: 500, quality: 0.85, square: false }, opts || {});
    const { img, url } = await loadImage(file);
    try {
      const full = draw(img, o.max, o.square);
      let fullBlob = await toBlob(full, o.quality);
      if (fullBlob.size > 5.5 * 1024 * 1024) fullBlob = await toBlob(full, 0.7);
      const thumbBlob = await toBlob(draw(img, o.thumb, o.square), 0.8);
      return { full: fullBlob, thumb: thumbBlob, width: full.width, height: full.height, preview: URL.createObjectURL(thumbBlob) };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function send(url, resized, fields, onProgress) {
    return new Promise((resolve, reject) => {
      const fd = new FormData();
      fd.append('width', String(resized.width));
      fd.append('height', String(resized.height));
      Object.entries(fields || {}).forEach(([k, v]) => fd.append(k, v || ''));
      fd.append('full', resized.full, 'photo.jpg');
      fd.append('thumb', resized.thumb, 'thumb.jpg');
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* not json */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data || {});
        else reject(new Error((data && data.error) || `Upload failed (${xhr.status}).`));
      };
      xhr.onerror = () => reject(new Error('Network problem — please try again.'));
      xhr.send(fd);
    });
  }

  window.Uploader = { resize, send };
})();
