# Phase 1 — AST engine acceptance

Owner approved replacing the legacy implementation on a dedicated development branch. The prior main commit remains the parent of the replacement tree; no history rewrite or main merge is authorized.

## Scope and verification

AST-01 through AST-12 implemented. TypeScript checks passed. The automated suite passed 20 tests: 4 schema, 11 AST, 5 database (including the DB suite's parent test). Source ranges are obtained from the parsed TSX AST, then applied as physical source node replacements and reparsed. No source is executed. The build and full tests use exact locked dependencies. Native multi-session credit testing remains unverified in this environment (local socket restriction); see the separate runner.

The immutable-base source SHA-256 is distinct from the Git commit SHA. Reorder and patch IDs are stable when replayed against the same base; output manifest includes current values and original fingerprints. The supported boundary intentionally rejects ambiguous top-level JSX, spread props and existing reserved markers. Nested dynamic JSX is opaque. Custom components require the worker to verify marker forwarding. Full renderability, dependency allowlist, sandboxing, screenshot capture, WCAG checks and LLM synthesis belong to Phase 2.

The Supabase project was checked read-only: healthy, US West, empty public schema. No migration applied. Resend connection showed a verified existing sender domain but did not show unscriptly.com; no emails or domain changes made. Credentials and project-specific connection identifiers are intentionally absent from the public repository.

Next approval: Phase 2 admin ingest worker, including import graph policy, sandbox isolation, Playwright and axe-core, validated LLM synthesis and draft/publish lifecycle. Paid exports, billing, licensing, remote migrations and deployment remain gated.
