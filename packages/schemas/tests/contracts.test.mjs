import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { manifestSchema, ingestOutputSchema, ingestRequestSchema, idempotencyKey } from "../dist/index.js";
import { buildSchemas } from "../scripts/generate.mjs";

const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);
const load = name => JSON.parse(readFileSync(new URL("../json/" + name, import.meta.url), "utf8"));
const manifest = {
  schemaVersion:"1.0.0", product:"unscriptly.com", listingSlug:"test-kit", listingVersion:"1.0.0",
  gitCommitSha:"a".repeat(40), visibility:"public_free_preview", licenseTier:"commercial_single",
  deployTargets:["vercel","railway"], sectionOrder:["sec_2","sec_0","sec_1"],
  sha256:"b".repeat(64), generatedAt:"2026-12-30T18:00:00Z", creditsCharged:3
};
const ingest = {
  title:"Gallery", tags:["editorial"], summary:"Sample", masterPrompt:"Build layout",
  phasedPrompts:{layoutShell:"Shell",components:"Components",polishA11y:"Accessibility"},
  agentRules:["Preserve accessibility"],
  statesSpec:{empty:{props:{count:0, list:[true,null,{name:"demo"}]},expectedOutcome:"Show empty state"}}
};
const cases = (name,schema,valid,invalid) => {
  const json = load(name);
  const check = ajv.compile(json);
  test(name+" accepts identical valid fixtures and rejects invalid fixtures", () => {
    for (const v of valid) {
      assert.equal(schema.safeParse(v).success,true,JSON.stringify(v));
      assert.equal(check(v),true,JSON.stringify(check.errors));
    }
    for (const v of invalid) {
      assert.equal(schema.safeParse(v).success,false,JSON.stringify(v));
      assert.equal(check(v),false,JSON.stringify(v));
    }
  });
};
cases("manifest.v1.json",manifestSchema,[manifest,{...manifest,remixId:"11111111-1111-4111-8111-111111111111",remixVersion:2}],[
  {...manifest, gitCommitSha:undefined},{...manifest,creditsCharged:undefined},
  {...manifest, sectionOrder:["sec_2","sec_2"]},{...manifest, creditsCharged:-1},
  {...manifest,sha256:"bad"},{...manifest,unknown:true},{...manifest,deployTargets:["vercel","vercel"]},
  {...manifest,remixVersion:2},{...manifest,generatedAt:"2026-02-30T12:00:00Z"},
  {...manifest,visibility:"unlisted"},{...manifest,deployTargets:["unknown"]},{...manifest,listingVersion:"v1"}
]);
cases("ingest-output.v1.json",ingestOutputSchema,[ingest],[
  {...ingest,masterPrompt:""},{...ingest,extra:"bad"},{...ingest,tags:[5]},
  {...ingest,phasedPrompts:{...ingest.phasedPrompts,extra:"bad"}},
  {...ingest,statesSpec:{empty:{props:[],expectedOutcome:"x"}}},
  {...ingest,statesSpec:{empty:{props:{},expectedOutcome:"x",secret:"bad"}}}
]);
test("committed JSON schemas match generator", () => {
  for (const [name,schema] of Object.entries(buildSchemas())) assert.deepEqual(load(name),schema);
});
test("ingest input and key reject unsafe shapes", () => {
  assert.equal(ingestRequestSchema.safeParse({title:"x",visibility:"private_org",licenseTier:"personal_single",priceCents:0,sourceTsx:"export default ()=>null"}).success,true);
  assert.equal(ingestRequestSchema.safeParse({title:"x",visibility:"private_org",licenseTier:"personal_single",priceCents:-1,sourceTsx:"x"}).success,false);
  assert.equal(idempotencyKey.safeParse("refund:123").success,false);
  assert.equal(idempotencyKey.safeParse(" request").success,false);
});
