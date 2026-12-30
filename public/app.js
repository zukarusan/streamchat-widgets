// shortcut: mirrors small helpers from src/widgets.ts to stay zero-build-step; switch to Bun bundling if helper surface grows.

const DEFAULT_MAX_MESSAGES = 100;
const MIN_MAX_MESSAGES = 1;
const MAX_MAX_MESSAGES = 500;
const PING_INTERVAL_MS = 25000;
const MAX_RECONNECT_MS = 15000;
const BOTTOM_THRESHOLD_PX = 48;
const VALID_MODES = new Set(["messages", "viewers", "mobile"]);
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

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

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

function safeUrl(raw, allowedProtocols) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!allowedProtocols.has(parsed.protocol)) return null;
    if (parsed.username || parsed.password) return null;
    if (!isSafeStreamHost(parsed.hostname)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function safeHttpUrl(raw) {
  return safeUrl(raw, new Set(["http:", "https:"]));
}

function safeWsUrl(raw) {
  return safeUrl(raw, new Set(["ws:", "wss:"]));
}

function formatViewerCount(n) {
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n).toLocaleString("en-US");
}

function totalViewers(services) {
  let total = 0;
  let hasActive = false;
  for (const service of services) {
    if (!service || typeof service !== "object") continue;
    if (service.enabled === false || service.viewers_counter_enabled === false) continue;
    const raw =
      typeof service.viewers === "number" ? service.viewers : service.viewer_count;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) continue;
    total += Math.floor(raw);
    hasActive = true;
  }
  return hasActive ? total : null;
}

function shouldAutoHide(hideTimeoutMs) {
  return Number.isFinite(hideTimeoutMs) && hideTimeoutMs > 0;
}

function parseBool(raw) {
  if (raw === null) return false;
  const v = raw.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function parseNonNegativeInt(raw, fallback) {
  if (raw === null || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

function inferDefaultMode(pathname) {
  if (pathname === "/viewers") return "viewers";
  if (pathname === "/mobile") return "mobile";
  return "messages";
}

function parseCsvFilter(values) {
  const seen = new Set();
  const out = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    for (const part of raw.split(",")) {
      const normalized = part.trim().toLowerCase();
      if (normalized === "" || seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

function matchesFieldFilter(value, allowed) {
  if (!Array.isArray(allowed) || allowed.length === 0) return true;
  const normalized =
    value === null || value === undefined ? "" : String(value).trim().toLowerCase();
  if (normalized === "") return false;
  return allowed.some((entry) => String(entry).trim().toLowerCase() === normalized);
}

function matchesMessageFilter(msg, opts) {
  if (!msg || typeof msg !== "object") return false;
  const filterOpts = opts && typeof opts === "object" ? opts : {};
  return (
    matchesFieldFilter(msg.platform, filterOpts.platforms) &&
    matchesFieldFilter(msg.channel, filterOpts.channels)
  );
}

function parseQueryOptions(search, pathname) {
  const params = new URLSearchParams(search);
  const rawMode = (params.get("mode") || "").trim().toLowerCase();
  const mode = VALID_MODES.has(rawMode) ? rawMode : inferDefaultMode(pathname);
  const rawMax = params.get("max-messages");
  const parsedMax = parseNonNegativeInt(rawMax, DEFAULT_MAX_MESSAGES);
  const maxMessages =
    rawMax === null || rawMax.trim() === "" || parsedMax === 0
      ? DEFAULT_MAX_MESSAGES
      : Math.min(Math.max(parsedMax, MIN_MAX_MESSAGES), MAX_MAX_MESSAGES);
  const platforms = parseCsvFilter([
    ...params.getAll("platform"),
    ...params.getAll("platforms"),
  ]);
  const channels = parseCsvFilter([
    ...params.getAll("channel"),
    ...params.getAll("channels"),
  ]);

  return {
    wsUrl: safeWsUrl(params.get("ws-url")),
    sseUrl: safeHttpUrl(params.get("sse-url")),
    mode,
    hideTimeoutMs: parseNonNegativeInt(params.get("hide-timeout"), 0),
    maxMessages,
    platform: platforms[0] || null,
    platforms,
    channels,
    transparent: parseBool(params.get("transparent")),
  };
}

function sanitizePlatform(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  return /^[a-z0-9_-]+$/.test(clean) ? clean : "unknown";
}

function formatMessageTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function messageKey(msg) {
  if (msg.id !== undefined && msg.id !== null && String(msg.id).trim() !== "") {
    return String(msg.id);
  }
  return `${msg.platform || ""}:${msg.timestamp || ""}:${msg.username || ""}:${msg.text || ""}`;
}

function extractPayload(envelope) {
  if (envelope && typeof envelope === "object") {
    if (envelope.payload !== undefined) return envelope.payload;
    if (envelope.data !== undefined) return envelope.data;
  }
  return envelope;
}

function extractServices(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.services)) return payload.services;
  if (Array.isArray(payload.states)) return payload.states;
  if (payload.services && typeof payload.services === "object") {
    return Object.values(payload.services);
  }
  if (payload.states && typeof payload.states === "object") {
    return Object.values(payload.states);
  }
  return [];
}

function extractMessages(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.messages)) return payload.messages;
  if (typeof payload.text === "string" || typeof payload.username === "string") {
    return [payload];
  }
  return [];
}

function extractRemovedIds(payload) {
  const source = Array.isArray(payload)
    ? payload
    : payload && Array.isArray(payload.ids)
      ? payload.ids
      : payload && Array.isArray(payload.message_ids)
        ? payload.message_ids
        : payload && Array.isArray(payload.messages)
          ? payload.messages
          : [];
  const out = [];
  for (const item of source) {
    if (typeof item === "string" || typeof item === "number") {
      out.push(String(item));
    } else if (item && typeof item === "object" && item.id !== undefined) {
      out.push(String(item.id));
    }
  }
  return out;
}

const options = parseQueryOptions(window.location.search, window.location.pathname);

document.body.classList.remove("mode-messages", "mode-viewers", "mode-mobile");
document.body.classList.add(`mode-${options.mode}`);
if (options.transparent) {
  document.body.classList.add("is-transparent");
}

const statusDot = document.getElementById("status-dot");
const statusLabel = document.getElementById("status-label");
const viewerBadge = document.getElementById("viewer-badge");
const viewerBadgeCount = document.getElementById("viewer-badge-count");
const viewerHero = document.getElementById("viewer-hero");
const viewerHeroCount = document.getElementById("viewer-hero-count");
const feedEl = document.getElementById("feed");
const emptyEl = document.getElementById("empty-state");
const jumpBtn = document.getElementById("jump-btn");

const messagesById = new Map();
let isPinned = true;
let unreadCount = 0;
let hideTimer = null;
let pingTimer = null;
let reconnectTimer = null;
let reconnectAttempt = 0;
let activeWs = null;
let activeSse = null;
let shuttingDown = false;

function setStatus(state, label) {
  if (statusDot) statusDot.dataset.state = state;
  if (statusLabel) statusLabel.textContent = label;
}

function setEmptyHint(text) {
  if (!emptyEl) return;
  if (!text || options.mode === "viewers" || messagesById.size > 0) {
    emptyEl.hidden = true;
    emptyEl.textContent = "";
    return;
  }
  emptyEl.textContent = text;
  emptyEl.hidden = false;
}

function updateViewers(services) {
  const total = totalViewers(services);
  const formatted = total === null ? null : formatViewerCount(total);
  const hidden = formatted === null;

  if (viewerBadge) viewerBadge.hidden = hidden;
  if (viewerBadgeCount && formatted !== null) viewerBadgeCount.textContent = formatted;
  if (viewerHero) viewerHero.hidden = options.mode !== "viewers" || hidden;
  if (viewerHeroCount && formatted !== null) viewerHeroCount.textContent = formatted;
}

function resetHideTimer() {
  if (!feedEl || options.mode === "viewers" || !shouldAutoHide(options.hideTimeoutMs)) {
    return;
  }
  feedEl.classList.remove("is-hidden");
  if (hideTimer !== null) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    feedEl.classList.add("is-hidden");
  }, options.hideTimeoutMs);
}

function updateJumpButton() {
  if (!jumpBtn) return;
  if (isPinned || options.mode === "viewers") {
    unreadCount = 0;
    jumpBtn.hidden = true;
    return;
  }
  jumpBtn.textContent =
    unreadCount > 0 ? `Jump to latest (${unreadCount})` : "Jump to latest";
  jumpBtn.hidden = false;
}

function scrollToBottom() {
  if (!feedEl) return;
  feedEl.scrollTop = feedEl.scrollHeight;
  isPinned = true;
  updateJumpButton();
}

if (feedEl) {
  feedEl.addEventListener(
    "scroll",
    () => {
      const distance = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight;
      isPinned = distance <= BOTTOM_THRESHOLD_PX;
      if (isPinned) updateJumpButton();
    },
    { passive: true },
  );
}

if (jumpBtn) {
  jumpBtn.addEventListener("click", () => {
    scrollToBottom();
  });
}

function renderMessageElement(el, msg) {
  const platform = sanitizePlatform(msg.platform);
  el.className = "msg";
  el.dataset.platform = platform;
  el.dataset.messageId = messageKey(msg);

  const meta = document.createElement("div");
  meta.className = "msg-meta";

  if (platform !== "unknown") {
    const platEl = document.createElement("span");
    platEl.className = "msg-platform";
    platEl.textContent = platform;
    meta.appendChild(platEl);
  }

  const userEl = document.createElement("span");
  userEl.className = "msg-user";
  userEl.textContent = String(msg.username || "anonymous");
  meta.appendChild(userEl);

  if (Array.isArray(msg.badges) && msg.badges.length > 0) {
    const badgesEl = document.createElement("span");
    badgesEl.className = "msg-badges";
    for (const badge of msg.badges.slice(0, 6)) {
      const badgeEl = document.createElement("span");
      badgeEl.className = "msg-badge";
      badgeEl.textContent = String(badge);
      badgesEl.appendChild(badgeEl);
    }
    meta.appendChild(badgesEl);
  }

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
  el.replaceChildren(meta, body);
}

function upsertMessages(msgs, allowUpdateExisting) {
  if (!feedEl || options.mode === "viewers") return;
  let appended = 0;
  let touched = false;

  for (const msg of msgs) {
    if (!msg || typeof msg !== "object") continue;
    if (!matchesMessageFilter(msg, options)) continue;
    const key = messageKey(msg);
    const existing = messagesById.get(key);

    if (existing) {
      if (allowUpdateExisting) {
        renderMessageElement(existing, msg);
        touched = true;
      }
      continue;
    }

    const article = document.createElement("article");
    renderMessageElement(article, msg);
    messagesById.set(key, article);
    feedEl.appendChild(article);
    appended += 1;
    touched = true;

    while (messagesById.size > options.maxMessages) {
      const oldestKey = messagesById.keys().next().value;
      const oldestEl = messagesById.get(oldestKey);
      messagesById.delete(oldestKey);
      if (oldestEl) oldestEl.remove();
    }
  }

  if (!touched) return;
  setEmptyHint("");
  resetHideTimer();

  if (appended > 0) {
    if (isPinned) {
      scrollToBottom();
    } else {
      unreadCount += appended;
      updateJumpButton();
    }
  }
}

function removeMessages(ids) {
  for (const id of ids) {
    const el = messagesById.get(id);
    if (el) {
      el.remove();
      messagesById.delete(id);
    }
  }
  if (messagesById.size === 0) {
    setEmptyHint("Waiting for messages...");
  }
}

function clearMessages() {
  messagesById.clear();
  if (feedEl) feedEl.replaceChildren();
  unreadCount = 0;
  isPinned = true;
  updateJumpButton();
  setEmptyHint("Waiting for messages...");
}

function handleWsEnvelope(raw) {
  let envelope;
  try {
    envelope = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!envelope || typeof envelope !== "object") return false;

  const type = String(envelope.type || "").toUpperCase();
  const payload = extractPayload(envelope);

  switch (type) {
    case "HELLO": {
      const services = extractServices(payload);
      if (services.length > 0) updateViewers(services);
      const messages = extractMessages(payload);
      if (messages.length > 0) upsertMessages(messages, true);
      setStatus("live", "Live (WS)");
      return true;
    }
    case "STATES_CHANGED": {
      updateViewers(extractServices(payload));
      return false;
    }
    case "NEW_MESSAGES_RECEIVED": {
      upsertMessages(extractMessages(payload), false);
      return false;
    }
    case "MESSAGES_CHANGED": {
      upsertMessages(extractMessages(payload), true);
      return false;
    }
    case "MESSAGES_REMOVED": {
      removeMessages(extractRemovedIds(payload));
      return false;
    }
    case "CLEAR_MESSAGES": {
      clearMessages();
      return false;
    }
    case "SERVER_ALIVE":
    case "PONG": {
      setStatus("live", "Live (WS)");
      return false;
    }
    default:
      return false;
  }
}

function stopPing() {
  if (pingTimer !== null) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function closeActiveTransports() {
  stopPing();
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (activeWs) {
    activeWs.onclose = null;
    activeWs.onerror = null;
    activeWs.close();
    activeWs = null;
  }
  if (activeSse) {
    activeSse.close();
    activeSse = null;
  }
}

function buildSseUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (
    options.platforms.length === 1 &&
    !url.searchParams.has("platform") &&
    !url.searchParams.has("platforms")
  ) {
    url.searchParams.set("platform", options.platforms[0]);
  }
  return url.href;
}

function connectSse() {
  if (shuttingDown || !options.sseUrl) return;
  closeActiveTransports();
  setStatus("connecting", "Connecting (SSE)...");
  setEmptyHint("Waiting for messages...");

  let es;
  try {
    es = new EventSource(buildSseUrl(options.sseUrl));
  } catch {
    setStatus("error", "Invalid SSE URL");
    return;
  }
  activeSse = es;

  es.onopen = () => {
    setStatus("live", "Live (SSE)");
  };

  es.onerror = () => {
    if (shuttingDown) return;
    setStatus("connecting", "Reconnecting (SSE)...");
  };

  const onEvent = (ev) => {
    let parsed;
    try {
      parsed = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (parsed && typeof parsed === "object") {
      upsertMessages([parsed], true);
    }
  };

  for (const name of SSE_EVENT_TYPES) {
    es.addEventListener(name, onEvent);
  }
}

function scheduleWsReconnect() {
  if (shuttingDown || !options.wsUrl) return;
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempt), MAX_RECONNECT_MS);
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    connectWs();
  }, delay);
}

function connectWs() {
  if (shuttingDown || !options.wsUrl) return;
  closeActiveTransports();
  setStatus("connecting", "Connecting (WS)...");
  setEmptyHint("Waiting for messages...");

  let ws;
  try {
    ws = new WebSocket(options.wsUrl);
  } catch {
    setStatus("error", "Invalid WS URL");
    return;
  }
  activeWs = ws;

  ws.onopen = () => {
    reconnectAttempt = 0;
    setStatus("live", "Live (WS)");
    stopPing();
    pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "PING" }));
      }
    }, PING_INTERVAL_MS);
  };

  ws.onmessage = (ev) => {
    if (typeof ev.data !== "string") return;
    handleWsEnvelope(ev.data);
  };

  ws.onerror = () => {
    // Wait for close event to fall back or schedule reconnect.
  };

  ws.onclose = () => {
    stopPing();
    if (activeWs === ws) activeWs = null;
    if (shuttingDown) return;

    if (options.sseUrl) {
      connectSse();
      return;
    }
    setStatus("connecting", "Reconnecting (WS)...");
    scheduleWsReconnect();
  };
}

window.addEventListener("pagehide", () => {
  shuttingDown = true;
  closeActiveTransports();
  if (hideTimer !== null) clearTimeout(hideTimer);
});

updateViewers([]);
if (options.wsUrl) {
  connectWs();
} else if (options.sseUrl) {
  connectSse();
} else {
  setStatus("idle", "No stream URL");
  setEmptyHint(
    "Add ?ws-url=ws://host:port/v1/ws or ?sse-url=http://host:port/v1/chats/stream",
  );
}
