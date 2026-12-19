const AUTH_TOKEN_KEY = "relay_session_token";

const state = {
  user: null,
  authMode: "login",
  projects: [],
  activeProjectId: null,
  providers: [],
  selectedProvider: "gemini",
  selectedModel: "gemini-3.5-flash-lite",
  useMemory: true,
  compareMode: false,
  simulate429: false,
  messages: [],
  health: null,
  memoriesData: null,
  adminUsers: [],
  pendingAttachments: [],
  learnedMemoriesHidden: false,
  hiddenMemoryIds: new Set(),
  voiceChatEnabled: false,
  isDictating: false,
  recognition: null,
  speakingBtn: null,
  sending: false,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMarkdown(text) {
  if (!text) return "";
  const codeBlocks = [];
  let safe = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<pre><code class="lang-${escapeHtml(lang)}">${escapeHtml(code.trimEnd())}</code></pre>`
    );
    return `@@CODEBLOCK_${idx}@@`;
  });

  safe = escapeHtml(safe);
  safe = safe.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  safe = safe.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  safe = safe.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  safe = safe.replace(/^&gt;\s?(.*)$/gm, "<blockquote>$1</blockquote>");
  safe = safe.replace(/\n/g, "<br>");

  codeBlocks.forEach((block, i) => {
    safe = safe.replace(`@@CODEBLOCK_${i}@@`, block);
  });
  return safe;
}

function getStoredToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

function setStoredToken(token) {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token);
    else localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // Ignore storage quota / private mode issues
  }
}

function syncUserBadge() {
  const user = state.user;
  if (!user) return;
  const initial = (user.name || user.email || "R").trim().charAt(0).toUpperCase() || "R";
  if ($("sidebarUserAvatar")) $("sidebarUserAvatar").textContent = initial;
  if ($("sidebarUserName")) $("sidebarUserName").textContent = user.name || "Developer";
  if ($("sidebarUserEmail")) $("sidebarUserEmail").textContent = user.email || "";
  if ($("menuUserEmail")) $("menuUserEmail").textContent = user.email || "";

  const isAdmin = Boolean(user.is_admin);
  $("headerAdminBtn")?.classList.toggle("hidden", !isAdmin);
  $("openAdminPanelBtn")?.classList.toggle("hidden", !isAdmin);
}

function setAuthMode(mode, { preserveMessages = false } = {}) {
  const validModes = ["login", "signup", "reset-request", "reset-confirm"];
  state.authMode = validModes.includes(mode) ? mode : "login";

  const isLogin = state.authMode === "login";
  const isSignup = state.authMode === "signup";
  const isResetReq = state.authMode === "reset-request";
  const isResetConfirm = state.authMode === "reset-confirm";
  const isReset = isResetReq || isResetConfirm;

  document.querySelector(".auth-tabs")?.classList.toggle("hidden", isReset);
  $("authTabLogin")?.classList.toggle("active", isLogin);
  $("authTabSignup")?.classList.toggle("active", isSignup);
  $("authTabLogin")?.setAttribute("aria-selected", String(isLogin));
  $("authTabSignup")?.setAttribute("aria-selected", String(isSignup));

  $("authNameWrap")?.classList.toggle("hidden", !isSignup);
  $("authPasswordWrap")?.classList.toggle("hidden", isReset);
  $("authResetCodeWrap")?.classList.toggle("hidden", !isResetConfirm);
  $("authNewPasswordWrap")?.classList.toggle("hidden", !isResetConfirm);
  $("authResetSecondaryRow")?.classList.toggle("hidden", !isReset);

  if ($("authPasswordInput")) {
    $("authPasswordInput").setAttribute("autocomplete", isSignup ? "new-password" : "current-password");
  }
  if ($("authToggleResetStepBtn")) {
    $("authToggleResetStepBtn").textContent = isResetConfirm ? "Send a new code" : "I already have a code";
  }
  if ($("authSubmitBtn")) {
    const labels = {
      login: "Sign In to Workspace",
      signup: "Create Personal Workspace",
      "reset-request": "Send Reset Code",
      "reset-confirm": "Reset Password",
    };
    $("authSubmitBtn").textContent = labels[state.authMode];
  }
  if (!preserveMessages) {
    showAuthError("");
    showAuthSuccess("");
  }
}

function showAuthError(msg) {
  const box = $("authErrorBox");
  if (!box) return;
  if (!msg) {
    box.classList.add("hidden");
    box.textContent = "";
    return;
  }
  box.textContent = msg;
  box.classList.remove("hidden");
}

function showAuthSuccess(msg) {
  const box = $("authSuccessBox");
  if (!box) return;
  if (!msg) {
    box.classList.add("hidden");
    box.textContent = "";
    return;
  }
  box.textContent = msg;
  box.classList.remove("hidden");
}

function showAuthOverlay(errMsg = "") {
  closeAllPopovers();
  closeDrawers();
  document.querySelectorAll(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
  $("appShell")?.classList.add("hidden");
  $("authOverlay")?.classList.remove("hidden");
  showAuthError(errMsg);
}

async function enterWorkspace(user) {
  state.user = user;
  syncUserBadge();
  $("authOverlay")?.classList.add("hidden");
  $("appShell")?.classList.remove("hidden");
  showAuthError("");
  await Promise.all([loadHealth(), loadProviders(), loadProjects()]);
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const mode = state.authMode;
  const email = ($("authEmailInput")?.value || "").trim();
  const btn = $("authSubmitBtn");

  showAuthError("");
  showAuthSuccess("");

  if (!email) {
    showAuthError("Please enter your email address.");
    return;
  }

  if (mode === "reset-request") {
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Sending reset code...";
    }
    try {
      const res = await api("/api/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setAuthMode("reset-confirm", { preserveMessages: true });
      showAuthSuccess(res.message || "Check your email for the 6-digit reset code.");
      $("authResetCodeInput")?.focus();
    } catch (err) {
      showAuthError(err.message || "Could not send reset code.");
    } finally {
      if (btn) {
        btn.disabled = false;
        setAuthMode(state.authMode, { preserveMessages: true });
      }
    }
    return;
  }

  if (mode === "reset-confirm") {
    const code = ($("authResetCodeInput")?.value || "").trim();
    const newPassword = $("authNewPasswordInput")?.value || "";
    if (!/^\d{6}$/.test(code)) {
      showAuthError("Please enter the 6-digit code sent to your email.");
      return;
    }
    if (newPassword.length < 6) {
      showAuthError("New password must be at least 6 characters.");
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Resetting password...";
    }
    try {
      const res = await api("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ email, code, new_password: newPassword }),
      });
      if ($("authResetCodeInput")) $("authResetCodeInput").value = "";
      if ($("authNewPasswordInput")) $("authNewPasswordInput").value = "";
      if ($("authPasswordInput")) $("authPasswordInput").value = "";
      setAuthMode("login", { preserveMessages: true });
      showAuthSuccess(res.message || "Password updated! Please sign in.");
      $("authPasswordInput")?.focus();
    } catch (err) {
      showAuthError(err.message || "Password reset failed.");
    } finally {
      if (btn) {
        btn.disabled = false;
        setAuthMode(state.authMode, { preserveMessages: true });
      }
    }
    return;
  }

  const isSignup = mode === "signup";
  const name = ($("authNameInput")?.value || "").trim();
  const password = $("authPasswordInput")?.value || "";

  if (isSignup && name.length < 2) {
    showAuthError("Please enter your name (at least 2 characters).");
    return;
  }
  if (password.length < 6) {
    showAuthError("Password must be at least 6 characters.");
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = isSignup ? "Creating workspace..." : "Signing in...";
  }

  try {
    const endpoint = isSignup ? "/api/auth/signup" : "/api/auth/login";
    const payload = isSignup ? { name, email, password } : { email, password };
    const res = await api(endpoint, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (res.token) setStoredToken(res.token);
    state.activeProjectId = null;
    if ($("authPasswordInput")) $("authPasswordInput").value = "";
    await enterWorkspace(res.user);
  } catch (err) {
    showAuthError(err.message || "Authentication failed.");
  } finally {
    if (btn) {
      btn.disabled = false;
      setAuthMode(state.authMode, { preserveMessages: true });
    }
  }
}

async function handleLogout() {
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: getStoredToken() ? { Authorization: `Bearer ${getStoredToken()}` } : {},
    });
  } catch {
    // Ignore logout network hiccup
  }
  setStoredToken("");
  state.user = null;
  state.projects = [];
  state.activeProjectId = null;
  state.messages = [];
  state.memoriesData = null;
  state.adminUsers = [];
  $("headerAdminBtn")?.classList.add("hidden");
  $("openAdminPanelBtn")?.classList.add("hidden");
  if ($("chatFeed")) $("chatFeed").innerHTML = "";
  setAuthMode("login");
  showAuthOverlay("");
}

async function api(url, options = {}) {
  const token = getStoredToken();
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers,
  });
  if (!res.ok) {
    const txt = await res.text();
    let msg = txt || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(txt);
      if (parsed && typeof parsed.detail === "string") msg = parsed.detail;
    } catch {
      // Plain text error
    }
    if (res.status === 401 && !url.startsWith("/api/auth/")) {
      setStoredToken("");
      state.user = null;
      showAuthOverlay("Session expired. Please sign in again.");
    }
    throw new Error(msg);
  }
  return res.json();
}

function getProviderMeta(providerId) {
  return (
    state.providers.find((p) => p.id === providerId) || {
      id: providerId,
      name: providerId,
      short_name: providerId,
      badge_color: "#38bdf8",
      badge_bg: "rgba(56, 189, 248, 0.14)",
      default_model: "",
      models: [],
    }
  );
}

/* Drawers & Popovers */
function openDrawer(side) {
  closeAllPopovers();
  const left = $("leftDrawer");
  const right = $("memoryDrawer");
  const backdrop = $("drawerBackdrop");

  if (side === "left") {
    right.classList.remove("open");
    left.classList.add("open");
  } else {
    left.classList.remove("open");
    right.classList.add("open");
  }
  backdrop.classList.remove("hidden");
}

function closeDrawers() {
  $("leftDrawer").classList.remove("open");
  $("memoryDrawer").classList.remove("open");
  $("drawerBackdrop").classList.add("hidden");
}

function closeAllPopovers() {
  $("modelPopover")?.classList.add("hidden");
  $("projectPopover")?.classList.add("hidden");
  $("headerMenuPopover")?.classList.add("hidden");
  $("mobileToolsPopover")?.classList.add("hidden");
  $("modelPillBtn")?.setAttribute("aria-expanded", "false");
  $("projectSwitcherBtn")?.setAttribute("aria-expanded", "false");
  $("headerMenuBtn")?.setAttribute("aria-expanded", "false");
  $("mobileToolsBtn")?.setAttribute("aria-expanded", "false");
}

function togglePopover(popoverId, btnId) {
  const el = $(popoverId);
  const wasHidden = el.classList.contains("hidden");
  closeAllPopovers();
  if (wasHidden) {
    el.classList.remove("hidden");
    $(btnId)?.setAttribute("aria-expanded", "true");
  }
}

/* Initialization */
async function init() {
  syncToggleUI();
  bindEvents();
  setAuthMode("login");
  try {
    const data = await api("/api/auth/me");
    await enterWorkspace(data.user);
  } catch {
    setStoredToken("");
    showAuthOverlay("");
  }
}

async function loadHealth() {
  try {
    state.health = await api("/api/health");
    const hs = state.health.hindsight || {};
    const dot = $("hindsightDot");
    const link = $("controlPlaneLink");
    const label = $("controlPlaneLabel");

    link.href = hs.control_plane_url || "https://ui.hindsight.vectorize.io";
    if (hs.connected) {
      dot.classList.add("online");
      label.textContent =
        hs.mode === "cloud" ? "Hindsight Cloud UI" : "Hindsight Control Plane (:9999)";
    } else {
      dot.classList.remove("online");
      label.textContent =
        hs.mode === "cloud" ? "Hindsight Cloud UI" : "Hindsight Plane (Mirror)";
    }

    syncHeaderMemoryDot();
  } catch (err) {
    console.error("Health check failed:", err);
  }
}

function syncHeaderMemoryDot() {
  const dot = $("headerMemoryDot");
  dot.classList.remove("online", "off");
  if (!state.useMemory) {
    dot.classList.add("off");
  } else if (state.health?.hindsight?.connected) {
    dot.classList.add("online");
  }
}

async function loadProviders() {
  const data = await api("/api/providers");
  state.providers = data.providers || [];
  const current = getProviderMeta(state.selectedProvider);
  if (!state.selectedModel || !current.models.includes(state.selectedModel)) {
    state.selectedModel = current.default_model;
  }
  renderModelPill();
  renderModelPopover();
}

async function loadProjects() {
  const data = await api("/api/projects");
  state.projects = data.projects || [];
  if (!state.activeProjectId && state.projects.length > 0) {
    state.activeProjectId = state.projects[0].id;
  }
  renderProjects();
  if (state.activeProjectId) {
    await selectProject(state.activeProjectId);
  }
}

async function selectProject(projectId) {
  state.activeProjectId = projectId;
  renderProjects();
  const [{ project }, { messages }, memData] = await Promise.all([
    api(`/api/projects/${projectId}`),
    api(`/api/projects/${projectId}/messages`),
    api(`/api/projects/${projectId}/memories`),
  ]);

  const idx = state.projects.findIndex((p) => p.id === projectId);
  if (idx >= 0) state.projects[idx] = project;

  state.messages = messages;
  state.memoriesData = memData;
  renderActiveProjectHeader(project);
  renderSidebarSnapshot(project);
  renderMessages();
  renderMemoryDrawer(memData);
}

function renderProjects() {
  const lists = [$("projectList"), $("projectPopoverList")];
  lists.forEach((list) => {
    if (!list) return;
    list.innerHTML = "";
    state.projects.forEach((p) => {
      const row = document.createElement("div");
      row.className = "project-row";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `project-item ${p.id === state.activeProjectId ? "active" : ""}`;
      btn.innerHTML = `
        <div class="project-item-title">${escapeHtml(p.name)}</div>
        <div class="project-item-meta">
          <span>Workspace</span>
          <span>#${p.interaction_count}</span>
        </div>
      `;
      btn.addEventListener("click", () => {
        closeAllPopovers();
        closeDrawers();
        selectProject(p.id);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "project-delete-btn";
      delBtn.title = `Delete ${p.name}`;
      delBtn.setAttribute("aria-label", `Delete ${p.name}`);
      delBtn.innerHTML = `
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6l-1 14H6L5 6" />
          <path d="M10 11v6M14 11v6" />
          <path d="M9 6V4h6v2" />
        </svg>
      `;
      delBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!window.confirm(`Delete project "${p.name}" and its chat history?`)) return;
        await deleteProjectById(p.id);
      });

      row.appendChild(btn);
      row.appendChild(delBtn);
      list.appendChild(row);
    });
  });
}

async function deleteProjectById(projectId) {
  try {
    const res = await api(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" });
    state.projects = res.projects || [];
    if (!state.projects.some((p) => p.id === state.activeProjectId)) {
      state.activeProjectId = state.projects[0]?.id || null;
    }
    renderProjects();
    if (state.activeProjectId) {
      await selectProject(state.activeProjectId);
    }
  } catch (err) {
    alert(err.message || "Failed to delete project.");
  }
}

function renderActiveProjectHeader(project) {
  const shortTitle = project.name.split("—")[0].trim();
  $("activeProjectName").textContent = shortTitle || project.name;
  $("activeProjectName").title = project.name;
  $("activeStagePill").textContent = project.learning_stage?.label || "Interaction 1";

  const level = project.learning_stage?.level || 1;
  document.querySelectorAll(".curve-step").forEach((el) => {
    const stepLvl = Number(el.dataset.level);
    el.classList.toggle("reached", level >= stepLvl);
  });
}

function renderSidebarSnapshot(project) {
  $("snapshotProgressText").textContent = `${project.progress_pct}%`;
  $("snapshotProgressBar").style.width = `${project.progress_pct}%`;

  const logsEl = $("snapshotErrorLogs");
  const logs = project.error_logs || [];
  if (!logs.length) {
    logsEl.innerHTML = `<div class="error-log-item"><div class="error-log-msg">No runtime errors logged yet in this bank.</div></div>`;
    return;
  }
  logsEl.innerHTML = logs
    .map(
      (l) => `
      <div class="error-log-item" title="${escapeHtml(l.trace_hint || "")}">
        <div class="error-log-top">
          <span class="${l.level === "ERROR" ? "lvl-error" : "lvl-warn"}">${escapeHtml(l.level)}</span>
          <span>${escapeHtml(l.service)}</span>
        </div>
        <div class="error-log-msg">${escapeHtml(l.message)}</div>
      </div>
    `
    )
    .join("");
}

function formatModelLabel(meta, modelId) {
  const model = modelId || meta.default_model || "";
  if (!model) return meta.short_name;
  if (model.toLowerCase().startsWith(meta.short_name.toLowerCase())) {
    return model;
  }
  return `${meta.short_name} · ${model}`;
}

function renderModelPill() {
  const meta = getProviderMeta(state.selectedProvider);
  $("modelPillDot").style.background = meta.badge_color;
  $("modelPillDot").style.boxShadow = `0 0 8px ${meta.badge_color}`;
  $("modelPillLabel").textContent = formatModelLabel(meta, state.selectedModel);
}

function renderModelPopover() {
  const list = $("modelPopoverList");
  list.innerHTML = "";
  state.providers.forEach((p) => {
    const opt = document.createElement("button");
    opt.type = "button";
    opt.className = `popover-option ${p.id === state.selectedProvider ? "active" : ""}`;
    const keyBadge = p.has_key ? "Live" : "Demo";
    opt.innerHTML = `
      <div class="pop-opt-left">
        <span class="model-dot" style="background:${p.badge_color};box-shadow:0 0 8px ${p.badge_color}"></span>
        <div>
          <div class="pop-opt-title">${escapeHtml(p.name)}</div>
          <div class="pop-opt-sub">${escapeHtml(p.tagline)}</div>
        </div>
      </div>
      <div style="text-align:right">
        <div class="pop-opt-model">${escapeHtml(p.default_model)}</div>
        <div class="pop-opt-sub">${keyBadge}</div>
      </div>
    `;
    opt.addEventListener("click", () => {
      state.selectedProvider = p.id;
      state.selectedModel = p.default_model;
      renderModelPill();
      renderModelPopover();
      closeAllPopovers();
    });
    list.appendChild(opt);
  });
}

function scrollChatToBottom() {
  const canvas = $("chatCanvas");
  requestAnimationFrame(() => {
    canvas.scrollTop = canvas.scrollHeight;
  });
}

/* Chat Feed Rendering */
function renderMessages() {
  const feed = $("chatFeed");
  feed.innerHTML = "";

  if (!state.messages.length && !state.sending) {
    const welcome = document.createElement("div");
    welcome.className = "empty-welcome";
    welcome.innerHTML = `
      <h1 class="welcome-title">What are we shipping today?</h1>
      <p class="welcome-sub">
        Every AI model shares persistent workspace memory with automatic 429 failover.
      </p>
      <div class="welcome-chips">
        <button class="chip-btn" type="button" data-prompt="Remember our project architecture: FastAPI backend with SQLite WAL mode and JWT bearer authentication.">
          Save project architecture
        </button>
        <button class="chip-btn" type="button" data-prompt="Design a clean REST API error envelope and pagination pattern for our backend.">
          Design API conventions
        </button>
        <button class="chip-btn" type="button" data-prompt="Debug a 429 rate-limit retry bug and show how exponential backoff with jitter should look.">
          Debug 429 retry logic
        </button>
      </div>
    `;
    welcome.querySelectorAll(".chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = $("promptInput");
        input.value = btn.dataset.prompt || "";
        input.style.height = "auto";
        input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
        input.focus();
      });
    });
    feed.appendChild(welcome);
    return;
  }

  state.messages.forEach((msg) => {
    feed.appendChild(buildMessageNode(msg));
  });

  if (state.sending) {
    const pendingRow = document.createElement("div");
    pendingRow.className = "msg-row assistant";
    pendingRow.innerHTML = `
      <div class="typing-dots" aria-label="Generating response">
        <span></span><span></span><span></span>
      </div>
    `;
    feed.appendChild(pendingRow);
  }

  scrollChatToBottom();
}

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 102.4) / 10} KB`;
  return `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;
}

function buildMessageNode(msg) {
  const row = document.createElement("div");
  row.className = `msg-row ${msg.role}`;

  if (msg.role === "user") {
    const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
    if (atts.length) {
      const strip = document.createElement("div");
      strip.className = "msg-att-strip";
      atts.forEach((att) => {
        if (att.data_url && (att.type || "").startsWith("image/")) {
          const img = document.createElement("img");
          img.className = "msg-att-thumb";
          img.src = att.data_url;
          img.alt = att.name || "Attached image";
          strip.appendChild(img);
        } else {
          const pill = document.createElement("span");
          pill.className = "msg-att-pill";
          pill.textContent = `📎 ${att.name || "file"}${att.size ? ` · ${formatFileSize(att.size)}` : ""}`;
          strip.appendChild(pill);
        }
      });
      row.appendChild(strip);
    }

    if (msg.content) {
      const bubble = document.createElement("div");
      bubble.className = "user-bubble";
      bubble.textContent = msg.content;
      row.appendChild(bubble);
    }

    if (msg.redactions_count > 0) {
      const red = document.createElement("div");
      red.className = "redaction-notice";
      red.textContent = `🛡 Stripped ${msg.redactions_count} secret(s) before Hindsight retain()`;
      row.appendChild(red);
    }
    return row;
  }

  const meta = getProviderMeta(msg.provider || "gemini");

  if (msg.comparison) {
    const grid = document.createElement("div");
    grid.className = "compare-grid";
    const w = msg.comparison.with_memory;
    const wo = msg.comparison.without_memory;
    grid.innerHTML = `
      <div class="compare-col with-mem">
        <div class="compare-col-head">
          <span style="color:#67e8f9">✓ With Hindsight (${w.recalled_count} recalled)</span>
          <span class="model-meta-tag">${escapeHtml(w.provider_name)} · ${w.latency_ms}ms</span>
        </div>
        <div class="assistant-body">${renderMarkdown(w.content)}</div>
      </div>
      <div class="compare-col without-mem">
        <div class="compare-col-head">
          <span style="color:#fda4af">✕ Without Memory</span>
          <span class="model-meta-tag">${escapeHtml(wo.provider_name)} · ${wo.latency_ms}ms</span>
        </div>
        <div class="assistant-body">${renderMarkdown(wo.content)}</div>
      </div>
    `;
    row.appendChild(grid);
    return row;
  }

  /* Direct Gemini-style clean text immediately at top */
  const body = document.createElement("div");
  body.className = "assistant-body";
  body.innerHTML = renderMarkdown(msg.content);
  row.appendChild(body);

  const footer = document.createElement("div");
  footer.className = "assistant-meta-footer";

  const tag = document.createElement("span");
  tag.className = "msg-meta-tag";
  tag.textContent = meta.short_name;
  footer.appendChild(tag);

  const speakBtn = document.createElement("button");
  speakBtn.type = "button";
  speakBtn.className = "msg-footer-btn msg-speak-btn";
  speakBtn.title = "Listen to response";
  speakBtn.innerHTML = `<span>🔊</span><span>Listen</span>`;
  speakBtn.addEventListener("click", () => {
    if (speakBtn.classList.contains("speaking")) {
      stopSpeaking();
    } else {
      speakText(msg.content, speakBtn);
    }
  });
  footer.appendChild(speakBtn);

  const memBtn = document.createElement("button");
  memBtn.type = "button";
  memBtn.className = "msg-footer-btn";
  memBtn.title = "Inspect Hindsight memory";
  memBtn.textContent = "✦ Memory";
  memBtn.addEventListener("click", () => openDrawer("right"));
  footer.appendChild(memBtn);

  row.appendChild(footer);

  if (msg.redactions_count > 0) {
    const red = document.createElement("div");
    red.className = "redaction-notice";
    red.textContent = `🛡 ${msg.redactions_count} credential(s) redacted`;
    row.appendChild(red);
  }

  return row;
}

/* Human-Readable Memory Cards with Optional View JSON Toggle */
function renderMemoryDrawer(memData) {
  const { project, memories, total_redactions, hindsight } = memData;
  $("drawerEngineStatus").textContent = hindsight?.detail || "Hindsight Memory Ready";
  const visibleMemories = memories.filter((m) => !state.hiddenMemoryIds.has(m.id));
  $("metricMemoryCount").textContent = visibleMemories.length;
  $("metricRedactions").textContent = total_redactions;
  $("metricInteractions").textContent = project.interaction_count;
  $("headerMemoryCount").textContent = visibleMemories.length;

  const toggleSectionBtn = $("toggleLearnedMemoriesBtn");
  const cardsEl = $("memoryCards");
  if (toggleSectionBtn) {
    toggleSectionBtn.textContent = state.learnedMemoriesHidden ? "Show" : "Hide";
  }
  cardsEl.classList.toggle("hidden", state.learnedMemoriesHidden);
  cardsEl.innerHTML = "";

  if (!visibleMemories.length) {
    cardsEl.innerHTML = `<div class="mem-card"><div class="mem-card-body">${memories.length ? "All learned memories are hidden." : "No memories retained yet. Send a message with Memory ON to distill your first Hindsight record."}</div></div>`;
  } else {
    visibleMemories.forEach((m, idx) => {
      const card = document.createElement("div");
      card.className = "mem-card";

      const d = m.distilled || {};
      const chips = [];
      if (d.provider_used) chips.push(d.provider_used);
      (d.files_touched || []).slice(0, 3).forEach((f) => chips.push(f));
      if ((d.bugs_identified || []).length) chips.push(`${d.bugs_identified.length} bug(s)`);
      if ((d.conventions_learned || []).length) chips.push(`${d.conventions_learned.length} rule(s)`);

      const summaryText = d.decision || m.content;
      const jsonBlockId = `memJson_${idx}`;

      card.innerHTML = `
        <div class="mem-card-top">
          <span>#${m.interaction_number} · ${escapeHtml(m.memory_type)}</span>
          <span>${m.hindsight_synced ? "Hindsight Cloud" : "Mirror Active"}</span>
        </div>
        <div class="mem-card-body">${escapeHtml(summaryText)}</div>
        ${
          chips.length
            ? `<div class="mem-meta-chips">${chips
                .map((c) => `<span class="mem-chip">${escapeHtml(c)}</span>`)
                .join("")}</div>`
            : ""
        }
        <div class="mem-card-actions" style="display:flex;gap:6px;align-items:center">
          ${m.distilled ? `<button class="view-json-btn" type="button" data-json-target="${jsonBlockId}">View JSON</button>` : ""}
          <button class="view-json-btn mem-hide-card-btn" type="button">Hide</button>
        </div>
        ${m.distilled ? `<pre class="mem-card-json hidden" id="${jsonBlockId}">${escapeHtml(JSON.stringify(m.distilled, null, 2))}</pre>` : ""}
      `;

      const toggleBtn = card.querySelector(".view-json-btn:not(.mem-hide-card-btn)");
      if (toggleBtn) {
        toggleBtn.addEventListener("click", () => {
          const pre = card.querySelector(`#${jsonBlockId}`);
          const isHidden = pre.classList.toggle("hidden");
          toggleBtn.textContent = isHidden ? "View JSON" : "Hide JSON";
        });
      }
      card.querySelector(".mem-hide-card-btn")?.addEventListener("click", () => {
        state.hiddenMemoryIds.add(m.id);
        renderMemoryDrawer(state.memoriesData);
      });
      cardsEl.appendChild(card);
    });
  }

  const tasksEl = $("drawerTaskList");
  tasksEl.innerHTML = (project.tasks || [])
    .map(
      (t) => `
      <div class="task-row">
        <span class="task-badge ${escapeHtml(t.status)}">${escapeHtml(t.status)}</span>
        <span>${escapeHtml(t.title)}</span>
      </div>
    `
    )
    .join("");
}

/* Attachments, Voice-to-Text, and Voice Chat (TTS) */
function isLikelyTextFile(file) {
  const name = (file.name || "").toLowerCase();
  const type = (file.type || "").toLowerCase();
  if (type.startsWith("text/") || type.includes("json") || type.includes("xml") || type.includes("javascript")) {
    return true;
  }
  return /\.(txt|md|markdown|py|js|mjs|cjs|ts|tsx|jsx|json|yaml|yml|toml|ini|cfg|conf|env|sql|csv|tsv|html|htm|css|scss|sh|bat|ps1|go|rs|java|kt|c|cpp|h|hpp|rb|php|log)$/i.test(
    name
  );
}

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

async function resizeImageDataUrl(file) {
  const raw = await readAsDataURL(file);
  if (file.size <= 220 * 1024) return raw;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(raw);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => resolve(raw);
    img.src = raw;
  });
}

function renderAttachmentPreview() {
  const wrap = $("composerAttachments");
  if (!wrap) return;
  wrap.innerHTML = "";
  if (!state.pendingAttachments.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  state.pendingAttachments.forEach((att, idx) => {
    const chip = document.createElement("div");
    chip.className = "att-chip";
    if (att.data_url && (att.type || "").startsWith("image/")) {
      const img = document.createElement("img");
      img.className = "att-chip-thumb";
      img.src = att.data_url;
      img.alt = att.name;
      chip.appendChild(img);
    } else {
      const icon = document.createElement("span");
      icon.textContent = "📄";
      chip.appendChild(icon);
    }
    const label = document.createElement("span");
    label.className = "att-chip-name";
    label.textContent = att.name;
    label.title = `${att.name} (${formatFileSize(att.size)})`;
    chip.appendChild(label);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "att-chip-remove";
    rm.setAttribute("aria-label", `Remove ${att.name}`);
    rm.textContent = "✕";
    rm.addEventListener("click", () => {
      state.pendingAttachments.splice(idx, 1);
      renderAttachmentPreview();
    });
    chip.appendChild(rm);
    wrap.appendChild(chip);
  });
}

async function addAttachmentsFromFiles(fileList) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (state.pendingAttachments.length >= 5) break;
    const type = file.type || "";
    try {
      if (type.startsWith("image/")) {
        const data_url = await resizeImageDataUrl(file);
        state.pendingAttachments.push({
          name: file.name || "image.png",
          type: data_url.startsWith("data:image/jpeg") ? "image/jpeg" : type,
          size: file.size,
          kind: "image",
          data_url,
        });
      } else if (type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
        if (file.size > 1.8 * 1024 * 1024) {
          state.pendingAttachments.push({
            name: file.name,
            type: "application/pdf",
            size: file.size,
            kind: "binary",
            text_content: `[PDF file ${file.name} (${formatFileSize(file.size)}) attached; exceeds 1.8MB inline binary limit.]`,
          });
        } else {
          const data_url = await readAsDataURL(file);
          state.pendingAttachments.push({
            name: file.name,
            type: "application/pdf",
            size: file.size,
            kind: "pdf",
            data_url,
          });
        }
      } else if (isLikelyTextFile(file) || file.size <= 350 * 1024) {
        const text = await file.text();
        const isBinary = /\x00/.test(text.slice(0, 512));
        if (!isBinary) {
          state.pendingAttachments.push({
            name: file.name,
            type: type || "text/plain",
            size: file.size,
            kind: "text",
            text_content: text.slice(0, 24000),
          });
        } else {
          state.pendingAttachments.push({
            name: file.name,
            type: type || "application/octet-stream",
            size: file.size,
            kind: "binary",
          });
        }
      } else {
        state.pendingAttachments.push({
          name: file.name,
          type: type || "application/octet-stream",
          size: file.size,
          kind: "binary",
        });
      }
    } catch {
      state.pendingAttachments.push({
        name: file.name || "attachment",
        type: type || "application/octet-stream",
        size: file.size || 0,
        kind: "binary",
      });
    }
  }
  renderAttachmentPreview();
}

function updateVoiceStatusBar(text, visible) {
  const bar = $("voiceStatusBar");
  const label = $("voiceStatusText");
  if (!bar || !label) return;
  label.textContent = text;
  bar.classList.toggle("hidden", !visible);
}

function stopVoiceToText() {
  state.isDictating = false;
  $("voiceToTextBtn")?.classList.remove("recording");
  if (state.recognition) {
    try {
      state.recognition.stop();
    } catch {
      // ignore stop errors
    }
  }
  if (!window.speechSynthesis?.speaking) {
    updateVoiceStatusBar("", false);
  }
}

function toggleVoiceToText() {
  if (state.isDictating) {
    stopVoiceToText();
    return;
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    updateVoiceStatusBar("Voice-to-text requires Chrome, Edge, or Safari speech recognition.", true);
    setTimeout(() => {
      if (!state.isDictating && !window.speechSynthesis?.speaking) updateVoiceStatusBar("", false);
    }, 3500);
    return;
  }

  stopSpeaking();
  const rec = new SpeechRec();
  rec.lang = navigator.language || "en-US";
  rec.interimResults = true;
  rec.continuous = true;

  const input = $("promptInput");
  const baseText = input.value ? `${input.value.trimEnd()} ` : "";
  let finalTranscript = "";

  rec.onstart = () => {
    state.isDictating = true;
    $("voiceToTextBtn")?.classList.add("recording");
    updateVoiceStatusBar("Listening... speak clearly", true);
  };

  rec.onresult = (event) => {
    let interim = "";
    finalTranscript = "";
    for (let i = 0; i < event.results.length; i++) {
      const chunk = event.results[i][0]?.transcript || "";
      if (event.results[i].isFinal) {
        finalTranscript += chunk;
      } else {
        interim += chunk;
      }
    }
    input.value = `${baseText}${finalTranscript}${interim}`.trimStart();
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
  };

  rec.onerror = (event) => {
    stopVoiceToText();
    if (event.error && event.error !== "aborted") {
      updateVoiceStatusBar(`Mic error: ${event.error}`, true);
      setTimeout(() => updateVoiceStatusBar("", false), 2600);
    }
  };

  rec.onend = () => {
    state.isDictating = false;
    $("voiceToTextBtn")?.classList.remove("recording");
    if (!window.speechSynthesis?.speaking) {
      updateVoiceStatusBar("", false);
    }
  };

  state.recognition = rec;
  try {
    rec.start();
  } catch {
    stopVoiceToText();
  }
}

function stripMarkdownForSpeech(text) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " Code example shown on screen. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_#>~-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stopSpeaking() {
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // ignore speech cancel errors
  }
  if (state.speakingBtn) {
    state.speakingBtn.classList.remove("speaking");
    state.speakingBtn.innerHTML = `<span>🔊</span><span>Listen</span>`;
    state.speakingBtn = null;
  }
  if (!state.isDictating) {
    updateVoiceStatusBar("", false);
  }
}

function speakText(text, btnEl = null) {
  if (!("speechSynthesis" in window)) return;
  stopSpeaking();
  const clean = stripMarkdownForSpeech(text);
  if (!clean) return;

  const utter = new SpeechSynthesisUtterance(clean.slice(0, 2400));
  utter.rate = 1.04;
  utter.pitch = 1.0;

  if (btnEl) {
    state.speakingBtn = btnEl;
    btnEl.classList.add("speaking");
    btnEl.innerHTML = `<span>⏹</span><span>Stop</span>`;
  }
  updateVoiceStatusBar("Voice Chat speaking...", true);

  utter.onend = () => {
    if (btnEl) {
      btnEl.classList.remove("speaking");
      btnEl.innerHTML = `<span>🔊</span><span>Listen</span>`;
    }
    state.speakingBtn = null;
    if (!state.isDictating) updateVoiceStatusBar("", false);
  };
  utter.onerror = () => stopSpeaking();

  window.speechSynthesis.speak(utter);
}

function toggleVoiceChat() {
  state.voiceChatEnabled = !state.voiceChatEnabled;
  const btn = $("voiceChatToggleBtn");
  if (btn) {
    btn.classList.toggle("active", state.voiceChatEnabled);
    btn.title = state.voiceChatEnabled
      ? "Voice Chat: AI speaks replies aloud (ON)"
      : "Voice Chat: AI speaks replies aloud (OFF)";
  }
  if (!state.voiceChatEnabled) {
    stopSpeaking();
  }
}

/* Sending Messages */
async function sendMessage(overrideOptions = {}) {
  const input = $("promptInput");
  const text = (overrideOptions.message ?? input.value).trim();
  const attachments = overrideOptions.message ? [] : state.pendingAttachments.slice();
  if ((!text && !attachments.length) || state.sending || !state.activeProjectId) return;

  if (state.isDictating) stopVoiceToText();
  closeAllPopovers();
  state.sending = true;
  $("sendBtn").disabled = true;
  if (!overrideOptions.message) {
    input.value = "";
    input.style.height = "auto";
    state.pendingAttachments = [];
    renderAttachmentPreview();
  }

  const provider = overrideOptions.provider || state.selectedProvider;
  const model = overrideOptions.model || state.selectedModel;
  const useMemory = overrideOptions.useMemory ?? state.useMemory;
  const compareMode = overrideOptions.compareMode ?? state.compareMode;
  const simulate429 = overrideOptions.simulate429 ?? state.simulate429;

  state.messages.push({
    role: "user",
    content: text || `Attached ${attachments.length} file(s)`,
    attachments,
    redactions_count: 0,
  });
  renderMessages();

  try {
    const res = await api("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        project_id: state.activeProjectId,
        message: text,
        attachments,
        provider,
        model,
        use_memory: useMemory,
        simulate_429: simulate429,
        compare_mode: compareMode,
      }),
    });

    state.messages[state.messages.length - 1] = res.user_message;
    const assistantMsg = res.assistant_message;
    if (res.comparison) {
      assistantMsg.comparison = res.comparison;
    }
    state.messages.push(assistantMsg);

    if (res.project) {
      const idx = state.projects.findIndex((p) => p.id === res.project.id);
      if (idx >= 0) state.projects[idx] = res.project;
      renderProjects();
      renderActiveProjectHeader(res.project);
      renderSidebarSnapshot(res.project);
    }

    const memData = await api(`/api/projects/${state.activeProjectId}/memories`);
    state.memoriesData = memData;
    renderMemoryDrawer(memData);

    if (state.simulate429 && !overrideOptions.keepSim) {
      state.simulate429 = false;
      syncToggleUI();
    }

    if (state.voiceChatEnabled && assistantMsg?.content) {
      speakText(assistantMsg.content);
    }
  } catch (err) {
    state.messages.push({
      role: "assistant",
      provider,
      model,
      use_memory: useMemory,
      recalled_memories: [],
      content: `Request error: ${err.message}`,
    });
  } finally {
    state.sending = false;
    $("sendBtn").disabled = false;
    renderMessages();
  }
}

/* Synchronize Header Memory Toggle */
function syncToggleUI() {
  $("memOnBtn")?.classList.toggle("active", state.useMemory);
  $("memOffBtn")?.classList.toggle("active", !state.useMemory);
  $("memOffBtn")?.classList.toggle("off-mode", !state.useMemory);
  if ($("menuMemoryModeLabel")) {
    $("menuMemoryModeLabel").textContent = state.useMemory
      ? "Active · Shared across models"
      : "Disabled · Zero-context baseline";
  }

  syncHeaderMemoryDot();
}

function setMemoryMode(enabled) {
  state.useMemory = enabled;
  syncToggleUI();
}

async function runReflect() {
  if (!state.activeProjectId) return;
  const box = $("reflectOutput");
  box.textContent = "Synthesizing Hindsight bank via reflect()...";
  try {
    const res = await api(`/api/projects/${state.activeProjectId}/memories/reflect`, {
      method: "POST",
      body: JSON.stringify({
        query: "Summarize this workspace's architecture, resolved bugs, and coding conventions.",
      }),
    });
    box.innerHTML = renderMarkdown(res.reflection);
  } catch (err) {
    box.textContent = `Reflect failed: ${err.message}`;
  }
}

function setAdminTab(tab) {
  const isUsers = tab !== "keys";
  $("adminTabUsers")?.classList.toggle("active", isUsers);
  $("adminTabKeys")?.classList.toggle("active", !isUsers);
  $("adminTabUsers")?.setAttribute("aria-selected", String(isUsers));
  $("adminTabKeys")?.setAttribute("aria-selected", String(!isUsers));
  $("adminPaneUsers")?.classList.toggle("hidden", !isUsers);
  $("adminPaneKeys")?.classList.toggle("hidden", isUsers);
}

function renderAdminUsersList(filter = "") {
  const listEl = $("adminUsersList");
  const countBadge = $("adminUsersCountBadge");
  if (!listEl) return;

  const q = filter.trim().toLowerCase();
  const filtered = (state.adminUsers || []).filter(
    (u) =>
      !q ||
      (u.email || "").toLowerCase().includes(q) ||
      (u.name || "").toLowerCase().includes(q)
  );

  if (countBadge) {
    countBadge.textContent = `${filtered.length} ${filtered.length === 1 ? "user" : "users"}`;
  }

  if (!filtered.length) {
    listEl.innerHTML = `<div class="admin-user-empty">No matching users found.</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map(
      (u) => `
      <div class="admin-user-row">
        <div class="admin-user-main">
          <div class="admin-user-name">
            ${escapeHtml(u.name || "Developer")}
            ${u.is_admin ? '<span class="admin-role-badge">Admin</span>' : ""}
          </div>
          <div class="admin-user-email">${escapeHtml(u.email)}</div>
        </div>
        <div class="admin-user-meta">
          <span>${Number(u.project_count || 0)} workspace${Number(u.project_count || 0) === 1 ? "" : "s"}</span>
          <span>${u.created_at ? escapeHtml(String(u.created_at).slice(0, 10)) : ""}</span>
        </div>
      </div>
    `
    )
    .join("");
}

function toggleKeyVisibility(btn) {
  const targetId = btn?.dataset?.target;
  const input = targetId ? $(targetId) : btn?.previousElementSibling;
  if (!input) return;
  const isPassword = input.type === "password";
  input.type = isPassword ? "text" : "password";
  btn.textContent = isPassword ? "Hide" : "Show";
}

async function openAdminModal() {
  closeAllPopovers();
  closeDrawers();
  if (!state.user?.is_admin) return;
  if ($("adminSaveStatus")) $("adminSaveStatus").textContent = "";
  if ($("adminUserSearchInput")) $("adminUserSearchInput").value = "";
  setAdminTab("users");
  $("adminModal").classList.remove("hidden");

  try {
    const overview = await api("/api/admin/overview");
    state.adminUsers = overview.users || [];
    renderAdminUsersList("");

    const s = overview.settings || {};
    document.querySelectorAll("input[name='hindsightMode']").forEach((r) => {
      r.checked = r.value === s.hindsight_mode;
    });
    if ($("hindsightBaseUrlInput")) $("hindsightBaseUrlInput").value = s.hindsight_base_url || "";
    if ($("hindsightApiKeyInput")) {
      $("hindsightApiKeyInput").type = "password";
      $("hindsightApiKeyInput").value = s.hindsight_api_key || "";
    }
    const hsToggleBtn = document.querySelector("[data-target='hindsightApiKeyInput']");
    if (hsToggleBtn) hsToggleBtn.textContent = "Show";
    if ($("failoverChainInput")) $("failoverChainInput").value = (s.failover_chain || []).join(",");
    if ($("adminEmailFromInput")) $("adminEmailFromInput").value = s.email_from || "";
    if ($("adminResendKeyInput")) {
      $("adminResendKeyInput").type = "password";
      $("adminResendKeyInput").value = s.resend_api_key || "";
    }
    if ($("adminBrevoKeyInput")) {
      $("adminBrevoKeyInput").type = "password";
      $("adminBrevoKeyInput").value = s.brevo_api_key || "";
    }
    const rToggle = document.querySelector("[data-target='adminResendKeyInput']");
    if (rToggle) rToggle.textContent = "Show";
    const bToggle = document.querySelector("[data-target='adminBrevoKeyInput']");
    if (bToggle) bToggle.textContent = "Show";

    const grid = $("providerSettingsGrid");
    if (grid) {
      grid.innerHTML = "";
      state.providers.forEach((p) => {
        const card = document.createElement("div");
        card.className = "provider-setting-card";
        const keyVal = s.provider_keys?.[p.id] || "";
        const activeModel = s.provider_models?.[p.id] || p.default_model;
        const inputId = `adminProviderKey_${p.id}`;
        card.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px">
            <strong style="color:${p.badge_color};font-size:12.5px">${escapeHtml(p.name)}</strong>
            <span class="badge-muted">${escapeHtml(p.free_tier_note || "")}</span>
          </div>
          <div class="key-input-row">
            <input type="password" id="${inputId}" class="glass-input provider-key-input" data-pid="${p.id}" value="${escapeHtml(keyVal)}" placeholder="Paste API key" />
            <button class="mini-action-btn toggle-key-vis-btn" type="button" data-target="${inputId}">Show</button>
          </div>
          <span class="provider-key-status">${keyVal ? "Configured" : "Not configured"}</span>
          <select class="glass-input provider-model-select" data-pid="${p.id}" style="margin-top:6px">
            ${p.models
              .map(
                (m) =>
                  `<option value="${escapeHtml(m)}" ${m === activeModel ? "selected" : ""}>${escapeHtml(m)}</option>`
              )
              .join("")}
          </select>
        `;
        card.querySelector(".toggle-key-vis-btn")?.addEventListener("click", (e) => {
          toggleKeyVisibility(e.currentTarget);
        });
        grid.appendChild(card);
      });
    }
  } catch (err) {
    if ($("adminUsersList")) {
      $("adminUsersList").innerHTML = `<div class="admin-user-empty">${escapeHtml(err.message || "Admin access required.")}</div>`;
    }
  }
}

async function saveAdminSettings() {
  if (!state.user?.is_admin) return;
  const statusEl = $("adminSaveStatus");
  const mode = document.querySelector("input[name='hindsightMode']:checked")?.value || "cloud";
  const provider_keys = {};
  document.querySelectorAll(".provider-key-input").forEach((inp) => {
    provider_keys[inp.dataset.pid] = inp.value.trim();
  });
  const provider_models = {};
  document.querySelectorAll(".provider-model-select").forEach((sel) => {
    provider_models[sel.dataset.pid] = sel.value;
  });

  if (statusEl) statusEl.textContent = "Saving...";
  try {
    await api("/api/admin/settings", {
      method: "POST",
      body: JSON.stringify({
        hindsight_mode: mode,
        hindsight_base_url: $("hindsightBaseUrlInput").value.trim(),
        hindsight_api_key: $("hindsightApiKeyInput").value.trim(),
        failover_chain: $("failoverChainInput")
          .value.split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        provider_keys,
        provider_models,
        email_from: $("adminEmailFromInput")?.value.trim() || "",
        resend_api_key: $("adminResendKeyInput")?.value.trim() || "",
        brevo_api_key: $("adminBrevoKeyInput")?.value.trim() || "",
      }),
    });
    if (statusEl) statusEl.textContent = "API keys saved!";
    await Promise.all([loadHealth(), loadProviders()]);
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message || "Save failed.";
  }
}

function bindEvents() {
  $("openLeftDrawerBtn").addEventListener("click", () => openDrawer("left"));
  $("closeLeftDrawerBtn").addEventListener("click", closeDrawers);
  $("openMemoryDrawerBtn").addEventListener("click", () => openDrawer("right"));
  $("closeMemoryDrawerBtn").addEventListener("click", closeDrawers);
  $("drawerBackdrop").addEventListener("click", closeDrawers);

  $("projectSwitcherBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover("projectPopover", "projectSwitcherBtn");
  });

  $("headerMenuBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover("headerMenuPopover", "headerMenuBtn");
  });

  $("modelPillBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover("modelPopover", "modelPillBtn");
  });

  document.addEventListener("click", (e) => {
    if (
      !e.target.closest(".model-switcher-anchor") &&
      !e.target.closest(".project-switcher-anchor") &&
      !e.target.closest(".header-menu-anchor")
    ) {
      closeAllPopovers();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllPopovers();
      closeDrawers();
    }
  });

  $("memOnBtn").addEventListener("click", () => setMemoryMode(true));
  $("memOffBtn").addEventListener("click", () => setMemoryMode(false));

  $("toggleLearnedMemoriesBtn")?.addEventListener("click", () => {
    state.learnedMemoriesHidden = !state.learnedMemoriesHidden;
    if (state.memoriesData) renderMemoryDrawer(state.memoriesData);
  });

  $("sendBtn").addEventListener("click", () => sendMessage());
  $("attachFileBtn")?.addEventListener("click", () => $("fileAttachInput")?.click());
  $("fileAttachInput")?.addEventListener("change", async (e) => {
    await addAttachmentsFromFiles(e.target.files);
    e.target.value = "";
  });
  $("voiceToTextBtn")?.addEventListener("click", toggleVoiceToText);
  $("voiceChatToggleBtn")?.addEventListener("click", toggleVoiceChat);
  $("voiceStopBtn")?.addEventListener("click", () => {
    stopVoiceToText();
    stopSpeaking();
  });

  const composerBox = $("composerBox");
  if (composerBox) {
    composerBox.addEventListener("dragover", (e) => {
      e.preventDefault();
      composerBox.classList.add("drag-over");
    });
    composerBox.addEventListener("dragleave", () => {
      composerBox.classList.remove("drag-over");
    });
    composerBox.addEventListener("drop", async (e) => {
      e.preventDefault();
      composerBox.classList.remove("drag-over");
      if (e.dataTransfer?.files?.length) {
        await addAttachmentsFromFiles(e.dataTransfer.files);
      }
    });
  }

  const promptInput = $("promptInput");
  promptInput.addEventListener("paste", async (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const files = items.filter((it) => it.kind === "file").map((it) => it.getAsFile()).filter(Boolean);
    if (files.length) {
      e.preventDefault();
      await addAttachmentsFromFiles(files);
    }
  });
  promptInput.addEventListener("input", () => {
    promptInput.style.height = "auto";
    promptInput.style.height = `${Math.min(promptInput.scrollHeight, 150)}px`;
  });
  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  $("authTabLogin")?.addEventListener("click", () => setAuthMode("login"));
  $("authTabSignup")?.addEventListener("click", () => setAuthMode("signup"));
  $("forgotPasswordBtn")?.addEventListener("click", () => setAuthMode("reset-request"));
  $("authBackToLoginBtn")?.addEventListener("click", () => setAuthMode("login"));
  $("authToggleResetStepBtn")?.addEventListener("click", () => {
    setAuthMode(state.authMode === "reset-confirm" ? "reset-request" : "reset-confirm");
  });
  $("authForm")?.addEventListener("submit", handleAuthSubmit);
  $("sidebarLogoutBtn")?.addEventListener("click", handleLogout);
  $("menuLogoutBtn")?.addEventListener("click", handleLogout);

  $("headerAdminBtn")?.addEventListener("click", openAdminModal);
  $("openAdminPanelBtn")?.addEventListener("click", openAdminModal);
  $("adminTabUsers")?.addEventListener("click", () => setAdminTab("users"));
  $("adminTabKeys")?.addEventListener("click", () => setAdminTab("keys"));
  $("adminUserSearchInput")?.addEventListener("input", (e) => renderAdminUsersList(e.target.value));
  $("saveAdminSettingsBtn")?.addEventListener("click", saveAdminSettings);
  document.querySelectorAll(".toggle-key-vis-btn").forEach((btn) => {
    btn.addEventListener("click", () => toggleKeyVisibility(btn));
  });

  document.querySelectorAll("input[name='hindsightMode']").forEach((radio) => {
    radio.addEventListener("change", (e) => {
      if (e.target.value === "cloud") {
        $("hindsightBaseUrlInput").value = "https://api.hindsight.ai";
      } else {
        $("hindsightBaseUrlInput").value = "http://localhost:8888";
      }
    });
  });

  const openNewProject = () => {
    closeAllPopovers();
    closeDrawers();
    $("newProjectModal").classList.remove("hidden");
  };
  $("openNewProjectBtn").addEventListener("click", openNewProject);
  $("popoverNewProjectBtn").addEventListener("click", openNewProject);

  $("createProjectSubmitBtn").addEventListener("click", async () => {
    const name = $("newProjectName").value.trim();
    if (!name) return;
    const res = await api("/api/projects", {
      method: "POST",
      body: JSON.stringify({
        name,
        description: $("newProjectDesc").value.trim(),
      }),
    });
    $("newProjectModal").classList.add("hidden");
    $("newProjectName").value = "";
    $("newProjectDesc").value = "";
    await loadProjects();
    await selectProject(res.project.id);
  });

  $("runReflectBtn").addEventListener("click", runReflect);

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $(btn.dataset.closeModal).classList.add("hidden");
    });
  });
}

init();
