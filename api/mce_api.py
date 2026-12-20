#!/usr/bin/env python3
"""
MCE booking API — Python stdlib only (http.server + sqlite3).

Run:
    python3 api/mce_api.py            # listens on 127.0.0.1:8787

Endpoints
    POST /api/bookings                 create a trial booking (JSON)
    POST /api/bookings/lookup          {ref, phone} -> booking status (no personal data)
    GET  /api/bookings                 list bookings   (requires admin session)
    GET  /api/bookings?status=new      filter          (requires admin session)
    POST /api/bookings/<id>/status     set status      (requires admin session)
    GET  /api/export.csv               export all      (requires admin session)
    POST /api/login                    {password} -> session cookie
    POST /api/logout                   clears session

Environment
    MCE_DB            path to sqlite file (default ../data/bookings.sqlite)
    MCE_ADMIN_PASSWORD  admin password (required for admin endpoints)
    MCE_ORIGIN        allowed origin for CORS, e.g. http://127.0.0.1:52997
    MCE_NOTIFY_URL    optional webhook to POST new bookings to
"""
import csv
import hashlib
import io
import json
import os
import re
import mimetypes
import secrets
import sqlite3
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("MCE_DB", ROOT / "data" / "bookings.sqlite"))
ORIGIN = os.environ.get("MCE_ORIGIN", "*")
ADMIN_PASSWORD = os.environ.get("MCE_ADMIN_PASSWORD", "")
NOTIFY_URL = os.environ.get("MCE_NOTIFY_URL", "")
STATUSES = ("new", "contacted", "scheduled", "completed", "cancelled")
SESSIONS = {}  # token -> expiry timestamp

PROGRAMS = {"u10", "u12", "u16"}
TIMES = {"morning", "afternoon", "evening", "flexible"}


def db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(
        """CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ref TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            player_name TEXT NOT NULL,
            player_age INTEGER NOT NULL,
            guardian_name TEXT NOT NULL,
            phone TEXT NOT NULL,
            email TEXT NOT NULL,
            program TEXT NOT NULL,
            trial_date TEXT NOT NULL,
            preferred_time TEXT,
            time_of_day TEXT,
            notes TEXT,
            status TEXT NOT NULL DEFAULT 'new',
            internal_notes TEXT,
            ip_hash TEXT
        )"""
    )
    cols = {r[1] for r in conn.execute("PRAGMA table_info(bookings)")}
    if "time_of_day" not in cols:
        conn.execute("ALTER TABLE bookings ADD COLUMN time_of_day TEXT")
    conn.commit()
    return conn


def clean(v, maxlen):
    v = "" if v is None else str(v)
    v = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", v).strip()
    return v[:maxlen]


def new_ref():
    return "MCE-" + secrets.token_hex(4).upper()


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def validate(data):
    errs = {}
    player = clean(data.get("playerName"), 80)
    guardian = clean(data.get("guardianName"), 80)
    phone = clean(data.get("phone"), 24)
    email = clean(data.get("email"), 120)
    program = clean(data.get("program"), 16)
    trial_date = clean(data.get("trialDate"), 10)
    preferred = clean(data.get("preferredTime"), 60)
    time_of_day = clean(data.get("timeOfDay"), 20)
    notes = clean(data.get("notes"), 400)
    try:
        age = int(data.get("playerAge"))
    except (TypeError, ValueError):
        age = 0

    if len(player) < 2:
        errs["playerName"] = "Enter the player's full name."
    if age < 5 or age > 18:
        errs["playerAge"] = "Enter an age between 5 and 18."
    if len(guardian) < 2:
        errs["guardianName"] = "Enter the parent or guardian's name."
    digits = re.sub(r"\D", "", phone)
    if len(digits) < 7 or len(digits) > 15:
        errs["phone"] = "Enter a valid phone number."
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]{2,}", email):
        errs["email"] = "Enter a valid email address."
    if program not in PROGRAMS:
        errs["program"] = "Choose a valid age group."
    if time_of_day and time_of_day not in TIMES:
        errs["timeOfDay"] = "Choose morning, afternoon or evening."
    try:
        d = datetime.strptime(trial_date, "%Y-%m-%d").date()
        if d < datetime.now().date():
            errs["trialDate"] = "The date cannot be in the past."
    except ValueError:
        errs["trialDate"] = "Enter a valid date."

    return errs, dict(
        player_name=player, player_age=age, guardian_name=guardian,
        phone=phone, email=email, program=program, trial_date=trial_date,
        preferred_time=preferred, notes=notes, time_of_day=time_of_day,
    )


class Handler(BaseHTTPRequestHandler):
    server_version = "MCE-API/1.0"

    # ---- helpers -------------------------------------------------------
    def log_message(self, fmt, *args):
        print("[api] %s - %s" % (self.address_string(), fmt % args), flush=True)

    def cors(self):
        origin = self.headers.get("Origin") or ""
        allowed = ORIGIN
        if ORIGIN == "*" and origin:
            # reflect the calling origin so credentialed requests (admin cookies) work
            allowed = origin
        self.send_header("Access-Control-Allow-Origin", allowed)
        if origin:
            self.send_header("Access-Control-Allow-Credentials", "true")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Vary", "Origin")

    def send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.cors()
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        if n <= 0 or n > 20000:
            return None
        raw = self.rfile.read(n)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return None

    def is_admin(self):
        cookie = self.headers.get("Cookie", "")
        m = re.search(r"mce_sess=([A-Za-z0-9_-]+)", cookie)
        if not m:
            return False
        exp = SESSIONS.get(m.group(1))
        if not exp or exp < time.time():
            return False
        return True

    def require_admin(self):
        if not self.is_admin():
            self.send_json(401, {"ok": False, "error": "Not signed in."})
            return False
        return True

    def row_to_dict(self, r):
        return {k: r[k] for k in r.keys()}

    def is_https(self):
        return (self.headers.get("X-Forwarded-Proto") or "").lower() == "https"

    # ---- static site ---------------------------------------------------
    MIME = {
        ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
        ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
        ".svg": "image/svg+xml", ".ico": "image/x-icon", ".glb": "model/gltf-binary",
        ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8",
        ".webmanifest": "application/manifest+json", ".woff2": "font/woff2",
    }
    BLOCKED = {"api", "data", "node_modules", ".git"}

    def serve_static(self, path):
        rel = path.lstrip("/") or "index.html"
        if rel.endswith("/"):
            rel += "index.html"
        parts = [p for p in rel.split("/") if p not in ("", ".")]
        if any(p.startswith(".") for p in parts) or (parts and parts[0] in self.BLOCKED and not (parts[:2] == ["data", "content.json"])):
            return self.send_404()
        target = (ROOT / "/".join(parts)).resolve()
        try:
            target.relative_to(ROOT)
        except ValueError:
            return self.send_404()
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            return self.send_404()
        ext = target.suffix.lower()
        ctype = self.MIME.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        try:
            body = target.read_bytes()
        except OSError:
            return self.send_404()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        cache = "no-cache" if ext in (".html", ".json", ".xml", ".txt") else "public, max-age=86400"
        self.send_header("Cache-Control", cache)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_404(self):
        page = ROOT / "404.html"
        if page.is_file():
            body = page.read_bytes()
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
        else:
            self.send_json(404, {"ok": False, "error": "Not found."})

    def do_HEAD(self):
        self.do_GET()

    # ---- routing -------------------------------------------------------
    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        u = urlparse(self.path)
        path = u.path.rstrip("/") or "/"
        q = parse_qs(u.query)

        if path == "/api/health":
            return self.send_json(200, {"ok": True, "service": "mce-api"})

        if path == "/api/bookings":
            if not self.require_admin():
                return
            conn = db()
            status = (q.get("status") or [""])[0]
            if status in STATUSES:
                rows = conn.execute("SELECT * FROM bookings WHERE status=? ORDER BY id DESC", (status,)).fetchall()
            else:
                rows = conn.execute("SELECT * FROM bookings ORDER BY id DESC").fetchall()
            conn.close()
            return self.send_json(200, {"ok": True, "bookings": [self.row_to_dict(r) for r in rows]})

        if path == "/api/export.csv":
            if not self.require_admin():
                return
            conn = db()
            rows = conn.execute("SELECT ref, created_at, player_name, player_age, guardian_name, phone, email, program, trial_date, preferred_time, notes, status FROM bookings ORDER BY id DESC").fetchall()
            conn.close()
            out = io.StringIO()
            w = csv.writer(out)
            w.writerow(["Ref", "Created", "Player", "Age", "Guardian", "Phone", "Email", "Program", "Trial date", "Preferred time", "Notes", "Status"])
            for r in rows:
                w.writerow([r[k] for k in r.keys()])
            body = out.getvalue().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="mce-bookings.csv"')
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.cors()
            self.end_headers()
            self.wfile.write(body)
            return

        return self.serve_static(path)

    def do_POST(self):
        u = urlparse(self.path)
        path = u.path.rstrip("/") or "/"
        data = self.read_json()

        if path == "/api/login":
            if not ADMIN_PASSWORD:
                return self.send_json(503, {"ok": False, "error": "Admin password is not configured (set MCE_ADMIN_PASSWORD)."})
            pw = clean((data or {}).get("password"), 200)
            if not secrets.compare_digest(pw, ADMIN_PASSWORD):
                time.sleep(0.4)
                return self.send_json(401, {"ok": False, "error": "Wrong password."})
            token = secrets.token_urlsafe(32)
            SESSIONS[token] = time.time() + 8 * 3600
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Set-Cookie", "mce_sess=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800%s" % (token, "; Secure" if self.is_https() else ""))
            self.send_header("Cache-Control", "no-store")
            self.cors()
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True}).encode())
            return

        if path == "/api/logout":
            cookie = self.headers.get("Cookie", "")
            m = re.search(r"mce_sess=([A-Za-z0-9_-]+)", cookie)
            if m:
                SESSIONS.pop(m.group(1), None)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Set-Cookie", "mce_sess=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0%s" % ("; Secure" if self.is_https() else ""))
            self.cors()
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True}).encode())
            return

        if path == "/api/bookings/lookup":
            if not isinstance(data, dict):
                return self.send_json(400, {"ok": False, "error": "Invalid request body."})
            ref = clean(data.get("ref"), 20).upper()
            phone = clean(data.get("phone"), 24)
            digits = re.sub(r"\D", "", phone)
            if not re.fullmatch(r"MCE-[0-9A-F]{8}", ref) or len(digits) < 7:
                return self.send_json(422, {"ok": False, "error": "Enter the reference we gave you and the phone number used to book."})
            conn = db()
            row = conn.execute("SELECT ref, phone, program, trial_date, status, created_at FROM bookings WHERE ref=?", (ref,)).fetchone()
            if row and re.sub(r"\D", "", row["phone"] or "") != digits:
                row = None
            conn.close()
            if not row:
                return self.send_json(404, {"ok": False, "error": "No booking matches that reference and phone number."})
            return self.send_json(200, {"ok": True, "booking": {
                "ref": row["ref"], "program": row["program"], "trialDate": row["trial_date"],
                "status": row["status"], "createdAt": row["created_at"],
            }})

        if path == "/api/bookings":
            if not isinstance(data, dict):
                return self.send_json(400, {"ok": False, "error": "Invalid request body."})
            if data.get("website"):
                return self.send_json(400, {"ok": False, "error": "Request rejected."})

            errs, fields = validate(data)
            if errs:
                return self.send_json(422, {"ok": False, "error": "Please check the highlighted fields.", "fields": errs})

            ip = self.client_address[0] if self.client_address else ""
            ip_hash = hashlib.sha256((ip + "|mce").encode()).hexdigest()

            conn = db()
            hour_ago = (datetime.now(timezone.utc) - timedelta(hours=1)).replace(microsecond=0).isoformat()
            n = conn.execute("SELECT COUNT(*) FROM bookings WHERE ip_hash=? AND created_at>?", (ip_hash, hour_ago)).fetchone()[0]
            if n >= 5:
                conn.close()
                return self.send_json(429, {"ok": False, "error": "Too many requests. Please call 050 643 8727."})

            ten_ago = (datetime.now(timezone.utc) - timedelta(minutes=10)).replace(microsecond=0).isoformat()
            dup = conn.execute(
                "SELECT ref FROM bookings WHERE phone=? AND program=? AND trial_date=? AND created_at>?",
                (fields["phone"], fields["program"], fields["trial_date"], ten_ago),
            ).fetchone()
            if dup:
                conn.close()
                return self.send_json(200, {"ok": True, "id": dup["ref"], "duplicate": True})

            ref = new_ref()
            try:
                conn.execute(
                    """INSERT INTO bookings (ref, created_at, player_name, player_age, guardian_name, phone, email,
                       program, trial_date, preferred_time, time_of_day, notes, status, ip_hash)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (ref, now_iso(), fields["player_name"], fields["player_age"], fields["guardian_name"],
                     fields["phone"], fields["email"], fields["program"], fields["trial_date"],
                     fields["preferred_time"], fields["time_of_day"], fields["notes"], "new", ip_hash),
                )
                conn.commit()
            except sqlite3.Error as e:
                conn.close()
                print("[api] insert failed:", e, flush=True)
                return self.send_json(500, {"ok": False, "error": "Could not save the booking. Please call 050 643 8727."})
            conn.close()

            if NOTIFY_URL:
                try:
                    import urllib.request
                    req = urllib.request.Request(
                        NOTIFY_URL,
                        data=json.dumps({"ref": ref, **fields}).encode(),
                        headers={"Content-Type": "application/json"},
                    )
                    urllib.request.urlopen(req, timeout=5).read()
                except Exception as e:
                    print("[api] notify failed:", e, flush=True)

            return self.send_json(201, {"ok": True, "id": ref})

        m = re.fullmatch(r"/api/bookings/(\d+)/status", path)
        if m:
            if not self.require_admin():
                return
            status = clean((data or {}).get("status"), 20)
            if status not in STATUSES:
                return self.send_json(422, {"ok": False, "error": "Invalid status."})
            conn = db()
            cur = conn.execute("UPDATE bookings SET status=? WHERE id=?", (status, int(m.group(1))))
            conn.commit()
            conn.close()
            if cur.rowcount == 0:
                return self.send_json(404, {"ok": False, "error": "Booking not found."})
            return self.send_json(200, {"ok": True})

        return self.send_json(404, {"ok": False, "error": "Not found."})


def main():
    host = os.environ.get("MCE_HOST", "0.0.0.0")
    port = int(os.environ.get("PORT") or os.environ.get("MCE_PORT") or "8787")
    db()  # ensure schema
    srv = ThreadingHTTPServer((host, port), Handler)
    print("MCE site + API listening on http://%s:%d" % (host, port), flush=True)
    print("Database: %s" % DB_PATH, flush=True)
    if not ADMIN_PASSWORD:
        print("NOTE: MCE_ADMIN_PASSWORD is not set — admin endpoints are locked.", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
