'use strict';
const crypto = require('crypto');
const { q } = require('./db');

function twilioConfigured() {
  return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER);
}

async function sendOne(to, body) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  const params = new URLSearchParams({ To: to, Body: body });
  if (/^MG[0-9a-f]{32}$/i.test(from)) params.set('MessagingServiceSid', from);
  else params.set('From', from);
  let res;
  try {
    res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
    signal: AbortSignal.timeout(15000),
  });
  } catch (e) {
    throw new Error('Could not reach Twilio (' + ((e.cause && e.cause.code) || e.name || 'network error') + ')');
  }
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) {
    const msg = data && data.message ? `${data.code || res.status}: ${data.message}` : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data.sid || '';
}

// Guests who agreed to texts and haven't replied STOP.
async function optedInRecipients() {
  const r = await q(`
    SELECT r.id, r.name, r.phone, r.attending
      FROM rsvps r
     WHERE r.sms_opt_in = true AND r.phone IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sms_optouts o WHERE o.phone = r.phone)
     ORDER BY r.name`);
  return r.rows;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Creates a batch row and sends in the background; returns the batch id immediately.
async function startBatch({ kind, message, updateId = null, recipients }) {
  const b = await q(
    `INSERT INTO sms_batches(kind, update_id, message, total) VALUES ($1,$2,$3,$4) RETURNING id`,
    [kind, updateId, message, recipients.length]
  );
  const batchId = b.rows[0].id;
  (async () => {
    for (const r of recipients) {
      let status = 'sent', error = '', sid = '';
      try {
        sid = await sendOne(r.phone, r.message || message); // per-guest text (personal RSVP link) when given
      } catch (e) {
        status = 'failed';
        error = String(e.message || e).slice(0, 300);
      }
      try {
        await q(
          `INSERT INTO sms_log(batch_id, rsvp_id, name, phone, status, error, sid) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [batchId, r.id || null, r.name || '', r.phone, status, error, sid]
        );
        await q(
          `UPDATE sms_batches SET ${status === 'sent' ? 'sent = sent + 1' : 'failed = failed + 1'} WHERE id=$1`,
          [batchId]
        );
      } catch (e) {
        console.error('[sms] log error', e.message);
      }
      await sleep(350);
    }
    await q(`UPDATE sms_batches SET done = true WHERE id=$1`, [batchId]).catch(() => {});
  })().catch((e) => console.error('[sms] batch error', e));
  return batchId;
}

// Carrier/Twilio-required confirmation, sent ONCE when a guest newly opts in (new RSVP with the box ticked,
// the box going from off to on, or a different phone number while on). Never throws: a failed text must not
// fail the RSVP. Logged in sms_log with kind 'optin_confirm' (no batch).
function optInMessage(couple) {
  return `${couple} wedding updates: You're signed up! Msg frequency varies. ` +
    'Msg & data rates may apply. Reply HELP for help, STOP to opt out.';
}
async function sendOptInConfirmation({ rsvpId, name, phone, couple }) {
  try {
    if (!twilioConfigured() || !phone) return false;
    const o = await q(`SELECT 1 FROM sms_optouts WHERE phone=$1`, [phone]);
    if (o.rows.length) return false;
    let status = 'sent', error = '', sid = '';
    try {
      sid = await sendOne(phone, optInMessage(couple));
    } catch (e) {
      status = 'failed';
      error = String(e.message || e).slice(0, 300);
    }
    await q(
      `INSERT INTO sms_log(batch_id, rsvp_id, name, phone, status, error, sid, kind) VALUES (NULL,$1,$2,$3,$4,$5,$6,'optin_confirm')`,
      [rsvpId || null, name || '', phone, status, error, sid]
    );
    if (status !== 'sent') console.error('[sms] opt-in confirmation failed:', error);
    return status === 'sent';
  } catch (e) {
    console.error('[sms] opt-in confirmation error', e.message);
    return false;
  }
}

// Validate X-Twilio-Signature (HMAC-SHA1 of URL + sorted POST params).
function validTwilioSignature(signature, urls, params) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token) return false; // Twilio not set up: refuse unsigned STOP/START so nobody can opt guests out
  if (!signature) return false;
  const keys = Object.keys(params).sort();
  for (const url of urls) {
    let data = url;
    for (const k of keys) data += k + params[k];
    const expected = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
    const a = Buffer.from(expected);
    const b = Buffer.from(String(signature));
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

module.exports = { twilioConfigured, sendOne, optedInRecipients, startBatch, validTwilioSignature, optInMessage, sendOptInConfirmation };
