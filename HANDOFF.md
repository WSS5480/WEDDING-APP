# HANDOFF — start here

Wedding website for **Arlene** (the bride). Owner/requester: **Steve**. Update this file in the same commit as every change.

## How Steve works (follow these)
- Terse, informal, often voice-dictated. Give concise, practical answers with the reasoning.
- **End every reply with the links** (live site, `/admin`, Render dashboard, repo once they exist).
- **No sideways-scrolling tables.** Wrap info in cards / dropdown pickers, especially on phones.
- If a table is ever used, **headers sit aligned over their data** (numbers right, text left). Prefer cards.
- **Every summary number/tile drills down** to the detail behind it, with a **Back** button.
- When telling him what to set in Render, give the **exact env var name** (e.g. `ADMIN_PIN`) in its own copy box, plus a clickable link to the Render page.
- To-do lists: numbered, with links and step-by-step instructions.
- Values to copy (tokens, names): each in its own copy box, no stray spaces.
- Before shipping UI changes: check phone (390px) and desktop (1280px) — `scripts/screens.js` does this and flags horizontal overflow + console errors.

## What it is
- Public: `/` (hero + countdown, story, updates feed, details/schedule/FAQ, RSVP CTA, registry, photo preview), `/rsvp`, `/photos`.
- Admin: `/admin` — tabs Dashboard, Guests, Updates & Texts, Site Content, Registry, Photos, Settings.
- Health: `GET /healthz` → `ok`.

## Stack / layout
- Node ≥20 (Render uses 22), Express 4, `pg`, `multer` (memory). No frontend framework.
- `server.js` — all routes. `lib/db.js` (pool, schema, seed), `lib/sms.js` (Twilio via fetch + batch sender), `lib/util.js`.
- `views/*.html` — page shells; server injects `head.part`/`nav.part`/`footer.part` and title/OG tags (for link previews in texts).
- `public/js/common.js` — `W.el()` DOM builder (never innerHTML with user data), `W.api()`, formatters.
- `public/js/upload.js` — client-side resize (canvas → JPEG 0.85, 2000px long edge; 500px thumb).
- Fonts self-hosted in `public/fonts` (Cormorant Garamond + Jost, SIL OFL). CSP is `'self'` only.

## Data model (Postgres, created on boot with CREATE TABLE IF NOT EXISTS)
- `settings(key, value jsonb)` — `content` (all site text, schedule, FAQ, registry, meal options, RSVP deadline, hero photo id, photo-approval flag) and `session_secret`.
- `rsvps` — name, phone (E.164, unique when present), email, attending, party_size, guest_names, meal, dietary, song, message, sms_opt_in, edit_token (unique), source (`guest`/`admin`).
- `sms_optouts(phone)` — STOP replies (START removes; re-opting in on the RSVP form removes).
- `updates` — feed posts. `sms_batches` + `sms_log` — per-send results.
- `photos` — `kind` `album`/`hero`, `full_data`/`thumb_data` BYTEA, uploader, caption, approved.

## Env vars (Render → Environment)
`DATABASE_URL`, `ADMIN_PIN`, `PUBLIC_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, optional `PGSSL`.

## Deploy on Render
1. Push this repo to GitHub.
2. Render → New → Blueprint → pick the repo (uses `render.yaml`: web service `arlene-wedding` + Postgres `arlene-wedding-db`, both free). Or manually: New Web Service (build `npm ci`, start `npm start`, health check `/healthz`) + New Postgres, then set `DATABASE_URL` to the DB's **Internal** URL.
3. Set `ADMIN_PIN`. Set `PUBLIC_URL` to the onrender.com URL once known.
4. Optional texting: set the three `TWILIO_*` vars; in Twilio set the number's incoming-message webhook to `{PUBLIC_URL}/sms/inbound` (HTTP POST).
- Note: Render free Postgres expires after a period (check Render's current free-tier terms) — upgrade the DB before the wedding so RSVPs/photos aren't lost.

## Live deploy (Arlene)
- Render MY APPS: web `arlene-wedding` (srv-dchirruq1p3s73cmq5vg, Ohio, free) https://arlene-wedding.onrender.com ; DB `arlene-wedding-db` (dpg-dchirot9fdbs73cr5eh0-a, free, EXPIRES 2027-01-16 — upgrade before).
- Repo: https://github.com/WSS5480/WEDDING-APP (main auto-deploys).
- 2026-12-16 — Steve deleted CATALOG-APP + catalog-db from MY APPS to free 2 slots (workspace hit 25-service Hobby limit).

## Decisions (date — decision — reason)
- 2026-12-16 — Photos stored in Postgres BYTEA — Render free web services have no persistent disk.
- 2026-12-16 — Client-side resize (2000px/0.85 JPEG + 500px thumb), 6 MB server cap — keeps DB small and uploads fast on phones; avoids native image libs.
- 2026-12-16 — Twilio optional; manual fallback (copy numbers, copy message, per-guest `sms:` links) — Steve closed his Twilio account in Nov 2026.
- 2026-12-16 — Texts only go to guests who ticked the consent box and haven't replied STOP — TCPA/carrier compliance.
- 2026-12-16 — Admin auth = PIN from env + HMAC-signed httpOnly cookie (30 days); key derives from PIN + DB secret, so changing `ADMIN_PIN` signs everyone out. 8 bad tries → 15-min lockout per IP.
- 2026-12-16 — RSVP with an existing phone updates that RSVP (full replace) instead of duplicating; edit link `/rsvp?edit=TOKEN`.
- 2026-12-16 — Fonts self-hosted instead of Google Fonts — reliability, privacy, strict CSP.
- 2026-12-16 — Site title auto-follows the couple's names unless customized.

- 2026-12-16 — App is a reusable template: one deploy per couple; `BRIDE_NAME` / `PARTNER_NAME` env seed names on first start, all else in /admin — Steve: "make it reusable".
- 2026-12-16 — Twilio is the text sender (Steve reopened his Twilio account); manual group-text fallback stays for when it's unset.
- 2026-12-16 — Render workspace MY APPS; free web + free Postgres for now (Steve's call). Free Postgres expires ~30 days — must upgrade before then.

- 2026-12-16 — Twilio: reuse Pentex Frontline's Twilio account and number +18483214675 (Steve's call). Do NOT repoint that number's inbound webhook — it belongs to Frontline; Twilio itself blocks STOP'd numbers. Risk: the number's A2P campaign is registered for employee comms, so carriers may filter wedding texts; a separate number/campaign fixes that.

- 2026-12-16 — ADMIN_PIN set to 5480 (Steve's developer PIN) at his request, replacing the generated 8-digit PIN.

## Change log
- 2026-12-16 — Review fixes: malformed cookie no longer 500s; long guest names wrap on the text-from-phone screen; guest cards align top; RSVP by an existing phone only updates when the name matches (else 409); unsigned /sms/inbound refused when Twilio isn't set; photo upload limit 30 per 10 min per IP.
- 2026-12-16 — Initial build: public site, RSVP, registry, photo album with lightbox + uploads, updates feed, text alerts (Twilio or manual fallback), STOP webhook, admin with drill-down dashboard, CSV export, render.yaml.

## Open items
- Upgrade free Postgres to a paid plan before it expires (30 days from creation).

1. Steve/Arlene: fill in partner name, date, venues, story, registry links, hero photo in `/admin` → Site Content / Registry.
2. Set `ADMIN_PIN` in Render (default `2026` is shown as a warning).
3. Twilio reopened (2026-12-16): set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER in Render; the number needs A2P 10DLC (or toll-free) registration before carriers deliver texts; point its incoming webhook at {PUBLIC_URL}/sms/inbound.
4. Upgrade Render Postgres from free before the wedding date.
5. Nice-to-haves not built: "download all photos as zip", custom domain, email notifications on new RSVPs.

## Testing done (2026-12-16)
curl: healthz, pages, RSVP create/update-by-phone/edit-token/validation, admin login wrong/right/lockout, content + registry save (URL validation), update post with/without Twilio (fallback + batch log), photo upload/serve/approval/size cap/non-image reject, hero upload, CSV export (auth required), STOP/START webhook incl. Twilio signature check. Playwright: all pages at 390×844 and 1280×800, RSVP submit, browser photo upload with resize, admin drill-downs — no overflow or console errors.
