import {createClient} from "@supabase/supabase-js";
import {z} from "zod";
import {createHash} from "node:crypto";
import {ingestRequestSchema,idempotencyKey,publishRequestSchema} from "@unscriptly/schemas";
class HttpError extends Error{constructor(readonly status:number,readonly code:string){super(code)}}
function env(name:string){const value=process.env[name];if(!value)throw new HttpError(503,"NOT_CONFIGURED");return value}
const uuid=z.uuid();
export async function boundedJson(req:Request,limit=1_100_000):Promise<unknown>{
 if(!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))throw new HttpError(415,"CONTENT_TYPE");
 const reader=req.body?.getReader();if(!reader)throw new HttpError(400,"INVALID_BODY");
 const chunks:Uint8Array[]=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>limit){await reader.cancel();throw new HttpError(413,"BODY_LIMIT")}chunks.push(value)}}finally{reader.releaseLock()}
 try{return JSON.parse(Buffer.concat(chunks).toString("utf8"))}catch{throw new HttpError(400,"INVALID_JSON")}
}
async function context(req:Request){
 const token=req.headers.get("authorization")?.match(/^Bearer ([^ ]+)$/i)?.[1];
 if(!token)throw new HttpError(401,"AUTH_REQUIRED");
 const org=uuid.safeParse(req.headers.get("x-org-id"));if(!org.success)throw new HttpError(400,"ORG_REQUIRED");
 const url=env("SUPABASE_URL"),auth=createClient(url,env("SUPABASE_PUBLISHABLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await auth.auth.getUser(token);if(error||!data.user||data.user.is_anonymous)throw new HttpError(401,"AUTH_REQUIRED");
 const db=createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:allowed,error:authError}=await db.rpc("catalog_actor",{p_org:org.data,p_actor:data.user.id});
 if(authError)throw new HttpError(503,"AUTH_UNAVAILABLE");if(!allowed)throw new HttpError(403,"FORBIDDEN");
 return {db,org:org.data,actor:data.user.id};
}
function dbError(error:{message:string}|null){if(!error)return;const code=error.message;
 if(code==="FORBIDDEN")throw new HttpError(403,code);
 if(code==="NOT_FOUND")throw new HttpError(404,code);
 if(["IDEMPOTENCY_CONFLICT","REVIEW_REQUIRED","DRAFT_REQUIRED","UNVERIFIED_VERSION"].includes(code))throw new HttpError(409,code);
 throw new HttpError(503,"DATABASE_ERROR");
}
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function handle(fn:()=>Promise<Response>){try{return await fn()}catch(e){return e instanceof HttpError?json({error:e.code},e.status):json({error:"INTERNAL_ERROR"},500)}}
export async function enqueue(req:Request){return handle(async()=>{
 const {db,org,actor}=await context(req);
 if(req.headers.get("x-design-data-attestation")!=="approved-synthetic-only")throw new HttpError(400,"DESIGN_DATA_ATTESTATION_REQUIRED");
 const parsed=ingestRequestSchema.safeParse(await boundedJson(req));if(!parsed.success)throw new HttpError(400,"INVALID_REQUEST");
 const key=idempotencyKey.safeParse(req.headers.get("idempotency-key"));if(!key.success)throw new HttpError(400,"IDEMPOTENCY_KEY_REQUIRED");
 const data=parsed.data;
 const digest=createHash("sha256").update(JSON.stringify(data)).digest("hex");
 const r=await db.rpc("enqueue_ingest",{p_org:org,p_actor:actor,p_key:key.data,p_hash:digest,p_request:data});dbError(r.error);
 return json({jobId:r.data},202);
})}
export async function status(req:Request,id:string){return handle(async()=>{
 const {db,org}=await context(req);if(!uuid.safeParse(id).success)throw new HttpError(400,"INVALID_ID");
 const r=await db.from("ingest_jobs").select("id,status,attempts,listing_id,error_code,created_at,updated_at").eq("org_id",org).eq("id",id).maybeSingle();dbError(r.error);
 if(!r.data)throw new HttpError(404,"NOT_FOUND");return json(r.data);
})}
export async function transition(req:Request,id:string,publish:boolean){return handle(async()=>{
 const {db,org,actor}=await context(req);if(!uuid.safeParse(id).success)throw new HttpError(400,"INVALID_ID");
 const input=publishRequestSchema.safeParse(await boundedJson(req,4096));if(!input.success)throw new HttpError(400,"INVALID_REQUEST");
 const r=await db.rpc("review_ingest",{p_org:org,p_actor:actor,p_listing:id,p_version:input.data.versionSemver,p_publish:publish});dbError(r.error);return json({success:r.data});
})}
