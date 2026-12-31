import { z } from "zod";

export const visibilityMode = z.enum(["public_free_preview", "public_paid_kit", "private_org"]);
export const licenseTier = z.enum(["personal_single", "commercial_single", "agency_multi", "enterprise_unlimited"]);
export const listingStatus = z.enum(["draft", "review", "published", "archived"]);
export const orgMemberRole = z.enum(["owner", "admin", "member"]);
export const exportChannel = z.enum(["web_zip", "cli", "api"]);
export const deployTarget = z.enum(["vercel", "netlify", "railway"]);

export const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const gitCommitSha = z.string().regex(/^[a-f0-9]{40}$/);
export const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const semver = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/);
export const sectionId = z.string().regex(/^sec_[0-9]+$/);
const nonempty = z.string().min(1);
const unique = <T>(items: T[]) => new Set(items).size === items.length;
export const sectionOrder = z.array(sectionId).refine(unique, "Section IDs must be unique");

// generatedAt is the immutable UTC snapshot time, not the download time.
export const manifestSchema = z.strictObject({
  schemaVersion: z.literal("1.0.0"),
  product: z.literal("unscriptly.com"),
  listingSlug: slug,
  listingVersion: semver,
  gitCommitSha,
  visibility: visibilityMode,
  licenseTier,
  deployTargets: z.array(deployTarget).refine(unique, "Deployment targets must be unique"),
  sectionOrder,
  sha256,
  generatedAt: z.iso.datetime(),
  creditsCharged: z.number().int().min(0).max(2147483647),
  remixId: z.uuid().optional(),
  remixVersion: z.number().int().min(1).max(2147483647).optional(),
  dependencies: z.record(nonempty, nonempty).optional(),
}).refine(m => (m.remixId === undefined) === (m.remixVersion === undefined), "Remix ID and version must appear together");

export const ingestOutputSchema = z.strictObject({
  title: nonempty,
  tags: z.array(nonempty),
  summary: nonempty,
  masterPrompt: nonempty,
  phasedPrompts: z.strictObject({
    layoutShell: nonempty,
    components: nonempty,
    polishA11y: nonempty,
  }),
  agentRules: z.array(nonempty),
  statesSpec: z.record(nonempty, z.strictObject({
    props: z.record(z.string(), z.json()),
    expectedOutcome: nonempty,
  })),
});

export const ingestRequestSchema = z.strictObject({
  title: z.string().min(1).max(200),
  visibility: visibilityMode,
  licenseTier,
  priceCents: z.number().int().min(0).max(2147483647),
  sourceTsx: z.string().min(1).max(256_000),
});
export const publishRequestSchema = z.strictObject({ versionSemver: semver });
export const exportRequestSchema = z.strictObject({
  listingVersionId: z.uuid(),
  remixId: z.uuid().optional(),
});
export const idempotencyKey = z.string().min(1).max(200).refine(s => s.trim() === s && !s.startsWith("refund:"), "Invalid or reserved idempotency key");

export type Manifest = z.infer<typeof manifestSchema>;
export type IngestOutput = z.infer<typeof ingestOutputSchema>;
export type IngestRequest = z.infer<typeof ingestRequestSchema>;
export type ExportRequest = z.infer<typeof exportRequestSchema>;
