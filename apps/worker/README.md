# Phase 2 — ingest worker
Run worker on a dedicated, hardened host with a functioning Docker gVisor **runsc** runtime. Never expose Docker to the web app or browser. Build trusted image from repository root:
```sh
docker build -f apps/worker/Dockerfile.sandbox -t unscriptly-ingest:review .
```
Store/pull the reviewed image by immutable registry digest; configure INGEST_SANDBOX_IMAGE to its repository@sha256 digest. Production launch is fail-closed with runsc, no network, no mounts, no host secrets, read-only root, bounded tmpfs/resources/time/output. No fallback to local browser, Docker default runtime or remote URL. The browser is isolated by the outer gVisor container; audit and rendering are evidence, not a sandbox security proof. Never use the trusted fixture command for arbitrary submitted code.

Server-only env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GITHUB_APP_ID, GITHUB_INSTALLATION_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_INGEST_PRIVATE_REPO, OPENAI_API_KEY, OPENAI_INGEST_MODEL, INGEST_SANDBOX_IMAGE. Use a dedicated private vault repo (not the public application repo), restricted GitHub App installation and an approved vision-capable OpenAI model; no actual keys or identifiers in Git. GitHub App issues short-lived installation tokens per job. Only approved synthetic design assets may be captured and submitted to synthesis; model receives screenshots and structured metadata, not production CMS/customer records. The ingestion administrator must attest to this restriction.

```sh
npm run build -w @unscriptly/schemas
npm run build -w @unscriptly/ast-engine
npm run build -w @unscriptly/worker
npm run start -w @unscriptly/worker
```

The worker verifies immutable Git source bytes, captures at desktop/mobile, validates marker forwarding, audits axe, computes tokens, validates generated JSON with AJV and Zod, stores and re-downloads private artifacts to verify checksums, then atomically creates a draft. Evidence ZIP is NOT a downloadable production design kit; Phase 4 must assemble the final kit. Git source paths are immutable by convention plus verify-on-retry; protect vault branches, limit deletion/force pushes and restrict app permissions. Attempt-specific storage paths fence stale workers; failed attempts may leave private orphan artifacts. Retention sweeper and vault operational governance must be reviewed before activation. No public or paid delivery endpoint in this phase.

Provider errors are returned as sanitized codes, not raw response bodies. Retry transient failures at most three times; timeout locks expire, stale workers cannot finalize. No credits charged in catalog ingestion; paid user exports remain gated. LLM JSON mode plus strict application validation is used because the canonical dynamic statesSpec contract is not guaranteed compatible with provider strict structured output subsets. No fallback, mock capture, or synthetic provider success.

Phase 2 tests use disposable PGlite and trusted fixture tests. Actual gVisor isolation, provider authorization, real vault/LLM/storage acceptance, native concurrency, retention policy and production deployment remain approval gates. Resend not needed for this phase.
