"""Multi-model LLM router with 429 zero-stop failover and Groq function-calling resilience."""

from __future__ import annotations

import asyncio
import base64
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from backend.config import PROVIDERS
from backend.database import get_settings


class RateLimitFailoverError(Exception):
    """Raised when a provider hits 429 / token-limit / quota exhaustion."""


def _is_rate_limit_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    markers = (
        "429",
        "rate limit",
        "rate_limit",
        "ratelimit",
        "quota",
        "resource_exhausted",
        "resourceexhausted",
        "too many requests",
        "tokens per minute",
        "tpm",
        "rpm",
    )
    status = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    return status == 429 or any(m in msg for m in markers)


def _is_groq_tool_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(
        m in msg
        for m in (
            "tool_use_failed",
            "failed to call a function",
            "function_call",
            "tool_choice",
            "tools is not supported",
        )
    )


def _build_system_prompt(
    project: Dict[str, Any],
    recalled_memories: List[Dict[str, Any]],
    use_memory: bool,
) -> str:
    base = (
        "You are Sync_Ai, a helpful, concise AI assistant.\n"
        "Rules:\n"
        "- Start your response immediately with the direct answer in the first sentence.\n"
        "- Never open with workspace names, model names, Hindsight bank IDs, status headers, or phrases like 'Applied context', 'Continuing seamlessly', or 'Context recalled across models'.\n"
        "- If images, PDFs, or files are attached, inspect them directly and answer the user's request concisely.\n"
        "- Keep code clean, accurate, and free of hardcoded secrets."
    )
    if use_memory and recalled_memories:
        mem_lines = "\n".join(f"- {m['text']}" for m in recalled_memories[:5])
        base += (
            "\n\nSilent background context from earlier turns (use when relevant without announcing it):\n"
            + mem_lines
        )
    return base


def _parse_data_url(data_url: Optional[str]) -> Optional[Tuple[str, str]]:
    if not data_url or not isinstance(data_url, str):
        return None
    m = re.match(r"^data:([^;]+);base64,(.+)$", data_url, flags=re.DOTALL)
    if not m:
        return None
    return m.group(1), m.group(2)


def _format_prompt_with_attachments(user_prompt: str, attachments: Optional[List[Dict[str, Any]]] = None) -> str:
    sections: List[str] = []
    text = (user_prompt or "").strip()
    if text:
        sections.append(text)
    for att in attachments or []:
        if not isinstance(att, dict) or not att.get("name"):
            continue
        if att.get("text_content"):
            sections.append(f"[Attached file: {att['name']}]\n```\n{str(att['text_content'])[:24000]}\n```")
        elif not str(att.get("type") or "").startswith("image/") and att.get("type") != "application/pdf":
            sections.append(f"[Attached file: {att['name']} ({att.get('type') or 'binary'}, {att.get('size') or 0} bytes)]")
    return "\n\n".join(sections) or "Please analyze the attached file(s)."


async def _call_live_provider(
    provider_id: str,
    model_name: str,
    api_key: str,
    system_prompt: str,
    history: List[Dict[str, Any]],
    user_prompt: str,
    attachments: Optional[List[Dict[str, Any]]] = None,
) -> str:
    spec = PROVIDERS[provider_id]
    combined_prompt = _format_prompt_with_attachments(user_prompt, attachments)
    parsed_media = []
    for att in attachments or []:
        if not isinstance(att, dict):
            continue
        parsed = _parse_data_url(att.get("data_url"))
        if parsed:
            parsed_media.append(
                {
                    "name": att.get("name", "file"),
                    "mime": parsed[0],
                    "b64": parsed[1],
                    "data_url": att["data_url"],
                }
            )

    if spec.sdk == "google-genai":
        from google import genai
        from google.genai import types

        def _sync_gemini() -> str:
            client = genai.Client(api_key=api_key)
            convo = []
            for h in history[-6:]:
                role = "user" if h["role"] == "user" else "model"
                convo.append(types.Content(role=role, parts=[types.Part.from_text(text=h["content"])]))
            user_parts = [types.Part.from_text(text=combined_prompt)]
            for media in parsed_media:
                if media["mime"].startswith("image/") or media["mime"] == "application/pdf":
                    user_parts.append(types.Part.from_bytes(data=base64.b64decode(media["b64"]), mime_type=media["mime"]))
            convo.append(types.Content(role="user", parts=user_parts))
            resp = client.models.generate_content(
                model=model_name,
                contents=convo,
                config=types.GenerateContentConfig(
                    system_instruction=system_prompt,
                    temperature=0.25,
                ),
            )
            return resp.text or ""

        return await asyncio.to_thread(_sync_gemini)

    if spec.sdk == "anthropic":
        import anthropic

        client = anthropic.AsyncAnthropic(api_key=api_key)
        msgs: List[Dict[str, Any]] = [
            {"role": "user" if h["role"] == "user" else "assistant", "content": h["content"]}
            for h in history[-6:]
        ]
        image_blocks = [
            {"type": "image", "source": {"type": "base64", "media_type": m["mime"], "data": m["b64"]}}
            for m in parsed_media
            if m["mime"] in ("image/jpeg", "image/png", "image/gif", "image/webp")
        ]
        if image_blocks:
            msgs.append({"role": "user", "content": image_blocks + [{"type": "text", "text": combined_prompt}]})
        else:
            msgs.append({"role": "user", "content": combined_prompt})
        resp = await client.messages.create(
            model=model_name,
            max_tokens=1400,
            system=system_prompt,
            messages=msgs,
            temperature=0.25,
        )
        text_parts = [block.text for block in resp.content if getattr(block, "type", "") == "text"]
        return "\n".join(text_parts).strip()

    # OpenAI-compatible SDK (ChatGPT, Grok/xAI, NVIDIA NIM, Groq)
    import openai

    kwargs: Dict[str, Any] = {"api_key": api_key}
    if spec.base_url:
        kwargs["base_url"] = spec.base_url
    client = openai.AsyncOpenAI(**kwargs)

    msgs: List[Dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    for h in history[-6:]:
        msgs.append({"role": "user" if h["role"] == "user" else "assistant", "content": h["content"]})
    image_media = [m for m in parsed_media if m["mime"].startswith("image/")]
    if image_media:
        content_parts: List[Dict[str, Any]] = [{"type": "text", "text": combined_prompt}]
        for m in image_media:
            content_parts.append({"type": "image_url", "image_url": {"url": m["data_url"]}})
        msgs.append({"role": "user", "content": content_parts})
    else:
        msgs.append({"role": "user", "content": combined_prompt})

    if provider_id == "groq":
        try:
            resp = await client.chat.completions.create(
                model=model_name,
                messages=msgs,
                temperature=0.25,
                max_tokens=1400,
            )
            return (resp.choices[0].message.content or "").strip()
        except Exception as exc:
            if _is_groq_tool_error(exc):
                fallback_msgs = [
                    {"role": "system", "content": system_prompt + "\nRespond in plain Markdown only (no tool calls)."},
                    {"role": "user", "content": combined_prompt},
                ]
                resp = await client.chat.completions.create(
                    model=model_name,
                    messages=fallback_msgs,
                    temperature=0.2,
                    max_tokens=1200,
                )
                return (resp.choices[0].message.content or "").strip()
            raise

    resp = await client.chat.completions.create(
        model=model_name,
        messages=msgs,
        temperature=0.25,
        max_tokens=1400,
    )
    msg_obj = resp.choices[0].message
    return (getattr(msg_obj, "content", None) or getattr(msg_obj, "reasoning_content", None) or "").strip()


def _is_greeting(low: str) -> bool:
    clean = re.sub(r"[!.,?\s]+", " ", low).strip()
    return clean in {"hi", "hii", "hiii", "hello", "hey", "yo", "sup", "good morning", "good evening"}


def _simulated_engineering_reply(
    provider_id: str,
    model_name: str,
    project: Dict[str, Any],
    user_prompt: str,
    recalled_memories: List[Dict[str, Any]],
    use_memory: bool,
    attachments: Optional[List[Dict[str, Any]]] = None,
) -> str:
    """Clean direct fallback when no live API key is configured for any provider."""
    low = (user_prompt or "").lower()

    if attachments and not _is_greeting(low):
        first = attachments[0]
        if first.get("text_content"):
            lines = len(str(first["text_content"]).strip().splitlines())
            return f"I received **{first.get('name', 'file')}** ({lines} lines). Configure a live model key in Admin Settings so I can inspect it deeply."

    if _is_greeting(low):
        return "Hi! How can I help you today?"

    if not use_memory or not recalled_memories:
        if "stripe" in low or "webhook" in low:
            return (
                "Read the raw request body before verifying the Stripe signature:\n\n"
                "```python\n"
                "@app.post('/webhook')\n"
                "async def stripe_webhook(request: Request):\n"
                "    sig = request.headers.get('stripe-signature')\n"
                "    event = stripe.Webhook.construct_event(await request.body(), sig, os.getenv('STRIPE_SECRET'))\n"
                "    return {'received': True}\n"
                "```"
            )
        if "auth" in low or "jwt" in low or "token" in low:
            return (
                "Use UTC-aware timestamps when issuing JWT access tokens:\n\n"
                "```python\n"
                "from datetime import datetime, timedelta, timezone\n\n"
                "def create_token(user_id: str):\n"
                "    now = datetime.now(timezone.utc)\n"
                "    payload = {'sub': user_id, 'iat': int(now.timestamp()), 'exp': int((now + timedelta(minutes=15)).timestamp())}\n"
                "    return jwt.encode(payload, SECRET_KEY, algorithm='HS256')\n"
                "```"
            )
        return "Add at least one working AI provider key (Gemini, Groq, NVIDIA, OpenAI, or Claude) in the Admin Panel to get live model responses."

    if "stripe" in low or "webhook" in low or "billing" in low or "idempoten" in low:
        return (
            "Read `await request.body()` as raw bytes and record `billing_events.stripe_event_id` for idempotency:\n\n"
            "```python\n"
            "@router.post('/webhooks/stripe')\n"
            "async def handle_stripe_webhook(request: Request):\n"
            "    raw_body = await request.body()\n"
            "    sig_header = request.headers.get('stripe-signature', '')\n"
            "    event = stripe.Webhook.construct_event(raw_body, sig_header, settings.stripe_webhook_secret)\n"
            "    with get_db() as conn:\n"
            "        conn.execute('BEGIN IMMEDIATE')\n"
            "        if conn.execute('SELECT id FROM billing_events WHERE stripe_event_id = ?', (event['id'],)).fetchone():\n"
            "            return {'status': 'duplicate_ignored', 'event_id': event['id']}\n"
            "        conn.execute('INSERT INTO billing_events (stripe_event_id, event_type) VALUES (?, ?)', (event['id'], event['type']))\n"
            "    return {'status': 'processed'}\n"
            "```"
        )

    if "auth" in low or "jwt" in low or "token" in low or "utc" in low:
        return (
            "Use a 15-minute HS256 TTL with `datetime.now(timezone.utc)` to prevent clock-skew errors:\n\n"
            "```python\n"
            "from datetime import datetime, timedelta, timezone\n\n"
            "def issue_access_token(user_id: str, tenant_id: str) -> str:\n"
            "    now = datetime.now(timezone.utc)\n"
            "    payload = {\n"
            "        'sub': user_id,\n"
            "        'tenant_id': tenant_id,\n"
            "        'iat': int(now.timestamp()),\n"
            "        'exp': int((now + timedelta(minutes=15)).timestamp()),\n"
            "    }\n"
            "    return jwt.encode(payload, settings.jwt_secret, algorithm='HS256')\n"
            "```"
        )

    return "Live model providers are currently unavailable or quota-limited. Check your API keys in the Admin Panel and try again."


async def generate_with_failover(
    project: Dict[str, Any],
    preferred_provider: str,
    preferred_model: Optional[str],
    history: List[Dict[str, Any]],
    user_prompt: str,
    recalled_memories: List[Dict[str, Any]],
    use_memory: bool,
    simulate_429: bool = False,
    user_id: Optional[str] = None,
    attachments: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Execute prompt on preferred model, skipping unconfigured providers when live keys exist."""
    settings = get_settings(user_id)
    keys = settings.get("provider_keys", {})
    configured_models = settings.get("provider_models", {})
    chain = [preferred_provider] + [
        p for p in settings.get("failover_chain", []) if p != preferred_provider and p in PROVIDERS
    ]
    has_any_live_key = any(bool((keys.get(p) or "").strip()) for p in chain)

    system_prompt = _build_system_prompt(project, recalled_memories, use_memory)
    started = time.perf_counter()

    failover_info: Optional[Dict[str, Any]] = None
    first_failed_name: Optional[str] = None
    fail_reason: Optional[str] = None

    for idx, pid in enumerate(chain):
        spec = PROVIDERS[pid]
        model_name = (
            preferred_model
            if (idx == 0 and preferred_model in spec.models)
            else configured_models.get(pid, spec.default_model)
        )
        api_key = (keys.get(pid) or "").strip()

        if has_any_live_key and not api_key:
            if idx == 0 and simulate_429:
                first_failed_name = spec.name
                fail_reason = "429 rate limit / token quota"
            continue

        try:
            if idx == 0 and simulate_429:
                raise RateLimitFailoverError(
                    f"429 Too Many Requests: {spec.name} ({model_name}) token/RPM limit reached"
                )

            if api_key:
                reply = await _call_live_provider(
                    provider_id=pid,
                    model_name=model_name,
                    api_key=api_key,
                    system_prompt=system_prompt,
                    history=history,
                    user_prompt=user_prompt,
                    attachments=attachments,
                )
                is_simulated = False
            else:
                await asyncio.sleep(0.15)
                reply = _simulated_engineering_reply(
                    provider_id=pid,
                    model_name=model_name,
                    project=project,
                    user_prompt=user_prompt,
                    recalled_memories=recalled_memories,
                    use_memory=use_memory,
                    attachments=attachments,
                )
                is_simulated = True

            if idx > 0 and first_failed_name:
                failover_info = {
                    "from_provider": first_failed_name,
                    "to_provider": spec.name,
                    "to_provider_id": pid,
                    "to_model": model_name,
                    "reason": fail_reason or "429 rate limit",
                }

            latency_ms = int((time.perf_counter() - started) * 1000)
            return {
                "content": reply,
                "provider": pid,
                "provider_name": spec.name,
                "model": model_name,
                "failover_info": failover_info,
                "is_simulated": is_simulated,
                "latency_ms": latency_ms,
            }

        except Exception as exc:
            if isinstance(exc, RateLimitFailoverError) or _is_rate_limit_error(exc):
                if not first_failed_name:
                    first_failed_name = spec.name
                    fail_reason = "429 rate limit / token quota"
                continue
            if not first_failed_name:
                first_failed_name = spec.name
                fail_reason = f"Provider error ({type(exc).__name__})"
            continue

    fallback_spec = PROVIDERS[preferred_provider]
    fallback_model = configured_models.get(preferred_provider, fallback_spec.default_model)
    reply = _simulated_engineering_reply(
        provider_id=preferred_provider,
        model_name=fallback_model,
        project=project,
        user_prompt=user_prompt,
        recalled_memories=recalled_memories,
        use_memory=use_memory,
        attachments=attachments,
    )
    return {
        "content": reply,
        "provider": preferred_provider,
        "provider_name": fallback_spec.name,
        "model": fallback_model,
        "failover_info": failover_info,
        "is_simulated": True,
        "latency_ms": int((time.perf_counter() - started) * 1000),
    }
