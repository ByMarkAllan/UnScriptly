// Runs ONLY inside the network-disabled disposable container. Never on web or worker host.
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {build} from "esbuild";
import {chromium} from "playwright";
import {detectSections,injectPreviewAttrs} from "@unscriptly/ast-engine";
import {validateImports,allowedImports} from "./policy.js";
import {sandboxResult} from "./contracts.js";
const require=createRequire(import.meta.url);
const sha=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
export async function capture(source:string){
 const dependencies=validateImports(source);
 const info=detectSections(source),preview=injectPreviewAttrs(source);
 const dir=await mkdtemp(join(tmpdir(),"ingest-"));
 try{
  await writeFile(join(dir,"Component.tsx"),preview);
  await writeFile(join(dir,"entry.tsx"),'import React from "react";import {createRoot} from "react-dom/client";import Component from "./Component";createRoot(document.getElementById("root")!).render(<Component/>);');
  const nodePath=resolve(process.cwd(),"node_modules");
  const bundled=await build({absWorkingDir:dir,entryPoints:["entry.tsx"],bundle:true,write:false,platform:"browser",format:"iife",jsx:"automatic",nodePaths:[nodePath],logLevel:"silent",plugins:[{name:"user-import-boundary",setup(b){b.onResolve({filter:/.*/},args=>{if(args.importer===join(dir,"Component.tsx")&&!allowedImports.has(args.path))return {errors:[{text:"IMPORT_DENIED"}]};return undefined})}}]});
  const js=bundled.outputFiles[0]?.text;if(!js||js.length>8_000_000)throw new Error("BUNDLE_LIMIT");
  const cli=resolve(nodePath,".bin/tailwindcss");
  // Resolve the trusted Tailwind package from the sandbox install only.
  await writeFile(join(dir,"input.css"),'@import "'+resolve(nodePath,"tailwindcss/index.css")+'" source(none);\n@source "./Component.tsx";');
  execFileSync(cli,["-i",join(dir,"input.css"),"-o",join(dir,"output.css"),"--minify"],{cwd:dir,timeout:25000,stdio:"ignore"});
  const css=await readFile(join(dir,"output.css"),"utf8");
  const browser=await chromium.launch({headless:true,args:["--disable-dev-shm-usage"],timeout:20000});
  try{
   const captures=[];const colors=new Set<string>(),fonts=new Set<string>(),spacing=new Set<string>();
   for(const [width,height] of [[1440,900],[390,844]] as const){
    const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:"block",acceptDownloads:false});
    await ctx.route("**/*",r=>r.abort());const page=await ctx.newPage();const errors:string[]=[];page.on("pageerror",()=>errors.push("RENDER_ERROR"));
    try{
     // Use trusted HTML and addScriptTag content, not untrusted interpolation into HTML.
     await page.setContent('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>UnScriptly preview</title></head><body><div id="root"></div></body></html>');
     await page.addStyleTag({content:css});await page.addScriptTag({content:js});
     await page.locator("[data-section-id]").first().waitFor({state:"attached",timeout:10000});
     await page.evaluate(()=>document.fonts.ready);
     const ids=await page.locator("[data-section-id]").evaluateAll(els=>els.map(e=>e.getAttribute("data-section-id")));
     const actual=ids.filter((x):x is string=>typeof x==="string");
     if(JSON.stringify(actual)!==JSON.stringify(info.sectionOrder)||errors.length)throw new Error("MARKER_OR_RENDER_FAILURE");
     const astIds=await page.locator("[data-ast-id]").evaluateAll(els=>els.map(e=>e.getAttribute("data-ast-id")));
     const expected=info.sectionsManifest.flatMap(s=>s.elements.map(e=>e.id));
     if(astIds.length!==expected.length||new Set(astIds).size!==expected.length||expected.some(id=>!astIds.includes(id)))throw new Error("MARKER_OR_RENDER_FAILURE");
     await page.addScriptTag({path:require.resolve("axe-core/axe.min.js")});
     const audit=await page.evaluate(async()=>{const result=await (window as unknown as {axe:{run:()=>Promise<{violations:{id:string,impact:string|null,nodes:unknown[]}[]}>}}).axe.run();return result.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length}))});
     const tokens=await page.locator("[data-ast-id]").evaluateAll(els=>els.slice(0,500).map(e=>{const s=getComputedStyle(e);return {colors:[s.color,s.backgroundColor],fonts:[s.fontFamily,s.fontSize],spacing:[s.padding,s.margin,s.gap]}}));
     for(const t of tokens){t.colors.forEach(v=>colors.add(v));t.fonts.forEach(v=>fonts.add(v));t.spacing.forEach(v=>spacing.add(v))}
     const png=await page.screenshot({type:"png",animations:"disabled",timeout:15000});
     captures.push({width,height,png:png.toString("base64"),sha256:sha(png),violations:audit,sectionIds:actual});
    }finally{await ctx.close()}
   }
   return sandboxResult.parse({baseSourceSha:info.baseSourceSha,sectionsManifest:info.sectionsManifest,dependencies,tokens:{colors:[...colors].sort().slice(0,100),fonts:[...fonts].sort().slice(0,100),spacing:[...spacing].sort().slice(0,100)},captures});
  }finally{await browser.close()}
 }finally{await rm(dir,{recursive:true,force:true})}
}
if(process.argv[1]?.endsWith("/sandbox.js")){
 try{const chunks:Buffer[]=[];let length=0;for await(const chunk of process.stdin){const b=Buffer.from(chunk);length+=b.length;if(length>1_100_000)throw new Error("SOURCE_LIMIT");chunks.push(b)}const input=JSON.parse(Buffer.concat(chunks).toString("utf8"));if(typeof input.source!=="string"||Buffer.byteLength(input.source)>256000)throw new Error("SOURCE_LIMIT");process.stdout.write(JSON.stringify(await capture(input.source)));}
 catch{process.stderr.write("SANDBOX_REJECTED\n");process.exitCode=1}
}
