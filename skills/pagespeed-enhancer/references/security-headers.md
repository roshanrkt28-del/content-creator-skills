# Security headers
> Written for this pack (MIT), not the original upstream file. Check current official docs (web.dev, MDN) before applying.

| Header | Starting value |
|---|---|
| Content-Security-Policy | Start with Content-Security-Policy-Report-Only, default-src 'self' |
| Strict-Transport-Security | max-age=300 first; raise after testing |
| X-Content-Type-Options | nosniff |
| Referrer-Policy | strict-origin-when-cross-origin |
| Permissions-Policy | camera=(), microphone=(), geolocation=() |
| Cross-Origin-Opener-Policy | same-origin (test sign-in and payment pop-ups) |

Also set frame-ancestors in CSP. Add includeSubDomains or preload only when every subdomain works on HTTPS; preload is hard to undo.
