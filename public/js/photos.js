(function () {
  'use strict';
  const { el, clear, icon, api } = W;
  const $ = (id) => document.getElementById(id);
  const photos = [];
  let more = true;
  let loading = false;
  let current = -1;

  // ---------- grid ----------
  // Drawn width of a tile in #grid.grid.wide (max 1200px): 4 columns from 1040px (290px from 1280px), 3 from 720px,
  // 2 from 370px, 1 below. Keep in step with style.css .grid if the columns change.
  const GRID_SIZES = '(min-width: 1280px) 290px, (min-width: 1040px) calc(25vw - 20px), (min-width: 720px) calc(33.3vw - 23px), (min-width: 370px) calc(50vw - 25px), calc(100vw - 40px)';
  function addTile(p) {
    const idx = photos.length;
    photos.push(p);
    const img = W.photoImg(p, GRID_SIZES, p.caption || (p.uploader ? `Photo shared by ${p.uploader}` : 'Wedding photo'));
    const done = () => img.classList.add('loaded');
    img.addEventListener('load', done);
    img.addEventListener('error', done);
    if (img.complete) done();
    const btn = el('button', { class: 'ph', type: 'button', 'aria-label': `Open photo ${idx + 1}` }, img,
      p.caption ? el('span', { class: 'cap' }, p.caption) : null);
    btn.addEventListener('click', () => openLb(idx));
    $('grid').append(btn);
  }

  async function loadMore() {
    if (loading || !more) return;
    loading = true;
    $('more').disabled = true;
    try {
      const last = photos[photos.length - 1];
      const data = await api('/api/photos?limit=24' + (last ? `&before=${last.id}` : ''));
      data.photos.forEach(addTile);
      more = data.more;
    } catch (e) {
      W.toast(e.message);
    } finally {
      loading = false;
      $('loading').classList.add('hidden');
      $('more').disabled = false;
      $('more').classList.toggle('hidden', !more);
      $('empty').classList.toggle('hidden', photos.length > 0);
    }
  }

  function reset() {
    photos.length = 0;
    more = true;
    clear($('grid'));
    return loadMore();
  }

  // ---------- lightbox ----------
  let lastFocus = null;
  function show(i) {
    if (i < 0 || i >= photos.length) return;
    current = i;
    const p = photos[i];
    const img = $('lb-img');
    img.style.opacity = '0.3';
    img.onload = () => { img.style.opacity = '1'; };
    img.src = W.photoUrl(p, 'full');
    img.alt = p.caption || 'Wedding photo';
    $('lb-cap').textContent = p.caption || '';
    $('lb-by').textContent = p.uploader ? `Shared by ${p.uploader}` : '';
    $('lb-count').textContent = `${i + 1} / ${photos.length}${more ? '+' : ''}`;
    $('lb-dl').href = `/photo/${p.id}/full?download=1`;
    $('lb-prev').disabled = i === 0;
    $('lb-next').disabled = i === photos.length - 1 && !more;
    // Preload neighbours
    [i - 1, i + 1].forEach((j) => { if (photos[j]) { const x = new Image(); x.src = W.photoUrl(photos[j], 'full'); } });
  }
  function openLb(i) {
    lastFocus = document.activeElement;
    $('lb').classList.add('open');
    document.body.style.overflow = 'hidden';
    show(i);
    $('lb-close').focus();
  }
  function closeLb() {
    $('lb').classList.remove('open');
    document.body.style.overflow = '';
    current = -1;
    if (lastFocus) lastFocus.focus();
    if (location.search.includes('open=')) history.replaceState(null, '', '/photos');
  }
  async function next() {
    if (current === photos.length - 1 && more) await loadMore();
    show(current + 1);
  }
  function prev() { show(current - 1); }

  function initLb() {
    $('lb-prev').append(icon('left'));
    $('lb-next').append(icon('right'));
    $('lb-close').append(icon('close'));
    $('lb-dl').append(icon('download'));
    $('lb-prev').addEventListener('click', prev);
    $('lb-next').addEventListener('click', next);
    $('lb-close').addEventListener('click', closeLb);
    document.addEventListener('keydown', (e) => {
      if (current < 0) return;
      if (e.key === 'Escape') closeLb();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
    });
    let x0 = null, y0 = null;
    const lb = $('lb');
    lb.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    lb.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0;
      const dy = e.changedTouches[0].clientY - y0;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) (dx < 0 ? next : prev)();
      else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) closeLb();
      x0 = y0 = null;
    });
    $('lb').querySelector('.stage').addEventListener('click', (e) => { if (e.target.tagName !== 'IMG') closeLb(); });
  }

  // ---------- upload sheet ----------
  const queue = []; // {file, li, status, resized}
  function openSheet() {
    $('backdrop').classList.add('open');
    $('sheet').classList.add('open');
    document.body.style.overflow = 'hidden';
    try { $('up-name').value = $('up-name').value || localStorage.getItem('uploaderName') || ''; } catch { /* ignore */ }
    setTimeout(() => $('drop').focus(), 50);
  }
  function closeSheet() {
    $('backdrop').classList.remove('open');
    $('sheet').classList.remove('open');
    document.body.style.overflow = '';
    if (location.hash === '#add') history.replaceState(null, '', location.pathname + location.search);
  }
  function setMsg(kind, text) {
    const m = $('up-msg');
    m.className = 'alert ' + kind;
    m.textContent = text;
    m.classList.toggle('hidden', !text);
  }
  function updateButton() {
    const pending = queue.filter((q) => q.status === 'ready').length;
    $('upload').disabled = !pending;
    $('upload').textContent = pending ? `Upload ${pending} photo${pending === 1 ? '' : 's'}` : 'Upload';
  }

  async function addFiles(files) {
    setMsg('', '');
    for (const file of files) {
      if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif|gif)$/i.test(file.name)) continue;
      const thumb = el('img', { alt: '' });
      const st = el('div', { class: 'st' }, 'Preparing…');
      const bar = el('i');
      const li = el('li', null, thumb, el('div', { style: 'min-width:0' }, el('div', { class: 'nm' }, file.name || 'Photo'), st, el('div', { class: 'bar' }, bar)));
      $('queue').append(li);
      const item = { file, li, st, bar, thumb, status: 'preparing' };
      queue.push(item);
    }
    // Resize one at a time to keep memory low on phones.
    for (const item of queue.filter((q) => q.status === 'preparing')) {
      try {
        item.resized = await Uploader.resize(item.file);
        item.thumb.src = item.resized.preview;
        const kb = item.resized.full.size / 1024;
        item.st.textContent = `Ready · ${kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(kb)) + ' KB'}`;
        item.status = 'ready';
      } catch (e) {
        item.st.textContent = e.message;
        item.st.classList.add('err');
        item.status = 'error';
      }
      updateButton();
    }
  }

  async function uploadAll() {
    const name = $('up-name').value.trim();
    const caption = $('up-caption').value.trim();
    try { localStorage.setItem('uploaderName', name); } catch { /* ignore */ }
    $('upload').disabled = true;
    let ok = 0, fail = 0, pendingApproval = 0;
    for (const item of queue.filter((q) => q.status === 'ready')) {
      item.status = 'uploading';
      item.st.textContent = 'Uploading…';
      try {
        const out = await Uploader.send('/api/photos', item.resized, { name, caption }, (f) => { item.bar.style.width = Math.round(f * 100) + '%'; });
        item.bar.style.width = '100%';
        item.status = 'done';
        item.st.textContent = out.approved ? 'Added ✓' : 'Sent for approval ✓';
        item.st.classList.add('ok');
        if (!out.approved) pendingApproval++;
        ok++;
      } catch (e) {
        item.status = 'ready';
        item.st.textContent = e.message;
        item.st.classList.add('err');
        fail++;
      }
    }
    updateButton();
    if (ok && !fail) {
      setMsg('ok', pendingApproval ? `Thank you! ${ok} photo${ok === 1 ? '' : 's'} sent — they'll appear once the couple approves them.` : `Thank you! ${ok} photo${ok === 1 ? '' : 's'} added to the album.`);
      queue.length = 0;
      setTimeout(() => { clear($('queue')); closeSheet(); setMsg('', ''); $('up-caption').value = ''; }, 1600);
    } else if (fail) {
      setMsg('err', `${ok} uploaded, ${fail} didn't make it. Tap Upload to try those again.`);
    }
    if (ok && !pendingApproval) reset();
  }

  function initSheet() {
    $('cam').append(icon('camera'));
    $('open-add').addEventListener('click', openSheet);
    $('sheet-close').addEventListener('click', closeSheet);
    $('backdrop').addEventListener('click', closeSheet);
    $('drop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('files').click(); } });
    $('drop').setAttribute('tabindex', '0');
    $('files').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
    ['dragenter', 'dragover'].forEach((ev) => $('drop').addEventListener(ev, (e) => { e.preventDefault(); $('drop').classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((ev) => $('drop').addEventListener(ev, (e) => { e.preventDefault(); $('drop').classList.remove('drag'); }));
    $('drop').addEventListener('drop', (e) => addFiles([...e.dataTransfer.files]));
    $('upload').addEventListener('click', uploadAll);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('sheet').classList.contains('open')) closeSheet(); });
  }

  async function init() {
    document.querySelectorAll('[data-nav="photos"]').forEach((a) => a.setAttribute('aria-current', 'page'));
    initLb();
    initSheet();
    $('more').addEventListener('click', loadMore);
    api('/api/site').then((d) => W.fillChrome(d.content)).catch(() => {});
    await loadMore();
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((en) => { if (en[0].isIntersecting && photos.length) loadMore(); }, { rootMargin: '600px' }).observe($('sentinel'));
    }
    const open = parseInt(new URLSearchParams(location.search).get('open'), 10);
    if (open) {
      const i = photos.findIndex((p) => p.id === open);
      if (i >= 0) openLb(i);
    }
    if (location.hash === '#add') openSheet();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
