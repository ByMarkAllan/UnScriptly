# Phase 2 — catalog ingest
Approved ING-01 through ING-15; implementation on feat/phase-2-ingest, stacked on Phase 1.
- ING-01/02/03: worker polling runtime, Next.js API, verified Supabase bearer and explicit catalog administrator + current org owner/admin check.
- ING-04/05/06: TSX dependency policy, immutable gVisor container launcher, esbuild + Tailwind v4.
- ING-07/08/09: real Playwright desktop/mobile captures, axe summary, marker validation, computed design tokens.
- ING-10/11: multimodal OpenAI adapter with JSON mode and application-level canonical JSON Schema + Zod checking; explicit approved model and no mock success.
- ING-12/13: GitHub App immutable source persistence in private vault, private Supabase screenshots and evidence ZIP, read-back checksums.
- ING-14/15: queue lease fencing and idempotency, bounded retry, atomic draft, explicit review and publish, regression tests.
Migration 0002 adds service-only catalog_admins and ingest_jobs, service-only invoker RPCs with current org admin checks. Apply 0001 then 0002 ONLY upon separate approval. Bootstrap catalog_admins explicitly after review. No remote change.
Local database checks exercise the full SQL via PGlite. Native concurrency and production isolation/provider proof are pending. CI has a separate repository-owned synthetic capture fixture and sandbox image build; neither replaces runsc operational acceptance. No production data, emails, or live credentials were used.

Local Next.js production build passed; the synthetic capture fixture compiled TSX and Tailwind and reached browser launch. Playwright Chromium download was blocked by HTTP 403 in the execution environment, so local actual screenshot and axe evidence are not verified. Docker/gVisor is unavailable locally. GitHub Actions contains independent real fixture and image-build steps.
