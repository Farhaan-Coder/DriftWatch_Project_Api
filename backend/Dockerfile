FROM node:26-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate && npm run build

FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma

FROM base AS migrator
COPY --from=deps /app/node_modules ./node_modules
COPY prisma ./prisma
COPY prisma.config.ts ./prisma.config.ts
COPY package.json ./package.json

RUN addgroup --system --gid 1001 driftwatch && \
    adduser --system --uid 1001 driftwatch

USER driftwatch
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]

FROM node:26-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules/npm \
           /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm \
           /usr/local/bin/npx \
           /usr/local/bin/corepack \
           /usr/local/bin/yarn \
           /usr/local/bin/yarnpkg \
           /opt/yarn* && \
    addgroup --system --gid 1001 driftwatch && \
    adduser --system --uid 1001 driftwatch

COPY --from=prod-deps --chown=driftwatch:driftwatch /app/node_modules ./node_modules
COPY --from=builder --chown=driftwatch:driftwatch /app/dist ./dist
COPY --from=builder --chown=driftwatch:driftwatch /app/prisma ./prisma
COPY --from=builder --chown=driftwatch:driftwatch /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder --chown=driftwatch:driftwatch /app/package.json ./package.json

USER driftwatch
EXPOSE 4000
CMD ["node", "dist/server.js"]
