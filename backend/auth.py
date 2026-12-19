"""Authentication and session helpers for per-user Relay workspaces."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from fastapi import Request

from backend.database import (
    create_session_row,
    delete_session_row,
    get_session_user,
)

PBKDF2_ITERATIONS = 100_000
SESSION_TTL_DAYS = 30


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2${PBKDF2_ITERATIONS}${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    parts = (stored_hash or "").split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2":
        return False
    try:
        iterations = int(parts[1])
        salt = bytes.fromhex(parts[2])
        expected = bytes.fromhex(parts[3])
    except ValueError:
        return False
    if iterations < 1000 or not salt or not expected:
        return False
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(derived, expected)


def extract_session_token(request: Request) -> Optional[str]:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        tok = auth_header[7:].strip()
        if tok:
            return tok
    cookie_tok = request.cookies.get("relay_session")
    if cookie_tok:
        return cookie_tok.strip()
    return None


def create_user_session(user_id: str) -> str:
    token = secrets.token_hex(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(days=SESSION_TTL_DAYS)).isoformat(timespec="seconds")
    create_session_row(token=token, user_id=user_id, expires_at=expires_at)
    return token


def get_current_user(request: Request) -> Optional[Dict[str, Any]]:
    token = extract_session_token(request)
    if not token:
        return None
    return get_session_user(token)


def revoke_request_session(request: Request) -> None:
    token = extract_session_token(request)
    if token:
        delete_session_row(token)


def generate_otp_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_reset_code(email: str, code: str) -> str:
    payload = f"{email.strip().lower()}:{code.strip()}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def verify_reset_code_hash(email: str, code: str, expected_hex: str) -> bool:
    actual = hash_reset_code(email, code)
    return hmac.compare_digest(actual, expected_hex or "")
