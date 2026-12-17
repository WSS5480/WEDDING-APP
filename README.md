# Wedding Site (reusable)

One deploy per couple. First deploy: Arlene's wedding. Set `BRIDE_NAME` / `PARTNER_NAME` in Render before the first start to seed names; everything else is edited in `/admin`.

Wedding website with announcements and updates, RSVP, registry links, text alerts and a shared photo album. Node + Express + Postgres, plain HTML/CSS/JS. Deploys to Render.

- Public site: `/` · RSVP: `/rsvp` · Photos: `/photos`
- Admin: `/admin` (PIN = `ADMIN_PIN` env var; defaults to `2026` until you set it)

## Run locally

```bash
npm install
DATABASE_URL=postgres://postgres@localhost:5432/wedding ADMIN_PIN=1234 npm start
# open http://localhost:3000
```

Tables are created automatically on startup.

## Environment variables

| Name | Required | What it does |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string (Render internal URL) |
| `ADMIN_PIN` | strongly recommended | PIN for `/admin`. Default `2026` if unset (admin shows a warning) |
| `PUBLIC_URL` | optional | Site link put in text messages, e.g. `https://arlene-wedding.onrender.com` |
| `TWILIO_ACCOUNT_SID` | optional | Turns on automatic texts |
| `TWILIO_AUTH_TOKEN` | optional | Turns on automatic texts (also verifies the STOP webhook) |
| `TWILIO_FROM_NUMBER` | optional | Twilio number (`+1…`) or Messaging Service SID (`MG…`) |
| `PGSSL` | optional | `true` forces SSL to Postgres (auto-on for `*.render.com` hosts) |

Without Twilio, the admin gives you the numbers + message and tap-to-text links to send from your own phone.

Twilio inbound webhook (for STOP/START): `POST {site}/sms/inbound`.

## Deploy

See `HANDOFF.md` → "Deploy on Render". A `render.yaml` blueprint is included (web service + Postgres).

## Dev screenshots

```bash
NODE_PATH=$(npm root -g) PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers node scripts/screens.js http://localhost:3000 2026
```
Writes to `screens/` (gitignored). Set `FLOWS=1` to also submit an RSVP, upload photos and post an update (writes test data).
