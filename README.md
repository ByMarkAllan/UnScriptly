# UnScriptly™ — Phase 2 — 0.3

Code-first UI gallery, AST Remix Studio, and white-labeled starter exporter. Foundation, AST engine and admin ingestion pipeline implemented; gallery UI deferred.

## Implementation authority

The owner’s current Next.js/React/TypeScript/Tailwind v4/Supabase brief and the attached **UnScriptly.com – v1 PRD & Implementation Spec Pack** supersede the older Apps Script/Sheets 0.5 project documents. The older source files are unchanged. The current brief wins where the two v1 contracts differ.

## Workspace

- `apps/web`: Next.js App Router admin ingestion API.
- `apps/worker`: isolated ingest worker (implemented; activation gated).
- `packages/ast-engine`: AST engine (implemented).
- `packages/schemas`: implemented Zod contracts, generated Draft 2020-12 schemas and contract tests.
- `packages/kit-bundler`: deterministic export assembly (reserved).
- `packages/cli`: future publicly published `unscriptly` package (reserved).
- `packages/starter-template`: Next.js/Tailwind/headless Payload export (reserved).
- `supabase/migrations/0001_init.sql`: nine tables, five enums, grants, RLS, debit/refund RPCs and private buckets.

## Verify

Node 22.12+ and npm are required. A pinned lockfile is included.

```bash
npm ci
npm run typecheck
npm run schemas:generate
npm test
```

The standard DB tests run against disposable PGlite PostgreSQL with minimal Supabase Auth/Storage fixtures. They never contact a managed project. A separate native Postgres race test is provided for a disposable local server; see `supabase/tests/README.md`.

No remote migrations, repository pushes, deployments, or real credentials are included. Do not apply the migration to a shared or production DB without explicit approval and review. A fresh Supabase project is assumed; manually review existing Storage policies before any application. Supabase's own auth and storage schemas are prerequisites.

Phase 3 and later remain unimplemented. See [foundation decisions](docs/FOUNDATION.md).

## Phase 1

See [AST engine API and supported boundary](packages/ast-engine/README.md). The approved UnScriptly Supabase project was verified healthy and empty; remote migration is still gated. Resend configuration is deferred until email workflows are required. No production modifications are included.

## Phase 2

See [ingest worker](apps/worker/README.md), [admin API](apps/web/README.md), and [Phase 2 acceptance](docs/PHASE_2.md). Migration 0002 is local-only pending approval.
