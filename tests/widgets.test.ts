import { describe, expect, test } from "bun:test";
import { handleRequest } from "../src/server.ts";
import {
  DEFAULT_MAX_MESSAGES,
  MAX_MAX_MESSAGES,
  formatViewerCount,
  isSafeStreamHost,
  matchesMessageFilter,
  parseCsvFilter,
  parseQueryOptions,
  safeHttpUrl,
  safeWsUrl,
  shouldAutoHide,
  totalViewers,
} from "../src/widgets.ts";

describe("formatViewerCount", () => {
  test("hides negative and non-finite values", () => {
    expect(formatViewerCount(-1)).toBeNull();
    expect(formatViewerCount(-99)).toBeNull();
    expect(formatViewerCount(Number.NaN)).toBeNull();
    expect(formatViewerCount(Number.POSITIVE_INFINITY)).toBeNull();
    expect(formatViewerCount(Number.NEGATIVE_INFINITY)).toBeNull();
  });

  test("formats zero and positive integers", () => {
    expect(formatViewerCount(0)).toBe("0");
    expect(formatViewerCount(42)).toBe("42");
    expect(formatViewerCount(1234)).toBe("1,234");
    expect(formatViewerCount(19.9)).toBe("19");
  });
});

describe("totalViewers", () => {
  test("returns null for empty list or all disabled/negative counters", () => {
    expect(totalViewers([])).toBeNull();
    expect(totalViewers([{ viewers: -1 }, { viewers: -5 }])).toBeNull();
    expect(
      totalViewers([
        { viewers: 100, enabled: false },
        { viewers: 50, viewers_counter_enabled: false },
      ]),
    ).toBeNull();
  });

  test("sums valid active services and preserves zero", () => {
    expect(
      totalViewers([
        { platform: "twitch", viewers: 120, viewers_counter_enabled: true },
        { platform: "youtube", viewers: 30, viewers_counter_enabled: false },
        { platform: "kick", viewers: -1 },
        { platform: "twitch", viewers: 50, enabled: false },
        { platform: "youtube", viewer_count: 80 },
      ]),
    ).toBe(200);

    expect(totalViewers([{ viewers: 0 }])).toBe(0);
  });
});

describe("shouldAutoHide", () => {
  test("enables auto-hide only for positive finite durations", () => {
    expect(shouldAutoHide(0)).toBe(false);
    expect(shouldAutoHide(-1000)).toBe(false);
    expect(shouldAutoHide(Number.NaN)).toBe(false);
    expect(shouldAutoHide(Number.POSITIVE_INFINITY)).toBe(false);
    expect(shouldAutoHide(5000)).toBe(true);
  });
});

describe("isSafeStreamHost / safeHttpUrl / safeWsUrl", () => {
  test("allows loopback and RFC1918 private LAN hosts only", () => {
    expect(isSafeStreamHost("127.0.0.1")).toBe(true);
    expect(isSafeStreamHost("localhost")).toBe(true);
    expect(isSafeStreamHost("::1")).toBe(true);
    expect(isSafeStreamHost("[::1]")).toBe(true);
    expect(isSafeStreamHost("192.168.1.10")).toBe(true);
    expect(isSafeStreamHost("10.0.0.5")).toBe(true);
    expect(isSafeStreamHost("172.16.0.1")).toBe(true);
    expect(isSafeStreamHost("172.31.255.255")).toBe(true);

    expect(isSafeStreamHost("evil.example")).toBe(false);
    expect(isSafeStreamHost("169.254.169.254")).toBe(false);
    expect(isSafeStreamHost("0.0.0.0")).toBe(false);
    expect(isSafeStreamHost("172.15.0.1")).toBe(false);
    expect(isSafeStreamHost("172.32.0.1")).toBe(false);
  });

  test("safeHttpUrl allows safe http/https urls and rejects unsafe hosts or credentials", () => {
    expect(safeHttpUrl("http://127.0.0.1:8080/v1/chats/stream")).toBe(
      "http://127.0.0.1:8080/v1/chats/stream",
    );
    expect(safeHttpUrl("  https://localhost:8443/a?b=1  ")).toBe(
      "https://localhost:8443/a?b=1",
    );
    expect(safeHttpUrl("http://[::1]:8080/v1/chats/stream")).toBe(
      "http://[::1]:8080/v1/chats/stream",
    );
    expect(safeHttpUrl("http://192.168.1.10:8080/v1/chats/stream")).toBe(
      "http://192.168.1.10:8080/v1/chats/stream",
    );
    expect(safeHttpUrl("http://10.0.0.5:8080/v1/chats/stream")).toBe(
      "http://10.0.0.5:8080/v1/chats/stream",
    );

    expect(safeHttpUrl("https://evil.example/a?b=1")).toBeNull();
    expect(safeHttpUrl("http://169.254.169.254/latest/meta-data/")).toBeNull();
    expect(safeHttpUrl("http://0.0.0.0:8080/v1/chats/stream")).toBeNull();
    expect(safeHttpUrl("http://user:pass@127.0.0.1:8080/v1/chats/stream")).toBeNull();
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHttpUrl("vbscript:msgbox(1)")).toBeNull();
    expect(safeHttpUrl("file:///etc/passwd")).toBeNull();
    expect(safeHttpUrl("ws://127.0.0.1:8080/v1/ws")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
    expect(safeHttpUrl("")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });

  test("safeWsUrl allows safe ws/wss urls and rejects unsafe hosts or credentials", () => {
    expect(safeWsUrl("ws://127.0.0.1:18080/v1/ws")).toBe(
      "ws://127.0.0.1:18080/v1/ws",
    );
    expect(safeWsUrl("wss://localhost:18080/v1/ws")).toBe(
      "wss://localhost:18080/v1/ws",
    );
    expect(safeWsUrl("ws://[::1]:18080/v1/ws")).toBe("ws://[::1]:18080/v1/ws");
    expect(safeWsUrl("ws://192.168.1.10:18080/v1/ws")).toBe(
      "ws://192.168.1.10:18080/v1/ws",
    );
    expect(safeWsUrl("ws://10.0.0.5:18080/v1/ws")).toBe(
      "ws://10.0.0.5:18080/v1/ws",
    );

    expect(safeWsUrl("ws://evil.example/v1/ws")).toBeNull();
    expect(safeWsUrl("ws://169.254.169.254/v1/ws")).toBeNull();
    expect(safeWsUrl("ws://0.0.0.0:18080/v1/ws")).toBeNull();
    expect(safeWsUrl("ws://user:pass@127.0.0.1:18080/v1/ws")).toBeNull();
    expect(safeWsUrl("http://127.0.0.1:18080/v1/ws")).toBeNull();
  });
});

describe("parseCsvFilter", () => {
  test("splits, trims, lowercases, drops empties, and dedupes preserving order", () => {
    expect(parseCsvFilter([null, "", "  ,  "])).toEqual([]);
    expect(
      parseCsvFilter([null, " Kick , twitch ", "KICK, , YouTube ", "twitch"]),
    ).toEqual(["kick", "twitch", "youtube"]);
  });
});

describe("parseQueryOptions", () => {
  test("uses safe defaults when empty", () => {
    expect(parseQueryOptions("")).toEqual({
      wsUrl: null,
      sseUrl: null,
      mode: "messages",
      hideTimeoutMs: 0,
      maxMessages: DEFAULT_MAX_MESSAGES,
      platform: null,
      platforms: [],
      channels: [],
      transparent: false,
    });
  });

  test("parses all supported options", () => {
    const params = new URLSearchParams({
      "ws-url": "ws://192.168.1.10:8080/v1/ws",
      "sse-url": "http://192.168.1.10:8080/v1/chats/stream",
      mode: "mobile",
      "hide-timeout": "15000",
      "max-messages": "250",
      platform: " Twitch ",
      transparent: "true",
    });

    expect(parseQueryOptions(params)).toEqual({
      wsUrl: "ws://192.168.1.10:8080/v1/ws",
      sseUrl: "http://192.168.1.10:8080/v1/chats/stream",
      mode: "mobile",
      hideTimeoutMs: 15000,
      maxMessages: 250,
      platform: "twitch",
      platforms: ["twitch"],
      channels: [],
      transparent: true,
    });
  });

  test("parses single, CSV, and combined platform and channel filters", () => {
    const singlePlatform = parseQueryOptions("?platform=kick");
    expect(singlePlatform.platform).toBe("kick");
    expect(singlePlatform.platforms).toEqual(["kick"]);
    expect(singlePlatform.channels).toEqual([]);

    const csvPlatforms = parseQueryOptions("?platforms=%20Kick%20,twitch,KICK,");
    expect(csvPlatforms.platform).toBe("kick");
    expect(csvPlatforms.platforms).toEqual(["kick", "twitch"]);

    const singleChannel = parseQueryOptions("?channel=1762730");
    expect(singleChannel.channels).toEqual(["1762730"]);

    const csvChannels = parseQueryOptions("?channels=asmongold247,%201762730");
    expect(csvChannels.channels).toEqual(["asmongold247", "1762730"]);

    const combined = parseQueryOptions("?platform=kick&channel=1762730");
    expect(combined.platform).toBe("kick");
    expect(combined.platforms).toEqual(["kick"]);
    expect(combined.channels).toEqual(["1762730"]);
  });

  test("sanitizes unsafe urls, invalid modes, and out-of-range numbers", () => {
    const params = new URLSearchParams({
      "ws-url": "javascript:alert(1)",
      "sse-url": "data:text/html,hi",
      mode: "invalid",
      "hide-timeout": "-5",
      "max-messages": "99999",
      transparent: "0",
    });

    expect(parseQueryOptions(params, "viewers")).toEqual({
      wsUrl: null,
      sseUrl: null,
      mode: "viewers",
      hideTimeoutMs: 0,
      maxMessages: MAX_MAX_MESSAGES,
      platform: null,
      platforms: [],
      channels: [],
      transparent: false,
    });
  });
});

describe("matchesMessageFilter", () => {
  test("matches all messages when filters are empty or omitted", () => {
    expect(matchesMessageFilter({ platform: "kick", channel: "1762730" }, {})).toBe(true);
    expect(
      matchesMessageFilter({}, { platforms: [], channels: [] }),
    ).toBe(true);
  });

  test("filters by platform and channel with case-insensitive trimmed exact match", () => {
    const opts = parseQueryOptions("?platforms=kick,twitch&channels=asmongold247, 1762730");
    expect(matchesMessageFilter({ platform: " Kick ", channel: "1762730" }, opts)).toBe(true);
    expect(
      matchesMessageFilter({ platform: "TWITCH", channel: " Asmongold247 " }, opts),
    ).toBe(true);
    expect(matchesMessageFilter({ platform: "youtube", channel: "1762730" }, opts)).toBe(
      false,
    );
    expect(matchesMessageFilter({ platform: "kick", channel: "17627309" }, opts)).toBe(
      false,
    );
    expect(matchesMessageFilter({ platform: "kick" }, opts)).toBe(false);
    expect(matchesMessageFilter({ channel: "1762730" }, opts)).toBe(false);
  });
});

describe("server routes", () => {
  test("serves HTML routes with security headers", () => {
    for (const path of ["/", "/messages", "/viewers", "/mobile"]) {
      const res = handleRequest(new Request(`http://127.0.0.1:3100${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("img-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("form-action 'none'");
    }
  });

  test("serves /admin with admin.html and expected CSP headers", async () => {
    const res = handleRequest(new Request("http://127.0.0.1:3100/admin"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("form-action 'none'");

    const expectedHtml = await Bun.file(
      new URL("../public/admin.html", import.meta.url),
    ).text();
    expect(await res.text()).toBe(expectedHtml);
    expect(expectedHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);

    const js = handleRequest(new Request("http://127.0.0.1:3100/admin.js"));
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("text/javascript");
  });

  test("serves static assets and handles HEAD/404/405", () => {
    const css = handleRequest(new Request("http://127.0.0.1:3100/styles.css"));
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");

    const js = handleRequest(new Request("http://127.0.0.1:3100/app.js"));
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("text/javascript");

    const head = handleRequest(
      new Request("http://127.0.0.1:3100/messages", { method: "HEAD" }),
    );
    expect(head.status).toBe(200);

    const headAdmin = handleRequest(
      new Request("http://127.0.0.1:3100/admin", { method: "HEAD" }),
    );
    expect(headAdmin.status).toBe(200);

    const missing = handleRequest(new Request("http://127.0.0.1:3100/unknown"));
    expect(missing.status).toBe(404);

    const method = handleRequest(
      new Request("http://127.0.0.1:3100/", { method: "POST" }),
    );
    expect(method.status).toBe(405);
  });

  test("client scripts avoid dangerous HTML sinks and token persistence", async () => {
    for (const file of ["../public/app.js", "../public/admin.js"]) {
      const source = await Bun.file(new URL(file, import.meta.url)).text();
      expect(source).not.toContain("innerHTML");
      expect(source).not.toContain("outerHTML");
      expect(source).not.toContain("insertAdjacentHTML");
      expect(source).not.toContain("document.write");
    }

    const adminSource = await Bun.file(
      new URL("../public/admin.js", import.meta.url),
    ).text();
    expect(adminSource).not.toContain("localStorage");
    expect(adminSource).not.toContain("sessionStorage");
  });
});
