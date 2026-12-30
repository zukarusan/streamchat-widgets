import { describe, expect, test } from "bun:test";
import { handleRequest } from "../src/server.ts";
import {
  DEFAULT_MAX_MESSAGES,
  MAX_MAX_MESSAGES,
  formatViewerCount,
  parseQueryOptions,
  safeHttpUrl,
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

describe("safeHttpUrl", () => {
  test("allows http and https urls only", () => {
    expect(safeHttpUrl("http://127.0.0.1:8080/v1/chats/stream")).toBe(
      "http://127.0.0.1:8080/v1/chats/stream",
    );
    expect(safeHttpUrl("  https://example.com/a?b=1  ")).toBe(
      "https://example.com/a?b=1",
    );
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHttpUrl("vbscript:msgbox(1)")).toBeNull();
    expect(safeHttpUrl("file:///etc/passwd")).toBeNull();
    expect(safeHttpUrl("ws://127.0.0.1:8080/v1/ws")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
    expect(safeHttpUrl("")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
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
      transparent: true,
    });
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
      transparent: false,
    });
  });
});

describe("server routes", () => {
  test("serves HTML routes with security headers", () => {
    for (const path of ["/", "/messages", "/viewers", "/mobile"]) {
      const res = handleRequest(new Request(`http://127.0.0.1:3100${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toContain("script-src 'self'");
    }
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

    const missing = handleRequest(new Request("http://127.0.0.1:3100/unknown"));
    expect(missing.status).toBe(404);

    const method = handleRequest(
      new Request("http://127.0.0.1:3100/", { method: "POST" }),
    );
    expect(method.status).toBe(405);
  });

  test("client script avoids dangerous HTML sinks", async () => {
    const source = await Bun.file(new URL("../public/app.js", import.meta.url)).text();
    expect(source).not.toContain("innerHTML");
    expect(source).not.toContain("outerHTML");
    expect(source).not.toContain("insertAdjacentHTML");
    expect(source).not.toContain("document.write");
  });
});
