# DriftWatch Security Architecture & Audit

This document audits DriftWatch against **PRD Sections 9.1–9.3**, mapping each security control to its implementation, test coverage, and hardening fixes verified for release.

---

## 1. Server-Side Request Forgery (SSRF — PRD §9.1)

| Control | Implementation | Verification / Test |
| --- | --- | --- |
| Allowed protocols (`http`, `https`) & default ports (`80`, `443`) only | `validateTargetUrl` in [backend/src/services/ssrfGuard.ts](../backend/src/services/ssrfGuard.ts) | [backend/tests/ssrfGuard.test.ts](../backend/tests/ssrfGuard.test.ts) |
| Block IPv4 loopback (`127.0.0.0/8`), RFC 1918 private (`10/8`, `172.16/12`, `192.168/16`), link-local / cloud metadata (`169.254.0.0/16`), CGNAT, multicast, reserved | `IPV4_BLOCKED_CIDRS`, `isBlockedIp` in [backend/src/services/ssrfGuard.ts](../backend/src/services/ssrfGuard.ts) | `ssrfGuard.test.ts` |
| Block IPv6 loopback (`::1`), unspecified (`::`), ULA (`fc00::/7`), link-local (`fe80::/10`), multicast (`ff00::/8`), IPv4-mapped (`::ffff:0:0/96`, e.g. `::ffff:127.0.0.1`, `::ffff:169.254.169.254`) | `parseIpv6ToBigInt`, `isBlockedIpv6BigInt` in [backend/src/services/ssrfGuard.ts](../backend/src/services/ssrfGuard.ts) | `ssrfGuard.test.ts` |
| DNS rebinding protection: resolve DNS, verify every returned A/AAAA record, connect only via pinned checked IP | `safeFetch` custom `lookup` & pinned `undici` dispatcher in [backend/src/services/ssrfGuard.ts](../backend/src/services/ssrfGuard.ts) | `ssrfGuard.test.ts` |
| Manual redirect handling: no automatic redirect following; revalidate every hop; max `3` hops | `safeFetch` loop with `redirect: "manual"` and `MAX_REDIRECT_HOPS = 3` in [backend/src/services/ssrfGuard.ts](../backend/src/services/ssrfGuard.ts) | `ssrfGuard.test.ts` |
| Request timeout & `1 MB` response size limit | `AbortSignal.timeout(timeoutMs)` & streaming byte counter (`MAX_RESPONSE_BYTES = 1 MB`) in [backend/src/services/ssrfGuard.ts](../backend/src/services/ssrfGuard.ts) | `ssrfGuard.test.ts` |
| Applied across scheduled checks, `"Test now"`, schema capture, and webhooks | `executeMonitorCheck` ([checker.ts](../backend/src/services/checker.ts)), `capture` ([schemas.service.ts](../backend/src/modules/schemas/schemas.service.ts)), webhook delivery ([alerts.processor.ts](../backend/src/queues/processors/alerts.processor.ts)) | [monitors.test.ts](../backend/tests/monitors.test.ts), [incidentsAndAlerts.test.ts](../backend/tests/incidentsAndAlerts.test.ts), [schemaAndAnomalies.test.ts](../backend/tests/schemaAndAnomalies.test.ts) |
| `ALLOW_PRIVATE_TARGETS` strictly forbidden in production | `envSchema.superRefine` throws at startup if `NODE_ENV=production` and `ALLOW_PRIVATE_TARGETS=true` ([env.ts](../backend/src/config/env.ts)) | [env.test.ts](../backend/tests/env.test.ts) |

---

## 2. Application Security (PRD §9.2)

| Control | Implementation | Verification / Test |
| --- | --- | --- |
| Zod validation on body, query, and path params | `validate` middleware ([validate.ts](../backend/src/middleware/validate.ts)) + per-module `*.schema.ts` | `health.test.ts`, `monitors.test.ts`, `dashboardAndStats.test.ts`, `schemaAndAnomalies.test.ts` |
| Strict `userId` ownership scoping (`404` on cross-user access) | `assertOwned`, `findOwnedMonitor` ([ownership.ts](../backend/src/utils/ownership.ts)) used across monitors, checks, stats, schemas, incidents, alert channels, sessions | `auth.test.ts`, `monitors.test.ts`, `incidentsAndAlerts.test.ts`, `dashboardAndStats.test.ts`, `schemaAndAnomalies.test.ts` |
| HTTP headers, CORS allowlist, `10 KB` JSON limit, `trust proxy` | `helmet()`, explicit `getCorsOrigins(env)` allowlist, `express.json({ limit: "10kb" })`, `app.set("trust proxy", 1)` in [app.ts](../backend/src/app.ts) | Verified in [app.ts](../backend/src/app.ts) & [env.test.ts](../backend/tests/env.test.ts) |
| Rate limits on global API, auth, `/monitors/test`, schema `capture`, and alert channel creation | Global (`120/min`), auth (`10/min` on register/login/refresh/OAuth), `/monitors/test` & schema `capture` (`15/min`), `/alert-channels` creation & resend (`20/min`) | `auth.test.ts`, `schemaAndAnomalies.test.ts`, `observabilityAndSecurity.test.ts` |
| Cookies (`HttpOnly`, `Secure`, `SameSite=Strict`) & refresh rotation | `refreshToken` cookie on `/api/v1/auth` with `HttpOnly; Secure; SameSite=Strict`; SHA-256 token hash in `Session`; reuse revokes session family ([auth.controller.ts](../backend/src/modules/auth/auth.controller.ts), [auth.service.ts](../backend/src/modules/auth/auth.service.ts)) | `auth.test.ts` |
| Encrypted secrets at rest & masked API responses | `AES-256-GCM` ([encryption.ts](../backend/src/utils/encryption.ts)) encrypts monitor headers/bodies and alert targets/webhook secrets; API returns `••••••••` masks | `monitors.test.ts`, `incidentsAndAlerts.test.ts` |
| Untrusted JSON Schema hardening & ReDoS prevention | Max `8 KB` size, depth `<= 10`, nodes `<= 500`, local `#/` `$ref` only, Ajv strict mode, no custom executable formats, strictly rejects `pattern` and `patternProperties` ([schemaEngine.ts](../backend/src/services/schemaEngine.ts)) | `schemaAndAnomalies.test.ts` |
| Constant-time comparisons & HMAC-SHA256 webhook signing | `crypto.timingSafeEqual` ([tokenCompare.ts](../backend/src/utils/tokenCompare.ts)), signed webhooks (`X-DriftWatch-Signature`, `X-DriftWatch-Timestamp`) ([webhookSignature.ts](../backend/src/utils/webhookSignature.ts)) | `auth.test.ts`, `incidentsAndAlerts.test.ts` |
| Secret/sample redaction in logs, Sentry & stored samples | Structured logger ([logger.ts](../backend/src/utils/logger.ts)), Sentry `beforeSend` scrubber ([sentry.ts](../backend/src/config/sentry.ts)), `64 KB` failure/baseline sample cap + key redaction ([schemaEngine.ts](../backend/src/services/schemaEngine.ts), [checker.ts](../backend/src/services/checker.ts)) | `observabilityAndSecurity.test.ts`, `schemaAndAnomalies.test.ts` |
| No committed secrets; dependency & image scanning | `.gitignore` & `.cursorignore` exclude `.env`; CI runs Gitleaks, `npm audit --audit-level=high`, and Trivy (`HIGH,CRITICAL`, `exit-code 1`) | `.github/workflows/ci.yml` |

---

## 3. Frontend Security (PRD §9.3)

| Control | Implementation | Verification / Test |
| --- | --- | --- |
| Access token in memory only; single-flight refresh | In-memory token store ([tokenStore.ts](../frontend/src/auth/tokenStore.ts)) + shared single-flight refresh promise on `TOKEN_EXPIRED` ([api.ts](../frontend/src/lib/api.ts)) | [frontend/src/lib/api.test.ts](../frontend/src/lib/api.test.ts) |
| First-party `/api/*` rewrite proxy | `rewrites()` in [frontend/next.config.mjs](../frontend/next.config.mjs) proxies `/api/:path*` to `API_INTERNAL_URL` | Verified in live Docker stack & E2E |
| Plain-text rendering of monitored responses & schemas | All response previews, JSON schemas, and diff paths rendered inside JSX `<pre>` / text nodes; zero `dangerouslySetInnerHTML` | Code audit + [monitor-detail-view.tsx](../frontend/src/components/dashboard/views/monitor-detail-view.tsx) & [incidents-view.tsx](../frontend/src/components/dashboard/views/incidents-view.tsx) |
| Content Security Policy & security headers in Next.js | `headers()` sets `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` in [frontend/next.config.mjs](../frontend/next.config.mjs) | [frontend/next.config.mjs](../frontend/next.config.mjs) |

---

## 4. Phase 7 Security Review Fixes Applied

1. **Added rate limiting on alert channel creation & verification resend**: Added per-user `express-rate-limit` (`20/min`) on `POST /api/v1/alert-channels` and `POST /api/v1/alert-channels/:id/resend-verification` ([alert-channels.routes.ts](../backend/src/modules/alert-channels/alert-channels.routes.ts)).
2. **Replaced raw `console.error` with structured redacting logger & added Sentry scrubbing**: Added [logger.ts](../backend/src/utils/logger.ts) and [sentry.ts](../backend/src/config/sentry.ts) so unexpected errors never emit tokens, cookies, headers, request bodies, or monitored payloads.
3. **Removed unused leftover template components**: Deleted unused `pricing-section.tsx` and `testimonials-section.tsx` from `frontend/src/components/landing/` containing non-product template copy, and aligned `developers-section.tsx` alert payload examples with the real signed webhook JSON.
4. **Enforced strict Trivy CI policy**: Removed `--ignore-unfixed` in [.github/workflows/ci.yml](../.github/workflows/ci.yml) after confirming both `api` and `web` images have `0` `HIGH`/`CRITICAL` findings even without ignoring unfixed CVEs.
