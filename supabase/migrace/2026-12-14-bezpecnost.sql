-- Bezpečnost (14. 12. 2026). Člen skupiny dosud mohl přepsat celý její obsah; server hlídal jen propojení členů
-- s účty a čísla účtů. Tahle migrace přidává:
--  1) historii úprav jen k přidávání: server ji slučuje s uloženou, uložený záznam se nedá smazat ani přepsat,
--  2) serverový záznam o každém uložení (group_audit) a jeho výpis pro členy (list_audit),
--  3) pojistku proti hromadnému smazání (víc než 50 záznamů a zároveň víc než 30 % skupiny jedním uložením);
--     výjimka je výslovná obnova ze zálohy (aplikace pošle čas zálohy a výsledek musí obsahovat všechny její záznamy),
--  4) správce jen s dvoufázovým ověřením (aal2),
--  5) účtenky: jen cesty ve tvaru, který vytváří aplikace; smazat smí jen ten, kdo soubor nahrál, nebo vlastník skupiny;
--     nejvýš 500 souborů a 300 MB na skupinu,
--  6) omezení notifikací od uživatelů (20 za minutu, 300 za den) a úklid osiřelých účtenek (zatím jen „na zkoušku“).
-- Předpoklad: už běží migrace 2026-12-13-casova-razitka.sql (fix_future, server_time). Starší aplikace fungují dál.

-- ===== Správce jen s dvoufázovým ověřením =====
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

-- ===== Historie úprav jen k přidávání =====
-- Sjednocení uložené (p_old) a nové (p_new) historie podle id; u stejného id vyhrává uložený záznam.
-- Řazení podle (t, id), necháváme posledních 300 (LOG_MAX v sync.js). Záznamy se upraví jako v sanitize (sync.js):
-- platné id, kladné t (zaokrouhlené), by jen platné id, n nejvýš 60 znaků, a z povoleného výčtu, text nejvýš 300 znaků.
-- Nový záznam s časem víc než 10 minut v budoucnosti dostane čas „teď“ (jako fix_future), jinak by 300 záznamů
-- z daleké budoucnosti obsadilo historii natrvalo. Id porovnáváme bajtově (collate "C") jako aplikace.
create or replace function public.merge_log(p_old jsonb, p_new jsonb)
returns jsonb
language sql stable set search_path = ''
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

-- ===== Záznam o uloženích =====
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

-- ===== Razítka z budoucnosti: rychlejší fix_future =====
-- Stejné chování jako v migraci 2026-12-13, jen bez smyček nad záznamy: dřív každé přidání do pole kopírovalo celé pole
-- (5000 záznamů = několik sekund pod zámkem skupiny) a chybějící mu poslalo uložení vždy pomalou cestou.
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

-- ===== Uložení skupiny =====
drop function if exists public.check_mass_delete(uuid, jsonb, text[]);
drop function if exists public.entry_ids(jsonb);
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

-- ===== Notifikace od uživatelů: nejvýš 20 za minutu a 300 za den =====
create table if not exists public.notify_log (
  id bigserial primary key,
  user_id uuid not null,
  at timestamptz not null default now()
);
create index if not exists notify_log_user on public.notify_log (user_id, at);
alter table public.notify_log enable row level security;
revoke all on public.notify_log from anon, authenticated;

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

-- ===== Úklid: k zálohám přibývá záznam o uloženích (180 dní) a záznam notifikací (2 dny) =====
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

-- ===== Účtenky =====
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
  select count(*), coalesce(sum(case when (o.metadata ->> 'size') ~ '^\d{1,15}$' then (o.metadata ->> 'size')::bigint else 0 end), 0)
    into files, bytes
    from storage.objects o
    where o.bucket_id = 'uctenky' and o.name like public.receipt_gid(p_name)::text || '/%';
  return files < 500 and bytes < 300 * 1024 * 1024;
end;
$$;
revoke execute on function public.can_upload_receipt(text) from public, anon;
grant execute on function public.can_upload_receipt(text) to authenticated;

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
