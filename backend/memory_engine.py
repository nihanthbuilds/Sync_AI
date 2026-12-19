"""Hindsight memory engine with secret stripping, structured outcome distillation, and graceful fallback."""

from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional, Tuple

import httpx
from hindsight_client import Hindsight

from backend.config import HINDSIGHT_CLOUD_UI_URL, HINDSIGHT_LOCAL_UI_URL
from backend.database import (
    get_settings,
    increment_project_interaction,
    list_memory_mirror,
    save_memory_mirror,
)
from backend.security import strip_secrets, strip_secrets_from_dict

_FILE_PATH_RE = re.compile(r"\b(?:[a-zA-Z0-9_\-]+/)+[a-zA-Z0-9_\-]+\.(?:py|js|ts|sql|json|md|yaml|yml)\b|\b[a-zA-Z0-9_\-]+\.(?:py|sql|js|ts)\b")


def _build_client(settings: Dict[str, Any]) -> Hindsight:
    base_url = (settings.get("hindsight_base_url") or "http://localhost:8888").rstrip("/")
    api_key = (settings.get("hindsight_api_key") or "").strip() or None
    return Hindsight(base_url=base_url, api_key=api_key, timeout=6.0, max_attempts=1)


async def check_hindsight_health(user_id: Optional[str] = None) -> Dict[str, Any]:
    settings = get_settings(user_id)
    base_url = (settings.get("hindsight_base_url") or "http://localhost:8888").rstrip("/")
    mode = settings.get("hindsight_mode", "docker")
    control_plane = HINDSIGHT_CLOUD_UI_URL if mode == "cloud" else HINDSIGHT_LOCAL_UI_URL

    headers: Dict[str, str] = {}
    api_key = (settings.get("hindsight_api_key") or "").strip()
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    connected = False
    version = None
    detail = "Local Mirror active (start Hindsight Docker on :8888 or add Cloud key in Settings)"

    try:
        async with httpx.AsyncClient(timeout=2.2) as http:
            for path in ("/health", "/version", "/v1/health"):
                try:
                    resp = await http.get(f"{base_url}{path}", headers=headers)
                    if resp.status_code < 400:
                        connected = True
                        try:
                            data = resp.json()
                            version = data.get("version") or data.get("status") or "online"
                        except Exception:
                            version = "online"
                        detail = f"Connected to Hindsight ({'Cloud' if mode == 'cloud' else 'Docker'})"
                        break
                except Exception:
                    continue
    except Exception:
        pass

    return {
        "connected": connected,
        "mode": mode,
        "base_url": base_url,
        "control_plane_url": control_plane,
        "version": version,
        "detail": detail,
    }


async def ensure_bank(bank_id: str, project_name: str, description: str, user_id: Optional[str] = None) -> bool:
    settings = get_settings(user_id)
    client = _build_client(settings)
    try:
        await client.acreate_bank(
            bank_id=bank_id,
            name=project_name,
            mission=f"Persistent engineering memory bank for {project_name}: {description}",
            enable_observations=True,
        )
        return True
    except Exception:
        return False
    finally:
        try:
            await client.aclose()
        except Exception:
            pass


def _score_local_memory(query: str, content: str, tags: List[str], interaction_num: int) -> float:
    q_tokens = set(re.findall(r"[a-z0-9_]+", query.lower()))
    c_tokens = set(re.findall(r"[a-z0-9_]+", (content + " " + " ".join(tags)).lower()))
    if not q_tokens:
        return 0.5
    overlap = len(q_tokens & c_tokens)
    jaccard_like = overlap / max(1, min(len(q_tokens), 6))
    recency_boost = min(0.18, interaction_num * 0.008)
    return round(min(0.99, 0.35 + jaccard_like * 0.55 + recency_boost), 2)


async def recall_memories(
    project_id: str,
    bank_id: str,
    query: str,
    limit: int = 5,
    user_id: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], str]:
    """Recall memories from Hindsight server first, falling back seamlessly to local SQLite mirror."""
    settings = get_settings(user_id)
    client = _build_client(settings)
    sanitized_query, _ = strip_secrets(query)

    recalled: List[Dict[str, Any]] = []
    engine_source = "local-mirror"

    try:
        resp = await client.arecall(
            bank_id=bank_id,
            query=sanitized_query,
            max_tokens=2048,
            budget="mid",
            include_entities=True,
        )
        results = getattr(resp, "results", None) or []
        for item in results[:limit]:
            text = getattr(item, "text", None) or str(item)
            mtype = getattr(item, "type", None) or "experience"
            score = getattr(item, "score", None)
            recalled.append(
                {
                    "text": text,
                    "type": mtype,
                    "score": round(float(score), 2) if score is not None else 0.91,
                    "source": f"hindsight:{bank_id}",
                }
            )
        if recalled:
            engine_source = "hindsight-live"
    except Exception:
        engine_source = "local-mirror"
    finally:
        try:
            await client.aclose()
        except Exception:
            pass

    if not recalled:
        mirror_items = list_memory_mirror(project_id)
        scored = []
        for m in mirror_items:
            score = _score_local_memory(sanitized_query, m["content"], m.get("tags", []), m.get("interaction_number", 1))
            scored.append((score, m))
        scored.sort(key=lambda pair: pair[0], reverse=True)
        for score, m in scored[:limit]:
            recalled.append(
                {
                    "text": m["content"],
                    "type": m["memory_type"],
                    "score": score,
                    "source": f"hindsight-bank:{bank_id}",
                    "distilled": m.get("distilled"),
                }
            )

    return recalled, engine_source


def distill_structured_outcome(
    user_prompt: str,
    assistant_reply: str,
    provider: str,
    model: str,
) -> Tuple[Dict[str, Any], int]:
    """Distill a clean structured JSON engineering outcome and strip all secrets."""
    combined = f"{user_prompt}\n{assistant_reply}"
    files = sorted(set(_FILE_PATH_RE.findall(combined)))[:8]

    bugs: List[str] = []
    for line in combined.splitlines():
        low = line.lower()
        if any(k in low for k in ("error", "exception", "locked", "signatureverification", "429", "expired", "bug")):
            cleaned = line.strip(" -*`#")
            if 10 < len(cleaned) < 160:
                bugs.append(cleaned)
            if len(bugs) >= 3:
                break

    conventions: List[str] = []
    for line in assistant_reply.splitlines():
        low = line.lower()
        if any(k in low for k in ("always ", "must ", "standardize", "pragma ", "await request.body", "timezone.utc", "wal")):
            cleaned = line.strip(" -*`")
            if 12 < len(cleaned) < 180:
                conventions.append(cleaned)
            if len(conventions) >= 3:
                break

    first_sentence = assistant_reply.strip().split("\n")[0][:180]
    raw_outcome = {
        "intent": user_prompt.strip()[:140],
        "decision": first_sentence,
        "provider_used": f"{provider}/{model}",
        "files_touched": files,
        "bugs_identified": bugs,
        "conventions_learned": conventions,
        "confidence": 0.92,
    }
    sanitized_outcome, redactions = strip_secrets_from_dict(raw_outcome)
    return sanitized_outcome, len(redactions)


async def retain_interaction(
    project_id: str,
    bank_id: str,
    user_prompt: str,
    assistant_reply: str,
    provider: str,
    model: str,
    user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Strip secrets, distill structured JSON outcome, and retain into Hindsight + local audit mirror."""
    clean_prompt, p_redactions = strip_secrets(user_prompt)
    clean_reply, r_redactions = strip_secrets(assistant_reply)
    distilled, d_redactions = distill_structured_outcome(clean_prompt, clean_reply, provider, model)
    total_redactions = len(p_redactions) + len(r_redactions) + d_redactions

    interaction_num = increment_project_interaction(project_id)

    memory_summary = (
        f"[Interaction #{interaction_num} via {provider}/{model}] "
        f"Intent: {distilled['intent']}. "
        f"Decision: {distilled['decision']} "
        + (f"Files: {', '.join(distilled['files_touched'])}. " if distilled["files_touched"] else "")
        + (f"Conventions: {'; '.join(distilled['conventions_learned'])}." if distilled["conventions_learned"] else "")
    ).strip()

    tags = ["relay", provider, f"step-{interaction_num}"]
    if distilled["files_touched"]:
        tags.append("codebase")
    if distilled["bugs_identified"]:
        tags.append("bugfix")

    settings = get_settings(user_id)
    client = _build_client(settings)
    synced = False
    try:
        await client.aretain(
            bank_id=bank_id,
            content=memory_summary,
            context=f"relay_coding_session:{provider}",
            metadata={
                "provider": provider,
                "model": model,
                "interaction": str(interaction_num),
                "distilled_json": json.dumps(distilled),
            },
            tags=tags,
        )
        synced = True
    except Exception:
        synced = False
    finally:
        try:
            await client.aclose()
        except Exception:
            pass

    mirror_record = save_memory_mirror(
        project_id=project_id,
        bank_id=bank_id,
        memory_type="experience" if not distilled["bugs_identified"] else "bugfix",
        content=memory_summary,
        context=f"relay_coding_session:{provider}",
        tags=tags,
        distilled=distilled,
        hindsight_synced=synced,
        redactions_count=total_redactions,
        interaction_number=interaction_num,
    )

    return {
        "memory": mirror_record,
        "distilled_outcome": distilled,
        "redactions_count": total_redactions,
        "hindsight_synced": synced,
        "interaction_number": interaction_num,
    }


async def reflect_on_bank(project_id: str, bank_id: str, query: str, user_id: Optional[str] = None) -> Dict[str, Any]:
    """Call Hindsight reflect() to synthesize higher-order engineering conclusions, with local synthesis fallback."""
    settings = get_settings(user_id)
    client = _build_client(settings)
    clean_query, _ = strip_secrets(query)

    try:
        resp = await client.areflect(
            bank_id=bank_id,
            query=clean_query,
            budget="low",
            include_facts=True,
        )
        text = getattr(resp, "text", None) or getattr(resp, "answer", None) or str(resp)
        return {
            "source": "hindsight-reflect",
            "bank_id": bank_id,
            "reflection": text,
        }
    except Exception:
        memories = list_memory_mirror(project_id)
        if not memories:
            return {
                "source": "local-reflect-fallback",
                "bank_id": bank_id,
                "reflection": f"Bank `{bank_id}` is at Interaction 1 with no accumulated memories yet.",
            }
        bullets = "\n".join(f"- [{m['memory_type']}] {m['content']}" for m in memories[:6])
        return {
            "source": "local-reflect-fallback",
            "bank_id": bank_id,
            "reflection": (
                f"Synthesized from {len(memories)} retained engineering records in `{bank_id}`:\n\n{bullets}"
            ),
        }
    finally:
        try:
            await client.aclose()
        except Exception:
            pass
