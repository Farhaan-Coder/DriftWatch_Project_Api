# DriftWatch Deployment Guide

This guide covers deploying DriftWatch in production on a host (VPS, VM, or container orchestrator) that runs an **always-on worker**, **PostgreSQL 17**, and **Redis 7** with persistence.

> **Important:** DriftWatch uses BullMQ job schedulers for periodic HTTP checks. Do **not** deploy the worker on a serverless or sleep-on-idle host; the worker process (`dist/worker.js`) must stay continuously running alongside the API (`dist/server.js`) and Next.js frontend.

---

## 1. Prerequisites & Infrastructure

- **PostgreSQL 15+** (17 recommended) with automated daily snapshots/backups
- **Redis 7+** configured with persistence (`--appendonly yes`) and eviction disabled (`--maxmemory-policy noeviction`) so BullMQ schedules and keys are never dropped under memory pressure
- **Reverse proxy / Ingress (HTTPS)** terminating TLS (e.g. Caddy, Nginx, Traefik, or cloud ALB) forwarding `/api/*` and `/` appropriately with `X-Forwarded-Proto: https`
- **SMTP relay** (e.g. Postmark, Amazon SES, Resend SMTP, or internal relay) for verified email alert channels

---

## 2. Generate Production Secrets

Run these commands on your workstation or deployment host and store outputs in your secrets manager (never commit `.env` files to Git):

```bash
# 32+ character JWT signing secrets
openssl rand -base64 48   # -> JWT_ACCESS_SECRET
openssl rand -base64 48   # -> JWT_REFRESH_SECRET

# Exactly 64 hex chars (32 bytes) for AES-256-GCM encryption
openssl rand -hex 32      # -> ENCRYPTION_KEY
```

---

## 3. Environment Variables

### Backend (`api` & `worker`)

| Variable | Required | Production Guidance |
| --- | --- | --- |
| `NODE_ENV` | Yes | Must be `production` |
| `PORT` | Yes | Internal API port (e.g. `4000`) |
| `DATABASE_URL` | Yes | PostgreSQL connection string (`?schema=public`) |
| `REDIS_URL` | Yes | Redis connection string (`redis://...` or `rediss://...`) |
| `JWT_ACCESS_SECRET` | Yes | Random >= 32 chars (distinct from refresh secret) |
| `JWT_REFRESH_SECRET` | Yes | Random >= 32 chars (distinct from access secret) |
| `ENCRYPTION_KEY` | Yes | Exactly 64 hex chars (`32` bytes). Rotating requires re-encrypting existing monitor/channel rows |
| `CLIENT_URL` | Yes | Public HTTPS origin of web app, e.g. `https://monitor.example.com` |
| `CORS_ORIGINS` | Yes | Comma-separated explicit origins, e.g. `https://monitor.example.com` (never `*`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Yes | Authenticated SMTP relay (`587` or `465`) |
| `ALLOW_PRIVATE_TARGETS` | Yes | Must be `false` (API/worker refuse to start if `true` when `NODE_ENV=production`) |
| `SENTRY_DSN` | Optional | Enables `@sentry/node` error reporting with automatic header/cookie/payload scrubbing |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL` | Optional | Enabled only when all three are set; callback `https://<domain>/api/v1/auth/github/callback` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` | Optional | Enabled only when all three are set; callback `https://<domain>/api/v1/auth/google/callback` |

### Frontend (`web`)

| Variable | Required | Production Guidance |
| --- | --- | --- |
| `NODE_ENV` | Yes | `production` |
| `API_INTERNAL_URL` | Yes | Internal URL of the Express API reachable from the Next.js server container, e.g. `http://api:4000` |
| `NEXT_PUBLIC_APP_NAME` | Yes | `DriftWatch` |

---

## 4. HTTPS, Cookies, Proxy & CORS Notes

1. **Same-Origin Cookie Architecture**: The Next.js frontend proxies `/api/:path*` to `API_INTERNAL_URL` (`frontend/next.config.mjs`). Users always talk to `https://monitor.example.com`, keeping `refreshToken` cookies (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`) first-party.
2. **`trust proxy`**: Express enables `app.set("trust proxy", 1)`. Ensure your reverse proxy sends `X-Forwarded-For` and `X-Forwarded-Proto: https` so rate limiting uses client IPs and `Secure` cookies are accepted.
3. **CORS**: Keep `CORS_ORIGINS` restricted strictly to `https://monitor.example.com`.

---

## 5. First-Time Setup & Database Migrations

Pull tagged images from GHCR (built by `.github/workflows/cd.yml`) or build via `docker compose`:

```bash
# 1. Run Prisma migrations before starting or updating app containers
docker run --rm --env-file .env.prod ghcr.io/<owner>/driftwatch-api:<sha> ./node_modules/.bin/prisma migrate deploy

# 2. Start PostgreSQL, Redis, API, Worker, and Web
docker compose -f docker-compose.yml up -d
```

Verify readiness externally (monitors `postgres`, `redis`, and `worker` heartbeat TTL `45s`):

```bash
curl -f https://monitor.example.com/ready
# Expected 200 JSON: {"success":true,"data":{"status":"ready","dependencies":{"postgres":"up","redis":"up","worker":"up"}}}
```

Configure an external uptime probe against `/ready` so an alert fires if the worker stops refreshing its heartbeat.

---

## 6. Backups & Rollback

### Backups
- **PostgreSQL**: Schedule automated daily `pg_dump` (or managed RDS/Cloud SQL snapshots) retaining at least 7–30 days:
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --file="driftwatch-$(date +%F).dump"
  ```
- **Redis**: Ensure `appendonly yes` is active and snapshot `appendonlydir/` / `dump.rdb` periodically. Note that on worker restart, `reconcileActiveMonitors` automatically rebuilds all BullMQ check schedulers from PostgreSQL.
- **Keys**: Back up `ENCRYPTION_KEY` in your secrets manager separately; without it, encrypted monitor headers/bodies and alert targets cannot be decrypted.

### Rollback
1. Re-pin image tags in your Compose/orchestrator manifest to the previous known-good commit SHA:
   ```bash
   IMAGE_TAG=<previous-sha> docker compose up -d api worker web
   ```
2. Because Prisma migrations are forward-only (`prisma migrate deploy`), write additive, backwards-compatible migrations and restore from your pre-release PostgreSQL snapshot only if schema state must be reverted:
   ```bash
   pg_restore --clean --if-exists --dbname="$DATABASE_URL" driftwatch-<date>.dump
   ```
