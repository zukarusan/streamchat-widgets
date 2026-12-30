# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x-alpha` | Yes |

## Reporting a Vulnerability

Do not open public issues for security vulnerabilities. Report vulnerabilities through GitHub Private Security Advisories:

- https://github.com/zukarusan/streamchat-widgets/security/advisories/new

Include reproduction steps, affected version, and potential impact.

## Security Model Notes

- **Unauthenticated read-only overlays:** Widgets do not implement authentication and serve read-only overlay views. The server binds to `127.0.0.1` by default; setting `HOST=0.0.0.0` exposes overlays to the local network and should only be used on trusted private LANs.
- **XSS mitigation:** Chat messages and metadata render strictly via plain `textContent` rather than HTML injection.
- **Content Security Policy:** Responses enforce `script-src 'self'` to prevent inline or third-party script execution.
