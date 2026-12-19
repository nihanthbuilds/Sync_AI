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

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

export async function verifyPassword(password, storedHash) {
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

export async function ensureAuthSchema(db, adminEmail = "") {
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

export function extractSessionToken(request) {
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

export function buildSessionCookie(token, requestUrl, maxAgeSeconds = 2592000) {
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

export async function createSession(db, userId) {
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

export async function getAuthenticatedUser(db, request, adminEmail = "") {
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

export async function revokeSession(db, request) {
  const token = extractSessionToken(request);
  if (!token) return;
  await db.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
}

export async function revokeAllUserSessions(db, userId) {
  if (!userId) return;
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}

export function generateOtpCode() {
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < 4294000000) {
      return String(buf[0] % 1000000).padStart(6, "0");
    }
  }
}

export async function hashResetCode(email, code) {
  const payload = `${String(email || "").toLowerCase().trim()}:${String(code || "").trim()}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return bytesToHex(new Uint8Array(digest));
}

export async function verifyResetCodeHash(email, code, expectedHex) {
  const actualHex = await hashResetCode(email, code);
  const actualBytes = hexToBytes(actualHex);
  const expectedBytes = hexToBytes(expectedHex);
  if (!actualBytes.length || actualBytes.length !== expectedBytes.length) return false;
  return timingSafeEqual(actualBytes, expectedBytes);
}
