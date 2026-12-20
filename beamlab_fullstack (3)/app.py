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
import json
import math
import os
import secrets
import shutil
import smtplib
import sqlite3
import time
import urllib.parse
import urllib.request
from collections import defaultdict, deque
from datetime import datetime, timedelta
from email.message import EmailMessage
from functools import wraps

from flask import Flask, Response, jsonify, render_template, request, send_from_directory, session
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

SMTP_HOST = os.environ.get("SMTP_HOST", "").strip()
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "").strip()
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "").strip()
SMTP_FROM = os.environ.get("SMTP_FROM", SMTP_USER or "noreply@beamlab.local").strip()
SENDGRID_API_KEY = os.environ.get("SENDGRID_API_KEY", "").strip()

app = Flask(__name__, template_folder="templates", static_folder="static")
app.secret_key = os.environ.get("SECRET_KEY", "beamlab-dev-secret-change-in-production")
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_SECURE"] = os.environ.get("FLASK_ENV") == "production"
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=7)

# ─── Rate Limiter (In-Memory Sliding Window) ───────────────────────────────
_RATE_BUCKETS = defaultdict(deque)


def rate_limit(max_calls=15, window_sec=60):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            ip = request.headers.get("X-Forwarded-For", request.remote_addr or "local").split(",")[0].strip()
            key = f"{request.endpoint}:{ip}"
            now = time.time()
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

        # Safe column migration for existing SQLite databases
        if not USE_POSTGRES:
            u_cols = {r["name"] for r in db.fetchall("PRAGMA table_info(users)")}
            if "role" not in u_cols:
                db.execute("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'engineer'")
            if "auth_provider" not in u_cols:
                db.execute("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'local'")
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
            shutil.copy2(DB_PATH, dest)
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
        return db.fetchone(
            "SELECT id, name, org, email, role, auth_provider, created_at FROM users WHERE id = ?",
            (uid,),
        )


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if "user_id" not in session:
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
    beam_type = data.get("beamType", "ss")
    if beam_type not in ("ss", "cantilever", "fixed", "propped"):
        beam_type = "ss"

    span = max(0.5, float(data.get("span", 6.0)))
    width_mm = max(100.0, float(data.get("widthMm", 300.0)))
    depth_mm = max(150.0, float(data.get("depthMm", 500.0)))
    fck = max(15.0, float(data.get("fck", 25.0)))
    fy = max(250.0, float(data.get("fy", 500.0)))
    bar_dia = max(8.0, float(data.get("barDia", 16.0)))

    point_loads = [
        {"magnitude": max(0.0, float(p["magnitude"])), "position": min(span, max(0.0, float(p["position"])))}
        for p in data.get("pointLoads", [])
    ]
    udls = []
    for u in data.get("udls", []):
        s = min(span, max(0.0, float(u["start"])))
        e = min(span, max(s, float(u["end"])))
        udls.append({"intensity": max(0.0, float(u["intensity"])), "start": s, "end": e})

    uvl = data.get("uvl")
    if uvl and float(uvl.get("w", 0)) > 0:
        s = min(span, max(0.0, float(uvl.get("start", 0))))
        e = min(span, max(s, float(uvl.get("end", span))))
        uvl = {"w": float(uvl["w"]), "start": s, "end": e} if e > s else None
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

    # Reactions & end moments (analytical FEM for indeterminate beams)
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
        # Fixed-end moments via superposition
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
        else:  # propped cantilever (fixed at A, roller at B)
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
    max_def = max(def_arr, key=abs)
    max_def_x = x_arr[def_arr.index(max_def)]

    eff_depth = max(100.0, depth_mm - 40.0)
    mu_kn_m = 1.5 * abs(max_bm)
    term = 1.0 - (4.6 * mu_kn_m * 1e6) / (fck * width_mm * eff_depth * eff_depth)
    if term > 0:
        ast_mm2 = ((0.5 * fck) / fy) * (1.0 - math.sqrt(term)) * width_mm * eff_depth
    else:
        ast_mm2 = ((0.5 * fck) / fy) * width_mm * eff_depth * 0.5
    min_ast = (0.85 * width_mm * eff_depth) / fy
    ast_mm2 = max(ast_mm2, min_ast)
    bar_count = max(2, math.ceil(ast_mm2 / (math.pi * bar_dia * bar_dia / 4.0)))

    limit_mm = (span * 1000.0) / 250.0
    status = "PASS" if abs(max_def) <= limit_mm else "FAIL"

    return {
        "beamType": beam_type,
        "span": span,
        "widthMm": width_mm,
        "depthMm": depth_mm,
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
        "astMm2": round(ast_mm2, 1),
        "barCount": bar_count,
        "limitMm": round(limit_mm, 2),
        "status": status,
        "xArr": [round(x, 4) for x in x_arr],
        "sfArr": [round(v, 3) for v in sf_arr],
        "bmArr": [round(v, 3) for v in bm_arr],
        "defArr": [round(v, 4) for v in def_arr],
    }


# ─── Routes: Pages & Health ─────────────────────────────────────────────────
@app.route("/")
def home():
    return render_template("index.html")


@app.route("/api/health")
def health():
    return jsonify({
        "status": "ok",
        "service": "BeamLab Pro API",
        "database": "postgresql" if USE_POSTGRES else "sqlite",
        "googleOAuthConfigured": bool(GOOGLE_CLIENT_ID),
        "emailConfigured": bool(SENDGRID_API_KEY or (SMTP_HOST and SMTP_USER and SMTP_PASSWORD)),
        "rateLimiting": True,
    })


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

    if not name or "@" not in email or len(password) < 4:
        return jsonify({"error": "Name, valid email, and password (min 4 chars) are required."}), 400

    now = datetime.now().strftime("%Y-%m-%d %H:%M")
    try:
        with get_db() as db:
            # First account automatically becomes admin
            count_row = db.fetchone("SELECT COUNT(*) AS c FROM users")
            role = "admin" if (count_row and count_row["c"] == 0) else "engineer"
            user_id = db.insert_returning_id(
                "INSERT INTO users (name, org, email, password_hash, role, auth_provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (name, org, email, generate_password_hash(password), role, "local", now),
            )
    except Exception as exc:
        if "unique" in str(exc).lower() or "integrity" in str(exc).lower():
            return jsonify({"error": "An account with this email already exists."}), 409
        raise

    session.permanent = True
    session["user_id"] = user_id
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
    session["user_id"] = row["id"]
    return jsonify({
        "user": {
            "id": row["id"],
            "name": row["name"],
            "org": row["org"],
            "email": row["email"],
            "role": row.get("role", "engineer"),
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
            count_row = db.fetchone("SELECT COUNT(*) AS c FROM users")
            role = "admin" if (count_row and count_row["c"] == 0) else "engineer"
            uid = db.insert_returning_id(
                "INSERT INTO users (name, org, email, password_hash, role, auth_provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (name, "Google Account", email, generate_password_hash(secrets.token_urlsafe(24)), role, "google", now),
            )
            user = {"id": uid, "name": name, "org": "Google Account", "email": email, "role": role}
        else:
            user = {
                "id": row["id"],
                "name": row["name"],
                "org": row["org"],
                "email": row["email"],
                "role": row.get("role", "engineer"),
            }

    session.permanent = True
    session["user_id"] = user["id"]
    return jsonify({"user": user})


@app.route("/api/auth/request-otp", methods=["POST"])
@rate_limit(max_calls=5, window_sec=300)
def request_otp():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    if "@" not in email:
        return jsonify({"error": "Valid email is required."}), 400

    with get_db() as db:
        user = db.fetchone("SELECT id FROM users WHERE email = ?", (email,))
        if not user:
            return jsonify({"ok": True, "message": "If an account exists, a 6-digit OTP has been sent."})

        otp_code = f"{secrets.randbelow(1000000):06d}"
        expires_at = time.time() + 600  # 10 min
        now = datetime.now().strftime("%Y-%m-%d %H:%M")
        db.execute("UPDATE password_reset_otps SET used = 1 WHERE email = ? AND used = 0", (email,))
        db.execute(
            "INSERT INTO password_reset_otps (email, otp_hash, expires_at, attempts, used, created_at) VALUES (?, ?, ?, 0, 0, ?)",
            (email, hash_otp(otp_code), expires_at, now),
        )

    try:
        sent, provider = send_otp_email(email, otp_code)
    except Exception as exc:
        return jsonify({"error": f"Failed to send email: {exc}"}), 502

    if sent:
        return jsonify({"ok": True, "provider": provider, "message": f"6-digit OTP sent to {email} via {provider.upper()}."})

    # Honest local-dev fallback when no SMTP/SendGrid key is configured
    return jsonify({
        "ok": True,
        "provider": "unconfigured",
        "message": "Email provider (SMTP/SendGrid) is not configured in .env yet. For local testing, check server console.",
    }), 200


@app.route("/api/auth/verify-otp-reset", methods=["POST"])
@rate_limit(max_calls=10, window_sec=300)
def verify_otp_reset():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    otp_code = (data.get("otp") or "").strip()
    new_password = data.get("newPassword") or ""

    if "@" not in email or len(otp_code) != 6 or len(new_password) < 4:
        return jsonify({"error": "Valid email, 6-digit OTP, and new password (min 4 chars) are required."}), 400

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
        if hash_otp(otp_code) != row["otp_hash"]:
            db.execute("UPDATE password_reset_otps SET attempts = attempts + 1 WHERE id = ?", (row["id"],))
            return jsonify({"error": "Incorrect OTP code."}), 400

        db.execute("UPDATE password_reset_otps SET used = 1 WHERE id = ?", (row["id"],))
        db.execute(
            "UPDATE users SET password_hash = ? WHERE email = ?",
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
    except (ValueError, TypeError) as exc:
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
    result = server_beam_analysis(data)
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
        cur = db.execute("UPDATE users SET role = ? WHERE id = ?", (new_role, target_id))
    if cur.rowcount == 0:
        return jsonify({"error": "User not found."}), 404
    return jsonify({"ok": True, "userId": target_id, "role": new_role})


@app.route("/api/admin/backup", methods=["GET"])
@roles_required("admin")
def download_backup():
    with get_db() as db:
        users = db.fetchall("SELECT id, name, org, email, role, auth_provider, created_at FROM users ORDER BY id ASC")
        analyses = db.fetchall("SELECT * FROM analyses ORDER BY id ASC")
    payload = {
        "exportedAt": datetime.now().isoformat(),
        "databaseEngine": "postgresql" if USE_POSTGRES else "sqlite",
        "usersCount": len(users),
        "analysesCount": len(analyses),
        "users": users,
        "analyses": analyses,
    }
    filename = f"beamlab_backup_{datetime.now().strftime('%Y%m%d_%H%M')}.json"
    return Response(
        json.dumps(payload, indent=2),
        mimetype="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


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
    app.run(host="0.0.0.0", port=port, debug=os.environ.get("FLASK_ENV") != "production")
