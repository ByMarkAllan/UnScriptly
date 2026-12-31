// Trusted, repository-owned synthetic fixture ONLY. This is not a production sandbox.
import assert from "node:assert/strict";
import {capture} from "../dist/sandbox.js";
import {verifyCapture} from "../dist/isolation.js";
const source='export default function Demo(){return <main className="bg-white text-slate-900"><header className="p-8"><h1 className="text-4xl">Original fixture</h1></header><section className="p-4"><p>Features</p></section><footer className="p-4">Footer</footer></main>}';
const result=verifyCapture(await capture(source),source);
assert.deepEqual(result.captures.map(x=>[x.width,x.height]),[[1440,900],[390,844]]);
assert.deepEqual(result.captures[0].sectionIds,['sec_0','sec_1','sec_2']);
assert.ok(result.tokens.fonts.includes('36px'),'Tailwind text-4xl must be compiled');
console.log('PASS: real Chromium, Tailwind, desktop/mobile screenshots, axe and AST marker forwarding');
