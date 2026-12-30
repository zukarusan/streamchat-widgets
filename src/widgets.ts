export type WidgetMode = "messages" | "viewers" | "mobile";

export interface ServiceState {
  id?: string;
  platform?: string;
  name?: string;
  enabled?: boolean;
  viewers_counter_enabled?: boolean;
  viewers?: number;
  viewer_count?: number;
}

export interface WidgetOptions {
  wsUrl: string | null;
  sseUrl: string | null;
  mode: WidgetMode;
  hideTimeoutMs: number;
  maxMessages: number;
  platform: string | null;
  platforms: string[];
  channels: string[];
  transparent: boolean;
}

export const DEFAULT_MAX_MESSAGES = 100;
export const MIN_MAX_MESSAGES = 1;
export const MAX_MAX_MESSAGES = 500;

const VALID_MODES = new Set<WidgetMode>(["messages", "viewers", "mobile"]);
const HTTP_PROTOCOLS = new Set(["http:", "https:"]);
const WS_PROTOCOLS = new Set(["ws:", "wss:"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/**
 * Formats a non-negative viewer count for display.
 * Returns null for negative or non-finite values so the UI hides the counter.
 */
export function formatViewerCount(n: number): string | null {
  if (!Number.isFinite(n) || n < 0) {
    return null;
  }
  return Math.floor(n).toLocaleString("en-US");
}

/**
 * Sums viewer counts across active services.
 * Ignores disabled services, counters with viewers_counter_enabled === false,
 * and negative/non-finite counts. Returns null when no service reports a valid count.
 */
export function totalViewers(services: readonly ServiceState[]): number | null {
  let total = 0;
  let hasActiveCount = false;

  for (const service of services) {
    if (service.enabled === false || service.viewers_counter_enabled === false) {
      continue;
    }
    const raw =
      typeof service.viewers === "number" ? service.viewers : service.viewer_count;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
      continue;
    }
    total += Math.floor(raw);
    hasActiveCount = true;
  }

  return hasActiveCount ? total : null;
}

/** Returns true when auto-hide fade-out is enabled with a positive finite timeout. */
export function shouldAutoHide(hideTimeoutMs: number): boolean {
  return Number.isFinite(hideTimeoutMs) && hideTimeoutMs > 0;
}

/**
 * Allows loopback hosts and RFC1918 private LAN IPv4 addresses only;
 * blocks public internet hosts, 0.0.0.0, and 169.254.* link-local metadata IPs.
 */
export function isSafeStreamHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  if (LOOPBACK_HOSTS.has(clean)) {
    return true;
  }

  const parts = clean.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) {
    return false;
  }
  const octets = parts.map(Number);
  if (octets.some((o) => o < 0 || o > 255)) {
    return false;
  }
  const [a = -1, b = -1] = octets;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function safeUrl(
  raw: string | null | undefined,
  allowedProtocols: ReadonlySet<string>,
): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (!allowedProtocols.has(parsed.protocol)) {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (!isSafeStreamHost(parsed.hostname)) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/** Allows http: and https: URLs on loopback or RFC1918 LAN hosts without embedded credentials. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  return safeUrl(raw, HTTP_PROTOCOLS);
}

/** Allows ws: and wss: URLs on loopback or RFC1918 LAN hosts without embedded credentials. */
export function safeWsUrl(raw: string | null | undefined): string | null {
  return safeUrl(raw, WS_PROTOCOLS);
}

function parseBool(raw: string | null): boolean {
  if (raw === null) {
    return false;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

function parseNonNegativeInt(raw: string | null, fallback: number): number {
  if (raw === null || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return Math.floor(parsed);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), max);
}

/** Splits comma-separated filter values, trims, lowercases, drops empties, and dedupes preserving order. */
export function parseCsvFilter(values: readonly (string | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of values) {
    if (typeof raw !== "string") {
      continue;
    }
    for (const part of raw.split(",")) {
      const normalized = part.trim().toLowerCase();
      if (normalized === "" || seen.has(normalized)) {
        continue;
      }
      seen.add(normalized);
      out.push(normalized);
    }
  }

  return out;
}

function matchesFieldFilter(
  value: string | number | null | undefined,
  allowed: readonly string[] | undefined,
): boolean {
  if (!allowed || allowed.length === 0) {
    return true;
  }
  const normalized =
    value === null || value === undefined ? "" : String(value).trim().toLowerCase();
  if (normalized === "") {
    return false;
  }
  return allowed.some((entry) => entry.trim().toLowerCase() === normalized);
}

/** Returns true when a message matches active platform and channel filters (empty lists match all). */
export function matchesMessageFilter(
  msg: { platform?: string | null; channel?: string | number | null },
  opts: { platforms?: readonly string[]; channels?: readonly string[] },
): boolean {
  return (
    matchesFieldFilter(msg.platform, opts.platforms) &&
    matchesFieldFilter(msg.channel, opts.channels)
  );
}

/** Parses widget configuration from URL query parameters. */
export function parseQueryOptions(
  searchParams: URLSearchParams | string,
  defaultMode: WidgetMode = "messages",
): WidgetOptions {
  const params =
    typeof searchParams === "string"
      ? new URLSearchParams(searchParams)
      : searchParams;

  const rawMode = params.get("mode")?.trim().toLowerCase();
  const mode: WidgetMode =
    rawMode && VALID_MODES.has(rawMode as WidgetMode)
      ? (rawMode as WidgetMode)
      : defaultMode;

  const rawMax = params.get("max-messages");
  const parsedMax = parseNonNegativeInt(rawMax, DEFAULT_MAX_MESSAGES);
  const maxMessages =
    rawMax === null || rawMax.trim() === "" || parsedMax === 0
      ? DEFAULT_MAX_MESSAGES
      : clamp(parsedMax, MIN_MAX_MESSAGES, MAX_MAX_MESSAGES);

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
    platform: platforms[0] ?? null,
    platforms,
    channels,
    transparent: parseBool(params.get("transparent")),
  };
}
