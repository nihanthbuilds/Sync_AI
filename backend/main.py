"""FastAPI entrypoint for Relay (MindBridge AI)."""

from __future__ import annotations

import asyncio
import os
import re
import smtplib
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Any, Dict, List, Optional

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.auth import (
    create_user_session,
    generate_otp_code,
    get_current_user,
    hash_password,
    hash_reset_code,
    revoke_request_session,
    verify_password,
    verify_reset_code_hash,
)
from backend.config import (
    DEFAULT_ADMIN_EMAIL,
    FRONTEND_DIR,
    HINDSIGHT_CLOUD_API_URL,
    HINDSIGHT_CLOUD_UI_URL,
    HINDSIGHT_LOCAL_API_URL,
    HINDSIGHT_LOCAL_UI_URL,
    HINDSIGHT_PROMO_CODE,
    PROVIDERS,
)
from backend.database import (
    create_project,
    create_user,
    delete_project,
    get_global_settings_admin,
    get_project,
    get_settings,
    get_user_by_email,
    init_db,
    list_all_users_admin,
    list_memory_mirror,
    list_messages,
    list_projects,
    reset_demo_data,
    save_message,
    seed_user_workspace,
    update_global_settings_admin,
)
from backend.llm_router import generate_with_failover
from backend.memory_engine import (
    check_hindsight_health,
    ensure_bank,
    recall_memories,
    reflect_on_bank,
    retain_interaction,
)
from backend.security import strip_secrets


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="Sync_Ai", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SignupRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    email: str = Field(..., min_length=4, max_length=160)
    password: str = Field(..., min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=4, max_length=160)
    password: str = Field(..., min_length=1, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=4, max_length=160)


class ResetPasswordRequest(BaseModel):
    email: str = Field(..., min_length=4, max_length=160)
    code: str = Field(..., min_length=6, max_length=6)
    new_password: str = Field(..., min_length=6, max_length=128)


class CreateProjectRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    description: str = ""
    tech_stack: List[str] = Field(default_factory=list)
    bank_id: Optional[str] = None


class ChatRequest(BaseModel):
    project_id: str
    message: str = Field(default="", max_length=12000)
    provider: str = "gemini"
    model: Optional[str] = None
    use_memory: bool = True
    simulate_429: bool = False
    compare_mode: bool = False
    attachments: List[Dict[str, Any]] = Field(default_factory=list)


class ReflectRequest(BaseModel):
    query: str = "What architectural decisions, recurring bugs, and coding conventions define this codebase?"


class SettingsUpdateRequest(BaseModel):
    hindsight_mode: Optional[str] = None
    hindsight_base_url: Optional[str] = None
    hindsight_api_key: Optional[str] = None
    failover_chain: Optional[List[str]] = None
    band_ai_enabled: Optional[bool] = None
    provider_keys: Optional[Dict[str, str]] = None
    provider_models: Optional[Dict[str, str]] = None
    email_from: Optional[str] = None
    resend_api_key: Optional[str] = None
    brevo_api_key: Optional[str] = None


def _mask_secret(value: str) -> str:
    if not value:
        return ""
    if len(value) <= 8:
        return "••••" + value[-2:]
    return "••••" + value[-4:]


def _require_user(request: Request) -> Dict[str, Any]:
    user = get_current_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required. Please sign in or create an account.")
    return user


def _require_admin(request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    if not user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Admin access required.")
    return user


def _format_admin_settings(s: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "hindsight_mode": s["hindsight_mode"],
        "hindsight_base_url": s["hindsight_base_url"],
        "hindsight_api_key": s["hindsight_api_key"],
        "failover_chain": s["failover_chain"],
        "provider_keys": s["provider_keys"],
        "provider_models": s["provider_models"],
        "email_from": s.get("email_from", ""),
        "resend_api_key": s.get("resend_api_key", ""),
        "brevo_api_key": s.get("brevo_api_key", ""),
        "presets": {
            "cloud_api": HINDSIGHT_CLOUD_API_URL,
            "cloud_ui": HINDSIGHT_CLOUD_UI_URL,
            "docker_api": HINDSIGHT_LOCAL_API_URL,
            "docker_ui": HINDSIGHT_LOCAL_UI_URL,
            "promo_code": HINDSIGHT_PROMO_CODE,
        },
    }


def _set_session_cookie(response: Response, token: str, request: Request, max_age: int = 2592000) -> None:
    response.set_cookie(
        key="relay_session",
        value=token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
        path="/",
    )


@app.post("/api/auth/signup")
async def api_signup(req: SignupRequest, request: Request) -> JSONResponse:
    email = req.email.strip().lower()
    if not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if get_user_by_email(email):
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    user = create_user(email=email, name=req.name.strip(), password_hash=hash_password(req.password))
    token = create_user_session(user["id"])
    resp = JSONResponse({"user": user, "token": token})
    _set_session_cookie(resp, token, request)
    return resp


@app.post("/api/auth/login")
async def api_login(req: LoginRequest, request: Request) -> JSONResponse:
    existing = get_user_by_email(req.email.strip().lower())
    if not existing or not verify_password(req.password, existing["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    from backend.database import get_conn

    is_admin = bool(existing.get("is_admin")) or (
        bool(DEFAULT_ADMIN_EMAIL) and existing["email"].lower() == DEFAULT_ADMIN_EMAIL
    )
    with get_conn() as conn:
        if is_admin and not existing.get("is_admin"):
            conn.execute("UPDATE users SET is_admin = 1 WHERE id = ?", (existing["id"],))
        seed_user_workspace(conn, existing["id"])
    token = create_user_session(existing["id"])
    user = {
        "id": existing["id"],
        "email": existing["email"],
        "name": existing["name"],
        "is_admin": is_admin,
        "created_at": existing["created_at"],
    }
    resp = JSONResponse({"user": user, "token": token})
    _set_session_cookie(resp, token, request)
    return resp


@app.post("/api/auth/logout")
async def api_logout(request: Request) -> JSONResponse:
    revoke_request_session(request)
    resp = JSONResponse({"ok": True})
    _set_session_cookie(resp, "", request, max_age=0)
    return resp


def _has_email_transport(settings: Dict[str, Any]) -> bool:
    return bool(
        settings.get("resend_api_key")
        or settings.get("brevo_api_key")
        or (os.getenv("SMTP_HOST") and os.getenv("SMTP_USER") and os.getenv("SMTP_PASS"))
    )


async def _send_password_reset_email(settings: Dict[str, Any], to_email: str, user_name: str, code: str) -> str:
    from_email = (settings.get("email_from") or os.getenv("EMAIL_FROM", "")).strip()
    subject = "Sync_Ai — Password Reset Code"
    text_body = (
        f"Hi {user_name or 'Developer'},\n\n"
        f"Your Sync_Ai password reset code is:\n\n    {code}\n\n"
        "This code expires in 15 minutes. If you did not request a password reset, ignore this email.\n"
    )
    safe_name = (user_name or "Developer").replace("<", "").replace(">", "")
    html_body = (
        '<div style="font-family:Inter,system-ui,sans-serif;background:#070a12;color:#e2e8f0;padding:28px;border-radius:14px;max-width:480px;margin:0 auto">'
        '<h2 style="margin:0 0 8px;color:#38bdf8;font-size:20px">Sync_Ai Password Reset</h2>'
        f'<p style="margin:0 0 16px;color:#94a3b8;font-size:14px">Hi {safe_name}, use this 6-digit code to reset your Sync_Ai workspace password:</p>'
        f'<div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:18px;text-align:center;font-family:monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#f8fafc">{code}</div>'
        '<p style="margin:16px 0 0;color:#64748b;font-size:12px">This code expires in 15 minutes.</p></div>'
    )

    if settings.get("resend_api_key"):
        sender = from_email or "onboarding@resend.dev"
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {settings['resend_api_key']}"},
                json={"from": f"Sync_Ai <{sender}>", "to": [to_email], "subject": subject, "text": text_body, "html": html_body},
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Resend HTTP {resp.status_code}: {resp.text}")
        return "resend"

    if settings.get("brevo_api_key"):
        sender = from_email or DEFAULT_ADMIN_EMAIL
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                "https://api.brevo.com/v3/smtp/email",
                headers={"api-key": settings["brevo_api_key"]},
                json={
                    "sender": {"name": "Sync_Ai", "email": sender},
                    "to": [{"email": to_email, "name": user_name or to_email}],
                    "subject": subject,
                    "textContent": text_body,
                    "htmlContent": html_body,
                },
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Brevo HTTP {resp.status_code}: {resp.text}")
        return "brevo"

    smtp_host = os.getenv("SMTP_HOST", "").strip()
    smtp_user = os.getenv("SMTP_USER", "").strip()
    smtp_pass = os.getenv("SMTP_PASS", "").strip()
    if smtp_host and smtp_user and smtp_pass:
        smtp_port = int(os.getenv("SMTP_PORT", "587"))
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = from_email or smtp_user
        msg["To"] = to_email
        msg.set_content(text_body)
        msg.add_alternative(html_body, subtype="html")
        with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
            server.starttls()
            server.login(smtp_user, smtp_pass)
            server.send_message(msg)
        return "smtp"

    raise RuntimeError("EMAIL_NOT_CONFIGURED")


@app.post("/api/auth/forgot-password")
async def api_forgot_password(req: ForgotPasswordRequest) -> Dict[str, Any]:
    email = req.email.strip().lower()
    if not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    settings = get_global_settings_admin()
    if not _has_email_transport(settings):
        raise HTTPException(
            status_code=503,
            detail="Password reset email is not configured yet. Ask the admin to add a Resend or Brevo API key in Admin Panel -> API Keys & Models.",
        )
    existing = get_user_by_email(email)
    if not existing:
        return {"ok": True, "message": "If an account exists for that email, a 6-digit reset code has been sent."}

    from backend.database import get_conn

    now = datetime.now(timezone.utc)
    now_iso = now.isoformat(timespec="seconds")
    expires_iso = (now + timedelta(minutes=15)).isoformat(timespec="seconds")
    reset_id = f"rst-{uuid.uuid4().hex[:10]}"
    code = generate_otp_code()
    code_hash = hash_reset_code(email, code)

    with get_conn() as conn:
        latest = conn.execute(
            "SELECT created_at FROM password_resets WHERE email = ? ORDER BY created_at DESC LIMIT 1",
            (email,),
        ).fetchone()
        if latest and latest["created_at"]:
            try:
                created_dt = datetime.fromisoformat(latest["created_at"])
                if (now - created_dt).total_seconds() < 45:
                    raise HTTPException(status_code=429, detail="Please wait 45 seconds before requesting another reset code.")
            except ValueError:
                pass
        conn.execute("UPDATE password_resets SET used = 1 WHERE email = ? AND used = 0", (email,))
        conn.execute(
            "INSERT INTO password_resets (id, email, code_hash, expires_at, attempts, used, created_at) VALUES (?, ?, ?, ?, 0, 0, ?)",
            (reset_id, email, code_hash, expires_iso, now_iso),
        )

    try:
        await _send_password_reset_email(settings, existing["email"], existing["name"], code)
    except Exception as exc:
        with get_conn() as conn:
            conn.execute("UPDATE password_resets SET used = 1 WHERE id = ?", (reset_id,))
        raise HTTPException(status_code=502, detail=f"Failed to send reset email: {exc}")

    return {"ok": True, "message": "If an account exists for that email, a 6-digit reset code has been sent."}


@app.post("/api/auth/reset-password")
async def api_reset_password(req: ResetPasswordRequest) -> Dict[str, Any]:
    email = req.email.strip().lower()
    code = req.code.strip()
    if not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if not re.match(r"^\d{6}$", code):
        raise HTTPException(status_code=400, detail="Please enter the 6-digit reset code from your email.")

    from backend.database import get_conn

    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM password_resets WHERE email = ? AND used = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
            (email, now_iso),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=400, detail="Invalid or expired reset code. Please request a new code.")
        if int(row["attempts"] or 0) >= 5:
            conn.execute("UPDATE password_resets SET used = 1 WHERE id = ?", (row["id"],))
            raise HTTPException(status_code=429, detail="Too many incorrect attempts. Please request a new reset code.")
        if not verify_reset_code_hash(email, code, row["code_hash"]):
            conn.execute("UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?", (row["id"],))
            raise HTTPException(status_code=400, detail="Incorrect reset code.")

        user = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if not user:
            raise HTTPException(status_code=404, detail="Account not found.")
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(req.new_password), user["id"]))
        conn.execute("UPDATE password_resets SET used = 1 WHERE email = ?", (email,))
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user["id"],))

    return {"ok": True, "message": "Password updated! You can now sign in with your new password."}


@app.get("/api/auth/me")
async def api_auth_me(request: Request) -> Dict[str, Any]:
    return {"user": _require_user(request)}


@app.get("/api/health")
async def api_health(request: Request) -> Dict[str, Any]:
    auth_user = get_current_user(request)
    user_id = auth_user["id"] if auth_user else None
    settings = get_settings(user_id)
    hindsight = await check_hindsight_health(user_id)
    configured_providers = [
        pid for pid, key in settings.get("provider_keys", {}).items() if key
    ]
    return {
        "status": "ok",
        "app": "Sync_Ai",
        "authenticated": bool(auth_user),
        "user": auth_user,
        "hindsight": hindsight,
        "configured_providers": configured_providers if auth_user else [],
        "promo_code": HINDSIGHT_PROMO_CODE,
    }


@app.get("/api/providers")
async def api_providers(request: Request) -> Dict[str, Any]:
    auth_user = get_current_user(request)
    user_id = auth_user["id"] if auth_user else None
    settings = get_settings(user_id)
    keys = settings.get("provider_keys", {})
    models = settings.get("provider_models", {})
    items = []
    for pid, spec in PROVIDERS.items():
        items.append(
            {
                "id": spec.id,
                "name": spec.name,
                "short_name": spec.short_name,
                "badge_color": spec.badge_color,
                "badge_bg": spec.badge_bg,
                "default_model": models.get(pid, spec.default_model),
                "models": spec.models,
                "free_tier_note": spec.free_tier_note,
                "tagline": spec.tagline,
                "has_key": bool(keys.get(pid)) if auth_user else False,
            }
        )
    return {"providers": items, "failover_chain": settings.get("failover_chain", [])}


@app.get("/api/projects")
async def api_list_projects(request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    return {"projects": list_projects(user["id"])}


@app.post("/api/projects")
async def api_create_project(req: CreateProjectRequest, request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    project = create_project(
        name=req.name.strip(),
        user_id=user["id"],
        description=req.description.strip(),
        tech_stack=[t.strip() for t in req.tech_stack if t.strip()],
        bank_id=req.bank_id.strip() if req.bank_id else None,
    )
    await ensure_bank(project["bank_id"], project["name"], project["description"], user["id"])
    return {"project": project}


@app.get("/api/projects/{project_id}")
async def api_get_project(project_id: str, request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    project = get_project(project_id, user["id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"project": project}


@app.delete("/api/projects/{project_id}")
async def api_delete_project(project_id: str, request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    remaining = delete_project(project_id, user["id"])
    if remaining is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"deleted": True, "projects": remaining}


@app.get("/api/projects/{project_id}/messages")
async def api_get_messages(project_id: str, request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    project = get_project(project_id, user["id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"messages": list_messages(project_id)}


@app.post("/api/chat")
async def api_chat(req: ChatRequest, request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    project = get_project(req.project_id, user["id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    provider_id = req.provider if req.provider in PROVIDERS else "gemini"
    history = list_messages(req.project_id)

    raw_atts = (req.attachments or [])[:5]
    attachments: List[Dict[str, Any]] = []
    for a in raw_atts:
        if isinstance(a, dict) and a.get("name"):
            attachments.append(
                {
                    "name": str(a["name"])[:120],
                    "type": str(a.get("type") or "application/octet-stream")[:80],
                    "size": int(a.get("size") or 0),
                    "kind": str(a.get("kind") or "binary"),
                    "data_url": a["data_url"] if isinstance(a.get("data_url"), str) and len(a["data_url"]) <= 2800000 else None,
                    "text_content": str(a["text_content"])[:24000] if isinstance(a.get("text_content"), str) else None,
                }
            )
    stored_attachments = [
        {
            "name": a["name"],
            "type": a["type"],
            "size": a["size"],
            "kind": a["kind"],
            "data_url": a["data_url"] if a["data_url"] and a["type"].startswith("image/") and len(a["data_url"]) <= 300000 else None,
        }
        for a in attachments
    ]
    raw_prompt = req.message.strip() or (
        f"Analyze attached file(s): {', '.join(a['name'] for a in attachments)}" if attachments else ""
    )
    if not raw_prompt:
        raise HTTPException(status_code=400, detail="Message or attachment is required")

    sanitized_user_msg, user_redactions = strip_secrets(raw_prompt)
    user_record = save_message(
        project_id=req.project_id,
        role="user",
        content=sanitized_user_msg,
        use_memory=req.use_memory,
        attachments=stored_attachments,
        redactions_count=len(user_redactions),
    )

    if req.compare_mode:
        recalled, engine_source = await recall_memories(
            project_id=req.project_id,
            bank_id=project["bank_id"],
            query=sanitized_user_msg,
            limit=5,
            user_id=user["id"],
        )
        with_mem_task = generate_with_failover(
            project=project,
            preferred_provider=provider_id,
            preferred_model=req.model,
            history=history,
            user_prompt=sanitized_user_msg,
            recalled_memories=recalled,
            use_memory=True,
            simulate_429=req.simulate_429,
            user_id=user["id"],
            attachments=attachments,
        )
        without_mem_task = generate_with_failover(
            project=project,
            preferred_provider=provider_id,
            preferred_model=req.model,
            history=[],
            user_prompt=sanitized_user_msg,
            recalled_memories=[],
            use_memory=False,
            simulate_429=False,
            user_id=user["id"],
            attachments=attachments,
        )
        with_res, without_res = await asyncio.gather(with_mem_task, without_mem_task)

        retain_info = await retain_interaction(
            project_id=req.project_id,
            bank_id=project["bank_id"],
            user_prompt=raw_prompt,
            assistant_reply=with_res["content"],
            provider=with_res["provider"],
            model=with_res["model"],
            user_id=user["id"],
        )

        assistant_record = save_message(
            project_id=req.project_id,
            role="assistant",
            content=with_res["content"],
            provider=with_res["provider"],
            model=with_res["model"],
            use_memory=True,
            recalled_memories=recalled,
            failover_info=with_res["failover_info"],
            distilled_outcome=retain_info["distilled_outcome"],
            redactions_count=retain_info["redactions_count"] + len(user_redactions),
            latency_ms=with_res["latency_ms"],
        )

        return {
            "user_message": user_record,
            "assistant_message": assistant_record,
            "comparison": {
                "with_memory": {
                    "content": with_res["content"],
                    "provider": with_res["provider"],
                    "provider_name": with_res["provider_name"],
                    "model": with_res["model"],
                    "recalled_count": len(recalled),
                    "recalled_memories": recalled,
                    "latency_ms": with_res["latency_ms"],
                },
                "without_memory": {
                    "content": without_res["content"],
                    "provider": without_res["provider"],
                    "provider_name": without_res["provider_name"],
                    "model": without_res["model"],
                    "recalled_count": 0,
                    "recalled_memories": [],
                    "latency_ms": without_res["latency_ms"],
                },
            },
            "memory_engine": engine_source,
            "retain_info": retain_info,
            "project": get_project(req.project_id, user["id"]),
        }

    # Standard chat turn (With or Without Hindsight Memory)
    recalled: List[Dict[str, Any]] = []
    engine_source = "disabled"
    if req.use_memory:
        recalled, engine_source = await recall_memories(
            project_id=req.project_id,
            bank_id=project["bank_id"],
            query=sanitized_user_msg,
            limit=5,
            user_id=user["id"],
        )

    llm_res = await generate_with_failover(
        project=project,
        preferred_provider=provider_id,
        preferred_model=req.model,
        history=history if req.use_memory else [],
        user_prompt=sanitized_user_msg,
        recalled_memories=recalled,
        use_memory=req.use_memory,
        simulate_429=req.simulate_429,
        user_id=user["id"],
        attachments=attachments,
    )

    retain_info: Optional[Dict[str, Any]] = None
    distilled_outcome: Optional[Dict[str, Any]] = None
    total_redactions = len(user_redactions)

    if req.use_memory:
        retain_info = await retain_interaction(
            project_id=req.project_id,
            bank_id=project["bank_id"],
            user_prompt=raw_prompt,
            assistant_reply=llm_res["content"],
            provider=llm_res["provider"],
            model=llm_res["model"],
            user_id=user["id"],
        )
        distilled_outcome = retain_info["distilled_outcome"]
        total_redactions += retain_info["redactions_count"]

    assistant_record = save_message(
        project_id=req.project_id,
        role="assistant",
        content=llm_res["content"],
        provider=llm_res["provider"],
        model=llm_res["model"],
        use_memory=req.use_memory,
        recalled_memories=recalled,
        failover_info=llm_res["failover_info"],
        distilled_outcome=distilled_outcome,
        redactions_count=total_redactions,
        latency_ms=llm_res["latency_ms"],
    )

    return {
        "user_message": user_record,
        "assistant_message": assistant_record,
        "is_simulated": llm_res["is_simulated"],
        "memory_engine": engine_source,
        "retain_info": retain_info,
        "project": get_project(req.project_id, user["id"]),
    }


@app.get("/api/projects/{project_id}/memories")
async def api_get_memories(project_id: str, request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    project = get_project(project_id, user["id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    items = list_memory_mirror(project_id)
    hindsight = await check_hindsight_health(user["id"])
    total_redactions = sum(int(m.get("redactions_count", 0)) for m in items)
    return {
        "project": project,
        "memories": items,
        "total_redactions": total_redactions,
        "hindsight": hindsight,
    }


@app.post("/api/projects/{project_id}/memories/reflect")
async def api_reflect(project_id: str, req: ReflectRequest, request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    project = get_project(project_id, user["id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await reflect_on_bank(project_id, project["bank_id"], req.query, user["id"])


@app.post("/api/demo/reset")
async def api_reset_demo(request: Request) -> Dict[str, Any]:
    user = _require_user(request)
    reset_demo_data(user["id"])
    return {"status": "reset", "projects": list_projects(user["id"])}


@app.get("/api/admin/overview")
async def api_admin_overview(request: Request) -> Dict[str, Any]:
    _require_admin(request)
    return {
        "users": list_all_users_admin(),
        "settings": _format_admin_settings(get_global_settings_admin()),
    }


@app.post("/api/admin/settings")
async def api_admin_update_settings(req: SettingsUpdateRequest, request: Request) -> Dict[str, Any]:
    _require_admin(request)
    updated = update_global_settings_admin(req.model_dump(exclude_none=True))
    return {"settings": _format_admin_settings(updated)}


@app.get("/api/settings")
async def api_get_settings(request: Request) -> Dict[str, Any]:
    _require_admin(request)
    return _format_admin_settings(get_global_settings_admin())


@app.post("/api/settings")
async def api_update_settings(req: SettingsUpdateRequest, request: Request) -> Dict[str, Any]:
    _require_admin(request)
    updated = update_global_settings_admin(req.model_dump(exclude_none=True))
    return _format_admin_settings(updated)


if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(str(FRONTEND_DIR / "index.html"))
