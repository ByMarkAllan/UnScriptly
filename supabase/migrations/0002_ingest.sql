-- Phase 2, local review only. No remote application authorized.
begin;
create table public.catalog_admins (
  org_id uuid not null references public.orgs(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key(org_id,user_id)
);
create table public.ingest_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id),
  actor_id uuid not null references auth.users(id),
  idempotency_key text not null check(length(idempotency_key) between 1 and 200),
  request_sha text not null check(request_sha ~ '^[a-f0-9]{64}$'),
  request jsonb,
  status text not null default 'queued' check(status in ('queued','running','succeeded','failed')),
  attempts integer not null default 0 check(attempts between 0 and 3),
  lease_id uuid,
  lease_until timestamptz,
  available_at timestamptz not null default now(),
  listing_id uuid references public.listings(id),
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(org_id,actor_id,idempotency_key),
  check ((status='running') = (lease_id is not null and lease_until is not null)),
  check ((status in ('succeeded','failed')) = (request is null))
);
create index ingest_jobs_queue on public.ingest_jobs(available_at,created_at) where status in ('queued','running');
alter table public.catalog_admins enable row level security;
alter table public.ingest_jobs enable row level security;
revoke all on public.catalog_admins,public.ingest_jobs from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.catalog_admins to service_role;
grant select,insert,update on public.ingest_jobs to service_role;
-- No direct browser access. Explicit catalog-admin designation AND current org admin membership.
create function public.catalog_actor(p_org uuid,p_actor uuid) returns boolean
language sql stable security invoker set search_path='' as $$
select exists(select 1 from public.catalog_admins a join public.org_members m
on m.org_id=a.org_id and m.user_id=a.user_id where a.org_id=p_org and a.user_id=p_actor and m.role in ('owner','admin'))
$$;
create function public.enqueue_ingest(p_org uuid,p_actor uuid,p_key text,p_hash text,p_request jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare j public.ingest_jobs%rowtype;
begin
 if not public.catalog_actor(p_org,p_actor) then raise exception 'FORBIDDEN'; end if;
 if p_request is null or jsonb_typeof(p_request)<>'object' or octet_length(p_request::text)>1100000 then raise exception 'INVALID_REQUEST'; end if;
 insert into public.ingest_jobs(org_id,actor_id,idempotency_key,request_sha,request)
 values(p_org,p_actor,p_key,p_hash,p_request) on conflict(org_id,actor_id,idempotency_key) do nothing;
 select * into j from public.ingest_jobs where org_id=p_org and actor_id=p_actor and idempotency_key=p_key;
 if j.request_sha<>p_hash then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
 return j.id;
end $$;
create function public.claim_ingest() returns setof public.ingest_jobs
language plpgsql security invoker set search_path='' as $$
begin
 update public.ingest_jobs j set status='failed',request=null,lease_id=null,lease_until=null,error_code='RETRY_EXHAUSTED',updated_at=now()
 where (j.status='running' and j.lease_until<now() and j.attempts>=3)
 or (j.status='queued' and not public.catalog_actor(j.org_id,j.actor_id))
 or (j.status='running' and j.lease_until<now() and not public.catalog_actor(j.org_id,j.actor_id));
 return query with picked as (
 select j.id from public.ingest_jobs j where j.attempts<3 and public.catalog_actor(j.org_id,j.actor_id)
 and ((j.status='queued' and j.available_at<=now()) or (j.status='running' and j.lease_until<now()))
 order by j.created_at for update skip locked limit 1
 ) update public.ingest_jobs j set status='running',attempts=j.attempts+1,lease_id=gen_random_uuid(),
 lease_until=now()+interval '10 minutes',updated_at=now() from picked where j.id=picked.id returning j.*;
end $$;
create function public.fail_ingest(p_job uuid,p_lease uuid,p_retry boolean,p_code text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 update public.ingest_jobs j set status=case when p_retry and attempts<3 then 'queued' else 'failed' end,
 request=case when p_retry and attempts<3 then request else null end,lease_id=null,lease_until=null,
 available_at=now()+interval '30 seconds'*attempts,error_code=left(p_code,64),updated_at=now()
 where id=p_job and lease_id=p_lease and status='running' and lease_until>now();
 return found;
end $$;
create function public.finish_ingest(p_job uuid,p_lease uuid,p_repo text,p_commit text,p_hash text,p_sections jsonb,p_tokens jsonb,p_prompts jsonb,p_capture jsonb,p_path text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare j public.ingest_jobs%rowtype; l uuid; req jsonb;
begin
 select * into j from public.ingest_jobs where id=p_job for update;
 if j.status='succeeded' then return j.listing_id; end if;
 if j.id is null or j.status<>'running' or j.lease_id is distinct from p_lease or j.lease_until<=now() or not public.catalog_actor(j.org_id,j.actor_id) then raise exception 'LEASE_OR_AUTH'; end if;
 req=j.request;
 if p_capture->>'verified'<>'true' or p_capture->>'verified' is null then raise exception 'CAPTURE_REQUIRED'; end if;
 insert into public.listings(slug,title,summary,owner_org_id,visibility,license_tier,price_cents,status,tags,created_by)
 values('kit-'||j.id::text,req->>'title',p_prompts->>'summary',j.org_id,(req->>'visibility')::public.visibility_mode,(req->>'licenseTier')::public.license_tier,(req->>'priceCents')::integer,'draft',
 array(select jsonb_array_elements_text(p_prompts->'tags')),j.actor_id) returning id into l;
 insert into public.listing_versions(listing_id,version_semver,git_repo_full_name,git_commit_sha,sections_manifest,tokens_json,prompts_json,capture_manifest,bundle_storage_path,sha256_hex)
 values(l,'1.0.0',p_repo,p_commit,p_sections,p_tokens,p_prompts,p_capture,p_path,p_hash);
 update public.ingest_jobs set status='succeeded',request=null,lease_id=null,lease_until=null,listing_id=l,error_code=null,updated_at=now() where id=j.id;
 return l;
end $$;
create function public.review_ingest(p_org uuid,p_actor uuid,p_listing uuid,p_version text,p_publish boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare l public.listings%rowtype;
begin
 if not public.catalog_actor(p_org,p_actor) then raise exception 'FORBIDDEN'; end if;
 select * into l from public.listings where id=p_listing and owner_org_id=p_org for update;
 if l.id is null then raise exception 'NOT_FOUND'; end if;
 if not exists(select 1 from public.ingest_jobs j join public.listing_versions v on v.listing_id=j.listing_id
 where j.listing_id=l.id and j.status='succeeded' and v.version_semver=p_version and v.capture_manifest->>'verified'='true') then raise exception 'UNVERIFIED_VERSION'; end if;
 if p_publish then
  if l.status='published' and exists(select 1 from public.listing_versions where listing_id=l.id and version_semver=p_version and is_published) then return true; end if;
  if l.status<>'review' then raise exception 'REVIEW_REQUIRED'; end if;
  update public.listing_versions set is_published=true where listing_id=l.id and version_semver=p_version;
  update public.listings set status='published' where id=l.id;
 else
  if l.status='review' then return true; end if;
  if l.status<>'draft' then raise exception 'DRAFT_REQUIRED'; end if;
  update public.listings set status='review' where id=l.id;
 end if;
 return true;
end $$;
revoke execute on function public.catalog_actor(uuid,uuid),public.enqueue_ingest(uuid,uuid,text,text,jsonb),public.claim_ingest(),public.fail_ingest(uuid,uuid,boolean,text),public.finish_ingest(uuid,uuid,text,text,text,jsonb,jsonb,jsonb,jsonb,text),public.review_ingest(uuid,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.catalog_actor(uuid,uuid),public.enqueue_ingest(uuid,uuid,text,text,jsonb),public.claim_ingest(),public.fail_ingest(uuid,uuid,boolean,text),public.finish_ingest(uuid,uuid,text,text,text,jsonb,jsonb,jsonb,jsonb,text),public.review_ingest(uuid,uuid,uuid,text,boolean) to service_role;
commit;
