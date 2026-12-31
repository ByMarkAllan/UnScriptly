import { createHash } from "node:crypto";
import { Project, ScriptKind, ts } from "ts-morph";
import { format } from "prettier";
import { z } from "zod";

const MAX_SOURCE = 256_000;
const MAX_NODES = 20_000;
const MAX_PATCHES = 500;
const MAX_COPY = 10_000;
const hash = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const reserved = (name: string) => /^(?:data-section-id|data-ast-.*)$/i.test(name);
type Element = ts.JsxElement | ts.JsxSelfClosingElement;
type Root = Element | ts.JsxFragment;
type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
type Edit = { start: number; end: number; replacement: string };
export type AstErrorCode = "SOURCE_LIMIT" | "SYNTAX" | "ROOT" | "UNSUPPORTED_SECTION" | "PREVIEW_COLLISION" | "SPREAD" | "INVALID_ORDER" | "STALE_SOURCE" | "INVALID_PATCH" | "STALE_TARGET" | "CONFLICT" | "UNSAFE_OUTPUT";
export class AstEngineError extends Error {
  constructor(public readonly code: AstErrorCode, message: string) { super(message); this.name = "AstEngineError"; }
}
function fail(code: AstErrorCode, message: string): never { throw new AstEngineError(code, message); }
export const astPatchSchema = z.strictObject({
  targetId: z.string().regex(/^ast_[0-9]+_[0-9]+_(?:text|expr|prop)_[0-9]+$/),
  expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  value: z.string().max(MAX_COPY),
});
export const remixInputSchema = z.strictObject({
  baseSourceSha: z.string().regex(/^[a-f0-9]{64}$/),
  sectionOrder: z.array(z.string().regex(/^sec_[0-9]+$/)).max(MAX_NODES),
  astPatches: z.array(astPatchSchema).max(MAX_PATCHES),
});
export type AstPatch = z.infer<typeof astPatchSchema>;
export type RemixInput = z.infer<typeof remixInputSchema>;
export type PatchTarget = {
  id: string; elementId: string; kind: "jsxText" | "stringLiteral" | "copyProp" | "unionProp";
  value: string; fingerprint: string; prop?: string; allowedValues?: readonly string[];
};
export type SectionManifest = { id: string; tag: string; label: string; fingerprint: string; elements: readonly { id: string; tag: string; targets: readonly PatchTarget[] }[] };
export type Analysis = { baseSourceSha: string; sectionsManifest: readonly SectionManifest[]; sectionOrder: readonly string[] };
export type RemixResult = Analysis & { previewTsx: string; exportTsx: string };
type InternalTarget = PatchTarget & { start: number; end: number; wrapper: "expression" | "literal" };
type InternalElement = { id: string; tag: string; opening: Opening; targets: InternalTarget[] };
type InternalSection = { id: string; node: Element; elements: InternalElement[]; fingerprint: string; label: string };
type Parsed = { source: string; sf: ts.SourceFile; baseSourceSha: string; sections: InternalSection[] };

// This registry is owned by the server, not by arbitrary incoming patch requests.
const UNION_PROPS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = Object.freeze({
  Button: Object.freeze({ variant: Object.freeze(["default","primary","secondary","outline","ghost","destructive","link"]), size: Object.freeze(["default","sm","lg","icon"]) }),
  Badge: Object.freeze({ variant: Object.freeze(["default","secondary","outline","destructive"]) }),
  Alert: Object.freeze({ variant: Object.freeze(["default","destructive"]) }),
  Card: Object.freeze({ variant: Object.freeze(["default","outline","elevated"]) }),
});
const COPY_PROPS = new Set(["title","alt","placeholder","aria-label","label","description"]);
function parse(source: string): ts.SourceFile {
  if (typeof source !== "string" || !source.trim() || Buffer.byteLength(source,"utf8") > MAX_SOURCE) fail("SOURCE_LIMIT","Source is empty or exceeds the byte limit");
  // In-memory-only project. No resolution of user-controlled paths or execution.
  const project = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true, compilerOptions: { jsx: ts.JsxEmit.Preserve, noResolve: true, noLib: true } });
  const file = project.createSourceFile("Component.tsx", source, { scriptKind: ScriptKind.TSX });
  const diagnostics = project.getLanguageService().compilerObject.getSyntacticDiagnostics(file.getFilePath());
  if (diagnostics.length) fail("SYNTAX","TSX has syntax diagnostics");
  let count=0;
  const queue: ts.Node[]=[file.compilerNode];
  while(queue.length) {
    const n=queue.pop()!;
    if(++count>MAX_NODES) fail("SOURCE_LIMIT","TSX AST exceeds the node limit");
    ts.forEachChild(n,child=>{ queue.push(child); });
  }
  return file.compilerNode;
}
function unwrap(expr: ts.Expression): ts.Expression {
  while(ts.isParenthesizedExpression(expr)) expr=expr.expression;
  return expr;
}
function isElement(n: ts.Node): n is Element { return ts.isJsxElement(n)||ts.isJsxSelfClosingElement(n); }
function opening(n: Element): Opening { return ts.isJsxElement(n)?n.openingElement:n; }
function getTag(n: Element, sf: ts.SourceFile): string { return opening(n).tagName.getText(sf); }
function exportedDefault(n: ts.Node): boolean {
  const mods=ts.canHaveModifiers(n)?ts.getModifiers(n):undefined;
  return !!mods?.some(x=>x.kind===ts.SyntaxKind.DefaultKeyword)&&!!mods?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword);
}
function functionForDefault(sf: ts.SourceFile): ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction {
  const candidates=sf.statements.filter(s=>ts.isExportAssignment(s)&&!s.isExportEquals||ts.isFunctionDeclaration(s)&&exportedDefault(s));
  if(candidates.length!==1) fail("ROOT","Exactly one default-exported React component is required");
  const c=candidates[0]!;
  if(ts.isFunctionDeclaration(c)) return c;
  if(!ts.isExportAssignment(c)) fail("ROOT","Unsupported default export");
  const expr=unwrap(c.expression);
  if(ts.isArrowFunction(expr)||ts.isFunctionExpression(expr)) return expr;
  if(!ts.isIdentifier(expr)) fail("ROOT","Default export must resolve to a local function or arrow");
  const name=expr.text;
  const matches: (ts.FunctionDeclaration|ts.ArrowFunction|ts.FunctionExpression)[]=[];
  for(const s of sf.statements){
    if(ts.isFunctionDeclaration(s)&&s.name?.text===name) matches.push(s);
    if(ts.isVariableStatement(s)) for(const d of s.declarationList.declarations) {
      if(ts.isIdentifier(d.name)&&d.name.text===name&&d.initializer&&(s.declarationList.flags & ts.NodeFlags.Const)!==0){
        const init=unwrap(d.initializer);
        if(ts.isArrowFunction(init)||ts.isFunctionExpression(init)) matches.push(init);
      }
    }
  }
  if(matches.length!==1) fail("ROOT","Default component cannot be resolved unambiguously");
  return matches[0]!;
}
function rootFor(sf: ts.SourceFile): Root {
  const fn=functionForDefault(sf);
  if(fn.modifiers?.some(x=>x.kind===ts.SyntaxKind.AsyncKeyword)||("asteriskToken" in fn && fn.asteriskToken)) fail("ROOT","Async and generator components are unsupported");
  if(!fn.body) fail("ROOT","Default component has no body");
  let expr: ts.Expression;
  if(ts.isBlock(fn.body)){
    const returns: ts.ReturnStatement[]=[];
    const visit=(n: ts.Node)=>{ if(n!==fn.body&&ts.isFunctionLike(n)) return; if(ts.isReturnStatement(n)) returns.push(n); ts.forEachChild(n,visit); };
    visit(fn.body);
    const ret=returns[0];
    if(returns.length!==1||!ret?.expression||ret.parent!==fn.body) fail("ROOT","A single unconditional top-level JSX return is required");
    expr=unwrap(ret.expression);
  } else expr=unwrap(fn.body);
  if(isElement(expr)||ts.isJsxFragment(expr)) return expr;
  fail("ROOT","Default component must return JSX directly");
}
function assertNoUnsafeAttrs(sf: ts.SourceFile, allowReserved=false): void {
  // Spread props can hide or override marker attributes; fail closed.
  const visit=(n: ts.Node)=>{
    if(ts.isJsxSpreadAttribute(n)) fail("SPREAD","JSX spread props are unsupported by the strict preview/export contract");
    if(ts.isJsxAttribute(n)&&reserved(n.name.getText(sf))&&!allowReserved) fail("PREVIEW_COLLISION","Source already contains reserved preview attributes");
    ts.forEachChild(n,visit);
  };
  visit(sf);
}
function sectionNodes(root: Root, sf: ts.SourceFile): Element[] {
  if(isElement(root)&&["header","section","footer"].includes(getTag(root,sf))) return [root];
  if(ts.isJsxSelfClosingElement(root)) return [root];
  const elements: Element[]=[];
  for(const child of root.children){
    if(ts.isJsxText(child)&&!child.getText(sf).trim()) continue;
    if(isElement(child)) elements.push(child);
    else fail("UNSUPPORTED_SECTION","Root children must be explicit JSX elements separated only by whitespace");
  }
  if(!elements.length) fail("UNSUPPORTED_SECTION","No reorderable top-level sections");
  return elements;
}
function collectSection(node: Element,index: number,sf: ts.SourceFile,base: string): InternalSection {
  const id="sec_"+index;
  const elements: InternalElement[]=[];
  const visit=(n: ts.Node)=>{
    if(!isElement(n)) { if(ts.isJsxFragment(n)) for(const child of n.children) visit(child); return; }
    const op=opening(n), tag=getTag(n,sf);
    const el: InternalElement={id:"ast_"+index+"_"+elements.length,tag,opening:op,targets:[]};
    elements.push(el);
    function target(part: ts.Node,kind: PatchTarget["kind"],value: string,segment: "text"|"expr"|"prop",wrapper: InternalTarget["wrapper"],prop?: string,allowed?:readonly string[]) {
      const start=ts.isJsxText(part)?part.pos:part.getStart(sf),end=part.getEnd();
      const tid=el.id+"_"+segment+"_"+el.targets.length;
      el.targets.push({id:tid,elementId:el.id,kind,value,start,end,wrapper,
        fingerprint:hash(base+"\0"+tid+"\0"+kind+"\0"+sf.text.slice(start,end)),
        ...(prop===undefined?{}:{prop}),...(allowed===undefined?{}:{allowedValues:[...allowed]})});
    }
    const seen=new Set<string>();
    for(const attr of op.attributes.properties) {
      if(!ts.isJsxAttribute(attr)) continue;
      const prop=attr.name.getText(sf);
      if(seen.has(prop)) fail("UNSUPPORTED_SECTION","Duplicate JSX attributes are ambiguous");
      seen.add(prop);
      const init=attr.initializer;
      if(!init) continue;
      const literal=ts.isStringLiteral(init)?init:ts.isJsxExpression(init)&&init.expression&&ts.isStringLiteral(init.expression)?init.expression:undefined;
      if(!literal) continue;
      const union=Object.hasOwn(UNION_PROPS,tag)&&Object.hasOwn(UNION_PROPS[tag]!,prop)?UNION_PROPS[tag]![prop]:undefined;
      if(union&&union.includes(literal.text)) target(init,"unionProp",literal.text,"prop","expression",prop,union);
      else if(COPY_PROPS.has(prop)) target(init,"copyProp",literal.text,"prop","expression",prop);
    }
    if(ts.isJsxElement(n)){
      for(const child of n.children){
        if(ts.isJsxText(child)&&child.getText(sf).trim()) target(child,"jsxText",child.getText(sf).trim(),"text","expression");
        else if(ts.isJsxExpression(child)&&child.expression&&ts.isStringLiteral(child.expression)) target(child.expression,"stringLiteral",child.expression.text,"expr","literal");
        else if(isElement(child)||ts.isJsxFragment(child)) visit(child);
        // Conditional/map/function-produced JSX is opaque; no ambiguous preview IDs.
      }
    }
  };
  visit(node);
  const tag=getTag(node,sf);
  const text=elements.flatMap(el=>el.targets).find(t=>t.kind==="jsxText"||t.kind==="stringLiteral")?.value;
  return {id,node,elements,fingerprint:hash(base+"\0"+id+"\0"+node.getText(sf)),label:text?.slice(0,100)||tag};
}
function analyze(source: string): Parsed {
  const sf=parse(source);
  assertNoUnsafeAttrs(sf);
  const baseSourceSha=hash(source);
  const sections=sectionNodes(rootFor(sf),sf).map((n,i)=>collectSection(n,i,sf,baseSourceSha));
  return {source,sf,baseSourceSha,sections};
}
function safeManifest(p: Parsed, order=p.sections.map(s=>s.id), values=new Map<string,string>()): Analysis {
  const sectionsManifest=order.map(id=>{
    const s=p.sections.find(v=>v.id===id)!;
    const elements=s.elements.map(el=>({id:el.id,tag:el.tag,targets:el.targets.map(({start,end,wrapper,...target})=>({...target,value:values.get(target.id)??target.value}))}));
    const currentLabel=elements.flatMap(el=>el.targets).find(t=>t.kind==="jsxText"||t.kind==="stringLiteral")?.value;
    return {id:s.id,tag:getTag(s.node,p.sf),label:currentLabel?.slice(0,100)||getTag(s.node,p.sf),fingerprint:s.fingerprint,elements};
  });
  return {baseSourceSha:p.baseSourceSha,sectionsManifest,sectionOrder:[...order]};
}
export function detectSections(tsx: string): Analysis { return safeManifest(analyze(tsx)); }
function validateOrder(p: Parsed, order: readonly string[]): void {
  const keys=new Set(p.sections.map(s=>s.id));
  if(!Array.isArray(order)||order.length!==keys.size||new Set(order).size!==order.length||order.some(id=>!keys.has(id))) fail("INVALID_ORDER","Section order must be a full permutation of the immutable base IDs");
}
function splice(source:string,edits:readonly Edit[]):string {
  const sorted=[...edits].sort((a,b)=>b.start-a.start||b.end-a.end);
  let boundary=source.length, out=source;
  for(const edit of sorted){
    if(edit.start<0||edit.end<edit.start||edit.end>boundary) fail("CONFLICT","Overlapping or invalid AST edits");
    out=out.slice(0,edit.start)+edit.replacement+out.slice(edit.end);
    boundary=edit.start;
  }
  return out;
}
function patchEdits(p: Parsed, raw: readonly AstPatch[]):Edit[] {
  const input=z.array(astPatchSchema).max(MAX_PATCHES).safeParse(raw);
  if(!input.success) fail("INVALID_PATCH","Invalid AST patch contract");
  const targets=new Map(p.sections.flatMap(s=>s.elements.flatMap(e=>e.targets)).map(t=>[t.id,t]));
  const seen=new Set<string>();
  return input.data.map(patch=>{
    if(seen.has(patch.targetId)) fail("CONFLICT","A target may be patched only once per remix");
    seen.add(patch.targetId);
    const t=targets.get(patch.targetId);
    if(!t||t.fingerprint!==patch.expectedFingerprint) fail("STALE_TARGET","Patch target is missing or does not match its base fingerprint");
    if(t.kind==="unionProp"&&!t.allowedValues?.includes(patch.value)) fail("INVALID_PATCH","Union value is not approved by the server registry");
    // JSON string literals escape JSX delimiters, quotes, slash and line-break syntax.
    const literal=JSON.stringify(patch.value);
    return {start:t.start,end:t.end,replacement:t.wrapper==="expression"?"{"+literal+"}":literal};
  });
}
function previewEdits(p: Parsed): Edit[] {
  return p.sections.flatMap(s=>s.elements.map((el,i)=>{
    // Insert immediately after tag name, before attributes and generic type arguments.
    // Type arguments, when present, must remain immediately after the tag name.
    const args=el.opening.typeArguments;
    const start=args?.length?el.opening.attributes.pos:el.opening.tagName.end;
    return {start,end:start,replacement:(i===0?' data-section-id="'+s.id+'"':"")+' data-ast-id="'+el.id+'"'};
  }));
}
function render(p: Parsed, order:readonly string[], edits:readonly Edit[]):string {
  validateOrder(p,order);
  const contents=new Map<string,string>();
  for(const s of p.sections){
    const start=s.node.getStart(p.sf),end=s.node.getEnd();
    const inside=edits.filter(e=>e.start>=start&&e.end<=end).map(e=>({...e,start:e.start-start,end:e.end-start}));
    contents.set(s.id,splice(p.source.slice(start,end),inside));
  }
  // Each replacement range is an actual top-level JSX AST node; the output
  // physically changes JSX source order, not CSS order. Preserve separators.
  const out=splice(p.source,p.sections.map((s,i)=>({start:s.node.getStart(p.sf),end:s.node.getEnd(),replacement:contents.get(order[i]!)!})));
  parse(out); // Reject malformed mutations before exposing any output.
  return out;
}
export function injectPreviewAttrs(tsx:string):string { const p=analyze(tsx);return render(p,p.sections.map(s=>s.id),previewEdits(p)); }
export function reorderSections(tsx:string,sectionOrder:readonly string[]):string { const p=analyze(tsx);return render(p,sectionOrder,[]); }
export function applyAstPatches(tsx:string,patches:readonly AstPatch[]):string { const p=analyze(tsx);return render(p,p.sections.map(s=>s.id),patchEdits(p,patches)); }
export function assertExportClean(tsx:string):void { assertNoUnsafeAttrs(parse(tsx)); }
export async function stripPreviewAttrs(tsx:string):Promise<string> {
  const sf=parse(tsx);
  assertNoUnsafeAttrs(sf,true);
  const edits:Edit[]=[];
  const visit=(n:ts.Node)=>{
    if(ts.isJsxAttribute(n)&&reserved(n.name.getText(sf))) edits.push({start:n.getStart(sf),end:n.end,replacement:""});
    ts.forEachChild(n,visit);
  };
  visit(sf);
  const stripped=splice(tsx,edits);
  const result=await format(stripped,{parser:"typescript",semi:true,singleQuote:false,tabWidth:2,printWidth:100,endOfLine:"lf",trailingComma:"all"});
  assertExportClean(result);
  return result;
}
// Always replay from immutable source, never derive identities from the reordered output.
export async function buildRemix(tsx:string,raw:RemixInput):Promise<RemixResult> {
  const input=remixInputSchema.safeParse(raw);
  if(!input.success) fail("INVALID_PATCH","Invalid remix contract");
  const p=analyze(tsx);
  if(input.data.baseSourceSha!==p.baseSourceSha) fail("STALE_SOURCE","Remix base source SHA does not match");
  const order=input.data.sectionOrder;
  validateOrder(p,order);
  const patches=patchEdits(p,input.data.astPatches);
  const previewTsx=render(p,order,[...patches,...previewEdits(p)]);
  const exportTsx=await stripPreviewAttrs(render(p,order,patches));
  return {...safeManifest(p,order,new Map(input.data.astPatches.map(patch=>[patch.targetId,patch.value]))),previewTsx,exportTsx};
}
