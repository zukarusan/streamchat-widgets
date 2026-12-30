# Agent Rules — streamchat-widgets

## Stack & Toolchain

- **Runtime:** Bun (`Bun.serve`, `bun:test`) + strict TypeScript (`tsconfig.json`) + zero-framework vanilla HTML/CSS/JS under `public/`.
- **Commands:** `bun install`, `bun test`, `bun run typecheck`, `bun run start`.
- **Dependencies:** Keep runtime dependencies at zero. Dev dependencies must use permissive OSS licenses (MIT, Apache-2.0, BSD, ISC).

## Engineering Standards

- **Ponytail Ultra:** Smallest complete working change. No speculative abstractions, no bundlers/frameworks unless strictly justified.
- **Security & XSS Safety:** Render all untrusted chat text strictly via `textContent` / `createTextNode`. Never use unsafe HTML injection sinks. Validate URLs strictly (`http:`/`https:` for SSE/links, `ws:`/`wss:` for WebSocket).
- **Read-only overlays:** Never embed secrets or admin tokens in widgets or static files.
- **Bounded memory:** Keep DOM nodes and dedup maps capped by `maxMessages`.
- **Shortcuts:** Mark intentional limits with `// shortcut: <limit>, <when to upgrade>` and mirror them in `CAVEATS.md`.
- **Clean-room:** Do not copy code or assets from external repositories.

## Versioning & Releases (SemVer 2.0.0)

- Use `v`-prefixed annotated tags (`v0.x.y-alpha.N` -> `v0.x.y-beta.N` -> `v0.x.y-rc.N` -> `v1.0.0`) and Conventional Commits.
- Review and update `CAVEATS.md` on every tag bump.
