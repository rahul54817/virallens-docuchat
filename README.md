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

## Quick start (planned)

```bash
cp .env.example .env   # then fill in OPENAI_API_KEY, JWT_SECRET, database password
docker compose up --build
```
