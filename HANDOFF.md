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
- Public: `/` (hero + countdown, story, wedding party, updates feed, details/schedule/FAQ, RSVP CTA, registry, photo preview), `/rsvp`, `/photos`, `/terms` (SMS terms), `/privacy`.
- Admin: `/admin` — tabs Dashboard, Guests, Updates & Texts, Site Content (incl. Wedding colors + Background watermark photo + Contact email), Wedding Party, Registry, Photos, Settings (incl. import status).
- Health: `GET /healthz` → `ok`.

## Stack / layout
- Node ≥20 (Render uses 22), Express 4, `pg`, `multer` (memory). No frontend framework.
- `server.js` — all routes. `lib/db.js` (pool, schema, seed), `lib/sms.js` (Twilio via fetch + batch sender), `lib/util.js`, `lib/theme.js` (wedding colors → CSS vars), `lib/importer.js` (one-time import of old-site data, uses `sharp`).
- `views/*.html` — page shells; server injects `head.part`/`nav.part`/`footer.part`, then fills `{{PLACEHOLDERS}}` in ONE pass (title/OG tags, couple, contact, theme `<style>`), so text the couple types is never re-scanned.
- Colors: every public color is a CSS var (`--sage` = primary, `--gold` = accent, `--ivory` = background, `--ink` = text, plus derived `--sage-dark/-soft/-ink`, `--gold-soft/-dark/-ink`, `--paper`, `--field`, `--muted`, `--line`, `--on-primary`, `--on-accent`, `--footer-*`). Defaults live in style.css `:root`; `lib/theme.js` overrides them from the 4 saved colors (default palette → exactly the original values).
- `public/js/common.js` — `W.el()` DOM builder (never innerHTML with user data), `W.api()`, formatters.
- `public/js/upload.js` — client-side resize (canvas → JPEG 0.85, 2000px long edge; 500px thumb).
- Fonts self-hosted in `public/fonts` (Cormorant Garamond + Jost, SIL OFL). CSP is `'self'` only.

## Data model (Postgres, created on boot with CREATE TABLE IF NOT EXISTS)
- `settings(key, value jsonb)` — `content` (all site text, schedule, FAQ, registry, meal options, RSVP deadline, hero photo id, photo-approval flag) and `session_secret`.
- `rsvps` — name, phone (E.164, unique when present), email, attending, party_size, guest_names, meal, dietary, song, message, sms_opt_in, edit_token (unique), source (`guest`/`admin`).
- `sms_optouts(phone)` — STOP replies (START removes; re-opting in on the RSVP form removes).
- `updates` — feed posts. `sms_batches` + `sms_log` — per-send results.
- `photos` — `kind` `album`/`hero`/`watermark`/`party`, `full_data`/`thumb_data` BYTEA, uploader, caption, approved, `source_url` (set by the importer).
- `wedding_party` — name, role, bio, side (`bride`/`groom`/`both`), sort, photo_id, `source_url`.
- `content` also holds `heroStyle` (`banner`/`background`, default banner), `heroBgOpacity` (0.03–0.30, default 0.12), `watermarkPhotoId`, `watermarkOpacity` (0.03–0.30, default 0.10), `watermarkStyle` (`fixed`/`scroll`), `colors` ({primary, accent, background, text} strict #RRGGBB, or null = default), `partyGroupBySide`, `contactEmail`.
- `settings` key `custom_palettes` — [{id, name, colors, source: 'admin'|'import'}], max 20. Key `import_theme_done:<file>` — the import theme step ran (applied true/false).
- `settings` keys `import_status:<file>` (progress + log) and `import_done:<file>` (set when an import finishes; stops the auto-run on later boots).

## Env vars (Render → Environment)
`DATABASE_URL`, `ADMIN_PIN`, `PUBLIC_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, optional `PGSSL`, optional `IMPORT_FILE`.
- `IMPORT_FILE` — path inside the repo of an old-site data file, e.g. `data/knot-import-arlene.json`. On boot (after the server is listening, so /healthz is never blocked) it imports once unless `import_done:<file>` is set. Admin → Settings shows status/log and a "Run import again" button (only when set). Safe to leave set after it's done.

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

## Data source (Arlene)
- `data/knot-import-arlene.json` — Arlene & Alec's own Knot site (https://www.theknot.com/us/arlene-smith-and-alec-garcia-2027-05-29), captured 2026-12-16: names, title, date, timezone, city, story, hashtag, hero photo (+1 extra photo, added to the album), registry link, 19 wedding-party members with photos, 37 album photos. Don't edit its values. Images are downloaded by the server on Render (this dev sandbox can't reach the image hosts).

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

- 2026-12-16 — Watermark is a real `position: fixed` element (not `background-attachment: fixed`) — iOS Safari ignores fixed backgrounds. Opacity capped 3–30%; when set, sections/cards go semi-transparent, text sitting directly on the photo gets a soft halo in the page color and small labels go a shade darker — so 30% over a dark photo stays readable. "Scroll with page" = absolute layer covering the page height (background-size cover, so very long pages zoom the photo a lot; Fixed is the default).
- 2026-12-16 — Wedding colors: 4 picked colors, everything else derived server-side with contrast checks (headings/links ≥4.5:1, labels ≥2.6:1, button text flips to near-black when white is under 4.5:1). Only strict `#RRGGBB` accepted — the values go into an inline `<style>`. Default palette maps to the exact original values so the site looks unchanged. Admin keeps its own colors; only its header is tinted with Primary.
- 2026-12-16 — Desktop nav now starts at 1080px (was 900px) — 7 links with "Wedding Party" wrapped below that; phones/tablets use the Menu.
- 2026-12-16 — Wedding Party photos are center-cropped square in the browser (600px) before upload; side headings use the couple's names ("Arlene's side") when set, else Bride's/Groom's side.
- 2026-12-16 — Imported Arlene & Alec's own Knot site content per Steve. Importer added `sharp` (prebuilt binaries, installs with `npm ci` on Render) to resize server-side: hero 2400px, album 2000px + 500px thumbs, party 600px square. Re-runs only fill site text that's still empty/default, never replace a hero they picked since, and skip party members/registry/photos already there (by name / url / `source_url`); a party member whose photo failed gets the photo retried.
- 2026-12-16 — SMS compliance pages `/terms` + `/privacy` and HELP keyword reply added for Twilio A2P campaign approval. HELP is only answered if the number's inbound webhook points here — the shared Frontline number's webhook stays on Frontline (see the Twilio decision above), so with that number Twilio's own HELP/STOP handling is what guests get.

## Change log
- 2026-12-16 — Review round 5: long one-word palette names wrap (no sideways scroll on phone). Known lows: auto-update stays off on RSVP page after typing until next load; concurrent palette saves can race.
- 2026-12-16 — 24 built-in wedding palettes (was 8), grouped Blues / Greens / Reds & Pinks / Purples / Neutrals / Earth tones (`PRESET_GROUPS` in admin.js), compact wrapping grid (auto-fill ≥150px, never sideways), "My palettes" now shown first. All 24 checked against lib/theme.js: text ≥7:1 and primary ≥4.5:1 on the background, button text ≥4.5:1, derived label color ≥2.6:1. Asset ?v= → 11.
- 2026-12-16 — Arlene's Knot colors + "My palettes". (A) `data/knot-import-arlene.json` now has `theme` {primary #3B5167 slate blue, accent #8A9A7B sage, background #FFFFFF, text #3B5167} + `themeName` "Alec & Arlene (The Knot)" (from her Knot site: slate-blue text on white, dusty-blue + sage florals; headings stay Cormorant). Importer `applyTheme` (strict 4× #RRGGBB) runs ONCE per file (settings key `import_theme_done:<file>`), on boot via maybeAutoRun even when the import already finished, and inside runImport: saves the theme as a palette and applies it only if the site's colors are unset/default. Never overwrites colors the admin picked; the key is set either way, so a later "Reset to default" or deleting the palette doesn't bring it back. (B) Admin → Site Content → Wedding colors: "My palettes" row beside the built-in presets (tap = fill the pickers, then Save changes; × = delete after confirm) and "Save as my palette" (name + current 4 colors; same name updates it). Server: `lib/palettes.js`, settings key `custom_palettes`, `GET/POST /api/admin/palettes`, `DELETE /api/admin/palettes/:id` (admin-only, strict #RRGGBB, name 1–40 chars, max 20, 12-hex id else 400, 404 if gone). Hex fields accept 3 or 6 digits with or without `#` (normalized to #RRGGBB on change), inline error + aria-invalid otherwise, and Save changes / Save as palette are blocked while one is invalid. Asset ?v= → 10.
- 2026-12-16 — Auto-update on open/resume for the home-screen app; hard reload on pull. `GET /api/version` → `{v}` (no-store); build id = `RENDER_GIT_COMMIT` (first 12) or, off Render, a hash of boot time + asset ?v=. Every page (public via `head.part`, admin via `readHtml`) carries `<meta name="build">`. `common.js` checks the version on visibilitychange→visible, pageshow (incl. bfcache), focus and every 5 min (max one check / 30s) and reloads when it differs — except: admin with unsaved edits → toast "Update available — save, then pull down to refresh"; a guest who typed into a form → no reload. Loop guard: `localStorage['wv-reload']` = {v, at}; if a reload for that version already happened <10 min ago, no more reloads. All reloads (auto + pull-to-refresh) are `location.replace(url + _r=<time>)` so iOS standalone can't show a cached page; `_r` is removed on load with history.replaceState (other params like `?edit=` kept). Admin pull: new build + nothing unsaved → hard reload; else re-fetch the tab as before. Form-typing tracking now runs on all devices (was touch-only). Asset ?v= → 9.
- 2026-12-16 — Review round 4: hero/watermark style + strength saves now merged (quick tap + slider no longer drops the style). Process note: 5551686 accidentally shipped in-progress work (commit -a picked up coder edits); reviewed after the fact, no issues on live. Manager now stages only intended files.
- 2026-12-16 — Hero see-through background style: Admin → Site Content → Hero photo has "Cover photo style" Banner (default, unchanged) / See-through background (saves right away). See-through = the cover photo drawn through the existing watermark layer (position:fixed element, iOS-safe) behind every public page, strength slider 3–30% (default 12%); the home hero then shows monogram/names/date/countdown/buttons on the page colors (no banner). Only one layer ever: the see-through cover wins over a separate watermark photo (kept, not shown; watermark panel says "Cover photo is being used as the background"). Works with upload and "Choose from album". Server: content `heroStyle` ('banner'|'background', strict) + `heroBgOpacity` (number 0.03–0.30, strict), else 400; `publicContent` adds `heroBanner` + `background` {url, opacity, style, source} which `common.js` draws. Asset ?v= bumped to 8. NOTE: the hero code itself went live early inside commit 5551686 (the v=7 bump swept up the in-progress files); this commit adds the HANDOFF entry + v=8.
- 2026-12-16 — Bumped all ?v= asset versions to 7: phones had cached common.js v=3 (home-screen-only pull-refresh) for up to 1h. RULE: bump ?v= on every JS/CSS change (static files are cached 1h).
- 2026-12-16 — Review round 3 fixes: pull-refresh won't wipe a half-typed RSVP (toast instead); picker no longer shows "null" caption; picker focuses Cancel (Escape works); admin photos `before` capped (no 500); pull-refresh claims the drag from the first pixel to avoid iPhone double refresh. Open: verify no double refresh on a real iPhone; public /api/photos?before= huge value 500 (pre-existing).
- 2026-12-16 — Pull-to-refresh on admin AND guest pages (Steve: "Pull down for admin only" then "Both"): custom refresh on every page for all touch devices; browser pull-refresh disabled via overscroll-behavior so it never double-refreshes. Admin re-fetches the tab, guest pages reload.
- 2026-12-16 — Pull down to refresh: custom pull-to-refresh in `common.js` on every page (home, RSVP, photos, terms, privacy, admin), active only in the home-screen app (standalone: `navigator.standalone` / `display-mode: standalone|fullscreen`) where phones have no native one — normal browser tabs keep the native refresh, so a pull never refreshes twice (`localStorage.ptr = 'on'` forces it on for testing). Starts only at the very top of the page, one finger, pulled ≥70px (indicator travel); ignores sideways swipes, open modals/lightbox/upload sheet/menu/album picker, inputs and scrolled inner panels (`data-no-ptr` opts an element out). Public pages reload; admin re-fetches the current tab (stays signed in; asks you to save first if there are unsaved edits). Theme-colored arrow → spinner; reduced-motion = no animation. CSS audit: nothing was blocking native pull-to-refresh (no overscroll-behavior/touch-action on html/body; modals, lightbox and sheet release `body` overflow on close).
- 2026-12-16 — Choose hero/watermark from album: Site Content → Hero photo and Background watermark photo each get "Choose from album" (sheet with album thumbnails, 24 per page + Load more, tap → preview → "Use as cover photo" / "Use as background"); Admin → Photos cards get "Set as cover" / "Set as background". Server `POST /api/admin/hero/from-photo` and `/api/admin/watermark/from-photo` `{photoId}` (admin-only; integer id, 400 bad id, 404 not in album; hidden photos allowed) COPY the album photo's bytes into a new hero/watermark row (old one deleted, new id = cache-bust), so deleting the album photo later doesn't touch the cover. Same size rules as uploads: hero ≤2400px, watermark ≤2000px long edge (resized with sharp only if bigger/unknown). `GET /api/admin/photos?limit=&before=` pages (no params = all, unchanged).
- 2026-12-16 — Review round 2 fix: importer streams downloads with a 25 MB cap, rejects non-image content types, no retry on too-large/not-image, sharp 60 MP input limit (protects 512 MB free instance). Nits left: party routes 500 on non-numeric id; admin color preview label uses raw accent.
- 2026-12-16 — SMS Terms (`/terms`) + Privacy Policy (`/privacy`) pages in the site theme, linked from the footer and the RSVP text-consent box; admin "Contact email" field; inbound HELP/INFO → TwiML reply "{couple} wedding updates. Reply STOP to opt out. Msg & data rates may apply. Contact: {email}".
- 2026-12-16 — One-time importer (`lib/importer.js`, env `IMPORT_FILE`): site text, hero, registry, wedding party (with photos), album; 20s timeout, 3 retries, sequential, browser User-Agent, `[import] n/m` logs; failures skipped; status + "Run import again" in Settings. Data: `data/knot-import-arlene.json`. Added `sharp` dependency.
- 2026-12-16 — Wedding Party: admin tab (add/edit/delete, photo with square crop, role chips, side, bio, up/down reorder, group-by-side toggle); home section after Our Story with circular photos (initials fallback), 2/3/4 columns, tap → modal with bigger photo + bio; nav link shows only when there are members.
- 2026-12-16 — Wedding colors: Site Content panel with Primary/Accent/Background/Text pickers + hex fields, 8 one-tap palettes, live preview, Reset to default; all public CSS colors now run off variables injected from saved settings; admin header tinted.
- 2026-12-16 — Watermark background photo: Site Content panel (upload with client resize 2000px JPEG, preview, remove, strength 3–30% default 10%, Fixed / Scroll style; saves right away); faint full-page layer behind home, RSVP, photos (and terms/privacy). No watermark → site unchanged.
- 2026-12-16 — Review fixes: malformed cookie no longer 500s; long guest names wrap on the text-from-phone screen; guest cards align top; RSVP by an existing phone only updates when the name matches (else 409); unsigned /sms/inbound refused when Twilio isn't set; photo upload limit 30 per 10 min per IP.
- 2026-12-16 — Initial build: public site, RSVP, registry, photo album with lightbox + uploads, updates feed, text alerts (Twilio or manual fallback), STOP webhook, admin with drill-down dashboard, CSV export, render.yaml.

## Open items
- Upgrade free Postgres to a paid plan before it expires (30 days from creation).

1. Steve/Arlene: fill in partner name, date, venues, story, registry links, hero photo in `/admin` → Site Content / Registry.
2. Set `ADMIN_PIN` in Render (default `2026` is shown as a warning).
3. Twilio reopened (2026-12-16): set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER in Render; the number needs A2P 10DLC (or toll-free) registration before carriers deliver texts; point its incoming webhook at {PUBLIC_URL}/sms/inbound.
4. Upgrade Render Postgres from free before the wedding date.
5. Nice-to-haves not built: "download all photos as zip", custom domain, email notifications on new RSVPs.
6. To bring in Arlene & Alec's Knot data: in Render → arlene-wedding → Environment add `IMPORT_FILE` = `data/knot-import-arlene.json`, save (redeploys), then check /admin → Settings → "Import from the couple's old site" for the result. Review the Wedding Party + album afterwards.
7. Fill /admin → Site Content → Contact email (shown on /terms, /privacy and in the HELP reply) before submitting the Twilio campaign; give carriers the /terms and /privacy URLs and the RSVP page as the opt-in proof.
8. Pick wedding colors and (optionally) a watermark photo in /admin → Site Content. (Arlene: the Knot palette auto-applies on the next deploy if her colors are still the default; it's also under My palettes.)

## Testing done (2026-12-16, Knot theme + My palettes)
Fresh local Postgres DBs with `import_done` pre-set (like live) + `IMPORT_FILE`: default colors → Knot theme applied once + palette added; admin customizes → restart keeps theirs; admin resets to default → restart stays default; palette deleted → restart doesn't re-add; DB customized before the first theme run → colors kept, palette added, key applied=false. curl: unauthenticated GET/POST → 401; no/blank/non-string name, 3-digit or CSS-injection values, missing slot, array → 400; lowercase hex uppercased; same name updates; 21st → 400; bad id 400, missing 404. Playwright 390×844 + 1280×800: imported palette listed, Knot blue in pickers, `3b5` → #33BB55, `A1B2C3` → #A1B2C3, `zz9` → inline error + save blocked, save/apply/delete (confirm) a palette, no overflow, no console errors; home + RSVP screenshotted in the Knot palette. (scripts/screens.js needs at least one album photo — times out on an empty DB.)

## Testing done (2026-12-16, auto-update + hard reload)
Fresh local Postgres, Playwright 390×844 touch (CDP touch events), fake clock to pass the 30s throttle, server restarted with different `RENDER_GIT_COMMIT`. New build + visibilitychange → exactly one reload via `?_r=`, then `_r` stripped and new meta present; same build → no reload; /api/version forced to a value the page never gets → one reload then none (loop guard); half-typed RSVP → no reload; admin with an unsaved Site Content edit → toast, no reload, edit kept. Pull-to-refresh on /, /rsvp?edit=abc, /photos → hard reload, `_r` stripped, `edit` kept; short pull ignored; admin pull same build → tab re-fetch (no reload), new build → hard reload, still signed in. No page errors.

## Testing done (2026-12-16, hero see-through background)
Fresh local Postgres. curl: bad heroStyle ("weird", 1) and heroBgOpacity (0.5, 0.01, "0.1", null) → 400; unauthenticated → 401. Playwright 390×844 + 1280×800, Sage & Gold and Burgundy & Blush: hero uploaded via admin, Banner → See-through switch + slider through the admin UI, a separate watermark set from the album (note shown, only the hero layer drawn: 1 `.watermark`, position fixed, opacity 0.12), hero chosen from album while see-through (layer URL updates), back to Banner (watermark returns, note hides). Home/RSVP/photos readable at 12% and 30%, no overflow, no console errors; lightbox opens over it; pull-to-refresh (CDP touch, 390×844) reloads home in see-through. `scripts/screens.js` clean.

## Testing done (2026-12-16, album → hero/watermark + pull to refresh)
Fresh local Postgres. curl: unauthenticated from-photo/paging calls → 401; bad ids ("abc", true, 1.5, missing) → 400; missing photo → 404; a 3200px guest photo copied as hero → resized to 2400px; old hero/watermark rows cleaned up; deleting the source album photos left hero + watermark serving 200. Playwright 390×844 + 1280×800: picker grid/preview/confirm/cancel for hero and watermark (hidden photo used), Photos-tab "Set as cover", home with the new hero — no overflow, no console errors, body scroll released. Pull to refresh with touch emulation (CDP touch events) at 390×844: off in a normal tab; in standalone every public page reloads on a long pull, short pull / sideways swipe / scrolled-down / lightbox / upload sheet / admin modal all ignored; admin pull re-fetched the tab without reload or logout; reduced-motion variant. `scripts/screens.js` clean.

## Testing done (2026-12-16, watermark / colors / party / import / SMS pages)
Fresh local Postgres DBs. Playwright at 390×844 and 1280×800: watermark uploaded through the admin panel, home/RSVP/photos at 10% and 30% (full-page + viewport shots at several scroll points, high-contrast test photo), scroll mode, remove → body classes and layer gone; party added/edited/reordered through the admin modal with generated placeholder headshots, public grid + modal + grouped view; palettes Burgundy, Dusty Blue, Black & White, Navy and a deliberately too-light custom palette (auto dark button text/darker body text); legal pages. Server rejects bad opacity/style/colors/email (400). Importer tested against a local image server: retries on 500, 404/non-image skipped and logged, re-run idempotent, /healthz answers during import, run endpoint needs admin. HELP/STOP webhook with a valid Twilio signature; bad signature 403. No horizontal overflow; only console errors were the intentional 400s.

## Testing done (2026-12-16, initial)
curl: healthz, pages, RSVP create/update-by-phone/edit-token/validation, admin login wrong/right/lockout, content + registry save (URL validation), update post with/without Twilio (fallback + batch log), photo upload/serve/approval/size cap/non-image reject, hero upload, CSV export (auth required), STOP/START webhook incl. Twilio signature check. Playwright: all pages at 390×844 and 1280×800, RSVP submit, browser photo upload with resize, admin drill-downs — no overflow or console errors.
