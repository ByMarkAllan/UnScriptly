import {test} from "node:test";
import assert from "node:assert/strict";
import { detectSections, injectPreviewAttrs, reorderSections, applyAstPatches, stripPreviewAttrs, assertExportClean, buildRemix, AstEngineError } from "../dist/index.js";
const base = `import {Button} from "./ui";
export default function Landing() {
 return <main className="min-h-screen">
   <header><h1>Welcome</h1><Button variant="primary" size="lg" title="Start">Try now</Button></header>
   <section id="features"><p>{"Fast"}</p><img alt="A preview" src="/example.png"/></section>
   <footer><a href="/legal">Legal</a></footer>
 </main>;
}`;
const ids=["sec_0","sec_1","sec_2"];
const error=(code)=>e=>e instanceof AstEngineError&&e.code===code;
const allTargets=(analysis)=>analysis.sectionsManifest.flatMap(s=>s.elements.flatMap(e=>e.targets));
const patch=(target,value)=>({targetId:target.id,expectedFingerprint:target.fingerprint,value});
const byValue=(a,v)=>allTargets(a).find(t=>t.value===v);

test("AST-01/02 root detection, defaults, fragments and explicit root",()=>{
  const result=detectSections(base);
  assert.deepEqual(result.sectionOrder,ids);
  assert.deepEqual(result.sectionsManifest.map(s=>s.tag),["header","section","footer"]);
  assert.deepEqual(detectSections("const Page=()=> <><header/><section/><footer/></>; export default Page").sectionOrder,ids);
  assert.deepEqual(detectSections("export default () => <section><div>Hi</div></section>").sectionOrder,["sec_0"]);
  assert.deepEqual(detectSections("export default function(){ return <main><Hero/><Features/><Footer/></main> }").sectionOrder,ids);
  assert.throws(()=>detectSections("export default ()=> <main><section></main>"),error("SYNTAX"));
  assert.throws(()=>detectSections("export function A(){return <main/>}"),error("ROOT"));
  assert.throws(()=>detectSections("export default ()=> condition?<section/>:<footer/>"),error("ROOT"));
  assert.throws(()=>detectSections("export default function(){if(x)return <main/>; return <main/>}"),error("ROOT"));
  assert.throws(()=>detectSections("export default ()=> <main>{items.map(x=><section/>)}</main>"),error("UNSUPPORTED_SECTION"));
  assert.throws(()=>detectSections("export default ()=> <main>Text<section/></main>"),error("UNSUPPORTED_SECTION"));
  assert.throws(()=>detectSections("export default ()=> <main><section/>{/* note */}<footer/></main>"),error("UNSUPPORTED_SECTION"));
});
test("AST-03/04 stable fingerprint and unique element/target identities",()=>{
  const a=detectSections(base), b=detectSections(base);
  assert.deepEqual(a,b);
  assert.equal(a.baseSourceSha.length,64);
  const es=a.sectionsManifest.flatMap(s=>s.elements);
  assert.equal(new Set(es.map(e=>e.id)).size,es.length);
  const ts=allTargets(a);
  assert.equal(new Set(ts.map(t=>t.id)).size,ts.length);
  assert.ok(ts.every(t=>t.fingerprint.length===64));
  assert.ok(!ts.some(t=>t.value==="/legal"||t.value==="min-h-screen"||t.value==="/example.png"));
  assert.ok(byValue(a,"Welcome"));
  assert.notEqual(detectSections(base+"\n").baseSourceSha,a.baseSourceSha);
});
test("AST-05 markers are ephemeral and associated with the right original node",()=>{
  const preview=injectPreviewAttrs(base);
  assert.match(preview,/<header data-section-id="sec_0" data-ast-id="ast_0_0"/);
  assert.match(preview,/<section data-section-id="sec_1" data-ast-id="ast_1_0"/);
  assert.match(preview,/<h1 data-ast-id="ast_0_1"/);
  assert.equal((preview.match(/data-section-id=/g)||[]).length,3);
  assert.equal((preview.match(/data-ast-id=/g)||[]).length,detectSections(base).sectionsManifest.flatMap(s=>s.elements).length);
  assert.equal(injectPreviewAttrs(base),preview);
  assert.throws(()=>injectPreviewAttrs(preview),error("PREVIEW_COLLISION"));
  assert.throws(()=>injectPreviewAttrs("export default ()=> <main><section {...props}/></main>"),error("SPREAD"));
  const generic=injectPreviewAttrs("export default ()=> <main><Widget<string> title=\"Text\"/></main>");
  assert.match(generic,/<Widget<string> data-section-id=/);
});
test("AST-06 physical reorder and permutation validation",()=>{
  const out=reorderSections(base,["sec_2","sec_0","sec_1"]);
  assert.ok(out.indexOf("<footer>")<out.indexOf("<header>"));
  assert.ok(out.indexOf("<header>")<out.indexOf("<section"));
  assert.equal(reorderSections(base,ids),base);
  for(const order of [["sec_0","sec_0","sec_2"],["sec_2","sec_0"],["sec_2","sec_0","sec_9"]]) assert.throws(()=>reorderSections(base,order),error("INVALID_ORDER"));
  assert.match(out,/className="min-h-screen"/);
});
test("AST-07 copy and string-literal patches are safe literal expressions",()=>{
  const a=detectSections(base);
  const injection='"}<script>{globalThis.alert(1)}</script>\n&';
  const out=applyAstPatches(base,[patch(byValue(a,"Welcome"),injection),patch(byValue(a,"Fast"),"Faster"),patch(byValue(a,"A preview"),'A "new" preview')]);
  assert.ok(out.includes(JSON.stringify(injection)));
  assert.ok(out.includes('{"Faster"}'));
  assert.ok(out.includes('alt={' + JSON.stringify('A "new" preview') + '}'));
  assert.ok(out.includes('href="/legal"'));
  assertExportClean(out);
});
test("AST-08 approved union values only, never arbitrary attributes",()=>{
  const a=detectSections(base), variant=byValue(a,"primary"), size=byValue(a,"lg");
  assert.equal(variant.kind,"unionProp");
  assert.ok(variant.allowedValues.includes("outline"));
  const out=applyAstPatches(base,[patch(variant,"outline"),patch(size,"sm")]);
  assert.match(out,/variant=\{"outline"\}/);assert.match(out,/size=\{"sm"\}/);
  assert.throws(()=>applyAstPatches(base,[patch(variant,"hacked")]),error("INVALID_PATCH"));
  const custom=detectSections("export default ()=> <main><Widget variant=\"primary\" style=\"x\" /></main>");
  assert.equal(allTargets(custom).length,0);
});
test("AST-09 stale, duplicate, unknown and forged patch targets rejected",async()=>{
  const a=detectSections(base), target=byValue(a,"Welcome");
  assert.throws(()=>applyAstPatches(base,[patch(target,"a"),patch(target,"b")]),error("CONFLICT"));
  assert.throws(()=>applyAstPatches(base+"\n",[patch(target,"a")]),error("STALE_TARGET"));
  assert.throws(()=>applyAstPatches(base,[{...patch(target,"a"),targetId:"ast_50_0_text_0"}]),error("STALE_TARGET"));
  assert.throws(()=>applyAstPatches(base,[{...patch(target,"a"),unexpected:true}]),error("INVALID_PATCH"));
  await assert.rejects(buildRemix(base,{baseSourceSha:"a".repeat(64),sectionOrder:ids,astPatches:[]}),error("STALE_SOURCE"));
});
test("AST-10/11 all structural preview attrs removed and output formatted",async()=>{
  const preview=injectPreviewAttrs(base);
  const clean=await stripPreviewAttrs(preview);
  assertExportClean(clean);
  assert.equal(clean,await stripPreviewAttrs(clean));
  assert.equal(clean,await stripPreviewAttrs(base));
  const tricky='const note = "data-ast-id"; export default ()=> <main><section DATA-AST-x="a" data-section-id="b"><span data-ast-foo={"c"}>Text</span></section></main>';
  const output=await stripPreviewAttrs(tricky);
  assert.ok(output.includes('"data-ast-id"'));
  assert.ok(!/DATA-AST-x=|data-section-id=|data-ast-foo=/.test(output));
  assert.throws(()=>assertExportClean(tricky),error("PREVIEW_COLLISION"));
  await assert.rejects(stripPreviewAttrs("export default ()=> <main><section {...props}/></main>"),error("SPREAD"));
});
test("AST-12 integrated replay preserves IDs across reorder and patches, repeatable clean export",async()=>{
  const a=detectSections(base);
  const request={baseSourceSha:a.baseSourceSha,sectionOrder:["sec_2","sec_0","sec_1"],astPatches:[patch(byValue(a,"Welcome"),"Hello"),patch(byValue(a,"primary"),"outline")]};
  const result=await buildRemix(base,request);
  assert.deepEqual(result.sectionOrder,request.sectionOrder);
  assert.deepEqual(result.sectionsManifest.map(s=>s.id),request.sectionOrder);
  assert.equal(byValue(result,"Hello").fingerprint,byValue(a,"Welcome").fingerprint);
  assert.ok(byValue(result,"outline"));
  assert.match(result.previewTsx,/<footer data-section-id="sec_2" data-ast-id="ast_2_0"/);
  assert.match(result.previewTsx,/<header data-section-id="sec_0" data-ast-id="ast_0_0"/);
  assert.ok(result.exportTsx.indexOf("<footer>")<result.exportTsx.indexOf("<header>"));
  assert.ok(result.exportTsx.includes("Hello"));
  assert.ok(result.exportTsx.includes("outline"));
  assertExportClean(result.exportTsx);
  assert.equal(await stripPreviewAttrs(result.previewTsx),result.exportTsx);
  assert.deepEqual(await buildRemix(base,request),result);
  assert.throws(()=>detectSections(result.previewTsx),error("PREVIEW_COLLISION"));
});
test("nested conditional or map nodes remain opaque and are not editable",()=>{
  const source="export default ()=> <main><section><h2>Static</h2>{items.map(x=><p key={x}>{x}</p>)}{flag&&<strong>Dynamic</strong>}</section></main>";
  const a=detectSections(source);
  assert.deepEqual(a.sectionsManifest[0].elements.map(x=>x.tag),["section","h2"]);
  const out=injectPreviewAttrs(source);
  assert.match(out,/<p key=\{x\}/);
  assert.ok(!out.includes("<strong data-ast-"));
});
test("source limits, duplicate JSX props and reserved attrs fail closed",()=>{
  assert.throws(()=>detectSections("x".repeat(256_001)),error("SOURCE_LIMIT"));
  assert.throws(()=>detectSections("export default ()=> <main><section title=\"a\" title=\"b\"/></main>"),error("UNSUPPORTED_SECTION"));
  assert.throws(()=>detectSections("export default ()=> <main><section data-ast-hack=\"yes\"/></main>"),error("PREVIEW_COLLISION"));
});
