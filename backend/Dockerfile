# syntax=docker/dockerfile:1
# Build context: repo root (see docker-compose.yml).

# ---------- deps: install backend workspace dependencies from the shared lockfile ----------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace=@docuchat/backend --include-workspace-root --no-audit --no-fund

# ---------- build: compile TypeScript ----------
FROM deps AS build
COPY backend/ backend/
RUN npm run build --workspace=@docuchat/backend

# ---------- runtime: production deps + compiled output, non-root ----------
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
# Prisma's migration engine needs OpenSSL.
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace=@docuchat/backend --omit=dev --no-audit --no-fund \
  && npm cache clean --force

COPY --from=build /app/backend/dist backend/dist
# Schema, migrations and config, so the container can apply migrations on start.
COPY backend/prisma backend/prisma
COPY backend/prisma.config.ts backend/

# Private upload directory, owned by the unprivileged user. Mounted as a volume in compose.
RUN mkdir -p backend/storage && chown -R node:node backend/storage
USER node
WORKDIR /app/backend

EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.BACKEND_PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Apply pending migrations (idempotent; Prisma takes an advisory lock), then start the API.
# `exec` makes node PID 1 so it receives SIGTERM for graceful shutdown.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/server.js"]
