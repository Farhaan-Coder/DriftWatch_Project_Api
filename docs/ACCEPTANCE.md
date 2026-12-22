# DriftWatch Version 1 Acceptance Report

This report records live verification evidence against the **Version 1 Acceptance Criteria** defined in [docs/PRD.md](PRD.md) (Section 14).

---

## Summary Matrix

| Criterion | Status | Evidence / Test Command | Observed Result |
| --- | --- | --- | --- |
| **All Must user stories work end to end** | **PASS** | `cd frontend && npm run test:e2e` (`frontend/e2e/driftwatch.e2e.spec.ts`) | `1 passed (4.3m)` against live Docker stack (`api`, `worker`, `web`, `postgres`, `redis`, `mailpit`, `mock-target`) |
| **Private or metadata address is rejected, including through a redirect** | **PASS** | `cd backend && npm test` (`backend/tests/ssrfGuard.test.ts`); live API test (`POST /api/v1/monitors/test` with `http://127.0.0.1/`) | `5/5` SSRF unit tests passed (IPv4/IPv6 loopback, RFC 1918, `169.254.169.254`, IPv4-mapped IPv6, redirects to private IPs, DNS rebinding, non-80/443 ports); live default stack returned `400 BLOCKED_TARGET` |
| **Stopping a test API opens one incident and sends one alert; restarting resolves it** | **PASS** | `backend/tests/incidentsAndAlerts.test.ts`; live Playwright E2E (`driftwatch.e2e.spec.ts`) | Integration tests `4/4` passed; E2E switched `mock-target` to `500` -> opened 1 `AVAILABILITY` incident & sent 1 `OPENED` Mailpit email, restored `200` -> transitioned to `RESOLVED` & sent 1 `RESOLVED` Mailpit email |
| **One user cannot read or change another user's data** | **PASS** | `auth.test.ts`, `monitors.test.ts`, `incidentsAndAlerts.test.ts`, `dashboardAndStats.test.ts`, `schemaAndAnomalies.test.ts`; `driftwatch.e2e.spec.ts` | Cross-user access returns `404` across all owned resources; E2E User 2 observed `0` monitors, `No open incidents`, and `"Unable to load monitor"` on User 1's monitor URL |
| **Restarting the worker loses no schedules** | **PASS** | `monitors.test.ts` + live `docker compose restart worker` & `docker compose stop/start worker` | Worker startup logs `"Reconciled check schedulers"` (`upserted: 4`); `GET /ready` returned `503 {"status":"degraded","dependencies":{"postgres":"up","redis":"up","worker":"down"}}` while stopped and `200 {"worker":"up"}` after restart |
| **CI passes with no high or critical vulnerabilities** | **PASS** | `npm audit --audit-level=high` (backend + frontend), strict `aquasec/trivy` image scans (`--severity HIGH,CRITICAL --exit-code 1` without `--ignore-unfixed`), Gitleaks | Backend audit `0 vulnerabilities`; Frontend audit `0 vulnerabilities`; `TRIVY_API=0`, `TRIVY_WEB=0`; Gitleaks `0 leaks` |

---

## Detailed Verification Evidence

### 1. Backend Automated Suite (`cd backend && npm run lint && npm run typecheck && npm test && npm run build && npm audit --audit-level=high`)
- `eslint .`: exited `0`
- `tsc --noEmit`: exited `0`
- `vitest run`: **9 passed (9 test files), 39 passed (39 tests)**:
  - `tests/env.test.ts` (4 tests) — env validation, `ALLOW_PRIVATE_TARGETS=true` refusal when `NODE_ENV=production`
  - `tests/ssrfGuard.test.ts` (5 tests) — IPv4/IPv6 blocked ranges, metadata `169.254.169.254`, DNS rebinding prevention, manual redirect hop limit & revalidation, non-80/443 port rejection, size/timeout limits
  - `tests/health.test.ts` (5 tests) — `/health`, `/ready` (postgres + redis + worker heartbeat), `404`/`422` validation formatting
  - `tests/observabilityAndSecurity.test.ts` (3 tests) — structured logger secret/body redaction, Sentry `beforeSend` scrubbing, per-user rate limit on `POST /api/v1/alert-channels`
  - `tests/monitors.test.ts` (3 tests) — CRUD, AES-256-GCM encryption + masked API output, `404` ownership isolation, 50-monitor cap, rate-limited `/monitors/test` without check history, scheduler reconciliation
  - `tests/incidentsAndAlerts.test.ts` (4 tests) — transactional `OPEN` (after `failureThreshold`) / `RESOLVED` (after 2 successes), zero duplicate incidents/alerts, HMAC-SHA256 webhooks, 5x backoff retry tracking, verified-email requirement, ownership isolation, `DailyStat` nightly rollup & retention pruning
  - `tests/schemaAndAnomalies.test.ts` (5 tests) — JSON Schema inference & diff (`missing`, `added`, `type_changed`, nested, arrays, non-JSON), ReDoS (`pattern`/`patternProperties` rejection), remote `$ref`/depth/size hardening, `64 KB` + sensitive-key redaction, `SCHEMA` & FR-20 `LATENCY` (`latencyThresholdMs` and 3x median over `>= 30` samples) incidents, accept baseline -> `RESOLVED`
  - `tests/dashboardAndStats.test.ts` (4 tests) — `/dashboard/summary`, `/monitors/:id/stats` (`24h`/`7d`/`30d` uptime & p95 math, `DailyStat` + today raw merge), ownership `404`, and PRD `<500 ms` p95 latency benchmark over 20,000+ checks
  - `tests/auth.test.ts` (6 tests) — bcrypt cost 12, `15m` JWT + `HttpOnly; Secure; SameSite=Strict` refresh cookie rotation & reuse detection, 5-attempt lockout, auth rate limits, `/users/me` / export / sessions / delete, Google & GitHub OAuth (`state`, PKCE, `email_verified`)
- `tsc` build: exited `0`
- `npm audit --audit-level=high`: `found 0 vulnerabilities`

### 2. Frontend Automated Suite (`cd frontend && npm run lint && npm run typecheck && npm test && npm run build && npm audit --audit-level=high`)
- `eslint .`: exited `0`
- `tsc --noEmit`: exited `0`
- `vitest run`: **2 passed (2 test files), 5 passed (5 tests)** (`src/lib/api.test.ts`, `src/lib/env.test.ts`)
- `next build`: exited `0` (all static and dynamic routes built cleanly)
- `npm audit --audit-level=high`: `found 0 vulnerabilities`

### 3. End-to-End Playwright Suite (`cd frontend && npm run test:e2e`)
- `driftwatch.e2e.spec.ts`: **1 passed (4.3m)** in Chromium against live Compose stack (`mock-target` dev profile):
  - Registers User 1, tests logout & re-login, creates & verifies an email alert channel via Mailpit (`GET /api/v2/messages` verification link), opens `/dashboard`, `/monitors`, `/incidents`, `/monitors/[id]`.
  - Creates monitor on `http://mock-target/`, captures JSON Schema baseline `v1`.
  - Switches mock target to `500` -> observes `Down` check, `AVAILABILITY` incident opening, and 1 `OPENED` Mailpit alert email.
  - Restores mock target to `200` -> observes recovery and 1 `RESOLVED` Mailpit alert email.
  - Switches mock target to `schema-drift` -> observes `Degraded` check, `$.user.id` diff path, `SCHEMA` incident, clicks `"Accept change"`, verifies baseline `v2`.
  - Registers User 2 -> verifies empty monitors/incidents and `"Unable to load monitor"` on User 1's monitor ID; User 1 deletes account via UI confirmation.

### 4. Production Compose Runtime, Security, Container & Secret Scans
- **Default Stack (`docker compose up --build -d`)**:
  - `postgres`, `redis`, `mailpit` running healthy; `migrate` exited `0`; `api`, `worker`, `web` running (`NODE_ENV=production`, `ALLOW_PRIVATE_TARGETS=false`).
  - `GET http://localhost:4000/ready` -> `200` (`{"success":true,"data":{"status":"ready","dependencies":{"postgres":"up","redis":"up","worker":"up"}}}`).
  - `GET http://localhost:3000` -> `200`.
  - `POST /api/v1/monitors/test` with `{"url":"http://127.0.0.1/","method":"GET"}` -> `400 BLOCKED_TARGET`.
- **Container Image Scans (Trivy — `--severity HIGH,CRITICAL --exit-code 1`, without `--ignore-unfixed`)**:
  - `optimus-the-ai-platform-to-build-and-ship-api:latest`: `0` HIGH/CRITICAL vulnerabilities (`TRIVY_API=0`).
  - `optimus-the-ai-platform-to-build-and-ship-web:latest`: `0` HIGH/CRITICAL vulnerabilities (`TRIVY_WEB=0`).
- **Secret Scan (Gitleaks)**:
  - `0` leaks detected across the release working tree (`backend/`, `frontend/src/`, `frontend/e2e/`, `docs/`, `.github/`, `docker/`, `README.md`, `docker-compose.yml`).
