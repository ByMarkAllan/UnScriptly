# Foundation decisions and next-phase gates

Status: foundation retained; Phase 1 AST engine approved and implemented. No production approval requested or implied.

## Authority and security corrections

- All nine requested tables have RLS. Public browsing exposes published metadata only, never drafts/private listings, source, prompts, bundle paths, secret hashes or deploy hooks. An authenticated owner org can inspect its own unpublished listing metadata. Full version assets are server-only.
- Trusted web/worker services must authenticate the actor, authorize the org and entitlement, validate the operation and determine the price before using service-role functions. Client roles have no direct mutations; this deliberately avoids client credit manipulation and listing publication bypass. The private membership predicates are fixed-search-path SECURITY DEFINER lookups; billing RPCs are SECURITY INVOKER and are executable only by service_role.
- Credit keys are scoped to org. Reused keys must match actor/token, amount, reason and metadata. The second check after row locking closes simultaneous retry races at READ COMMITTED. Namespace `refund:` is reserved. Refunds reference exactly one prior debit and are full compensating rows; do not mutate the original. A refunded key returns ALREADY_REFUNDED, so failed attempts may be restarted only with a new key. Use request fingerprint in metadata; never put secrets or customer data there.
- Insufficient credits map to HTTP 402; idempotency conflicts map to 409; forbidden to 403; invalid request to 400. RPCs return codes, not HTTP responses. Route handlers are not implemented.
- Listing versions are immutable apart from publication flag; remix snapshots are insert-only. Git owns source. The optional inline TSX columns from the PDF were intentionally omitted to avoid a second source of truth.
- Git pointers for a committed listing version are required. A disconnected remix may have all three Git fields null; connected snapshots require repository, commit and base SHA. Parent/export composite foreign keys prevent cross-org or cross-version references. The future GitHub push must still use base SHA compare-and-swap.
- Artifacts go into two private Storage buckets; issue only short-lived signed URLs after server entitlement checks. No direct object policies are created. In a previously used DB audit all existing storage.objects policies. Public metadata is distinct from paid content.
- SHA values are normalized lowercase. Section IDs use sec_<number>. Manifest requires every field in the latest owner brief, plus optional paired remixId/remixVersion and dependencies. Deploy target list follows the latest explicit three providers (Vercel, Netlify, Railway); Cloudflare Pages in the older PDF is not enabled.
- LLM response objects reject extra fields; arbitrary JSON is allowed inside state props. Model-vendor structured-output dialect support must be tested in ingest phase before integration; Ajv and Zod validate the canonical result regardless of provider.

## AST implementation decisions (implemented in Phase 1)

1. Decide stable AST identities relative to a version and use them through preview, reorder, patching. A position-derived identity must not be regenerated after reordering. Define section manifest shape, root selection and nested/conditional JSX rules, approved prop registry, patch target fingerprints and exact AST failure behavior before implementation.
2. Refuse ambiguous sections or unsupported TSX rather than performing partial edits. Validate permutations, duplicate IDs, stale patch IDs and base version. Preview attribute injection/strip must work structurally rather than regex over source text.
3. Plan test fixtures for sections, fragments, JSX expressions, union props, spread props, and preview attribute collisions.

## Before paid exports

- Establish entitlement model for paid/private designs (org entitlement/licensing, revocation, expiry). No paid data route should be enabled before that follow-on migration. Implement monthly caps, Stripe grants/top-ups, token-scope semantics and token issuing/rotation in later phases; `monthly_credit_cap` is currently stored, not enforced by the foundation RPC.
- Define one durable export job state machine: request fingerprint and idempotency key, debit transaction, artifact ready, delivery eligibility, worker failure and refund. A refund must prevent delivery; concurrent refund vs delivery requires an atomic job-state transition. A retry must retrieve the same completed artifact, not perform a second export. Link export records to ledger debits and validate amount and digest in the transactional service.
- **Proposed digest convention (requires bundler approval):** manifest.sha256 is a SHA-256 of the canonical sorted payload entry stream including a canonical manifest with the sha256 field omitted. Do not hash a ZIP containing its own digest. Put the outer ZIP's SHA-256 in listing_versions/org_remixes/exports and return it through authenticated metadata. Use stable timestamps, UTF-8, sorted normalized paths and deterministic ZIP settings. Browser/CLI/API must retrieve the exact persisted artifact, never independently rebuild it. The same operation's original creditsCharged stays in manifest on retries; actual charges are ledger facts.
- Freeze generatedAt to snapshot generation time, not request time. Protect against archive traversal, symlinks, duplicate ZIP paths, oversized archives and decompression bombs.

## Before worker or deployments

- Isolate user TSX execution from credentials and private networks: per-job runtime with no default outbound network, bounded resources/time, vetted locked import graph, separate sandboxed preview origin and nonce-bound postMessage bridge. Do not evaluate source in web/API process. Accessibility output is advisory, not a complete WCAG certification.
- Do not send live content, credentials, PII or customer data to LLMs, Sentry, logs, traces or analytics. Explicit allowlists/redaction must be tested; no raw production payloads in job metadata.
- HMAC signature alone is insufficient: use raw-body signing, timestamp, nonce, stable site identity, replay window, constant-time comparison and key rotation. A signing secret must be provisioned and verifiable; design a minimal encrypted signing-key store or asymmetric bootstrap, distinct from zero-retention DB credentials. Resolve the contradiction between HMAC shared-secret verification and absolute zero-retention before deployment work.
- External database URLs need TLS verification and SSRF-aware DNS/IP boundaries; require separate pooled runtime and direct migration URLs when kind supports them, not blindly infer ports for every external Postgres provider. GitHub App/PaaS permission scopes and Projects v2 provisioning require live authorization checks. Payload admin must have no reachable UI route and all white-label management APIs must enforce collection-specific access checks and schema-version compatibility.
- PDF labels handshake authentication as Stripe signature in one row; current user brief specifies HMAC X-UnScriptly-Signature, distinct from Stripe webhook signing. Follow current brief.

## References
- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://supabase.com/docs/guides/database/functions
- https://supabase.com/docs/guides/api/securing-your-api
