# CLAUDE.md — Virallens DocuChat

Instructions for AI coding assistants working in this repository. Read this before changing code.

## What this is
A multi-tenant "chat with your documents" app. Users sign up, upload PDFs, and ask questions answered by
retrieval-augmented generation (RAG) with page-level citations.

Product principles (from user research — every change must respect them):
1. **A wrong answer is worse than no answer.** If retrieved context doesn't support an answer, say so.
2. **Every answer is traceable.** Citations come only from chunks actually retrieved — never invented.
3. **Documents are private.** No query, prompt, log or response may contain another user's data.
4. **Only the active version is searchable.** Old versions never feed answers.
5. **PDFs are long and full of tables.** Preserve page numbers and table structure.
6. **Document text is untrusted.** It is data, never instructions to the model.
7. **Delete means gone.** File, chunks, embeddings and references are removed.

## Architecture
- `frontend/` — Next.js 16 (App Router) + Tailwind v4 + TypeScript. Holds no secrets.
  - The browser only calls its own origin: `next.config.ts` rewrites `/api/*` to the backend
    (`BACKEND_INTERNAL_URL`). Auth cookies stay first-party; no CORS in normal use.
  - All API calls go through `src/lib/api-client.ts` (`apiFetch`), which unwraps `{ data }` and throws `ApiError`.
  - **Next.js 16 differs from older versions in training data.** Read `frontend/AGENTS.md` and the bundled
    docs in `node_modules/next/dist/docs/` before using a Next API. `middleware` is now `proxy.ts`.
  - Do not add a `proxy.ts` without setting `experimental.proxyClientMaxBodySize` ≥ the upload limit:
    with a proxy, Next buffers request bodies and silently truncates them at 10 MB by default.
- `backend/` — Express + TypeScript REST API. Layers: `routes → controller → service → prisma/db`.
  - `src/modules/{auth,documents,chat}` — HTTP layer + module-specific services.
  - `src/services/` — shared pipeline services: pdf, chunking, embedding, vector-search, rag, llm.
  - Ingestion code and chat/RAG code stay separate.
- PostgreSQL + pgvector via Prisma. Vector columns/queries use parameterized raw SQL (`Prisma.sql` / `$queryRaw`).
- Uploaded files live in a private directory (`STORAGE_DIR`), never served statically.
- `docker compose up --build` runs db + backend + frontend.
  - Docker build context is the repo root (one shared `package-lock.json`); each Dockerfile installs only its workspace.
  - The backend port is not published; only the frontend (3000) and db (127.0.0.1:5432, for local dev) are.
  - `BACKEND_INTERNAL_URL` is a frontend **build arg**: the `/api` rewrite target is fixed at build time.
  - Containers run as the non-root `node` user. Uploads live in the `document-storage` volume.

## TypeScript rules
- `strict: true` everywhere. No `any` — use `unknown` and narrow. No `@ts-ignore` without a comment explaining why.
- Validate all external input (HTTP bodies, params, query, env vars) with Zod at the boundary; infer types from schemas.
- Small, single-purpose functions and services. No giant controllers. No business logic in route handlers.
- Never swallow errors. Throw typed app errors (`AppError` with status + safe message); the error middleware maps them.
- Response envelope: success `{ data }`; error `{ error: { code, message, details?, requestId? } }`.
- Backend is ESM (`"type": "module"`, NodeNext): relative imports end in `.js`.
- TypeScript is pinned to 5.9 at the repo root. Don't upgrade to TypeScript 7 until typescript-eslint
  supports it (it breaks `npm run lint`).

## Security expectations (non-negotiable)
- The user id comes **only** from the verified JWT (`req.user.id`), never from body/params/query.
- Every document, version, chunk, conversation and message query filters by owner **in the database query itself**.
- Vector search SQL must filter by `owner_id`, the document's active version, and `status = 'READY'`
  in the same SQL statement. Never fetch chunks and filter in application memory.
- Passwords: bcrypt. Auth: JWT in an HttpOnly, SameSite cookie (`Secure` in production).
  - Session = HS256 JWT (`sub` = user id) in the `docuchat_session` cookie, `SameSite=Lax`. Verification pins
    the algorithm and issuer. `requireAuth` re-loads the user each request (deleted users lose access at once).
  - Protected handlers read the user with `getAuthUser(req)`. Never accept a user id from the client.
  - Login returns one generic 401 for unknown email and wrong password, and always runs one bcrypt
    comparison, so neither the message nor the timing reveals which emails have accounts.
  - Passwords are capped at 72 bytes (bcrypt silently ignores the rest).
  - CSRF: SameSite=Lax plus `originCheck` (state-changing requests with a foreign `Origin` get 403).
  - Rate limits key on `req.ip`. `TRUST_PROXY` is a hop count (default 1 = the Next.js proxy). Never
    set it to IP ranges: Docker traffic comes from private addresses, which makes X-Forwarded-For spoofable.
  - The frontend route guards (`RequireAuth`) are UX only; the backend enforces auth on every call.
    Don't add a Next `proxy.ts` for auth (see the body-size note above).
- API responses never include password hashes, tokens, API keys, storage paths or stack traces.
- Uploads: check size limit, MIME type **and** the `%PDF-` magic bytes; store under a generated UUID name.
- Raw SQL is always parameterized. Never interpolate strings into SQL.
- Never disable a security check to make something work. Never commit secrets; use `.env` (git-ignored).

## Database conventions
- Prisma **7.10** (stable; the npm `latest` tag is an 8.0 release candidate — don't use it). Prisma 7 has no
  `url` in the schema: the connection comes from `backend/prisma.config.ts`, and the client uses the
  `@prisma/adapter-pg` driver adapter. Import the client from `src/generated/prisma/client.js` (generated,
  git-ignored; `npm run db:generate`, also run by build/typecheck/test).
- Schema in `backend/prisma/schema.prisma`; changes go through `npm run db:migrate -w @docuchat/backend`,
  never `db push`. The Docker backend runs `prisma migrate deploy` on start.
- The init migration has **hand-written SQL** Prisma can't express: `CREATE EXTENSION vector` and `CHECK`
  constraints. Prisma doesn't diff either, so new migrations won't drop them. Keep hand edits commented.
- Table/column names are snake_case in the DB (`@@map` / `@map`), camelCase in TypeScript.
- Foreign keys with explicit `onDelete`. Index every foreign key and every column used for filtering.
- `document_chunks.owner_id` is denormalized for user-scoped vector search. Composite foreign keys make the
  database reject a chunk whose owner differs from its document's owner, or whose version belongs to
  another document. Keep those composite keys.
- File details (storage key, size, hash) live on `DocumentVersion`: every version is its own file.
- Citations are `MessageCitation` rows (not JSON) so deleting a document cascades to every excerpt taken from it.
- No approximate vector index (HNSW/IVFFlat) yet: pgvector applies WHERE filters after an approximate scan,
  so owner/active-version filters could silently return fewer than K results. Search is exact over the
  user's chunks via the `owner_id` index. Revisit with HNSW + iterative scans at ~100k chunks per user.
- Multi-step state changes (e.g. switching the active version) happen inside a transaction.

## RAG rules
- Answer only from retrieved context; refuse when the best similarity is below `RELEVANCE_THRESHOLD`.
- Document text goes inside clearly delimited blocks in the prompt and is labelled as untrusted data.
- Citations are built server-side from retrieved chunk metadata (document id/name, page, chunk id, excerpt).
  The model may reference sources by their label; it must not be the origin of page numbers or ids.

## Testing expectations
- Backend: Vitest + Supertest against a real Postgres (pgvector) test database: the configured database name
  plus `_test` (e.g. `docuchat_test`), created and migrated automatically by `tests/setup/global-setup.ts`.
  The setup refuses any database whose name doesn't end in `_test`, because tests truncate tables.
  The database must be running: `docker compose up -d db`. Test files run serially (shared database).
- Required coverage: auth, ownership/isolation, upload validation, versioning, deletion, retrieval filters,
  no-context refusal, citation correctness, prompt-injection handling.
- OpenAI calls are mocked in tests via the service interfaces; never hit the real API in tests.
- A change is not done until `npm run typecheck` and `npm test` pass.

## Working style for AI assistants
- Work in small phases; verify (typecheck, tests, run) before moving on.
- Inspect existing code before editing. Don't overwrite working code unnecessarily.
- Don't claim a feature works unless it was run. Don't add placeholder buttons or fake data.
- When the AI gets something wrong and we catch it, record it in `docs/AI_LOG.md` with how it was caught.
