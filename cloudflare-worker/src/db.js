import {
  DEFAULT_FAILOVER_CHAIN,
  HINDSIGHT_CLOUD_API_URL,
  PROVIDERS,
} from "./config.js";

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

export async function ensureSeeded(db, env) {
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

export async function getUserByEmail(db, email) {
  return db.prepare("SELECT * FROM users WHERE email = ?").bind(email.toLowerCase().trim()).first();
}

export async function createUser(db, { email, name, passwordHash, isAdmin = false }) {
  const id = shortId("usr");
  const now = utcNowIso();
  const normalizedEmail = email.toLowerCase().trim();
  await db
    .prepare("INSERT INTO users (id, email, name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, normalizedEmail, name.trim(), passwordHash, isAdmin ? 1 : 0, now)
    .run();
  return { id, email: normalizedEmail, name: name.trim(), is_admin: Boolean(isAdmin), created_at: now };
}

export async function seedUserWorkspace(db, env, userId) {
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

export async function listAllUsersAdmin(db) {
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

export async function getGlobalSettingsAdmin(db, env) {
  return getSettings(db, env, null);
}

export async function updateGlobalSettingsAdmin(db, env, payload) {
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

export async function resetDemoData(db, env, userId) {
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

export async function getSettings(db, env, userId = null) {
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

export async function updateSettings(db, env, userId, payload) {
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

export async function listProjects(db, userId) {
  const { results } = await db
    .prepare("SELECT * FROM projects WHERE user_id = ? ORDER BY created_at ASC")
    .bind(userId)
    .all();
  return (results || []).map(rowToProject);
}

export async function getProject(db, projectId, userId = null) {
  const row = userId
    ? await db.prepare("SELECT * FROM projects WHERE id = ? AND user_id = ?").bind(projectId, userId).first()
    : await db.prepare("SELECT * FROM projects WHERE id = ?").bind(projectId).first();
  return row ? rowToProject(row) : null;
}

export async function createProject(db, userId, { name, description = "", tech_stack = [], bank_id = null }) {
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

export async function deleteProject(db, env, projectId, userId) {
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

export async function incrementProjectInteraction(db, projectId) {
  await db.prepare("UPDATE projects SET interaction_count = interaction_count + 1 WHERE id = ?").bind(projectId).run();
  const row = await db.prepare("SELECT interaction_count FROM projects WHERE id = ?").bind(projectId).first();
  return row ? Number(row.interaction_count) : 1;
}

export async function listMessages(db, projectId) {
  const { results } = await db
    .prepare("SELECT * FROM messages WHERE project_id = ? ORDER BY created_at ASC, rowid ASC")
    .bind(projectId)
    .all();
  return (results || []).map(rowToMessage);
}

export async function saveMessage(db, msg) {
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

export async function saveMemoryMirror(db, rec) {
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

export async function listMemoryMirror(db, projectId) {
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
