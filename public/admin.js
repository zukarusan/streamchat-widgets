// shortcut: mirrors isSafeStreamHost/safeHttpUrl/filter helpers from src/widgets.ts to stay zero-build-step; switch to Bun bundling if shared surface grows.
// shortcut: in-memory admin chat buffer capped at 200 messages; increase or virtualize if high-volume moderation is added.

const DEFAULT_GATEWAY_URL = "http://127.0.0.1:18080";
const MAX_MESSAGES = 200;
const BOTTOM_THRESHOLD_PX = 48;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const SSE_EVENT_TYPES = [
  "message",
  "chat",
  "sub",
  "gift",
  "superchat",
  "follow",
  "raid",
  "mod",
  "recording",
];

function isSafeStreamHost(hostname) {
  if (typeof hostname !== "string") return false;
  const clean = hostname.trim().toLowerCase();
  if (LOOPBACK_HOSTS.has(clean)) return true;

  const parts = clean.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) {
    return false;
  }
  const octets = parts.map(Number);
  if (octets.some((o) => o < 0 || o > 255)) {
    return false;
  }
  const [a, b] = octets;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function safeHttpUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (!isSafeStreamHost(parsed.hostname)) return null;
    return parsed.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function parseCsvFilter(raw) {
  if (typeof raw !== "string") return [];
  const seen = new Set();
  const out = [];
  for (const part of raw.split(",")) {
    const normalized = part.trim().toLowerCase();
    if (normalized === "" || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function matchesFieldFilter(value, allowed) {
  if (!Array.isArray(allowed) || allowed.length === 0) return true;
  const normalized =
    value === null || value === undefined ? "" : String(value).trim().toLowerCase();
  if (normalized === "") return false;
  return allowed.includes(normalized);
}

function sanitizePlatform(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  return /^[a-z0-9_-]+$/.test(clean) ? clean : "unknown";
}

function formatMessageTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function messageKey(msg) {
  if (msg.id !== undefined && msg.id !== null && String(msg.id).trim() !== "") {
    return String(msg.id);
  }
  return `${msg.platform || ""}:${msg.channel || ""}:${msg.timestamp || ""}:${msg.username || ""}:${msg.text || ""}`;
}

const gatewayUrlEl = document.getElementById("gateway-url");
const adminTokenEl = document.getElementById("admin-token");
const applyGatewayBtn = document.getElementById("apply-gateway-btn");
const gatewayFeedbackEl = document.getElementById("gateway-feedback");
const statusDot = document.getElementById("status-dot");
const statusLabel = document.getElementById("status-label");

const connPlatformEl = document.getElementById("conn-platform");
const connTargetEl = document.getElementById("conn-target");
const connAddBtn = document.getElementById("conn-add-btn");
const connRefreshBtn = document.getElementById("conn-refresh-btn");
const connFeedbackEl = document.getElementById("conn-feedback");
const connListEl = document.getElementById("conn-list");
const connEmptyEl = document.getElementById("conn-empty");

const streamToggleBtn = document.getElementById("stream-toggle-btn");
const clearChatBtn = document.getElementById("clear-chat-btn");
const filterPlatformEl = document.getElementById("filter-platform");
const filterChannelEl = document.getElementById("filter-channel");
const filterTextEl = document.getElementById("filter-text");
const chatFeedEl = document.getElementById("chat-feed");
const chatEmptyEl = document.getElementById("chat-empty");

let activeGatewayUrl = safeHttpUrl(gatewayUrlEl ? gatewayUrlEl.value : DEFAULT_GATEWAY_URL);
let activeSse = null;
let streamDesired = true;
let shuttingDown = false;
let isPinned = true;

const bufferedMessages = [];
const seenKeys = new Set();

function setStatus(state, label) {
  if (statusDot) statusDot.dataset.state = state;
  if (statusLabel) statusLabel.textContent = label;
}

function setFeedback(el, message, isError) {
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = "";
    el.classList.remove("is-error");
    return;
  }
  el.textContent = message;
  el.classList.toggle("is-error", Boolean(isError));
  el.hidden = false;
}

function readToken() {
  // Never persist ADMIN_TOKEN outside this in-memory input field.
  return adminTokenEl ? adminTokenEl.value.trim() : "";
}

function buildAuthHeaders(hasJsonBody) {
  const headers = {};
  if (hasJsonBody) {
    headers["Content-Type"] = "application/json";
  }
  const token = readToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function getValidatedGatewayUrl() {
  const raw = gatewayUrlEl ? gatewayUrlEl.value : DEFAULT_GATEWAY_URL;
  const validated = safeHttpUrl(raw);
  if (!validated) {
    setFeedback(
      gatewayFeedbackEl,
      "Invalid gateway URL: only http/https on loopback or private LAN hosts without credentials is allowed.",
      true,
    );
    setStatus("error", "Invalid URL");
    return null;
  }
  setFeedback(gatewayFeedbackEl, "", false);
  return validated;
}

async function readErrorMessage(res) {
  try {
    const data = await res.json();
    if (data && typeof data.error === "string" && data.error) {
      return `${res.status}: ${data.error}`;
    }
  } catch {
    // Fall back to HTTP status text.
  }
  return `HTTP ${res.status} ${res.statusText || "error"}`.trim();
}

function renderConnections(connections) {
  if (!connListEl || !connEmptyEl) return;
  const items = Array.isArray(connections) ? connections : [];
  const fragment = document.createDocumentFragment();

  for (const conn of items) {
    if (!conn || typeof conn !== "object") continue;
    const li = document.createElement("li");
    li.className = "conn-item";

    const info = document.createElement("div");
    info.className = "conn-info";

    const top = document.createElement("div");
    top.className = "conn-top";

    const platform = sanitizePlatform(conn.platform);
    const platBadge = document.createElement("span");
    platBadge.className = "msg-platform";
    platBadge.dataset.platform = platform;
    platBadge.textContent = platform;
    top.appendChild(platBadge);

    const targetEl = document.createElement("span");
    targetEl.className = "conn-target";
    targetEl.textContent = String(conn.target || conn.id || "");
    top.appendChild(targetEl);

    const stateEl = document.createElement("span");
    stateEl.className = "conn-state";
    stateEl.dataset.state = String(conn.state || "unknown");
    stateEl.textContent = String(conn.state || "unknown");
    top.appendChild(stateEl);

    info.appendChild(top);

    const meta = document.createElement("div");
    meta.className = "conn-meta";
    const sourceText = conn.source ? `source: ${String(conn.source)}` : "";
    const errText = conn.error ? `error: ${String(conn.error)}` : "";
    meta.textContent = [sourceText, errText].filter(Boolean).join(" | ");
    if (meta.textContent) {
      info.appendChild(meta);
    }

    li.appendChild(info);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "admin-btn admin-btn-danger";
    if (conn.source === "static") {
      removeBtn.textContent = "Static";
      removeBtn.disabled = true;
      removeBtn.title = "Static connections cannot be removed at runtime";
    } else {
      removeBtn.textContent = "Disconnect";
      removeBtn.addEventListener("click", () => {
        void disconnectChannel(String(conn.id || ""));
      });
    }
    li.appendChild(removeBtn);

    fragment.appendChild(li);
  }

  connListEl.replaceChildren(fragment);
  connEmptyEl.hidden = items.length > 0;
  if (items.length === 0) {
    connEmptyEl.textContent = "No active connections.";
  }
}

async function fetchConnections() {
  if (!activeGatewayUrl) return;
  try {
    const res = await fetch(`${activeGatewayUrl}/v1/connections`);
    if (!res.ok) {
      setFeedback(connFeedbackEl, await readErrorMessage(res), true);
      return;
    }
    const data = await res.json();
    setFeedback(connFeedbackEl, "", false);
    renderConnections(data && data.connections);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load connections";
    setFeedback(connFeedbackEl, `Connections fetch failed: ${msg}`, true);
  }
}

async function connectChannel() {
  const gateway = getValidatedGatewayUrl();
  if (!gateway) return;
  activeGatewayUrl = gateway;

  const platform = connPlatformEl ? connPlatformEl.value.trim().toLowerCase() : "";
  const target = connTargetEl ? connTargetEl.value.trim() : "";
  if (!platform || !target) {
    setFeedback(connFeedbackEl, "Platform and target are required.", true);
    return;
  }

  if (connAddBtn) connAddBtn.disabled = true;
  try {
    const res = await fetch(`${activeGatewayUrl}/v1/connections`, {
      method: "POST",
      headers: buildAuthHeaders(true),
      body: JSON.stringify({ platform, target }),
    });
    if (!res.ok) {
      setFeedback(connFeedbackEl, await readErrorMessage(res), true);
      return;
    }
    if (connTargetEl) connTargetEl.value = "";
    setFeedback(connFeedbackEl, `Connected ${platform}: ${target}`, false);
    await fetchConnections();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to connect";
    setFeedback(connFeedbackEl, `Connect failed: ${msg}`, true);
  } finally {
    if (connAddBtn) connAddBtn.disabled = false;
  }
}

async function disconnectChannel(id) {
  if (!activeGatewayUrl || !id) return;
  try {
    const res = await fetch(
      `${activeGatewayUrl}/v1/connections/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: buildAuthHeaders(false),
      },
    );
    if (!res.ok) {
      setFeedback(connFeedbackEl, await readErrorMessage(res), true);
      return;
    }
    setFeedback(connFeedbackEl, `Disconnected ${id}`, false);
    await fetchConnections();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to disconnect";
    setFeedback(connFeedbackEl, `Disconnect failed: ${msg}`, true);
  }
}

function currentFilters() {
  return {
    platforms: parseCsvFilter(filterPlatformEl ? filterPlatformEl.value : ""),
    channels: parseCsvFilter(filterChannelEl ? filterChannelEl.value : ""),
    text: (filterTextEl ? filterTextEl.value : "").trim().toLowerCase(),
  };
}

function matchesAdminFilter(msg, filters) {
  if (!msg || typeof msg !== "object") return false;
  if (!matchesFieldFilter(msg.platform, filters.platforms)) return false;
  if (!matchesFieldFilter(msg.channel, filters.channels)) return false;
  if (filters.text) {
    const haystack = `${String(msg.username || "")}\n${String(msg.text || "")}`.toLowerCase();
    if (!haystack.includes(filters.text)) return false;
  }
  return true;
}

function createMessageElement(msg) {
  const article = document.createElement("article");
  const platform = sanitizePlatform(msg.platform);
  article.className = "msg";
  article.dataset.platform = platform;

  const meta = document.createElement("div");
  meta.className = "msg-meta";

  if (platform !== "unknown") {
    const platEl = document.createElement("span");
    platEl.className = "msg-platform";
    platEl.textContent = platform;
    meta.appendChild(platEl);
  }

  if (msg.channel !== undefined && msg.channel !== null && String(msg.channel).trim() !== "") {
    const chanEl = document.createElement("span");
    chanEl.className = "msg-badge";
    chanEl.textContent = `#${String(msg.channel)}`;
    meta.appendChild(chanEl);
  }

  const userEl = document.createElement("span");
  userEl.className = "msg-user";
  userEl.textContent = String(msg.username || "anonymous");
  meta.appendChild(userEl);

  const timeText = formatMessageTime(msg.timestamp);
  if (timeText) {
    const timeEl = document.createElement("span");
    timeEl.className = "msg-time";
    timeEl.textContent = timeText;
    meta.appendChild(timeEl);
  }

  const body = document.createElement("div");
  body.className = "msg-text";
  const eventType = String(msg.event || "").trim().toLowerCase();
  if (eventType && eventType !== "chat" && eventType !== "message") {
    const eventTag = document.createElement("span");
    eventTag.className = "msg-event-tag";
    eventTag.textContent = `[${eventType}]`;
    body.appendChild(eventTag);
  }
  body.appendChild(document.createTextNode(String(msg.text ?? "")));

  article.appendChild(meta);
  article.appendChild(body);
  return article;
}

function updateChatEmptyState(visibleCount) {
  if (!chatEmptyEl) return;
  if (visibleCount > 0) {
    chatEmptyEl.hidden = true;
    return;
  }
  chatEmptyEl.hidden = false;
  if (bufferedMessages.length > 0) {
    chatEmptyEl.textContent = "No buffered messages match the current filters.";
  } else if (!streamDesired) {
    chatEmptyEl.textContent = "Stream disconnected.";
  } else {
    chatEmptyEl.textContent = "Waiting for messages...";
  }
}

function renderFilteredFeed() {
  if (!chatFeedEl) return;
  const filters = currentFilters();
  const fragment = document.createDocumentFragment();
  let count = 0;

  for (const msg of bufferedMessages) {
    if (!matchesAdminFilter(msg, filters)) continue;
    fragment.appendChild(createMessageElement(msg));
    count += 1;
  }

  chatFeedEl.replaceChildren(fragment);
  updateChatEmptyState(count);
  if (isPinned) {
    chatFeedEl.scrollTop = chatFeedEl.scrollHeight;
  }
}

function ingestMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  const key = messageKey(msg);
  if (seenKeys.has(key)) return;

  seenKeys.add(key);
  bufferedMessages.push(msg);
  while (bufferedMessages.length > MAX_MESSAGES) {
    const evicted = bufferedMessages.shift();
    if (evicted) seenKeys.delete(messageKey(evicted));
  }

  if (chatFeedEl && matchesAdminFilter(msg, currentFilters())) {
    chatFeedEl.appendChild(createMessageElement(msg));
    while (chatFeedEl.childElementCount > MAX_MESSAGES) {
      chatFeedEl.firstElementChild?.remove();
    }
    updateChatEmptyState(chatFeedEl.childElementCount);
    if (isPinned) {
      chatFeedEl.scrollTop = chatFeedEl.scrollHeight;
    }
  } else {
    updateChatEmptyState(chatFeedEl ? chatFeedEl.childElementCount : 0);
  }
}

function closeSse() {
  if (activeSse) {
    activeSse.close();
    activeSse = null;
  }
}

function updateStreamToggleLabel() {
  if (!streamToggleBtn) return;
  streamToggleBtn.textContent = streamDesired ? "Disconnect Stream" : "Connect Stream";
}

function connectSse() {
  if (shuttingDown || !activeGatewayUrl || !streamDesired) return;
  closeSse();
  setStatus("connecting", "Connecting (SSE)...");
  updateStreamToggleLabel();

  let es;
  try {
    es = new EventSource(`${activeGatewayUrl}/v1/chats/stream`);
  } catch {
    setStatus("error", "Invalid SSE URL");
    return;
  }
  activeSse = es;

  es.onopen = () => {
    setStatus("live", "Live (SSE)");
  };

  es.onerror = () => {
    if (shuttingDown || !streamDesired) return;
    setStatus("connecting", "Reconnecting (SSE)...");
  };

  const handleSseEvent = (ev) => {
    let parsed;
    try {
      parsed = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (parsed && typeof parsed === "object") {
      ingestMessage(parsed);
    }
  };

  es.onmessage = handleSseEvent;
  for (const name of SSE_EVENT_TYPES) {
    es.addEventListener(name, handleSseEvent);
  }
}

function applyGateway() {
  const validated = getValidatedGatewayUrl();
  if (!validated) {
    closeSse();
    return;
  }
  activeGatewayUrl = validated;
  void fetchConnections();
  if (streamDesired) {
    connectSse();
  }
}

if (chatFeedEl) {
  chatFeedEl.addEventListener(
    "scroll",
    () => {
      const distance = chatFeedEl.scrollHeight - chatFeedEl.scrollTop - chatFeedEl.clientHeight;
      isPinned = distance <= BOTTOM_THRESHOLD_PX;
    },
    { passive: true },
  );
}

if (applyGatewayBtn) {
  applyGatewayBtn.addEventListener("click", applyGateway);
}

for (const input of [gatewayUrlEl, adminTokenEl]) {
  if (input) {
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") applyGateway();
    });
  }
}

if (connRefreshBtn) {
  connRefreshBtn.addEventListener("click", () => {
    const validated = getValidatedGatewayUrl();
    if (!validated) return;
    activeGatewayUrl = validated;
    void fetchConnections();
  });
}

if (connAddBtn) {
  connAddBtn.addEventListener("click", () => {
    void connectChannel();
  });
}

if (connTargetEl) {
  connTargetEl.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") void connectChannel();
  });
}

if (streamToggleBtn) {
  streamToggleBtn.addEventListener("click", () => {
    streamDesired = !streamDesired;
    updateStreamToggleLabel();
    if (streamDesired) {
      applyGateway();
    } else {
      closeSse();
      setStatus("idle", "Disconnected");
      updateChatEmptyState(chatFeedEl ? chatFeedEl.childElementCount : 0);
    }
  });
}

if (clearChatBtn) {
  clearChatBtn.addEventListener("click", () => {
    bufferedMessages.length = 0;
    seenKeys.clear();
    if (chatFeedEl) chatFeedEl.replaceChildren();
    isPinned = true;
    updateChatEmptyState(0);
  });
}

for (const filterInput of [filterPlatformEl, filterChannelEl, filterTextEl]) {
  if (filterInput) {
    filterInput.addEventListener("input", renderFilteredFeed);
  }
}

window.addEventListener("pagehide", () => {
  shuttingDown = true;
  closeSse();
});

updateStreamToggleLabel();
if (activeGatewayUrl) {
  void fetchConnections();
  connectSse();
} else {
  setStatus("error", "Invalid URL");
}
