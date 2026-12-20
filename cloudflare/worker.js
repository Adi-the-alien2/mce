/**
 * MCE booking API — Cloudflare Worker + D1.
 *
 * Mirrors api/mce_api.py: same endpoints, same validation, same statuses.
 * Bindings: DB (D1). Secrets: MCE_ADMIN_PASSWORD, MCE_SESSION_SECRET.
 * Optional var: MCE_ORIGIN (comma-separated allowed origins, or "*").
 */

const STATUSES = ['new', 'contacted', 'scheduled', 'completed', 'cancelled'];
const PROGRAMS = ['u10', 'u12', 'u16'];
const TIMES = ['morning', 'afternoon', 'evening', 'flexible'];
const COOKIE = 'mce_sess';
const SESSION_TTL = 28800; // 8h

function nowIso() {
  return new Date().toISOString();
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.MCE_ORIGIN || '*').trim();
  let allow = '*';
  if (allowed === '*') {
    allow = origin || '*';
  } else {
    const list = allowed.split(',').map((s) => s.trim()).filter(Boolean);
    if (list.includes(origin)) allow = origin;
  }
  const h = {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin) h['Access-Control-Allow-Credentials'] = 'true';
  return h;
}

async function readJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > 20000) return null;
  try {
    const text = await request.text();
    if (!text || text.length > 20000) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function clean(v, max = 200) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

/* ---- session cookie: payload.exp + HMAC-SHA256 ------------------------- */
async function sign(secret, payload) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function makeToken(secret) {
  const payload = `v1.${Math.floor(Date.now() / 1000) + SESSION_TTL}.${crypto.randomUUID()}`;
  return `${payload}.${await sign(secret, payload)}`;
}

async function checkToken(secret, token) {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 4) return false;
  const payload = parts.slice(0, 3).join('.');
  const want = await sign(secret, payload);
  if (want !== parts[3]) return false;
  const exp = Number(parts[1]);
  return Number.isFinite(exp) && exp > Math.floor(Date.now() / 1000);
}

function getCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return '';
}

function cookieFor(token, request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  const maxAge = token ? `; Max-Age=${SESSION_TTL}` : '; Max-Age=0';
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${maxAge}${secure}`;
}

/* ---- validation ------------------------------------------------------- */
function validateBooking(d) {
  const errs = {};
  const playerName = clean(d.playerName, 80);
  const guardianName = clean(d.guardianName, 80);
  const phone = clean(d.phone, 24);
  const email = clean(d.email, 120);
  const program = clean(d.program, 8).toLowerCase();
  const trialDate = clean(d.trialDate, 10);
  const timeOfDay = clean(d.timeOfDay, 12).toLowerCase();
  const notes = clean(d.notes, 800);
  const age = Number.parseInt(d.playerAge, 10);

  if (playerName.length < 2) errs.playerName = "Please enter the player's full name.";
  if (!Number.isFinite(age) || age < 5 || age > 18) errs.playerAge = 'Enter an age between 5 and 18.';
  if (guardianName.length < 2) errs.guardianName = "Please enter the parent or guardian's name.";
  if (!/^[0-9+()\-\s]{7,}$/.test(phone) || phone.replace(/\D/g, '').length < 7) errs.phone = 'Enter a valid phone number.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errs.email = 'Enter a valid email address.';
  if (!PROGRAMS.includes(program)) errs.program = 'Choose an age group.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trialDate)) {
    errs.trialDate = 'Choose a trial date.';
  } else {
    const chosen = new Date(`${trialDate}T00:00:00Z`);
    const today = new Date(nowIso().slice(0, 10) + 'T00:00:00Z');
    if (Number.isNaN(chosen.getTime()) || chosen < today) errs.trialDate = 'Choose a date from today onwards.';
  }
  if (timeOfDay && !TIMES.includes(timeOfDay)) errs.timeOfDay = 'Choose a preferred time.';

  return {
    errs,
    fields: {
      playerName, playerAge: age, guardianName, phone, email,
      program, trialDate, timeOfDay, notes,
    },
  };
}

function newRef() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return 'MCE-' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

async function ipHash(request) {
  const ip = request.headers.get('CF-Connecting-IP') || '0.0.0.0';
  const data = new TextEncoder().encode('mce:' + ip);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---- handler ---------------------------------------------------------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (path === '/api/health') {
      return json({ ok: true, service: 'mce-api' }, 200, cors);
    }

    const secret = env.MCE_SESSION_SECRET || '';
    const adminPassword = env.MCE_ADMIN_PASSWORD || '';
    const authed = secret ? await checkToken(secret, getCookie(request, COOKIE)) : false;

    /* ---- GET ---- */
    if (request.method === 'GET') {
      if (path === '/api/bookings') {
        if (!authed) return json({ ok: false, error: 'Not signed in.' }, 401, cors);
        const status = url.searchParams.get('status') || '';
        const stmt = STATUSES.includes(status)
          ? env.DB.prepare('SELECT * FROM bookings WHERE status=? ORDER BY id DESC').bind(status)
          : env.DB.prepare('SELECT * FROM bookings ORDER BY id DESC');
        const { results } = await stmt.all();
        return json({ ok: true, bookings: results || [] }, 200, cors);
      }

      if (path === '/api/export.csv') {
        if (!authed) return json({ ok: false, error: 'Not signed in.' }, 401, cors);
        const { results } = await env.DB
          .prepare('SELECT ref, created_at, player_name, player_age, guardian_name, phone, email, program, trial_date, preferred_time, time_of_day, notes, status FROM bookings ORDER BY id DESC')
          .all();
        const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
        const head = ['Ref', 'Created', 'Player', 'Age', 'Guardian', 'Phone', 'Email', 'Program', 'Trial date', 'Preferred time', 'Time of day', 'Notes', 'Status'];
        const lines = [head.map(esc).join(',')];
        for (const r of results || []) {
          lines.push([r.ref, r.created_at, r.player_name, r.player_age, r.guardian_name, r.phone, r.email, r.program, r.trial_date, r.preferred_time, r.time_of_day, r.notes, r.status].map(esc).join(','));
        }
        return new Response(lines.join('\n') + '\n', {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="mce-bookings.csv"',
            'Cache-Control': 'no-store',
            ...cors,
          },
        });
      }

      return json({ ok: false, error: 'Not found.' }, 404, cors);
    }

    /* ---- POST ---- */
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'Not found.' }, 404, cors);
    }

    if (path === '/api/login') {
      if (!adminPassword) return json({ ok: false, error: 'Admin password is not configured.' }, 503, cors);
      const body = (await readJson(request)) || {};
      if (clean(body.password, 200) !== adminPassword) {
        return json({ ok: false, error: 'Wrong password.' }, 401, cors);
      }
      const token = await makeToken(secret);
      return json({ ok: true }, 200, { ...cors, 'Set-Cookie': cookieFor(token, request) });
    }

    if (path === '/api/logout') {
      return json({ ok: true }, 200, { ...cors, 'Set-Cookie': cookieFor('', request) });
    }

    if (path === '/api/bookings/lookup') {
      const body = (await readJson(request)) || {};
      const ref = clean(body.ref, 32).toUpperCase();
      const phone = clean(body.phone, 24);
      if (!ref || !phone) {
        return json({ ok: false, error: 'Enter the reference we gave you and the phone number used to book.' }, 422, cors);
      }
      const digits = phone.replace(/\D/g, '');
      const row = await env.DB
        .prepare('SELECT ref, program, trial_date, time_of_day, status, created_at FROM bookings WHERE ref=? AND replace(replace(replace(phone," ",""),"-",""),"+","") LIKE ?')
        .bind(ref, `%${digits.slice(-7)}`)
        .first();
      if (!row) return json({ ok: false, error: 'No booking matches that reference and phone number.' }, 404, cors);
      return json({
        ok: true,
        booking: {
          ref: row.ref, program: row.program, trialDate: row.trial_date,
          timeOfDay: row.time_of_day || '', status: row.status, createdAt: row.created_at,
        },
      }, 200, cors);
    }

    if (path === '/api/bookings') {
      const body = (await readJson(request)) || {};
      if (clean(body.website, 100)) {
        return json({ ok: false, error: 'Request rejected.' }, 400, cors);
      }
      const { errs, fields } = validateBooking(body);
      if (Object.keys(errs).length) {
        return json({ ok: false, error: 'Please check the highlighted fields.', fields: errs }, 422, cors);
      }

      const hash = await ipHash(request);
      const since = new Date(Date.now() - 3600_000).toISOString();
      const recent = await env.DB
        .prepare('SELECT COUNT(*) AS n FROM bookings WHERE ip_hash=? AND created_at>?')
        .bind(hash, since).first();
      if (recent && recent.n >= 5) {
        return json({ ok: false, error: 'Too many requests. Please call 050 643 8727.' }, 429, cors);
      }

      const dup = await env.DB
        .prepare('SELECT ref FROM bookings WHERE phone=? AND program=? AND trial_date=? AND created_at>?')
        .bind(fields.phone, fields.program, fields.trialDate, new Date(Date.now() - 600_000).toISOString())
        .first();
      if (dup) {
        return json({ ok: true, id: dup.ref, duplicate: true }, 200, cors);
      }

      const ref = newRef();
      try {
        await env.DB
          .prepare(`INSERT INTO bookings
            (ref, created_at, player_name, player_age, guardian_name, phone, email, program,
             trial_date, preferred_time, time_of_day, notes, status, ip_hash)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(ref, nowIso(), fields.playerName, fields.playerAge, fields.guardianName,
            fields.phone, fields.email, fields.program, fields.trialDate, '', fields.timeOfDay,
            fields.notes, 'new', hash)
          .run();
      } catch (e) {
        return json({ ok: false, error: 'Could not save the booking. Please call 050 643 8727.' }, 500, cors);
      }

      if (env.MCE_NOTIFY_URL) {
        try {
          await fetch(env.MCE_NOTIFY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ref, ...fields }),
          });
        } catch { /* notification is best-effort */ }
      }
      return json({ ok: true, id: ref }, 201, cors);
    }

    const m = path.match(/^\/api\/bookings\/(\d+)\/status$/);
    if (m) {
      if (!authed) return json({ ok: false, error: 'Not signed in.' }, 401, cors);
      const body = (await readJson(request)) || {};
      const status = clean(body.status, 20);
      if (!STATUSES.includes(status)) {
        return json({ ok: false, error: 'Invalid status.' }, 422, cors);
      }
      const res = await env.DB.prepare('UPDATE bookings SET status=? WHERE id=?').bind(status, Number(m[1])).run();
      if (!res.meta || res.meta.changes === 0) {
        return json({ ok: false, error: 'Booking not found.' }, 404, cors);
      }
      return json({ ok: true }, 200, cors);
    }

    return json({ ok: false, error: 'Not found.' }, 404, cors);
  },
};
