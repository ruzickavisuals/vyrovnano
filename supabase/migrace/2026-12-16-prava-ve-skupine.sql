-- Práva ve skupině (16. 12. 2026).
-- 1) Nastavení skupiny (název, ikona, barva, měna, konec akce, kategorie) a záznamy cizích členů mění jen vlastník
--    skupiny nebo správce aplikace. Pokus běžného člena se tiše vrátí na uložený stav.
-- 2) Záznam (výdaj, příjem, převod) smí smazat jen ten, kdo ho zadal, vlastník skupiny nebo správce aplikace.
--    Pokus smazat cizí záznam skončí chybou 'foreign delete'; aplikace smazané záznamy vrátí a vysvětlí proč.
-- Skupinu samotnou smazat nejde: jde jen opustit (leave_group) a zmizí, až ji opustí poslední člen.
-- Předpoklad: migrace 2026-12-13 až 2026-12-15. Starší aplikace fungují dál, jen jim server cizí smazání odmítne.

-- Nastavení skupiny a záznamy cizích členů: běžný člen je nezmění. p_can = vlastník skupiny nebo správce aplikace.
-- Běžný člen smí: upravit svůj vlastní záznam člena (nebo volného člena, kterého si právě přebírá), přidat nového
-- člena a odebrat sám sebe. Název, ikona, barva, měna, konec akce a kategorie se mu vrátí na uložený stav.
-- Pravidelné platby (rec) chráněné nejsou: posouvá je zařízení kteréhokoli člena, když zapisuje splatnou platbu.
-- Když se něco vrátilo, zvedne se razítko nastavení (mu), aby si opravený stav stáhla všechna zařízení.
create or replace function public.protect_group(p_old jsonb, p_new jsonb, p_me uuid, p_can boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  mine text := p_me::text;
  k text;
  changed boolean := false;
  res jsonb := '[]'::jsonb;
  m jsonb;
  o jsonb;
begin
  if p_can or p_old is null then return p_new; end if;
  foreach k in array array['name', 'emoji', 'color', 'currency', 'ends', 'cats', 'catx'] loop
    if (p_new -> k) is distinct from (p_old -> k) then
      if p_old ? k then p_new := jsonb_set(p_new, array[k], p_old -> k); else p_new := p_new - k; end if;
      changed := true;
    end if;
  end loop;
  if jsonb_typeof(p_new -> 'members') = 'array' and jsonb_typeof(p_old -> 'members') = 'array' then
    for m in select t.val from jsonb_array_elements(p_new -> 'members') as t(val) loop
      o := null;
      select t.val into o from jsonb_array_elements(p_old -> 'members') as t(val)
        where t.val ->> 'id' = m ->> 'id' limit 1;
      if o is not null and coalesce(o ->> 'uid', '') <> mine and coalesce(m ->> 'uid', '') <> mine
         and (m - 'uid') <> (o - 'uid') then
        m := (o - 'uid') || case when m ? 'uid' then jsonb_build_object('uid', m -> 'uid') else '{}'::jsonb end;
        changed := true;
      end if;
      res := res || jsonb_build_array(m);
    end loop;
    for o in select t.val from jsonb_array_elements(p_old -> 'members') as t(val) loop
      if coalesce(o ->> 'uid', '') <> mine
         and not exists (select 1 from jsonb_array_elements(res) as t(val) where t.val ->> 'id' = o ->> 'id') then
        res := res || jsonb_build_array(o);
        changed := true;
      end if;
    end loop;
    if changed then p_new := jsonb_set(p_new, '{members}', res); end if;
  end if;
  if changed then
    p_new := jsonb_set(p_new, '{mu}', to_jsonb(greatest(
      case when jsonb_typeof(p_new -> 'mu') = 'number' then (p_new ->> 'mu')::numeric::bigint else 0 end + 1,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint)));
  end if;
  return p_new;
end;
$$;
revoke execute on function public.protect_group(jsonb, jsonb, uuid, boolean) from public, anon, authenticated;

-- Mazání záznamů: běžný člen smí smazat jen záznam, který sám zadal (cb = jeho člen ve skupině; starší záznamy
-- bez cb se řídí tím, kdo platil). Pokus smazat cizí záznam skončí chybou 'foreign delete' a neuloží se nic.
-- Kdo záznam zadal (cb), se u existujícího záznamu nedá změnit ani doplnit.
create or replace function public.protect_entries(p_old jsonb, p_new jsonb, p_me uuid, p_can boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  mine text := p_me::text;
  my_ids text[];
  old_map jsonb;
  new_map jsonb;
  fixed jsonb;
begin
  if p_can or p_old is null or jsonb_typeof(p_old -> 'entries') is distinct from 'array'
     or jsonb_typeof(p_new -> 'entries') is distinct from 'array' then
    return p_new;
  end if;
  select coalesce(array_agg(distinct t.val ->> 'id'), '{}'::text[]) into my_ids
  from (
    select val from jsonb_array_elements(case when jsonb_typeof(p_old -> 'members') = 'array' then p_old -> 'members' else '[]'::jsonb end) as a(val)
    union all
    select val from jsonb_array_elements(case when jsonb_typeof(p_new -> 'members') = 'array' then p_new -> 'members' else '[]'::jsonb end) as b(val)
  ) t
  where t.val ->> 'uid' = mine and t.val ->> 'id' is not null;
  old_map := public.entry_map(p_old);
  new_map := public.entry_map(p_new);
  if exists (
    select 1 from jsonb_each(old_map) as o(id, e)
    where not (new_map ? o.id)
      and not (coalesce(o.e ->> 'cb', o.e ->> 'paidBy', '') = any(my_ids))
  ) then
    raise exception 'foreign delete';
  end if;
  select coalesce(jsonb_agg(case
      when o.e is null or (o.e -> 'cb') is not distinct from (n.e -> 'cb') then n.e
      when o.e ? 'cb' then jsonb_set(n.e, '{cb}', o.e -> 'cb')
      else n.e - 'cb' end order by n.ord), '[]'::jsonb)
    into fixed
  from jsonb_array_elements(p_new -> 'entries') with ordinality as n(e, ord)
  left join lateral (select old_map -> (n.e ->> 'id') as e) o on true;
  if fixed is distinct from (p_new -> 'entries') then p_new := jsonb_set(p_new, '{entries}', fixed); end if;
  return p_new;
end;
$$;
revoke execute on function public.protect_entries(jsonb, jsonb, uuid, boolean) from public, anon, authenticated;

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
  nd jsonb;
  df record;
  kind text;
  restore_at timestamptz;
begin
  if me is null then raise exception 'not signed in'; end if;
  if pg_column_size(p_data) > 1000000 then raise exception 'group too large'; end if;
  adm := public.is_admin_mfa(me);
  -- Obnova ze zálohy: aplikace přidá do dat čas zálohy ('restore'). Do skupiny se neukládá.
  if jsonb_typeof(p_data -> 'restore') = 'string' then
    begin restore_at := (p_data ->> 'restore')::timestamptz; exception when others then restore_at := null; end;
  end if;
  p_data := p_data - 'restore';

  if p_expected = 0 then
    if (select count(*) from public.groups g where g.owner = me) >= 200 then
      raise exception 'too many groups';
    end if;
    -- Nová skupina: není s čím porovnávat, neplatná razítka se jen srovnají na teď.
    nd := public.protect_members(null, public.fix_future(p_data, null), me, true, adm);
    nd := jsonb_set(nd, '{log}', public.merge_log(null, nd));
    insert into public.groups (id, data, owner)
      values (p_gid, nd, me)
      on conflict (id) do nothing returning version into v;
    if v is null then return -1; end if;
    insert into public.group_members (group_id, user_id) values (p_gid, me);
    insert into public.group_audit (group_id, user_id, version, kind, added)
      select p_gid, me, v, 'create', count(*) from jsonb_object_keys(public.entry_map(nd));
    return v;
  end if;

  if not exists (select 1 from public.group_members m where m.group_id = p_gid and m.user_id = me) then
    raise exception 'forbidden';
  end if;
  select g.data, g.owner into old_data, old_owner from public.groups g where g.id = p_gid for update;
  -- Razítka z budoucnosti (špatné hodiny zařízení): proti uloženým datům, viz fix_future.
  p_data := public.fix_future(p_data, old_data);
  -- Historie jen přibývá: sloučí se s uloženou a uložené záznamy zůstanou, jak byly.
  p_data := jsonb_set(p_data, '{log}', public.merge_log(old_data, p_data));
  nd := public.protect_members(old_data, p_data, me, adm or coalesce(old_owner = me, false), adm);
  -- Práva ve skupině: nastavení a cizí členy mění jen vlastník skupiny nebo správce aplikace,
  -- cizí záznam smí smazat jen ten, kdo ho zadal (jinak 'foreign delete').
  nd := public.protect_group(old_data, nd, me, adm or coalesce(old_owner = me, false));
  nd := public.protect_entries(old_data, nd, me, adm or coalesce(old_owner = me, false));

  select * into df from public.entries_diff(old_data, nd);
  kind := public.check_mass_delete(p_gid, old_data, nd, df.removed_ids, restore_at);

  update public.groups g
    set data = nd, version = g.version + 1, updated_at = now()
    where g.id = p_gid and g.version = p_expected
    returning g.version into v;
  if v is null then return -1; end if;
  insert into public.group_audit (group_id, user_id, version, kind, added, removed, changed, removed_ids)
    values (p_gid, me, v, case when kind = 'restore' then 'restore' else 'save' end,
            df.added, coalesce(cardinality(df.removed_ids), 0), df.changed, coalesce(df.removed_ids[1:50], '{}'));
  return v;
end;
$$;
revoke execute on function public.save_group(uuid, jsonb, integer) from public, anon;
grant execute on function public.save_group(uuid, jsonb, integer) to authenticated;
