"""SQLite persistence and realistic engineering demo seeding for Relay."""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Iterator, List, Optional

from backend.config import (
    DB_PATH,
    DEFAULT_ADMIN_EMAIL,
    DEFAULT_FAILOVER_CHAIN,
    HINDSIGHT_CLOUD_API_URL,
    HINDSIGHT_LOCAL_API_URL,
    PROVIDERS,
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(str(DB_PATH), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                user_id TEXT,
                name TEXT NOT NULL,
                bank_id TEXT NOT NULL UNIQUE,
                description TEXT NOT NULL,
                tech_stack_json TEXT NOT NULL,
                progress_pct INTEGER NOT NULL DEFAULT 0,
                tasks_json TEXT NOT NULL DEFAULT '[]',
                error_logs_json TEXT NOT NULL DEFAULT '[]',
                interaction_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                is_admin INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS password_resets (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL,
                code_hash TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS user_settings (
                user_id TEXT NOT NULL,
                key TEXT NOT NULL,
                value TEXT NOT NULL,
                PRIMARY KEY (user_id, key)
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                provider TEXT,
                model TEXT,
                use_memory INTEGER NOT NULL DEFAULT 1,
                recalled_memories_json TEXT NOT NULL DEFAULT '[]',
                failover_info_json TEXT,
                distilled_outcome_json TEXT,
                attachments_json TEXT NOT NULL DEFAULT '[]',
                redactions_count INTEGER NOT NULL DEFAULT 0,
                latency_ms INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS memory_mirror (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                bank_id TEXT NOT NULL,
                memory_type TEXT NOT NULL,
                content TEXT NOT NULL,
                context TEXT,
                tags_json TEXT NOT NULL DEFAULT '[]',
                distilled_json TEXT,
                hindsight_synced INTEGER NOT NULL DEFAULT 0,
                redactions_count INTEGER NOT NULL DEFAULT 0,
                interaction_number INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )
        cols = [r["name"] for r in conn.execute("PRAGMA table_info(projects)").fetchall()]
        if "user_id" not in cols:
            conn.execute("ALTER TABLE projects ADD COLUMN user_id TEXT")
        ucols = [r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()]
        if "is_admin" not in ucols:
            conn.execute("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0")
        mcols = [r["name"] for r in conn.execute("PRAGMA table_info(messages)").fetchall()]
        if "attachments_json" not in mcols:
            conn.execute("ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'")
        if DEFAULT_ADMIN_EMAIL:
            conn.execute("UPDATE users SET is_admin = 1 WHERE lower(email) = lower(?)", (DEFAULT_ADMIN_EMAIL,))
        conn.execute("CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_resets_email ON password_resets(email, created_at)")

    _seed_defaults_if_empty()


def _seed_defaults_if_empty() -> None:
    with get_conn() as conn:
        existing_settings = conn.execute("SELECT COUNT(*) FROM settings").fetchone()[0]
        if existing_settings == 0:
            env_base = os.getenv("HINDSIGHT_BASE_URL", HINDSIGHT_LOCAL_API_URL).strip()
            env_key = os.getenv("HINDSIGHT_API_KEY", "").strip()
            mode = "cloud" if "hindsight.ai" in env_base else "docker"
            defaults = {
                "hindsight_mode": mode,
                "hindsight_base_url": env_base or (HINDSIGHT_CLOUD_API_URL if mode == "cloud" else HINDSIGHT_LOCAL_API_URL),
                "hindsight_api_key": env_key,
                "failover_chain": json.dumps(DEFAULT_FAILOVER_CHAIN),
                "band_ai_enabled": "false",
                "provider_keys_json": json.dumps({}),
                "provider_models_json": json.dumps({k: v.default_model for k, v in PROVIDERS.items()}),
            }
            for k, v in defaults.items():
                conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))


def get_user_by_email(email: str) -> Optional[Dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (email.lower().strip(),)).fetchone()
    return dict(row) if row else None


def create_user(email: str, name: str, password_hash: str, is_admin: bool = False) -> Dict[str, Any]:
    uid = f"usr-{uuid.uuid4().hex[:10]}"
    now = utc_now_iso()
    norm_email = email.lower().strip()
    clean_name = name.strip()
    admin_flag = 1 if (is_admin or (DEFAULT_ADMIN_EMAIL and norm_email == DEFAULT_ADMIN_EMAIL)) else 0
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO users (id, email, name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (uid, norm_email, clean_name, password_hash, admin_flag, now),
        )
        seed_user_workspace(conn, uid)
    return {"id": uid, "email": norm_email, "name": clean_name, "is_admin": bool(admin_flag), "created_at": now}


def create_session_row(token: str, user_id: str, expires_at: str) -> None:
    now = utc_now_iso()
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
            (token, user_id, expires_at, now),
        )


def get_session_user(token: str) -> Optional[Dict[str, Any]]:
    now = utc_now_iso()
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT u.id, u.email, u.name, u.is_admin, u.created_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ? AND s.expires_at > ?
            """,
            (token, now),
        ).fetchone()
    if not row:
        return None
    d = dict(row)
    d["is_admin"] = bool(d.get("is_admin")) or (
        bool(DEFAULT_ADMIN_EMAIL) and d["email"].lower() == DEFAULT_ADMIN_EMAIL
    )
    return d


def delete_session_row(token: str) -> None:
    with get_conn() as conn:
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))


def seed_user_workspace(conn: sqlite3.Connection, user_id: str) -> None:
    existing = conn.execute("SELECT COUNT(*) FROM projects WHERE user_id = ?", (user_id,)).fetchone()[0]
    if existing > 0:
        return
    tag = user_id.replace("usr-", "")[:8] or uuid.uuid4().hex[:8]
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO projects (
            id, user_id, name, bank_id, description, tech_stack_json,
            progress_pct, tasks_json, error_logs_json, interaction_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            f"ws-{tag}",
            user_id,
            "My Workspace",
            f"relay-ws-{tag}",
            "Personal AI coding workspace with persistent Hindsight memory.",
            "[]",
            0,
            "[]",
            "[]",
            0,
            now,
        ),
    )


def list_all_users_admin() -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT u.id, u.email, u.name, u.is_admin, u.created_at,
                   COUNT(p.id) AS project_count
            FROM users u
            LEFT JOIN projects p ON p.user_id = u.id
            GROUP BY u.id
            ORDER BY u.created_at DESC
            """
        ).fetchall()
    return [
        {
            "id": r["id"],
            "email": r["email"],
            "name": r["name"],
            "is_admin": bool(r["is_admin"]),
            "project_count": int(r["project_count"] or 0),
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def get_global_settings_admin() -> Dict[str, Any]:
    return get_settings(None)


def update_global_settings_admin(payload: Dict[str, Any]) -> Dict[str, Any]:
    current = get_settings(None)
    with get_conn() as conn:
        if "hindsight_mode" in payload and payload["hindsight_mode"] in ("cloud", "docker"):
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                ("hindsight_mode", payload["hindsight_mode"]),
            )
        if "hindsight_base_url" in payload and payload["hindsight_base_url"] is not None:
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                ("hindsight_base_url", payload["hindsight_base_url"].strip()),
            )
        if "hindsight_api_key" in payload and payload["hindsight_api_key"] is not None:
            val = payload["hindsight_api_key"].strip()
            if not val.startswith("••••"):
                conn.execute(
                    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                    ("hindsight_api_key", val),
                )
        if "failover_chain" in payload and isinstance(payload["failover_chain"], list):
            clean_chain = [p for p in payload["failover_chain"] if p in PROVIDERS]
            if clean_chain:
                conn.execute(
                    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                    ("failover_chain", json.dumps(clean_chain)),
                )
        if "provider_keys" in payload and isinstance(payload["provider_keys"], dict):
            existing_row = conn.execute(
                "SELECT value FROM settings WHERE key = 'provider_keys_json'"
            ).fetchone()
            stored = json.loads(existing_row["value"]) if existing_row else {}
            for pid, val in payload["provider_keys"].items():
                if pid in PROVIDERS and isinstance(val, str):
                    trimmed = val.strip()
                    if not trimmed.startswith("••••"):
                        stored[pid] = trimmed
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                ("provider_keys_json", json.dumps(stored)),
            )
        if "provider_models" in payload and isinstance(payload["provider_models"], dict):
            merged_models = dict(current["provider_models"])
            for pid, m in payload["provider_models"].items():
                if pid in PROVIDERS and isinstance(m, str) and m.strip():
                    merged_models[pid] = m.strip()
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                ("provider_models_json", json.dumps(merged_models)),
            )
        if "email_from" in payload and payload["email_from"] is not None:
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                ("email_from", str(payload["email_from"]).strip()),
            )
        if "resend_api_key" in payload and payload["resend_api_key"] is not None:
            val = str(payload["resend_api_key"]).strip()
            if not val.startswith("••••"):
                conn.execute(
                    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                    ("resend_api_key", val),
                )
        if "brevo_api_key" in payload and payload["brevo_api_key"] is not None:
            val = str(payload["brevo_api_key"]).strip()
            if not val.startswith("••••"):
                conn.execute(
                    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                    ("brevo_api_key", val),
                )
    return get_settings(None)


def _seed_demo_projects_for_ids(
    conn: sqlite3.Connection,
    user_id: Optional[str],
    taskflow_id: str,
    taskflow_bank: str,
    fresh_id: str,
    fresh_bank: str,
) -> None:
    now = utc_now_iso()

    taskflow_tasks = [
        {"title": "JWT auth middleware with UTC-aware exp validation", "status": "done"},
        {"title": "SQLite WAL mode + busy_timeout=5000 for async background tasks", "status": "done"},
        {"title": "Stripe webhook raw-body signature verification (await request.body())", "status": "in_progress"},
        {"title": "Idempotency key deduplication on billing_events table", "status": "in_progress"},
        {"title": "Tenant-scoped task CRUD rate limiting & Prometheus metrics", "status": "pending"},
    ]

    taskflow_logs = [
        {
            "timestamp": "2026-12-17T11:42:18Z",
            "level": "ERROR",
            "service": "routes/stripe_webhook.py:48",
            "message": "stripe.error.SignatureVerificationError: No signatures found matching the expected signature for payload",
            "trace_hint": "FastAPI parsed JSON body before construct_event(); must read raw bytes via `payload = await request.body()`.",
        },
        {
            "timestamp": "2026-12-17T10:15:03Z",
            "level": "ERROR",
            "service": "db/session.py:29",
            "message": "sqlite3.OperationalError: database is locked during concurrent invoice sync",
            "trace_hint": "Resolved in commit a94f12c by enabling PRAGMA journal_mode=WAL and PRAGMA busy_timeout=5000.",
        },
        {
            "timestamp": "2026-12-17T09:08:41Z",
            "level": "WARN",
            "service": "auth/jwt_handler.py:64",
            "message": "ExpiredSignatureError triggered early on Windows dev hosts (UTC offset skew)",
            "trace_hint": "Always use `datetime.now(timezone.utc)` instead of naive `datetime.utcnow()`.",
        },
    ]

    conn.execute(
        """
        INSERT INTO projects (
            id, user_id, name, bank_id, description, tech_stack_json,
            progress_pct, tasks_json, error_logs_json, interaction_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            taskflow_id,
            user_id,
            "TaskFlow API — SaaS Billing & Task Service",
            taskflow_bank,
            "Multi-tenant FastAPI + SQLite SaaS backend handling task boards, JWT auth, and Stripe subscription billing.",
            json.dumps(["Python", "FastAPI", "SQLite", "JWT", "Stripe"]),
            72,
            json.dumps(taskflow_tasks),
            json.dumps(taskflow_logs),
            18,
            now,
        ),
    )

    tag = taskflow_id.replace("taskflow-", "") or "tf"
    seeded_memories = [
        (
            f"mem-{tag}-1",
            "architecture",
            "TaskFlow API uses FastAPI + raw sqlite3 (no SQLAlchemy ORM) with a single `relay`-style connection helper in `db/session.py` enforcing `PRAGMA journal_mode=WAL`, `PRAGMA foreign_keys=ON`, and `PRAGMA busy_timeout=5000`.",
            "db_architecture",
            ["sqlite", "fastapi", "wal-mode", "conventions"],
            {
                "intent": "Establish database concurrency convention",
                "decision": "Use raw sqlite3 with WAL mode + 5000ms busy_timeout instead of SQLAlchemy to avoid async lock contention.",
                "files_touched": ["db/session.py", "db/schema.sql"],
                "bugs_identified": ["sqlite3.OperationalError: database is locked under BackgroundTasks"],
                "conventions_learned": ["Always pass check_same_thread=False with context-managed WAL connections"],
                "confidence": 0.96,
            },
            4,
        ),
        (
            f"mem-{tag}-2",
            "bugfix",
            "Auth module `auth/jwt_handler.py` uses HS256 JWT tokens with 15-minute access TTL and strict `datetime.now(timezone.utc)` timestamps. Naive `datetime.utcnow()` caused premature token expiration bugs on local dev machines.",
            "auth_bugfix",
            ["jwt", "auth", "datetime", "bugfix"],
            {
                "intent": "Fix JWT clock skew expiration bug",
                "decision": "Standardize all token `iat`/`exp` claims on `datetime.now(timezone.utc)`.",
                "files_touched": ["auth/jwt_handler.py", "tests/test_auth.py"],
                "bugs_identified": ["Naive datetime.utcnow() treated as local time by PyJWT"],
                "conventions_learned": ["Use timezone-aware UTC datetimes everywhere in TaskFlow"],
                "confidence": 0.94,
            },
            8,
        ),
        (
            f"mem-{tag}-3",
            "bugfix",
            "Stripe webhook endpoint `POST /webhooks/stripe` in `routes/stripe_webhook.py` failed signature verification because Pydantic/Request.json() re-serialized whitespace. Fix requires `raw_body = await request.body()` plus checking `billing_events.stripe_event_id` UNIQUE constraint for idempotency.",
            "stripe_webhook_bug",
            ["stripe", "webhooks", "idempotency", "fastapi"],
            {
                "intent": "Resolve Stripe webhook 400 SignatureVerificationError",
                "decision": "Read raw bytes with `await request.body()` and deduplicate via `billing_events(stripe_event_id UNIQUE)`.",
                "files_touched": ["routes/stripe_webhook.py", "services/billing.py"],
                "bugs_identified": ["SignatureVerificationError from JSON re-serialization"],
                "conventions_learned": ["Never bind a Pydantic model directly to Stripe webhook endpoints"],
                "confidence": 0.98,
            },
            14,
        ),
        (
            f"mem-{tag}-4",
            "style_preference",
            "Engineering style preference for TaskFlow API: prefer explicit Pydantic v2 `BaseModel` response schemas, `HTTPException` with structured `{code, detail, request_id}` payloads, pytest fixtures with in-memory or temp WAL SQLite, and concise docstrings without over-engineering.",
            "coding_style",
            ["style", "pydantic", "testing", "conventions"],
            {
                "intent": "Capture team coding standards",
                "decision": "Use structured error envelopes, Pydantic v2 models, and minimal helper functions.",
                "files_touched": ["schemas/common.py", "tests/conftest.py"],
                "bugs_identified": [],
                "conventions_learned": ["Error payloads must match {code, detail, request_id}"],
                "confidence": 0.95,
            },
            18,
        ),
    ]

    for mem_id, mtype, content, ctx, tags, distilled, step_num in seeded_memories:
        conn.execute(
            """
            INSERT INTO memory_mirror (
                id, project_id, bank_id, memory_type, content, context,
                tags_json, distilled_json, hindsight_synced, redactions_count,
                interaction_number, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                mem_id,
                taskflow_id,
                taskflow_bank,
                mtype,
                content,
                ctx,
                json.dumps(tags),
                json.dumps(distilled),
                0,
                0,
                step_num,
                now,
            ),
        )

    seeded_msgs = [
        (
            f"msg-{tag}-1",
            "user",
            "Our SQLite writes keep throwing `database is locked` when Stripe invoice sync runs in a FastAPI BackgroundTask. What did we standardize on?",
            None,
            None,
            1,
            [],
            None,
            None,
            0,
            0,
        ),
        (
            f"msg-{tag}-2",
            "assistant",
            (
                "Based on TaskFlow API's established architecture in `db/session.py`, we standardized on **raw `sqlite3` with WAL mode** rather than switching ORMs:\n\n"
                "```python\n"
                "conn.execute(\"PRAGMA journal_mode=WAL;\")\n"
                "conn.execute(\"PRAGMA busy_timeout=5000;\")\n"
                "conn.execute(\"PRAGMA foreign_keys=ON;\")\n"
                "```\n\n"
                "Make sure your `BackgroundTasks` worker opens a short-lived connection via the context manager instead of sharing a long-lived request connection, and uses `BEGIN IMMEDIATE` for `billing_events` idempotency inserts."
            ),
            "gemini",
            "gemini-2.5-flash",
            1,
            [
                {
                    "text": "TaskFlow API uses FastAPI + raw sqlite3 with PRAGMA journal_mode=WAL and PRAGMA busy_timeout=5000 in db/session.py.",
                    "type": "architecture",
                    "score": 0.96,
                    "source": f"hindsight-bank:{taskflow_bank}",
                }
            ],
            None,
            {
                "intent": "Diagnose SQLite lock under FastAPI BackgroundTasks",
                "decision": "Reuse WAL + busy_timeout=5000 context manager with short-lived connections",
                "files_touched": ["db/session.py", "services/billing.py"],
                "bugs_identified": ["Long-lived request connection held across background task"],
                "conventions_learned": ["Use BEGIN IMMEDIATE for billing_events writes"],
            },
            0,
            412,
        ),
    ]

    for msg_id, role, content, prov, model, use_mem, recalled, failover, distilled, redacts, latency in seeded_msgs:
        conn.execute(
            """
            INSERT INTO messages (
                id, project_id, role, content, provider, model, use_memory,
                recalled_memories_json, failover_info_json, distilled_outcome_json,
                redactions_count, latency_ms, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                msg_id,
                taskflow_id,
                role,
                content,
                prov,
                model,
                use_mem,
                json.dumps(recalled),
                json.dumps(failover) if failover else None,
                json.dumps(distilled) if distilled else None,
                redacts,
                latency,
                now,
            ),
        )

    # Seed a fresh Interaction-1 sandbox project so judges can compare Cold Start vs Mature Bank
    conn.execute(
        """
        INSERT INTO projects (
            id, user_id, name, bank_id, description, tech_stack_json,
            progress_pct, tasks_json, error_logs_json, interaction_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            fresh_id,
            user_id,
            "Fresh Microservice (Interaction 1 Baseline)",
            fresh_bank,
            "Clean zero-memory Hindsight bank to contrast Interaction 1 generic output against TaskFlow API's learned memory.",
            json.dumps(["Python", "FastAPI"]),
            10,
            json.dumps([{"title": "Initialize repository & memory bank", "status": "in_progress"}]),
            json.dumps([]),
            0,
            now,
        ),
    )


def reset_demo_data(user_id: str) -> None:
    with get_conn() as conn:
        conn.execute(
            "DELETE FROM messages WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)",
            (user_id,),
        )
        conn.execute(
            "DELETE FROM memory_mirror WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)",
            (user_id,),
        )
        conn.execute("DELETE FROM projects WHERE user_id = ?", (user_id,))
        seed_user_workspace(conn, user_id)


def get_settings(user_id: Optional[str] = None) -> Dict[str, Any]:
    with get_conn() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
        global_raw = {r["key"]: r["value"] for r in rows}
        user_raw: Dict[str, str] = {}
        if user_id:
            urows = conn.execute("SELECT key, value FROM user_settings WHERE user_id = ?", (user_id,)).fetchall()
            user_raw = {r["key"]: r["value"] for r in urows}

    global_keys = json.loads(global_raw.get("provider_keys_json", "{}"))
    user_keys = json.loads(user_raw.get("provider_keys_json", "{}"))
    provider_models = json.loads(
        user_raw.get("provider_models_json") or global_raw.get("provider_models_json", "{}")
    )
    failover_chain = json.loads(
        user_raw.get("failover_chain") or global_raw.get("failover_chain", json.dumps(DEFAULT_FAILOVER_CHAIN))
    )

    effective_keys: Dict[str, str] = {}
    user_provider_keys: Dict[str, str] = {}
    fallback_available: Dict[str, bool] = {}
    for pid, spec in PROVIDERS.items():
        u_val = (user_keys.get(pid) or "").strip()
        g_val = (global_keys.get(pid) or os.getenv(spec.env_var, "")).strip()
        user_provider_keys[pid] = u_val
        fallback_available[pid] = bool(g_val)
        effective_keys[pid] = u_val or g_val

    user_hs_key = (user_raw.get("hindsight_api_key") or "").strip()
    global_hs_key = (global_raw.get("hindsight_api_key") or os.getenv("HINDSIGHT_API_KEY", "")).strip()

    return {
        "hindsight_mode": user_raw.get("hindsight_mode") or global_raw.get("hindsight_mode", "docker"),
        "hindsight_base_url": user_raw.get("hindsight_base_url") or global_raw.get("hindsight_base_url", HINDSIGHT_LOCAL_API_URL),
        "hindsight_api_key": user_hs_key or global_hs_key,
        "user_hindsight_api_key": user_hs_key,
        "hindsight_fallback_available": bool(global_hs_key),
        "failover_chain": failover_chain,
        "band_ai_enabled": False,
        "provider_keys": effective_keys,
        "user_provider_keys": user_provider_keys,
        "fallback_available": fallback_available,
        "provider_models": {
            pid: provider_models.get(pid, spec.default_model) for pid, spec in PROVIDERS.items()
        },
        "email_from": (global_raw.get("email_from") or os.getenv("EMAIL_FROM", "")).strip(),
        "resend_api_key": (global_raw.get("resend_api_key") or os.getenv("RESEND_API_KEY", "")).strip(),
        "brevo_api_key": (global_raw.get("brevo_api_key") or os.getenv("BREVO_API_KEY", "")).strip(),
    }


def update_settings(payload: Dict[str, Any], user_id: str) -> Dict[str, Any]:
    current = get_settings(user_id)
    with get_conn() as conn:
        if "hindsight_mode" in payload and payload["hindsight_mode"] in ("cloud", "docker"):
            conn.execute(
                "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)",
                (user_id, "hindsight_mode", payload["hindsight_mode"]),
            )
        if "hindsight_base_url" in payload and payload["hindsight_base_url"] is not None:
            conn.execute(
                "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)",
                (user_id, "hindsight_base_url", payload["hindsight_base_url"].strip()),
            )
        if "hindsight_api_key" in payload and payload["hindsight_api_key"] is not None:
            val = payload["hindsight_api_key"].strip()
            if not val.startswith("••••"):
                conn.execute(
                    "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)",
                    (user_id, "hindsight_api_key", val),
                )
        if "failover_chain" in payload and isinstance(payload["failover_chain"], list):
            clean_chain = [p for p in payload["failover_chain"] if p in PROVIDERS]
            if clean_chain:
                conn.execute(
                    "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)",
                    (user_id, "failover_chain", json.dumps(clean_chain)),
                )
        if "provider_keys" in payload and isinstance(payload["provider_keys"], dict):
            existing_row = conn.execute(
                "SELECT value FROM user_settings WHERE user_id = ? AND key = 'provider_keys_json'",
                (user_id,),
            ).fetchone()
            stored = json.loads(existing_row["value"]) if existing_row else {}
            for pid, val in payload["provider_keys"].items():
                if pid in PROVIDERS and isinstance(val, str):
                    trimmed = val.strip()
                    if not trimmed.startswith("••••"):
                        stored[pid] = trimmed
            conn.execute(
                "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)",
                (user_id, "provider_keys_json", json.dumps(stored)),
            )
        if "provider_models" in payload and isinstance(payload["provider_models"], dict):
            merged_models = dict(current["provider_models"])
            for pid, m in payload["provider_models"].items():
                if pid in PROVIDERS and isinstance(m, str) and m.strip():
                    merged_models[pid] = m.strip()
            conn.execute(
                "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)",
                (user_id, "provider_models_json", json.dumps(merged_models)),
            )
    return get_settings(user_id)


def list_projects(user_id: str) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM projects WHERE user_id = ? ORDER BY created_at ASC", (user_id,)).fetchall()
    return [_row_to_project(r) for r in rows]


def get_project(project_id: str, user_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    with get_conn() as conn:
        if user_id:
            row = conn.execute(
                "SELECT * FROM projects WHERE id = ? AND user_id = ?",
                (project_id, user_id),
            ).fetchone()
        else:
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    return _row_to_project(row) if row else None


def create_project(
    name: str,
    user_id: str,
    description: str = "",
    tech_stack: Optional[List[str]] = None,
    bank_id: Optional[str] = None,
) -> Dict[str, Any]:
    slug = "".join(c.lower() if c.isalnum() else "-" for c in name).strip("-")[:32] or "project"
    pid = f"{slug}-{uuid.uuid4().hex[:4]}"
    resolved_bank = (bank_id or f"{slug}-{uuid.uuid4().hex[:6]}").lower()
    now = utc_now_iso()
    stack = tech_stack or []
    tasks = [{"title": "Bootstrap project architecture & Hindsight bank", "status": "in_progress"}]

    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO projects (
                id, user_id, name, bank_id, description, tech_stack_json,
                progress_pct, tasks_json, error_logs_json, interaction_count, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                pid,
                user_id,
                name,
                resolved_bank,
                description or f"Engineering workspace backed by Hindsight bank `{resolved_bank}`.",
                json.dumps(stack),
                15,
                json.dumps(tasks),
                json.dumps([]),
                0,
                now,
            ),
        )
    return get_project(pid, user_id)  # type: ignore[return-value]


def delete_project(project_id: str, user_id: str) -> Optional[List[Dict[str, Any]]]:
    existing = get_project(project_id, user_id)
    if not existing:
        return None
    with get_conn() as conn:
        conn.execute("DELETE FROM messages WHERE project_id = ?", (project_id,))
        conn.execute("DELETE FROM memory_mirror WHERE project_id = ?", (project_id,))
        conn.execute("DELETE FROM projects WHERE id = ? AND user_id = ?", (project_id, user_id))
        remaining_cnt = conn.execute("SELECT COUNT(*) FROM projects WHERE user_id = ?", (user_id,)).fetchone()[0]
        if remaining_cnt == 0:
            seed_user_workspace(conn, user_id)
    return list_projects(user_id)


def increment_project_interaction(project_id: str) -> int:
    with get_conn() as conn:
        conn.execute(
            "UPDATE projects SET interaction_count = interaction_count + 1 WHERE id = ?",
            (project_id,),
        )
        row = conn.execute("SELECT interaction_count FROM projects WHERE id = ?", (project_id,)).fetchone()
    return int(row["interaction_count"]) if row else 1


def list_messages(project_id: str) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM messages WHERE project_id = ? ORDER BY created_at ASC, rowid ASC",
            (project_id,),
        ).fetchall()
    return [_row_to_message(r) for r in rows]


def save_message(
    project_id: str,
    role: str,
    content: str,
    provider: Optional[str] = None,
    model: Optional[str] = None,
    use_memory: bool = True,
    recalled_memories: Optional[List[Dict[str, Any]]] = None,
    failover_info: Optional[Dict[str, Any]] = None,
    distilled_outcome: Optional[Dict[str, Any]] = None,
    attachments: Optional[List[Dict[str, Any]]] = None,
    redactions_count: int = 0,
    latency_ms: int = 0,
) -> Dict[str, Any]:
    mid = f"msg-{uuid.uuid4().hex[:10]}"
    now = utc_now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO messages (
                id, project_id, role, content, provider, model, use_memory,
                recalled_memories_json, failover_info_json, distilled_outcome_json,
                attachments_json, redactions_count, latency_ms, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                mid,
                project_id,
                role,
                content,
                provider,
                model,
                1 if use_memory else 0,
                json.dumps(recalled_memories or []),
                json.dumps(failover_info) if failover_info else None,
                json.dumps(distilled_outcome) if distilled_outcome else None,
                json.dumps(attachments or []),
                redactions_count,
                latency_ms,
                now,
            ),
        )
    return {
        "id": mid,
        "project_id": project_id,
        "role": role,
        "content": content,
        "provider": provider,
        "model": model,
        "use_memory": use_memory,
        "recalled_memories": recalled_memories or [],
        "failover_info": failover_info,
        "distilled_outcome": distilled_outcome,
        "attachments": attachments or [],
        "redactions_count": redactions_count,
        "latency_ms": latency_ms,
        "created_at": now,
    }


def save_memory_mirror(
    project_id: str,
    bank_id: str,
    memory_type: str,
    content: str,
    context: str,
    tags: List[str],
    distilled: Optional[Dict[str, Any]],
    hindsight_synced: bool,
    redactions_count: int,
    interaction_number: int,
) -> Dict[str, Any]:
    mem_id = f"mem-{uuid.uuid4().hex[:10]}"
    now = utc_now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO memory_mirror (
                id, project_id, bank_id, memory_type, content, context,
                tags_json, distilled_json, hindsight_synced, redactions_count,
                interaction_number, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                mem_id,
                project_id,
                bank_id,
                memory_type,
                content,
                context,
                json.dumps(tags),
                json.dumps(distilled) if distilled else None,
                1 if hindsight_synced else 0,
                redactions_count,
                interaction_number,
                now,
            ),
        )
    return {
        "id": mem_id,
        "project_id": project_id,
        "bank_id": bank_id,
        "memory_type": memory_type,
        "content": content,
        "context": context,
        "tags": tags,
        "distilled": distilled,
        "hindsight_synced": hindsight_synced,
        "redactions_count": redactions_count,
        "interaction_number": interaction_number,
        "created_at": now,
    }


def list_memory_mirror(project_id: str) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM memory_mirror WHERE project_id = ? ORDER BY interaction_number DESC, rowid DESC",
            (project_id,),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "project_id": r["project_id"],
            "bank_id": r["bank_id"],
            "memory_type": r["memory_type"],
            "content": r["content"],
            "context": r["context"],
            "tags": json.loads(r["tags_json"] or "[]"),
            "distilled": json.loads(r["distilled_json"]) if r["distilled_json"] else None,
            "hindsight_synced": bool(r["hindsight_synced"]),
            "redactions_count": r["redactions_count"],
            "interaction_number": r["interaction_number"],
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def _row_to_project(r: sqlite3.Row) -> Dict[str, Any]:
    count = int(r["interaction_count"])
    if count >= 15:
        stage = {"level": 20, "label": "Interaction 20 · Codebase & Style Mastery", "pct": 100}
    elif count >= 4:
        stage = {"level": 5, "label": "Interaction 5 · Schema & Bug Recall", "pct": 55}
    else:
        stage = {"level": 1, "label": "Interaction 1 · Generic Baseline", "pct": 15}

    return {
        "id": r["id"],
        "name": r["name"],
        "bank_id": r["bank_id"],
        "description": r["description"],
        "tech_stack": json.loads(r["tech_stack_json"] or "[]"),
        "progress_pct": r["progress_pct"],
        "tasks": json.loads(r["tasks_json"] or "[]"),
        "error_logs": json.loads(r["error_logs_json"] or "[]"),
        "interaction_count": count,
        "learning_stage": stage,
        "created_at": r["created_at"],
    }


def _row_to_message(r: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": r["id"],
        "project_id": r["project_id"],
        "role": r["role"],
        "content": r["content"],
        "provider": r["provider"],
        "model": r["model"],
        "use_memory": bool(r["use_memory"]),
        "recalled_memories": json.loads(r["recalled_memories_json"] or "[]"),
        "failover_info": json.loads(r["failover_info_json"]) if r["failover_info_json"] else None,
        "distilled_outcome": json.loads(r["distilled_outcome_json"]) if r["distilled_outcome_json"] else None,
        "attachments": json.loads(r["attachments_json"] or "[]") if "attachments_json" in r.keys() else [],
        "redactions_count": r["redactions_count"],
        "latency_ms": r["latency_ms"],
        "created_at": r["created_at"],
    }
