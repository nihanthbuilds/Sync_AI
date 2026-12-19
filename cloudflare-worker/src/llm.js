import { PROVIDERS } from "./config.js";
import { getSettings } from "./db.js";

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

export async function generateWithFailover(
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
