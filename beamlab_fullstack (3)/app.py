#!/usr/bin/env python3
"""
BeamLab Pro — Production Full-Stack Civil Engineering Web App (Flask)
---------------------------------------------------------------------------
Features:
  1. Dual Database: SQLite (`beamlab.db`) locally, PostgreSQL on Render/Railway (`DATABASE_URL`)
  2. Real Email OTP Password Reset (SMTP / Gmail App Password OR SendGrid API)
  3. Real Google Sign-In (Google ID Token verification via `GOOGLE_CLIENT_ID`)
  4. Role-Based Team Collaboration (`admin`, `engineer`, `viewer`) + Shared Designs
  5. Built-in IP Rate Limiting & Security Headers
  6. Automated SQLite Daily Backups + Admin JSON Backup Download (`/api/admin/backup`)
  7. Server-side IS 456:2000 Beam Analysis (SS, Cantilever, Fixed-Fixed, Propped Cantilever)

Run locally in VS Code:
  python -m pip install -r requirements.txt
  python app.py
  Open http://127.0.0.1:5000
"""

import hashlib
import hmac
import html
import json
import math
import os
import re
import secrets
import shutil
import smtplib
import sqlite3
import time
import urllib.parse
import urllib.request
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from functools import wraps

from flask import Flask, Response, jsonify, render_template, request, send_from_directory, session
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

# Optional PostgreSQL driver (auto-used when DATABASE_URL is postgres://)
try:
    import psycopg2
    import psycopg2.extras
    HAS_PSYCOPG2 = True
except ImportError:
    HAS_PSYCOPG2 = False

# Optional .env loader so local users can just copy .env.example -> .env
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(BASE_DIR, ".env")
if os.path.exists(ENV_PATH):
    with open(ENV_PATH, "r", encoding="utf-8") as _ef:
        for _line in _ef:
            _line = _line.strip()
            if not _line or _line.startswith("#") or "=" not in _line:
                continue
            _k, _v = _line.split("=", 1)
            os.environ.setdefault(_k.strip(), _v.strip().strip('"').strip("'"))

# ─── Configuration ──────────────────────────────────────────────────────────
DB_PATH = os.environ.get("DATABASE_PATH", os.path.join(BASE_DIR, "beamlab.db"))
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
USE_POSTGRES = bool(DATABASE_URL.startswith(("postgres://", "postgresql://")) and HAS_PSYCOPG2)
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql://" + DATABASE_URL[len("postgres://"):]

BACKUP_DIR = os.environ.get("BACKUP_DIR", os.path.join(BASE_DIR, "backups"))
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "").strip().lower()
DEMO_EMAIL = "demo@beamlab.edu"

SMTP_HOST = os.environ.get("SMTP_HOST", "").strip()
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "").strip()
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "").strip()
SMTP_FROM = os.environ.get("SMTP_FROM", SMTP_USER or "noreply@beamlab.local").strip()
SENDGRID_API_KEY = os.environ.get("SENDGRID_API_KEY", "").strip()

IS_PROD = os.environ.get("FLASK_ENV") == "production"
_secret = os.environ.get("SECRET_KEY", "").strip()
if IS_PROD and len(_secret) < 16:
    raise RuntimeError("SECRET_KEY environment variable (min 16 chars) is required in production.")

app = Flask(__name__, template_folder="templates", static_folder="static")
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
app.secret_key = _secret or secrets.token_urlsafe(32)
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_SECURE"] = IS_PROD
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=7)

# ─── Rate Limiter (In-Memory Sliding Window) ───────────────────────────────
_RATE_BUCKETS = defaultdict(deque)
_LAST_PRUNE = 0.0


def rate_limit(max_calls=15, window_sec=60):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            global _LAST_PRUNE
            uid = session.get("user_id")
            if uid:
                key = f"{request.endpoint}:user:{uid}"
            else:
                ip = request.remote_addr or "local"
                key = f"{request.endpoint}:ip:{ip}"
            now = time.time()
            # Periodic cleanup to prevent unbounded memory growth
            if now - _LAST_PRUNE > 300:
                _LAST_PRUNE = now
                stale = [k for k, v in _RATE_BUCKETS.items() if not v or now - v[-1] > 3600]
                for k in stale:
                    _RATE_BUCKETS.pop(k, None)
            dq = _RATE_BUCKETS[key]
            while dq and now - dq[0] > window_sec:
                dq.popleft()
            if len(dq) >= max_calls:
                retry_after = int(window_sec - (now - dq[0])) + 1
                return jsonify({"error": f"Too many requests. Try again in {retry_after}s."}), 429
            dq.append(now)
            return fn(*args, **kwargs)
        return wrapper
    return decorator


@app.after_request
def add_security_headers(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "SAMEORIGIN"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if resp.mimetype == "text/html" or request.path == "/sw.js":
        resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        resp.headers["Pragma"] = "no-cache"
        resp.headers["Expires"] = "0"
    if IS_PROD:
        resp.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self' https:; "
        "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://accounts.google.com; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; "
        "font-src 'self' https://fonts.gstatic.com; "
        "img-src 'self' data: https:; "
        "frame-src https://accounts.google.com; "
        "connect-src 'self' https://accounts.google.com https://oauth2.googleapis.com;"
    )
    return resp


# ─── Unified DB Adapter (SQLite + PostgreSQL) ──────────────────────────────
class DBWrapper:
    def __init__(self, conn, is_pg):
        self.conn = conn
        self.is_pg = is_pg

    def _sql(self, query):
        return query.replace("?", "%s") if self.is_pg else query

    def execute(self, query, params=()):
        q = self._sql(query)
        if self.is_pg:
            cur = self.conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            cur.execute(q, params)
            return cur
        return self.conn.execute(q, params)

    def fetchone(self, query, params=()):
        row = self.execute(query, params).fetchone()
        return dict(row) if row else None

    def fetchall(self, query, params=()):
        rows = self.execute(query, params).fetchall()
        return [dict(r) for r in rows]

    def insert_returning_id(self, query, params=()):
        if self.is_pg:
            q = self._sql(query) + " RETURNING id"
            cur = self.conn.cursor()
            cur.execute(q, params)
            return cur.fetchone()[0]
        cur = self.conn.execute(query, params)
        return cur.lastrowid

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type:
            self.conn.rollback()
        else:
            self.conn.commit()
        self.conn.close()


def get_db():
    if USE_POSTGRES:
        conn = psycopg2.connect(DATABASE_URL)
        return DBWrapper(conn, True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return DBWrapper(conn, False)


def init_db():
    id_col = "SERIAL PRIMARY KEY" if USE_POSTGRES else "INTEGER PRIMARY KEY AUTOINCREMENT"
    with get_db() as db:
        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS users (
                id {id_col},
                name TEXT NOT NULL,
                org TEXT DEFAULT '',
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'engineer',
                auth_provider TEXT NOT NULL DEFAULT 'local',
                token_version INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            )
            """
        )
        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS analyses (
                id {id_col},
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                beam_type TEXT NOT NULL,
                span DOUBLE PRECISION NOT NULL,
                width_mm DOUBLE PRECISION NOT NULL,
                depth_mm DOUBLE PRECISION NOT NULL,
                fck DOUBLE PRECISION NOT NULL,
                fy DOUBLE PRECISION NOT NULL,
                bar_dia DOUBLE PRECISION DEFAULT 16,
                loads_json TEXT NOT NULL,
                ra DOUBLE PRECISION DEFAULT 0,
                rb DOUBLE PRECISION DEFAULT 0,
                ma DOUBLE PRECISION DEFAULT 0,
                max_sf DOUBLE PRECISION NOT NULL,
                max_bm DOUBLE PRECISION NOT NULL,
                max_def DOUBLE PRECISION NOT NULL,
                ast_mm2 DOUBLE PRECISION NOT NULL,
                status TEXT NOT NULL,
                is_shared INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
            """
        )
        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS password_reset_otps (
                id {id_col},
                email TEXT NOT NULL,
                otp_hash TEXT NOT NULL,
                expires_at REAL NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
            """
        )

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS subscribers (
                id {id_col},
                name TEXT DEFAULT '',
                email TEXT UNIQUE NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS feedback (
                id {id_col},
                tool_name TEXT DEFAULT '',
                category TEXT DEFAULT 'Bug / Wrong Answer',
                message TEXT NOT NULL,
                email TEXT DEFAULT '',
                created_at TEXT NOT NULL
            )
            """
        )
        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS tool_snapshots (
                id {id_col},
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                panel TEXT NOT NULL,
                tool TEXT NOT NULL,
                vals_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS page_visits (
                id {id_col},
                path TEXT NOT NULL,
                visitor_hash TEXT NOT NULL,
                referrer TEXT DEFAULT '',
                user_id INTEGER,
                visit_day TEXT NOT NULL,
                visited_at TEXT NOT NULL
            )
            """
        )
        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS login_events (
                id {id_col},
                user_id INTEGER NOT NULL,
                email TEXT NOT NULL,
                provider TEXT NOT NULL,
                login_day TEXT NOT NULL,
                logged_at TEXT NOT NULL
            )
            """
        )

        if USE_POSTGRES:
            db.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1")
        # Safe column migration for existing SQLite databases
        if not USE_POSTGRES:
            u_cols = {r["name"] for r in db.fetchall("PRAGMA table_info(users)")}
            if "role" not in u_cols:
                db.execute("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'engineer'")
            if "auth_provider" not in u_cols:
                db.execute("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'local'")
            if "token_version" not in u_cols:
                db.execute("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1")
            a_cols = {r["name"] for r in db.fetchall("PRAGMA table_info(analyses)")}
            if "is_shared" not in a_cols:
                db.execute("ALTER TABLE analyses ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0")


def run_auto_sqlite_backup():
    if USE_POSTGRES or not os.path.exists(DB_PATH):
        return
    try:
        os.makedirs(BACKUP_DIR, exist_ok=True)
        stamp = datetime.now().strftime("%Y-%m-%d")
        dest = os.path.join(BACKUP_DIR, f"beamlab_{stamp}.db")
        if not os.path.exists(dest):
            src_conn = sqlite3.connect(DB_PATH)
            dst_conn = sqlite3.connect(dest)
            with dst_conn:
                src_conn.backup(dst_conn)
            dst_conn.close()
            src_conn.close()
        # Keep last 7 daily backups
        files = sorted(f for f in os.listdir(BACKUP_DIR) if f.startswith("beamlab_") and f.endswith(".db"))
        for old in files[:-7]:
            os.remove(os.path.join(BACKUP_DIR, old))
    except OSError:
        pass


# ─── Auth & Role Helpers ────────────────────────────────────────────────────
def hash_otp(code):
    return hashlib.sha256(f"{app.secret_key}:{code}".encode("utf-8")).hexdigest()


def current_user():
    uid = session.get("user_id")
    if not uid:
        return None
    with get_db() as db:
        row = db.fetchone(
            "SELECT id, name, org, email, role, auth_provider, token_version, created_at FROM users WHERE id = ?",
            (uid,),
        )
    if not row:
        session.clear()
        return None
    sess_tv = session.get("token_version", 1)
    if row.get("token_version", 1) != sess_tv:
        session.clear()
        return None
    return row


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not current_user():
            return jsonify({"error": "Authentication required. Please log in."}), 401
        return fn(*args, **kwargs)
    return wrapper


def roles_required(*allowed):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = current_user()
            if not user:
                return jsonify({"error": "Authentication required."}), 401
            if user["role"] not in allowed:
                return jsonify({"error": f"Permission denied. Requires role: {', '.join(allowed)}."}), 403
            return fn(*args, **kwargs)
        return wrapper
    return decorator


def send_otp_email(to_email, otp_code):
    """Send 6-digit OTP via SendGrid API or SMTP. Returns (sent: bool, provider: str)."""
    subject = "BeamLab Pro — Password Reset OTP"
    body_text = (
        f"Your BeamLab Pro password reset OTP is: {otp_code}\n\n"
        "This code expires in 10 minutes. If you did not request a reset, ignore this email."
    )

    if SENDGRID_API_KEY:
        payload = json.dumps({
            "personalizations": [{"to": [{"email": to_email}]}],
            "from": {"email": SMTP_FROM, "name": "BeamLab Pro"},
            "subject": subject,
            "content": [{"type": "text/plain", "value": body_text}],
        }).encode("utf-8")
        req = urllib.request.Request(
            "https://api.sendgrid.com/v3/mail/send",
            data=payload,
            headers={"Authorization": f"Bearer {SENDGRID_API_KEY}", "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            if resp.status in (200, 202):
                return True, "sendgrid"

    if SMTP_HOST and SMTP_USER and SMTP_PASSWORD:
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = SMTP_FROM
        msg["To"] = to_email
        msg.set_content(body_text)
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as server:
            server.starttls()
            server.login(SMTP_USER, SMTP_PASSWORD)
            server.send_message(msg)
        return True, "smtp"

    return False, "unconfigured"


# ─── Authoritative Server-Side Beam Analysis (IS 456:2000) ──────────────────
def server_beam_analysis(data):
    """Authoritative IS 456:2000 beam analysis with strict validation, Mu_lim, top/bottom steel, shear & L/d checks."""
    beam_type = (data.get("beamType") or "ss").strip()
    if beam_type not in ("ss", "cantilever", "fixed", "propped"):
        raise ValueError("beamType must be one of: ss, cantilever, fixed, propped.")

    try:
        span = float(data.get("span", 6.0))
        width_mm = float(data.get("widthMm", 300.0))
        depth_mm = float(data.get("depthMm", 500.0))
        fck = float(data.get("fck", 25.0))
        fy = float(data.get("fy", 500.0))
        bar_dia = float(data.get("barDia", 16.0))
        cover_mm = float(data.get("coverMm", 25.0))
        stirrup_dia = float(data.get("stirrupDia", 8.0))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Numeric beam input invalid: {exc}")

    if span < 0.5 or span > 50:
        raise ValueError("span must be between 0.5 m and 50 m.")
    if width_mm < 100 or width_mm > 2000:
        raise ValueError("widthMm must be between 100 mm and 2000 mm.")
    if depth_mm < 150 or depth_mm > 3000:
        raise ValueError("depthMm must be between 150 mm and 3000 mm.")
    if fck < 15 or fck > 80:
        raise ValueError("fck must be between 15 MPa and 80 MPa.")
    if fy < 250 or fy > 600:
        raise ValueError("fy must be between 250 MPa and 600 MPa.")
    if bar_dia < 8 or bar_dia > 40:
        raise ValueError("barDia must be between 8 mm and 40 mm.")
    if not all(math.isfinite(v) for v in (span, width_mm, depth_mm, fck, fy, bar_dia, cover_mm, stirrup_dia)):
        raise ValueError("All numeric beam inputs must be finite numbers.")
    if cover_mm < 15 or cover_mm > 75:
        raise ValueError("coverMm must be between 15 mm and 75 mm.")
    if stirrup_dia < 6 or stirrup_dia > 16:
        raise ValueError("stirrupDia must be between 6 mm and 16 mm.")

    eff_depth = depth_mm - cover_mm - stirrup_dia - (bar_dia / 2.0)
    if eff_depth < 80:
        raise ValueError("Effective depth d is too small for the selected cover/bar size.")

    point_loads = []
    for p in data.get("pointLoads", []):
        mag = float(p["magnitude"])
        pos = float(p["position"])
        if not (math.isfinite(mag) and math.isfinite(pos)) or mag < 0 or pos < 0 or pos > span:
            raise ValueError("Point load magnitude must be >= 0 and position within [0, span].")
        point_loads.append({"magnitude": mag, "position": pos})

    udls = []
    for u in data.get("udls", []):
        inten = float(u["intensity"])
        s = float(u["start"])
        e = float(u["end"])
        if not (math.isfinite(inten) and math.isfinite(s) and math.isfinite(e)) or inten < 0 or s < 0 or e > span or e < s:
            raise ValueError("UDL intensity must be >= 0 and 0 <= start <= end <= span.")
        udls.append({"intensity": inten, "start": s, "end": e})

    uvl = data.get("uvl")
    if uvl is not None and not isinstance(uvl, dict):
        raise ValueError("uvl must be a JSON object.")
    if uvl and float(uvl.get("w", 0)) != 0:
        w = float(uvl["w"])
        s = float(uvl.get("start", 0))
        e = float(uvl.get("end", span))
        if not all(math.isfinite(v) for v in (w, s, e)):
            raise ValueError("UVL values must be finite numbers.")
        if w < 0 or s < 0 or e > span or e <= s:
            raise ValueError("UVL intensity must be >= 0 and 0 <= start < end <= span.")
        uvl = {"w": w, "start": s, "end": e}
    else:
        uvl = None

    ec_mpa = 5000.0 * math.sqrt(fck)
    inertia_mm4 = (width_mm * (depth_mm ** 3)) / 12.0
    ei_kn_m2 = (ec_mpa * inertia_mm4) / 1e9

    total_load = 0.0
    moment_a = 0.0
    for p in point_loads:
        total_load += p["magnitude"]
        moment_a += p["magnitude"] * p["position"]
    for u in udls:
        length = u["end"] - u["start"]
        total_load += u["intensity"] * length
        moment_a += u["intensity"] * length * ((u["start"] + u["end"]) / 2.0)
    if uvl:
        length = uvl["end"] - uvl["start"]
        force = 0.5 * uvl["w"] * length
        total_load += force
        moment_a += force * (uvl["start"] + (2.0 / 3.0) * length)

    ma = 0.0
    mb = 0.0
    if beam_type == "ss":
        rb = moment_a / span
        ra = total_load - rb
    elif beam_type == "cantilever":
        ra = total_load
        rb = 0.0
        ma = moment_a
    else:
        fem_a = 0.0
        fem_b = 0.0
        for p in point_loads:
            a = p["position"]
            b = span - a
            fem_a += p["magnitude"] * a * b * b / (span * span)
            fem_b += p["magnitude"] * a * a * b / (span * span)
        for u in udls:
            steps = 40
            dl = (u["end"] - u["start"]) / steps
            for k in range(steps):
                a = u["start"] + (k + 0.5) * dl
                b = span - a
                dp = u["intensity"] * dl
                fem_a += dp * a * b * b / (span * span)
                fem_b += dp * a * a * b / (span * span)
        if uvl:
            steps = 40
            length = uvl["end"] - uvl["start"]
            dl = length / steps
            for k in range(steps):
                c = (k + 0.5) * dl
                a = uvl["start"] + c
                b = span - a
                dp = uvl["w"] * (c / length) * dl
                fem_a += dp * a * b * b / (span * span)
                fem_b += dp * a * a * b / (span * span)
        if beam_type == "fixed":
            ma = fem_a
            mb = fem_b
            rb = (moment_a + mb - ma) / span
            ra = total_load - rb
        else:
            ma = fem_a + 0.5 * fem_b
            mb = 0.0
            rb = (moment_a - ma) / span
            ra = total_load - rb

    n = 200
    dx = span / n
    x_arr, sf_arr, bm_arr = [], [], []
    for i in range(n + 1):
        x = i * dx
        sf = ra
        bm = ra * x - ma
        for p in point_loads:
            if x >= p["position"]:
                sf -= p["magnitude"]
                bm -= p["magnitude"] * (x - p["position"])
        for u in udls:
            if u["start"] < x < u["end"]:
                c = x - u["start"]
                sf -= u["intensity"] * c
                bm -= 0.5 * u["intensity"] * c * c
            elif x >= u["end"]:
                length = u["end"] - u["start"]
                sf -= u["intensity"] * length
                bm -= u["intensity"] * length * (x - (u["start"] + u["end"]) / 2.0)
        if uvl:
            length = uvl["end"] - uvl["start"]
            if uvl["start"] < x < uvl["end"]:
                c = x - uvl["start"]
                wc = uvl["w"] * (c / length)
                force = 0.5 * wc * c
                sf -= force
                bm -= force * (c / 3.0)
            elif x >= uvl["end"]:
                force = 0.5 * uvl["w"] * length
                cent = uvl["start"] + (2.0 / 3.0) * length
                sf -= force
                bm -= force * (x - cent)
        x_arr.append(x)
        sf_arr.append(sf)
        bm_arr.append(bm)

    d2v = [-bm / ei_kn_m2 for bm in bm_arr]
    slope = [0.0] * (n + 1)
    v_trial = [0.0] * (n + 1)
    for i in range(1, n + 1):
        slope[i] = slope[i - 1] + 0.5 * (d2v[i - 1] + d2v[i]) * dx
        v_trial[i] = v_trial[i - 1] + 0.5 * (slope[i - 1] + slope[i]) * dx
    c1 = (-v_trial[n] / span) if beam_type == "ss" else 0.0
    def_arr = [(v_trial[i] + c1 * x_arr[i]) * 1000.0 for i in range(n + 1)]

    max_sf = max(sf_arr, key=abs)
    max_sf_x = x_arr[sf_arr.index(max_sf)]
    max_bm = max(bm_arr, key=abs)
    max_bm_x = x_arr[bm_arr.index(max_bm)]
    max_sag_bm = max(0.0, max(bm_arr))
    max_hog_bm = abs(min(0.0, min(bm_arr)))
    max_def = max(def_arr, key=abs)
    max_def_x = x_arr[def_arr.index(max_def)]

    # IS 456:2000 Cl. 38.1 Flexural Steel + Mu,lim + Max 4% bD check
    xu_max_d = 700.0 / (1100.0 + 0.87 * fy)
    mu_lim_knm = 0.36 * xu_max_d * (1.0 - 0.42 * xu_max_d) * fck * width_mm * eff_depth * eff_depth / 1e6
    min_ast = (0.85 * width_mm * eff_depth) / fy
    max_ast = 0.04 * width_mm * depth_mm
    bar_area = math.pi * bar_dia * bar_dia / 4.0

    def _design_steel(mu_knm):
        if mu_knm <= 0:
            return min_ast, True
        if mu_knm > mu_lim_knm:
            return None, False  # Over-reinforced / doubly reinforced required
        term = 1.0 - (4.6 * mu_knm * 1e6) / (fck * width_mm * eff_depth * eff_depth)
        ast_calc = ((0.5 * fck) / fy) * (1.0 - math.sqrt(max(0.0, term))) * width_mm * eff_depth
        ast_val = max(ast_calc, min_ast)
        return ast_val, (ast_val <= max_ast)

    mu_sag_knm = 1.5 * max_sag_bm
    mu_hog_knm = 1.5 * max_hog_bm
    mu_kn_m = max(mu_sag_knm, mu_hog_knm)

    ast_bot, ok_bot = _design_steel(mu_sag_knm)
    ast_top, ok_top = _design_steel(mu_hog_knm)
    flexure_ok = bool(ok_bot and ok_top)
    flexure_status = "PASS" if flexure_ok else "SECTION INADEQUATE (Doubly Reinforced / Increase Depth)"

    ast_governing = max(x for x in (ast_bot, ast_top) if x is not None) if (ast_bot is not None or ast_top is not None) else 0.0
    bar_count_bot = max(2, math.ceil(ast_bot / bar_area)) if ast_bot is not None else 0
    bar_count_top = max(2, math.ceil(ast_top / bar_area)) if ast_top is not None else 0

    # IS 456:2000 Cl. 40 Shear Check (tau_v vs tau_c and tau_c,max)
    vu_kn = 1.5 * abs(max_sf)
    tau_v = (vu_kn * 1000.0) / (width_mm * eff_depth)
    pt = (100.0 * max(ast_governing, min_ast)) / (width_mm * eff_depth)
    beta = max(1.0, (0.8 * fck) / (6.89 * max(0.15, pt)))
    tau_c = (0.85 * math.sqrt(0.8 * fck) * (math.sqrt(1.0 + 5.0 * beta) - 1.0)) / (6.0 * beta)
    tau_c_max = min(4.0, 0.631 * math.sqrt(fck))
    shear_ok = tau_v <= tau_c_max
    shear_status = "FAIL (Exceeds tau_c,max)" if not shear_ok else ("PASS (Nominal Stirrups)" if tau_v <= tau_c else "PASS (Shear Stirrups Required)")

    # IS 456:2000 Cl. 23.2.1 Deflection Check (L/d) + elastic L/250
    basic_ld = 7.0 if beam_type == "cantilever" else (26.0 if beam_type == "fixed" else 20.0)
    fs = 0.58 * fy
    denom = 0.225 + 0.00322 * fs + 0.625 * math.log10(max(0.1, pt))
    mf = max(0.8, min(2.0, 1.0 / max(0.25, denom)))
    actual_ld = (span * 1000.0) / eff_depth
    allow_ld = basic_ld * mf
    limit_mm = (span * 1000.0) / 250.0
    deflection_ok = (actual_ld <= allow_ld) and (abs(max_def) <= limit_mm)
    deflection_status = "PASS" if deflection_ok else "FAIL"

    overall_ok = flexure_ok and shear_ok and deflection_ok
    reasons = []
    if not flexure_ok:
        reasons.append("Flexure (Mu > Mu,lim or Ast > 4% bD)")
    if not shear_ok:
        reasons.append("Shear (tau_v > tau_c,max)")
    if not deflection_ok:
        reasons.append("Deflection (L/d or L/250)")

    return {
        "beamType": beam_type,
        "span": span,
        "widthMm": width_mm,
        "depthMm": depth_mm,
        "effDepthMm": round(eff_depth, 1),
        "coverMm": cover_mm,
        "fck": fck,
        "fy": fy,
        "barDia": bar_dia,
        "pointLoads": point_loads,
        "udls": udls,
        "uvl": uvl,
        "ecMpa": round(ec_mpa, 2),
        "eiKnM2": round(ei_kn_m2, 2),
        "totalLoad": round(total_load, 2),
        "ra": round(ra, 2),
        "rb": round(rb, 2),
        "ma": round(ma, 2),
        "mb": round(mb, 2),
        "maxSf": round(max_sf, 2),
        "maxSfX": round(max_sf_x, 2),
        "maxBm": round(max_bm, 2),
        "maxBmX": round(max_bm_x, 2),
        "maxDef": round(max_def, 3),
        "maxDefX": round(max_def_x, 2),
        "muKnM": round(mu_kn_m, 2),
        "muLimKnM": round(mu_lim_knm, 2),
        "muSagKnM": round(mu_sag_knm, 2),
        "muHogKnM": round(mu_hog_knm, 2),
        "astMm2": round(ast_governing, 1),
        "astBottomMm2": round(ast_bot, 1) if ast_bot is not None else None,
        "astTopMm2": round(ast_top, 1) if ast_top is not None else None,
        "barCount": max(bar_count_bot, bar_count_top),
        "barCountBottom": bar_count_bot,
        "barCountTop": bar_count_top,
        "maxAstMm2": round(max_ast, 1),
        "tauV": round(tau_v, 3),
        "tauC": round(tau_c, 3),
        "tauCMax": round(tau_c_max, 3),
        "actualLD": round(actual_ld, 2),
        "allowLD": round(allow_ld, 2),
        "limitMm": round(limit_mm, 2),
        "flexureStatus": flexure_status,
        "shearStatus": shear_status,
        "deflectionStatus": deflection_status,
        "statusReasons": reasons,
        "status": "PASS" if overall_ok else "FAIL",
        "xArr": [round(x, 4) for x in x_arr],
        "sfArr": [round(v, 3) for v in sf_arr],
        "bmArr": [round(v, 3) for v in bm_arr],
        "defArr": [round(v, 4) for v in def_arr],
    }


# ─── Routes: Pages & Health ─────────────────────────────────────────────────
# ─── SEO Dedicated Tool Routes, Sitemap & Robots ────────────────────────────
SEO_TOOLS = {
    "beam-calculator": ("analyzer", "Free Beam SFD, BMD & Deflection Calculator (IS 456:2000) | BeamLab Pro", "Analyze Simply Supported, Cantilever, Fixed-Fixed & Propped Cantilever beams with live SFD, BMD, deflection, Ast, stirrups & DXF export."),
    "rcc-column-calculator": ("column", "RCC Column Design Calculator (IS 456:2000 Cl. 39.3) | BeamLab Pro", "Design short axially loaded RCC columns with longitudinal steel Asc, minimum bar count & lateral tie spacing per IS 456:2000."),
    "one-way-slab-calculator": ("slab", "One-Way Slab Design Calculator (IS 456:2000) | BeamLab Pro", "Calculate one-way slab thickness, factored load, main steel spacing & distribution bars using IS 456:2000."),
    "two-way-slab-calculator": ("twowayslab", "Two-Way Slab Design Calculator (IS 456 Table 26) | BeamLab Pro", "Calculate Mx, My bending moments, slab depth & bar spacing for two-way slabs using IS 456:2000 Table 26 coefficients."),
    "staircase-calculator": ("staircase", "Dog-Legged Staircase Design Calculator (IS 456) | BeamLab Pro", "Compute number of steps, waist slab thickness & main reinforcement for dog-legged RCC staircases."),
    "footing-calculator": ("footing", "Isolated Footing Size Calculator | BeamLab Pro", "Size square isolated RCC footings from column load and soil safe bearing capacity (SBC) with concrete volume."),
    "seismic-wind-calculator": ("seismic", "Seismic & Wind Load Calculator (IS 1893 & IS 875) | BeamLab Pro", "Calculate seismic base shear (Ah, VB) as per IS 1893:2016 and design wind speed/pressure (Vz, pz) as per IS 875 Part 3."),
    "retaining-wall-load-combos": ("advanced", "Retaining Wall, Load Combinations & Torsion Calculator | BeamLab Pro", "IS 456 auto load combinations, Rankine retaining wall FOS check, torsion Cl. 41 & SP 16 biaxial column check."),
    "bbs-steel-weight-calculator": ("bbs", "BBS & Steel Bar Weight Calculator (D²L/162) | BeamLab Pro", "Calculate exact steel reinforcement weight in kg using D²L/162, Bar Bending Schedule (BBS) totals & estimated cost."),
    "concrete-mix-calculator": ("concrete", "Concrete Mix Material Estimator (M15 / M20 / M25) | BeamLab Pro", "Calculate cement bags, sand (m³/CFT), coarse aggregate & water quantity for M15, M20 & M25 concrete mixes."),
    "brick-plaster-calculator": ("brickwork", "Brickwork & Plaster Material Calculator (4.5\" / 9\") | BeamLab Pro", "Estimate bricks count, cement bags & sand (CFT) with door/window deductions and plaster mortar quantity."),
    "paint-tiles-calculator": ("finishing", "Tiles, Grout, Primer & Paint Cost Calculator | BeamLab Pro", "Calculate total tile boxes (with wastage), grout, primer & paint litres plus estimated finishing cost in INR."),
    "excavation-earthwork-calculator": ("excavation", "Excavation & Earthwork Volume Calculator | BeamLab Pro", "Calculate trench/pit excavation bank vs loose volume using swell factor and dumper/tractor trip count."),
    "unit-converter": ("converter", "Civil Engineering Unit Converter (m, ft, CFT, bigha, MPa) | BeamLab Pro", "Fast online converter for Civil Engineering length, area, pressure & force units including Indian local units."),
    "rcc-design-studio": ("rccadv", "WSM, T-Beam, L-Beam, Bond Ld, Rectangular Footing & Continuous Slab | BeamLab Pro", "IS 456:2000 Working Stress Method, flanged T/L beams, bond stress & development length (Ld), rectangular isolated footing & continuous beam/slab coefficients."),
    "concrete-lab": ("concretelab", "Concrete Tech Lab: Sieve Analysis, FM, Aggregate Tests & NDT | BeamLab Pro", "Interactive IS 383 sieve analysis with grading curve & FM, aggregate tests, slump/CF/flow workability, Gel/Space ratio, cube vs cylinder & Rebound Hammer/UPV NDT."),
    "estimation-boq": ("estimation", "Building Quantity Estimate, BOQ & Septic Tank/Road/Drain Estimator | BeamLab Pro", "Single-storey building quantity estimate with BOQ & Abstract of Cost plus road, underground reservoir, surface drain and septic tank estimators."),
    "rates-and-specs": ("rates", "CPWD Rate Analysis & Civil Material/Work Specifications | BeamLab Pro", "Interactive rate analysis (Earthwork, Soling, DPC, PCC, RCC, Brickwork, Plaster, Flooring) and searchable IS specifications library."),
    "steel-design-studio": ("steel", "Steel Structures Design Studio (IS 800:2007) | BeamLab Pro", "Design bolted/HSFG/welded & eccentric connections, tension members, compression columns, lacing, slab bases, and rolled steel beams per IS 800:2007."),
    "geotech-lab": ("geotech", "Soil Mechanics & Geotech Studio (IS 6403) | BeamLab Pro", "Terzaghi bearing capacity with water table correction, 3-phase soil index properties diagram, and constant/falling head permeability calculators."),
    "surveying-studio": ("surveying", "Surveying & Levelling Book Calculator | BeamLab Pro", "Compute HI and Rise-Fall level book tables with arithmetic checks and simple circular curve geometry."),
    "hydraulics-studio": ("hydraulics", "Hydraulics & Open Channel Flow (Manning) | BeamLab Pro", "Calculate velocity, discharge Q, hydraulic radius, Froude number and flow regime for rectangular, trapezoidal and circular channels."),
    "highway-studio": ("highway", "Highway Design Calculator (IRC:73 SSD/OSD/Superelevation) | BeamLab Pro", "Compute Stopping Sight Distance, Overtaking Sight Distance, superelevation e, and extra widening on horizontal curves per IRC:73."),
    "environmental-lab": ("environmental", "Environmental Engineering Lab (Population, BOD & Water Demand) | BeamLab Pro", "Forecast population (Arithmetic, Geometric, Incremental), calculate BOD5/ultimate BOD, and estimate daily water & tank demand."),
    "ai-photo-solver": ("aisolver", "AI Photo to Exam Solution (Civil Engg) | BeamLab Pro", "Upload a photo of any Civil Engineering numerical problem to get a complete step-by-step exam-ready solution referencing IS/IRC codes."),
    "frame-truss-solver": ("dsm", "2D Portal Frame & Truss Solver (Direct Stiffness Method) | BeamLab Pro", "Solve multi-span continuous beams, 2D portal frames, and Pratt/Warren/King-Post trusses using the real Direct Stiffness Method with deformed shape & equilibrium check."),
    "autocad-dxf-detailing": ("dxf", "AutoCAD .DXF Reinforcement Detailing Export (Beam, Column, Footing) | BeamLab Pro", "1-click layered AutoCAD R12 .dxf detailing drawings for RCC Beams, Columns, and Footings with main bars, stirrups, cover & dimensions."),
    "lab-report-pdf-generator": ("labreport", "Civil Engineering Lab Report PDF Generator (IS Codes) | BeamLab Pro", "Generate submission-ready college lab record PDFs with student details, observation table, graph, formulas, result and 3 Viva Q&As."),
    "is-code-pyq-bank": ("pyq", "University PYQ Bank & IS Code Reference (MAKAUT, AKTU, VTU) | BeamLab Pro", "Practice university-wise Civil Engineering previous-year numericals with 1-click Load into Tool auto-fill and step-by-step solutions."),
}


SEO_CONTENT = {
    "beam-calculator": {
        "h1": "Free Beam SFD, BMD & Deflection Calculator (IS 456:2000)",
        "code": "IS 456:2000 (Cl. 23, 26.5, 40)",
        "intro": "Calculate support reactions, Shear Force Diagram (SFD), Bending Moment Diagram (BMD), deflection, flexural steel Ast, and 2-legged stirrup spacing for Simply Supported, Cantilever, Fixed-Fixed, and Propped Cantilever beams in one workspace.",
        "formulas": [
            "Simply Supported UDL: R_A = R_B = wL / 2, M_max = wL² / 8",
            "Factored Bending Moment: M_u = 1.5 × M_max (Limit State Method)",
            "Limiting Moment (Fe500): M_u,lim = 0.133 · f_ck · b · d²",
            "Nominal Shear Stress: τ_v = V_u / (b · d)  ≤  τ_c,max (IS 456 Table 20)",
        ],
        "example_title": "Worked Example: 6 m Simply Supported Beam (UDL 20 kN/m, M25 / Fe500)",
        "example_steps": [
            "Given: Span L = 6.0 m, service UDL w = 20 kN/m, b = 300 mm, effective depth d = 450 mm, M25 concrete, Fe500 steel.",
            "Step 1 — Support Reactions: R_A = R_B = (20 × 6) / 2 = 60.0 kN.",
            "Step 2 — Maximum Service Moment: M_max = (20 × 6²) / 8 = 90.0 kN·m.",
            "Step 3 — Factored Moment: M_u = 1.5 × 90.0 = 135.0 kN·m.",
            "Step 4 — Limiting Moment Check: M_u,lim = 0.133 × 25 × 300 × 450² / 10⁶ = 201.99 kN·m > 135.0 kN·m → Singly reinforced section OK.",
        ],
        "faqs": [
            ("How do I draw SFD and BMD for a simply supported beam?", "Enter your span L, add point loads or UDL/UVL, toggle Self-Weight if needed, and click Solve. BeamLab Pro plots exact interactive SFD and BMD diagrams with key max values."),
            ("Which IS 456 clause is used for shear stirrups?", "Nominal shear stress τ_v = V_u/(bd) is checked against τ_c (Table 19) and τ_c,max (Table 20), and stirrup spacing follows IS 456:2000 Cl. 40.4."),
            ("Does this beam calculator generate exam steps?", "Yes. Click Generate Full Step-by-Step Calculation Sheet at the bottom of the tool to copy or print a formatted answer sheet with assumptions."),
            ("Is the beam calculator free for students?", "Yes, all 27 tools on BeamLab Pro are free to use online with no ads."),
        ],
        "related": [
            ("one-way-slab-calculator", "One-Way Slab Design (IS 456)"),
            ("rcc-column-calculator", "RCC Column Design (Cl. 39.3)"),
            ("bbs-steel-weight-calculator", "BBS & Steel Weight (D²L/162)"),
        ],
    },
    "one-way-slab-calculator": {
        "h1": "One-Way RCC Slab Design Calculator (IS 456:2000)",
        "code": "IS 456:2000 (Cl. 23.2, 24, 26.5.2)",
        "intro": "Design a 1 m wide strip of one-way simply supported or continuous RCC slab per IS 456:2000. Get slab thickness check, factored load, main reinforcement spacing, distribution steel, and deflection check in seconds.",
        "formulas": [
            "One-Way Condition: l_y / l_x ≥ 2.0",
            "Effective Depth: d = D − clear cover − (φ / 2)",
            "Factored Design Load: w_u = 1.5 × (Dead Load + Live Load + Floor Finish)",
            "Minimum Steel (Fe415 / Fe500): A_st,min = 0.12% of gross area (b × D)",
        ],
        "example_title": "Worked Example: 3.5 m One-Way Slab (LL 3 kN/m², FF 1 kN/m², M25 / Fe500)",
        "example_steps": [
            "Given: Clear span L = 3.5 m, total thickness D = 150 mm, cover = 20 mm, bar φ = 10 mm → effective depth d = 150 − 20 − 5 = 125 mm.",
            "Step 1 — Loads per m²: Self-weight DL = 0.15 × 25 = 3.75 kN/m². Total service load w = 3.75 + 3.0 + 1.0 = 7.75 kN/m².",
            "Step 2 — Factored Load & Moment: w_u = 1.5 × 7.75 = 11.63 kN/m². M_u = w_u L² / 8 = 11.625 × 3.5² / 8 = 17.80 kN·m.",
            "Step 3 — Main Steel Area: Solving IS 456 Annex G flexure equation gives A_st,req = 327.5 mm²/m (> A_st,min = 180 mm²/m).",
            "Step 4 — Spacing: Using 10 mm φ bars (78.54 mm² each), spacing = (78.54 / 327.5) × 1000 = 239.8 mm → provide 10 mm φ @ 230 mm c/c.",
        ],
        "faqs": [
            ("When is a slab designed as a one-way slab?", "When the ratio of longer span to shorter span (l_y / l_x) is greater than or equal to 2.0, bending takes place primarily along the shorter span."),
            ("What is the minimum steel required in an RCC slab?", "As per IS 456:2000 Cl. 26.5.2.1, minimum steel is 0.12% of total cross-sectional area for HYSD bars (Fe415/Fe500) and 0.15% for mild steel (Fe250)."),
            ("What is the maximum spacing allowed for main bars in a slab?", "Main reinforcement spacing must not exceed 3d or 300 mm, whichever is smaller."),
            ("Can I also calculate a two-way slab?", "Yes. Open the Two-Way Slab Design calculator for IS 456 Table 26 moment coefficients (α_x, α_y)."),
        ],
        "related": [
            ("two-way-slab-calculator", "Two-Way Slab Design (Table 26)"),
            ("beam-calculator", "Beam SFD, BMD & Deflection"),
            ("staircase-calculator", "Dog-Legged Staircase Design"),
        ],
    },
    "rcc-column-calculator": {
        "h1": "RCC Column Design Calculator (IS 456:2000 Cl. 39.3)",
        "code": "IS 456:2000 (Cl. 25.1, 25.4, 26.5.3, 39.3)",
        "intro": "Design short axially loaded rectangular or circular RCC columns as per IS 456:2000 Cl. 39.3. Instantly check slenderness ratio (l_e/D < 12), minimum eccentricity e_min, required longitudinal steel A_sc, and lateral tie spacing.",
        "formulas": [
            "Short Column Check: l_e / D < 12 (and l_e / b < 12)",
            "Minimum Eccentricity: e_min = max(L / 500 + D / 30, 20 mm) ≤ 0.05 D",
            "Axial Load Capacity: P_u = 0.4 · f_ck · A_c + 0.67 · f_y · A_sc",
            "Longitudinal Steel Limits: 0.8% ≤ p_t ≤ 6% of gross area A_g (4% practical lap limit)",
        ],
        "example_title": "Worked Example: 300×400 mm Short RCC Column (P_u = 1600 kN, M25 / Fe500)",
        "example_steps": [
            "Given: Gross area A_g = 300 × 400 = 120,000 mm², P_u = 1600 kN, M25 (f_ck = 25 MPa), Fe500 (f_y = 500 MPa).",
            "Step 1 — Steel Formula: P_u = 0.4 f_ck (A_g − A_sc) + 0.67 f_y A_sc.",
            "Step 2 — Concrete Contribution: 0.4 × 25 × 120,000 = 1,200,000 N (1200 kN).",
            "Step 3 — Required Steel: A_sc = (1,600,000 − 1,200,000) / (0.67×500 − 0.4×25) = 400,000 / 325 = 1230.8 mm².",
            "Step 4 — Minimum Check & Bars: A_sc,min = 0.008 × 120,000 = 960 mm² (< 1230.8 mm²). Provide 4–20 mm φ bars (1256.6 mm²) with 8 mm lateral ties @ 300 mm c/c.",
        ],
        "faqs": [
            ("What is the minimum number of bars in an RCC column?", "As per IS 456:2000 Cl. 26.5.3.1, a rectangular column needs at least 4 longitudinal bars and a circular column needs at least 6 bars."),
            ("When can we use the Cl. 39.3 short column equation?", "When slenderness ratio l_e/D is less than 12 in both axes and minimum eccentricity e_min does not exceed 0.05 times the lateral dimension."),
            ("How is lateral tie spacing decided?", "Pitch of lateral ties is the least of: (a) least lateral dimension of column, (b) 16 × smallest longitudinal bar diameter, or (c) 300 mm."),
            ("What if I have biaxial bending on the column?", "Use the Retaining Wall & Load Combos panel (SP 16 biaxial interaction check) for combined P_u, M_ux, and M_uy."),
        ],
        "related": [
            ("footing-calculator", "Isolated Footing Size Calculator"),
            ("beam-calculator", "Beam SFD, BMD & Deflection"),
            ("retaining-wall-load-combos", "Biaxial Column & Load Combos"),
        ],
    },
    "concrete-mix-calculator": {
        "h1": "Concrete Mix Design Calculator — M25, M20, M15 (IS 10262:2019)",
        "code": "IS 10262:2019 & IS 456:2000 Table 5",
        "intro": "Calculate cement bags, water, fine aggregate (sand), coarse aggregate, and mix ratio per cubic metre for nominal mixes (M15, M20) and absolute-volume design mixes (M25 and above) following IS 10262:2019.",
        "formulas": [
            "Target Mean Strength: f'_ck = max(f_ck + 1.65 · S, f_ck + X) (IS 10262 Table 2)",
            "Cement Content: C = Water Content / (w/c ratio), bounded by IS 456 min/max limits",
            "Absolute Volume Method: V_cement + V_water + V_admixture + V_agg = 1.0 − V_air",
            "Cement Bags: Total Cement (kg) / 50 kg per bag",
        ],
        "example_title": "Worked Example: M25 Design Mix Starting Steps (IS 10262:2019)",
        "example_steps": [
            "Given: Grade M25 (f_ck = 25 MPa, S = 4 MPa, X = 5.5 MPa), w/c ratio = 0.45, 20 mm angular aggregate, slump = 50 mm.",
            "Step 1 — Target Mean Strength: f'_ck = max(25 + 1.65×4, 25 + 5.5) = 31.60 MPa.",
            "Step 2 — Water Content: From IS 10262 Table 4 for 20 mm nominal maximum aggregate at 50 mm slump, water = 186 L/m³.",
            "Step 3 — Cement Content: C = 186 / 0.45 = 413.3 kg/m³ → adopt 413 kg/m³ (within 300–450 kg/m³ limits).",
            "Step 4 — Bags per m³: 413.3 / 50 ≈ 8.27 bags/m³ (adjust water further if superplasticizer admixture is used).",
        ],
        "faqs": [
            ("What is the nominal ratio for M20 and M15 concrete?", "M15 nominal mix is 1 : 2 : 4 and M20 nominal mix is 1 : 1.5 : 3 (cement : sand : coarse aggregate by volume)."),
            ("Why is M25 usually designed by IS 10262 instead of nominal ratio?", "For structural durability and strength consistency above M20, IS 456 recommends design mix proportions using target mean strength and absolute volume."),
            ("What is the weight of one standard cement bag in India?", "One standard bag of cement weighs 50 kg (volume ≈ 0.0347 m³ or 1.226 CFT)."),
            ("Does this calculator account for sand zone and slump?", "Yes. Select IS 383 sand zone (I–IV), target slump, exposure condition, and admixture water reduction percentage."),
        ],
        "related": [
            ("concrete-lab", "Concrete Tech Lab (Sieve & NDT)"),
            ("estimation-boq", "Building Estimate & BOQ"),
            ("brick-plaster-calculator", "Brickwork & Plaster Estimator"),
        ],
    },
    "estimation-boq": {
        "h1": "Building Quantity Estimate, BOQ & Abstract of Cost (IS 1200)",
        "code": "IS 1200 (Methods of Measurement)",
        "intro": "Generate a preliminary single-storey building quantity estimate with earthwork, PCC bed, brickwork, RCC slab, steel weight, plastering, flooring, BOQ rates, and Abstract of Cost — plus septic tank, road, drain, and reservoir calculators.",
        "formulas": [
            "Center-Line Wall Length (rectangular room): L_cl = 2 × [(L + t) + (W + t)]",
            "Brickwork Volume: V = L_cl × wall thickness × height − opening volume",
            "Standard Modular Bricks: ≈ 500 bricks per m³ of brickwork",
            "Slab Steel Thumb Rule (preliminary): ≈ 85 kg per m³ of RCC slab",
        ],
        "example_title": "Worked Example: 4 m × 3 m Room Superstructure Brickwork",
        "example_steps": [
            "Given: Internal room size 4.0 m × 3.0 m, wall thickness t = 0.23 m (9 inch), wall height = 3.0 m (before door/window deductions).",
            "Step 1 — Center-Line Length: L_cl = 2 × [(4.0 + 0.23) + (3.0 + 0.23)] = 2 × 7.46 = 14.92 m.",
            "Step 2 — Gross Brickwork Volume: V = 14.92 × 0.23 × 3.0 = 10.29 m³.",
            "Step 3 — Estimated Bricks: 10.29 × 500 ≈ 5,147 modular bricks (deduct exact door/window openings before ordering).",
        ],
        "faqs": [
            ("What does BOQ stand for in Civil Engineering?", "BOQ stands for Bill of Quantities — an itemized table listing every work description, measured quantity, unit, rate, and total amount."),
            ("How many bricks are required in 1 m³ of brickwork?", "For standard modular bricks (190×90×90 mm with 10 mm mortar joint), approximately 500 bricks are needed per m³."),
            ("Can I export the BOQ table for my assignment or sheet?", "Yes. Click Generate Full Step-by-Step Calculation Sheet to copy or print the formatted BOQ and Abstract of Cost."),
            ("Are septic tank and road estimates included?", "Yes, switch sub-tabs inside the Estimation & BOQ studio for septic tank, surface drain, roadwork, and underground reservoir sizing."),
        ],
        "related": [
            ("brick-plaster-calculator", "Brickwork & Plaster Material"),
            ("concrete-mix-calculator", "Concrete Mix Estimator (M15–M25)"),
            ("excavation-earthwork-calculator", "Excavation & Earthwork Volume"),
        ],
    },
    "two-way-slab-calculator": {
        "h1": "Two-Way Slab Design Calculator (IS 456:2000 Table 26)",
        "code": "IS 456:2000 (Annex D, Table 26)",
        "intro": "Calculate short-span (M_x) and long-span (M_y) bending moments, effective depth, steel spacing, and torsion mesh for two-way RCC slabs using IS 456:2000 Table 26 coefficients across all 9 edge support conditions.",
        "formulas": [
            "Two-Way Condition: l_y / l_x < 2.0",
            "Short-Span Moment: M_x = α_x · w_u · l_x²",
            "Long-Span Moment: M_y = α_y · w_u · l_x²",
            "Torsion Reinforcement (corners): 0.75 × A_st,x over length l_x / 5",
        ],
        "example_title": "Worked Example: 4 m × 5 m Simply Supported Two-Way Slab (w_u = 10 kN/m²)",
        "example_steps": [
            "Given: l_x = 4.0 m, l_y = 5.0 m, factored load w_u = 10 kN/m², corners held down (IS 456 Table 26 Case 1).",
            "Step 1 — Aspect Ratio: l_y / l_x = 5.0 / 4.0 = 1.25 (< 2.0 → Two-Way Slab).",
            "Step 2 — Moment Coefficients: For l_y/l_x = 1.25, α_x = 0.072 and α_y = 0.056.",
            "Step 3 — Design Moments: M_x = 0.072 × 10 × 4² = 11.52 kN·m/m; M_y = 0.056 × 10 × 4² = 8.96 kN·m/m.",
            "Step 4 — Check Depth & Steel: Size effective depth d for M_x, then provide main steel along l_x (bottom layer) and l_y (upper layer).",
        ],
        "faqs": [
            ("When should a slab be designed as a two-way slab?", "Whenever the longer-to-shorter span ratio (l_y / l_x) is less than 2.0, loads transfer in both directions."),
            ("Why is l_x² used for both M_x and M_y in IS 456 Table 26?", "IS 456 normalizes both coefficients α_x and α_y against the shorter span l_x so moments can be read directly from one table."),
            ("What is torsion mesh in two-way slabs?", "When corners are prevented from lifting, diagonal corner reinforcement (size l_x/5 × l_x/5) is provided at 0.75 times the max mid-span steel."),
            ("How many edge conditions are covered in Table 26?", "IS 456 Table 26 defines 9 standard panel cases ranging from interior panels to four edges discontinuous."),
        ],
        "related": [
            ("one-way-slab-calculator", "One-Way Slab Design (IS 456)"),
            ("beam-calculator", "Beam SFD, BMD & Deflection"),
            ("staircase-calculator", "Dog-Legged Staircase Design"),
        ],
    },
    "footing-calculator": {
        "h1": "Isolated Footing Size Calculator (IS 456:2000 Cl. 34)",
        "code": "IS 456:2000 (Cl. 34.1, 34.2)",
        "intro": "Determine required base area, square footing dimensions (B × B), net upward soil pressure q_u, factored bending moment, footing depth, and concrete volume from column axial load and safe bearing capacity (SBC).",
        "formulas": [
            "Total Load on Soil: P_total = Service Load P + Self-Weight (~10% of P)",
            "Required Footing Area: A_req = P_total / SBC",
            "Square Footing Side: B = √A_req (round up to 0.1 m)",
            "Net Upward Factored Pressure: q_u = (1.5 · P) / (B × B)",
        ],
        "example_title": "Worked Example: Square Isolated Footing (P = 1000 kN, SBC = 150 kN/m²)",
        "example_steps": [
            "Given: Service column load P = 1000 kN, Soil Safe Bearing Capacity (SBC) = 150 kN/m², self-weight allowance = 10%.",
            "Step 1 — Total Load: P_total = 1000 × 1.10 = 1100 kN.",
            "Step 2 — Required Area: A_req = 1100 / 150 = 7.33 m².",
            "Step 3 — Footing Size: B = √7.33 = 2.71 m → adopt 2.8 m × 2.8 m square footing (provided area = 7.84 m²).",
        ],
        "faqs": [
            ("Why do we add 10% to column load when sizing footings?", "The 10% allowance accounts for the self-weight of the concrete footing and the soil backfill sitting above it."),
            ("Is footing area sized using service load or factored load?", "Area is always checked against soil SBC using unfactored (service) loads. Factored load (1.5×) is used for bending, one-way shear, and punching shear design."),
            ("What is the minimum clear cover for RCC footings?", "As per IS 456:2000 Cl. 26.4.2.2, minimum nominal cover for footings in contact with soil is 50 mm."),
            ("Where do I calculate rectangular isolated footings?", "Open the RCC Design Studio tab for rectangular footings with unequal column projections."),
        ],
        "related": [
            ("rcc-column-calculator", "RCC Column Design (Cl. 39.3)"),
            ("geotech-lab", "Terzaghi Bearing Capacity (IS 6403)"),
            ("excavation-earthwork-calculator", "Excavation & Earthwork Volume"),
        ],
    },
    "bbs-steel-weight-calculator": {
        "h1": "BBS & Steel Bar Weight Calculator (D²L / 162 Formula)",
        "code": "IS 2502 & SP 34 (Bar Bending Schedule)",
        "intro": "Compute exact reinforcement steel unit weight (kg/m), individual bar weight, Bar Bending Schedule (BBS) totals by diameter (8–32 mm), and estimated steel cost in INR using the standard D²L / 162 formula.",
        "formulas": [
            "Unit Weight of Steel Bar (kg/m): w = D² / 162 (where D is diameter in mm)",
            "Weight of One Bar: W = (D² × L) / 162 (L in metres)",
            "Standard Steel Density: 7850 kg/m³",
            "Total BBS Cost: Total Weight (kg) × Rate (₹/kg)",
        ],
        "example_title": "Worked Example: Weight of Ten 12 mm φ Bars (Length 6 m each)",
        "example_steps": [
            "Given: Bar diameter D = 12 mm, cutting length L = 6.0 m, quantity = 10 bars.",
            "Step 1 — Unit Weight per Metre: w = 12² / 162 = 144 / 162 = 0.889 kg/m.",
            "Step 2 — Weight of 1 Bar: 0.889 × 6.0 = 5.33 kg.",
            "Step 3 — Total Weight (10 Bars): 5.33 × 10 = 53.33 kg.",
        ],
        "faqs": [
            ("Why is 162 used in the steel weight formula D²/162?", "From (π/4 × D² / 10⁶) × 7850 kg/m³ = D² / 162.198, rounded practically to D²/162 kg/m."),
            ("What is the unit weight of 8 mm, 10 mm, 12 mm, and 16 mm bars?", "8 mm = 0.395 kg/m, 10 mm = 0.617 kg/m, 12 mm = 0.889 kg/m, and 16 mm = 1.580 kg/m."),
            ("Can I export my Bar Bending Schedule to CSV?", "Yes, add multiple bar entries and export or print a clean BBS summary sheet directly from the tool."),
            ("What is the standard length of a TMT bar in India?", "Standard factory-supplied TMT bars are 12 metres long (approximately 40 feet)."),
        ],
        "related": [
            ("beam-calculator", "Beam SFD, BMD & Steel Ast"),
            ("estimation-boq", "Building Estimate & BOQ"),
            ("concrete-mix-calculator", "Concrete Mix Estimator (M15–M25)"),
        ],
    },
    "surveying-studio": {
        "h1": "Surveying & Levelling Book Calculator (Rise-Fall & HI Method)",
        "code": "Standard Surveying Practice (B.Tech Civil)",
        "intro": "Build editable Height of Instrument (HI) and Rise-and-Fall level book tables with automatic arithmetic checks (ΣBS − ΣFS = ΣRise − ΣFall = Last RL − First RL), plus simple circular curve geometry with SVG diagram.",
        "formulas": [
            "HI Method: HI = RL + BS,  New RL = HI − IS (or FS)",
            "Rise / Fall = Previous Staff Reading − Current Staff Reading (+ Rise, − Fall)",
            "Arithmetic Check: ΣBS − ΣFS = ΣRise − ΣFall = Last RL − First RL",
            "Circular Curve Tangent Length: T = R · tan(Δ / 2)",
        ],
        "example_title": "Worked Example: Rise-Fall Level Book Check (BM = 100.000 m)",
        "example_steps": [
            "Given: BM RL = 100.000 m, BS = 1.500 m, IS = 1.200 m, FS = 1.800 m.",
            "Step 1 — HI = 100.000 + 1.500 = 101.500 m.",
            "Step 2 — Station 1: 1.500 − 1.200 = +0.300 m (Rise) → RL₁ = 100.000 + 0.300 = 100.300 m.",
            "Step 3 — Station 2: 1.200 − 1.800 = −0.600 m (Fall) → RL₂ = 100.300 − 0.600 = 99.700 m.",
            "Step 4 — Check: ΣBS − ΣFS = 1.500 − 1.800 = −0.300 m = Last RL − First RL (99.700 − 100.000) ✓.",
        ],
        "faqs": [
            ("Which is better for exams: HI method or Rise-and-Fall method?", "Rise-and-Fall checks every intermediate sight (IS) reduction, so universities prefer it for precision levelling; HI is faster for profile levelling."),
            ("Does the arithmetic check guarantee zero field errors?", "No—it verifies calculation arithmetic only. Field reading or booking errors cannot be caught by the arithmetic check."),
            ("What does a positive difference (Prev − Curr) mean?", "A smaller staff reading on the next point means the ground is higher — that is a Rise (+)."),
            ("Does this tool also calculate simple circular curves?", "Yes, switch to the Circular Curve sub-tab to compute tangent length T, curve length L, long chord, mid-ordinate, and apex distance."),
        ],
        "related": [
            ("highway-studio", "Highway Design (IRC:73 SSD/OSD)"),
            ("excavation-earthwork-calculator", "Excavation & Earthwork Volume"),
            ("geotech-lab", "Terzaghi Bearing Capacity (IS 6403)"),
        ],
    },
    "geotech-lab": {
        "h1": "Soil Mechanics & Terzaghi Bearing Capacity Calculator (IS 6403)",
        "code": "IS 6403:1981 (Terzaghi Method)",
        "intro": "Calculate ultimate (q_u), net ultimate (q_nu), and safe bearing capacity (q_s) for strip, square, and circular footings under general or local shear failure with water table correction (R_w1, R_w2), plus 3-phase soil diagram and permeability (k).",
        "formulas": [
            "Strip Footing: q_u = c·N_c + γ·D_f·N_q + 0.5·γ·B·N_γ",
            "Net Ultimate Bearing Capacity: q_nu = q_u − γ·D_f",
            "Safe Bearing Capacity: q_s = (q_nu / FOS) + γ·D_f",
            "Constant Head Permeability: k = (Q · L) / (A · h · t)",
        ],
        "example_title": "Worked Example: Strip Footing Bearing Capacity (c = 20 kPa, φ = 20°, FOS = 3)",
        "example_steps": [
            "Given: Strip footing B = 2.0 m, D_f = 1.5 m, γ = 18 kN/m³, c = 20 kPa, φ = 20° (N_c = 17.69, N_q = 7.44, N_γ = 3.64).",
            "Step 1 — Ultimate Capacity: q_u = (20×17.69) + (18×1.5×7.44) + (0.5×18×2×3.64) = 353.8 + 200.88 + 65.52 = 620.20 kPa.",
            "Step 2 — Net Ultimate Capacity: q_nu = 620.20 − (18×1.5) = 593.20 kPa.",
            "Step 3 — Safe Bearing Capacity (FOS = 3): q_s = (593.20 / 3) + 27 = 224.73 kPa.",
        ],
        "faqs": [
            ("How does water table affect Terzaghi bearing capacity?", "When the water table rises to footing base or above, effective unit weight γ' replaces γ, reducing the overburden and width terms via R_w1 and R_w2 (up to 50% reduction)."),
            ("What is the difference between general and local shear failure?", "Dense soils fail abruptly (general shear). Loose soils (φ < 29°) compress first (local shear), where c_m = (2/3)c and tan φ_m = (2/3)tan φ are used."),
            ("What FOS is typically used for safe bearing capacity?", "A Factor of Safety (FOS) of 2.5 to 3.0 is commonly used in Indian geotechnical practice per IS 6403."),
            ("Can I compute void ratio, porosity, and degree of saturation too?", "Yes, switch to the 3-Phase Soil Diagram tab inside the Geotech studio."),
        ],
        "related": [
            ("footing-calculator", "Isolated Footing Size (IS 456)"),
            ("surveying-studio", "Surveying & Levelling Book"),
            ("hydraulics-studio", "Open Channel Flow (Manning)"),
        ],
    },
}

BASE_URL = os.environ.get("PUBLIC_BASE_URL", "https://beamlab-pro.onrender.com").rstrip("/")


def _render_portal(slug=None):
    if slug and slug in SEO_TOOLS:
        panel, title, desc = SEO_TOOLS[slug]
        canonical = f"{BASE_URL}/{slug}"
        seo_data = SEO_CONTENT.get(slug)
        if not seo_data:
            short_name = title.split("|")[0].strip()
            seo_data = {
                "h1": short_name,
                "code": "BeamLab Pro • IS / IRC Engineering Suite",
                "intro": desc,
                "formulas": [
                    "Input values in consistent SI units shown beside each field.",
                    "Click Calculate / Solve to populate live outputs, charts, or design checks.",
                    "Click Generate Full Step-by-Step Calculation Sheet for exam-ready formatting.",
                ],
                "example_title": f"How to use {short_name}",
                "example_steps": [
                    "Enter your given problem data directly into the calculator fields above (no login required).",
                    "Review the Key Assumptions & Code Basis callout box to verify standard values.",
                    "Click Solve and export a clean step-by-step calculation sheet or PDF for assignments.",
                ],
                "faqs": [
                    (f"Is {short_name} free to use?", "Yes, it is 100% free with no ads and works on both desktop and mobile."),
                    ("Do I need to create an account?", "No account is needed to calculate or print step-by-step sheets. Login is only required for Cloud Save and AI Photo Solver."),
                    ("Can I save or print the calculation steps?", "Yes. Click Generate Full Step-by-Step Calculation Sheet at the bottom of the tool to copy text or print/save as PDF."),
                ],
                "related": [
                    ("beam-calculator", "Beam SFD, BMD & Deflection"),
                    ("concrete-mix-calculator", "Concrete Mix Estimator (M15–M25)"),
                    ("ai-photo-solver", "AI Photo to Exam Solution"),
                ],
            }
    else:
        panel = ""
        title = "BeamLab Pro — 27 Free Civil Engineering Calculators & AI Solver (IS 456 / IS 800 / IRC:73)"
        desc = "27 free IS 456:2000, IS 800:2007, IS 1893, IS 875, IS 10262 & IRC:73 Civil Engineering calculators plus Gemini AI Photo-to-Exam-Solution solver."
        canonical = f"{BASE_URL}/"
        seo_data = None
    graph = [
        {
            "@type": "WebApplication",
            "name": title.split("|")[0].strip(),
            "url": canonical,
            "applicationCategory": "EducationalApplication",
            "operatingSystem": "Web",
            "offers": {"@type": "Offer", "price": "0", "priceCurrency": "INR"},
            "description": desc,
        }
    ]
    if seo_data and seo_data.get("faqs"):
        graph.append({
            "@type": "FAQPage",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": q,
                    "acceptedAnswer": {"@type": "Answer", "text": a},
                }
                for q, a in seo_data["faqs"]
            ],
        })
    seo_jsonld = json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False)
    return render_template(
        "index.html",
        seo_title=title,
        seo_description=desc,
        seo_canonical=canonical,
        initial_tool=panel,
        seo_data=seo_data,
        seo_jsonld=seo_jsonld,
    )


def record_visit(path):
    try:
        ua = (request.headers.get("User-Agent") or "")[:200]
        if any(b in ua.lower() for b in ("bot", "crawler", "spider", "uptime", "render")):
            return
        ip = (request.headers.get("X-Forwarded-For") or request.remote_addr or "unknown").split(",")[0].strip()
        day = datetime.now().strftime("%Y-%m-%d")
        ts = datetime.now().strftime("%Y-%m-%d %H:%M")
        # Privacy-friendly salted hash (no raw IP stored)
        vhash = hashlib.sha256(f"{ip}|{ua}|{day}|{app.secret_key}".encode("utf-8")).hexdigest()[:24]
        ref = (request.referrer or "")[:200]
        u = current_user()
        uid = u["id"] if u else None
        with get_db() as db:
            db.execute(
                "INSERT INTO page_visits (path, visitor_hash, referrer, user_id, visit_day, visited_at) VALUES (?, ?, ?, ?, ?, ?)",
                ((path or "/")[:120], vhash, ref, uid, day, ts),
            )
    except Exception:
        pass


def record_login(user_id, email, provider):
    try:
        day = datetime.now().strftime("%Y-%m-%d")
        ts = datetime.now().strftime("%Y-%m-%d %H:%M")
        with get_db() as db:
            db.execute(
                "INSERT INTO login_events (user_id, email, provider, login_day, logged_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, (email or "").lower()[:180], (provider or "local")[:24], day, ts),
            )
    except Exception:
        pass


@app.route("/")
def home():
    record_visit("/")
    return _render_portal(None)


@app.route("/privacy")
def privacy_page():
    record_visit("/privacy")
    return render_template("privacy.html")


@app.route("/terms")
def terms_page():
    record_visit("/terms")
    return render_template("terms.html")


@app.route("/<slug>")
def tool_page(slug):
    if slug in SEO_TOOLS:
        record_visit(f"/{slug}")
        return _render_portal(slug)
    return render_template("404.html"), 404


@app.context_processor
def inject_seo_globals():
    return {"google_site_verification": os.environ.get("GOOGLE_SITE_VERIFICATION", "").strip()}


@app.route("/sitemap.xml")
def sitemap_xml():
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    urls = [f"  <url><loc>{BASE_URL}/</loc><lastmod>{today}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>"]
    for slug in SEO_TOOLS:
        urls.append(f"  <url><loc>{BASE_URL}/{slug}</loc><lastmod>{today}</lastmod><changefreq>weekly</changefreq><priority>0.9</priority></url>")
    urls.append(f"  <url><loc>{BASE_URL}/privacy</loc><lastmod>{today}</lastmod><changefreq>monthly</changefreq><priority>0.3</priority></url>")
    urls.append(f"  <url><loc>{BASE_URL}/terms</loc><lastmod>{today}</lastmod><changefreq>monthly</changefreq><priority>0.3</priority></url>")
    xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(urls) + "\n</urlset>"
    return Response(xml, mimetype="application/xml")


@app.route("/robots.txt")
def robots_txt():
    txt = f"User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: {BASE_URL}/sitemap.xml\n"
    return Response(txt, mimetype="text/plain")


@app.route("/api/health")
def health():
    user = current_user()
    if user and user.get("role") == "admin":
        return jsonify({
            "status": "ok",
            "service": "BeamLab Pro API",
            "database": "postgresql" if USE_POSTGRES else "sqlite",
            "googleOAuthConfigured": bool(GOOGLE_CLIENT_ID),
            "emailConfigured": bool(SENDGRID_API_KEY or (SMTP_HOST and SMTP_USER and SMTP_PASSWORD)),
            "rateLimiting": True,
            "adminEmailConfigured": bool(ADMIN_EMAIL),
        })
    return jsonify({"status": "ok"})


@app.route("/api/auth/google-config")
def google_config():
    return jsonify({"clientId": GOOGLE_CLIENT_ID, "enabled": bool(GOOGLE_CLIENT_ID)})


# ─── Routes: Auth (Register / Login / Google OAuth / Email OTP Reset) ──────
@app.route("/api/register", methods=["POST"])
@rate_limit(max_calls=10, window_sec=60)
def register():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    org = (data.get("org") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    if not name or not re.match(r"^[^\s@<>\x27\x22\\]+@[^\s@<>\x27\x22\\]+\.[^\s@<>\x27\x22\\]+$", email) or len(password) < 8:
        return jsonify({"error": "Name, valid email, and password (min 8 chars) are required."}), 400

    now = datetime.now().strftime("%Y-%m-%d %H:%M")
    try:
        with get_db() as db:
            # Secure role assignment: Demo is always read-only viewer; Admin only via ADMIN_EMAIL env var
            if email == DEMO_EMAIL:
                role = "viewer"
            elif ADMIN_EMAIL:
                role = "admin" if email == ADMIN_EMAIL else "engineer"
            elif os.environ.get("FLASK_ENV") != "production":
                count_row = db.fetchone("SELECT COUNT(*) AS c FROM users")
                role = "admin" if (count_row and count_row["c"] == 0) else "engineer"
            else:
                role = "engineer"
            user_id = db.insert_returning_id(
                "INSERT INTO users (name, org, email, password_hash, role, auth_provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (name, org, email, generate_password_hash(password), role, "local", now),
            )
        record_login(user_id, email, "register")
    except Exception as exc:
        if "unique" in str(exc).lower() or "integrity" in str(exc).lower():
            return jsonify({"error": "An account with this email already exists."}), 409
        raise

    session.permanent = True
    session["user_id"] = user_id
    session["token_version"] = 1
    return jsonify({"user": {"id": user_id, "name": name, "org": org, "email": email, "role": role}}), 201


@app.route("/api/login", methods=["POST"])
@rate_limit(max_calls=15, window_sec=60)
def login():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    with get_db() as db:
        row = db.fetchone("SELECT * FROM users WHERE email = ?", (email,))

    if not row or not check_password_hash(row["password_hash"], password):
        return jsonify({"error": "Invalid email or password."}), 401

    session.permanent = True
    admin_email = (os.environ.get("ADMIN_EMAIL") or "").strip().lower()
    if admin_email and row["email"].lower() == admin_email and row.get("role") != "admin":
        with get_db() as db:
            db.execute("UPDATE users SET role = 'admin' WHERE id = ?", (row["id"],))
        row["role"] = "admin"
    session["user_id"] = row["id"]
    session["token_version"] = row.get("token_version", 1)
    record_login(row["id"], row["email"], "local")
    return jsonify({
        "user": {
            "id": row["id"],
            "name": row["name"],
            "org": row["org"],
            "email": row["email"],
            "role": "viewer" if row["email"] == DEMO_EMAIL else ("admin" if (ADMIN_EMAIL and row["email"] == ADMIN_EMAIL) else row.get("role", "engineer")),
        }
    })


@app.route("/api/auth/google", methods=["POST"])
@rate_limit(max_calls=20, window_sec=60)
def google_sign_in():
    """Verify Google Identity Services ID token server-side."""
    if not GOOGLE_CLIENT_ID:
        return jsonify({"error": "GOOGLE_CLIENT_ID is not configured on the server yet. Add it to .env or Render env vars."}), 503

    data = request.get_json(silent=True) or {}
    id_token = (data.get("credential") or data.get("idToken") or "").strip()
    if not id_token:
        return jsonify({"error": "Missing Google ID token."}), 400

    try:
        url = "https://oauth2.googleapis.com/tokeninfo?" + urllib.parse.urlencode({"id_token": id_token})
        with urllib.request.urlopen(url, timeout=10) as resp:
            info = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return jsonify({"error": "Invalid or expired Google token."}), 401

    if info.get("aud") != GOOGLE_CLIENT_ID or str(info.get("email_verified")).lower() != "true":
        return jsonify({"error": "Google token verification failed (audience or email unverified)."}), 401

    email = info["email"].strip().lower()
    name = (info.get("name") or email.split("@")[0]).strip()
    now = datetime.now().strftime("%Y-%m-%d %H:%M")

    with get_db() as db:
        row = db.fetchone("SELECT * FROM users WHERE email = ?", (email,))
        if not row:
            if ADMIN_EMAIL:
                role = "admin" if email == ADMIN_EMAIL else "engineer"
            elif os.environ.get("FLASK_ENV") != "production":
                count_row = db.fetchone("SELECT COUNT(*) AS c FROM users")
                role = "admin" if (count_row and count_row["c"] == 0) else "engineer"
            else:
                role = "engineer"
            uid = db.insert_returning_id(
                "INSERT INTO users (name, org, email, password_hash, role, auth_provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (name, "Google Account", email, generate_password_hash(secrets.token_urlsafe(24)), role, "google", now),
            )
            user = {"id": uid, "name": name, "org": "Google Account", "email": email, "role": role}
        else:
            resolved_role = "admin" if (ADMIN_EMAIL and email == ADMIN_EMAIL) else row.get("role", "engineer")
            new_tv = row.get("token_version", 1)
            # Anti pre-hijack: if account was created locally (unverified email), invalidate local password & revoke old sessions
            if row.get("auth_provider") == "local":
                new_tv += 1
                db.execute(
                    "UPDATE users SET password_hash = ?, auth_provider = 'google', token_version = ?, role = ? WHERE id = ?",
                    (generate_password_hash(secrets.token_urlsafe(32)), new_tv, resolved_role, row["id"]),
                )
            elif resolved_role != row.get("role"):
                db.execute("UPDATE users SET role = ? WHERE id = ?", (resolved_role, row["id"]))
            user = {
                "id": row["id"],
                "name": row["name"],
                "org": row["org"],
                "email": row["email"],
                "role": resolved_role,
                "token_version": new_tv,
            }

    session.permanent = True
    session["user_id"] = user["id"]
    session["token_version"] = user.get("token_version", 1)
    record_login(user["id"], user["email"], "google")
    return jsonify({"user": user})


GENERIC_OTP_MSG = "If an account exists with that email, a 6-digit OTP has been sent."


@app.route("/api/auth/request-otp", methods=["POST"])
@rate_limit(max_calls=5, window_sec=300)
def request_otp():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    if not re.match(r"^[^\s@<>\x27\x22\\]+@[^\s@<>\x27\x22\\]+\.[^\s@<>\x27\x22\\]+$", email):
        return jsonify({"error": "Valid email is required."}), 400

    with get_db() as db:
        user = db.fetchone("SELECT id FROM users WHERE email = ?", (email,))
        if not user:
            return jsonify({"ok": True, "message": GENERIC_OTP_MSG})

        # Per-email rate cap: max 3 OTP requests per hour
        one_hour_ago = time.time() - 3600
        recent = db.fetchone(
            "SELECT COUNT(*) AS c FROM password_reset_otps WHERE email = ? AND expires_at > ?",
            (email, one_hour_ago + 600),
        )
        if recent and (recent["c"] or 0) >= 3:
            return jsonify({"ok": True, "message": GENERIC_OTP_MSG})

        otp_code = f"{secrets.randbelow(1000000):06d}"
        expires_at = time.time() + 600  # 10 min
        now = datetime.now().strftime("%Y-%m-%d %H:%M")
        db.execute("UPDATE password_reset_otps SET used = 1 WHERE email = ? AND used = 0", (email,))
        db.execute(
            "INSERT INTO password_reset_otps (email, otp_hash, expires_at, attempts, used, created_at) VALUES (?, ?, ?, 0, 0, ?)",
            (email, hash_otp(otp_code), expires_at, now),
        )

    try:
        send_otp_email(email, otp_code)
    except Exception as exc:
        app.logger.error("OTP email send failed: %s", exc)

    return jsonify({"ok": True, "message": GENERIC_OTP_MSG})


@app.route("/api/auth/verify-otp-reset", methods=["POST"])
@rate_limit(max_calls=10, window_sec=300)
def verify_otp_reset():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    otp_code = (data.get("otp") or "").strip()
    new_password = data.get("newPassword") or ""

    if "@" not in email or len(otp_code) != 6 or len(new_password) < 8:
        return jsonify({"error": "Valid email, 6-digit OTP, and new password (min 8 chars) are required."}), 400

    with get_db() as db:
        row = db.fetchone(
            "SELECT * FROM password_reset_otps WHERE email = ? AND used = 0 ORDER BY id DESC LIMIT 1",
            (email,),
        )
        if not row or time.time() > row["expires_at"]:
            return jsonify({"error": "OTP expired or not found. Request a new one."}), 400
        if row["attempts"] >= 5:
            db.execute("UPDATE password_reset_otps SET used = 1 WHERE id = ?", (row["id"],))
            return jsonify({"error": "Too many wrong attempts. Request a new OTP."}), 429
        if not hmac.compare_digest(hash_otp(otp_code), str(row["otp_hash"])):
            db.execute("UPDATE password_reset_otps SET attempts = attempts + 1 WHERE id = ?", (row["id"],))
            return jsonify({"error": "Incorrect OTP code."}), 400

        db.execute("UPDATE password_reset_otps SET used = 1 WHERE id = ?", (row["id"],))
        db.execute(
            "UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE email = ?",
            (generate_password_hash(new_password), email),
        )

    return jsonify({"ok": True, "message": "Password updated successfully. Please sign in."})


@app.route("/api/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"ok": True})


@app.route("/api/me")
@login_required
def me():
    with get_db() as db:
        row = db.fetchone(
            "SELECT id, name, org, email, role, auth_provider, created_at FROM users WHERE id = ?",
            (session["user_id"],),
        )
        if not row:
            session.clear()
            return jsonify({"error": "User not found."}), 404
        stats = db.fetchone(
            """
            SELECT COUNT(*) AS total,
                   COALESCE(SUM(CASE WHEN status = 'PASS' THEN 1 ELSE 0 END), 0) AS passed,
                   COALESCE(SUM(CASE WHEN status = 'FAIL' THEN 1 ELSE 0 END), 0) AS failed
            FROM analyses WHERE user_id = ?
            """,
            (session["user_id"],),
        )
    return jsonify({
        "user": row,
        "stats": {"total": stats["total"] or 0, "passed": stats["passed"] or 0, "failed": stats["failed"] or 0},
    })


@app.route("/api/profile", methods=["PUT"])
@login_required
def update_profile():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    org = (data.get("org") or "").strip()
    if not name:
        return jsonify({"error": "Name cannot be empty."}), 400
    with get_db() as db:
        db.execute("UPDATE users SET name = ?, org = ? WHERE id = ?", (name, org, session["user_id"]))
        row = db.fetchone("SELECT id, name, org, email, role FROM users WHERE id = ?", (session["user_id"],))
    return jsonify({"user": row})


# ─── Routes: Analysis & History ─────────────────────────────────────────────
@app.route("/api/analyze", methods=["POST"])
@login_required
def analyze_beam():
    data = request.get_json(silent=True) or {}
    try:
        result = server_beam_analysis(data)
    except (ValueError, TypeError, KeyError) as exc:
        return jsonify({"error": f"Invalid beam input: {exc}"}), 400
    result["title"] = (data.get("title") or "Untitled Beam").strip()
    return jsonify(result)


@app.route("/api/history", methods=["GET"])
@login_required
def list_history():
    q = (request.args.get("q") or "").strip().lower()
    status_filter = (request.args.get("status") or "all").upper()

    sql = "SELECT * FROM analyses WHERE user_id = ?"
    params = [session["user_id"]]
    if q:
        sql += " AND LOWER(title) LIKE ?"
        params.append(f"%{q}%")
    if status_filter in ("PASS", "FAIL"):
        sql += " AND status = ?"
        params.append(status_filter)
    sql += " ORDER BY id DESC"

    with get_db() as db:
        rows = db.fetchall(sql, params)

    return jsonify({"items": [_format_analysis_row(r) for r in rows]})


def _format_analysis_row(r):
    loads = json.loads(r["loads_json"])
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "ownerName": r.get("owner_name", ""),
        "title": r["title"],
        "beamType": r["beam_type"],
        "span": r["span"],
        "widthMm": r["width_mm"],
        "depthMm": r["depth_mm"],
        "fck": r["fck"],
        "fy": r["fy"],
        "barDia": r["bar_dia"],
        "pointLoads": loads.get("pointLoads", []),
        "udls": loads.get("udls", []),
        "uvl": loads.get("uvl"),
        "maxSf": r["max_sf"],
        "maxBm": r["max_bm"],
        "maxDef": r["max_def"],
        "astMm2": r["ast_mm2"],
        "status": r["status"],
        "isShared": bool(r.get("is_shared", 0)),
        "savedAt": r["created_at"],
    }


@app.route("/api/history", methods=["POST"])
@roles_required("admin", "engineer")
def save_history_item():
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "Untitled Beam").strip()
    is_shared = 1 if data.get("isShared") else 0
    try:
        result = server_beam_analysis(data)
    except (ValueError, TypeError, KeyError) as exc:
        return jsonify({"error": f"Invalid beam input: {exc}"}), 400
    loads_json = json.dumps({"pointLoads": result["pointLoads"], "udls": result["udls"], "uvl": result["uvl"]})
    now = datetime.now().strftime("%Y-%m-%d %H:%M")

    with get_db() as db:
        new_id = db.insert_returning_id(
            """
            INSERT INTO analyses
              (user_id, title, beam_type, span, width_mm, depth_mm, fck, fy, bar_dia,
               loads_json, ra, rb, ma, max_sf, max_bm, max_def, ast_mm2, status, is_shared, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                session["user_id"], title, result["beamType"], result["span"],
                result["widthMm"], result["depthMm"], result["fck"], result["fy"], result["barDia"],
                loads_json, result["ra"], result["rb"], result["ma"],
                result["maxSf"], result["maxBm"], result["maxDef"],
                result["astMm2"], result["status"], is_shared, now,
            ),
        )

    return jsonify({"id": new_id, "status": result["status"], "savedAt": now, "isShared": bool(is_shared)}), 201


@app.route("/api/history/<int:item_id>/share", methods=["POST"])
@roles_required("admin", "engineer")
def toggle_share_item(item_id):
    data = request.get_json(silent=True) or {}
    is_shared = 1 if data.get("isShared", True) else 0
    with get_db() as db:
        cur = db.execute(
            "UPDATE analyses SET is_shared = ? WHERE id = ? AND user_id = ?",
            (is_shared, item_id, session["user_id"]),
        )
    if cur.rowcount == 0:
        return jsonify({"error": "Analysis not found or not owned by you."}), 404
    return jsonify({"ok": True, "isShared": bool(is_shared)})


@app.route("/api/history/<int:item_id>", methods=["DELETE"])
@roles_required("admin", "engineer")
def delete_history_item(item_id):
    user = current_user()
    with get_db() as db:
        if user["role"] == "admin":
            cur = db.execute("DELETE FROM analyses WHERE id = ?", (item_id,))
        else:
            cur = db.execute("DELETE FROM analyses WHERE id = ? AND user_id = ?", (item_id, session["user_id"]))
    if cur.rowcount == 0:
        return jsonify({"error": "Analysis not found."}), 404
    return jsonify({"ok": True})


# ─── Routes: Team Collaboration & Admin Backup ──────────────────────────────
@app.route("/api/team/shared", methods=["GET"])
@login_required
def list_shared_analyses():
    with get_db() as db:
        rows = db.fetchall(
            """
            SELECT a.*, u.name AS owner_name
            FROM analyses a
            JOIN users u ON u.id = a.user_id
            WHERE a.is_shared = 1
            ORDER BY a.id DESC
            """
        )
    return jsonify({"items": [_format_analysis_row(r) for r in rows]})


@app.route("/api/team/users", methods=["GET"])
@roles_required("admin")
def list_team_users():
    with get_db() as db:
        rows = db.fetchall("SELECT id, name, org, email, role, auth_provider, created_at FROM users ORDER BY id ASC")
    return jsonify({"users": rows})


@app.route("/api/team/users/<int:target_id>/role", methods=["PUT"])
@roles_required("admin")
def update_user_role(target_id):
    data = request.get_json(silent=True) or {}
    new_role = (data.get("role") or "").strip().lower()
    if new_role not in ("admin", "engineer", "viewer"):
        return jsonify({"error": "Role must be admin, engineer, or viewer."}), 400
    with get_db() as db:
        target = db.fetchone("SELECT id, role FROM users WHERE id = ?", (target_id,))
        if not target:
            return jsonify({"error": "User not found."}), 404
        if target["role"] == "admin" and new_role != "admin":
            admins = db.fetchone("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'")
            if not admins or (admins["c"] or 0) <= 1:
                return jsonify({"error": "Cannot demote the last remaining admin."}), 400
        db.execute("UPDATE users SET role = ? WHERE id = ?", (new_role, target_id))
    return jsonify({"ok": True, "userId": target_id, "role": new_role})


@app.route("/api/admin/backup", methods=["GET"])
@roles_required("admin")
def download_backup():
    with get_db() as db:
        users = db.fetchall("SELECT id, name, org, email, role, auth_provider, created_at FROM users ORDER BY id ASC")
        analyses = db.fetchall("SELECT * FROM analyses ORDER BY id ASC")
        subscribers = db.fetchall("SELECT id, name, email, created_at FROM subscribers ORDER BY id ASC")
        snapshots = db.fetchall("SELECT id, user_id, panel, tool, created_at FROM tool_snapshots ORDER BY id ASC")
    payload = {
        "exportedAt": datetime.now().isoformat(),
        "databaseEngine": "postgresql" if USE_POSTGRES else "sqlite",
        "usersCount": len(users),
        "analysesCount": len(analyses),
        "subscribersCount": len(subscribers),
        "snapshotsCount": len(snapshots),
        "users": users,
        "analyses": analyses,
        "subscribers": subscribers,
    }
    filename = f"beamlab_backup_{datetime.now().strftime('%Y%m%d_%H%M')}.json"
    return Response(
        json.dumps(payload, indent=2),
        mimetype="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ─── Routes: Newsletter Subscribers & Cloud-Synced Tool Snapshots ──────────
@app.route("/api/subscribe", methods=["POST"])
@rate_limit(max_calls=8, window_sec=60)
def subscribe_updates():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()[:100]
    email = (data.get("email") or "").strip().lower()[:180]
    if not email or "@" not in email or "." not in email.split("@")[-1]:
        return jsonify({"error": "Please enter a valid email address."}), 400
    now = datetime.now().strftime("%Y-%m-%d %H:%M")
    try:
        with get_db() as db:
            db.execute(
                "INSERT INTO subscribers (name, email, created_at) VALUES (?, ?, ?)",
                (name, email, now),
            )
        return jsonify({"status": "subscribed", "message": "Thanks! You are subscribed for updates."}), 201
    except Exception:
        return jsonify({"status": "exists", "message": "You are already on our updates list!"}), 200


@app.route("/api/admin/subscribers", methods=["GET"])
@roles_required("admin")
def admin_subscribers():
    with get_db() as db:
        rows = db.fetchall("SELECT id, name, email, created_at FROM subscribers ORDER BY id DESC")
    return jsonify({"count": len(rows), "subscribers": rows})


@app.route("/api/snapshots", methods=["GET"])
@login_required
def list_snapshots():
    user = current_user()
    with get_db() as db:
        rows = db.fetchall(
            "SELECT id, panel, tool, vals_json, created_at FROM tool_snapshots WHERE user_id = ? ORDER BY id DESC LIMIT 30",
            (user["id"],),
        )
    items = []
    for r in rows:
        try:
            vals = json.loads(r["vals_json"])
        except Exception:
            vals = {}
        items.append({"id": r["id"], "panel": r["panel"], "tool": r["tool"], "ts": r["created_at"], "vals": vals})
    return jsonify({"snapshots": items})


@app.route("/api/snapshots", methods=["POST"])
@login_required
def create_snapshot():
    user = current_user()
    if user.get("role") == "viewer":
        return jsonify({"error": "Demo account is read-only; saved locally in your browser."}), 403
    data = request.get_json(silent=True) or {}
    panel = (data.get("panel") or "").strip()[:60]
    tool = (data.get("tool") or panel.upper()).strip()[:80]
    vals = data.get("vals")
    if not panel or not isinstance(vals, dict):
        return jsonify({"error": "Invalid snapshot payload."}), 400
    vals_json = json.dumps(vals)
    if len(vals_json) > 50000:
        return jsonify({"error": "Snapshot data too large."}), 400
    now = datetime.now().strftime("%Y-%m-%d %H:%M")
    with get_db() as db:
        snap_id = db.insert_returning_id(
            "INSERT INTO tool_snapshots (user_id, panel, tool, vals_json, created_at) VALUES (?, ?, ?, ?, ?)",
            (user["id"], panel, tool, vals_json, now),
        )
    return jsonify({"id": snap_id, "panel": panel, "tool": tool, "ts": now, "vals": vals}), 201


@app.route("/api/snapshots/<int:snap_id>", methods=["DELETE"])
@login_required
def delete_snapshot(snap_id):
    user = current_user()
    with get_db() as db:
        db.execute("DELETE FROM tool_snapshots WHERE id = ? AND user_id = ?", (snap_id, user["id"]))
    return jsonify({"status": "deleted"})


@app.route("/api/snapshots", methods=["DELETE"])
@login_required
def clear_snapshots():
    user = current_user()
    with get_db() as db:
        db.execute("DELETE FROM tool_snapshots WHERE user_id = ?", (user["id"],))
    return jsonify({"status": "cleared"})


@app.route("/admin")
def admin_dashboard_page():
    user = current_user()
    # Auto-promote matching ADMIN_EMAIL if user registered before env var was added
    if user and ADMIN_EMAIL and (user.get("email") or "").strip().lower() == ADMIN_EMAIL.strip().lower() and user.get("role") != "admin":
        with get_db() as db:
            db.execute("UPDATE users SET role = 'admin' WHERE id = ?", (user["id"],))
        user["role"] = "admin"
    if not user:
        return (
            """<!DOCTYPE html><html><head><meta charset="utf-8"><title>Admin Sign In — BeamLab Pro</title>
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1220;color:#e2e8f0;font-family:Inter,system-ui,sans-serif;padding:20px}
            .card{max-width:440px;width:100%;background:#111c30;border:1px solid #1e293b;border-radius:16px;padding:32px;text-align:center}
            a{display:inline-block;margin-top:16px;padding:10px 20px;border-radius:10px;background:#0284c7;color:#fff;text-decoration:none;font-weight:700;font-size:14px}</style></head>
            <body><div class="card"><h1 style="margin:0 0 8px;color:#38bdf8;font-size:22px">Admin Login Required</h1>
            <p style="font-size:14px;color:#94a3b8;line-height:1.6">Sign in to BeamLab Pro with your admin account first, then open <b>/admin</b> again.</p>
            <a href="/">Go to Login →</a></div></body></html>""",
            401,
        )
    if user.get("role") != "admin":
        return (
            f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Admin Access Restricted — BeamLab Pro</title>
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <style>body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1220;color:#e2e8f0;font-family:Inter,system-ui,sans-serif;padding:20px}}
            .card{{max-width:480px;width:100%;background:#111c30;border:1px solid #1e293b;border-radius:16px;padding:32px;text-align:center}}
            code{{background:#0f172a;padding:2px 6px;border-radius:6px;color:#38bdf8}}
            a{{display:inline-block;margin-top:16px;padding:10px 20px;border-radius:10px;background:#0284c7;color:#fff;text-decoration:none;font-weight:700;font-size:14px}}</style></head>
            <body><div class="card"><h1 style="margin:0 0 8px;color:#f59e0b;font-size:22px">Admin Access Restricted</h1>
            <p style="font-size:14px;color:#94a3b8;line-height:1.6">Signed in as <b>{html.escape(str(user.get('email','')))}</b> (role: <code>{html.escape(str(user.get('role','')))}</code>).<br><br>
            Set <code>ADMIN_EMAIL={html.escape(str(user.get('email','')))}</code> in Render Environment Variables and redeploy—then refresh <b>/admin</b>.</p>
            <a href="/">Back to Workbench</a></div></body></html>""",
            403,
        )
    return render_template("admin.html")


@app.route("/api/admin/overview", methods=["GET"])
@roles_required("admin")
def admin_overview():
    today = datetime.now().strftime("%Y-%m-%d")
    with get_db() as db:
        total_visits = (db.fetchone("SELECT COUNT(*) AS c FROM page_visits") or {}).get("c", 0)
        today_visits = (db.fetchone("SELECT COUNT(*) AS c FROM page_visits WHERE visit_day = ?", (today,)) or {}).get("c", 0)
        unique_all = (db.fetchone("SELECT COUNT(DISTINCT visitor_hash) AS c FROM page_visits") or {}).get("c", 0)
        unique_today = (db.fetchone("SELECT COUNT(DISTINCT visitor_hash) AS c FROM page_visits WHERE visit_day = ?", (today,)) or {}).get("c", 0)
        total_logins = (db.fetchone("SELECT COUNT(*) AS c FROM login_events") or {}).get("c", 0)
        today_logins = (db.fetchone("SELECT COUNT(*) AS c FROM login_events WHERE login_day = ?", (today,)) or {}).get("c", 0)
        total_users = (db.fetchone("SELECT COUNT(*) AS c FROM users") or {}).get("c", 0)
        total_analyses = (db.fetchone("SELECT COUNT(*) AS c FROM analyses") or {}).get("c", 0)
        total_snapshots = (db.fetchone("SELECT COUNT(*) AS c FROM tool_snapshots") or {}).get("c", 0)
        total_subs = (db.fetchone("SELECT COUNT(*) AS c FROM subscribers") or {}).get("c", 0)

        top_pages = db.fetchall(
            "SELECT path, COUNT(*) AS count FROM page_visits GROUP BY path ORDER BY count DESC LIMIT 8"
        )
        users = db.fetchall(
            "SELECT id, name, org, email, role, auth_provider, created_at FROM users ORDER BY id DESC"
        )
        recent_logins = db.fetchall(
            "SELECT id, email, provider, logged_at FROM login_events ORDER BY id DESC LIMIT 30"
        )
        subscribers = db.fetchall(
            "SELECT id, name, email, created_at FROM subscribers ORDER BY id DESC"
        )
        recent_analyses = db.fetchall(
            "SELECT a.id, a.title, a.beam_type, a.span, a.status, a.created_at, u.email AS owner_email "
            "FROM analyses a LEFT JOIN users u ON a.user_id = u.id ORDER BY a.id DESC LIMIT 20"
        )

        # Last 7 days series
        from datetime import timedelta
        daily = []
        for offset in range(6, -1, -1):
            d = (datetime.now() - timedelta(days=offset)).strftime("%Y-%m-%d")
            vc = (db.fetchone("SELECT COUNT(*) AS c FROM page_visits WHERE visit_day = ?", (d,)) or {}).get("c", 0)
            lc = (db.fetchone("SELECT COUNT(*) AS c FROM login_events WHERE login_day = ?", (d,)) or {}).get("c", 0)
            daily.append({"day": d, "visits": vc, "logins": lc})

    return jsonify({
        "databaseEngine": "postgresql" if USE_POSTGRES else "sqlite",
        "kpi": {
            "totalVisits": total_visits,
            "todayVisits": today_visits,
            "uniqueVisitorsAll": unique_all,
            "uniqueVisitorsToday": unique_today,
            "totalLogins": total_logins,
            "loginsToday": today_logins,
            "totalUsers": total_users,
            "totalAnalyses": total_analyses,
            "totalSnapshots": total_snapshots,
            "totalSubscribers": total_subs,
        },
        "daily": daily,
        "topPages": top_pages,
        "users": users,
        "recentLogins": recent_logins,
        "subscribers": subscribers,
        "recentAnalyses": recent_analyses,
    })


# ─── Route: AI Photo-to-Solution Solver (Gemini Vision via stdlib) ──────────
def _clean_ai_math(text):
    """Convert any stray LaTeX returned by Gemini into clean, readable Unicode math."""
    import re
    t = (text or "").replace("$$", "").replace("$", "").replace("\r\n", "\n")
    t = re.sub(r"\*\*(.+?)\*\*", r"\1", t)
    t = re.sub(r"^#{1,4}\s*", "", t, flags=re.M)
    t = re.sub(r"\\(?:left|right|Big|big|displaystyle)\s*", "", t)
    t = re.sub(r"\\(?:text|mathrm|mathbf|textit)\{([^{}]*)\}", r"\1", t)
    # Simplify subscripts FIRST so nested {u,lim} doesn't block \frac matching
    for _ in range(3):
        nt = re.sub(r"_\{([^{}]*)\}", r"_\1", t)
        if nt == t:
            break
        t = nt
    for _ in range(4):
        nt = re.sub(r"\\d?frac\{([^{}]*)\}\{([^{}]*)\}", r"(\1) / (\2)", t)
        if nt == t:
            break
        t = nt
    for _ in range(2):
        nt = re.sub(r"\\sqrt\{([^{}]*)\}", r"√(\1)", t)
        if nt == t:
            break
        t = nt
    repl = [
        ("\\times", "×"), ("\\cdot", "·"), ("\\div", "÷"),
        ("\\pm", "±"), ("\\le", "≤"), ("\\leq", "≤"),
        ("\\ge", "≥"), ("\\geq", "≥"), ("\\approx", "≈"),
        ("\\neq", "≠"), ("\\pi", "π"), ("\\phi", "φ"),
        ("\\tau", "τ"), ("\\sigma", "σ"), ("\\alpha", "α"),
        ("\\beta", "β"), ("\\gamma", "γ"), ("\\delta", "δ"),
        ("\\Delta", "Δ"), ("\\Sigma", "Σ"), ("\\lambda", "λ"),
        ("\\mu", "μ"), ("\\Rightarrow", "→"), ("\\rightarrow", "→"),
        ("\\to", "→"), ("^{2}", "²"), ("^{3}", "³"), ("^2", "²"), ("^3", "³"),
    ]
    for a, b in repl:
        t = t.replace(a, b)
    t = re.sub(r"\n{3,}", "\n\n", t)
    lines = [re.sub(r"\s{2,}", " ", ln).strip() for ln in t.split("\n")]
    return "\n".join(lines).strip()


_DEMO_AI_COUNTS = defaultdict(int)


@app.route("/api/ai/solve-photo", methods=["POST"])
@rate_limit(max_calls=8, window_sec=300)
def ai_solve_photo():
    _u = current_user()
    _is_demo_or_guest = (not _u) or ((_u.get("email") or "").strip().lower() == "demo@beamlab.edu")
    if _is_demo_or_guest:
        _used = int(session.get("demo_ai_used", 0) or 0)
        if _used >= 2:
            return jsonify({
                "error": "Free preview limit (2 problems) reached. Please sign up or log in with your email or Google to continue using Photo to Solution.",
                "requiresLogin": True,
                "demoRemaining": 0,
            }), 401
    import base64
    import urllib.request
    import urllib.error

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return jsonify({
            "error": "AI Photo Solver is not configured yet. Add GEMINI_API_KEY in Render Environment Variables (free key from Google AI Studio) and redeploy."
        }), 503

    model = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    subject = (request.form.get("subject") or "Auto-Detect").strip()[:60]
    hint = (request.form.get("hint") or "").strip()[:500]
    file = request.files.get("image")

    if not file and not hint:
        return jsonify({"error": "Please upload a clear problem photo or type your question."}), 400

    parts = []
    prompt = (
        "You are a Civil Engineering professor writing a complete, crystal-clear, university exam answer sheet. "
        f"Subject/Code focus: {subject}. "
        "Solve the problem in the attached image/text with 100% mathematical accuracy using Indian Standards "
        "(IS 456:2000, IS 800:2007, IS 1893:2016, IS 875, IS 10262:2019, IS 6403, IRC:73) wherever applicable. "
        "CRITICAL FORMATTING RULES (STRICT):\n"
        "- NEVER use LaTeX or dollar signs! Do NOT write $, $$, \\frac, \\times, \\left, \\right, \\sqrt, \\text, \\cdot, or curly braces {}.\n"
        "- Do NOT use markdown #, **, or code fences.\n"
        "- Write clean, easy-to-read textbook math using plain Unicode symbols: ×, ÷, √, ≤, ≥, ≈, ², ³, π, φ, τ, σ, Δ, α, →.\n"
        "- Write fractions clearly like:  xu,lim / d = 700 / (1100 + 0.87 × fy)  and  Mu,lim = 0.36 × fck × b × xu,lim × (d − 0.42 × xu,lim).\n"
        "- Put every calculation step and substitution on its own separate line.\n\n"
        "Use EXACTLY these 6 numbered sections:\n"
        "1. GIVEN DATA (symbols & units)\n"
        "2. ASSUMPTIONS & CODE BASIS\n"
        "3. FORMULAE USED\n"
        "4. STEP-BY-STEP SOLUTION (every substitution & intermediate value on its own line)\n"
        "5. DESIGN CHECKS (Pass/Fail where applicable)\n"
        "6. FINAL ANSWER (short clear summary)\n"
        "If any number in the photo is blurry or missing, clearly state the reasonable assumed value."
    )
    if hint:
        prompt += f"\nStudent note/question: {hint}"
    parts.append({"text": prompt})

    if file:
        mime = (file.mimetype or "image/jpeg").lower()
        if mime not in ("image/jpeg", "image/jpg", "image/png", "image/webp"):
            return jsonify({"error": "Only JPG, PNG, or WEBP images are supported."}), 400
        if mime == "image/jpg":
            mime = "image/jpeg"
        raw = file.read()
        if not raw:
            return jsonify({"error": "Uploaded image file is empty. Please choose a valid photo."}), 400
        if len(raw) > 5 * 1024 * 1024:
            return jsonify({"error": "Image must be under 5 MB."}), 400
        parts.append({
            "inline_data": {
                "mime_type": mime,
                "data": base64.b64encode(raw).decode("ascii"),
            }
        })

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = json.dumps({
        "contents": [{"parts": parts}],
        "generationConfig": {"temperature": 0.15, "maxOutputTokens": 2048},
    }).encode("utf-8")

    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        cands = data.get("candidates") or []
        text = ""
        if cands:
            for p in (cands[0].get("content") or {}).get("parts") or []:
                text += p.get("text", "")
        if not text.strip():
            return jsonify({"error": "Could not extract a solution. Try a clearer, well-lit photo."}), 502
        if _is_demo_or_guest:
            _new_used = max(_DEMO_AI_COUNTS[_client_ip], int(session.get("demo_ai_used", 0) or 0)) + 1
            _DEMO_AI_COUNTS[_client_ip] = _new_used
            session["demo_ai_used"] = _new_used
            return jsonify({"solution": _clean_ai_math(text), "model": model, "demoRemaining": max(0, 2 - _new_used)})
        return jsonify({"solution": _clean_ai_math(text), "model": model})
    except urllib.error.HTTPError as e:
        return jsonify({"error": f"AI service returned HTTP {e.code}. Check GEMINI_API_KEY / quota in Render."}), 502
    except Exception:
        return jsonify({"error": "Network timeout while contacting AI solver. Please try again."}), 502




@app.route("/api/ai/viva", methods=["POST"])
@login_required
@rate_limit(max_calls=8, window_sec=300)
def ai_viva_quiz():
    import urllib.request
    import urllib.error

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return jsonify({"error": "GEMINI_API_KEY not configured on server."}), 503

    model = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    data = request.get_json(silent=True) or {}
    subject = (data.get("subject") or "RCC Design (IS 456:2000)").strip()[:80]
    mode = (data.get("mode") or "viva").strip().lower()
    level = (data.get("level") or "B.Tech Semester").strip()[:40]

    if mode == "mcq":
        task = (
            f"Generate 10 high-yield multiple-choice questions (MCQs) on {subject} for {level} / GATE Civil students "
            "referencing Indian Standards (IS 456, IS 800, IS 1893, IS 10262, IS 6403, IRC:73) where relevant. "
            "For each question list options A), B), C), D), then Answer: X, then a 1-line Explanation."
        )
    else:
        task = (
            f"Generate 5 crisp university oral viva questions and exam-ready answers on {subject} for {level} Civil students "
            "referencing relevant IS/IRC code clauses."
        )

    prompt = (
        task + "\n\nSTRICT FORMATTING: Plain readable text only. NO LaTeX ($, \\frac, \\times), NO markdown (** or #). "
        "Use clean Unicode symbols (×, ÷, √, ≤, ≥, ², ³, φ, τ, σ) and keep each item clearly numbered and spaced."
    )
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.35, "maxOutputTokens": 2048},
    }).encode("utf-8")
    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=35) as resp:
            out = json.loads(resp.read().decode("utf-8"))
        cands = out.get("candidates") or []
        text = "".join(p.get("text", "") for p in ((cands[0].get("content") or {}).get("parts") or [])) if cands else ""
        if not text.strip():
            return jsonify({"error": "Empty AI response. Please try again."}), 502
        return jsonify({"content": _clean_ai_math(text), "model": model})
    except urllib.error.HTTPError as e:
        return jsonify({"error": f"AI service returned HTTP {e.code}."}), 502
    except Exception:
        return jsonify({"error": "Network timeout while contacting AI quiz generator."}), 502


@app.route("/api/feedback", methods=["POST"])
@rate_limit(max_calls=10, window_sec=300)
def submit_feedback():
    data = request.get_json(silent=True) or {}
    message = (data.get("message") or "").strip()[:1500]
    tool_name = (data.get("tool") or "").strip()[:80]
    category = (data.get("category") or "Bug / Wrong Answer").strip()[:40]
    email = (data.get("email") or "").strip().lower()[:120]
    if len(message) < 5:
        return jsonify({"error": "Please write at least a short description (5+ characters)."}), 400
    ts = datetime.now().strftime("%Y-%m-%d %H:%M")
    with get_db() as db:
        db.execute(
            "INSERT INTO feedback (tool_name, category, message, email, created_at) VALUES (?, ?, ?, ?, ?)",
            (tool_name, category, message, email, ts),
        )
    return jsonify({"ok": True, "message": "Thank you! Your feedback has been saved."}), 201


@app.route("/api/admin/feedback", methods=["GET"])
@roles_required("admin")
def admin_list_feedback():
    with get_db() as db:
        rows = db.execute("SELECT id, tool_name, category, message, email, created_at FROM feedback ORDER BY id DESC LIMIT 100").fetchall()
    return jsonify({"feedback": [dict(r) for r in rows]})


@app.route("/manifest.json")
def pwa_manifest():
    return send_from_directory(os.path.join(BASE_DIR, "static"), "manifest.json", mimetype="application/manifest+json")


@app.route("/sw.js")
def pwa_sw():
    return send_from_directory(os.path.join(BASE_DIR, "static"), "sw.js", mimetype="application/javascript")


@app.errorhandler(404)
def handle_404(err):
    if request.path.startswith("/api/"):
        return jsonify({"error": "API endpoint not found."}), 404
    return render_template("404.html"), 404


@app.errorhandler(500)
def handle_500(err):
    if request.path.startswith("/api/"):
        return jsonify({"error": "Internal server error."}), 500
    return render_template("500.html"), 500


init_db()
run_auto_sqlite_backup()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=os.environ.get("FLASK_ENV") == "development")
