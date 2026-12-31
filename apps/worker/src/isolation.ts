import {spawn} from "node:child_process";
import {randomUUID,createHash} from "node:crypto";
import {sandboxResult,type CaptureResult} from "./contracts.js";
export function sandboxArgs(image:string,name:string){
 if(!/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(image))throw new Error("SANDBOX_IMAGE_REQUIRED");
 return ["run","--rm","--pull=never","--name",name,"--runtime=runsc","--network=none","--read-only","--cap-drop=ALL","--security-opt=no-new-privileges","--pids-limit=256","--memory=1536m","--cpus=1.5","--tmpfs=/tmp:rw,nosuid,nodev,size=512m","--user=1000:1000","-i",image];
}
export function verifyCapture(result:CaptureResult,source:string){
 const digest=createHash("sha256").update(source).digest("hex");if(result.baseSourceSha!==digest)throw new Error("SOURCE_MISMATCH");
 const expected=result.sectionsManifest.map(s=>s.id);
 if(new Set(expected).size!==expected.length)throw new Error("CAPTURE_MISMATCH");
 for(const [i,screen] of result.captures.entries()){
  const bytes=Buffer.from(screen.png,"base64");if(bytes.length<24||bytes.length>4_500_000||bytes.subarray(0,8).toString("hex")!=="89504e470d0a1a0a"||bytes.readUInt32BE(16)!==screen.width||bytes.readUInt32BE(20)!==screen.height||screen.width!==[1440,390][i]||screen.height!==[900,844][i]||JSON.stringify(screen.sectionIds)!==JSON.stringify(expected)||createHash("sha256").update(bytes).digest("hex")!==screen.sha256)throw new Error("CAPTURE_MISMATCH");
 }
 return result;
}
export async function runSandbox(source:string,image:string):Promise<CaptureResult>{
 const name="unscriptly-"+randomUUID(),args=sandboxArgs(image,name);
 return new Promise((resolve,reject)=>{
  const child=spawn("docker",args,{stdio:["pipe","pipe","ignore"],env:{PATH:process.env.PATH??"/usr/bin:/bin",HOME:"/tmp"}});
  let size=0,done=false;const chunks:Buffer[]=[];
  const finish=(error?:Error,value?:CaptureResult)=>{if(done)return;done=true;clearTimeout(timer);if(error){child.kill("SIGKILL");const cleanup=spawn("docker",["rm","-f",name],{stdio:"ignore",env:{PATH:process.env.PATH??"/usr/bin:/bin",HOME:"/tmp"}});cleanup.on("error",()=>{});reject(error)}else resolve(value!)};
  const timer=setTimeout(()=>finish(new Error("SANDBOX_TIMEOUT")),120000);
  child.on("error",()=>finish(new Error("SANDBOX_UNAVAILABLE")));child.stdin.on("error",()=>{});
  child.stdout.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>15_000_000)finish(new Error("SANDBOX_OUTPUT_LIMIT"));else chunks.push(chunk)});
  child.on("close",code=>{if(done)return;if(code!==0)return finish(new Error("SANDBOX_REJECTED"));try{finish(undefined,verifyCapture(sandboxResult.parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))),source))}catch{finish(new Error("CAPTURE_INVALID"))}});
  child.stdin.end(JSON.stringify({source}));
 });
}
