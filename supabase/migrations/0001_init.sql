-- Foundation only. Apply to a fresh, explicitly selected Supabase database.
begin;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

create type public.visibility_mode as enum ('public_free_preview','public_paid_kit','private_org');
create type public.license_tier as enum ('personal_single','commercial_single','agency_multi','enterprise_unlimited');
create type public.listing_status as enum ('draft','review','published','archived');
create type public.org_member_role as enum ('owner','admin','member');
create type public.export_channel as enum ('web_zip','cli','api');

create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  plan_tier text not null default 'starter',
  credit_balance integer not null default 0 check (credit_balance >= 0),
  stripe_customer_id text unique,
  created_at timestamptz not null default now()
);
create table public.org_members (
  org_id uuid not null references public.orgs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.org_member_role not null default 'member',
  monthly_credit_cap integer check (monthly_credit_cap >= 0),
  primary key (org_id,user_id)
);
create index org_members_user_idx on public.org_members(user_id,org_id);
create table public.listings (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null check (length(trim(title)) > 0),
  summary text not null default '',
  owner_org_id uuid not null references public.orgs(id),
  visibility public.visibility_mode not null default 'public_free_preview',
  license_tier public.license_tier not null default 'commercial_single',
  price_cents integer not null default 0 check (price_cents >= 0),
  status public.listing_status not null default 'draft',
  tags text[] not null default '{}',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index listings_org_idx on public.listings(owner_org_id);
create index listings_gallery_idx on public.listings(created_at desc,id) where status='published' and visibility <> 'private_org';
create index listings_tags_idx on public.listings using gin(tags);
create table public.listing_versions (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id),
  version_semver text not null check (version_semver ~ '^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)*$'),
  git_repo_full_name text not null check (git_repo_full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  git_commit_sha text not null check (git_commit_sha ~ '^[a-f0-9]{40}$'),
  sections_manifest jsonb not null default '[]' check (jsonb_typeof(sections_manifest)='array'),
  tokens_json jsonb not null default '{}' check (jsonb_typeof(tokens_json)='object'),
  prompts_json jsonb not null default '{}' check (jsonb_typeof(prompts_json)='object'),
  capture_manifest jsonb not null default '{}' check (jsonb_typeof(capture_manifest)='object'),
  bundle_storage_path text not null check (length(bundle_storage_path)>0),
  sha256_hex char(64) not null check (sha256_hex ~ '^[a-f0-9]{64}$'),
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  unique(listing_id,version_semver)
);
create table public.org_remixes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id),
  listing_version_id uuid not null references public.listing_versions(id),
  parent_remix_id uuid,
  version_num integer not null default 1 check (version_num>0),
  title text not null check (length(trim(title))>0),
  section_order jsonb not null default '[]' check (jsonb_typeof(section_order)='array'),
  token_overrides jsonb not null default '{}' check (jsonb_typeof(token_overrides)='object'),
  ast_patches jsonb not null default '[]' check (jsonb_typeof(ast_patches)='array'),
  git_repo_full_name text check (git_repo_full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  git_commit_sha text check (git_commit_sha ~ '^[a-f0-9]{40}$'),
  base_sha text check (base_sha ~ '^[a-f0-9]{40}$'),
  prompts_json jsonb not null default '{}' check (jsonb_typeof(prompts_json)='object'),
  bundle_storage_path text,
  sha256_hex char(64) check (sha256_hex ~ '^[a-f0-9]{64}$'),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique(org_id,listing_version_id,version_num),
  unique(org_id,listing_version_id,id),
  foreign key(org_id,listing_version_id,parent_remix_id)
    references public.org_remixes(org_id,listing_version_id,id),
  check (parent_remix_id is null or parent_remix_id <> id),
  check ((git_repo_full_name is null and git_commit_sha is null and base_sha is null)
      or (git_repo_full_name is not null and git_commit_sha is not null and base_sha is not null)),
  check ((bundle_storage_path is null) = (sha256_hex is null))
);
create table public.git_connections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  provider text not null default 'github' check (provider='github'),
  repo_full_name text not null check (repo_full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  github_project_id text,
  default_branch text not null default 'main',
  deploy_hook_url_encrypted text,
  created_at timestamptz not null default now()
);
create unique index git_connections_repo_idx on public.git_connections(org_id,lower(repo_full_name));
create table public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null check (length(trim(name))>0),
  token_prefix text not null check (token_prefix ~ '^usk_live_[A-Za-z0-9_-]+$'),
  token_hash char(64) not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  scopes text[] not null default '{pull}' check (cardinality(scopes)>0 and array_position(scopes,null) is null),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique(org_id,id)
);
create table public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id),
  actor_user_id uuid references auth.users(id) on delete set null,
  api_token_id uuid,
  delta integer not null check (delta<>0),
  reason text not null check (length(trim(reason)) between 1 and 128),
  idempotency_key text not null check (length(trim(idempotency_key)) between 1 and 200),
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata)='object'),
  refund_of_id uuid,
  created_at timestamptz not null default now(),
  unique(org_id,idempotency_key),
  unique(org_id,id),
  unique(refund_of_id),
  foreign key(org_id,api_token_id) references public.api_tokens(org_id,id),
  foreign key(org_id,refund_of_id) references public.credit_ledger(org_id,id),
  check (refund_of_id is null or delta>0)
);
create index credit_ledger_org_time_idx on public.credit_ledger(org_id,created_at desc);
create table public.exports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id),
  listing_version_id uuid not null references public.listing_versions(id),
  remix_id uuid,
  channel public.export_channel not null,
  sha256_hex char(64) not null check (sha256_hex ~ '^[a-f0-9]{64}$'),
  credits_charged integer not null default 0 check (credits_charged>=0),
  idempotency_key text not null check (length(trim(idempotency_key)) between 1 and 200),
  ledger_id uuid,
  created_at timestamptz not null default now(),
  unique(org_id,idempotency_key),
  unique(ledger_id),
  foreign key(org_id,listing_version_id,remix_id)
    references public.org_remixes(org_id,listing_version_id,id),
  foreign key(org_id,ledger_id) references public.credit_ledger(org_id,id),
  check ((credits_charged=0) = (ledger_id is null))
);

-- Membership lookup must bypass the membership table's recursive RLS.
-- It accepts no caller-selected user id and is located outside exposed schemas.
create function private.is_org_member(p_org_id uuid) returns boolean
language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=(select auth.uid())) $$;
create function private.is_org_admin(p_org_id uuid) returns boolean
language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=(select auth.uid()) and m.role in ('owner','admin')) $$;
revoke all on function private.is_org_member(uuid), private.is_org_admin(uuid) from public,anon,authenticated;
grant execute on function private.is_org_member(uuid), private.is_org_admin(uuid) to authenticated,service_role;

-- All mutations are trusted backend operations (no direct client writes).
-- Explicit grants prevent Supabase default grants from widening exposure.
do $$
declare t text;
begin
  foreach t in array array['orgs','org_members','listings','listing_versions','org_remixes','git_connections','api_tokens','credit_ledger','exports'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role',t);
    execute format('grant select, insert, update, delete on public.%I to service_role',t);
  end loop;
end $$;
-- Ledger is append-only even through the Data API's service role.
revoke update,delete on public.credit_ledger, public.org_remixes from service_role;
revoke update,delete on public.listing_versions from service_role;
grant update(is_published) on public.listing_versions to service_role;
-- Published versions may be created/promoted by trusted publisher, no client access.
-- No raw token hashes, encrypted hook URLs, bundle paths or prompts in public gallery grants.
grant select(id,name,slug,plan_tier,credit_balance,created_at) on public.orgs to authenticated;
grant select on public.org_members to authenticated;
grant select(id,slug,title,summary,visibility,license_tier,price_cents,status,tags,created_at) on public.listings to anon,authenticated;
grant select(owner_org_id,created_by) on public.listings to authenticated;
-- Full listing version retrieval and artifact delivery remain server-only until
-- the license/credit checks are implemented. Member metadata policies are defense in depth.
grant select(id,listing_id,version_semver,is_published,created_at) on public.listing_versions to authenticated;
grant select on public.org_remixes to authenticated;
grant select(id,org_id,provider,repo_full_name,github_project_id,default_branch,created_at) on public.git_connections to authenticated;
grant select(id,org_id,name,token_prefix,scopes,expires_at,revoked_at,created_by,created_at) on public.api_tokens to authenticated;
grant select(id,org_id,delta,reason,created_at,refund_of_id) on public.credit_ledger to authenticated;
grant select on public.exports to authenticated;

create policy org_member_read on public.orgs for select to authenticated using (private.is_org_member(id));
create policy org_members_read on public.org_members for select to authenticated using (private.is_org_member(org_id));
create policy gallery_anon_read on public.listings for select to anon using (status='published' and visibility in ('public_free_preview','public_paid_kit'));
create policy gallery_user_read on public.listings for select to authenticated using ((status='published' and visibility in ('public_free_preview','public_paid_kit')) or private.is_org_member(owner_org_id));
create policy versions_owner_read on public.listing_versions for select to authenticated using (exists(select 1 from public.listings l where l.id=listing_id and private.is_org_member(l.owner_org_id)));
create policy remixes_member_read on public.org_remixes for select to authenticated using (private.is_org_member(org_id));
create policy git_admin_read on public.git_connections for select to authenticated using (private.is_org_admin(org_id));
create policy tokens_admin_read on public.api_tokens for select to authenticated using (private.is_org_admin(org_id));
create policy ledger_member_read on public.credit_ledger for select to authenticated using (private.is_org_member(org_id));
create policy exports_member_read on public.exports for select to authenticated using (private.is_org_member(org_id));

-- Only the trusted server can call this function after verifying sessions/token scope,
-- entitlement, operation price and request fingerprint. No security-definer escalation.
-- Same-key checks before AND after locking prevent both retry races and false 402s.
create function public.debit_org_credits(
  p_org_id uuid,p_amount integer,p_reason text,p_idempotency_key text,
  p_actor_user_id uuid default auth.uid(),p_api_token_id uuid default null,
  p_metadata jsonb default '{}'::jsonb
) returns table(success boolean,balance integer,error_message text)
language plpgsql security invoker set search_path='' as $$
declare
  v_balance integer;
  v_entry public.credit_ledger%rowtype;
begin
  if p_org_id is null or p_amount is null or p_amount<=0 or p_reason is null
     or length(trim(p_reason)) not between 1 and 128 or p_idempotency_key is null
     or length(trim(p_idempotency_key)) not between 1 and 200
     or p_idempotency_key <> trim(p_idempotency_key) or p_idempotency_key like 'refund:%'
     or p_metadata is null or jsonb_typeof(p_metadata)<>'object'
     or (p_actor_user_id is null)=(p_api_token_id is null) then
    return query select false,null::integer,'INVALID_REQUEST'::text; return;
  end if;
  if p_actor_user_id is not null and not exists (
    select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=p_actor_user_id
  ) then
    return query select false,null::integer,'FORBIDDEN'::text; return;
  end if;
  if p_api_token_id is not null and not exists (
    select 1 from public.api_tokens t where t.org_id=p_org_id and t.id=p_api_token_id
      and t.revoked_at is null and (t.expires_at is null or t.expires_at>now())
      and 'pull'=any(t.scopes)
  ) then
    return query select false,null::integer,'FORBIDDEN'::text; return;
  end if;
  select * into v_entry from public.credit_ledger l where l.org_id=p_org_id and l.idempotency_key=p_idempotency_key;
  if not found then
    select o.credit_balance into v_balance from public.orgs o where o.id=p_org_id for update;
    if not found then return query select false,null::integer,'ORG_NOT_FOUND'::text; return; end if;
    select * into v_entry from public.credit_ledger l where l.org_id=p_org_id and l.idempotency_key=p_idempotency_key;
    if not found then
      if v_balance<p_amount then return query select false,v_balance,'INSUFFICIENT_CREDITS'::text; return; end if;
      update public.orgs o set credit_balance=o.credit_balance-p_amount where o.id=p_org_id;
      insert into public.credit_ledger(org_id,actor_user_id,api_token_id,delta,reason,idempotency_key,metadata)
      values(p_org_id,p_actor_user_id,p_api_token_id,-p_amount,p_reason,p_idempotency_key,p_metadata);
      return query select true,v_balance-p_amount,null::text; return;
    end if;
  end if;
  if v_entry.delta<>-p_amount or v_entry.reason<>p_reason
    or v_entry.actor_user_id is distinct from p_actor_user_id
    or v_entry.api_token_id is distinct from p_api_token_id
    or v_entry.metadata is distinct from p_metadata then
    return query select false,null::integer,'IDEMPOTENCY_CONFLICT'::text; return;
  end if;
  select o.credit_balance into v_balance from public.orgs o where o.id=p_org_id;
  if exists(select 1 from public.credit_ledger l where l.refund_of_id=v_entry.id) then
    return query select false,v_balance,'ALREADY_REFUNDED'::text; return;
  end if;
  return query select true,v_balance,null::text;
end $$;

-- Compensating refund: one full reversal per original debit. No ledger mutation.
create function public.refund_org_credits(p_org_id uuid,p_debit_id uuid)
returns table(success boolean,balance integer,error_message text)
language plpgsql security invoker set search_path='' as $$
declare v_balance integer; v_debit public.credit_ledger%rowtype;
begin
  select o.credit_balance into v_balance from public.orgs o where o.id=p_org_id for update;
  if not found then return query select false,null::integer,'ORG_NOT_FOUND'::text; return; end if;
  select * into v_debit from public.credit_ledger l where l.org_id=p_org_id and l.id=p_debit_id and l.delta<0;
  if not found then return query select false,null::integer,'DEBIT_NOT_FOUND'::text; return; end if;
  if exists(select 1 from public.credit_ledger l where l.refund_of_id=p_debit_id) then
    return query select true,v_balance,null::text; return;
  end if;
  update public.orgs o set credit_balance=o.credit_balance-v_debit.delta where o.id=p_org_id;
  insert into public.credit_ledger(org_id,delta,reason,idempotency_key,refund_of_id)
  values(p_org_id,-v_debit.delta,'worker_refund','refund:'||p_debit_id::text,p_debit_id);
  return query select true,v_balance-v_debit.delta,null::text;
end $$;
revoke all on function public.debit_org_credits(uuid,integer,text,text,uuid,uuid,jsonb),
  public.refund_org_credits(uuid,uuid) from public,anon,authenticated;
grant execute on function public.debit_org_credits(uuid,integer,text,text,uuid,uuid,jsonb),
  public.refund_org_credits(uuid,uuid) to service_role;

-- Artifact buckets are private; no direct client object policies are installed.
insert into storage.buckets(id,name,public) values ('kit-bundles','kit-bundles',false),('listing-captures','listing-captures',false)
on conflict(id) do nothing;
-- Refuse to reuse an accidentally public bucket.
do $$ begin
  if exists(select 1 from storage.buckets where id in ('kit-bundles','listing-captures') and public) then
    raise exception 'UnScriptly artifact bucket must be private';
  end if;
end $$;
commit;
