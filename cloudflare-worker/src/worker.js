import {
  DEFAULT_ADMIN_EMAIL,
  HINDSIGHT_CLOUD_API_URL,
  HINDSIGHT_CLOUD_UI_URL,
  HINDSIGHT_LOCAL_API_URL,
  HINDSIGHT_LOCAL_UI_URL,
  HINDSIGHT_PROMO_CODE,
  PROVIDERS,
} from "./config.js";
import {
  buildSessionCookie,
  createSession,
  ensureAuthSchema,
  generateOtpCode,
  getAuthenticatedUser,
  hashPassword,
  hashResetCode,
  revokeAllUserSessions,
  revokeSession,
  verifyPassword,
  verifyResetCodeHash,
} from "./auth.js";
import {
  createProject,
  createUser,
  deleteProject,
  ensureSeeded,
  getGlobalSettingsAdmin,
  getProject,
  getSettings,
  getUserByEmail,
  listAllUsersAdmin,
  listMemoryMirror,
  listMessages,
  listProjects,
  resetDemoData,
  saveMessage,
  seedUserWorkspace,
  updateGlobalSettingsAdmin,
} from "./db.js";
import { generateWithFailover } from "./llm.js";
import {
  checkHindsightHealth,
  ensureBank,
  recallMemories,
  reflectOnBank,
  retainInteraction,
} from "./memory.js";
import { stripSecrets } from "./security.js";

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
