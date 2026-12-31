import {test} from 'node:test';import assert from 'node:assert/strict';
import {validateImports} from '../dist/policy.js';
import {sandboxArgs,verifyCapture} from '../dist/isolation.js';
import {validateSynthesis} from '../dist/providers.js';
import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
test('strict dependency allowlist and dynamic imports denied',()=>{
 assert.deepEqual(validateImports('import React from "react"; import {Menu} from "lucide-react"; export default ()=> <Menu/>'),['lucide-react','react']);
 for(const code of ['import x from "node:fs"','import x from "./file"','export {x} from "https://x"','import("react")','require("react")','import Foo = require("react")','import x from "react/server"'])assert.throws(()=>validateImports(code),/IMPORT_DENIED/);
});
test('production container args require digest and isolate networking, resources and privileges',()=>{
 assert.throws(()=>sandboxArgs('image:latest','job'),/SANDBOX_IMAGE_REQUIRED/);
 const args=sandboxArgs('registry.example/sandbox@sha256:'+'a'.repeat(64),'job');
 for(const flag of ['--runtime=runsc','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pull=never','--user=1000:1000'])assert.ok(args.includes(flag));
 assert.ok(!args.some(x=>x==='--privileged'||x==='-v'||x==='--env'));
});
test('structured synthesis rejects unknown properties and malformed nested states',()=>{
 const schema=JSON.parse(readFileSync(new URL('../../../packages/schemas/json/ingest-output.v1.json',import.meta.url),'utf8'));
 const value={title:'A',tags:['tag'],summary:'summary',masterPrompt:'prompt',phasedPrompts:{layoutShell:'layout',components:'components',polishA11y:'a11y'},agentRules:['rule'],statesSpec:{default:{props:{},expectedOutcome:'visible'}}};
 assert.deepEqual(validateSynthesis(value,schema),value);
 assert.throws(()=>validateSynthesis({...value,extra:true},schema),/SYNTHESIS_INVALID/);
 assert.throws(()=>validateSynthesis({...value,statesSpec:{default:{props:{}}}},schema),/SYNTHESIS_INVALID/);
});
test('capture verification rejects falsified digest and viewport',()=>{
 const sha=x=>createHash('sha256').update(x).digest('hex');
 const png=(w,h)=>{const b=Buffer.alloc(24);Buffer.from('89504e470d0a1a0a','hex').copy(b);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);return b};
 const captures=[[1440,900],[390,844]].map(([width,height])=>{const b=png(width,height);return {width,height,png:b.toString('base64'),sha256:sha(b),sectionIds:['sec_0'],violations:[]}});
 const data={baseSourceSha:sha('source'),sectionsManifest:[{id:'sec_0'}],captures};
 assert.equal(verifyCapture(data,'source'),data);
 assert.throws(()=>verifyCapture(data,'changed'),/SOURCE_MISMATCH/);
 assert.throws(()=>verifyCapture({...data,captures:[{...captures[0],sha256:'a'.repeat(64)},captures[1]]},'source'),/CAPTURE_MISMATCH/);
});
