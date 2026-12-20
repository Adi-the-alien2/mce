# Deploying the MCE booking API to Cloudflare Workers + D1

One-time setup, then two commands per redeploy. Needs Node 18+ (`npx wrangler` fetches wrangler on the fly —
no global install).

## 1. Log in

```bash
cd mce-site/cloudflare
npx wrangler login
```

A browser opens; approve. Or, without a browser, set a token instead:

```bash
export CLOUDFLARE_API_TOKEN="<your token>"
export CLOUDFLARE_ACCOUNT_ID="<your account id>"
```

The token needs **Workers Scripts: Edit** and **Account → D1: Edit**.

## 2. Create the database

```bash
npx wrangler d1 create mce-bookings
```

It prints a `database_id`. Paste that into `wrangler.toml`, replacing `REPLACE_WITH_D1_ID`.

## 3. Create the table

```bash
npx wrangler d1 execute mce-bookings --remote --file=./schema.sql
```

## 4. Set the two secrets

```bash
npx wrangler secret put MCE_ADMIN_PASSWORD     # the admin dashboard password you choose
npx wrangler secret put MCE_SESSION_SECRET     # any long random string, e.g. `openssl rand -hex 32`
```

## 5. Deploy

```bash
npx wrangler deploy
```

It prints the Worker URL, e.g. `https://mce-api.<your-subdomain>.workers.dev`.

## 6. Check it

```bash
curl https://mce-api.<your-subdomain>.workers.dev/api/health
# {"ok":true,"service":"mce-api"}
```

Then tell the site about the URL. Add one line before the scripts in `book.html` and `admin.html`:

```html
<script>window.MCE_API_BASE = 'https://mce-api.<your-subdomain>.workers.dev';</script>
```

`assets/js/booking.js` and `assets/js/admin.js` both read `window.MCE_API_BASE` first, so nothing else changes.
Push to `main` and GitHub Pages picks it up in about a minute.

## Later changes

| Task | Command |
|---|---|
| Redeploy after editing `worker.js` | `npx wrangler deploy` |
| Change the admin password | `npx wrangler secret put MCE_ADMIN_PASSWORD` then `npx wrangler deploy` |
| Re-apply schema | `npx wrangler d1 execute mce-bookings --remote --file=./schema.sql` |
| Read bookings from the terminal | `npx wrangler d1 execute mce-bookings --remote --command "SELECT ref, player_name, trial_date, status FROM bookings ORDER BY id DESC LIMIT 20"` |
| Delete everything | `npx wrangler delete mce-api` and `npx wrangler d1 delete mce-bookings` |

## Allowed origins

`wrangler.toml` sets `MCE_ORIGIN` to the GitHub Pages URL plus localhost. If you add a custom domain later,
append it to that comma-separated list and redeploy — otherwise the booking form's browser request is blocked
by CORS.

## What lives where

- `worker.js` — the API. Same endpoints as `api/mce_api.py`.
- `schema.sql` — the `bookings` table + indexes.
- `wrangler.toml` — Worker name, D1 binding `DB`, origin list.

`api/mce_api.py` stays in the repo for local development (`python3 api/mce_api.py` on :8787) and as the
Render option.
