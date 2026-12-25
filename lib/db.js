'use strict';
const { Pool } = require('pg');
const crypto = require('crypto');

const url = process.env.DATABASE_URL || 'postgres://postgres@localhost:5432/wedding';
const wantSsl = process.env.PGSSL === 'true' || /\.render\.com/i.test(url);

const pool = new Pool({
  connectionString: url,
  ssl: wantSsl ? { rejectUnauthorized: false } : false,
  max: 8,
});

pool.on('error', (err) => console.error('[db] idle client error', err.message));

const q = (text, params) => pool.query(text, params);

// Placeholder wedding date ~6 months out, on a Saturday.
function placeholderDate() {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + 6);
  while (d.getUTCDay() !== 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
function minusDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

// Reusable: first-run names come from env so any couple can deploy a copy.
const SEED_A = (process.env.BRIDE_NAME || 'Bride').trim();
const SEED_B = (process.env.PARTNER_NAME || 'Partner Name').trim();

function defaultContent() {
  const date = placeholderDate();
  return {
    siteTitle: `${SEED_A} & ${SEED_B}`,
    brideName: SEED_A,
    partnerName: SEED_B,
    weddingDate: date,
    weddingTime: '16:00',
    timezone: 'America/Chicago',
    city: 'City, State',
    tagline: 'We are getting married!',
    ceremonyVenue: 'Ceremony Venue (edit in admin)',
    ceremonyAddress: '',
    ceremonyTime: '16:00',
    receptionVenue: 'Reception Venue (edit in admin)',
    receptionAddress: '',
    receptionTime: '18:00',
    story:
      '(edit in admin) This is where our story goes — how we met, the proposal, and why we can\'t wait to celebrate with you.\n\nAdd a few short paragraphs here. Each blank line starts a new paragraph.',
    dressCode: 'Formal attire',
    hashtag: '#' + (SEED_A + 'And' + SEED_B).replace(/[^A-Za-z0-9]/g, ''),
    rsvpDeadline: minusDays(date, 42),
    rsvpForceOpen: false,
    maxParty: 6,
    mealOptions: [],
    schedule: [
      { time: '4:00 PM', title: 'Ceremony', note: 'Please arrive 20 minutes early.' },
      { time: '6:00 PM', title: 'Reception', note: 'Dinner, toasts and dancing.' },
    ],
    faq: [
      { q: 'Can I bring a guest?', a: 'Your invitation lists the guests we have reserved seats for. Please include everyone in your party on the RSVP.' },
    ],
    travel: '',
    registry: [],
    heroPhotoId: null,
    heroStyle: 'banner', // 'banner' = big photo at the top; 'background' = faint fixed photo behind every page
    heroBgOpacity: 0.12,
    watermarkPhotoId: null,
    watermarkOpacity: 0.10,
    watermarkStyle: 'fixed',
    colors: null,
    // Fancy flowers (decorations drawn in /js/florals.js). style 'none' = off, site looks exactly as without them.
    florals: { style: 'none', placement: 'hero', size: 'medium', opacity: 85, motion: false },
    partyGroupBySide: false,
    contactEmail: '',
    photosRequireApproval: false,
  };
}

async function init() {
  await q(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS rsvps (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      attending BOOLEAN NOT NULL,
      party_size INT NOT NULL DEFAULT 1,
      guest_names TEXT NOT NULL DEFAULT '',
      meal TEXT NOT NULL DEFAULT '',
      dietary TEXT NOT NULL DEFAULT '',
      song TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      sms_opt_in BOOLEAN NOT NULL DEFAULT false,
      edit_token TEXT NOT NULL UNIQUE,
      source TEXT NOT NULL DEFAULT 'guest',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS rsvps_phone_uq ON rsvps(phone) WHERE phone IS NOT NULL;
    CREATE TABLE IF NOT EXISTS sms_optouts (
      phone TEXT PRIMARY KEY,
      opted_out_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS updates (
      id SERIAL PRIMARY KEY,
      body TEXT NOT NULL,
      sent_as_text BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sms_batches (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      update_id INT,
      message TEXT NOT NULL,
      total INT NOT NULL DEFAULT 0,
      sent INT NOT NULL DEFAULT 0,
      failed INT NOT NULL DEFAULT 0,
      done BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sms_log (
      id SERIAL PRIMARY KEY,
      batch_id INT REFERENCES sms_batches(id) ON DELETE CASCADE,
      rsvp_id INT,
      name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT NOT NULL DEFAULT '',
      sid TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS sms_log_batch ON sms_log(batch_id);
    CREATE TABLE IF NOT EXISTS photos (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'album',
      full_data BYTEA NOT NULL,
      thumb_data BYTEA NOT NULL,
      mime TEXT NOT NULL DEFAULT 'image/jpeg',
      width INT,
      height INT,
      uploader TEXT NOT NULL DEFAULT '',
      caption TEXT NOT NULL DEFAULT '',
      approved BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS photos_kind_id ON photos(kind, id DESC);
    CREATE TABLE IF NOT EXISTS wedding_party (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      side TEXT NOT NULL DEFAULT 'both',
      sort INT NOT NULL DEFAULT 0,
      photo_id INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE photos ADD COLUMN IF NOT EXISTS source_url TEXT;
    ALTER TABLE photos ADD COLUMN IF NOT EXISTS medium_data BYTEA;
    ALTER TABLE photos ADD COLUMN IF NOT EXISTS medium_w INT;
    ALTER TABLE photos ADD COLUMN IF NOT EXISTS thumb_w INT;
    ALTER TABLE photos ADD COLUMN IF NOT EXISTS variants SMALLINT NOT NULL DEFAULT 0;
    CREATE INDEX IF NOT EXISTS photos_variants_todo ON photos(id) WHERE variants = 0 AND kind = 'album';
    ALTER TABLE wedding_party ADD COLUMN IF NOT EXISTS source_url TEXT;
    CREATE INDEX IF NOT EXISTS photos_source_url ON photos(source_url) WHERE source_url IS NOT NULL;
    CREATE TABLE IF NOT EXISTS floral_images (
      id SERIAL PRIMARY KEY,
      set_key TEXT NOT NULL,
      part TEXT NOT NULL CHECK (part IN ('corner','divider','accent')),
      name TEXT NOT NULL DEFAULT '',
      data BYTEA NOT NULL,
      mime TEXT NOT NULL,
      width INT,
      height INT,
      source_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS floral_images_set_part ON floral_images(set_key, part);
    -- QR code scans (admin → QR Code): one row per day + target, counted when a page opens with ?src=qr.
    CREATE TABLE IF NOT EXISTS qr_scans (
      day DATE NOT NULL,
      target TEXT NOT NULL,
      n INT NOT NULL DEFAULT 0,
      PRIMARY KEY (day, target)
    );
    -- App icon PNGs/ICO (home-screen icon, favicons), generated by lib/appicon.js from the cover/album photo or the monogram.
    CREATE TABLE IF NOT EXISTS app_icon_files (
      name TEXT PRIMARY KEY,
      data BYTEA NOT NULL,
      mime TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- 'batch' = part of an sms_batches send; 'optin_confirm' = the one-time "you're signed up" text.
    ALTER TABLE sms_log ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'batch';
    -- Seating chart (lib/seating.js). Tables on a 0–1 floor plan (x, y), bride side left / groom right.
    CREATE TABLE IF NOT EXISTS seating_tables (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      shape TEXT NOT NULL DEFAULT 'round' CHECK (shape IN ('round','rect')),
      capacity INT NOT NULL DEFAULT 8 CHECK (capacity BETWEEN 1 AND 30),
      side TEXT NOT NULL DEFAULT 'both' CHECK (side IN ('bride','groom','both')),
      x REAL NOT NULL DEFAULT 0.5 CHECK (x BETWEEN 0 AND 1),
      y REAL NOT NULL DEFAULT 0.6 CHECK (y BETWEEN 0 AND 1),
      sort INT NOT NULL DEFAULT 0,
      locked BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- Invited parties ("the general list"). rsvp_id links the party's RSVP; token = personal link /rsvp?g=TOKEN.
    CREATE TABLE IF NOT EXISTS guests (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT NOT NULL DEFAULT '',
      side TEXT NOT NULL DEFAULT 'unknown' CHECK (side IN ('bride','groom','both','unknown')),
      party_size INT NOT NULL DEFAULT 1 CHECK (party_size BETWEEN 1 AND 20),
      token TEXT NOT NULL UNIQUE,
      rsvp_id INT UNIQUE REFERENCES rsvps(id) ON DELETE SET NULL,
      manual_status TEXT CHECK (manual_status IN ('yes','no')),
      manual_count INT CHECK (manual_count BETWEEN 1 AND 20),
      manual_at TIMESTAMPTZ,
      reminded_at TIMESTAMPTZ,
      remind_count INT NOT NULL DEFAULT 0,
      locked BOOLEAN NOT NULL DEFAULT false,
      source TEXT NOT NULL DEFAULT 'admin',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS guests_phone_uq ON guests(phone) WHERE phone IS NOT NULL;
    CREATE TABLE IF NOT EXISTS seat_assignments (
      guest_id INT NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
      table_id INT NOT NULL REFERENCES seating_tables(id) ON DELETE CASCADE,
      seats INT NOT NULL CHECK (seats BETWEEN 1 AND 30),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (guest_id, table_id)
    );
    CREATE INDEX IF NOT EXISTS seat_assignments_table ON seat_assignments(table_id);
  `);

  // Seed content once.
  const existing = await q(`SELECT value FROM settings WHERE key='content'`);
  if (!existing.rows.length) {
    await q(`INSERT INTO settings(key, value) VALUES ('content', $1)`, [JSON.stringify(defaultContent())]);
  }
  const sec = await q(`SELECT value FROM settings WHERE key='session_secret'`);
  if (!sec.rows.length) {
    await q(`INSERT INTO settings(key, value) VALUES ('session_secret', $1) ON CONFLICT DO NOTHING`, [
      JSON.stringify(crypto.randomBytes(32).toString('hex')),
    ]);
  }
}

async function getSetting(key) {
  const r = await q(`SELECT value FROM settings WHERE key=$1`, [key]);
  return r.rows.length ? r.rows[0].value : null;
}
async function setSetting(key, value) {
  await q(
    `INSERT INTO settings(key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`,
    [key, JSON.stringify(value)]
  );
}

async function getContent() {
  const c = (await getSetting('content')) || {};
  return { ...defaultContent(), ...c };
}

module.exports = { pool, q, init, getSetting, setSetting, getContent, defaultContent };
