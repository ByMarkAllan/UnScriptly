import {z} from "zod";
const hex=z.string().regex(/^[a-f0-9]{64}$/);
export const captureSchema=z.strictObject({width:z.number().int(),height:z.number().int(),png:z.string().max(6_000_000),sha256:hex,violations:z.array(z.strictObject({id:z.string().max(128),impact:z.string().nullable(),nodes:z.number().int().nonnegative()})).max(200),sectionIds:z.array(z.string().regex(/^sec_\d+$/)).max(1000)});
export const sandboxResult=z.strictObject({baseSourceSha:hex,sectionsManifest:z.array(z.object({id:z.string().regex(/^sec_\d+$/),tag:z.string(),label:z.string(),fingerprint:hex,elements:z.array(z.object({id:z.string(),tag:z.string(),targets:z.array(z.json())}))})).min(1).max(1000),dependencies:z.array(z.string()),tokens:z.object({colors:z.array(z.string()).max(100),fonts:z.array(z.string()).max(100),spacing:z.array(z.string()).max(100)}),captures:z.tuple([captureSchema,captureSchema])});
export type CaptureResult=z.infer<typeof sandboxResult>;
