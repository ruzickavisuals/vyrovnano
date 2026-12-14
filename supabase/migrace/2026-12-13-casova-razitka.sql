-- Časová razítka změn: zařízení se špatně nastavenými hodinami nesmí při slučování vyhrávat.
-- Razítko víc než 10 minut v budoucnosti (u záznamu `u`, u smazání `dead`, u nastavení skupiny `mu`) je neplatné.
-- Neplatné razítko se NIKDY jen nesrovná na „teď“, když existuje platná verze téže položky – stará verze by
-- tím vypadala jako čerstvá. Proto:
--  1) server_time: aplikace si podle něj opraví své hodiny.
--  2) fix_future(nová data, uložená data): položka s neplatným razítkem
--       - má-li uložená data tutéž položku → zůstane uložená verze beze změny (razítko i obsah),
--       - jinak → razítko se srovná na čas serveru.
--     Stejné pravidlo má aplikace (resolveFuture v sync.js).
--  3) save_group volá fix_future proti uloženým datům (pod zámkem for update). protect_members a kontrola verze zůstávají.
--  4) Jednorázově: neplatná razítka v už uložených skupinách se srovnají na teď (není s čím porovnávat).
-- Pořadí nasazení: nejdřív tahle migrace, potom nová verze aplikace.

create or replace function public.server_time()
returns bigint
language sql volatile set search_path = ''
as $$
  select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;
revoke execute on function public.server_time() from public, anon;
grant execute on function public.server_time() to authenticated;

-- Předchozí návrh této migrace (cap_future) – kdyby už byl někde spuštěný.
drop function if exists public.cap_future(jsonb);

create or replace function public.fix_future(p_new jsonb, p_old jsonb)
returns jsonb
language plpgsql volatile set search_path = ''
as $$
declare
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  lim numeric := now_ms + 600000; -- 10 minut
  res jsonb := p_new;
  old_entries jsonb := '{}'::jsonb; -- id → uložený záznam
  old_dead jsonb := case when jsonb_typeof(p_old -> 'dead') = 'object' then p_old -> 'dead' else '{}'::jsonb end;
  new_dead jsonb := case when jsonb_typeof(p_new -> 'dead') = 'object' then p_new -> 'dead' else '{}'::jsonb end;
  ents jsonb := '[]'::jsonb;
  e jsonb;
  o jsonb;
  k text;
  v jsonb;
  bad_mu boolean := jsonb_typeof(p_new -> 'mu') = 'number' and (p_new ->> 'mu')::numeric > lim;
  old_members jsonb := case when jsonb_typeof(p_old -> 'members') = 'array' then p_old -> 'members' else '[]'::jsonb end;
begin
  -- Rychlá cesta: žádné neplatné razítko.
  if not bad_mu
     and not (jsonb_typeof(p_new -> 'entries') = 'array' and exists (
       select 1 from jsonb_array_elements(p_new -> 'entries') as t(x)
       where jsonb_typeof(t.x -> 'u') = 'number' and (t.x ->> 'u')::numeric > lim))
     and not exists (
       select 1 from jsonb_each(new_dead) as d
       where jsonb_typeof(d.value) = 'number' and (d.value #>> '{}')::numeric > lim) then
    return p_new;
  end if;

  if jsonb_typeof(p_old -> 'entries') = 'array' then
    select coalesce(jsonb_object_agg(t.x ->> 'id', t.x), '{}'::jsonb) into old_entries
      from jsonb_array_elements(p_old -> 'entries') as t(x) where t.x ? 'id';
  end if;

  -- Záznamy.
  if jsonb_typeof(p_new -> 'entries') = 'array' then
    for e in select t.x from jsonb_array_elements(p_new -> 'entries') with ordinality as t(x, ord) order by t.ord loop
      if jsonb_typeof(e -> 'u') = 'number' and (e ->> 'u')::numeric > lim then
        o := old_entries -> (e ->> 'id');
        if o is not null then
          ents := ents || jsonb_build_array(o);                       -- uložená verze beze změny
        elsif old_dead ? (e ->> 'id') then
          new_dead := jsonb_set(new_dead, array[e ->> 'id'], old_dead -> (e ->> 'id')); -- zůstane smazaný
        else
          ents := ents || jsonb_build_array(jsonb_set(e, '{u}', to_jsonb(now_ms)));
        end if;
      else
        ents := ents || jsonb_build_array(e);
      end if;
    end loop;
    res := jsonb_set(res, '{entries}', ents);
  end if;

  -- Smazané záznamy.
  for k, v in select d.key, d.value from jsonb_each(new_dead) as d loop
    if jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric > lim then
      if old_dead ? k then
        new_dead := jsonb_set(new_dead, array[k], old_dead -> k);
      elsif old_entries ? k then
        -- Uložený záznam neplatné smazání přežije.
        new_dead := new_dead - k;
        if not exists (select 1 from jsonb_array_elements(coalesce(res -> 'entries', '[]'::jsonb)) as t(x) where t.x ->> 'id' = k) then
          res := jsonb_set(res, '{entries}', coalesce(res -> 'entries', '[]'::jsonb) || jsonb_build_array(old_entries -> k));
        end if;
      else
        new_dead := jsonb_set(new_dead, array[k], to_jsonb(now_ms));
      end if;
    end if;
  end loop;
  if jsonb_typeof(p_new -> 'dead') = 'object' or new_dead <> '{}'::jsonb then
    res := jsonb_set(res, '{dead}', new_dead);
  end if;

  -- Nastavení skupiny (mu): s neplatným mu zůstane uložené nastavení. Členy doplníme jen o nové, na které
  -- odkazuje některý záznam (plátce nebo podíl) – odebraný člen bez záznamů se tak nevrátí. protect_members je pak zkontroluje.
  if bad_mu then
    if jsonb_typeof(p_old -> 'mu') = 'number' then
      foreach k in array array['name', 'emoji', 'color', 'currency', 'rec', 'ends', 'cats', 'catx', 'mu'] loop
        if p_old ? k then res := jsonb_set(res, array[k], p_old -> k); else res := res - k; end if;
      end loop;
      res := jsonb_set(res, '{members}', old_members || coalesce((
        select jsonb_agg(t.m order by t.ord)
        from jsonb_array_elements(case when jsonb_typeof(p_new -> 'members') = 'array' then p_new -> 'members' else '[]'::jsonb end)
          with ordinality as t(m, ord)
        where not exists (select 1 from jsonb_array_elements(old_members) as om(x) where om.x ->> 'id' = t.m ->> 'id')
          and exists (select 1 from jsonb_array_elements(coalesce(res -> 'entries', '[]'::jsonb)) as re(x)
                      where re.x ->> 'paidBy' = t.m ->> 'id'
                         or (jsonb_typeof(re.x -> 'parts') = 'object' and re.x -> 'parts' ? (t.m ->> 'id')))), '[]'::jsonb));
    else
      res := jsonb_set(res, '{mu}', to_jsonb(now_ms));
    end if;
  end if;
  return res;
end;
$$;
revoke execute on function public.fix_future(jsonb, jsonb) from public, anon, authenticated;

create or replace function public.save_group(p_gid uuid, p_data jsonb, p_expected integer)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v integer;
  me uuid := public.uid();
  adm boolean;
  old_data jsonb;
  old_owner uuid;
begin
  if me is null then raise exception 'not signed in'; end if;
  if pg_column_size(p_data) > 1000000 then raise exception 'group too large'; end if;
  adm := exists (select 1 from public.app_admins a where a.user_id = me);

  if p_expected = 0 then
    if (select count(*) from public.groups g where g.owner = me) >= 200 then
      raise exception 'too many groups';
    end if;
    -- Nová skupina: není s čím porovnávat, neplatná razítka se jen srovnají na teď.
    insert into public.groups (id, data, owner)
      values (p_gid, public.protect_members(null, public.fix_future(p_data, null), me, true, adm), me)
      on conflict (id) do nothing returning version into v;
    if v is null then return -1; end if;
    insert into public.group_members (group_id, user_id) values (p_gid, me);
    return v;
  end if;

  if not exists (select 1 from public.group_members m where m.group_id = p_gid and m.user_id = me) then
    raise exception 'forbidden';
  end if;
  select g.data, g.owner into old_data, old_owner from public.groups g where g.id = p_gid for update;
  -- Razítka z budoucnosti (špatné hodiny zařízení): proti uloženým datům, viz fix_future.
  p_data := public.fix_future(p_data, old_data);
  update public.groups g
    set data = public.protect_members(old_data, p_data, me, adm or coalesce(old_owner = me, false), adm),
        version = g.version + 1, updated_at = now()
    where g.id = p_gid and g.version = p_expected
    returning g.version into v;
  return coalesce(v, -1);
end;
$$;
revoke execute on function public.save_group(uuid, jsonb, integer) from public, anon;
grant execute on function public.save_group(uuid, jsonb, integer) to authenticated;

-- Jednorázově: neplatná budoucí razítka v uložených skupinách srovnáme na teď.
-- Verzi zvyšujeme, aby si opravená data stáhla všechna zařízení (jinak by se o změně dozvěděla až při další úpravě
-- a do té doby by si držela razítka z budoucnosti). Zvýšená verze zároveň vytvoří novou zálohu (backup_groups).
update public.groups g
  set data = public.fix_future(g.data, null), version = g.version + 1, updated_at = now()
  where public.fix_future(g.data, null) is distinct from g.data;
