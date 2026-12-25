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

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    return { c, ctx };
  }

  // Draw src (an <img> or canvas; region sx,sy,sw,sh) into a w×h canvas. Big reductions step down by halves first:
  // a single huge drawImage downscale averages too few pixels in most browsers and looks mushy/aliased.
  function scaleTo(src, sx, sy, sw, sh, w, h) {
    let cur = src, cx = sx, cy = sy, cw = sw, ch = sh;
    while (cw / 2 >= w * 1.0001 && ch / 2 >= h * 1.0001) {
      const nw = Math.max(w, Math.round(cw / 2)), nh = Math.max(h, Math.round(ch / 2));
      const step = canvas(nw, nh);
      step.ctx.drawImage(cur, cx, cy, cw, ch, 0, 0, nw, nh);
      if (cur !== src) { cur.width = cur.height = 0; } // free the previous step (iOS canvas memory)
      cur = step.c; cx = 0; cy = 0; cw = nw; ch = nh;
    }
    const out = canvas(w, h);
    out.ctx.fillStyle = '#fff';
    out.ctx.fillRect(0, 0, w, h);
    out.ctx.drawImage(cur, cx, cy, cw, ch, 0, 0, w, h);
    if (cur !== src) { cur.width = cur.height = 0; }
    return out.c;
  }

  // square: center-crop to a square first (wedding-party headshots).
  function draw(src, maxEdge, square) {
    let sx = 0, sy = 0, w0 = src.naturalWidth || src.width, h0 = src.naturalHeight || src.height;
    if (square) {
      const side = Math.min(w0, h0);
      sx = Math.round((w0 - side) / 2); sy = Math.round((h0 - side) / 2); w0 = h0 = side;
    }
    const scale = Math.min(1, maxEdge / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
    return scaleTo(src, sx, sy, w0, h0, w, h);
  }

  // Browsers apply EXIF orientation when drawing <img>, so output is upright. The server re-encodes with sharp and
  // makes the grid sizes; the thumb sent here is only its fallback (and the upload preview).
  async function resize(file, opts) {
    const o = Object.assign({ max: 2560, thumb: 600, quality: 0.9, thumbQuality: 0.82, square: false }, opts || {});
    const { img, url } = await loadImage(file);
    try {
      const full = draw(img, o.max, o.square);
      let fullBlob = await toBlob(full, o.quality);
      if (fullBlob.size > 5.5 * 1024 * 1024) fullBlob = await toBlob(full, 0.7);
      const thumbBlob = await toBlob(draw(full, o.thumb, false), o.thumbQuality); // from the full canvas: no second decode
      const out = { full: fullBlob, thumb: thumbBlob, width: full.width, height: full.height, preview: URL.createObjectURL(thumbBlob) };
      full.width = full.height = 0;
      return out;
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
