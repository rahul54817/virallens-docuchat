# AI development log

A running record of places where the AI coding assistant was wrong and how each was caught.
Entries are written when they happen, not reconstructed afterwards.

Format:

```
## <date> — <short title>
- What the AI did:
- Why it was wrong:
- How it was caught:
- Fix:
```

---

## 2026-12-10 — CORS header sent to every origin
- What the AI did: configured `cors({ origin: env.FRONTEND_ORIGIN })`, assuming the `cors` package
  only answers requests from that origin.
- Why it was wrong: with a plain string, `cors` sets `Access-Control-Allow-Origin` to that string on
  every response, whatever the request's `Origin`. Browsers still blocked the mismatch, so it wasn't
  exploitable, but the server wasn't doing what the code appeared to say.
- How it was caught: a test sent `Origin: https://evil.example` and expected no CORS header. It failed.
- Fix: use an origin callback that allows only an exact match, so other origins get no CORS header.
  The test was kept as-is, not weakened.

## 2026-12-10 — Installed an unsupported TypeScript major version
- What the AI did: installed `typescript` for the backend without a version, which pulled TypeScript 7
  (the new native compiler). The backend typechecked and built fine, so it looked correct.
- Why it was wrong: npm hoisted TypeScript 7 to the repo root, where typescript-eslint (used by the
  Next.js lint config) loaded it. TypeScript 7 doesn't ship the JS API typescript-eslint needs.
  Pinning only the backend to 5.x didn't fix it, because npm had also auto-installed TypeScript 7 at the
  root to satisfy `ts-api-utils`' open-ended peer range (`>=4.8.4`).
- How it was caught: `npm run lint` crashed with `Cannot read properties of undefined (reading 'Intrinsic')`
  inside `ts-api-utils`; `npm explain typescript@7.0.2` showed where it came from.
- Fix: pin `typescript@~5.9.3` as a root devDependency so the whole monorepo resolves one supported version.

## 2026-12-10 — Denormalized owner_id with nothing keeping it honest
- What the AI did: added `owner_id` to `document_chunks` so vector search could filter by user in one
  SQL statement, backed only by a plain foreign key to `users`.
- Why it was wrong: nothing tied a chunk's `owner_id` to its document's owner. A bug in ingestion could
  write a chunk under user B for user A's document. User B's searches would then return A's private
  text, which is exactly the leak the denormalized column was meant to make impossible to get wrong.
  Likewise a chunk could point at a version belonging to a different document.
- How it was caught: reviewing the generated `migration.sql` line by line before applying it, and asking
  "what stops this column from disagreeing with the row it was copied from?"
- Fix: composite foreign keys `(document_id, owner_id) → documents(id, owner_id)` and
  `(version_id, document_id) → document_versions(id, document_id)`. Tests insert a mismatched chunk and
  assert the database rejects it by constraint name.

## 2026-12-11 — Rate limiter could be bypassed with a spoofed header
- What the AI did: set Express `trust proxy` to `loopback, linklocal, uniquelocal`, reasoning that the
  API is only reachable from the Next.js proxy on a private network, so private addresses are proxies.
- Why it was wrong: the *clients* also arrive from private addresses (localhost in development, the
  Docker gateway in compose). Express therefore treated the client as a trusted proxy too and took
  `req.ip` from the client-supplied `X-Forwarded-For` header. Any client could send a different fake IP
  on each request and get a fresh login rate-limit bucket, defeating brute-force protection.
  All automated tests passed, because supertest talks to Express directly, without the Next proxy.
- How it was caught: while checking how the rate limit behaves through the real proxy, the AI noticed
  the trust rule matched the client's own address. Verified by sending logins through the Next.js
  proxy with fake `X-Forwarded-For` values: each one got a fresh limit (`RateLimit: r=19` every time).
- Fix: `TRUST_PROXY` is now a hop count, default `1`, because Next.js appends the real client IP.
  Re-tested through the proxy: fake headers share one bucket (`r=19`, `18`, `17`).

## 2026-12-11 — Restart recovery could reset a live processing job
- What the AI did: on startup, the server called `app.listen()` first and then ran
  `resumePendingIngestion`, which resets every `PROCESSING` version to `UPLOADED` and re-queues it.
- Why it was wrong: the server was already accepting uploads while the reset ran. A new upload whose
  processing had just started would be flipped back to `UPLOADED` mid-job; its later status updates
  (which only match `PROCESSING`) would then be lost, leaving the version stuck.
- How it was caught: the AI re-read `server.ts` after wiring it, before running anything, and noticed
  the reset assumes no job is running, which only holds before the server listens.
- Fix: `await resumePendingIngestion(...)` before `app.listen()`.

## 2026-12-11 — "Only the active version is searchable" had no test of its own
- What the AI did: wrote the vector search SQL with three freshness filters (the document's
  `active_version_id` must equal the chunk's version, the document must be `READY`, the version must
  be `READY`) and a test that an old version's chunks are excluded. The test's old version was
  `SUPERSEDED`.
- Why it was wrong: a `SUPERSEDED` version is already excluded by the version-status filter, so the
  test passed whether or not the active-version check existed. The rule from CLAUDE.md ("only the
  active version is searchable") was not actually tested; a later refactor could drop that join
  condition with the whole suite still green.
- How it was caught: mutation check. The AI deleted each filter from the SQL in turn and re-ran the
  tests. Removing the owner filter or either status filter failed tests; removing the
  active-version condition did not (25 of 25 passed).
- Fix: added a test with an inactive version that is still `READY` and has chunks; it must not be
  returned. Re-ran the mutation: that test now fails without the condition and passes with it.

## 2026-12-11 — Embedder rejected every real Gemini response
- What the AI did: the embedder sorts returned vectors by `index` and rejects any response whose
  indexes aren't exactly 0..n-1. The unit tests used stubbed API responses that always included
  `index`, written from the OpenAI API's documented shape.
- Why it was wrong: Gemini's OpenAI-compatible endpoint omits `index` on the first vector, since
  protobuf JSON drops fields whose value is 0. Every Gemini request would have failed as
  "unexpected indexes", and every upload would have ended FAILED. The mocks passed because they
  encoded the same assumption as the code.
- How it was caught: before wiring up the key, the AI called the live endpoint with two inputs and
  printed the response's shape: `indexes: ,1`.
- Fix: a missing `index` is read as 0; the strict 0..n-1 check still rejects ambiguous responses
  (e.g. two vectors without an index). Added tests for both cases, then re-ran the real embedder
  against Gemini: 5 texts in 3 batches → 5 vectors of 1536 dimensions, each of length 1.0.
- Lesson: mocks of an external API only test the code against the author's beliefs about that API;
  one real call before relying on them is worth it.

## 2026-12-11 — Citation excerpts quoted the wrong part of the chunk
- What the AI did: built each citation's excerpt by picking the sentence sharing the most words with
  the question, then widening it to 500 characters. Unit tests passed (they used a distinctive
  filler-plus-one-match chunk).
- Why it was wrong: common words ("the", "for", "are") counted as matches, table rows weren't
  separate pieces, and widening to the full 500 characters buried the match. On the real sample
  report, "What are the main risks for 2027?" got an excerpt starting with the dividend sentence,
  and the Q3 revenue question got prose instead of the table row the answer came from.
- How it was caught: the live end-to-end run against Gemini and the sample PDF printed each
  citation's excerpt; the AI compared them with the answers.
- Fix: stop words are ignored; the excerpt is the paragraph or table (with its caption/heading)
  with the highest keyword density, narrowed only if it exceeds 500 characters. Checked against the
  real chunk for four questions, and added a test for the table case.

## 2026-12-11 — The API client would have crashed on every successful delete
- What the AI did: in Phase 5 it wrote `apiFetch` to parse the JSON body and return `body.data` for
  every 2xx response. At the time every endpoint returned a `{ data }` envelope.
- Why it was wrong: `DELETE /api/documents/:id` (Phase 12) returns `204 No Content`. The body
  parses to `null`, so `null.data` throws a TypeError. The document would have been deleted, but
  the UI would have shown "Something went wrong" and kept the confirm dialog open.
- How it was caught: while adding `deleteDocument` to the frontend service, the AI re-read
  `apiFetch` to check what it does with an empty body, before running anything.
- Fix: `apiFetch` returns `undefined` for 204 responses.
- Lesson: a helper written for the endpoints that exist encodes their shape; re-check it when an
  endpoint with a different shape is added.

## 2026-12-11 — The example JWT secret passed the secret validation
- What the AI did: in Phase 5 it required `JWT_SECRET` to be at least 32 characters, and put
  `JWT_SECRET=replace-with-a-long-random-string` (34 characters) in `.env.example`.
- Why it was wrong: the placeholder passed the check. Anyone who copied `.env.example` without
  editing it would have run with a publicly known signing key, so anyone could forge a session
  token for any user id.
- How it was caught: the Phase 13 security audit compared each configuration check with the
  values in `.env.example`.
- Fix: the env schema rejects any `JWT_SECRET` that still starts with `replace-with`. Added tests
  for the placeholder, a short secret, and a valid random one.
- Lesson: a placeholder must fail the validation it is meant to be replaced for.
