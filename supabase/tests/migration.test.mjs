import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

// Emulate only the Supabase-provided auth/storage relations and roles.
// This executes actual PostgreSQL DDL/RLS/functions via WASM, not a mock SQL parser.
const sql = readFileSync(new URL("../migrations/0001_init.sql",import.meta.url),"utf8");
const u1="11111111-1111-4111-8111-111111111111";
const u2="22222222-2222-4222-8222-222222222222";
const u3="33333333-3333-4333-8333-333333333333";
const o1="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const o2="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const l1="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const v1="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const r1="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const tok="ffffffff-ffff-4fff-8fff-ffffffffffff";
const hash="a".repeat(64);
const commit="b".repeat(40);
test("foundation migration, RLS, credit debit/retry/refund and relationships", async t => {
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated,service_role;
    grant execute on function auth.uid() to anon,authenticated,service_role;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean);
  `);
  await db.exec(sql);
  await db.exec(`
    insert into auth.users values ('${u1}'),('${u2}'),('${u3}');
    insert into public.orgs(id,name,slug,credit_balance) values ('${o1}','Org One','org-one',5),('${o2}','Org Two','org-two',7);
    insert into public.org_members(org_id,user_id,role) values ('${o1}','${u1}','owner'),('${o2}','${u2}','owner'),('${o1}','${u3}','member');
    insert into public.listings(id,slug,title,owner_org_id,visibility,status,created_by) values
      ('${l1}','published','Published','${o1}','public_paid_kit','published','${u1}'),
      (gen_random_uuid(),'draft-public','Draft','${o1}','public_free_preview','draft','${u1}'),
      (gen_random_uuid(),'private-kit','Private','${o1}','private_org','published','${u1}');
    insert into public.listing_versions(id,listing_id,version_semver,git_repo_full_name,git_commit_sha,bundle_storage_path,sha256_hex,is_published)
      values ('${v1}','${l1}','1.0.0','org/repo','${commit}','vault/a.zip','${hash}',true);
    insert into public.org_remixes(id,org_id,listing_version_id,title,created_by) values ('${r1}','${o1}','${v1}','Remix','${u1}');
    insert into public.api_tokens(id,org_id,name,token_prefix,token_hash,created_by) values ('${tok}','${o1}','CLI','usk_live_demo','${hash}','${u1}');
    insert into public.git_connections(org_id,repo_full_name,deploy_hook_url_encrypted) values ('${o1}','org/repo','encrypted');
  `);
  const rows=async(q,p=[]) => (await db.query(q,p)).rows;
  const as=async(role,user="")=>{ await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]); await db.exec("set role "+role); };
  const debit=async(org,amount,key,actor,token=null,meta={})=>(await rows("select * from public.debit_org_credits($1,$2,'export',$3,$4,$5,$6)",[org,amount,key,actor,token,JSON.stringify(meta)]))[0];
  await t.test("anonymous gallery is published-only and artifacts are private",async()=>{
    await as("anon");
    assert.deepEqual(await rows("select slug from public.listings order by slug"),[{slug:"published"}]);
    await assert.rejects(rows("select bundle_storage_path from public.listing_versions"),/permission denied/);
    await assert.rejects(debit(o1,1,"bad",u1),/permission denied/);
    await as("service_role");
    await db.exec("reset role");
    assert.equal((await rows("select count(*)::int as n from storage.buckets where not public"))[0].n,2);
  });
  await t.test("tenant isolation and sensitive column grants",async()=>{
    await as("authenticated",u2);
    assert.deepEqual(await rows("select slug from public.orgs"),[{slug:"org-two"}]);
    assert.deepEqual(await rows("select slug from public.listings"),[{slug:"published"}]);
    assert.deepEqual(await rows("select id from public.listing_versions"),[]);
    assert.deepEqual(await rows("select id from public.org_remixes"),[]);
    await assert.rejects(rows("update public.orgs set credit_balance=999"),/permission denied/);
    await assert.rejects(rows("select token_hash from public.api_tokens"),/permission denied/);
    await as("authenticated",u3);
    assert.deepEqual(await rows("select id from public.api_tokens"),[]);
    assert.deepEqual(await rows("select id from public.git_connections"),[]);
    await as("authenticated",u1);
    assert.equal((await rows("select id from public.api_tokens")).length,1);
    await assert.rejects(rows("select deploy_hook_url_encrypted from public.git_connections"),/permission denied/);
    assert.equal((await rows("select slug from public.listings")).length,3);
  });
  await t.test("atomic debit, retry, conflict, insufficiency, token and refund",async()=>{
    await as("service_role");
    assert.equal((await debit(o1,5,"foreign",u2)).error_message,"FORBIDDEN");
    assert.equal((await debit(o2,1,"foreign-token",null,tok)).error_message,"FORBIDDEN");
    assert.equal((await debit(o1,0,"zero",u1)).error_message,"INVALID_REQUEST");
    assert.equal((await debit(o1,1,"refund:reserved",u1)).error_message,"INVALID_REQUEST");
    assert.deepEqual(await debit(o1,4,"key",u1,null,{request:"same"}),{success:true,balance:1,error_message:null});
    assert.equal((await debit(o1,4,"key",u1,null,{request:"same"})).success,true);
    assert.equal((await debit(o1,4,"key",u1,null,{request:"changed"})).error_message,"IDEMPOTENCY_CONFLICT");
    assert.equal((await debit(o1,2,"other",u1)).error_message,"INSUFFICIENT_CREDITS");
    assert.equal((await debit(o2,1,"key",u2)).success,true);
    const entry=(await rows("select id from public.credit_ledger where org_id=$1 and idempotency_key='key'",[o1]))[0];
    const refund=()=>rows("select * from public.refund_org_credits($1,$2)",[o1,entry.id]);
    assert.equal((await refund())[0].balance,5);
    assert.equal((await refund())[0].balance,5);
    assert.equal((await debit(o1,4,"key",u1,null,{request:"same"})).error_message,"ALREADY_REFUNDED");
    assert.equal((await debit(o1,1,"token",null,tok)).success,true);
    assert.equal((await rows("select count(*)::int n from public.credit_ledger where org_id=$1",[o1]))[0].n,3);
    await assert.rejects(rows("delete from public.credit_ledger"),/permission denied/);
  });
  await t.test("cross-org remix references and snapshot modifications rejected",async()=>{
    await as("service_role");
    await assert.rejects(rows("insert into public.exports(org_id,listing_version_id,remix_id,channel,sha256_hex,idempotency_key) values ($1,$2,$3,'cli',$4,'x')",[o2,v1,r1,hash]),/foreign key/);
    await assert.rejects(rows("update public.listing_versions set git_commit_sha=$1",[commit]),/permission denied/);
    await assert.rejects(rows("update public.org_remixes set title='changed'"),/permission denied/);
    await db.exec("reset role");
    assert.equal((await rows("select count(*)::int n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity"))[0].n,9);
  });
});
