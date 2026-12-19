// === config.js ===
const HINDSIGHT_CLOUD_API_URL = "https://api.hindsight.ai";
const HINDSIGHT_CLOUD_UI_URL = "https://ui.hindsight.vectorize.io";
const HINDSIGHT_LOCAL_API_URL = "http://localhost:8888";
const HINDSIGHT_LOCAL_UI_URL = "http://localhost:9999";
const HINDSIGHT_PROMO_CODE = "MEMHACK1218";
const BAND_AI_DOCS_URL = "https://www.band.ai";
const DEFAULT_ADMIN_EMAIL = "starboitelugugamer@gmail.com";

const PROVIDERS = {
  gemini: {
    id: "gemini",
    name: "Gemini",
    short_name: "Gemini",
    badge_color: "#38bdf8",
    badge_bg: "rgba(56, 189, 248, 0.14)",
    default_model: "gemini-3.5-flash-lite",
    models: ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite-preview"],
    sdk: "google-genai",
    free_tier_note: "Free tier in Google AI Studio",
    tagline: "Fast architecture & multimodal reasoning",
  },
  claude: {
    id: "claude",
    name: "Claude",
    short_name: "Claude",
    badge_color: "#fb923c",
    badge_bg: "rgba(251, 146, 60, 0.14)",
    default_model: "claude-sonnet-4-20250514",
    models: ["claude-sonnet-4-20250514", "claude-3-5-haiku-latest"],
    sdk: "anthropic",
    free_tier_note: "Anthropic Console credits",
    tagline: "Deep refactoring & surgical debugging",
  },
  chatgpt: {
    id: "chatgpt",
    name: "ChatGPT",
    short_name: "ChatGPT",
    badge_color: "#34d399",
    badge_bg: "rgba(52, 211, 153, 0.14)",
    default_model: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "o3-mini"],
    sdk: "openai",
    base_url: "https://api.openai.com/v1",
    free_tier_note: "OpenAI API tier",
    tagline: "Generalist code generation & tests",
  },
  grok: {
    id: "grok",
    name: "Grok",
    short_name: "Grok",
    badge_color: "#e2e8f0",
    badge_bg: "rgba(226, 232, 240, 0.12)",
    default_model: "grok-3-mini",
    models: ["grok-3-mini", "grok-3"],
    sdk: "openai",
    base_url: "https://api.x.ai/v1",
    free_tier_note: "xAI developer credits",
    tagline: "Concise API & systems diagnostics",
  },
  nvidia: {
    id: "nvidia",
    name: "NVIDIA NIM",
    short_name: "NVIDIA",
    badge_color: "#a3e635",
    badge_bg: "rgba(163, 230, 53, 0.14)",
    default_model: "qwen/qwen4-35b-a3b",
    models: [
      "qwen/qwen4-35b-a3b",
      "z-ai/glm-5.3-flash",
      "minimaxai/minimax-m3.1-flash",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
    ],
    sdk: "openai",
    base_url: "https://integrate.api.nvidia.com/v1",
    free_tier_note: "Free NIM API credits at build.nvidia.com",
    tagline: "Open-weights inference at NIM speed",
  },
  groq: {
    id: "groq",
    name: "Groq",
    short_name: "Groq",
    badge_color: "#f472b6",
    badge_bg: "rgba(244, 114, 182, 0.14)",
    default_model: "openai/gpt-oss-120b",
    models: ["openai/gpt-oss-120b", "qwen/qwen3-32b"],
    sdk: "openai",
    base_url: "https://api.groq.com/openai/v1",
    free_tier_note: "Free tier (recommended: gpt-oss-120b & qwen3-32b)",
    tagline: "Ultra-low-latency LPU burst coding",
  },
};

const DEFAULT_FAILOVER_CHAIN = ["gemini", "groq", "nvidia", "claude", "chatgpt", "grok"];

// === security.js ===
const SECRET_PATTERNS = [
  { label: "STRIPE_LIVE_KEY", regex: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { label: "STRIPE_WEBHOOK_SECRET", regex: /\bwhsec_[A-Za-z0-9]{16,}\b/g },
  { label: "ANTHROPIC_KEY", regex: /\bsk-ant-[A-Za-z0-9\-_]{16,}\b/g },
  { label: "OPENAI_OR_PROJECT_KEY", regex: /\bsk-(?:proj-)?[A-Za-z0-9\-_]{20,}\b/g },
  { label: "GEMINI_API_KEY", regex: /\b(?:AIza[0-9A-Za-z\-_]{28,}|AQ\.[A-Za-z0-9\-_]{20,})\b/g },
  { label: "GROQ_API_KEY", regex: /\bgsk_[A-Za-z0-9]{20,}\b/g },
  { label: "XAI_API_KEY", regex: /\bxai-[A-Za-z0-9\-_]{20,}\b/g },
  { label: "NVIDIA_API_KEY", regex: /\bnvapi-[A-Za-z0-9\-_]{20,}\b/g },
  { label: "HINDSIGHT_KEY", regex: /\bhsk?_[A-Za-z0-9\-_]{16,}\b/g },
  { label: "AWS_ACCESS_KEY", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: "GITHUB_TOKEN", regex: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/g },
  { label: "BEARER_TOKEN", regex: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi },
  {
    label: "DB_URI_CREDENTIALS",
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@/gi,
  },
  {
    label: "ENV_SECRET_ASSIGNMENT",
    regex: /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY)[A-Z0-9_]*)\s*=\s*['"]?([A-Za-z0-9\-._~+/=]{10,})['"]?/gi,
  },
];

function stripSecrets(text) {
  if (!text) return { cleaned: text, redactions: [] };
  let sanitized = String(text);
  const redactions = [];

  for (const pat of SECRET_PATTERNS) {
    if (pat.label === "ENV_SECRET_ASSIGNMENT") {
      sanitized = sanitized.replace(pat.regex, (_, keyName) => {
        redactions.push({ type: pat.label, key: keyName });
        return `${keyName}=[REDACTED:${pat.label}]`;
      });
    } else if (pat.label === "DB_URI_CREDENTIALS") {
      sanitized = sanitized.replace(pat.regex, (match) => {
        const scheme = match.split("://")[0];
        redactions.push({ type: pat.label });
        return `${scheme}://[REDACTED_USER]:[REDACTED_PASSWORD]@`;
      });
    } else if (pat.label === "BEARER_TOKEN") {
      sanitized = sanitized.replace(pat.regex, () => {
        redactions.push({ type: pat.label });
        return "Bearer [REDACTED:BEARER_TOKEN]";
      });
    } else {
      sanitized = sanitized.replace(pat.regex, () => {
        redactions.push({ type: pat.label });
        return `[REDACTED:${pat.label}]`;
      });
    }
  }

  return { cleaned: sanitized, redactions };
}

function stripSecretsFromObject(payload) {
  const allRedactions = [];
  function walk(node) {
    if (typeof node === "string") {
      const { cleaned, redactions } = stripSecrets(node);
      allRedactions.push(...redactions);
      return cleaned;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      const out = {};
      for (const [k, v] of Object.entries(node)) out[k] = walk(v);
      return out;
    }
    return node;
  }
  return { cleaned: walk(payload), redactions: allRedactions };
}

// === auth.js ===
const PBKDF2_ITERATIONS = 100000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

let schemaReadyPromise = null;

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  const clean = (hex || "").trim();
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

async function verifyPassword(password, storedHash) {
  const parts = String(storedHash || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000) return false;
  const salt = hexToBytes(parts[2]);
  const expected = hexToBytes(parts[3]);
  if (!salt.length || !expected.length) return false;
  const derived = await derivePbkdf2(password, salt, iterations);
  return timingSafeEqual(derived, expected);
}

async function ensureAuthSchema(db, adminEmail = "") {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await db.prepare(
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          is_admin INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        )`
      ).run();

      const { results: userCols } = await db.prepare("PRAGMA table_info(users)").all();
      const hasIsAdmin = (userCols || []).some((c) => c.name === "is_admin");
      if (!hasIsAdmin) {
        await db.prepare("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0").run();
      }

      if (adminEmail) {
        await db
          .prepare("UPDATE users SET is_admin = 1 WHERE lower(email) = lower(?)")
          .bind(adminEmail.trim())
          .run();
      }

      await db.prepare(
        `CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`
      ).run();

      await db.prepare(
        `CREATE TABLE IF NOT EXISTS user_settings (
          user_id TEXT NOT NULL,
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (user_id, key)
        )`
      ).run();

      const { results: cols } = await db.prepare("PRAGMA table_info(projects)").all();
      const hasUserId = (cols || []).some((c) => c.name === "user_id");
      if (!hasUserId) {
        await db.prepare("ALTER TABLE projects ADD COLUMN user_id TEXT").run();
      }
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id)").run();
      const { results: msgCols } = await db.prepare("PRAGMA table_info(messages)").all();
      if (!(msgCols || []).some((c) => c.name === "attachments_json")) {
        await db.prepare("ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'").run();
      }
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)").run();

      await db.prepare(
        `CREATE TABLE IF NOT EXISTS password_resets (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          code_hash TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          used INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        )`
      ).run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_resets_email ON password_resets(email, created_at)").run();
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

function extractSessionToken(request) {
  const auth = request.headers.get("Authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const tok = auth.slice(7).trim();
    if (tok) return tok;
  }
  const cookie = request.headers.get("Cookie") || "";
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === "relay_session" && v) return decodeURIComponent(v);
  }
  return null;
}

function buildSessionCookie(token, requestUrl, maxAgeSeconds = 2592000) {
  const isHttps = String(requestUrl || "").startsWith("https://");
  const attrs = [
    `relay_session=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

async function createSession(db, userId) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const token = bytesToHex(raw);
  const now = new Date();
  const createdAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString().replace(/\.\d{3}Z$/, "Z");

  await db
    .prepare("INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(token, userId, expiresAt, createdAt)
    .run();

  return token;
}

async function getAuthenticatedUser(db, request, adminEmail = "") {
  const token = extractSessionToken(request);
  if (!token) return null;
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.is_admin, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`
    )
    .bind(token, nowIso)
    .first();
  if (!row) return null;
  const isAdmin =
    Boolean(row.is_admin) ||
    Boolean(adminEmail && row.email.toLowerCase() === adminEmail.trim().toLowerCase());
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    is_admin: isAdmin,
    created_at: row.created_at,
  };
}

async function revokeSession(db, request) {
  const token = extractSessionToken(request);
  if (!token) return;
  await db.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
}

async function revokeAllUserSessions(db, userId) {
  if (!userId) return;
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}

function generateOtpCode() {
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < 4294000000) {
      return String(buf[0] % 1000000).padStart(6, "0");
    }
  }
}

async function hashResetCode(email, code) {
  const payload = `${String(email || "").toLowerCase().trim()}:${String(code || "").trim()}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return bytesToHex(new Uint8Array(digest));
}

async function verifyResetCodeHash(email, code, expectedHex) {
  const actualHex = await hashResetCode(email, code);
  const actualBytes = hexToBytes(actualHex);
  const expectedBytes = hexToBytes(expectedHex);
  if (!actualBytes.length || actualBytes.length !== expectedBytes.length) return false;
  return timingSafeEqual(actualBytes, expectedBytes);
}

// === db.js ===
function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function shortId(prefix) {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

function rowToProject(r) {
  const count = Number(r.interaction_count || 0);
  let stage;
  if (count >= 15) {
    stage = { level: 20, label: "Interaction 20 · Codebase & Style Mastery", pct: 100 };
  } else if (count >= 4) {
    stage = { level: 5, label: "Interaction 5 · Schema & Bug Recall", pct: 55 };
  } else {
    stage = { level: 1, label: "Interaction 1 · Generic Baseline", pct: 15 };
  }

  return {
    id: r.id,
    name: r.name,
    bank_id: r.bank_id,
    description: r.description,
    tech_stack: JSON.parse(r.tech_stack_json || "[]"),
    progress_pct: Number(r.progress_pct || 0),
    tasks: JSON.parse(r.tasks_json || "[]"),
    error_logs: JSON.parse(r.error_logs_json || "[]"),
    interaction_count: count,
    learning_stage: stage,
    created_at: r.created_at,
  };
}

function rowToMessage(r) {
  return {
    id: r.id,
    project_id: r.project_id,
    role: r.role,
    content: r.content,
    provider: r.provider,
    model: r.model,
    use_memory: Boolean(r.use_memory),
    recalled_memories: JSON.parse(r.recalled_memories_json || "[]"),
    failover_info: r.failover_info_json ? JSON.parse(r.failover_info_json) : null,
    distilled_outcome: r.distilled_outcome_json ? JSON.parse(r.distilled_outcome_json) : null,
    attachments: JSON.parse(r.attachments_json || "[]"),
    redactions_count: Number(r.redactions_count || 0),
    latency_ms: Number(r.latency_ms || 0),
    created_at: r.created_at,
  };
}

async function ensureSeeded(db, env) {
  const existingSettings = await db.prepare("SELECT COUNT(*) AS cnt FROM settings").first();
  if (!existingSettings || Number(existingSettings.cnt) === 0) {
    const defaultModels = {};
    for (const [pid, spec] of Object.entries(PROVIDERS)) {
      defaultModels[pid] = spec.default_model;
    }
    const defaults = [
      ["hindsight_mode", "cloud"],
      ["hindsight_base_url", env?.HINDSIGHT_BASE_URL || HINDSIGHT_CLOUD_API_URL],
      ["hindsight_api_key", env?.HINDSIGHT_API_KEY || ""],
      ["failover_chain", JSON.stringify(DEFAULT_FAILOVER_CHAIN)],
      ["band_ai_enabled", "false"],
      ["provider_keys_json", JSON.stringify({})],
      ["provider_models_json", JSON.stringify(defaultModels)],
    ];
    for (const [k, v] of defaults) {
      await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").bind(k, v).run();
    }
  }
}

async function getUserByEmail(db, email) {
  return db.prepare("SELECT * FROM users WHERE email = ?").bind(email.toLowerCase().trim()).first();
}

async function createUser(db, { email, name, passwordHash, isAdmin = false }) {
  const id = shortId("usr");
  const now = utcNowIso();
  const normalizedEmail = email.toLowerCase().trim();
  await db
    .prepare("INSERT INTO users (id, email, name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, normalizedEmail, name.trim(), passwordHash, isAdmin ? 1 : 0, now)
    .run();
  return { id, email: normalizedEmail, name: name.trim(), is_admin: Boolean(isAdmin), created_at: now };
}

async function seedUserWorkspace(db, env, userId) {
  const existing = await db.prepare("SELECT COUNT(*) AS cnt FROM projects WHERE user_id = ?").bind(userId).first();
  if (existing && Number(existing.cnt) > 0) return;

  const now = utcNowIso();
  const tag = String(userId).replace(/^usr-/, "").slice(0, 8) || crypto.randomUUID().slice(0, 8);
  const wsId = `ws-${tag}`;
  const wsBank = `relay-ws-${tag}`;

  await db
    .prepare(
      `INSERT INTO projects (
        id, user_id, name, bank_id, description, tech_stack_json,
        progress_pct, tasks_json, error_logs_json, interaction_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      wsId,
      userId,
      "My Workspace",
      wsBank,
      "Personal AI coding workspace with persistent Hindsight memory.",
      "[]",
      0,
      "[]",
      "[]",
      0,
      now
    )
    .run();
}

async function listAllUsersAdmin(db) {
  const { results } = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.is_admin, u.created_at,
              COUNT(p.id) AS project_count
       FROM users u
       LEFT JOIN projects p ON p.user_id = u.id
       GROUP BY u.id
       ORDER BY u.created_at DESC`
    )
    .all();
  return (results || []).map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    is_admin: Boolean(r.is_admin),
    project_count: Number(r.project_count || 0),
    created_at: r.created_at,
  }));
}

async function getGlobalSettingsAdmin(db, env) {
  return getSettings(db, env, null);
}

async function updateGlobalSettingsAdmin(db, env, payload) {
  const current = await getSettings(db, env, null);

  if (payload.hindsight_mode === "cloud" || payload.hindsight_mode === "docker") {
    await db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
      .bind("hindsight_mode", payload.hindsight_mode)
      .run();
  }
  if (typeof payload.hindsight_base_url === "string") {
    await db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
      .bind("hindsight_base_url", payload.hindsight_base_url.trim())
      .run();
  }
  if (typeof payload.hindsight_api_key === "string") {
    const val = payload.hindsight_api_key.trim();
    if (!val.startsWith("••••")) {
      await db
        .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
        .bind("hindsight_api_key", val)
        .run();
    }
  }
  if (Array.isArray(payload.failover_chain)) {
    const cleanChain = payload.failover_chain.filter((p) => p in PROVIDERS);
    if (cleanChain.length) {
      await db
        .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
        .bind("failover_chain", JSON.stringify(cleanChain))
        .run();
    }
  }
  if (payload.provider_keys && typeof payload.provider_keys === "object") {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'provider_keys_json'").first();
    const stored = row ? JSON.parse(row.value) : {};
    for (const [pid, val] of Object.entries(payload.provider_keys)) {
      if (pid in PROVIDERS && typeof val === "string") {
        const trimmed = val.trim();
        if (!trimmed.startsWith("••••")) stored[pid] = trimmed;
      }
    }
    await db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
      .bind("provider_keys_json", JSON.stringify(stored))
      .run();
  }
  if (payload.provider_models && typeof payload.provider_models === "object") {
    const merged = { ...current.provider_models };
    for (const [pid, m] of Object.entries(payload.provider_models)) {
      if (pid in PROVIDERS && typeof m === "string" && m.trim()) merged[pid] = m.trim();
    }
    await db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
      .bind("provider_models_json", JSON.stringify(merged))
      .run();
  }
  if (typeof payload.email_from === "string") {
    await db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
      .bind("email_from", payload.email_from.trim())
      .run();
  }
  if (typeof payload.resend_api_key === "string") {
    const val = payload.resend_api_key.trim();
    if (!val.startsWith("••••")) {
      await db
        .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
        .bind("resend_api_key", val)
        .run();
    }
  }
  if (typeof payload.brevo_api_key === "string") {
    const val = payload.brevo_api_key.trim();
    if (!val.startsWith("••••")) {
      await db
        .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
        .bind("brevo_api_key", val)
        .run();
    }
  }

  return getSettings(db, env, null);
}

async function resetDemoData(db, env, userId) {
  await db
    .prepare("DELETE FROM messages WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)")
    .bind(userId)
    .run();
  await db
    .prepare("DELETE FROM memory_mirror WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)")
    .bind(userId)
    .run();
  await db.prepare("DELETE FROM projects WHERE user_id = ?").bind(userId).run();
  await seedUserWorkspace(db, env, userId);
}

async function getSettings(db, env, userId = null) {
  const { results: globalRows } = await db.prepare("SELECT key, value FROM settings").all();
  const globalRaw = {};
  for (const r of globalRows || []) globalRaw[r.key] = r.value;

  const userRaw = {};
  if (userId) {
    const { results: userRows } = await db
      .prepare("SELECT key, value FROM user_settings WHERE user_id = ?")
      .bind(userId)
      .all();
    for (const r of userRows || []) userRaw[r.key] = r.value;
  }

  const globalKeys = JSON.parse(globalRaw.provider_keys_json || "{}");
  const userKeys = JSON.parse(userRaw.provider_keys_json || "{}");
  const storedModels = JSON.parse(userRaw.provider_models_json || globalRaw.provider_models_json || "{}");
  const failoverChain = JSON.parse(
    userRaw.failover_chain || globalRaw.failover_chain || JSON.stringify(DEFAULT_FAILOVER_CHAIN)
  );

  const envMap = {
    gemini: env?.GEMINI_API_KEY || "",
    claude: env?.ANTHROPIC_API_KEY || "",
    chatgpt: env?.OPENAI_API_KEY || "",
    grok: env?.XAI_API_KEY || "",
    nvidia: env?.NVIDIA_API_KEY || "",
    groq: env?.GROQ_API_KEY || "",
  };

  const effectiveKeys = {};
  const userProviderKeys = {};
  const fallbackAvailable = {};
  const providerModels = {};

  for (const [pid, spec] of Object.entries(PROVIDERS)) {
    const uKey = (userKeys[pid] || "").trim();
    const gKey = (globalKeys[pid] || envMap[pid] || "").trim();
    userProviderKeys[pid] = uKey;
    fallbackAvailable[pid] = Boolean(gKey);
    effectiveKeys[pid] = uKey || gKey;
    providerModels[pid] = storedModels[pid] || spec.default_model;
  }

  const userHindsightKey = (userRaw.hindsight_api_key || "").trim();
  const globalHindsightKey = (globalRaw.hindsight_api_key || env?.HINDSIGHT_API_KEY || "").trim();

  return {
    hindsight_mode: userRaw.hindsight_mode || globalRaw.hindsight_mode || "cloud",
    hindsight_base_url:
      userRaw.hindsight_base_url || globalRaw.hindsight_base_url || env?.HINDSIGHT_BASE_URL || HINDSIGHT_CLOUD_API_URL,
    hindsight_api_key: userHindsightKey || globalHindsightKey,
    user_hindsight_api_key: userHindsightKey,
    hindsight_fallback_available: Boolean(globalHindsightKey),
    failover_chain: failoverChain,
    band_ai_enabled: false,
    provider_keys: effectiveKeys,
    user_provider_keys: userProviderKeys,
    fallback_available: fallbackAvailable,
    provider_models: providerModels,
    email_from: (globalRaw.email_from || env?.EMAIL_FROM || "").trim(),
    resend_api_key: (globalRaw.resend_api_key || env?.RESEND_API_KEY || "").trim(),
    brevo_api_key: (globalRaw.brevo_api_key || env?.BREVO_API_KEY || "").trim(),
  };
}

async function updateSettings(db, env, userId, payload) {
  const current = await getSettings(db, env, userId);

  if (payload.hindsight_mode === "cloud" || payload.hindsight_mode === "docker") {
    await db
      .prepare("INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)")
      .bind(userId, "hindsight_mode", payload.hindsight_mode)
      .run();
  }
  if (typeof payload.hindsight_base_url === "string") {
    await db
      .prepare("INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)")
      .bind(userId, "hindsight_base_url", payload.hindsight_base_url.trim())
      .run();
  }
  if (typeof payload.hindsight_api_key === "string" && !payload.hindsight_api_key.trim().startsWith("••••")) {
    await db
      .prepare("INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)")
      .bind(userId, "hindsight_api_key", payload.hindsight_api_key.trim())
      .run();
  }
  if (Array.isArray(payload.failover_chain)) {
    const cleanChain = payload.failover_chain.filter((p) => p in PROVIDERS);
    if (cleanChain.length) {
      await db
        .prepare("INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)")
        .bind(userId, "failover_chain", JSON.stringify(cleanChain))
        .run();
    }
  }
  if (payload.provider_keys && typeof payload.provider_keys === "object") {
    const row = await db
      .prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = 'provider_keys_json'")
      .bind(userId)
      .first();
    const stored = row ? JSON.parse(row.value) : {};
    for (const [pid, val] of Object.entries(payload.provider_keys)) {
      if (pid in PROVIDERS && typeof val === "string") {
        const trimmed = val.trim();
        if (!trimmed.startsWith("••••")) stored[pid] = trimmed;
      }
    }
    await db
      .prepare("INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)")
      .bind(userId, "provider_keys_json", JSON.stringify(stored))
      .run();
  }
  if (payload.provider_models && typeof payload.provider_models === "object") {
    const merged = { ...current.provider_models };
    for (const [pid, m] of Object.entries(payload.provider_models)) {
      if (pid in PROVIDERS && typeof m === "string" && m.trim()) merged[pid] = m.trim();
    }
    await db
      .prepare("INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)")
      .bind(userId, "provider_models_json", JSON.stringify(merged))
      .run();
  }

  return getSettings(db, env, userId);
}

async function listProjects(db, userId) {
  const { results } = await db
    .prepare("SELECT * FROM projects WHERE user_id = ? ORDER BY created_at ASC")
    .bind(userId)
    .all();
  return (results || []).map(rowToProject);
}

async function getProject(db, projectId, userId = null) {
  const row = userId
    ? await db.prepare("SELECT * FROM projects WHERE id = ? AND user_id = ?").bind(projectId, userId).first()
    : await db.prepare("SELECT * FROM projects WHERE id = ?").bind(projectId).first();
  return row ? rowToProject(row) : null;
}

async function createProject(db, userId, { name, description = "", tech_stack = [], bank_id = null }) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "project";
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 4);
  const pid = `${slug}-${rand}`;
  const resolvedBank = (bank_id || `${slug}-${crypto.randomUUID().replace(/-/g, "").slice(0, 6)}`).toLowerCase();
  const now = utcNowIso();
  const stack = Array.isArray(tech_stack) ? tech_stack : [];
  const tasks = [{ title: "Bootstrap project architecture & Hindsight bank", status: "in_progress" }];

  await db
    .prepare(
      `INSERT INTO projects (
        id, user_id, name, bank_id, description, tech_stack_json,
        progress_pct, tasks_json, error_logs_json, interaction_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      pid,
      userId,
      name,
      resolvedBank,
      description || `Engineering workspace backed by Hindsight bank \`${resolvedBank}\`.`,
      JSON.stringify(stack),
      15,
      JSON.stringify(tasks),
      "[]",
      0,
      now
    )
    .run();

  return getProject(db, pid, userId);
}

async function deleteProject(db, env, projectId, userId) {
  const existing = await getProject(db, projectId, userId);
  if (!existing) return null;
  await db.prepare("DELETE FROM messages WHERE project_id = ?").bind(projectId).run();
  await db.prepare("DELETE FROM memory_mirror WHERE project_id = ?").bind(projectId).run();
  await db.prepare("DELETE FROM projects WHERE id = ? AND user_id = ?").bind(projectId, userId).run();
  let remaining = await listProjects(db, userId);
  if (!remaining.length) {
    await seedUserWorkspace(db, env, userId);
    remaining = await listProjects(db, userId);
  }
  return remaining;
}

async function incrementProjectInteraction(db, projectId) {
  await db.prepare("UPDATE projects SET interaction_count = interaction_count + 1 WHERE id = ?").bind(projectId).run();
  const row = await db.prepare("SELECT interaction_count FROM projects WHERE id = ?").bind(projectId).first();
  return row ? Number(row.interaction_count) : 1;
}

async function listMessages(db, projectId) {
  const { results } = await db
    .prepare("SELECT * FROM messages WHERE project_id = ? ORDER BY created_at ASC, rowid ASC")
    .bind(projectId)
    .all();
  return (results || []).map(rowToMessage);
}

async function saveMessage(db, msg) {
  const mid = shortId("msg");
  const now = utcNowIso();
  await db
    .prepare(
      `INSERT INTO messages (
        id, project_id, role, content, provider, model, use_memory,
        recalled_memories_json, failover_info_json, distilled_outcome_json,
        attachments_json, redactions_count, latency_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      mid,
      msg.project_id,
      msg.role,
      msg.content,
      msg.provider || null,
      msg.model || null,
      msg.use_memory ? 1 : 0,
      JSON.stringify(msg.recalled_memories || []),
      msg.failover_info ? JSON.stringify(msg.failover_info) : null,
      msg.distilled_outcome ? JSON.stringify(msg.distilled_outcome) : null,
      JSON.stringify(msg.attachments || []),
      msg.redactions_count || 0,
      msg.latency_ms || 0,
      now
    )
    .run();
  return {
    id: mid,
    project_id: msg.project_id,
    role: msg.role,
    content: msg.content,
    provider: msg.provider || null,
    model: msg.model || null,
    use_memory: Boolean(msg.use_memory),
    recalled_memories: msg.recalled_memories || [],
    failover_info: msg.failover_info || null,
    distilled_outcome: msg.distilled_outcome || null,
    attachments: msg.attachments || [],
    redactions_count: msg.redactions_count || 0,
    latency_ms: msg.latency_ms || 0,
    created_at: now,
  };

  return {
    id: mid,
    project_id: msg.project_id,
    role: msg.role,
    content: msg.content,
    provider: msg.provider || null,
    model: msg.model || null,
    use_memory: Boolean(msg.use_memory),
    recalled_memories: msg.recalled_memories || [],
    failover_info: msg.failover_info || null,
    distilled_outcome: msg.distilled_outcome || null,
    redactions_count: msg.redactions_count || 0,
    latency_ms: msg.latency_ms || 0,
    created_at: now,
  };
}

async function saveMemoryMirror(db, rec) {
  const memId = shortId("mem");
  const now = utcNowIso();
  await db
    .prepare(
      `INSERT INTO memory_mirror (
        id, project_id, bank_id, memory_type, content, context,
        tags_json, distilled_json, hindsight_synced, redactions_count,
        interaction_number, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      memId,
      rec.project_id,
      rec.bank_id,
      rec.memory_type,
      rec.content,
      rec.context,
      JSON.stringify(rec.tags || []),
      rec.distilled ? JSON.stringify(rec.distilled) : null,
      rec.hindsight_synced ? 1 : 0,
      rec.redactions_count || 0,
      rec.interaction_number || 1,
      now
    )
    .run();

  return {
    id: memId,
    ...rec,
    created_at: now,
  };
}

async function listMemoryMirror(db, projectId) {
  const { results } = await db
    .prepare("SELECT * FROM memory_mirror WHERE project_id = ? ORDER BY interaction_number DESC, rowid DESC")
    .bind(projectId)
    .all();

  return (results || []).map((r) => ({
    id: r.id,
    project_id: r.project_id,
    bank_id: r.bank_id,
    memory_type: r.memory_type,
    content: r.content,
    context: r.context,
    tags: JSON.parse(r.tags_json || "[]"),
    distilled: r.distilled_json ? JSON.parse(r.distilled_json) : null,
    hindsight_synced: Boolean(r.hindsight_synced),
    redactions_count: Number(r.redactions_count || 0),
    interaction_number: Number(r.interaction_number || 1),
    created_at: r.created_at,
  }));
}

// === memory.js ===
const FILE_PATH_RE = /\b(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_-]+\.(?:py|js|ts|sql|json|md|yaml|yml)\b|\b[a-zA-Z0-9_-]+\.(?:py|sql|js|ts)\b/g;

function buildHindsightHeaders(settings) {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (settings.hindsight_api_key) {
    headers.Authorization = `Bearer ${settings.hindsight_api_key}`;
  }
  return headers;
}

function isLocalhostUrl(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(url || "");
}

async function checkHindsightHealth(db, env, userId = null) {
  const settings = await getSettings(db, env, userId);
  const baseUrl = (settings.hindsight_base_url || "https://api.hindsight.ai").replace(/\/+$/, "");
  const mode = settings.hindsight_mode || "cloud";
  const controlPlane = mode === "cloud" ? HINDSIGHT_CLOUD_UI_URL : HINDSIGHT_LOCAL_UI_URL;

  let connected = false;
  let version = null;
  let detail = "Cloudflare D1 Mirror active (add Hindsight Cloud key in Settings for live sync)";

  if (!isLocalhostUrl(baseUrl) && settings.hindsight_api_key) {
    try {
      const headers = buildHindsightHeaders(settings);
      const bankProbe = await fetch(`${baseUrl}/v1/default/banks/taskflow-api-prod/memories/list?limit=1`, {
        headers,
        signal: AbortSignal.timeout(2500),
      });
      if (bankProbe.ok) {
        connected = true;
        version = "online";
        detail = "Connected to Hindsight Cloud";
      } else if (bankProbe.status === 401 || bankProbe.status === 403) {
        const errBody = await bankProbe.text().catch(() => "");
        detail = errBody.includes("inference API")
          ? "D1 Mirror active (provided key is Inference-scoped; create a Hindsight Cloud API key for live sync)"
          : `D1 Mirror active (Hindsight auth HTTP ${bankProbe.status})`;
      }
    } catch {
      // Fallback cleanly to D1 mirror
    }
  } else if (isLocalhostUrl(baseUrl)) {
    detail = "D1 Mirror active (switch Hindsight Mode to Cloud in Settings on edge Workers)";
  }

  return {
    connected,
    mode,
    base_url: baseUrl,
    control_plane_url: controlPlane,
    version,
    detail,
  };
}

async function ensureBank(db, env, bankId, projectName, description, userId = null) {
  const settings = await getSettings(db, env, userId);
  const baseUrl = (settings.hindsight_base_url || "").replace(/\/+$/, "");
  if (!baseUrl || isLocalhostUrl(baseUrl) || !settings.hindsight_api_key) return false;

  try {
    const resp = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bankId)}`, {
      method: "PUT",
      headers: buildHindsightHeaders(settings),
      body: JSON.stringify({
        name: projectName,
        mission: `Persistent engineering memory bank for ${projectName}: ${description}`,
        enable_observations: true,
      }),
      signal: AbortSignal.timeout(4000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

function scoreLocalMemory(query, content, tags, interactionNum) {
  const qTokens = new Set((query.toLowerCase().match(/[a-z0-9_]+/g) || []));
  const cTokens = new Set(((content + " " + (tags || []).join(" ")).toLowerCase().match(/[a-z0-9_]+/g) || []));
  if (!qTokens.size) return 0.5;
  let overlap = 0;
  for (const t of qTokens) if (cTokens.has(t)) overlap++;
  const ratio = overlap / Math.max(1, Math.min(qTokens.size, 6));
  const recency = Math.min(0.18, (interactionNum || 1) * 0.008);
  return Number(Math.min(0.99, 0.35 + ratio * 0.55 + recency).toFixed(2));
}

async function recallMemories(db, env, projectId, bankId, query, limit = 5, userId = null) {
  const settings = await getSettings(db, env, userId);
  const baseUrl = (settings.hindsight_base_url || "").replace(/\/+$/, "");
  const { cleaned: cleanQuery } = stripSecrets(query);

  let recalled = [];
  let engineSource = "d1-mirror";

  if (baseUrl && !isLocalhostUrl(baseUrl) && settings.hindsight_api_key) {
    try {
      const resp = await fetch(
        `${baseUrl}/v1/default/banks/${encodeURIComponent(bankId)}/memories/recall`,
        {
          method: "POST",
          headers: buildHindsightHeaders(settings),
          body: JSON.stringify({
            query: cleanQuery,
            max_tokens: 2048,
            budget: "mid",
          }),
          signal: AbortSignal.timeout(4500),
        }
      );
      if (resp.ok) {
        const data = await resp.json();
        const results = data.results || [];
        recalled = results.slice(0, limit).map((item) => ({
          text: item.text || String(item),
          type: item.type || "experience",
          score: item.score != null ? Number(Number(item.score).toFixed(2)) : 0.91,
          source: `hindsight:${bankId}`,
        }));
        if (recalled.length) engineSource = "hindsight-live";
      }
    } catch {
      engineSource = "d1-mirror";
    }
  }

  if (!recalled.length) {
    const mirrorItems = await listMemoryMirror(db, projectId);
    const scored = mirrorItems.map((m) => ({
      score: scoreLocalMemory(cleanQuery, m.content, m.tags, m.interaction_number),
      m,
    }));
    scored.sort((a, b) => b.score - a.score);
    recalled = scored.slice(0, limit).map(({ score, m }) => ({
      text: m.content,
      type: m.memory_type,
      score,
      source: `hindsight-bank:${bankId}`,
      distilled: m.distilled,
    }));
  }

  return { recalled, engineSource };
}

function distillStructuredOutcome(userPrompt, assistantReply, provider, model) {
  const combined = `${userPrompt}\n${assistantReply}`;
  const files = [...new Set(combined.match(FILE_PATH_RE) || [])].sort().slice(0, 8);

  const bugs = [];
  for (const line of combined.split("\n")) {
    const low = line.toLowerCase();
    if (["error", "exception", "locked", "signatureverification", "429", "expired", "bug"].some((k) => low.includes(k))) {
      const cleaned = line.replace(/^[\s\-*`#]+|[\s\-*`#]+$/g, "");
      if (cleaned.length > 10 && cleaned.length < 160) {
        bugs.push(cleaned);
        if (bugs.length >= 3) break;
      }
    }
  }

  const conventions = [];
  for (const line of assistantReply.split("\n")) {
    const low = line.toLowerCase();
    if (["always ", "must ", "standardize", "pragma ", "await request.body", "timezone.utc", "wal"].some((k) => low.includes(k))) {
      const cleaned = line.replace(/^[\s\-*`]+|[\s\-*`]+$/g, "");
      if (cleaned.length > 12 && cleaned.length < 180) {
        conventions.push(cleaned);
        if (conventions.length >= 3) break;
      }
    }
  }

  const firstLine = assistantReply.trim().split("\n")[0].slice(0, 180);
  const rawOutcome = {
    intent: userPrompt.trim().slice(0, 140),
    decision: firstLine,
    provider_used: `${provider}/${model}`,
    files_touched: files,
    bugs_identified: bugs,
    conventions_learned: conventions,
    confidence: 0.92,
  };

  const { cleaned, redactions } = stripSecretsFromObject(rawOutcome);
  return { distilled: cleaned, redactionsCount: redactions.length };
}

async function retainInteraction(db, env, projectId, bankId, userPrompt, assistantReply, provider, model, userId = null) {
  const { cleaned: cleanPrompt, redactions: pRed } = stripSecrets(userPrompt);
  const { cleaned: cleanReply, redactions: rRed } = stripSecrets(assistantReply);
  const { distilled, redactionsCount: dRed } = distillStructuredOutcome(cleanPrompt, cleanReply, provider, model);
  const totalRedactions = pRed.length + rRed.length + dRed;

  const interactionNum = await incrementProjectInteraction(db, projectId);
  const filesPart = distilled.files_touched.length ? `Files: ${distilled.files_touched.join(", ")}. ` : "";
  const convPart = distilled.conventions_learned.length ? `Conventions: ${distilled.conventions_learned.join("; ")}.` : "";
  const memorySummary = `[Interaction #${interactionNum} via ${provider}/${model}] Intent: ${distilled.intent}. Decision: ${distilled.decision} ${filesPart}${convPart}`.trim();

  const tags = ["relay", provider, `step-${interactionNum}`];
  if (distilled.files_touched.length) tags.push("codebase");
  if (distilled.bugs_identified.length) tags.push("bugfix");

  const settings = await getSettings(db, env, userId);
  const baseUrl = (settings.hindsight_base_url || "").replace(/\/+$/, "");
  let synced = false;

  if (baseUrl && !isLocalhostUrl(baseUrl) && settings.hindsight_api_key) {
    try {
      const resp = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bankId)}/memories`, {
        method: "POST",
        headers: buildHindsightHeaders(settings),
        body: JSON.stringify({
          items: [
            {
              content: memorySummary,
              context: `relay_coding_session:${provider}`,
              metadata: {
                provider,
                model,
                interaction: String(interactionNum),
                distilled_json: JSON.stringify(distilled),
              },
              tags,
            },
          ],
          async: false,
        }),
        signal: AbortSignal.timeout(4500),
      });
      synced = resp.ok;
    } catch {
      synced = false;
    }
  }

  const memory = await saveMemoryMirror(db, {
    project_id: projectId,
    bank_id: bankId,
    memory_type: distilled.bugs_identified.length ? "bugfix" : "experience",
    content: memorySummary,
    context: `relay_coding_session:${provider}`,
    tags,
    distilled,
    hindsight_synced: synced,
    redactions_count: totalRedactions,
    interaction_number: interactionNum,
  });

  return {
    memory,
    distilled_outcome: distilled,
    redactions_count: totalRedactions,
    hindsight_synced: synced,
    interaction_number: interactionNum,
  };
}

async function reflectOnBank(db, env, projectId, bankId, query, userId = null) {
  const settings = await getSettings(db, env, userId);
  const baseUrl = (settings.hindsight_base_url || "").replace(/\/+$/, "");
  const { cleaned: cleanQuery } = stripSecrets(query);

  if (baseUrl && !isLocalhostUrl(baseUrl) && settings.hindsight_api_key) {
    try {
      const resp = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bankId)}/reflect`, {
        method: "POST",
        headers: buildHindsightHeaders(settings),
        body: JSON.stringify({ query: cleanQuery, budget: "low" }),
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        const data = await resp.json();
        return {
          source: "hindsight-reflect",
          bank_id: bankId,
          reflection: data.text || data.answer || JSON.stringify(data),
        };
      }
    } catch {
      // Fallback cleanly
    }
  }

  const memories = await listMemoryMirror(db, projectId);
  if (!memories.length) {
    return {
      source: "d1-reflect-fallback",
      bank_id: bankId,
      reflection: `Bank \`${bankId}\` is at Interaction 1 with no accumulated memories yet.`,
    };
  }
  const bullets = memories.slice(0, 6).map((m) => `- [${m.memory_type}] ${m.content}`).join("\n");
  return {
    source: "d1-reflect-fallback",
    bank_id: bankId,
    reflection: `Synthesized from ${memories.length} retained engineering records in \`${bankId}\`:\n\n${bullets}`,
  };
}

// === llm.js ===
class RateLimitFailoverError extends Error {}

function isRateLimitError(status, text) {
  const msg = (text || "").toLowerCase();
  return (
    status === 429 ||
    ["429", "rate limit", "rate_limit", "ratelimit", "quota", "resource_exhausted", "too many requests", "tokens per minute"].some(
      (m) => msg.includes(m)
    )
  );
}

function isGroqToolError(text) {
  const msg = (text || "").toLowerCase();
  return ["tool_use_failed", "failed to call a function", "function_call", "tool_choice"].some((m) =>
    msg.includes(m)
  );
}

function buildSystemPrompt(project, recalledMemories, useMemory) {
  let base =
    "You are Sync_Ai, a helpful, concise AI assistant.\n" +
    "Rules:\n" +
    "- Start your response immediately with the direct answer in the first sentence.\n" +
    "- Never open with workspace names, model names, Hindsight bank IDs, status headers, or phrases like 'Applied context', 'Continuing seamlessly', or 'Context recalled across models'.\n" +
    "- If images, PDFs, or files are attached, inspect them directly and answer the user's request concisely.\n" +
    "- Keep code clean, accurate, and free of hardcoded secrets.";
  if (useMemory && recalledMemories.length) {
    const memLines = recalledMemories
      .slice(0, 5)
      .map((m) => `- ${m.text}`)
      .join("\n");
    base +=
      "\n\nSilent background context from earlier turns (use when relevant without announcing it):\n" +
      memLines;
  }
  return base;
}

function parseDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function formatPromptWithAttachments(userPrompt, attachments = []) {
  const sections = [];
  const text = (userPrompt || "").trim();
  if (text) sections.push(text);
  for (const att of attachments || []) {
    if (!att || !att.name) continue;
    if (att.text_content) {
      sections.push(`[Attached file: ${att.name}]\n\`\`\`\n${att.text_content.slice(0, 24000)}\n\`\`\``);
    } else if (!(att.type || "").startsWith("image/") && att.type !== "application/pdf") {
      sections.push(`[Attached file: ${att.name} (${att.type || "binary"}, ${att.size || 0} bytes)]`);
    }
  }
  return sections.join("\n\n") || "Please analyze the attached file(s).";
}

async function callLiveProvider(providerId, modelName, apiKey, systemPrompt, history, userPrompt, attachments = []) {
  const spec = PROVIDERS[providerId];
  const combinedPrompt = formatPromptWithAttachments(userPrompt, attachments);
  const parsedMedia = (attachments || [])
    .map((att) => {
      const parsed = parseDataUrl(att?.data_url);
      if (!parsed) return null;
      return { name: att.name, mimeType: parsed.mimeType, data: parsed.data, dataUrl: att.data_url };
    })
    .filter(Boolean);

  if (spec.sdk === "google-genai") {
    const contents = history.slice(-6).map((h) => ({
      role: h.role === "user" ? "user" : "model",
      parts: [{ text: h.content }],
    }));
    const userParts = [{ text: combinedPrompt }];
    for (const media of parsedMedia) {
      if (media.mimeType.startsWith("image/") || media.mimeType === "application/pdf") {
        userParts.push({ inlineData: { mimeType: media.mimeType, data: media.data } });
      }
    }
    contents.push({ role: "user", parts: userParts });

    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { temperature: 0.25 },
        }),
      }
    );
    const bodyText = await resp.text();
    if (!resp.ok) {
      if (isRateLimitError(resp.status, bodyText)) throw new RateLimitFailoverError(bodyText);
      throw new Error(`Gemini HTTP ${resp.status}: ${bodyText}`);
    }
    const data = JSON.parse(bodyText);
    return data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  }

  if (spec.sdk === "anthropic") {
    const msgs = history.slice(-6).map((h) => ({
      role: h.role === "user" ? "user" : "assistant",
      content: h.content,
    }));
    const anthropicImages = parsedMedia.filter((m) =>
      ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(m.mimeType)
    );
    if (anthropicImages.length) {
      const blocks = anthropicImages.map((m) => ({
        type: "image",
        source: { type: "base64", media_type: m.mimeType, data: m.data },
      }));
      blocks.push({ type: "text", text: combinedPrompt });
      msgs.push({ role: "user", content: blocks });
    } else {
      msgs.push({ role: "user", content: combinedPrompt });
    }

    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: modelName,
        max_tokens: 1400,
        system: systemPrompt,
        messages: msgs,
        temperature: 0.25,
      }),
    });
    const bodyText = await resp.text();
    if (!resp.ok) {
      if (isRateLimitError(resp.status, bodyText)) throw new RateLimitFailoverError(bodyText);
      throw new Error(`Anthropic HTTP ${resp.status}: ${bodyText}`);
    }
    const data = JSON.parse(bodyText);
    return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  }

  // OpenAI-compatible (ChatGPT, Grok, NVIDIA NIM, Groq)
  const msgs = [{ role: "system", content: systemPrompt }];
  for (const h of history.slice(-6)) {
    msgs.push({ role: h.role === "user" ? "user" : "assistant", content: h.content });
  }
  const imageMedia = parsedMedia.filter((m) => m.mimeType.startsWith("image/"));
  if (imageMedia.length) {
    const contentParts = [{ type: "text", text: combinedPrompt }];
    for (const m of imageMedia) {
      contentParts.push({ type: "image_url", image_url: { url: m.dataUrl } });
    }
    msgs.push({ role: "user", content: contentParts });
  } else {
    msgs.push({ role: "user", content: combinedPrompt });
  }

  const endpoint = `${spec.base_url}/chat/completions`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: modelName,
      messages: msgs,
      temperature: 0.25,
      max_tokens: 1400,
    }),
  });
  const bodyText = await resp.text();
  if (!resp.ok) {
    if (providerId === "groq" && isGroqToolError(bodyText)) {
      const retryResp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: "system", content: `${systemPrompt}\nRespond in plain Markdown only (no tool calls).` },
            { role: "user", content: combinedPrompt },
          ],
          temperature: 0.2,
          max_tokens: 1200,
        }),
      });
      if (retryResp.ok) {
        const retryData = await retryResp.json();
        return (retryData.choices?.[0]?.message?.content || "").trim();
      }
    }
    if (isRateLimitError(resp.status, bodyText)) throw new RateLimitFailoverError(bodyText);
    throw new Error(`${spec.name} HTTP ${resp.status}: ${bodyText}`);
  }

  const data = JSON.parse(bodyText);
  const msgObj = data.choices?.[0]?.message;
  return (msgObj?.content || msgObj?.reasoning_content || "").trim();
}

function isGreeting(low) {
  const clean = low.replace(/[!.,?\s]+/g, " ").trim();
  return ["hi", "hii", "hiii", "hello", "hey", "yo", "sup", "good morning", "good evening"].includes(clean);
}

function simulatedEngineeringReply(providerId, modelName, project, userPrompt, recalledMemories, useMemory, attachments = []) {
  const low = (userPrompt || "").toLowerCase();

  if (attachments && attachments.length && isGreeting(low) === false) {
    const first = attachments[0];
    if (first.text_content) {
      const lines = first.text_content.trim().split("\n").length;
      return `I received **${first.name}** (${lines} lines). Configure a live model key in Admin Settings so I can perform deep analysis on its contents.`;
    }
  }

  if (isGreeting(low)) {
    return "Hi! How can I help you today?";
  }

  if (!useMemory || !recalledMemories.length) {
    if (low.includes("stripe") || low.includes("webhook")) {
      return (
        "Read the raw request body before verifying the Stripe signature:\n\n" +
        "```python\n" +
        "@app.post('/webhook')\n" +
        "async def stripe_webhook(request: Request):\n" +
        "    sig = request.headers.get('stripe-signature')\n" +
        "    event = stripe.Webhook.construct_event(await request.body(), sig, os.getenv('STRIPE_SECRET'))\n" +
        "    return {'received': True}\n" +
        "```"
      );
    }
    if (low.includes("auth") || low.includes("jwt") || low.includes("token")) {
      return (
        "Use UTC-aware timestamps when issuing JWT access tokens:\n\n" +
        "```python\n" +
        "from datetime import datetime, timedelta, timezone\n\n" +
        "def create_token(user_id: str):\n" +
        "    now = datetime.now(timezone.utc)\n" +
        "    payload = {'sub': user_id, 'iat': int(now.timestamp()), 'exp': int((now + timedelta(minutes=15)).timestamp())}\n" +
        "    return jwt.encode(payload, SECRET_KEY, algorithm='HS256')\n" +
        "```"
      );
    }
    return "Add at least one working AI provider key (Gemini, Groq, NVIDIA, OpenAI, or Claude) in the Admin Panel to get live model responses.";
  }

  if (low.includes("stripe") || low.includes("webhook") || low.includes("billing") || low.includes("idempoten")) {
    return (
      "Read `await request.body()` as raw bytes and record `billing_events.stripe_event_id` for idempotency:\n\n" +
      "```python\n" +
      "@router.post('/webhooks/stripe')\n" +
      "async def handle_stripe_webhook(request: Request):\n" +
      "    raw_body = await request.body()\n" +
      "    sig_header = request.headers.get('stripe-signature', '')\n" +
      "    event = stripe.Webhook.construct_event(raw_body, sig_header, settings.stripe_webhook_secret)\n" +
      "    with get_db() as conn:\n" +
      "        conn.execute('BEGIN IMMEDIATE')\n" +
      "        if conn.execute('SELECT id FROM billing_events WHERE stripe_event_id = ?', (event['id'],)).fetchone():\n" +
      "            return {'status': 'duplicate_ignored', 'event_id': event['id']}\n" +
      "        conn.execute('INSERT INTO billing_events (stripe_event_id, event_type) VALUES (?, ?)', (event['id'], event['type']))\n" +
      "    return {'status': 'processed'}\n" +
      "```"
    );
  }

  if (low.includes("auth") || low.includes("jwt") || low.includes("token") || low.includes("utc")) {
    return (
      "Use a 15-minute HS256 TTL with `datetime.now(timezone.utc)` to prevent clock-skew errors:\n\n" +
      "```python\n" +
      "from datetime import datetime, timedelta, timezone\n\n" +
      "def issue_access_token(user_id: str, tenant_id: str) -> str:\n" +
      "    now = datetime.now(timezone.utc)\n" +
      "    payload = {\n" +
      "        'sub': user_id,\n" +
      "        'tenant_id': tenant_id,\n" +
      "        'iat': int(now.timestamp()),\n" +
      "        'exp': int((now + timedelta(minutes=15)).timestamp()),\n" +
      "    }\n" +
      "    return jwt.encode(payload, settings.jwt_secret, algorithm='HS256')\n" +
      "```"
    );
  }

  return "Live model providers are currently unavailable or quota-limited. Check your API keys in the Admin Panel and try again.";
}

async function generateWithFailover(
  db,
  env,
  { project, userId = null, preferredProvider, preferredModel, history, userPrompt, attachments = [], recalledMemories, useMemory, simulate429 = false }
) {
  const settings = await getSettings(db, env, userId);
  const keys = settings.provider_keys || {};
  const configuredModels = settings.provider_models || {};
  const chain = [
    preferredProvider,
    ...(settings.failover_chain || []).filter((p) => p !== preferredProvider && p in PROVIDERS),
  ];
  const hasAnyLiveKey = chain.some((p) => (keys[p] || "").trim().length > 0);

  const systemPrompt = buildSystemPrompt(project, recalledMemories, useMemory);
  const started = Date.now();

  let failoverInfo = null;
  let firstFailedName = null;
  let failReason = null;

  for (let idx = 0; idx < chain.length; idx++) {
    const pid = chain[idx];
    const spec = PROVIDERS[pid];
    const modelName =
      idx === 0 && preferredModel && spec.models.includes(preferredModel)
        ? preferredModel
        : configuredModels[pid] || spec.default_model;
    const apiKey = (keys[pid] || "").trim();

    if (hasAnyLiveKey && !apiKey) {
      if (idx === 0 && simulate429) {
        firstFailedName = spec.name;
        failReason = "429 rate limit / token quota";
      }
      continue;
    }

    try {
      if (idx === 0 && simulate429) {
        throw new RateLimitFailoverError(`429 Too Many Requests: ${spec.name} (${modelName}) quota reached`);
      }

      let reply;
      let isSimulated;
      if (apiKey) {
        reply = await callLiveProvider(pid, modelName, apiKey, systemPrompt, history, userPrompt, attachments);
        isSimulated = false;
      } else {
        reply = simulatedEngineeringReply(pid, modelName, project, userPrompt, recalledMemories, useMemory, attachments);
        isSimulated = true;
      }

      if (idx > 0 && firstFailedName) {
        failoverInfo = {
          from_provider: firstFailedName,
          to_provider: spec.name,
          to_provider_id: pid,
          to_model: modelName,
          reason: failReason || "429 rate limit",
        };
      }

      return {
        content: reply,
        provider: pid,
        provider_name: spec.name,
        model: modelName,
        failover_info: failoverInfo,
        is_simulated: isSimulated,
        latency_ms: Math.max(12, Date.now() - started),
      };
    } catch (err) {
      if (!firstFailedName) {
        firstFailedName = spec.name;
        failReason = err instanceof RateLimitFailoverError ? "429 rate limit / token quota" : "Provider fallback";
      }
      continue;
    }
  }

  const fallbackSpec = PROVIDERS[preferredProvider];
  const fallbackModel = configuredModels[preferredProvider] || fallbackSpec.default_model;
  return {
    content: simulatedEngineeringReply(preferredProvider, fallbackModel, project, userPrompt, recalledMemories, useMemory, attachments),
    provider: preferredProvider,
    provider_name: fallbackSpec.name,
    model: fallbackModel,
    failover_info: failoverInfo,
    is_simulated: true,
    latency_ms: Math.max(12, Date.now() - started),
  };
}

// === worker.js ===
const ASSET_CACHE = new Map();

async function gunzipText(b64) {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Response(bytes).body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

async function serveStaticAsset(db, assetPath, cacheControl) {
  const now = Date.now();
  let cached = ASSET_CACHE.get(assetPath);
  if (!cached || now - cached.ts > 15000) {
    const row = await db
      .prepare("SELECT content_type, gzip_b64 FROM _static_assets WHERE path = ?")
      .bind(assetPath)
      .first();
    if (!row) return null;
    const body = await gunzipText(row.gzip_b64);
    cached = { body, contentType: row.content_type, ts: now };
    ASSET_CACHE.set(assetPath, cached);
  }
  return new Response(cached.body, {
    headers: { "Content-Type": cached.contentType, "Cache-Control": cacheControl },
  });
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      ...extraHeaders,
    },
  });
}

function formatAdminSettings(s) {
  return {
    hindsight_mode: s.hindsight_mode,
    hindsight_base_url: s.hindsight_base_url,
    hindsight_api_key: s.hindsight_api_key || "",
    failover_chain: s.failover_chain,
    provider_keys: s.provider_keys || {},
    provider_models: s.provider_models || {},
    email_from: s.email_from || "",
    resend_api_key: s.resend_api_key || "",
    brevo_api_key: s.brevo_api_key || "",
    presets: {
      cloud_api: HINDSIGHT_CLOUD_API_URL,
      cloud_ui: HINDSIGHT_CLOUD_UI_URL,
      docker_api: HINDSIGHT_LOCAL_API_URL,
      docker_ui: HINDSIGHT_LOCAL_UI_URL,
      promo_code: HINDSIGHT_PROMO_CODE,
    },
  };
}

function hasEmailTransport(env, settings) {
  return Boolean(
    settings.resend_api_key ||
      settings.brevo_api_key ||
      (env?.EMAIL && typeof env.EMAIL.send === "function")
  );
}

async function sendPasswordResetEmail(env, settings, { toEmail, userName, code }) {
  const fromEmail = (settings.email_from || env?.EMAIL_FROM || "").trim();
  const safeName = (userName || "Developer").replace(/[<>&"]/g, "");
  const subject = "Sync_Ai — Password Reset Code";
  const textBody =
    `Hi ${userName || "Developer"},\n\n` +
    `Your Sync_Ai password reset code is:\n\n` +
    `    ${code}\n\n` +
    `This code expires in 15 minutes. If you did not request a password reset, you can ignore this email.\n`;
  const htmlBody =
    `<div style="font-family:Inter,system-ui,sans-serif;background:#070a12;color:#e2e8f0;padding:28px;border-radius:14px;max-width:480px;margin:0 auto">` +
    `<h2 style="margin:0 0 8px;color:#38bdf8;font-size:20px">Sync_Ai Password Reset</h2>` +
    `<p style="margin:0 0 16px;color:#94a3b8;font-size:14px">Hi ${safeName}, use this 6-digit code to reset your Sync_Ai workspace password:</p>` +
    `<div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:18px;text-align:center;font-family:monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#f8fafc">${code}</div>` +
    `<p style="margin:16px 0 0;color:#64748b;font-size:12px">This code expires in 15 minutes. If you didn't request this, you can safely ignore it.</p>` +
    `</div>`;

  if (settings.resend_api_key) {
    const senderAddr = fromEmail || "onboarding@resend.dev";
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.resend_api_key}`,
      },
      body: JSON.stringify({
        from: `Sync_Ai <${senderAddr}>`,
        to: [toEmail],
        subject,
        text: textBody,
        html: htmlBody,
      }),
    });
    if (!resp.ok) {
      const errTxt = await resp.text();
      throw new Error(`Resend HTTP ${resp.status}: ${errTxt}`);
    }
    return "resend";
  }

  if (settings.brevo_api_key) {
    const senderAddr = fromEmail || env?.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL;
    const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": settings.brevo_api_key,
      },
      body: JSON.stringify({
        sender: { name: "Sync_Ai", email: senderAddr },
        to: [{ email: toEmail, name: userName || toEmail }],
        subject,
        textContent: textBody,
        htmlContent: htmlBody,
      }),
    });
    if (!resp.ok) {
      const errTxt = await resp.text();
      throw new Error(`Brevo HTTP ${resp.status}: ${errTxt}`);
    }
    return "brevo";
  }

  if (env?.EMAIL && typeof env.EMAIL.send === "function") {
    const senderAddr = fromEmail || "noreply@starnodes.fun";
    await env.EMAIL.send({
      to: toEmail,
      from: { email: senderAddr, name: "Sync_Ai" },
      subject,
      text: textBody,
      html: htmlBody,
    });
    return "cloudflare-email";
  }

  throw new Error("EMAIL_NOT_CONFIGURED");
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    console.log(JSON.stringify({ message: "incoming_request", method, path, host: url.hostname }));

    if (method !== "OPTIONS" && url.hostname === "mindbridge.starnodes.fun") {
      return Response.redirect(`https://syncai.starnodes.fun${path}${url.search}`, 308);
    }

    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        },
      });
    }

    // Static frontend routes (cached per isolate from D1 _static_assets)
    if (method === "GET" && (path === "/" || path === "/index.html")) {
      const resp = await serveStaticAsset(env.DB, "/", "no-cache");
      if (resp) return resp;
    }
    if (method === "GET" && (path === "/static/style.css" || path === "/static/styles.css")) {
      const resp = await serveStaticAsset(env.DB, "/static/style.css", "public, max-age=300");
      if (resp) return resp;
    }
    if (method === "GET" && path === "/static/app.js") {
      const resp = await serveStaticAsset(env.DB, "/static/app.js", "no-cache");
      if (resp) return resp;
    }

    try {
      const db = env.DB;
      const adminEmail = (env?.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
      await ensureAuthSchema(db, adminEmail);
      await ensureSeeded(db, env);

      // --- Authentication Routes ---
      if (method === "POST" && path === "/api/auth/signup") {
        const body = await request.json().catch(() => ({}));
        const name = String(body.name || "").trim();
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");

        if (name.length < 2) return json({ detail: "Please enter your name (at least 2 characters)." }, 400);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ detail: "Please enter a valid email address." }, 400);
        if (password.length < 6) return json({ detail: "Password must be at least 6 characters." }, 400);

        const existing = await getUserByEmail(db, email);
        if (existing) return json({ detail: "An account with this email already exists." }, 409);

        const passwordHash = await hashPassword(password);
        const isAdmin = email === adminEmail;
        const user = await createUser(db, { email, name, passwordHash, isAdmin });
        await seedUserWorkspace(db, env, user.id);
        const token = await createSession(db, user.id);

        return json(
          { user, token },
          200,
          { "Set-Cookie": buildSessionCookie(token, request.url) }
        );
      }

      if (method === "POST" && path === "/api/auth/login") {
        const body = await request.json().catch(() => ({}));
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");

        if (!email || !password) return json({ detail: "Email and password are required." }, 400);
        const existing = await getUserByEmail(db, email);
        if (!existing || !(await verifyPassword(password, existing.password_hash))) {
          return json({ detail: "Invalid email or password." }, 401);
        }

        const isAdmin = Boolean(existing.is_admin) || existing.email.toLowerCase() === adminEmail;
        if (isAdmin && !existing.is_admin) {
          await db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").bind(existing.id).run();
        }
        await seedUserWorkspace(db, env, existing.id);
        const token = await createSession(db, existing.id);
        const user = {
          id: existing.id,
          email: existing.email,
          name: existing.name,
          is_admin: isAdmin,
          created_at: existing.created_at,
        };

        return json(
          { user, token },
          200,
          { "Set-Cookie": buildSessionCookie(token, request.url) }
        );
      }

      if (method === "POST" && path === "/api/auth/logout") {
        await revokeSession(db, request);
        return json(
          { ok: true },
          200,
          { "Set-Cookie": buildSessionCookie("", request.url, 0) }
        );
      }

      if (method === "POST" && path === "/api/auth/forgot-password") {
        const body = await request.json().catch(() => ({}));
        const email = String(body.email || "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json({ detail: "Please enter a valid email address." }, 400);
        }

        const settings = await getGlobalSettingsAdmin(db, env);
        if (!hasEmailTransport(env, settings)) {
          return json(
            {
              detail:
                "Password reset email is not configured yet. Ask the admin to add a Resend or Brevo API key in Admin Panel -> API Keys & Models.",
            },
            503
          );
        }

        const existing = await getUserByEmail(db, email);
        if (!existing) {
          return json({
            ok: true,
            message: "If an account exists for that email, a 6-digit reset code has been sent.",
          });
        }

        const latest = await db
          .prepare("SELECT created_at FROM password_resets WHERE email = ? ORDER BY created_at DESC LIMIT 1")
          .bind(email)
          .first();
        if (latest && latest.created_at) {
          const ageMs = Date.now() - Date.parse(latest.created_at);
          if (Number.isFinite(ageMs) && ageMs < 45000) {
            return json({ detail: "Please wait 45 seconds before requesting another reset code." }, 429);
          }
        }

        const code = generateOtpCode();
        const codeHash = await hashResetCode(email, code);
        const now = new Date();
        const createdAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");
        const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
        const resetId = `rst-${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

        await db.prepare("UPDATE password_resets SET used = 1 WHERE email = ? AND used = 0").bind(email).run();
        await db
          .prepare(
            "INSERT INTO password_resets (id, email, code_hash, expires_at, attempts, used, created_at) VALUES (?, ?, ?, ?, 0, 0, ?)"
          )
          .bind(resetId, email, codeHash, expiresAt, createdAt)
          .run();

        try {
          await sendPasswordResetEmail(env, settings, {
            toEmail: existing.email,
            userName: existing.name,
            code,
          });
        } catch (err) {
          await db.prepare("UPDATE password_resets SET used = 1 WHERE id = ?").bind(resetId).run();
          const msg = err instanceof Error ? err.message : String(err);
          return json({ detail: `Failed to send reset email: ${msg}` }, 502);
        }

        return json({
          ok: true,
          message: "If an account exists for that email, a 6-digit reset code has been sent.",
        });
      }

      if (method === "POST" && path === "/api/auth/reset-password") {
        const body = await request.json().catch(() => ({}));
        const email = String(body.email || "").trim().toLowerCase();
        const code = String(body.code || "").trim();
        const newPassword = String(body.new_password || "");

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json({ detail: "Please enter a valid email address." }, 400);
        }
        if (!/^\d{6}$/.test(code)) {
          return json({ detail: "Please enter the 6-digit reset code from your email." }, 400);
        }
        if (newPassword.length < 6 || newPassword.length > 128) {
          return json({ detail: "New password must be between 6 and 128 characters." }, 400);
        }

        const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
        const row = await db
          .prepare(
            `SELECT * FROM password_resets
             WHERE email = ? AND used = 0 AND expires_at > ?
             ORDER BY created_at DESC LIMIT 1`
          )
          .bind(email, nowIso)
          .first();

        if (!row) {
          return json({ detail: "Invalid or expired reset code. Please request a new code." }, 400);
        }
        if (Number(row.attempts || 0) >= 5) {
          await db.prepare("UPDATE password_resets SET used = 1 WHERE id = ?").bind(row.id).run();
          return json({ detail: "Too many incorrect attempts. Please request a new reset code." }, 429);
        }

        const valid = await verifyResetCodeHash(email, code, row.code_hash);
        if (!valid) {
          await db
            .prepare("UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?")
            .bind(row.id)
            .run();
          return json({ detail: "Incorrect reset code." }, 400);
        }

        const user = await getUserByEmail(db, email);
        if (!user) {
          return json({ detail: "Account not found." }, 404);
        }

        const newHash = await hashPassword(newPassword);
        await db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(newHash, user.id).run();
        await db.prepare("UPDATE password_resets SET used = 1 WHERE email = ?").bind(email).run();
        await revokeAllUserSessions(db, user.id);

        return json({
          ok: true,
          message: "Password updated! You can now sign in with your new password.",
        });
      }

      const authUser = await getAuthenticatedUser(db, request, adminEmail);

      if (method === "GET" && path === "/api/auth/me") {
        if (!authUser) return json({ detail: "Not authenticated" }, 401);
        return json({ user: authUser });
      }

      if (method === "GET" && path === "/api/health") {
        const settings = await getSettings(db, env, authUser?.id || null);
        const hindsight = await checkHindsightHealth(db, env, authUser?.id || null);
        const configured = Object.entries(settings.provider_keys || {})
          .filter(([, v]) => Boolean(v))
          .map(([k]) => k);
        return json({
          status: "ok",
          app: "Sync_Ai",
          runtime: "cloudflare-workers-d1",
          authenticated: Boolean(authUser),
          user: authUser,
          hindsight,
          configured_providers: authUser ? configured : [],
          promo_code: HINDSIGHT_PROMO_CODE,
        });
      }

      if (method === "GET" && path === "/api/providers") {
        const settings = await getSettings(db, env, authUser?.id || null);
        const keys = settings.provider_keys || {};
        const models = settings.provider_models || {};
        const items = Object.values(PROVIDERS).map((spec) => ({
          id: spec.id,
          name: spec.name,
          short_name: spec.short_name,
          badge_color: spec.badge_color,
          badge_bg: spec.badge_bg,
          default_model: models[spec.id] || spec.default_model,
          models: spec.models,
          free_tier_note: spec.free_tier_note,
          tagline: spec.tagline,
          has_key: authUser ? Boolean(keys[spec.id]) : false,
        }));
        return json({ providers: items, failover_chain: settings.failover_chain || [] });
      }

      // All workspace routes below require an authenticated user
      if (!authUser) {
        return json({ detail: "Authentication required. Please sign in or create an account." }, 401);
      }

      if (method === "GET" && path === "/api/projects") {
        return json({ projects: await listProjects(db, authUser.id) });
      }

      if (method === "POST" && path === "/api/projects") {
        const body = await request.json();
        const name = (body.name || "").trim();
        if (name.length < 2) return json({ detail: "Project name is required" }, 400);
        const project = await createProject(db, authUser.id, {
          name,
          description: (body.description || "").trim(),
          tech_stack: Array.isArray(body.tech_stack) ? body.tech_stack.map((s) => String(s).trim()).filter(Boolean) : [],
          bank_id: body.bank_id ? String(body.bank_id).trim() : null,
        });
        ctx.waitUntil(ensureBank(db, env, project.bank_id, project.name, project.description, authUser.id));
        return json({ project });
      }

      const projectMatch = path.match(/^\/api\/projects\/([^/]+)$/);
      if (method === "GET" && projectMatch) {
        const pid = decodeURIComponent(projectMatch[1]);
        const project = await getProject(db, pid, authUser.id);
        if (!project) return json({ detail: "Project not found" }, 404);
        return json({ project });
      }
      if (method === "DELETE" && projectMatch) {
        const pid = decodeURIComponent(projectMatch[1]);
        const remaining = await deleteProject(db, env, pid, authUser.id);
        if (!remaining) return json({ detail: "Project not found" }, 404);
        return json({ deleted: true, projects: remaining });
      }

      const msgsMatch = path.match(/^\/api\/projects\/([^/]+)\/messages$/);
      if (method === "GET" && msgsMatch) {
        const pid = decodeURIComponent(msgsMatch[1]);
        const project = await getProject(db, pid, authUser.id);
        if (!project) return json({ detail: "Project not found" }, 404);
        return json({ messages: await listMessages(db, pid) });
      }

      const memMatch = path.match(/^\/api\/projects\/([^/]+)\/memories$/);
      if (method === "GET" && memMatch) {
        const pid = decodeURIComponent(memMatch[1]);
        const project = await getProject(db, pid, authUser.id);
        if (!project) return json({ detail: "Project not found" }, 404);
        const memories = await listMemoryMirror(db, pid);
        const hindsight = await checkHindsightHealth(db, env, authUser.id);
        const totalRedactions = memories.reduce((acc, m) => acc + (m.redactions_count || 0), 0);
        return json({ project, memories, total_redactions: totalRedactions, hindsight });
      }

      const reflectMatch = path.match(/^\/api\/projects\/([^/]+)\/memories\/reflect$/);
      if (method === "POST" && reflectMatch) {
        const pid = decodeURIComponent(reflectMatch[1]);
        const project = await getProject(db, pid, authUser.id);
        if (!project) return json({ detail: "Project not found" }, 404);
        const body = await request.json().catch(() => ({}));
        const q = body.query || "What architectural decisions, recurring bugs, and coding conventions define this codebase?";
        return json(await reflectOnBank(db, env, pid, project.bank_id, q, authUser.id));
      }

      if (method === "POST" && path === "/api/chat") {
        const req = await request.json();
        const project = await getProject(db, req.project_id, authUser.id);
        if (!project) return json({ detail: "Project not found" }, 404);

        const providerId = req.provider in PROVIDERS ? req.provider : "gemini";
        const useMemory = req.use_memory !== false;
        const compareMode = Boolean(req.compare_mode);
        const simulate429 = Boolean(req.simulate_429);
        const history = await listMessages(db, req.project_id);

        const rawAttachments = Array.isArray(req.attachments) ? req.attachments.slice(0, 5) : [];
        const attachments = rawAttachments
          .filter((a) => a && typeof a === "object" && a.name)
          .map((a) => ({
            name: String(a.name).slice(0, 120),
            type: String(a.type || "application/octet-stream").slice(0, 80),
            size: Number(a.size || 0),
            kind: String(a.kind || "binary"),
            data_url: typeof a.data_url === "string" && a.data_url.length <= 2800000 ? a.data_url : null,
            text_content: typeof a.text_content === "string" ? a.text_content.slice(0, 24000) : null,
          }));
        const storedAttachments = attachments.map((a) => ({
          name: a.name,
          type: a.type,
          size: a.size,
          kind: a.kind,
          data_url: a.data_url && a.type.startsWith("image/") && a.data_url.length <= 300000 ? a.data_url : null,
        }));

        const rawPrompt = (req.message || "").trim() || (attachments.length ? `Analyze attached file(s): ${attachments.map((a) => a.name).join(", ")}` : "");
        if (!rawPrompt) return json({ detail: "Message or attachment is required" }, 400);

        const { cleaned: sanitizedUserMsg, redactions: userRedactions } = stripSecrets(rawPrompt);
        const userRecord = await saveMessage(db, {
          project_id: req.project_id,
          role: "user",
          content: sanitizedUserMsg,
          use_memory: useMemory,
          attachments: storedAttachments,
          redactions_count: userRedactions.length,
        });

        if (compareMode) {
          const { recalled, engineSource } = await recallMemories(
            db,
            env,
            req.project_id,
            project.bank_id,
            sanitizedUserMsg,
            5,
            authUser.id
          );
          const [withRes, withoutRes] = await Promise.all([
            generateWithFailover(db, env, {
              project,
              userId: authUser.id,
              preferredProvider: providerId,
              preferredModel: req.model,
              history,
              userPrompt: sanitizedUserMsg,
              attachments,
              recalledMemories: recalled,
              useMemory: true,
              simulate429,
            }),
            generateWithFailover(db, env, {
              project,
              userId: authUser.id,
              preferredProvider: providerId,
              preferredModel: req.model,
              history: [],
              userPrompt: sanitizedUserMsg,
              attachments,
              recalledMemories: [],
              useMemory: false,
              simulate429: false,
            }),
          ]);

          const retainInfo = await retainInteraction(
            db,
            env,
            req.project_id,
            project.bank_id,
            rawPrompt,
            withRes.content,
            withRes.provider,
            withRes.model,
            authUser.id
          );

          const assistantRecord = await saveMessage(db, {
            project_id: req.project_id,
            role: "assistant",
            content: withRes.content,
            provider: withRes.provider,
            model: withRes.model,
            use_memory: true,
            recalled_memories: recalled,
            failover_info: withRes.failover_info,
            distilled_outcome: retainInfo.distilled_outcome,
            redactions_count: retainInfo.redactions_count + userRedactions.length,
            latency_ms: withRes.latency_ms,
          });

          return json({
            user_message: userRecord,
            assistant_message: assistantRecord,
            comparison: {
              with_memory: {
                content: withRes.content,
                provider: withRes.provider,
                provider_name: withRes.provider_name,
                model: withRes.model,
                recalled_count: recalled.length,
                recalled_memories: recalled,
                latency_ms: withRes.latency_ms,
              },
              without_memory: {
                content: withoutRes.content,
                provider: withoutRes.provider,
                provider_name: withoutRes.provider_name,
                model: withoutRes.model,
                recalled_count: 0,
                recalled_memories: [],
                latency_ms: withoutRes.latency_ms,
              },
            },
            memory_engine: engineSource,
            retain_info: retainInfo,
            project: await getProject(db, req.project_id, authUser.id),
          });
        }

        let recalled = [];
        let engineSource = "disabled";
        if (useMemory) {
          const rec = await recallMemories(
            db,
            env,
            req.project_id,
            project.bank_id,
            sanitizedUserMsg,
            5,
            authUser.id
          );
          recalled = rec.recalled;
          engineSource = rec.engineSource;
        }

        const llmRes = await generateWithFailover(db, env, {
          project,
          userId: authUser.id,
          preferredProvider: providerId,
          preferredModel: req.model,
          history: useMemory ? history : [],
          userPrompt: sanitizedUserMsg,
          attachments,
          recalledMemories: recalled,
          useMemory,
          simulate429,
        });

        let retainInfo = null;
        let distilledOutcome = null;
        let totalRedactions = userRedactions.length;

        if (useMemory) {
          retainInfo = await retainInteraction(
            db,
            env,
            req.project_id,
            project.bank_id,
            rawPrompt,
            llmRes.content,
            llmRes.provider,
            llmRes.model,
            authUser.id
          );
          distilledOutcome = retainInfo.distilled_outcome;
          totalRedactions += retainInfo.redactions_count;
        }

        const assistantRecord = await saveMessage(db, {
          project_id: req.project_id,
          role: "assistant",
          content: llmRes.content,
          provider: llmRes.provider,
          model: llmRes.model,
          use_memory: useMemory,
          recalled_memories: recalled,
          failover_info: llmRes.failover_info,
          distilled_outcome: distilledOutcome,
          redactions_count: totalRedactions,
          latency_ms: llmRes.latency_ms,
        });

        return json({
          user_message: userRecord,
          assistant_message: assistantRecord,
          is_simulated: llmRes.is_simulated,
          memory_engine: engineSource,
          retain_info: retainInfo,
          project: await getProject(db, req.project_id, authUser.id),
        });
      }

      if (method === "POST" && path === "/api/demo/reset") {
        await resetDemoData(db, env, authUser.id);
        return json({ status: "reset", projects: await listProjects(db, authUser.id) });
      }

      if (method === "GET" && path === "/api/admin/overview") {
        if (!authUser.is_admin) {
          return json({ detail: "Admin access required." }, 403);
        }
        const [users, rawSettings] = await Promise.all([
          listAllUsersAdmin(db),
          getGlobalSettingsAdmin(db, env),
        ]);
        return json({
          users,
          settings: formatAdminSettings(rawSettings),
        });
      }

      if (method === "POST" && path === "/api/admin/settings") {
        if (!authUser.is_admin) {
          return json({ detail: "Admin access required." }, 403);
        }
        const body = await request.json();
        const updated = await updateGlobalSettingsAdmin(db, env, body);
        return json({ settings: formatAdminSettings(updated) });
      }

      if (method === "GET" && path === "/api/settings") {
        if (!authUser.is_admin) {
          return json({ detail: "API keys are restricted to admin." }, 403);
        }
        return json(formatAdminSettings(await getGlobalSettingsAdmin(db, env)));
      }

      if (method === "POST" && path === "/api/settings") {
        if (!authUser.is_admin) {
          return json({ detail: "API keys are restricted to admin." }, 403);
        }
        const body = await request.json();
        const updated = await updateGlobalSettingsAdmin(db, env, body);
        return json(formatAdminSettings(updated));
      }

      return json({ detail: "Not found" }, 404);
    } catch (err) {
      console.error(JSON.stringify({ message: "request_failed", path, error: err instanceof Error ? err.message : String(err) }));
      return json({ detail: err instanceof Error ? err.message : "Internal Server Error" }, 500);
    }
  },
};
