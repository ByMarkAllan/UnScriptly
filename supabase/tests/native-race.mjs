import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import pg from "pg";

// Disposable local Postgres only. Never uses DATABASE_URL/PGHOST or existing clusters.
const dir=mkdtempSync(join(tmpdir(),"unscriptly-race-"));
const data=join(dir,"data");
const port=54999;
const clients=[];
let started=false;
const run=(command,args)=>execFileSync(command,args,{stdio:["ignore","pipe","pipe"]});
const connect=async(application_name)=>{
  const client=new pg.Client({host:dir,port,database:"postgres",user:"postgres",password:"",application_name,connectionTimeoutMillis:5000});
  await client.connect();
  clients.push(client);
  return client;
};
const org="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user="11111111-1111-4111-8111-111111111111";
try {
  run("initdb",["-D",data,"-A","trust","-U","postgres"]);
  run("pg_ctl",["-D",data,"-l",join(dir,"server.log"),"-o",`-c listen_addresses='' -k ${dir} -p ${port}`,"-w","start"]);
  started=true;
  const admin=await connect("unscriptly-admin");
  const locker=await connect("unscriptly-locker");
  const a=await connect("unscriptly-worker-a");
  const b=await connect("unscriptly-worker-b");
  await admin.query(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    grant usage on schema auth to anon,authenticated,service_role;
    grant execute on function auth.uid() to anon,authenticated,service_role;
    create schema storage; create table storage.buckets(id text primary key,name text,public boolean);
  `);
  await admin.query(readFileSync(new URL("../migrations/0001_init.sql",import.meta.url),"utf8"));
  await admin.query("insert into auth.users values ($1)",[user]);
  await admin.query("insert into public.orgs(id,name,slug,credit_balance) values ($1,'Race test','race-test',5)",[org]);
  await admin.query("insert into public.org_members(org_id,user_id,role) values ($1,$2,'owner')",[org,user]);
  await a.query("set role service_role"); await b.query("set role service_role");
  const debit=(client,key)=>client.query("select * from public.debit_org_credits($1,4,'export',$2,$3)",[org,key,user]);
  const race=async(key1,key2)=>{
    await locker.query("begin");
    await locker.query("select id from public.orgs where id=$1 for update",[org]);
    const pending=[debit(a,key1),debit(b,key2)];
    const completion=Promise.all(pending);
    // Ensure both independent sessions are actually blocked at the debit.
    let blocked=0;
    try {
      for (let i=0;i<100;i++){
        const r=await admin.query("select count(*)::int n from pg_stat_activity where application_name in ('unscriptly-worker-a','unscriptly-worker-b') and wait_event_type='Lock'");
        blocked=r.rows[0].n;
        if(blocked===2) break;
        await delay(30);
      }
      assert.equal(blocked,2);
    } finally { await locker.query("commit"); }
    return (await completion).map(x=>x.rows[0]);
  };
  const diff=await race("different-a","different-b");
  assert.equal(diff.filter(x=>x.success).length,1);
  assert.equal(diff.filter(x=>x.error_message==="INSUFFICIENT_CREDITS").length,1);
  assert.equal((await admin.query("select credit_balance from public.orgs where id=$1",[org])).rows[0].credit_balance,1);
  assert.equal((await admin.query("select count(*)::int n from public.credit_ledger")).rows[0].n,1);
  // New test attempt with a fresh credit grant, recorded in ledger.
  await admin.query("begin");
  await admin.query("update public.orgs set credit_balance=credit_balance+4 where id=$1",[org]);
  await admin.query("insert into public.credit_ledger(org_id,delta,reason,idempotency_key) values ($1,4,'test_grant','test-grant')",[org]);
  await admin.query("commit");
  const same=await race("same-key","same-key");
  assert.equal(same.filter(x=>x.success).length,2);
  assert.equal((await admin.query("select credit_balance from public.orgs where id=$1",[org])).rows[0].credit_balance,1);
  assert.equal((await admin.query("select count(*)::int n from public.credit_ledger where idempotency_key='same-key'")).rows[0].n,1);
  console.log("PASS: native PostgreSQL concurrent different-key debit and same-key retry races");
} catch(error) {
  try { console.error(readFileSync(join(dir,"server.log"),"utf8")); } catch {}
  throw error;
} finally {
  await Promise.allSettled(clients.map(c=>c.end()));
  if(started) run("pg_ctl",["-D",data,"-m","immediate","stop"]);
  rmSync(dir,{recursive:true,force:true});
}
