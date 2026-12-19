"""Configuration and provider catalog for Relay (MindBridge AI)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DB_PATH = BASE_DIR / "relay.db"
FRONTEND_DIR = BASE_DIR / "frontend"

HINDSIGHT_CLOUD_API_URL = "https://api.hindsight.ai"
HINDSIGHT_CLOUD_UI_URL = "https://ui.hindsight.vectorize.io"
HINDSIGHT_LOCAL_API_URL = "http://localhost:8888"
HINDSIGHT_LOCAL_UI_URL = "http://localhost:9999"
HINDSIGHT_PROMO_CODE = "MEMHACK1218"
BAND_AI_DOCS_URL = "https://www.band.ai"
DEFAULT_ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "starboitelugugamer@gmail.com").strip().lower()


@dataclass(frozen=True)
class ProviderSpec:
    id: str
    name: str
    short_name: str
    badge_color: str
    badge_bg: str
    default_model: str
    models: List[str]
    sdk: str
    env_var: str
    base_url: str | None = None
    free_tier_note: str = ""
    tagline: str = ""


PROVIDERS: Dict[str, ProviderSpec] = {
    "gemini": ProviderSpec(
        id="gemini",
        name="Gemini",
        short_name="Gemini",
        badge_color="#38bdf8",
        badge_bg="rgba(56, 189, 248, 0.14)",
        default_model="gemini-3.5-flash-lite",
        models=["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite-preview"],
        sdk="google-genai",
        env_var="GEMINI_API_KEY",
        free_tier_note="Free tier in Google AI Studio",
        tagline="Fast architecture & multimodal reasoning",
    ),
    "claude": ProviderSpec(
        id="claude",
        name="Claude",
        short_name="Claude",
        badge_color="#fb923c",
        badge_bg="rgba(251, 146, 60, 0.14)",
        default_model="claude-sonnet-4-20250514",
        models=["claude-sonnet-4-20250514", "claude-3-5-haiku-latest"],
        sdk="anthropic",
        env_var="ANTHROPIC_API_KEY",
        free_tier_note="Anthropic Console credits",
        tagline="Deep refactoring & surgical debugging",
    ),
    "chatgpt": ProviderSpec(
        id="chatgpt",
        name="ChatGPT",
        short_name="ChatGPT",
        badge_color="#34d399",
        badge_bg="rgba(52, 211, 153, 0.14)",
        default_model="gpt-4o-mini",
        models=["gpt-4o-mini", "gpt-4o", "o3-mini"],
        sdk="openai",
        env_var="OPENAI_API_KEY",
        free_tier_note="OpenAI API tier",
        tagline="Generalist code generation & tests",
    ),
    "grok": ProviderSpec(
        id="grok",
        name="Grok",
        short_name="Grok",
        badge_color="#e2e8f0",
        badge_bg="rgba(226, 232, 240, 0.12)",
        default_model="grok-3-mini",
        models=["grok-3-mini", "grok-3"],
        sdk="openai",
        env_var="XAI_API_KEY",
        base_url="https://api.x.ai/v1",
        free_tier_note="xAI developer credits",
        tagline="Concise API & systems diagnostics",
    ),
    "nvidia": ProviderSpec(
        id="nvidia",
        name="NVIDIA NIM",
        short_name="NVIDIA",
        badge_color="#a3e635",
        badge_bg="rgba(163, 230, 53, 0.14)",
        default_model="qwen/qwen4-35b-a3b",
        models=[
            "qwen/qwen4-35b-a3b",
            "z-ai/glm-5.3-flash",
            "minimaxai/minimax-m3.1-flash",
            "nvidia/nemotron-3.5-lightning-30b-a3b",
        ],
        sdk="openai",
        env_var="NVIDIA_API_KEY",
        base_url="https://integrate.api.nvidia.com/v1",
        free_tier_note="Free NIM API credits at build.nvidia.com",
        tagline="Open-weights inference at NIM speed",
    ),
    "groq": ProviderSpec(
        id="groq",
        name="Groq",
        short_name="Groq",
        badge_color="#f472b6",
        badge_bg="rgba(244, 114, 182, 0.14)",
        default_model="openai/gpt-oss-120b",
        models=["openai/gpt-oss-120b", "qwen/qwen3-32b"],
        sdk="openai",
        env_var="GROQ_API_KEY",
        base_url="https://api.groq.com/openai/v1",
        free_tier_note="Free tier (recommended: gpt-oss-120b & qwen3-32b)",
        tagline="Ultra-low-latency LPU burst coding",
    ),
}

DEFAULT_FAILOVER_CHAIN: List[str] = [
    p.strip()
    for p in os.getenv("DEFAULT_FAILOVER_CHAIN", "gemini,groq,nvidia,claude,chatgpt,grok").split(",")
    if p.strip() in PROVIDERS
] or ["gemini", "groq", "nvidia", "claude", "chatgpt", "grok"]
