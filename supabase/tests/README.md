# Database verification

`npm run test:db` executes the full migration in disposable WASM PostgreSQL with modeled Supabase-provided auth/storage schemas. It checks actual SQL grants/RLS and RPCs but is not an integration test against Supabase infrastructure or a multi-session load test.

`native-race.mjs` requires PostgreSQL client/server utilities (including initdb and pg_ctl) available on PATH. It creates its own temporary local database cluster, Unix socket, and fixtures, then tests overlapping same-key and different-key debits at READ COMMITTED. It never reuses an existing DB connection or a remote URL. Run as a non-root user:

```bash
node supabase/tests/native-race.mjs
```

Before release, repeat concurrency and HTTP 402 tests on an explicitly approved isolated Supabase staging database with the real API handlers. Run database security advisors, storage policy checks and authorization integration tests.
