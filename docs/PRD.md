# DriftWatch — Product Requirements Document

**Intelligent API Monitoring & Reliability Platform · Version 1.0 · 21 December 2026**

---

## 1. Overview

**Problem.** Developers often learn that an API is failing, or that its response structure has changed, only after users report it.

**Solution.** A web platform where developers register API endpoints. A background worker checks them continuously for availability, response time and response structure, records the history, opens incidents and sends alerts.

### Target users
- Solo developers and students running their own APIs.
- Small backend and DevOps teams without a dedicated monitoring tool.
- Developers who depend on third-party APIs and need to know when a contract changes.

**Project goal.** Demonstrate production-grade backend and DevOps skills: job scheduling, queues, retries, time-series data, anomaly detection, containers and CI/CD.

---

## 2. Goals, non-goals and success measures

### Goals
- Detect downtime and schema changes before users do.
- Show uptime and latency history clearly.
- Alert once per incident, and again on recovery.
- Run locally with one Docker Compose command.

### Not in version 1
- Multi-user teams and roles beyond the resource owner.
- Checks from multiple geographic regions.
- SMS or phone alerts, billing and public status pages.
- Load testing or multi-step transaction monitoring.
- Password reset / forgot-password flow.

### Success measures (targets)

| Measure | Target |
| --- | --- |
| Scheduled checks that start within 10 s of due time | 99% |
| Time from confirmed failure to alert sent | Under 60 s |
| Dashboard API response, 95th percentile | Under 500 ms |
| Supported active monitors on one worker | 500 at 1-minute interval |
| False alerts from a single transient failure | None |

---

## 3. User stories

| ID | As a developer, I want to… | Priority |
| --- | --- | --- |
| US-01 | register and log in securely | Must |
| US-02 | add an endpoint with method, headers, body and expected status | Must |
| US-03 | test an endpoint once before saving it | Must |
| US-04 | choose how often it is checked, and pause or resume it | Must |
| US-05 | see current status, uptime and latency charts | Must |
| US-06 | save a response schema and be told when it changes | Must |
| US-07 | receive alerts on failure and recovery | Must |
| US-08 | view incident history and acknowledge incidents | Should |
| US-09 | be warned when latency is unusually high | Should |
| US-10 | view and revoke my sessions, export or delete my data | Should |
| US-11 | sign in with GitHub | Could |

---

## 4. Functional requirements

### 4.1 Authentication and account
- **FR-01:** Email and password registration (with **Full name**, email, and password) and login. Passwords hashed with bcrypt, cost 12.
- **FR-02:** Access JWT valid 15 minutes, held in memory. Refresh token valid 7 days, in an `HttpOnly; Secure; SameSite=Strict` cookie.
- **FR-03:** Refresh tokens rotate on every use. Reuse of an old token revokes all of that user's sessions.
- **FR-04:** Five failed logins lock the account for 15 minutes.
- **FR-05:** GitHub OAuth is enabled only when its environment variables are set, with state validation.
- Password reset ("Forgot your password?") is out of scope for version 1.

### 4.2 Monitors
- **FR-06:** Create, read, update, soft-delete, pause and resume monitors.
- **FR-07:** Fields: name, URL (`http` or `https`), method (`GET`, `HEAD`, `POST`), headers, body, expected status codes, timeout (1–30 s, default 10), interval (1, 5, 15, 30 or 60 minutes), latency threshold, failure threshold (default 3).
- **FR-08:** Header values and bodies are encrypted at rest (AES-256-GCM) and masked in the UI.
- **FR-09:** A "Test now" action runs one check without saving history.
- **FR-10:** Each user can have up to 50 monitors.
- **FR-11:** `POST` monitors show a warning that repeated calls may change data on the target.

### 4.3 Checks and schema detection
- **FR-12:** Every check stores timestamp, status code, latency, outcome, error type and response size.
- **FR-13:** Outcomes are `UP`, `DEGRADED` (slow or schema changed) or `DOWN` (timeout, network error or unexpected status).
- **FR-14:** The user can capture a JSON response as the baseline. The system infers a JSON Schema from it, which the user can edit.
- **FR-15:** Later responses are validated with Ajv. Missing fields, type changes and new fields are listed by JSON path.
- **FR-16:** Accepting a change creates a new schema version. Old versions are kept.
- **FR-17:** Response samples are stored only for the baseline and for failures, capped at 64 KB, with sensitive keys redacted.

### 4.4 Incidents, anomalies and alerts
- **FR-18:** An incident opens after the configured number of consecutive failures.
- **FR-19:** It resolves after 2 consecutive successes. A monitor has at most one open incident per type: `availability`, `latency` or `schema`.
- **FR-20:** Latency anomaly: 3 consecutive checks above the user's threshold, or above 3 times the median of the last 100 successful checks (needs at least 30 samples).
- **FR-21:** Alerts go by email and optional webhook when an incident opens and resolves. Webhooks are signed with HMAC-SHA256.
- **FR-22:** Failed alert deliveries retry 5 times with exponential backoff, and each attempt is logged.

### 4.5 Dashboard
- **FR-23:** Summary of monitors up, degraded, down and paused, plus open incidents.
- **FR-24:** Per monitor: uptime for 24 h, 7 d and 30 d; latency chart with average and 95th percentile; recent checks; schema changes.
- **FR-25:** Status refreshes by polling every 30 s. Real-time sockets are a later option.
- **FR-26:** All lists are paginated, with loading, empty and error states.

`Uptime = (UP + DEGRADED checks) / all completed checks.` Paused periods are excluded.

---

## 5. Technology stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Frontend | Next.js (App Router) + TypeScript | Replaces React + Vite; still React underneath |
| UI | Tailwind CSS, shadcn/ui, Recharts | |
| Data and forms | TanStack Query, React Hook Form, Zod | |
| Backend | Node.js (Active LTS) + Express 5 + TypeScript | Strict mode |
| Database | PostgreSQL | |
| ORM | Prisma ORM 7 | Queries and migrations |
| Queue | Redis + BullMQ | Scheduling and retries |
| API checking | Node.js `fetch` | With the protections in section 9 |
| Response validation | Ajv | |
| Auth | JWT + HTTP-only cookies, bcrypt | |
| API docs | OpenAPI + Swagger UI | |
| Testing | Vitest, Supertest, Playwright | |
| Quality | ESLint, Prettier | |
| DevOps | Docker, Docker Compose, GitHub Actions, GHCR, Trivy | |

**Why Next.js:** file-based routing, layouts and a simple same-origin proxy to the backend. Express stays the only backend; business logic does not go into Next.js API routes.

**Version rule:** before installing, search for each package's latest stable release and advisories, confirm with `npm show <package> version`, and commit the lockfile. Re-check that the major versions above are still the right choice.

### Changes from the blueprint

| Blueprint | DriftWatch | Reason |
| --- | --- | --- |
| MongoDB + Mongoose | PostgreSQL + Prisma | Chosen stack; relational data |
| express-mongo-sanitize | Zod validation + Prisma parameterised queries | MongoDB-specific |
| node-cron | BullMQ job schedulers | Survives restarts, supports retries |
| React Router, `VITE_*` | App Router, `NEXT_PUBLIC_*` | Next.js |
| TTL indexes | Scheduled cleanup job | PostgreSQL has no TTL indexes |
| bcrypt-hashed refresh tokens | SHA-256 hash | bcrypt reads only the first 72 bytes, so similar JWTs can match |
| `Sentry.Handlers` | `Sentry.setupExpressErrorHandler` | Older API removed in current SDKs |

---

## 6. System architecture

```mermaid
flowchart LR
  U[Browser] --> W[Next.js web]
  W -->|/api proxy| A[Express API]
  A --> P[(PostgreSQL)]
  A --> R[(Redis / BullMQ)]
  R --> K[Worker]
  K --> P
  K --> T[Monitored APIs]
  K --> N[Email and webhooks]
```

The API and worker share one codebase and image but run as separate processes.

### Check flow
1. Creating a monitor saves it and registers a BullMQ job scheduler keyed by monitor ID.
2. The worker loads the monitor, validates the target address and sends the request.
3. It evaluates status, latency and schema, then stores the result.
4. It updates incident state in one database transaction.
5. On an open or resolve, it queues an alert job.

A failed target is a valid result, not a failed job. Job retries apply only to internal errors. On startup the worker reconciles schedulers with active monitors.

**Queues:** `checks`, `alerts`, `maintenance`.

---

## 7. Data model

| Table | Key fields |
| --- | --- |
| `User` | `id`, `name`, `email` (unique), `passwordHash`, `githubId`, `failedLogins`, `lockedUntil` |
| `Session` | `id`, `userId`, `tokenHash`, `familyId`, `expiresAt`, `revokedAt`, `userAgent` |
| `Monitor` | `id`, `userId`, `name`, `url`, `method`, `encryptedHeaders`, `encryptedBody`, `expectedStatuses`, `intervalSeconds`, `timeoutMs`, `latencyThresholdMs`, `failureThreshold`, `status`, `isPaused`, `deletedAt` |
| `CheckResult` | `id`, `monitorId`, `checkedAt`, `outcome`, `statusCode`, `latencyMs`, `errorType`, `responseBytes`, `schemaVersionId` |
| `SchemaVersion` | `id`, `monitorId`, `version`, `schema` (JSONB), `isActive` |
| `Incident` | `id`, `monitorId`, `type`, `startedAt`, `acknowledgedAt`, `resolvedAt`, `details` (JSONB) |
| `AlertChannel` | `id`, `userId`, `type`, `encryptedTarget`, `verifiedAt` |
| `AlertDelivery` | `id`, `incidentId`, `channelId`, `event`, `status`, `attempts` |
| `DailyStat` | `monitorId`, `date`, `total`, `successful`, `avgLatency`, `p95Latency` |

- Index `CheckResult(monitorId, checkedAt DESC)` and `Monitor(userId, deletedAt)`.
- Keep raw check results for 30 days and daily statistics for 1 year. A nightly job rolls up and deletes.
- Email alerts may only go to verified addresses.

---

## 8. API specification

Base path `/api/v1`. All routes need a Bearer token unless marked public.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/auth/register`, `/auth/login` | Public: create account, sign in |
| `POST` | `/auth/refresh`, `/auth/logout` | Refresh cookie: rotate, end session |
| `GET` | `/auth/github`, `/auth/github/callback` | Public: GitHub OAuth (optional via env) |
| `GET`, `DELETE` | `/users/me` | Profile; delete with confirmation text |
| `GET` | `/users/me/export` | Data export |
| `GET`, `DELETE` | `/users/me/sessions`, `/users/me/sessions/:id` | List and revoke sessions |
| `GET`, `POST` | `/monitors` | List and create |
| `GET`, `PATCH`, `DELETE` | `/monitors/:id` | Manage one monitor |
| `POST` | `/monitors/test`, `/monitors/:id/pause`, `/monitors/:id/resume` | Actions |
| `GET` | `/monitors/:id/checks`, `/monitors/:id/stats` | History and metrics |
| `GET`, `POST` | `/monitors/:id/schemas` | Versions; capture or accept |
| `GET` | `/incidents`, `/incidents/:id` | Incident history |
| `POST` | `/incidents/:id/acknowledge` | Acknowledge |
| `GET`, `POST`, `DELETE` | `/alert-channels`, `/alert-channels/:id` | Manage channels |
| `GET` | `/dashboard/summary` | Overview counts |
| `GET` | `/health`, `/ready` | Public, outside base path; ready checks PostgreSQL and Redis |

### Response shape

```json
{ "success": true, "data": {}, "pagination": { "total": 100, "page": 1, "limit": 20, "totalPages": 5 } }
```

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "Validation failed", "fields": {} } }
```

Error codes: `VALIDATION_ERROR`, `INVALID_REQUEST`, `BLOCKED_TARGET`, `CONFIRM_TEXT_MISMATCH` (400); `UNAUTHORIZED`, `TOKEN_EXPIRED`, `TOKEN_INVALID`, `REFRESH_TOKEN_INVALID` (401); `FORBIDDEN` (403); `NOT_FOUND` (404); `CONFLICT` (409); `RATE_LIMIT_EXCEEDED` (429); `INTERNAL_ERROR` (500).

Every endpoint is documented in OpenAPI with auth, parameters, body, responses, examples and business rules. `pagination` appears only on lists.

### Sample: create a monitor

`POST /api/v1/monitors` returns `201`.

```json
{
  "name": "Orders API",
  "url": "https://api.example.com/orders",
  "method": "GET",
  "expectedStatuses": [200],
  "intervalSeconds": 300,
  "timeoutMs": 10000,
  "latencyThresholdMs": 1500,
  "failureThreshold": 3
}
```

---

## 9. Security requirements

### 9.1 Server-side request forgery (highest risk)
Users choose URLs that the server calls, so these are release blockers:
- Allow only `http` and `https`, on ports 80 and 443 by default.
- Block loopback, private, link-local, cloud metadata, multicast and reserved ranges, for IPv4 and IPv6.
- Resolve DNS, check every address, and connect only to a checked address (custom lookup on the fetch dispatcher) to stop DNS rebinding.
- Do not follow redirects automatically; revalidate each hop, maximum 3.
- Enforce timeout and a 1 MB response limit.
- Apply the same rules to webhooks and "Test now", and rate limit the latter.

### 9.2 Application
- Zod validation on every body, query and path parameter.
- Every query filtered by `userId`; another user's resource returns `404`.
- `helmet`, explicit CORS list, 10 KB body limit, global and auth rate limits, correct `trust proxy`.
- Treat user schemas as untrusted: size and depth limits, no remote `$ref`, restrict `pattern` to avoid ReDoS.
- Constant-time comparison for token hashes and signatures.
- No secrets, tokens or raw response data in logs; scrub Sentry events.
- `.env` files never committed; `npm audit` and Trivy block high and critical findings.

### 9.3 Frontend
- Access token in memory only; single-flight refresh on `TOKEN_EXPIRED`.
- Next.js rewrites send `/api` to Express, so the refresh cookie stays first-party even when hosted separately.
- Render monitored responses as text, never as HTML.
- Set a Content Security Policy in Next.js; `helmet` covers only API responses.
- Route protection in the client improves experience; the API is the real enforcement.

---

## 10. Frontend pages

| Route | Content |
| --- | --- |
| `/` | Landing page |
| `/login`, `/register` | Authentication |
| `/dashboard` | Status summary and open incidents |
| `/monitors` | List, filter, pause |
| `/monitors/new`, `/monitors/[id]/edit` | Form with "Test now" |
| `/monitors/[id]` | Charts, checks, schema diff |
| `/incidents` | History and acknowledgement |
| `/settings` | Alert channels, sessions, export, deletion |

Responsive layout, keyboard accessible, status shown with text as well as color, times in the user's time zone and stored in UTC.

---

## 11. Repository structure

```text
driftwatch/
├── backend/
│   ├── prisma/ schema.prisma, migrations/
│   ├── src/
│   │   ├── server.ts, worker.ts, app.ts
│   │   ├── config/ env.ts, db.ts, redis.ts, passport.ts
│   │   ├── middleware/ requireAuth, validate, errorHandler
│   │   ├── modules/ auth, users, monitors, checks, schemas, incidents, alerts, dashboard
│   │   ├── queues/ queues, processors/
│   │   ├── services/ email, checker, ssrfGuard
│   │   ├── utils/ jwt, encryption, ownership, tokenCompare
│   │   └── types/
│   ├── tests/ postman/ Dockerfile .env.example
├── frontend/
│   ├── src/
│   │   ├── app/ (auth)/, (dashboard)/
│   │   ├── auth/ AuthProvider, tokenStore
│   │   ├── components/ features/ lib/ (env, api)
│   ├── e2e/ Dockerfile .env.example
├── docs/
├── .github/workflows/
├── docker-compose.yml .gitignore .cursorignore README.md
```

Each backend module has `routes`, `controller`, `service` and `Zod schema` files.

---

## 12. Configuration

| App | Variables |
| --- | --- |
| Backend | `NODE_ENV`, `PORT`, `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, `CLIENT_URL`, `CORS_ORIGINS`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL`, `SENTRY_DSN` |
| Frontend | `API_INTERNAL_URL` (server only, for the proxy), `NEXT_PUBLIC_APP_NAME` |

Both apps validate variables with Zod and stop on invalid configuration.

---

## 13. DevOps and testing

Docker Compose services: `web`, `api`, `worker`, `postgres`, `redis`, and a local mail catcher. Images are multi-stage and run as non-root. Redis uses persistence and `noeviction`.

CI on every pull request: `npm ci`, lint, typecheck, unit and integration tests, build, `npm audit`, secret scan, Trivy image scan.

CD on `main`: build images, tag with commit SHA, push to GHCR, run `prisma migrate deploy`, deploy.

| Test level | Must cover |
| --- | --- |
| Unit (Vitest) | SSRF guard, outcome rules, incident transitions, schema diff, uptime math |
| Integration (Supertest) | Auth rotation and reuse, ownership isolation, validation, rate limits |
| Worker | Timeouts, retries, no duplicate alerts, against a mock target API |
| End to end (Playwright) | Register, add monitor, see failure incident, see recovery |

---

## 14. Delivery plan

| Phase | Scope | Done when |
| --- | --- | --- |
| 1. Foundation | Repo, Compose, Prisma, env validation, CI | Stack starts with one command |
| 2. Auth | Register, login, refresh, sessions | Auth tests pass |
| 3. Monitors and worker | CRUD, SSRF guard, scheduled checks | Results appear on schedule |
| 4. Incidents and alerts | State rules, email, webhook | One alert per failure and recovery |
| 5. Dashboard | Charts, history, statistics | All must-have views work |
| 6. Schema and anomalies | Baseline, diff, latency detection | A changed field is reported by path |
| 7. Release | Security review, E2E, GHCR, deployment | Acceptance criteria met |

### Acceptance criteria for version 1
- All Must stories work end to end.
- A private or metadata address is rejected, including through a redirect.
- Stopping a test API opens one incident and sends one alert; restarting it resolves it.
- One user cannot read or change another user's data.
- Restarting the worker loses no schedules.
- CI passes with no high or critical vulnerabilities.

---

## 15. Risks and open questions

| Risk | Mitigation |
| --- | --- |
| Check history grows quickly (500 monitors per minute is about 720,000 rows a day) | 30-day retention, rollups; consider partitioning |
| False alerts from network blips | Consecutive-failure thresholds |
| Worker stops and nothing is monitored | Heartbeat, external check on `/ready` |
| Free hosting sleeps idle services | Use an always-on worker host |

### Open questions (current assumption in brackets)
- Where will it be deployed? (Docker images on a host that supports an always-on worker, PostgreSQL and Redis.)
- Is GitHub sign-in needed for version 1? (No, optional via env vars.)
- Which email provider? (Any SMTP service.)
- Are teams needed later? (Yes, after version 1.)

---

## 16. Build prompt for AI assistants

Read this PRD fully. Build DriftWatch one phase at a time, in the order in section 14.
Before writing `package.json`, search each dependency for its latest stable version and advisories and confirm with `npm show`. Use TypeScript strict mode. Follow sections 7, 8, 9 and 11 exactly. Write tests with each feature. Stop after each phase, summarise what was built and verified, and wait for approval. Never put real secrets in code or chat.
