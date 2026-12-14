-- Náhrada prostředí Supabase pro místní testy SQL (nikdy proti skutečnému projektu).
-- Role anon/authenticated/service_role s výchozími právy jako v Supabase (nové funkce a tabulky v public dostanou
-- všechna práva, dokud je schéma výslovně neodebere), přihlášený uživatel z nároků JWT (request.jwt.claim.sub,
-- request.jwt.claims), úložiště storage.objects s RLS a náhrady rozšíření pg_cron, pg_net a pgcrypto.
\set ON_ERROR_STOP on
\set QUIET on

-- Role jsou společné celému serveru: zakládáme je jen jednou. Jako v Supabase je superuživatel supabase_admin
-- (testy se k serveru připojují jako on) a role postgres superuživatelem NENÍ: vlastní schéma public (vlastnik.sql).
-- Proto testy potřebují samostatný cluster založený jako initdb -U supabase_admin, ne běžný se superuživatelem postgres.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'postgres' and rolsuper) then
    raise exception 'Role postgres je na tomto serveru superuživatel. Testy SQL potřebují samostatný cluster se superuživatelem supabase_admin (initdb -U supabase_admin), viz README.';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'postgres') then create role postgres nologin nosuperuser; end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_storage_admin') then create role supabase_storage_admin nologin nosuperuser; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create schema extensions;
create extension pgcrypto with schema extensions;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text);
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade, status text);
-- Jako v Supabase: kdo je přihlášený a jak (aal), říkají nároky z JWT požadavku.
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text,
  metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
-- Tabulky úložiště patří jako v Supabase zvláštní roli, ne vlastníkovi schématu public.
alter table storage.buckets owner to supabase_storage_admin;
alter table storage.objects owner to supabase_storage_admin;
grant select, insert, update, delete on storage.objects to anon, authenticated;

-- pg_cron: úloha podle jména (opakované naplánování ji přepíše, jako skutečný pg_cron).
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values (n, s, c)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create function cron.unschedule(id bigint) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;

-- pg_net: požadavky se jen zapíšou, nikam se neposílají.
create schema net;
create table net.calls (url text, body jsonb);
create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer) returns bigint language sql as $$
  insert into net.calls values (url, body) returning 1::bigint $$;
