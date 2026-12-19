import { HINDSIGHT_CLOUD_UI_URL, HINDSIGHT_LOCAL_UI_URL } from "./config.js";
import {
  getSettings,
  incrementProjectInteraction,
  listMemoryMirror,
  saveMemoryMirror,
} from "./db.js";
import { stripSecrets, stripSecretsFromObject } from "./security.js";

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

export async function checkHindsightHealth(db, env, userId = null) {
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

export async function ensureBank(db, env, bankId, projectName, description, userId = null) {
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

export async function recallMemories(db, env, projectId, bankId, query, limit = 5, userId = null) {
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

export function distillStructuredOutcome(userPrompt, assistantReply, provider, model) {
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

export async function retainInteraction(db, env, projectId, bankId, userPrompt, assistantReply, provider, model, userId = null) {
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

export async function reflectOnBank(db, env, projectId, bankId, query, userId = null) {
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
