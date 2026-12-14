-- Pomocné funkce testů (schéma t). Každý test zapíše řádek PASS/FAIL; konec.sql je vypíše.
\set QUIET on
\pset format unaligned
\pset tuples_only on
drop schema if exists t cascade;
create schema t;
grant usage on schema t to anon, authenticated;
create table t.res (n serial, name text, ok boolean, detail text);
grant all on t.res, t.res_n_seq to anon, authenticated;

create function t.ok(name text, cond boolean, detail text default '') returns void language sql as
  $$ insert into t.res (name, ok, detail) values (name, coalesce(cond, false), detail) $$;
-- Spustí příkaz a vrátí 'ok' nebo text chyby.
create function t.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlerrm; end $$;
-- „Tohle volání musí selhat“: PASS, když skončí chybou.
create function t.must_fail(name text, q text) returns void language plpgsql as $$
begin
  execute q;
  perform t.ok(name, false, 'volání prošlo');
exception when others then
  perform t.ok(name, true, sqlerrm);
end $$;
-- Přihlášený uživatel (jako nároky JWT v Supabase). Prázdné u = nepřihlášený.
create function t.as(u text, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(u, ''), false),
         set_config('request.jwt.claims', case when coalesce(u, '') = '' then '{}' else jsonb_build_object('sub', u, 'aal', aal, 'role', 'authenticated')::text end, false) $$;
-- Testovací data.
create function t.ents(p text, a int, b int) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p || i, 'u', 1000 + i, 'amount', i, 'paidBy', 'a') order by i), '[]') from generate_series(a, b) i $$;
create function t.g(gid uuid) returns jsonb language sql as $$ select data from public.groups where id = gid $$;
create function t.v(gid uuid) returns int language sql as $$ select version from public.groups where id = gid $$;
create function t.ids(d jsonb, k text default 'entries') returns text[] language sql as $$
  select coalesce(array_agg(x ->> 'id' order by x ->> 'id'), '{}') from jsonb_array_elements(d -> k) x $$;
-- Jeden záznam skupiny podle id (null, když není) a „teď“ v ms jako na serveru.
create function t.ent(gid uuid, eid text) returns jsonb language sql as $$
  select x from jsonb_array_elements(t.g(gid) -> 'entries') x where x ->> 'id' = eid $$;
create function t.now_ms() returns numeric language sql volatile as $$ select floor(extract(epoch from clock_timestamp()) * 1000) $$;
-- Doba běhu příkazu v ms.
create function t.ms(q text) returns numeric language plpgsql as $$
declare a timestamptz := clock_timestamp(); begin execute q; return extract(epoch from clock_timestamp() - a) * 1000; end $$;
grant execute on all functions in schema t to anon, authenticated;
