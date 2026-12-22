# DriftWatch

API availability, response-time, and JSON schema drift monitoring platform built with Next.js, Express, PostgreSQL, Redis, and BullMQ.

---

## Features

- **Authentication & Accounts**: Email + password registration/login (`bcrypt` cost 12, short-lived `15m` JWT access token in memory + `HttpOnly; Secure; SameSite=Strict` rotating refresh cookie with reuse detection and account lockout), optional GitHub and Google OAuth 2.0 (PKCE + `state`), session management, data export, and account deletion.
- **API Endpoint Monitors**: Scheduled HTTP probes (`GET`, `HEAD`, `POST`) on `1`, `5`, `15`, `30`, or `60`-minute intervals via BullMQ job schedulers reconciled on worker startup. AES-256-GCM encrypted request headers and bodies, `50`-monitor cap per account, pause/resume, soft-delete, and rate-limited `"Test now"` dry runs.
- **Strict SSRF Protection**: Blocks private, loopback, link-local, metadata (`169.254.169.254`), multicast, reserved IPv4/IPv6, and IPv4-mapped IPv6 addresses across checks, `"Test now"`, schema baseline capture, and webhook alerts. Resolves DNS and pins the checked IP to defeat DNS rebinding, disables automatic redirects (revalidating up to 3 hops), and caps timeout and response body size (`1 MB`).
- **JSON Schema Drift Detection**: Captures and versions JSON Schema baselines from live responses or user-edited JSON, hardened against ReDoS (`pattern` / `patternProperties` rejected without native dependencies), oversized/overly deep schemas, and remote `$ref`. Validates responses with Ajv in strict mode, classifies mismatches as `DEGRADED`, and reports field-level diffs by JSON path (`missing`, `added`, `type_changed`).
- **Incidents, Latency Anomalies & Alerts**: Transactional incident state machine opening `AVAILABILITY` (after `failureThreshold` consecutive failures), `SCHEMA` (after `failureThreshold` consecutive drifts), and `LATENCY` (on 3 consecutive checks above `latencyThresholdMs` or 3x median over the last 100 checks with at least 30 samples) incidents, resolving after 2 consecutive healthy checks (or baseline acceptance for schema drift). Sends exactly one `OPENED` and one `RESOLVED` notification via SMTP email (verified addresses only) or HMAC-SHA256 signed webhooks with 5 exponential-backoff retries.
- **Dashboard, Stats & Retention**: Live monitor status counts, open incidents, `24h` / `7d` / `30d` uptime (`(UP + DEGRADED) / completed`), average and p95 latency charts (`DailyStat` rollups + live today buckets for `30d`), server-side pagination, local timezone rendering, `30`-day raw check retention, and `1`-year daily rollup retention.
- **Observability & Release Hardening**: Redacting structured JSON logs, optional Sentry error tracking (`SENTRY_DSN`) with secret/payload scrubbing, Redis worker heartbeat checked by `GET /ready`, OpenAPI docs + Postman collection, Playwright E2E suite, strict PR CI (`lint`, `typecheck`, tests, build, `npm audit`, Gitleaks, Trivy), and GHCR CD pipeline.

---

## Screenshots

### Landing Page

![DriftWatch Landing Page](docs/screenshots/landing.png)

### Dashboard

![DriftWatch Dashboard](docs/screenshots/dashboard.png)

### Incidents & Alert Delivery

![DriftWatch Incidents](docs/screenshots/incidents.png)

### Monitor Detail & Schema Drift Diff

![DriftWatch Monitor Detail & Schema Diff](docs/screenshots/monitor-detail.png)

---

## Architecture & Documentation

- `frontend/` — Next.js App Router web application (`next.config.mjs` same-origin `/api/*` rewrite proxy + CSP headers)
- `backend/` — Express 5 API + BullMQ worker + Prisma 7 PostgreSQL schema
- [docs/PRD.md](docs/PRD.md) — Product Requirements Document
- [docs/SECURITY.md](docs/SECURITY.md) — Security audit against PRD §§9.1–9.3
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — Production deployment, secrets, HTTPS/CORS, migrations, backup & rollback guide
- [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) — PRD v1 acceptance criteria verification report
- [backend/tests/postman/](backend/tests/postman/) — Postman collection and environment template
- [.github/workflows/ci.yml](.github/workflows/ci.yml) & [.github/workflows/cd.yml](.github/workflows/cd.yml) — CI and GHCR CD pipelines

---

## Quick Start (Docker Compose)

```bash
docker compose up --build
```

Services:
- **Web UI**: http://localhost:3000
- **API & OpenAPI docs**: http://localhost:4000/api/docs
- **Health & readiness**: http://localhost:4000/health, http://localhost:4000/ready
- **Local mail catcher (Mailpit)**: http://localhost:8025

---

## Local Development (Without Docker)

1. Copy environment templates:
   - `backend/.env.example` → `backend/.env`
   - `frontend/.env.example` → `frontend/.env.local`
2. Ensure PostgreSQL and Redis are running locally, then run:
   ```bash
   cd backend
   npm install
   npx prisma generate
   npx prisma migrate dev
   npm run dev
   ```
3. In another terminal, start the BullMQ worker:
   ```bash
   cd backend
   npm run dev:worker
   ```
4. In a third terminal, start the Next.js frontend:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

## Testing & Verification

```bash
# Backend checks (unit + integration)
cd backend && npm run lint && npm run typecheck && npm test && npm run build

# Frontend checks (unit)
cd frontend && npm run lint && npm run typecheck && npm test && npm run build

# End-to-End Playwright tests (against dev profile stack)
docker compose --profile dev up --build -d
cd frontend && npm run test:e2e
```
