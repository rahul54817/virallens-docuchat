# Virallens DocuChat

Chat with your own documents. Sign up, upload PDFs, and ask questions in plain language. Every answer is
grounded in your documents and cites the document and page it came from, or says plainly that the
documents don't contain the answer.

> Work in progress. This README will be completed with setup, architecture, decisions, trade-offs and
> risks as the build progresses.

## Repository layout

```
frontend/   Next.js (App Router) + Tailwind CSS client
backend/    Express + TypeScript REST API, ingestion pipeline and RAG
docs/       Development notes (AI log)
```

## Quick start (Docker)

Requires Docker with Compose v2.

```bash
cp .env.example .env   # then set OPENAI_API_KEY, POSTGRES_PASSWORD, JWT_SECRET
docker compose up --build
```

Open http://localhost:3000.

| Service    | Image / build              | Exposed                  | Data                         |
|------------|----------------------------|--------------------------|------------------------------|
| `db`       | `pgvector/pgvector:pg17`   | `127.0.0.1:5432` only    | volume `db-data`             |
| `backend`  | `backend/Dockerfile`       | not published (internal) | volume `document-storage`    |
| `frontend` | `frontend/Dockerfile`      | `3000`                   | —                            |

The browser only talks to the frontend. Next.js forwards `/api/*` to the backend over the internal
Docker network, so the API and the uploaded files are never directly reachable from outside.

Stop with `Ctrl+C` or `docker compose down`. `docker compose down -v` also deletes the database and all
uploaded files.

## Local development (without Docker for the apps)

```bash
npm install
docker compose up -d db                  # database only
npm run db:deploy -w @docuchat/backend   # apply migrations
npm run dev -w @docuchat/backend         # terminal 1 → http://localhost:4000
npm run dev -w @docuchat/frontend        # terminal 2 → http://localhost:3000
```

In Docker, the backend applies migrations itself on start.

## Tests

```bash
docker compose up -d db
npm test
```

Backend tests run against a separate `<database>_test` database that is created and migrated
automatically. They never touch the development database.
