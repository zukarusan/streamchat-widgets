const PUBLIC_DIR = new URL("../public/", import.meta.url);

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-cache",
  // connect-src allows ws/wss/http/https so widgets can connect to user-supplied LAN/loopback gateway URLs.
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self' ws: wss: http: https:; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
};

interface AssetEntry {
  file: string;
  contentType: string;
}

const ROUTES: Record<string, AssetEntry> = {
  "/": { file: "index.html", contentType: "text/html; charset=utf-8" },
  "/messages": { file: "index.html", contentType: "text/html; charset=utf-8" },
  "/viewers": { file: "index.html", contentType: "text/html; charset=utf-8" },
  "/mobile": { file: "index.html", contentType: "text/html; charset=utf-8" },
  "/admin": { file: "admin.html", contentType: "text/html; charset=utf-8" },
  "/styles.css": { file: "styles.css", contentType: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", contentType: "text/javascript; charset=utf-8" },
  "/admin.js": { file: "admin.js", contentType: "text/javascript; charset=utf-8" },
};

export function handleRequest(req: Request): Response {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { ...SECURITY_HEADERS, Allow: "GET, HEAD" },
    });
  }

  const pathname = new URL(req.url).pathname;
  const asset = ROUTES[pathname];
  if (!asset) {
    return new Response("Not Found", {
      status: 404,
      headers: { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const headers = { ...SECURITY_HEADERS, "Content-Type": asset.contentType };
  if (req.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }

  const file = Bun.file(new URL(asset.file, PUBLIC_DIR));
  return new Response(file, { status: 200, headers });
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${raw}`);
  }
  return port;
}

if (import.meta.main) {
  const host = process.env.HOST?.trim() || "127.0.0.1";
  const port = parsePort(process.env.PORT, 3100);

  const server = Bun.serve({
    hostname: host,
    port,
    fetch: handleRequest,
  });

  console.log(`streamchat-widgets listening on http://${server.hostname}:${server.port}`);
  if (host === "0.0.0.0" || host === "::") {
    console.warn(
      "WARNING: Bound to all interfaces for LAN access. Widgets are unauthenticated read-only overlays; use only on a trusted local Wi-Fi network.",
    );
  }
}
