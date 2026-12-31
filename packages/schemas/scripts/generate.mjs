import { writeFileSync } from "node:fs";
import { z } from "zod";
import { manifestSchema, ingestOutputSchema } from "../dist/index.js";

export function buildSchemas() {
  const manifest = z.toJSONSchema(manifestSchema, { target: "draft-2020-12" });
  manifest.$id = "https://unscriptly.com/schemas/manifest.v1.json";
  manifest.title = "UnscriptlyManifest";
  // Explicit JSON Schema equivalents for Zod cross-field refinements.
  manifest.properties.sectionOrder.uniqueItems = true;
  manifest.properties.deployTargets.uniqueItems = true;
  manifest.dependentRequired = { remixId: ["remixVersion"], remixVersion: ["remixId"] };

  const ingest = z.toJSONSchema(ingestOutputSchema, { target: "draft-2020-12" });
  ingest.$id = "https://unscriptly.com/schemas/ingest-output.v1.json";
  ingest.title = "LLMIngestOutput";
  return { "manifest.v1.json": manifest, "ingest-output.v1.json": ingest };
}
if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  for (const [name, schema] of Object.entries(buildSchemas())) {
    writeFileSync(new URL("../json/" + name, import.meta.url), JSON.stringify(schema, null, 2) + "\n");
  }
}
