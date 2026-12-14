-- Spolehlivost (15. 12. 2026).
-- merge_log volá clock_timestamp() (nový záznam historie z budoucnosti dostane čas „teď“), takže nesmí být označená
-- jako stable: databáze by ji jinak mohla v jednom dotazu vyhodnotit jen jednou, nebo s neaktuálním časem.
-- Účtenky: funkce kvóty a úklidu běží s právy vlastníka schématu (postgres). Kdyby role postgres neměla BYPASSRLS,
-- RLS v storage.objects by jí soubory skryla: kvóta by počítala 0 souborů (neplatila by) a úklid by nic nenašel.
-- Proto politika pro čtení účtenek pro roli postgres a can_upload_receipt, která v takovém případě raději nic nepovolí.
-- Předpoklad: migrace 2026-12-13 a 2026-12-14 už běžely (spouštějí se spolu, viz README).

create or replace function public.merge_log(p_old jsonb, p_new jsonb)
returns jsonb
language sql volatile set search_path = ''
as $$
  with now_ms as (select floor(extract(epoch from clock_timestamp()) * 1000)::numeric as n),
  raw as (
    select t.l, 0 as src
      from jsonb_array_elements(case when jsonb_typeof(p_old -> 'log') = 'array' then p_old -> 'log' else '[]'::jsonb end) as t(l)
    union all
    select t.l, 1
      from jsonb_array_elements(case when jsonb_typeof(p_new -> 'log') = 'array' then p_new -> 'log' else '[]'::jsonb end) as t(l)
  ),
  ok as (
    select distinct on (r.l ->> 'id') r.l, r.src, round((r.l ->> 't')::numeric) as t
    from raw r
    where jsonb_typeof(r.l) = 'object'
      and jsonb_typeof(r.l -> 'id') = 'string' and (r.l ->> 'id') ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,39}$'
      and jsonb_typeof(r.l -> 't') = 'number' and (r.l ->> 't')::numeric > 0
    order by r.l ->> 'id', r.src
  ),
  norm as (
    select jsonb_strip_nulls(jsonb_build_object(
      'id', ok.l ->> 'id',
      't', case when ok.src = 1 and ok.t > (select n from now_ms) + 600000 then (select n from now_ms) else ok.t end,
      'by', case when jsonb_typeof(ok.l -> 'by') = 'string' and (ok.l ->> 'by') ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,39}$' then ok.l ->> 'by' end,
      'n', case when jsonb_typeof(ok.l -> 'n') = 'string' then left(ok.l ->> 'n', 60) else '' end,
      'a', case when (ok.l ->> 'a') in ('add', 'edit', 'del', 'pay', 'move', 'unmove', 'join', 'group', 'restore', 'import') then ok.l ->> 'a' else 'edit' end,
      'text', case when jsonb_typeof(ok.l -> 'text') = 'string' then left(ok.l ->> 'text', 300) else '' end)) as l
    from ok
  ),
  last as (
    select norm.l from norm
    order by (norm.l ->> 't')::numeric desc, (norm.l ->> 'id') collate "C" desc
    limit 300
  )
  select coalesce(jsonb_agg(last.l order by (last.l ->> 't')::numeric, (last.l ->> 'id') collate "C"), '[]'::jsonb) from last;
$$;
revoke execute on function public.merge_log(jsonb, jsonb) from public, anon, authenticated;

create or replace function public.can_upload_receipt(p_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare files integer; bytes bigint;
begin
  if not public.can_use_receipt(p_name) then return false; end if;
  -- Pojistka: když vlastník funkce soubory v storage.objects nevidí (nemá BYPASSRLS ani politiku pro čtení
  -- a tabulka mu nepatří), počet by vyšel 0 a kvóta by neplatila. Pak raději nepovolit nic.
  if not exists (select 1 from pg_catalog.pg_roles r where r.rolname = current_user and (r.rolsuper or r.rolbypassrls))
     and not pg_catalog.pg_has_role(current_user, (select c.relowner from pg_catalog.pg_class c where c.oid = 'storage.objects'::regclass), 'USAGE')
     and not exists (select 1 from pg_catalog.pg_policy p
                     where p.polrelid = 'storage.objects'::regclass and p.polcmd in ('r', '*') and p.polpermissive
                       and (0::oid = any(p.polroles) or (select r.oid from pg_catalog.pg_roles r where r.rolname = current_user) = any(p.polroles))) then
    return false;
  end if;
  select count(*), coalesce(sum(case when (o.metadata ->> 'size') ~ '^\d{1,15}$' then (o.metadata ->> 'size')::bigint else 0 end), 0)
    into files, bytes
    from storage.objects o
    where o.bucket_id = 'uctenky' and o.name like public.receipt_gid(p_name)::text || '/%';
  return files < 500 and bytes < 300 * 1024 * 1024;
end;
$$;
revoke execute on function public.can_upload_receipt(text) from public, anon;
grant execute on function public.can_upload_receipt(text) to authenticated;

-- Vlastník schématu (v Supabase role postgres) musí účtenky vidět, aby funkce s jeho právy (kvóta v can_upload_receipt,
-- úklid v receipt_orphans) počítaly se skutečnými soubory i tehdy, když role nemá BYPASSRLS. Jen čtení a jen kbelík
-- účtenek; anon ani authenticated tím nic nedostanou.
drop policy if exists "uctenky vlastnik schematu" on storage.objects;
create policy "uctenky vlastnik schematu" on storage.objects for select to postgres
  using (bucket_id = 'uctenky');
