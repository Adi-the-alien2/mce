# Deploying MCE to Render

The site and the booking API are one Python service (`api/mce_api.py`, standard library only — no dependencies).
It serves the static pages *and* `/api/*`, so there is one URL and no CORS setup needed.

## 1. Push the project to GitHub

From this folder:

```bash
git init
git add .
git commit -m "MCE site"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

`.gitignore` keeps `data/bookings.sqlite`, logs and `bigslam.html` out of the repo.

## 2. Create the service on Render

1. Render dashboard → **New → Blueprint**.
2. Pick the repo. Render reads `render.yaml` and shows one web service, `mce-academy`.
3. Set the secret **`MCE_ADMIN_PASSWORD`** in the service's Environment tab (it is `sync: false`, so it is never committed).
   Optional: `MCE_NOTIFY_URL` — a webhook that receives each new booking as JSON.
4. Apply. First deploy takes about a minute.

## What `render.yaml` sets

| Key | Value | Why |
|---|---|---|
| `MCE_DB` | `/var/data/bookings.sqlite` | SQLite on the persistent disk, survives deploys |
| `MCE_ORIGIN` | `*` | API reflects the calling origin; same-origin in practice |
| `MCE_ADMIN_PASSWORD` | secret | admin login |
| disk `mce-data` | 1 GB at `/var/data` | required for bookings to persist |

The server reads Render's `PORT` variable automatically and binds `0.0.0.0`.

## Cost note

The persistent disk needs a paid instance type — **Starter, about $7/month**. On the free tier Render gives no
disk, so `MCE_DB` would live on the ephemeral filesystem and every booking would be lost on each deploy or
restart. If you want free while testing, delete the `disk:` block and the `MCE_DB` env var from `render.yaml`;
just know the booking list resets.

## After the first deploy

- Open `https://<service>.onrender.com/` — homepage.
- `https://<service>.onrender.com/admin.html` — dashboard (use the password you set).
- `https://<service>.onrender.com/api/health` — should return `{"ok": true, "service": "mce-api"}`.
- Tell me the final `onrender.com` URL and I will update the canonical/OG links and `sitemap.xml` to it.

## Local run (unchanged)

```bash
MCE_ADMIN_PASSWORD='...' python3 api/mce_api.py     # serves site + API on :8787
```

Static-only preview still works via any static server (e.g. the app's `serve` on :52997), but the booking
form and admin page then need the API on :8787 — which is what `booking.js` / `admin.js` fall back to when
the page is not served by the API itself.
