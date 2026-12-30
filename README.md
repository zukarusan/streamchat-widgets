# streamchat-widgets

Lightweight, zero-framework OBS Browser Source and mobile LAN web widgets for `streamchat-gateway`.

- Read-only overlays (no secrets, no auth tokens in browser code).
- Strict `textContent` DOM rendering — untrusted chat text is never parsed as HTML.
- Connects to WebSocket `/v1/ws` (with `PING`/`PONG` and lifecycle events) or falls back to SSE `/v1/chats/stream`.

## Quick Start

```bash
bun install
bun run start
```

Default bind: `http://127.0.0.1:3100`.

### Scripts

- `bun run start` — run static widget server (`src/server.ts`)
- `bun run dev` — watch mode
- `bun test` — run unit and route tests
- `bun run typecheck` — run `tsc --noEmit`

## Routes

| Route | Default mode | Purpose |
| --- | --- | --- |
| `/` | `messages` | Combined overlay (same as `/messages`) |
| `/messages` | `messages` | OBS chat message overlay |
| `/viewers` | `viewers` | Viewer counter overlay (hides `-1` / disabled counters) |
| `/mobile` | `mobile` | Mobile-first full-height chat view for LAN Wi-Fi |
| `/styles.css` | — | Stylesheet with CSS custom properties |
| `/app.js` | — | Vanilla ES module client |

## Query Parameters

| Param | Values | Default | Notes |
| --- | --- | --- | --- |
| `ws-url` | `ws://...` or `wss://...` | none | Primary WebSocket `/v1/ws` endpoint |
| `sse-url` | `http://...` or `https://...` | none | SSE `/v1/chats/stream` endpoint (also used as WS fallback) |
| `mode` | `messages`, `viewers`, `mobile` | route default | Overrides route layout |
| `hide-timeout` | non-negative integer (ms) | `0` | Fade out messages feed after inactivity (`0` disables) |
| `max-messages` | integer `1..500` | `100` | Bounded DOM/dedup ring size |
| `platform` | e.g. `twitch`, `youtube`, `kick` or CSV | none (all) | Filters incoming messages by platform (case-insensitive exact match) |
| `platforms` | CSV, e.g. `kick,twitch` | none (all) | Multi-platform CSV filter (merged with `platform`) |
| `channel` | e.g. `1762730` or CSV | none (all) | Filters incoming messages by channel (case-insensitive exact match) |
| `channels` | CSV, e.g. `asmongold247,1762730` | none (all) | Multi-channel CSV filter (merged with `channel`) |
| `transparent` | `1`, `true`, `yes` | `false` | Transparent background for OBS Browser Source |

## OBS Browser Source Setup

Example chat overlay URL:

```text
http://127.0.0.1:3100/messages?sse-url=http://127.0.0.1:18080/v1/chats/stream&transparent=1&hide-timeout=15000
```

Example viewer counter URL:

```text
http://127.0.0.1:3100/viewers?ws-url=ws://127.0.0.1:18080/v1/ws&transparent=1
```

Theme by overriding CSS variables in OBS Browser Source **Custom CSS**:

```css
:root {
  --bg-card: rgba(12, 14, 18, 0.72);
  --text: #ffffff;
  --accent: #38bdf8;
  --font-size: 18px;
  --radius: 12px;
}
```

## Mobile LAN Wi-Fi Access

```bash
HOST=0.0.0.0 PORT=3100 bun run start
```

Open on your phone connected to the same Wi-Fi network:

```text
http://<your-pc-lan-ip>:3100/mobile?sse-url=http://<your-pc-lan-ip>:18080/v1/chats/stream
```

> **Security Warning:** `HOST=0.0.0.0` exposes widgets to every device on your local network without authentication. Use this only on a trusted private LAN, never directly on the public internet.

## Supported Wire Events

- **WebSocket (`/v1/ws`):** `HELLO`, `STATES_CHANGED`, `NEW_MESSAGES_RECEIVED`, `MESSAGES_CHANGED`, `MESSAGES_REMOVED`, `CLEAR_MESSAGES`, `SERVER_ALIVE`, `PONG`. Client sends `{ "type": "PING" }` every 25s.
- **SSE (`/v1/chats/stream`):** Named events `chat`, `sub`, `gift`, `superchat`, `follow`, `raid`, `mod`, `recording`, plus unnamed `message`.

## License

Clean-room MIT implementation. Zero external runtime dependencies.
