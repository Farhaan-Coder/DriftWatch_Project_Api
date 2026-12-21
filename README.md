# DriftWatch

API availability, response-time, and JSON schema drift monitoring platform.

## Structure

- `frontend/` — Next.js App Router web application (same-origin `/api` proxy to Express)
- `backend/` — Express 5 API + BullMQ worker + Prisma 7 PostgreSQL schema
- `docs/PRD.md` — Product Requirements Document
- `.github/workflows/ci.yml` — Lint, typecheck, test, build, audit, secret scan, and Trivy image checks

## Quick Start (Docker Compose)

```bash
docker compose up --build
```

Services:
- Web UI: http://localhost:3000
- API & OpenAPI docs: http://localhost:4000/api/docs
- Health & readiness: http://localhost:4000/health, http://localhost:4000/ready
- Local mail catcher (Mailpit): http://localhost:8025

## Local Development (Without Docker)

1. Copy env templates:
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
3. In another terminal, run the worker:
   ```bash
   cd backend
   npm run dev:worker
   ```
4. In a third terminal, run the Next.js frontend:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
