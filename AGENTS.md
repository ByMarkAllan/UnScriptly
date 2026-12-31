# UnScriptly implementation rules

- Current owner brief + v1 PDF supersede legacy Apps Script specs.
- Scope: approved foundation and AST-01 through AST-12. Phase 2 and later require owner confirmation.
- Keep Git source canonical; isolate preview and workers; never persist live customer CMS records, PII, or raw external DB credentials.
- Enforce tenant authorization and paid entitlement server-side before artifact delivery or debit. No service-role key in browsers.
- Push only the approved Phase 1 feature branch. No remote migration, merge, or deployment without explicit owner approval.
- Run schema generation, typecheck and tests after changes. Use exact dependencies and update lockfile.
