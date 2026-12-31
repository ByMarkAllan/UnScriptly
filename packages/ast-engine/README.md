# AST engine — Phase 1

In-memory TSX inspection and immutable-base replay, using ts-morph and Prettier. No component source is executed, bundled, or resolved. This is not a security sandbox; later worker isolation and dependency validation remain mandatory.

## Supported boundary

- One default-exported function, anonymous arrow or local const function/arrow; one direct JSX return.
- A direct JSX wrapper/fragment with explicit element children, or one semantic root (`header`, `section`, `footer`) or self-closing root.
- Top-level text, conditional/map/spread children, nested top-level fragments and ambiguous root comments are rejected. Static nested JSX fragments are supported. Dynamic nested JSX is opaque and receives no editable targets.
- JSX spread attributes are rejected throughout the source to prevent hidden marker overrides. Explicit reserved markers in input are rejected; duplicate attributes in instrumented JSX are rejected.
- Custom components receive marker props; their DOM forwarding is not guaranteed. Phase 2 must test forwarding and preview renderability. React fragments or components that do not accept or forward those props need a reviewed adapter before ingestion.
- Only JSX text, literal string expressions inside JSX, approved literal copy props and server-approved union props may be patched. Dynamic expressions, href/src/style/className/events and arbitrary string literals outside JSX are not editable.
- No structural change other than section reorder; malformed and ambiguous inputs fail closed. Source and patch sizes are bounded.

## API

```ts
import { detectSections, buildRemix } from "@unscriptly/ast-engine";
const base = detectSections(originalTsx);
const target = base.sectionsManifest[0]?.elements
  .flatMap(element => element.targets).find(target => target.kind === "jsxText");
const remix = await buildRemix(originalTsx, {
  baseSourceSha: base.baseSourceSha,
  sectionOrder: [...base.sectionOrder].reverse(),
  astPatches: target ? [{
    targetId: target.id,
    expectedFingerprint: target.fingerprint,
    value: "Updated copy",
  }] : [],
});
```

Persist the immutable source Git pointer, baseSourceSha (SHA-256 of exact UTF-8 source, **not** Git SHA-1), ordered section IDs and the complete patch list. Always call buildRemix against the original source; never parse the reordered output as a new base and assume position-derived IDs still match. The returned ordered manifest contains current copy/prop values with original target fingerprints so repeat editing uses the same immutable base. A newly ingested Git revision requires fresh IDs/fingerprints; conflict repair or auto-rebasing is out of scope.

Individual functions: detectSections, injectPreviewAttrs, reorderSections, applyAstPatches, stripPreviewAttrs, assertExportClean. Standalone mutations calculate IDs against their immediate input; do not chain these to persist remix identities. Use buildRemix for composition. Strip is async (Prettier). All export attributes are removed structurally, including case variants and nested JSX; unrelated text mentioning marker names is preserved.

## Acceptance and limitations

- AST ranges physically swap whole JSX sections. No CSS order hacks or execution.
- Each patch is resolved and validated against the original AST, not against user-supplied offsets. A complete, unique section permutation and matching source hash are required.
- Strings are encoded as JavaScript string literals to avoid treating replacement copy as executable code.
- Deterministic formatted output is checked by reparsing and checking marker attributes.
- Prompt/manifest/ZIP parity is implemented in Phase 4; Phase 1 returns the exact ordered manifest and stable IDs for downstream consumers and does not generate a kit.
- Full type checking against the component's actual dependencies, accessibility and rendered element geometry belong to sandboxed Phase 2.
