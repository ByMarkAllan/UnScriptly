import {ingestRequestSchema} from "@unscriptly/schemas";
import {z} from "zod";
import {database,env,persistSource,synthesize,storeEvidence} from "./providers.js";
import {runSandbox} from "./isolation.js";
const jobSchema=z.object({id:z.uuid(),org_id:z.uuid(),actor_id:z.uuid(),lease_id:z.uuid(),request:z.unknown(),attempts:z.number().int()});
const retryable=new Set(["GITHUB_UNAVAILABLE","SYNTHESIS_UNAVAILABLE","STORAGE_UNAVAILABLE","SANDBOX_UNAVAILABLE","SANDBOX_TIMEOUT"]);
const known=new Set([...retryable,"SANDBOX_REJECTED","CAPTURE_INVALID","SYNTHESIS_INVALID","SYNTHESIS_LIMIT","STORAGE_INTEGRITY","GITHUB_SOURCE_CONFLICT","GITHUB_VAULT_NOT_PRIVATE","PROVIDER_NOT_CONFIGURED","SANDBOX_IMAGE_REQUIRED","SANDBOX_OUTPUT_LIMIT"]);
export async function workOnce(db=database()){
 const claim=await db.rpc("claim_ingest");if(claim.error)throw new Error("QUEUE_UNAVAILABLE");if(!claim.data?.length)return false;
 const j=jobSchema.parse(claim.data[0]);
 try{
  const input=ingestRequestSchema.parse(j.request);
  const cap=await runSandbox(input.sourceTsx,env("INGEST_SANDBOX_IMAGE"));
  const prompts=await synthesize(input,cap);
  const git=await persistSource(j.id,input.sourceTsx);
  const evidence=await storeEvidence(db,j.id,j.lease_id,cap,prompts,git);
  const r=await db.rpc("finish_ingest",{p_job:j.id,p_lease:j.lease_id,p_repo:git.repo,p_commit:git.commit,p_hash:evidence.hash,p_sections:cap.sectionsManifest,p_tokens:cap.tokens,p_prompts:prompts,p_capture:evidence.manifest,p_path:evidence.path});
  if(r.error)throw new Error("FINALIZE_FAILED");
 }catch(error){
  const message=error instanceof Error?error.message:"";
  const code=known.has(message)?message:"INGEST_FAILED";
  const r=await db.rpc("fail_ingest",{p_job:j.id,p_lease:j.lease_id,p_retry:retryable.has(code),p_code:code});
  if(r.error)throw new Error("QUEUE_UNAVAILABLE");
 }
 return true;
}
async function main(){const db=database();let stop=false;process.on("SIGTERM",()=>{stop=true});process.on("SIGINT",()=>{stop=true});
 while(!stop){try{if(!await workOnce(db))await new Promise(r=>setTimeout(r,2000))}catch{process.stderr.write("INGEST_QUEUE_UNAVAILABLE\n");await new Promise(r=>setTimeout(r,5000))}}
}
if(process.argv[1]?.endsWith("/worker.js"))main().catch(()=>{process.stderr.write("WORKER_START_FAILED\n");process.exitCode=1});
