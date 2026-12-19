"""Secret stripping and sanitization before persisting memories to Hindsight."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Dict, List, Tuple


@dataclass(frozen=True)
class SecretPattern:
    label: str
    regex: re.Pattern[str]


_SECRET_PATTERNS: List[SecretPattern] = [
    SecretPattern("STRIPE_LIVE_KEY", re.compile(r"\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b")),
    SecretPattern("STRIPE_WEBHOOK_SECRET", re.compile(r"\bwhsec_[A-Za-z0-9]{16,}\b")),
    SecretPattern("ANTHROPIC_KEY", re.compile(r"\bsk-ant-[A-Za-z0-9\-_]{16,}\b")),
    SecretPattern("OPENAI_OR_PROJECT_KEY", re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9\-_]{20,}\b")),
    SecretPattern("GEMINI_API_KEY", re.compile(r"\b(?:AIza[0-9A-Za-z\-_]{28,}|AQ\.[A-Za-z0-9\-_]{20,})\b")),
    SecretPattern("GROQ_API_KEY", re.compile(r"\bgsk_[A-Za-z0-9]{20,}\b")),
    SecretPattern("XAI_API_KEY", re.compile(r"\bxai-[A-Za-z0-9\-_]{20,}\b")),
    SecretPattern("NVIDIA_API_KEY", re.compile(r"\bnvapi-[A-Za-z0-9\-_]{20,}\b")),
    SecretPattern("HINDSIGHT_KEY", re.compile(r"\bhsk?_[A-Za-z0-9\-_]{16,}\b")),
    SecretPattern("AWS_ACCESS_KEY", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    SecretPattern("GITHUB_TOKEN", re.compile(r"\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b")),
    SecretPattern(
        "BEARER_TOKEN",
        re.compile(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*"),
    ),
    SecretPattern(
        "DB_URI_CREDENTIALS",
        re.compile(r"(?i)\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis)://[^:\s]+:[^@\s]+@"),
    ),
    SecretPattern(
        "ENV_SECRET_ASSIGNMENT",
        re.compile(
            r"(?i)\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY)[A-Z0-9_]*)\s*=\s*['\"]?([A-Za-z0-9\-._~+/=]{10,})['\"]?"
        ),
    ),
]


def strip_secrets(text: str) -> Tuple[str, List[Dict[str, Any]]]:
    """Redact API keys, tokens, webhook secrets, and DB passwords before Hindsight retain().

    Returns (sanitized_text, redactions_list).
    """
    if not text:
        return text, []

    sanitized = text
    redactions: List[Dict[str, Any]] = []

    for pat in _SECRET_PATTERNS:
        if pat.label == "ENV_SECRET_ASSIGNMENT":
            def _env_sub(match: re.Match[str]) -> str:
                key_name = match.group(1)
                redactions.append({"type": pat.label, "key": key_name})
                return f"{key_name}=[REDACTED:{pat.label}]"

            sanitized = pat.regex.sub(_env_sub, sanitized)
        elif pat.label == "DB_URI_CREDENTIALS":
            def _db_sub(match: re.Match[str]) -> str:
                scheme = match.group(0).split("://", 1)[0]
                redactions.append({"type": pat.label})
                return f"{scheme}://[REDACTED_USER]:[REDACTED_PASSWORD]@"

            sanitized = pat.regex.sub(_db_sub, sanitized)
        elif pat.label == "BEARER_TOKEN":
            matches = pat.regex.findall(sanitized)
            if matches:
                for _ in matches:
                    redactions.append({"type": pat.label})
                sanitized = pat.regex.sub("Bearer [REDACTED:BEARER_TOKEN]", sanitized)
        else:
            matches = pat.regex.findall(sanitized)
            if matches:
                for _ in matches:
                    redactions.append({"type": pat.label})
                sanitized = pat.regex.sub(f"[REDACTED:{pat.label}]", sanitized)

    return sanitized, redactions


def strip_secrets_from_dict(payload: Any) -> Tuple[Any, List[Dict[str, Any]]]:
    """Recursively strip secrets from nested dicts/lists."""
    all_redactions: List[Dict[str, Any]] = []

    def _walk(node: Any) -> Any:
        if isinstance(node, str):
            cleaned, found = strip_secrets(node)
            all_redactions.extend(found)
            return cleaned
        if isinstance(node, list):
            return [_walk(item) for item in node]
        if isinstance(node, dict):
            return {k: _walk(v) for k, v in node.items()}
        return node

    return _walk(payload), all_redactions
