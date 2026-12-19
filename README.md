# Sync_Ai

> **Multi-model AI coding workspace where every model shares one persistent, learning memory backend powered by [Hindsight](https://github.com/hindsightai/hindsight).**

Built for **HackwithHyderabad 4.0 ("AI Agents That Learn Using Hindsight")**.

---

## Why Sync_Ai?

Developers & vibe-coders hit two productivity walls every day:
1. **Context Amnesia Across Models:** Switching from Gemini to Claude or Groq means re-explaining your database schema, auth conventions, and past bugfixes from scratch.
2. **Mid-Sprint 429 / Token-Limit Walls:** Hitting a rate limit mid-feature forces you to stop or start over in another tab with zero context.

**Sync_Ai solves both** by placing a single Hindsight `bank_id` per project underneath a Gemini-inspired dark glassmorphic workspace with an inline model switcher pill and zero-stop automatic 429 failover.

---

## Architecture

- **Frontend:** Vanilla HTML, CSS, JavaScript (zero build step, instant load).
- **Backend:** FastAPI + SQLite (`relay.db` in WAL mode) + `hindsight-client`.
- **Memory Engine:** Hindsight (`aretain`, `arecall`, `areflect`, `acreate_bank`) with:
  - **Secret Stripping (`backend/security.py`):** Automatically redacts API keys, Stripe live/webhook secrets, Bearer tokens, and DB passwords before persisting to Hindsight.
  - **Structured JSON Outcome Distillation (`backend/memory_engine.py`):** Extracts `intent`, `decision`, `files_touched`, `bugs_identified`, and `conventions_learned` on every interaction.
  - **Before/After Learning Curve:** Interaction 1 (Generic Baseline) → Interaction 5 (Schema & Bug Recall) → Interaction 20 (Codebase & Style Mastery), plus a live **With Hindsight vs Without Memory** toggle and **A/B Compare** mode.
- **LLM Router (`backend/llm_router.py`):**
  - **Gemini** (`google-genai`)
  - **Claude** (`anthropic`)
  - **ChatGPT / OpenAI** (`openai`)
  - **Grok / xAI** (`openai` client, `base_url="https://api.x.ai/v1"`)
  - **NVIDIA NIM** (`openai` client, `base_url="https://integrate.api.nvidia.com/v1"`)
  - **Groq** (`openai` client, `base_url="https://api.groq.com/openai/v1"`, free-tier models `openai/gpt-oss-120b` & `qwen/qwen3-32b`, wrapped with `try/except` fallback handling for Groq `tool_use_failed` / function-calling errors).

---

## Quickstart

### 1. Install Dependencies
```bash
pip install -r requirements.txt
```

### 2. Configure Hindsight (Cloud or Self-Hosted Docker)

**Option A — Hindsight Cloud (Recommended for Hackathon)**
1. Sign in at `https://ui.hindsight.vectorize.io` (use promo code **`MEMHACK1218`** for \$50 free credits).
2. Set in `.env` or the UI Settings modal:
   ```env
   HINDSIGHT_BASE_URL=https://api.hindsight.ai
   HINDSIGHT_API_KEY=hs_your_key
   ```

**Option B — Self-Hosted Docker**
Run Hindsight locally (`http://localhost:8888` API, Control Plane UI `http://localhost:9999`), and leave `HINDSIGHT_BASE_URL=http://localhost:8888`.
*(Note: If no Hindsight server is running yet, Sync_Ai automatically runs in Local Mirror Fallback mode so you can still demo every feature immediately.)*

### 3. Run Sync_Ai Locally
```bash
uvicorn backend.main:app --reload --port 8000
```
Open **http://localhost:8000** in your browser.

---

## Live Edge Deployment (Cloudflare Workers + D1)

Sync_Ai is also deployed live on **Cloudflare Workers + D1**:
- **Live URL:** https://syncai.starnodes.fun
- **Worker Runtime:** `cloudflare-worker/` (`relay-mindbridge`, ESM modules + Cloudflare D1 `relay-mindbridge-db`)
- **Cloudflare Domain Rule:** Subdomain-scoped Configuration Rule sets Security Level to `medium` for `syncai.starnodes.fun` (and redirects `mindbridge.starnodes.fun` → `syncai.starnodes.fun`) so browser visitors and `/api/*` requests work directly without affecting other `starnodes.fun` subdomains.

---

## Band AI Desktop Compatibility

Sync_Ai pairs cleanly alongside **[Band AI Desktop](https://www.band.ai)**:
- Band AI handles desktop/voice agent workflows on your workstation while Sync_Ai serves as your multi-model web AI workspace.
- Both tools can point to the same project `bank_id` in Hindsight so insights learned in desktop sessions surface automatically inside Sync_Ai — and vice versa.

---

## Live Judge Demo Walkthrough

1. **Multi-User Isolation & Security:** Each user signs into a private workspace (`My Workspace`) while admin-only API keys, email settings, and user management live safely inside **Admin Panel**.
2. **Cross-Model Shared Memory:** Teach a fact or project requirement in **Gemini** (`3.5 Flash Lite`), open the **Memory** drawer to inspect the secret-stripped, distilled memory card, then switch inline to **Groq** or **NVIDIA NIM** and ask a follow-up — zero re-explaining required.
3. **Zero-Stop 429 Failover:** Whenever a model hits a `429` rate limit (or lacks a key), Sync_Ai automatically continues down the configured failover chain with full Hindsight context preserved.
4. **Multimodal & Voice:** Attach images, PDFs, or source files, dictate prompts with **Voice-to-Text**, and toggle **Voice Chat** (`Listen` / auto-speak) for spoken responses.
5. **Memory Synthesis:** Click **Reflect** inside the Memory drawer to trigger Hindsight `reflect()` across all stored interactions.
