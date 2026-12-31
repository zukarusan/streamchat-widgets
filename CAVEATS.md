# Caveats — streamchat-widgets

Known limitations and intentional shortcuts as of `v0.1.0-alpha.4`:

1. **No authentication / trusted LAN only:** Widgets are unauthenticated read-only overlays. Binding `HOST=0.0.0.0` exposes the widget UI to every device on the local network. Use only on trusted private Wi-Fi networks.
2. **Default bind is loopback (`127.0.0.1`):** Mobile LAN access requires explicitly setting `HOST=0.0.0.0` (and pointing `ws-url` / `sse-url` at a reachable gateway host).
3. **Browser helper mirroring (`public/app.js`):** Small pure helpers (`formatViewerCount`, `totalViewers`, `shouldAutoHide`, `isSafeStreamHost`, `safeHttpUrl`, `safeWsUrl`, `parseCsvFilter`, `matchesMessageFilter`, `parseQueryOptions`) are mirrored between `src/widgets.ts` and `public/app.js` to keep zero build step. Upgrade to Bun bundling/transpilation if shared logic grows.
4. **WebSocket `/v1/ws` fallback:** Current `streamchat-gateway` exposes SSE at `/v1/chats/stream` and does not yet serve `/v1/ws`. Configure `sse-url` (alone or alongside `ws-url`) so widgets fall back to SSE immediately when WS closes.
5. **Viewer counter requires `STATES_CHANGED` / `HELLO`:** SSE `/v1/chats/stream` emits message events only; viewer counts are hidden until a WS server emits service state payloads with non-negative `viewers` / `viewer_count`.
6. **Plain text messages only:** Emote images, rich links, and HTML formatting are intentionally deferred; all message bodies render strictly as plain `textContent` for XSS safety.
7. **In-memory bounded buffer:** Widgets keep at most `maxMessages` (clamped `1..500`, default `100`) messages in memory and DOM with no client-side persistence.
8. **CSP hardening & stream URL host restriction:** Response headers enforce `frame-ancestors 'none'`, `img-src 'self'`, `object-src 'none'`, `form-action 'none'`, and `script-src 'self'`, while keeping `connect-src 'self' ws: wss: http: https:` so overlays can reach user-supplied LAN gateway URLs. `ws-url` / `sse-url` are restricted to loopback (`127.0.0.1`, `localhost`, `::1`, `[::1]`) and RFC1918 private LAN IPv4 hosts (`10.*`, `192.168.*`, `172.16.*`–`172.31.*`) without embedded credentials (blocking public hosts, `0.0.0.0`, and `169.254.*` link-local metadata IPs).
9. **OSS readiness & CI baseline:** Repository ships with MIT `LICENSE`, `SECURITY.md`, and GitHub Actions CI running `bun test`, `tsc`, and `gitleaks`.

- **Beta release ( 0.1.0-beta.1):** All 5 manual beta exit gates passed (verified live OBS WS overlay).
- **Web admin (`0.1.0-beta.2`, `#7`):** `/admin` serves a lightweight gateway console (`ADMIN_TOKEN` held in memory only, `200`-message SSE chat buffer, loopback/RFC1918 gateway URL allowlist); browser writes require gateway CORS support when served from a different origin.
