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
