(function () {
  'use strict';
  const { el, clear, api } = W;
  const $ = (id) => document.getElementById(id);
  let content = null;
  let attending = null;
  let party = 1;
  let editToken = '';
  let guestToken = ''; // personal invite link /rsvp?g=TOKEN (links this reply to the invited party)
  let maxParty = 6;

  function setAttending(v) {
    attending = v;
    document.querySelectorAll('[data-att]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.att === 'yes') === v)));
    $('yes-fields').classList.toggle('hidden', v !== true);
  }
  function setParty(n) {
    party = Math.max(1, Math.min(maxParty, n));
    $('party').textContent = String(party);
    $('minus').disabled = party <= 1;
    $('plus').disabled = party >= maxParty;
    $('guests-field').classList.toggle('hidden', party <= 1);
    $('party-hint').textContent = party > 1 ? 'Including you.' : (maxParty > 1 ? `Up to ${maxParty}, including you.` : '');
  }
  function showErr(msg) {
    const e = $('err');
    e.textContent = msg;
    e.classList.remove('hidden');
    e.focus();
  }

  function fill(r) {
    $('name').value = r.name || '';
    $('phone').value = r.phone ? W.prettyPhone(r.phone) : '';
    $('email').value = r.email || '';
    setAttending(r.attending);
    setParty(r.partySize || 1);
    $('guestNames').value = r.guestNames || '';
    if (r.meal) $('meal').value = r.meal;
    $('dietary').value = r.dietary || '';
    $('song').value = r.song || '';
    $('message').value = r.message || '';
    $('smsOptIn').checked = !!r.smsOptIn;
  }

  function showThanks(r, updated) {
    $('form').classList.add('hidden');
    const t = $('thanks');
    t.classList.remove('hidden');
    const first = (r.name || '').split(/\s+/)[0];
    if (r.attending) {
      $('thanks-label').textContent = updated ? 'RSVP updated' : 'See you there';
      $('thanks-title').textContent = first ? `Thank you, ${first}!` : 'Thank you!';
      $('thanks-msg').textContent = `We're so happy you'll be celebrating with us${r.partySize > 1 ? ` — party of ${r.partySize}` : ''}.` +
        (r.smsOptIn ? ' We\'ll text you any updates.' : '');
    } else {
      $('thanks-label').textContent = updated ? 'RSVP updated' : 'Thank you';
      $('thanks-title').textContent = first ? `We'll miss you, ${first}` : 'We\'ll miss you';
      $('thanks-msg').textContent = 'Thank you for letting us know. You\'ll be in our hearts on the day.';
    }
    const link = `${location.origin}/rsvp?edit=${encodeURIComponent(r.editToken)}`;
    $('edit-link').textContent = link;
    $('edit-now').href = link;
    $('copy-link').onclick = async () => W.toast((await W.copyText(link)) ? 'Link copied' : 'Couldn\'t copy — press and hold the link to copy it.');
    try { localStorage.setItem('rsvpEdit', r.editToken); } catch { /* private mode */ }
    t.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function submit(e) {
    e.preventDefault();
    $('err').classList.add('hidden');
    const name = $('name').value.trim();
    if (!name) { showErr('Please enter your full name.'); $('name').focus(); return; }
    if (attending === null) { showErr('Please let us know if you can attend.'); return; }
    const phone = $('phone').value.trim();
    const digits = phone.replace(/\D/g, '');
    if (phone && !(digits.length === 10 || (digits.length === 11 && digits[0] === '1'))) { showErr('Please enter a 10-digit mobile number, or leave it blank.'); $('phone').focus(); return; }
    if ($('smsOptIn').checked && !phone) { showErr('Add your mobile number so we can text you updates.'); $('phone').focus(); return; }
    const btn = $('submit');
    btn.disabled = true;
    const label = btn.textContent;
    clear(btn).append(el('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Sending…');
    try {
      const out = await api('/api/rsvp', {
        method: 'POST',
        json: {
          name, phone, email: $('email').value.trim(), attending, partySize: attending ? party : 1,
          guestNames: attending ? $('guestNames').value : '', meal: attending ? $('meal').value : '',
          dietary: attending ? $('dietary').value : '', song: attending ? $('song').value : '',
          message: $('message').value, smsOptIn: $('smsOptIn').checked, editToken,
          ...(guestToken ? { guestToken } : {}),
        },
      });
      editToken = out.rsvp.editToken;
      showThanks(out.rsvp, out.updated);
      // A good moment to offer the home-screen app (install.js; skipped if installed, snoozed or turned off).
      setTimeout(() => { if (window.Install) window.Install.offer('rsvp'); }, 1500);
    } catch (err) {
      showErr(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  async function init() {
    document.querySelectorAll('[data-nav="rsvp"]').forEach((a) => a.setAttribute('aria-current', 'page'));
    try {
      const data = await api('/api/site');
      content = data.content;
      W.fillChrome(content);
    } catch (e) {
      $('loading').textContent = e.message;
      return;
    }
    $('loading').classList.add('hidden');
    if (content.rsvpDeadline && content.rsvpOpen) {
      $('rsvp-sub').textContent = `Please reply by ${W.fmtDay(content.rsvpDeadline, { weekday: 'long', month: 'long', day: 'numeric' })}. We can't wait to celebrate with you.`;
    }
    if (!content.rsvpOpen) { $('closed').classList.remove('hidden'); return; }

    maxParty = Math.max(1, Math.min(10, parseInt(content.maxParty, 10) || 6));
    const meals = content.mealOptions || [];
    if (meals.length) {
      $('meal-field').classList.remove('hidden');
      const sel = $('meal');
      sel.append(el('option', { value: '' }, 'Choose one…'), ...meals.map((m) => el('option', { value: m }, m)));
    }
    if (maxParty <= 1) $('party').closest('.field').classList.add('hidden');
    setParty(1);
    document.querySelectorAll('[data-att]').forEach((b) => b.addEventListener('click', () => setAttending(b.dataset.att === 'yes')));
    $('minus').addEventListener('click', () => setParty(party - 1));
    $('plus').addEventListener('click', () => setParty(party + 1));
    $('form').addEventListener('submit', submit);
    $('form').classList.remove('hidden');

    const params = new URLSearchParams(location.search);
    const g = params.get('g');
    if (g && /^[A-Za-z0-9_-]{16,64}$/.test(g) && !params.get('edit')) {
      // Personal invite: prefill the NAME only. Phone and the text opt-in box stay empty/unchecked — consent
      // must come from the guest ticking it themselves.
      try {
        const out = await api('/api/rsvp/guest/' + encodeURIComponent(g));
        guestToken = g;
        if (!$('name').value) $('name').value = out.guest.name;
        const note = $('editing-note');
        note.textContent = out.guest.replied
          ? `Welcome back, ${out.guest.name}! You've already replied — sending this again updates your RSVP.`
          : `Welcome, ${out.guest.name}! Your invitation is for ${out.guest.partySize} ${out.guest.partySize === 1 ? 'guest' : 'guests'}.`;
        note.classList.remove('hidden');
      } catch (e) { /* unknown link: a normal RSVP */ }
    }
    const tok = params.get('edit');
    if (tok) {
      try {
        const out = await api('/api/rsvp/' + encodeURIComponent(tok));
        editToken = tok;
        fill(out.rsvp);
        const note = $('editing-note');
        note.textContent = 'You\'re editing your RSVP. Make any changes and press Save.';
        note.classList.remove('hidden');
        $('submit').textContent = 'Save my RSVP';
      } catch (e) {
        showErr(e.message);
      }
    }
  }
  document.addEventListener('DOMContentLoaded', init);
})();
