-- Vyrovnáno: databáze pro účty a sdílené skupiny.
-- Vložte celé do Supabase → SQL Editor → New query a stiskněte Run.
-- Skript jde bezpečně spustit opakovaně.

-- Úklid po starší verzi bez účtů (pokud jste ji někdy spustili).
drop function if exists public.get_group(text);
drop function if exists public.save_group(text, jsonb, integer);
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'groups'
               and column_name = 'id' and data_type = 'text') then
    drop table public.groups;
  end if;
end $$;

-- Skupina = jeden dokument s výdaji. Pozvánka je dlouhý náhodný kód.
create table if not exists public.groups (
  id uuid primary key,
  data jsonb not null,
  version integer not null default 1,
  invite text not null unique default replace(gen_random_uuid()::text, '-', ''),
  owner uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Kdo má ke které skupině přístup.
create table if not exists public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists group_members_user on public.group_members (user_id);

-- Tabulky nejsou přístupné napřímo nikomu. Vše jde jen přes funkce níže,
-- a každá z nich si ověřuje přihlášeného uživatele a jeho členství.
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
revoke all on public.groups, public.group_members from anon, authenticated;

-- Přihlášený uživatel s ohledem na dvoufázové ověření: kdo ho má zapnuté, musí mít relaci
-- ověřenou i kódem (aal2). Jinak se funkce chovají, jako by nebyl přihlášen vůbec –
-- samotné heslo tedy k datům nestačí, ani při volání serveru napřímo.
create or replace function public.uid()
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then return null; end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2'
     and exists (select 1 from auth.mfa_factors f where f.user_id = me and f.status::text = 'verified') then
    -- Chyba místo prázdného výsledku: aplikace tak pozná, že má požádat o kód, a neukáže „žádné skupiny“.
    raise exception 'mfa required';
  end if;
  return me;
end;
$$;
revoke execute on function public.uid() from public, anon, authenticated;

-- Moje skupiny (jen ty, kde jsem členem).
create or replace function public.my_groups()
returns table (id uuid, data jsonb, version integer, invite text, is_owner boolean)
language sql stable security definer set search_path = ''
as $$
  select g.id, g.data, g.version, g.invite, coalesce(g.owner = public.uid(), false)
  from public.groups g
  join public.group_members m on m.group_id = g.id
  where m.user_id = public.uid();
$$;

-- Jedna skupina; nečlen nedostane nic.
create or replace function public.get_group(p_gid uuid)
returns table (data jsonb, version integer, invite text, is_owner boolean)
language sql stable security definer set search_path = ''
as $$
  select g.data, g.version, g.invite, coalesce(g.owner = public.uid(), false)
  from public.groups g
  join public.group_members m on m.group_id = g.id
  where g.id = p_gid and m.user_id = public.uid();
$$;

-- Účty, které mají ke skupině přístup (vidí jen člen).
create or replace function public.group_user_ids(p_gid uuid)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select m.user_id from public.group_members m
  where m.group_id = p_gid
    and exists (select 1 from public.group_members x where x.group_id = p_gid and x.user_id = public.uid());
$$;

-- Uložení. p_expected = 0 zakládá novou skupinu; jinak uloží jen tehdy,
-- když mezitím nikdo neuložil novější verzi. Vrací číslo verze, nebo -1 při kolizi.
create or replace function public.save_group(p_gid uuid, p_data jsonb, p_expected integer)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v integer;
  me uuid := public.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  if pg_column_size(p_data) > 1000000 then raise exception 'group too large'; end if;

  if p_expected = 0 then
    if (select count(*) from public.groups g where g.owner = me) >= 200 then
      raise exception 'too many groups';
    end if;
    insert into public.groups (id, data, owner) values (p_gid, p_data, me)
      on conflict (id) do nothing returning version into v;
    if v is null then return -1; end if;
    insert into public.group_members (group_id, user_id) values (p_gid, me);
    return v;
  end if;

  if not exists (select 1 from public.group_members m where m.group_id = p_gid and m.user_id = me) then
    raise exception 'forbidden';
  end if;
  update public.groups g
    set data = p_data, version = g.version + 1, updated_at = now()
    where g.id = p_gid and g.version = p_expected
    returning g.version into v;
  return coalesce(v, -1);
end;
$$;

-- Připojení přes pozvánku. Neplatný kód nevrátí nic.
create or replace function public.join_group(p_token text)
returns table (id uuid, data jsonb, version integer, invite text, is_owner boolean)
language sql volatile security definer set search_path = ''
as $$
  insert into public.group_members (group_id, user_id)
    select g.id, public.uid() from public.groups g
    where g.invite = p_token and public.uid() is not null and length(p_token) >= 32
      and (select count(*) from public.group_members m where m.group_id = g.id) < 100
  on conflict do nothing;

  select g.id, g.data, g.version, g.invite, coalesce(g.owner = public.uid(), false)
  from public.groups g
  join public.group_members m on m.group_id = g.id and m.user_id = public.uid()
  where g.invite = p_token;
$$;

-- Opuštění skupiny. Poslední člen ji tím smaže; odchází-li vlastník, předá ji nejstaršímu členovi.
create or replace function public.leave_group(p_gid uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := public.uid();
begin
  delete from public.group_members m where m.group_id = p_gid and m.user_id = me;
  if not found then return; end if;
  if not exists (select 1 from public.group_members m where m.group_id = p_gid) then
    delete from public.groups g where g.id = p_gid;
  else
    update public.groups g
      set owner = (select m.user_id from public.group_members m where m.group_id = p_gid order by m.joined_at limit 1)
      where g.id = p_gid and (g.owner = me or g.owner is null);
  end if;
end;
$$;

-- Zrušení staré pozvánky a vytvoření nové (jen vlastník).
create or replace function public.reset_invite(p_gid uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare t text;
begin
  update public.groups g set invite = replace(gen_random_uuid()::text, '-', '')
    where g.id = p_gid and g.owner = public.uid()
    returning g.invite into t;
  if t is null then raise exception 'forbidden'; end if;
  return t;
end;
$$;

-- Odebrání přístupu jinému účtu (jen vlastník). Zároveň zruší starou pozvánku,
-- aby se odebraný nemohl vrátit starým odkazem. Vrací novou pozvánku.
create or replace function public.kick_member(p_gid uuid, p_user uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare t text;
begin
  if p_user = public.uid() then raise exception 'use leave_group'; end if;
  update public.groups g set invite = replace(gen_random_uuid()::text, '-', '')
    where g.id = p_gid and g.owner = public.uid()
    returning g.invite into t;
  if t is null then raise exception 'forbidden'; end if;
  delete from public.group_members m where m.group_id = p_gid and m.user_id = p_user;
  return t;
end;
$$;

-- Smazání vlastního účtu. Skupiny, kde jsem jediný, zmizí; ostatní zůstanou zbylým členům.
create or replace function public.delete_account()
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := public.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  delete from public.groups g
    where exists (select 1 from public.group_members m where m.group_id = g.id and m.user_id = me)
      and not exists (select 1 from public.group_members m where m.group_id = g.id and m.user_id <> me);
  update public.groups g
    set owner = (select m.user_id from public.group_members m
                 where m.group_id = g.id and m.user_id <> me order by m.joined_at limit 1)
    where g.owner = me;
  delete from auth.users u where u.id = me;
end;
$$;

-- ===== Správce aplikace a ochrana čísel účtů =====
-- Správce se přidává ručně v SQL Editoru (záměrně ne z aplikace):
--   insert into public.app_admins (user_id) select id from auth.users where email = 'váš e-mail';
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;

-- Správce bez dvoufázového ověření (aal1) práva správce nemá, dokud se kódem neověří.
create or replace function public.is_admin_mfa(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_user is not null
     and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
     and exists (select 1 from public.app_admins a where a.user_id = p_user);
$$;
revoke execute on function public.is_admin_mfa(uuid) from public, anon, authenticated;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_admin_mfa(public.uid());
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;



-- Hlídá dvě věci u členů skupiny při každém uložení:
--  1) propojení člena s účtem (uid): běžný uživatel smí jen přivlastnit volného člena sobě
--     nebo své propojení zrušit; cizí propojení mění jen vlastník skupiny nebo správce;
--  2) číslo účtu (iban): mění ho jen ten, komu člen patří, nebo správce.
-- Nedovolená změna se neodmítá, ale tiše vrátí na původní hodnotu, aby se zařízení nezasekla.
create or replace function public.protect_members(p_old jsonb, p_new jsonb, p_me uuid, p_can_uid boolean, p_can_iban boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  res jsonb := '[]'::jsonb;
  m jsonb;
  o jsonb;
  fixed jsonb;
  changed boolean := false;
  mine text := p_me::text;
begin
  if (p_can_uid and p_can_iban) or jsonb_typeof(p_new -> 'members') is distinct from 'array' then
    return p_new;
  end if;
  for m in select t.val from jsonb_array_elements(p_new -> 'members') as t(val) loop
    o := null;
    if jsonb_typeof(p_old -> 'members') = 'array' then
      select t.val into o from jsonb_array_elements(p_old -> 'members') as t(val)
        where t.val ->> 'id' = m ->> 'id' limit 1;
    end if;
    fixed := m;

    if not p_can_uid and coalesce(m ->> 'uid', '') <> coalesce(o ->> 'uid', '') then
      if not ((coalesce(o ->> 'uid', '') = '' and m ->> 'uid' = mine)
           or (o ->> 'uid' = mine and coalesce(m ->> 'uid', '') = '')) then
        fixed := fixed - 'uid';
        if coalesce(o ->> 'uid', '') <> '' then fixed := fixed || jsonb_build_object('uid', o -> 'uid'); end if;
        changed := true;
      end if;
    end if;

    -- Číslo účtu smí měnit jen ten, komu člen patří (nebo patřil těsně před touto změnou – při odpojení se od člena).
    if not p_can_iban and coalesce(m ->> 'iban', '') <> coalesce(o ->> 'iban', '')
       and coalesce(fixed ->> 'uid', '') <> mine and coalesce(o ->> 'uid', '') <> mine then
      fixed := fixed - 'iban';
      if coalesce(o ->> 'iban', '') <> '' then fixed := fixed || jsonb_build_object('iban', o -> 'iban'); end if;
      changed := true;
    end if;

    res := res || jsonb_build_array(fixed);
  end loop;

  if changed then
    p_new := jsonb_set(p_new, '{members}', res);
    -- Novější časové razítko zajistí, že opravenou verzi převezmou všechna zařízení.
    p_new := jsonb_set(p_new, '{mu}', to_jsonb(greatest(
      case when jsonb_typeof(p_new -> 'mu') = 'number' then (p_new ->> 'mu')::numeric::bigint else 0 end + 1,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint)));
  end if;
  return p_new;
end;
$$;
revoke execute on function public.protect_members(jsonb, jsonb, uuid, boolean, boolean) from public, anon, authenticated;

-- Časová razítka: razítko víc než 10 minut v budoucnosti (špatné hodiny zařízení) je neplatné. server_time slouží
-- aplikaci k opravě hodin; fix_future v save_group nechá s neplatným razítkem uloženou verzi téže položky,
-- a jen když žádná není, srovná razítko na teď. Podrobně v supabase/migrace/2026-12-13-casova-razitka.sql.
create or replace function public.server_time()
returns bigint
language sql volatile set search_path = ''
as $$
  select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;
revoke execute on function public.server_time() from public, anon;
grant execute on function public.server_time() to authenticated;

create or replace function public.fix_future(p_new jsonb, p_old jsonb)
returns jsonb
language plpgsql volatile set search_path = ''
as $$
declare
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  lim numeric := now_ms + 600000; -- 10 minut
  res jsonb := p_new;
  old_entries jsonb := public.entry_map(p_old); -- id → uložený záznam
  old_dead jsonb := case when jsonb_typeof(p_old -> 'dead') = 'object' then p_old -> 'dead' else '{}'::jsonb end;
  new_dead jsonb := case when jsonb_typeof(p_new -> 'dead') = 'object' then p_new -> 'dead' else '{}'::jsonb end;
  revived text[];
  k_name text;
  have jsonb;
  refs jsonb;
  bad_mu boolean := coalesce(jsonb_typeof(p_new -> 'mu') = 'number' and (p_new ->> 'mu')::numeric > lim, false);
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

  -- Záznamy: neplatné razítko → uložená verze beze změny; smazaný zůstane smazaný; nový dostane „teď“.
  if jsonb_typeof(p_new -> 'entries') = 'array' then
    with s as (
      select t.x, t.ord, t.x ->> 'id' as id,
             coalesce(jsonb_typeof(t.x -> 'u') = 'number' and (t.x ->> 'u')::numeric > lim, false) as fut
      from jsonb_array_elements(p_new -> 'entries') with ordinality as t(x, ord)
    )
    select
      coalesce(jsonb_agg(case when not s.fut then s.x
                              when old_entries ? s.id then old_entries -> s.id
                              else jsonb_set(s.x, '{u}', to_jsonb(now_ms)) end order by s.ord)
               filter (where not (s.fut and not coalesce(old_entries ? s.id, false) and coalesce(old_dead ? s.id, false))), '[]'::jsonb),
      new_dead || coalesce(jsonb_object_agg(s.id, old_dead -> s.id)
               filter (where s.fut and not coalesce(old_entries ? s.id, false) and coalesce(old_dead ? s.id, false)), '{}'::jsonb)
      into have, new_dead
    from s;
    res := jsonb_set(res, '{entries}', have);
  end if;

  -- Smazané záznamy s neplatným razítkem: uložené smazání zůstane; uložený záznam neplatné smazání přežije; jinak „teď“.
  select coalesce(array_agg(d.key), '{}') into revived
    from jsonb_each(new_dead) as d
    where jsonb_typeof(d.value) = 'number' and (d.value #>> '{}')::numeric > lim and not (old_dead ? d.key) and old_entries ? d.key;
  select coalesce(jsonb_object_agg(d.key, case
           when not (jsonb_typeof(d.value) = 'number' and (d.value #>> '{}')::numeric > lim) then d.value
           when old_dead ? d.key then old_dead -> d.key
           else to_jsonb(now_ms) end) filter (where not (d.key = any(revived))), '{}'::jsonb)
    into new_dead
    from jsonb_each(new_dead) as d;
  if cardinality(revived) > 0 then
    have := public.entry_map(res);
    res := jsonb_set(res, '{entries}', coalesce(res -> 'entries', '[]'::jsonb) || coalesce((
      select jsonb_agg(old_entries -> u.k order by u.o) from unnest(revived) with ordinality as u(k, o) where not (have ? u.k)), '[]'::jsonb));
  end if;
  if jsonb_typeof(p_new -> 'dead') = 'object' or new_dead <> '{}'::jsonb then
    res := jsonb_set(res, '{dead}', new_dead);
  end if;

  -- Nastavení skupiny (mu): s neplatným mu zůstane uložené nastavení. Členy doplníme jen o nové, na které
  -- odkazuje některý záznam (plátce nebo podíl) – odebraný člen bez záznamů se tak nevrátí. protect_members je pak zkontroluje.
  if bad_mu then
    if jsonb_typeof(p_old -> 'mu') = 'number' then
      foreach k_name in array array['name', 'emoji', 'color', 'currency', 'rec', 'ends', 'cats', 'catx', 'mu'] loop
        if p_old ? k_name then res := jsonb_set(res, array[k_name], p_old -> k_name); else res := res - k_name; end if;
      end loop;
      select coalesce(jsonb_object_agg(r.id, true), '{}'::jsonb) into refs from (
        select re.x ->> 'paidBy' as id from jsonb_array_elements(coalesce(res -> 'entries', '[]'::jsonb)) as re(x) where jsonb_typeof(re.x -> 'paidBy') = 'string'
        union
        select jsonb_object_keys(re.x -> 'parts') from jsonb_array_elements(coalesce(res -> 'entries', '[]'::jsonb)) as re(x) where jsonb_typeof(re.x -> 'parts') = 'object'
      ) r where r.id is not null;
      res := jsonb_set(res, '{members}', old_members || coalesce((
        select jsonb_agg(t.m order by t.ord)
        from jsonb_array_elements(case when jsonb_typeof(p_new -> 'members') = 'array' then p_new -> 'members' else '[]'::jsonb end)
          with ordinality as t(m, ord)
        where not exists (select 1 from jsonb_array_elements(old_members) as om(x) where om.x ->> 'id' = t.m ->> 'id')
          and refs ? (t.m ->> 'id')), '[]'::jsonb));
    else
      res := jsonb_set(res, '{mu}', to_jsonb(now_ms));
    end if;
  end if;
  return res;
end;
$$;
revoke execute on function public.fix_future(jsonb, jsonb) from public, anon, authenticated;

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

-- ===== Notifikace =====
-- Zařízení, která si notifikace zapnula. Čte je jen serverová funkce „notify“.
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

-- Klíče, které si serverová funkce sama vygeneruje. Nikdo jiný k nim nesmí.
create table if not exists public.app_secrets (
  name text primary key,
  value jsonb not null
);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := public.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 or length(p_p256dh) > 200 or length(p_auth) > 100 then
    raise exception 'invalid subscription';
  end if;
  if (select count(*) from public.push_subscriptions s where s.user_id = me) >= 20 then
    delete from public.push_subscriptions s where s.user_id = me
      and s.endpoint = (select x.endpoint from public.push_subscriptions x where x.user_id = me order by x.created_at limit 1);
  end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values (p_endpoint, me, p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = me, p256dh = excluded.p256dh, auth = excluded.auth;
end;
$$;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.push_subscriptions s where s.endpoint = p_endpoint and s.user_id = public.uid();
$$;

revoke execute on function public.save_push_subscription(text, text, text), public.delete_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text), public.delete_push_subscription(text) to authenticated;

-- Volby notifikací (co komu má chodit). Čte je serverová funkce „notify“.
create table if not exists public.user_prefs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  notify jsonb not null default '{}'::jsonb
);
alter table public.user_prefs enable row level security;
revoke all on public.user_prefs from anon, authenticated;

create or replace function public.get_notify_prefs()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce((select p.notify from public.user_prefs p where p.user_id = public.uid()), '{}'::jsonb);
$$;

create or replace function public.set_notify_prefs(p_prefs jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := public.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  if jsonb_typeof(p_prefs) <> 'object' or pg_column_size(p_prefs) > 2000 then raise exception 'invalid prefs'; end if;
  insert into public.user_prefs (user_id, notify) values (me, p_prefs)
    on conflict (user_id) do update set notify = excluded.notify;
end;
$$;

revoke execute on function public.get_notify_prefs(), public.set_notify_prefs(jsonb) from public, anon;
grant execute on function public.get_notify_prefs(), public.set_notify_prefs(jsonb) to authenticated;

-- ===== Zálohy =====
-- Každých 15 minut se uloží kopie každé skupiny, která se od poslední zálohy změnila.
-- Uchovává se posledních 48 verzí na skupinu a k tomu jedna verze z každého dne za posledních 30 dní.
-- Zálohy smazaných skupin zůstávají 30 dní (obnovit je může jen správce projektu).
create table if not exists public.group_backups (
  group_id uuid not null,
  taken_at timestamptz not null default now(),
  version integer not null,
  data jsonb not null,
  primary key (group_id, taken_at)
);
alter table public.group_backups enable row level security;
revoke all on public.group_backups from anon, authenticated;

-- Záznam o uloženích skupin a o notifikacích od uživatelů; backup_groups je uklízí (stejné jako migrace 2026-12-14-bezpecnost.sql).
-- Píše do něj jen server (save_group); členové ho čtou přes list_audit. Uchovává se 180 dní (backup_groups).
create table if not exists public.group_audit (
  id bigserial primary key,
  group_id uuid not null,
  user_id uuid,
  at timestamptz not null default now(),
  version integer not null,
  kind text not null default 'save', -- create | save | restore
  added integer not null default 0,
  removed integer not null default 0,
  changed integer not null default 0,
  removed_ids text[] not null default '{}'
);
create index if not exists group_audit_group on public.group_audit (group_id, at desc);
alter table public.group_audit enable row level security;
revoke all on public.group_audit from anon, authenticated;

-- Notifikace od uživatelů (omezení počtu, viz notify_allow).
create table if not exists public.notify_log (
  id bigserial primary key,
  user_id uuid not null,
  at timestamptz not null default now()
);
create index if not exists notify_log_user on public.notify_log (user_id, at);
alter table public.notify_log enable row level security;
revoke all on public.notify_log from anon, authenticated;

create or replace function public.backup_groups()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.group_backups (group_id, version, data)
    select g.id, g.version, g.data from public.groups g
    where not exists (select 1 from public.group_backups b where b.group_id = g.id and b.version = g.version);

  -- Necháváme posledních 48 verzí každé skupiny a k tomu poslední verzi z každého dne za 30 dní zpět.
  delete from public.group_backups b
    using (select x.group_id, x.taken_at,
                  row_number() over (partition by x.group_id order by x.taken_at desc) as rn,
                  row_number() over (partition by x.group_id, (x.taken_at at time zone 'Europe/Prague')::date order by x.taken_at desc) as in_day
           from public.group_backups x) old
    where b.group_id = old.group_id and b.taken_at = old.taken_at and old.rn > 48
      and not (old.in_day = 1 and b.taken_at > now() - interval '30 days');

  delete from public.group_backups b
    where b.taken_at < now() - interval '30 days'
      and not exists (select 1 from public.groups g where g.id = b.group_id);

  delete from public.group_audit a where a.at < now() - interval '180 days';
  delete from public.notify_log n where n.at < now() - interval '2 days';
end;
$$;
revoke execute on function public.backup_groups() from public, anon, authenticated;

-- Jen číslo verze skupiny (pro člena): levná kontrola, jestli se něco změnilo.
create or replace function public.group_version(p_gid uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select g.version from public.groups g
  join public.group_members m on m.group_id = g.id
  where g.id = p_gid and m.user_id = public.uid();
$$;
revoke execute on function public.group_version(uuid) from public, anon;
grant execute on function public.group_version(uuid) to authenticated;

-- Seznam záloh skupiny (jen pro člena).
create or replace function public.list_backups(p_gid uuid)
returns table (taken_at timestamptz, entries integer)
language sql stable security definer set search_path = ''
as $$
  select b.taken_at, coalesce(jsonb_array_length(b.data -> 'entries'), 0)
  from public.group_backups b
  where b.group_id = p_gid
    and exists (select 1 from public.group_members m where m.group_id = p_gid and m.user_id = public.uid())
  order by b.taken_at desc;
$$;

-- Obsah jedné zálohy (jen pro člena).
create or replace function public.get_backup(p_gid uuid, p_taken_at timestamptz)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select b.data from public.group_backups b
  where b.group_id = p_gid and b.taken_at = p_taken_at
    and exists (select 1 from public.group_members m where m.group_id = p_gid and m.user_id = public.uid());
$$;

revoke execute on function public.list_backups(uuid), public.get_backup(uuid, timestamptz) from public, anon;
grant execute on function public.list_backups(uuid), public.get_backup(uuid, timestamptz) to authenticated;

-- Hodinový plánovač (rozšíření pg_cron je součástí Supabase). Opakované spuštění úlohu jen přepíše.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
select cron.unschedule(jobid) from cron.job where jobname = 'vyrovnano-hodinova-zaloha';
select cron.schedule('vyrovnano-zaloha', '*/15 * * * *', 'select public.backup_groups()');
-- První záloha hned teď.
select public.backup_groups();

-- Funkce smí volat jen přihlášený uživatel, nikdy anonymní návštěvník.
revoke execute on function
  public.my_groups(), public.get_group(uuid), public.group_user_ids(uuid),
  public.save_group(uuid, jsonb, integer), public.join_group(text), public.leave_group(uuid),
  public.reset_invite(uuid), public.kick_member(uuid, uuid), public.delete_account()
  from public, anon;
grant execute on function
  public.my_groups(), public.get_group(uuid), public.group_user_ids(uuid),
  public.save_group(uuid, jsonb, integer), public.join_group(text), public.leave_group(uuid),
  public.reset_invite(uuid), public.kick_member(uuid, uuid), public.delete_account()
  to authenticated;

-- ===== Automatické připomínky =====
-- Každý den v 8:00 UTC (9:00 v zimě, 10:00 v létě) zavolá databáze funkci „notify“. Ta pošle
-- měsíční přehled dluhů (v den, který si kdo zvolil), upomínky na staré dluhy a vyúčtování po konci akce.
-- Prokazuje se náhodným heslem, které si databáze sama vygenerovala a které zná jen ona a serverová funkce.
create extension if not exists pg_net;
insert into public.app_secrets (name, value)
  values ('cron', jsonb_build_object('key', encode(extensions.gen_random_bytes(32), 'hex')))
  on conflict (name) do nothing;

drop function if exists public.monthly_reminder(text, boolean);
create or replace function public.daily_reminders(p_only text default '', p_dry boolean default false, p_force text default '')
returns bigint
language sql security definer set search_path = ''
as $$
  select net.http_post(
    url := 'https://pfikocjcjleshidgwapi.supabase.co/functions/v1/notify',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-key', (select s.value ->> 'key' from public.app_secrets s where s.name = 'cron')),
    body := jsonb_build_object('only', p_only, 'dry', p_dry, 'force', p_force),
    timeout_milliseconds := 30000);
$$;
revoke execute on function public.daily_reminders(text, boolean, text) from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'vyrovnano-mesicni-pripominka';
select cron.schedule('vyrovnano-denni-pripominky', '0 8 * * *', 'select public.daily_reminders()');


-- ===== Příjem záznamů z THEVISUALS Studia (stejné jako supabase/migrace/2026-11-18-studio.sql) =====
-- Vyrovnáno – příjem záznamů z THEVISUALS Studia (18. 11. 2026).
-- Studio po zapsání platby od klienta pošle do jedné určené skupiny příjem s přesným rozdělením.
-- Prokazuje se vlastním klíčem; v databázi je jen jeho otisk (SHA-256) a ID skupiny, do které smí:
--   insert into public.app_secrets (name, value) values ('studio', jsonb_build_object('hash', '<otisk>', 'group_id', '<id skupiny>'));
-- Funkce umí jen přidat, přepsat a smazat záznamy s ID „studio-…“ v té jedné skupině. Jiných záznamů,
-- členů ani jiných skupin se nedotkne. Vrací členy a kategorie skupiny, aby Studio vědělo, komu co patří.
create or replace function public.studio_sync(p_key text, p_ops jsonb default '[]'::jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s jsonb;
  gid uuid;
  d jsonb;
  entries jsonb;
  dead jsonb;
  member_ids text[];
  op jsonb;
  eid text;
  old jsonb;
  parts jsonb;
  amount bigint;
  changed integer := 0;
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000);
begin
  select a.value into s from public.app_secrets a where a.name = 'studio';
  if s is null or length(coalesce(p_key, '')) < 40
     or coalesce(s->>'hash', '') <> encode(sha256(convert_to(p_key, 'UTF8')), 'hex') then
    raise exception 'unauthorized';
  end if;
  gid := (s->>'group_id')::uuid;
  select g.data into d from public.groups g where g.id = gid for update;
  if d is null then raise exception 'group not found'; end if;

  entries := coalesce(d->'entries', '[]'::jsonb);
  dead := coalesce(d->'dead', '{}'::jsonb);
  select coalesce(array_agg(m->>'id'), '{}') into member_ids from jsonb_array_elements(coalesce(d->'members', '[]'::jsonb)) m;

  if jsonb_typeof(p_ops) = 'array' then
    if jsonb_array_length(p_ops) > 200 then raise exception 'too many operations'; end if;
    for op in select * from jsonb_array_elements(p_ops) loop
      eid := op->>'id';
      if eid is null or eid !~ '^studio-[a-z0-9-]{1,32}$' then raise exception 'bad id'; end if;
      select x into old from jsonb_array_elements(entries) x where x->>'id' = eid limit 1;

      if op->>'op' = 'delete' then
        if old is not null then
          select coalesce(jsonb_agg(x), '[]'::jsonb) into entries from jsonb_array_elements(entries) x where x->>'id' <> eid;
          dead := dead || jsonb_build_object(eid, now_ms);
          changed := changed + 1;
        end if;
        continue;
      end if;

      amount := (op->>'amount')::bigint;
      if amount is null or amount <= 0 or amount > 100000000000 then raise exception 'bad amount'; end if;
      if not (op->>'paidBy' = any(member_ids)) then raise exception 'unknown member'; end if;
      if coalesce(op->>'date', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad date'; end if;
      -- Podíly: jen členové skupiny, jen kladná celá čísla, dohromady přesně celá částka.
      select coalesce(jsonb_object_agg(p.key, (p.value)::bigint), '{}'::jsonb) into parts
        from jsonb_each_text(coalesce(op->'parts', '{}'::jsonb)) p
        where p.key = any(member_ids) and (p.value)::bigint > 0;
      if (select coalesce(sum((p.value)::bigint), 0) from jsonb_each_text(parts) p) <> amount then raise exception 'parts do not add up'; end if;

      -- Beze změny se nic nepřepisuje, aby zbytečně nerostla verze skupiny.
      if old is not null and old->>'title' = left(coalesce(op->>'title', ''), 120) and (old->>'amount')::bigint = amount
         and old->>'paidBy' = op->>'paidBy' and old->'parts' = parts and old->>'date' = op->>'date'
         and old->>'category' = left(coalesce(op->>'category', 'other'), 20) then
        continue;
      end if;

      select coalesce(jsonb_agg(x), '[]'::jsonb) into entries from jsonb_array_elements(entries) x where x->>'id' <> eid;
      entries := entries || jsonb_build_array(jsonb_build_object(
        'id', eid, 'kind', 'income', 'title', left(coalesce(op->>'title', ''), 120), 'amount', amount,
        'currency', 'CZK', 'rate', 1, 'paidBy', op->>'paidBy', 'mode', 'exact', 'parts', parts,
        'category', left(coalesce(op->>'category', 'other'), 20), 'date', op->>'date',
        'u', now_ms, 'c', coalesce((old->>'c')::bigint, now_ms)));
      changed := changed + 1;
    end loop;
  end if;

  if changed > 0 then
    d := jsonb_set(jsonb_set(d, '{entries}', entries), '{dead}', dead);
    if pg_column_size(d) > 1000000 then raise exception 'group too large'; end if;
    update public.groups g set data = d, version = g.version + 1, updated_at = now() where g.id = gid;
  end if;

  return jsonb_build_object(
    'group', d->>'name',
    'changed', changed,
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', m->>'id', 'name', m->>'name')), '[]'::jsonb) from jsonb_array_elements(coalesce(d->'members', '[]'::jsonb)) m),
    'cats', (select coalesce(jsonb_agg(jsonb_build_object('id', c->>'id', 'name', c->>'n')), '[]'::jsonb) from jsonb_array_elements(coalesce(d->'cats', '[]'::jsonb)) c),
    'entries', (select coalesce(jsonb_agg(x->>'id'), '[]'::jsonb) from jsonb_array_elements(entries) x where x->>'id' like 'studio-%'));
end;
$$;
revoke execute on function public.studio_sync(text, jsonb) from public;
grant execute on function public.studio_sync(text, jsonb) to anon, authenticated;


-- ===== Bezpečnost (stejné jako supabase/migrace/2026-12-14-bezpecnost.sql) =====
-- ===== Historie úprav jen k přidávání =====
-- Sjednocení uložené (p_old) a nové (p_new) historie podle id; u stejného id vyhrává uložený záznam.
-- Řazení podle (t, id), necháváme posledních 300 (LOG_MAX v sync.js). Záznamy se upraví jako v sanitize (sync.js):
-- platné id, kladné t (zaokrouhlené), by jen platné id, n nejvýš 60 znaků, a z povoleného výčtu, text nejvýš 300 znaků.
-- Nový záznam s časem víc než 10 minut v budoucnosti dostane čas „teď“ (jako fix_future), jinak by 300 záznamů
-- z daleké budoucnosti obsadilo historii natrvalo. Id porovnáváme bajtově (collate "C") jako aplikace.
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

-- ===== Záznam o uloženích ===== (tabulka group_audit je výš, u backup_groups)
-- Záznamy (entries) jako objekt id → záznam, aby se dalo hledat podle id (operátor ?) bez procházení celého pole.
-- Neplatné položky se přeskočí; u zdvojeného id vyhrává poslední.
create or replace function public.entry_map(p_data jsonb)
returns jsonb
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(e ->> 'id', e), '{}'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(p_data -> 'entries') = 'array' then p_data -> 'entries' else '[]'::jsonb end) as t(e)
  where jsonb_typeof(e -> 'id') = 'string';
$$;
revoke execute on function public.entry_map(jsonb) from public, anon, authenticated;

-- Rozdíl záznamů mezi dvěma verzemi skupiny: přidané, odebrané (všechna id), změněné.
-- Přes mapy id → záznam (entry_map): každé hledání je jedno vyhledání v objektu, celé porovnání je tak lineární
-- i u 5000 záznamů (dřív vnořené smyčky). Obsah se porovnává jako jsonb, na pořadí klíčů nezáleží.
create or replace function public.entries_diff(p_old jsonb, p_new jsonb,
  out added integer, out removed_ids text[], out changed integer)
language plpgsql immutable set search_path = ''
as $$
declare o jsonb := public.entry_map(p_old); n jsonb := public.entry_map(p_new);
begin
  select count(*) into added from jsonb_object_keys(n) k where not (o ? k);
  select coalesce(array_agg(k order by k), '{}') into removed_ids from jsonb_object_keys(o) k where not (n ? k);
  select count(*) into changed from jsonb_each(o) x where (n ? x.key) and (n -> x.key) <> x.value;
end;
$$;
revoke execute on function public.entries_diff(jsonb, jsonb) from public, anon, authenticated;

-- Posledních 200 uložení skupiny (jen pro člena).
create or replace function public.list_audit(p_gid uuid)
returns table (at timestamptz, user_id uuid, version integer, kind text, added integer, removed integer, changed integer, removed_ids text[])
language sql stable security definer set search_path = ''
as $$
  select a.at, a.user_id, a.version, a.kind, a.added, a.removed, a.changed, a.removed_ids
  from public.group_audit a
  where a.group_id = p_gid
    and exists (select 1 from public.group_members m where m.group_id = p_gid and m.user_id = public.uid())
  order by a.at desc, a.id desc
  limit 200;
$$;
revoke execute on function public.list_audit(uuid) from public, anon;
grant execute on function public.list_audit(uuid) to authenticated;

-- Pojistka proti hromadnému smazání. Vrací 'ok', 'restore' (výslovná obnova ze zálohy), nebo vyhodí 'mass delete'.
-- Velké smazání = víc než 50 odebraných záznamů a zároveň víc než 30 % záznamů skupiny.
-- Obnova: aplikace pošle čas zálohy (p_restore). Projde, jen když ta záloha skupiny existuje a výsledek obsahuje
-- všechny její záznamy; pak smí odebrat cokoli, co přibylo po ní. Starší aplikace čas neposílají: velká obnova u nich skončí 'mass delete'.
create or replace function public.check_mass_delete(p_gid uuid, p_old jsonb, p_new jsonb, p_removed text[], p_restore timestamptz)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  backup jsonb;
  n_map jsonb;
  n integer := coalesce(cardinality(p_removed), 0);
  old_count integer;
begin
  if p_restore is not null then
    select b.data into backup from public.group_backups b where b.group_id = p_gid and b.taken_at = p_restore;
    if backup is not null then
      n_map := public.entry_map(p_new);
      if not exists (select 1 from jsonb_object_keys(public.entry_map(backup)) k where not (n_map ? k)) then
        return 'restore';
      end if;
    end if;
  end if;
  if n <= 50 then return 'ok'; end if;
  select count(*) into old_count from jsonb_object_keys(public.entry_map(p_old));
  if n * 10 <= old_count * 3 then return 'ok'; end if;
  raise exception 'mass delete';
end;
$$;
revoke execute on function public.check_mass_delete(uuid, jsonb, jsonb, text[], timestamptz) from public, anon, authenticated;

-- Starší podoby z první verze této migrace.
drop function if exists public.check_mass_delete(uuid, jsonb, text[]);
drop function if exists public.entry_ids(jsonb);

-- ===== Notifikace od uživatelů: nejvýš 20 za minutu a 300 za den =====
-- (tabulka notify_log je výš, u backup_groups)
-- Smí uživatel poslat další notifikaci? Když ano, rovnou ji započítá. Volá jen serverová funkce notify.
create or replace function public.notify_allow(p_user uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_user is null then return false; end if;
  -- Souběžná volání téhož uživatele se seřadí, aby limit nešel obejít.
  perform pg_advisory_xact_lock(hashtext('notify:' || p_user::text));
  if (select count(*) from public.notify_log n where n.user_id = p_user and n.at > now() - interval '1 minute') >= 20
     or (select count(*) from public.notify_log n where n.user_id = p_user and n.at > now() - interval '1 day') >= 300 then
    return false;
  end if;
  insert into public.notify_log (user_id) values (p_user);
  return true;
end;
$$;
revoke execute on function public.notify_allow(uuid) from public, anon, authenticated;
grant execute on function public.notify_allow(uuid) to service_role;

-- ===== Účtenky (stejné jako supabase/migrace/2026-12-09-uctenky.sql a 2026-12-14-bezpecnost.sql) =====
-- Účtenky a faktury u plateb: soukromé úložiště souborů, do kterého smí jen členové dané skupiny.
-- Soubor leží na cestě <id skupiny>/<náhodné jméno>.<přípona>; podle první části cesty se ověřuje členství.

-- Smí přihlášený uživatel k souboru s touto cestou? (Člen skupiny, se splněným dvoufázovým ověřením jako všude jinde.)
create or replace function public.can_use_receipt(p_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare me uuid; gid uuid;
begin
  begin me := public.uid(); exception when others then return false; end;
  if me is null then return false; end if;
  begin gid := split_part(p_name, '/', 1)::uuid; exception when others then return false; end;
  return exists (select 1 from public.group_members m where m.group_id = gid and m.user_id = me);
end;
$$;
revoke execute on function public.can_use_receipt(text) from public, anon;
grant execute on function public.can_use_receipt(text) to authenticated;

-- Soukromý kbelík: nejvýš 6 MB na soubor, jen obrázky a PDF.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('uctenky', 'uctenky', false, 6291456, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "uctenky cteni" on storage.objects;
drop policy if exists "uctenky vlozeni" on storage.objects;
drop policy if exists "uctenky smazani" on storage.objects;
create policy "uctenky cteni" on storage.objects for select to authenticated
  using (bucket_id = 'uctenky' and public.can_use_receipt(name));
create policy "uctenky vlozeni" on storage.objects for insert to authenticated
  with check (bucket_id = 'uctenky' and public.can_use_receipt(name));
create policy "uctenky smazani" on storage.objects for delete to authenticated
  using (bucket_id = 'uctenky' and public.can_use_receipt(name));

-- Platná cesta k účtence: přesně tvar, který vytváří aplikace (RECEIPT_PATH v sync.js): <id skupiny malými písmeny>/<jméno>.<přípona>.
-- Jinak by šlo převodem na uuid obejít počítání souborů (velká písmena, uuid bez pomlček) a nahrát libovolnou příponu.
create or replace function public.receipt_gid(p_name text)
returns uuid
language sql immutable set search_path = ''
as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9]{8,32}\.(jpg|png|webp|pdf)$'
    then split_part(p_name, '/', 1)::uuid end;
$$;
revoke execute on function public.receipt_gid(text) from public, anon, authenticated;

-- Smí přihlášený uživatel k souboru s touto cestou? (Člen skupiny; cesta v platném tvaru.)
create or replace function public.can_use_receipt(p_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare me uuid; gid uuid := public.receipt_gid(p_name);
begin
  if gid is null then return false; end if;
  begin me := public.uid(); exception when others then return false; end;
  if me is null then return false; end if;
  return exists (select 1 from public.group_members m where m.group_id = gid and m.user_id = me);
end;
$$;
revoke execute on function public.can_use_receipt(text) from public, anon;
grant execute on function public.can_use_receipt(text) to authenticated;

-- Smazat soubor smí člen skupiny, který ho nahrál, nebo vlastník skupiny.
-- Smazáním platby jiného člena tak soubor zůstane v úložišti; uklidí ho úloha cleanup_receipts níže.
create or replace function public.can_delete_receipt(p_name text, p_owner text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare me uuid; gid uuid := public.receipt_gid(p_name);
begin
  if gid is null then return false; end if;
  begin me := public.uid(); exception when others then return false; end;
  if me is null then return false; end if;
  if not exists (select 1 from public.group_members m where m.group_id = gid and m.user_id = me) then return false; end if;
  return coalesce(p_owner, '') = me::text
      or exists (select 1 from public.groups g where g.id = gid and g.owner = me);
end;
$$;
revoke execute on function public.can_delete_receipt(text, text) from public, anon;
grant execute on function public.can_delete_receipt(text, text) to authenticated;

-- Nahrát smí člen skupiny, dokud má skupina méně než 500 souborů a méně než 300 MB (velikost je v metadata->>'size').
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

drop policy if exists "uctenky vlozeni" on storage.objects;
create policy "uctenky vlozeni" on storage.objects for insert to authenticated
  with check (bucket_id = 'uctenky' and public.can_upload_receipt(name));

-- Kdo soubor nahrál: novější Supabase má sloupec owner_id (text), starší jen owner (uuid). Politika se založí podle toho, co tu je.
do $$
begin
  drop policy if exists "uctenky smazani" on storage.objects;
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner_id') then
    execute $p$create policy "uctenky smazani" on storage.objects for delete to authenticated
      using (bucket_id = 'uctenky' and public.can_delete_receipt(name, coalesce(owner_id, owner::text)))$p$;
  else
    execute $p$create policy "uctenky smazani" on storage.objects for delete to authenticated
      using (bucket_id = 'uctenky' and public.can_delete_receipt(name, owner::text))$p$;
  end if;
end $$;

-- Osiřelé účtenky: soubory starší než 30 dní (jako zálohy), na které neodkazuje žádný záznam ve skupině ani v žádné
-- záloze (dokud jde smazaný záznam obnovit, jeho účtenka zůstane; vydrží i zařízení, které bylo dlouho offline).
-- Odkazované cesty se sesbírají jednou (jeden průchod skupinami a zálohami), pak se soubory porovnají najednou.
-- Po stránkách podle jména (p_after). Volá jen serverová funkce notify, která pak smaže i samotné soubory
-- (smazání řádku tabulky by soubor nesmazalo).
create or replace function public.receipt_orphans(p_after text default '', p_limit integer default 500)
returns table (name text, group_exists boolean)
language sql stable security definer set search_path = ''
as $$
  with docs as materialized (
    select g.data from public.groups g
    union all
    select b.data from public.group_backups b
  ), refs as materialized (
    select distinct f.v ->> 'p' as p
    from docs d,
      jsonb_array_elements(case when jsonb_typeof(d.data -> 'entries') = 'array' then d.data -> 'entries' else '[]'::jsonb end) as e(v),
      jsonb_array_elements(case when jsonb_typeof(e.v -> 'files') = 'array' then e.v -> 'files' else '[]'::jsonb end) as f(v)
    where jsonb_typeof(f.v -> 'p') = 'string'
  )
  select o.name, exists (select 1 from public.groups g where g.id::text = split_part(o.name, '/', 1))
  from storage.objects o
  left join refs r on r.p = o.name
  where o.bucket_id = 'uctenky' and o.name > coalesce(p_after, '') and o.created_at < now() - interval '30 days'
    and r.p is null
  order by o.name
  limit greatest(1, least(coalesce(p_limit, 1000), 1000));
$$;
revoke execute on function public.receipt_orphans(text, integer) from public, anon, authenticated;
grant execute on function public.receipt_orphans(text, integer) to service_role;

-- Úklid účtenek přes serverovou funkci notify. p_dry = true jen spočítá, co by se smazalo.
-- Denně se zatím spouští jen na zkoušku; ostré mazání zapne správce (viz README).
create or replace function public.cleanup_receipts(p_dry boolean default true)
returns bigint
language sql security definer set search_path = ''
as $$
  select net.http_post(
    url := 'https://pfikocjcjleshidgwapi.supabase.co/functions/v1/notify',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-key', (select s.value ->> 'key' from public.app_secrets s where s.name = 'cron')),
    body := jsonb_build_object('task', 'receipts', 'dry', p_dry),
    timeout_milliseconds := 60000);
$$;
revoke execute on function public.cleanup_receipts(boolean) from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'vyrovnano-uklid-uctenek';
select cron.schedule('vyrovnano-uklid-uctenek', '30 3 * * *', 'select public.cleanup_receipts(true)');
