# Web API — Phase 2
Next.js App Router exposes server-only catalog administration. No user-facing gallery is built yet.
- POST /api/admin/listings/ingest: exact ingestRequestSchema body, Bearer Supabase access token, X-Org-Id UUID, Idempotency-Key, and X-Design-Data-Attestation: approved-synthetic-only; returns 202 jobId.
- GET /api/admin/listings/ingest/{jobId}: same org/current catalog admin, safe job status only.
- POST /api/admin/listings/{listingId}/review: {versionSemver}, moves draft to review.
- POST /api/admin/listings/{listingId}/publish: {versionSemver}, explicit review required.
- No direct client writes, browser service credentials, or cacheable admin responses.
Server environment only: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY. Set NEXT_TELEMETRY_DISABLED=1. Do not configure production until migrations and security acceptance are approved.
