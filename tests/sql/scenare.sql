-- Scénáře bezpečnostních pravidel ve schématu (migrace 2026-12-14 a 2026-12-15) proti místní databázi.
-- Spouští tests/sql/run.sh po načtení prostředí (prostredi.sql) a schématu. Každý řádek výstupu: PASS/FAIL a název.
\ir pomocne.sql
\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set B '''bbbbbbbb-0000-0000-0000-000000000002'''
\set C '''cccccccc-0000-0000-0000-000000000003'''
\set D '''dddddddd-0000-0000-0000-000000000004'''
\set G '''11111111-1111-1111-1111-111111111111'''
\set H '''22222222-2222-2222-2222-222222222222'''
insert into auth.users (id) values (:A), (:B), (:C), (:D);
insert into public.app_admins (user_id) values (:D);

-- ===== založení skupiny (A), přidání B a D jako členů =====
select t.as(:A);
select t.ok('create: verze 1', public.save_group(:G, jsonb_build_object('name', 'G', 'mu', 1,
  'members', '[{"id":"a","uid":"aaaaaaaa-0000-0000-0000-000000000001"},{"id":"b","iban":"CZ1"},{"id":"d"}]'::jsonb,
  'entries', t.ents('e', 1, 100), 'dead', '{}'::jsonb,
  'log', '[{"id":"L1","t":1000,"text":"jedna"},{"id":"L2","t":2000,"text":"dva"},{"id":"L3","t":3000,"text":"tri"},{"id":"bad id!","t":5},{"id":"L0","t":-1},{"id":"Lx","t":"7"}]'::jsonb), 0) = 1);
insert into public.group_members values (:G, :B), (:G, :D);
select t.ok('create: neplatné záznamy historie zahozeny (stejně jako sanitize)', t.ids(t.g(:G), 'log') = '{L1,L2,L3}');
select t.ok('audit: založení = create, added 100', exists (select 1 from public.group_audit where group_id = :G and kind = 'create' and added = 100 and user_id = :A));

-- ===== 1a historie jen k přidávání =====
select t.as(:B);
select t.ok('1a: smazání celé historie -> uložení projde', public.save_group(:G, t.g(:G) || '{"log":[]}', t.v(:G)) > 0);
select t.ok('1a: historie zůstala celá', t.ids(t.g(:G), 'log') = '{L1,L2,L3}');
select t.ok('1a: přepis L2 + nový L4', public.save_group(:G, t.g(:G) || jsonb_build_object('log',
  '[{"id":"L2","t":2000,"text":"PREPSANO"},{"id":"L4","t":4000,"text":"ctyri"}]'::jsonb), t.v(:G)) > 0);
select t.ok('1a: L2 má původní text', (select x ->> 'text' from jsonb_array_elements(t.g(:G) -> 'log') x where x ->> 'id' = 'L2') = 'dva');
select t.ok('1a: L4 přibyl, pořadí podle t', (select array_agg(x ->> 'id') from jsonb_array_elements(t.g(:G) -> 'log') x) = '{L1,L2,L3,L4}');
select t.ok('1a: posunutí času L1 na konec nepomůže', public.save_group(:G, t.g(:G) || '{"log":[{"id":"L1","t":999999,"text":"jedna"}]}', t.v(:G)) > 0
  and (t.g(:G) -> 'log' -> 0 ->> 'id') = 'L1' and (t.g(:G) -> 'log' -> 0 ->> 't') = '1000');
select t.ok('1a: 400 nových -> drží se posledních 300', public.save_group(:G, t.g(:G) || jsonb_build_object('log',
  (select jsonb_agg(jsonb_build_object('id', 'N' || i, 't', 10000 + i)) from generate_series(1, 400) i)), t.v(:G)) > 0
  and jsonb_array_length(t.g(:G) -> 'log') = 300 and (t.g(:G) -> 'log' -> 0 ->> 'id') = 'N101' and (t.g(:G) -> 'log' -> 299 ->> 'id') = 'N400');
select t.ok('S2: nový záznam z budoucnosti dostane čas teď (vandal 300×9e15 historii neobsadí)',
  (select bool_and((x ->> 't')::numeric <= floor(extract(epoch from clock_timestamp()) * 1000) + 600000)
     from jsonb_array_elements(public.merge_log(null, jsonb_build_object('log', (select jsonb_agg(jsonb_build_object('id', 'V' || i, 't', 9e15)) from generate_series(1, 300) i)))) x));
select t.ok('S2: uložený záznam z budoucnosti zůstane, jak je (vyhrává uložený)',
  (public.merge_log('{"log":[{"id":"X","t":9000000000000000}]}', '{"log":[{"id":"X","t":5}]}') -> 0 ->> 't') = '9000000000000000');
select t.ok('S2: úprava polí jako sanitize', public.merge_log(null, '{"log":[{"id":"Z","t":5.6,"by":"spatne id!","n":"x","a":"hack","text":5,"navic":1},{"id":"Y","t":4,"by":"m1","a":"pay","n":"N","text":"T"}]}')
  = jsonb_build_array(jsonb_build_object('id','Y','t',4,'by','m1','n','N','a','pay','text','T'), jsonb_build_object('id','Z','t',6,'n','x','a','edit','text','')));
select t.ok('S2: text nejvýš 300, n nejvýš 60', (select length(x ->> 'text') = 300 and length(x ->> 'n') = 60
  from jsonb_array_elements(public.merge_log(null, jsonb_build_object('log', jsonb_build_array(jsonb_build_object('id','L','t',1,'n',repeat('n',100),'text',repeat('t',1000)))))) x));
select t.ok('1a: stejné t -> řazení podle id bajtově', (public.merge_log(null, '{"log":[{"id":"b","t":5},{"id":"B","t":5},{"id":"a","t":5}]}') -> 0 ->> 'id') = 'B');

-- ===== 1b záznam o uloženích =====
select t.ok('1b: přidat 2, smazat 3, změnit 1', public.save_group(:G, t.g(:G) || jsonb_build_object('entries',
  (select jsonb_agg(case when x ->> 'id' = 'e4' then x || '{"amount":444}' else x end) from jsonb_array_elements(t.g(:G) -> 'entries') x
     where x ->> 'id' not in ('e1', 'e2', 'e3')) || t.ents('n', 1, 2)), t.v(:G)) > 0);
select t.ok('1b: audit added=2 removed=3 changed=1 ids, autor B',
  exists (select 1 from public.group_audit where group_id = :G and version = t.v(:G) and user_id = :B and kind = 'save'
          and added = 2 and removed = 3 and changed = 1 and removed_ids = '{e1,e2,e3}'));
select t.ok('1b: každé uložení má záznam', (select count(*) from public.group_audit where group_id = :G) = t.v(:G));
select t.ok('1b: list_audit pro člena', (select count(*) from public.list_audit(:G)) = t.v(:G));
select t.as(:C);
select t.ok('1b: list_audit pro nečlena prázdný', (select count(*) from public.list_audit(:G)) = 0);
select t.ok('1b: práva tabulky a funkcí', not has_table_privilege('authenticated', 'public.group_audit', 'select')
  and not has_table_privilege('authenticated', 'public.group_audit', 'insert') and not has_table_privilege('anon', 'public.group_audit', 'select')
  and has_function_privilege('authenticated', 'public.list_audit(uuid)', 'execute') and not has_function_privilege('anon', 'public.list_audit(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.entries_diff(jsonb,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.merge_log(jsonb,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.check_mass_delete(uuid,jsonb,jsonb,text[],timestamptz)', 'execute'));

-- ===== 1c hromadné smazání =====
select t.as(:B);
-- skupina teď: e4..e100 + n1, n2 = 99 záznamů
select t.ok('1c: smazat 50 projde', public.save_group(:G, t.g(:G) || jsonb_build_object('entries',
  (select jsonb_agg(x) from jsonb_array_elements(t.g(:G) -> 'entries') x where x ->> 'id' not in (select 'e' || i from generate_series(4, 53) i))), t.v(:G)) > 0);
-- 49 záznamů; přidáme 151 -> 200
select t.ok('1c: přidat 151 projde', public.save_group(:G, t.g(:G) || jsonb_build_object('entries', (t.g(:G) -> 'entries') || t.ents('m', 1, 151)), t.v(:G)) > 0);
select t.ok('1c: 51 z 200 (25 %) projde', public.save_group(:G, t.g(:G) || jsonb_build_object('entries',
  (select jsonb_agg(x) from jsonb_array_elements(t.g(:G) -> 'entries') x where x ->> 'id' not in (select 'm' || i from generate_series(1, 51) i))), t.v(:G)) > 0);
-- 149 záznamů: smazání 51 = 34 % -> odmítnuto
select t.ok('1c: 51 ze 149 (34 %) -> mass delete', t.try(format('select public.save_group(%L, %L, %s)', :G,
  t.g(:G) || jsonb_build_object('entries', (select jsonb_agg(x) from jsonb_array_elements(t.g(:G) -> 'entries') x where x ->> 'id' not in (select 'm' || i from generate_series(52, 102) i))),
  t.v(:G))) = 'mass delete');
select t.ok('1c: odmítnuté uložení nic nezměnilo', jsonb_array_length(t.g(:G) -> 'entries') = 149);
select t.ok('1c: smazat vše -> mass delete', t.try(format('select public.save_group(%L, %L, %s)', :G, t.g(:G) || '{"entries":[]}', t.v(:G))) = 'mass delete');
-- Obnova ze zálohy: záloha teď (149), pak přibude 80 nových, pak obnova = odebrat těch 80 (35 %)
select public.backup_groups();
select t.ok('1c: přidat 80 po záloze', public.save_group(:G, t.g(:G) || jsonb_build_object('entries', (t.g(:G) -> 'entries') || t.ents('r', 1, 80)), t.v(:G)) > 0);
create temp table obn as select jsonb_build_object('entries',
  (select jsonb_agg(x || '{"u":999999}') from jsonb_array_elements(t.g(:G) -> 'entries') x where x ->> 'id' not like 'r%')) as e,
  (select max(taken_at) from public.group_backups where group_id = :G) as at;
select t.ok('S1: obnova bez značky (starší aplikace) -> mass delete', t.try(format('select public.save_group(%L, %L, %s)', :G,
  t.g(:G) || (select e from obn), t.v(:G))) = 'mass delete');
select t.ok('S1: značka s neexistující zálohou -> mass delete', t.try(format('select public.save_group(%L, %L, %s)', :G,
  t.g(:G) || (select e from obn) || '{"restore":"2001-01-01T00:00:00+00:00"}', t.v(:G))) = 'mass delete');
select t.ok('S1: značka, ale výsledku chybí záznam ze zálohy -> mass delete', t.try(format('select public.save_group(%L, %L, %s)', :G,
  t.g(:G) || jsonb_build_object('entries', (select jsonb_agg(x) from jsonb_array_elements((select e from obn) -> 'entries') x where x ->> 'id' <> 'e100'),
    'restore', (select at from obn)), t.v(:G))) = 'mass delete');
select t.ok('S1: nesmyslná značka se ignoruje -> mass delete', t.try(format('select public.save_group(%L, %L, %s)', :G,
  t.g(:G) || (select e from obn) || '{"restore":"nesmysl"}', t.v(:G))) = 'mass delete');
select t.ok('1c: obnova ze zálohy (odebrat 80 nových) se značkou projde', public.save_group(:G, t.g(:G) || (select e from obn)
  || jsonb_build_object('restore', (select at from obn)), t.v(:G)) > 0);
select t.ok('S1: značka obnovy se do dat neuloží', not (t.g(:G) ? 'restore'));
select t.ok('1c: audit obnovy = restore, removed 80, removed_ids max 50',
  exists (select 1 from public.group_audit where group_id = :G and version = t.v(:G) and kind = 'restore' and removed = 80 and cardinality(removed_ids) = 50 and changed = 149));
select t.ok('1c: smazat 60 ze zálohovaných -> pořád mass delete', t.try(format('select public.save_group(%L, %L, %s)', :G,
  t.g(:G) || jsonb_build_object('entries', (select jsonb_agg(x) from jsonb_array_elements(t.g(:G) -> 'entries') x where x ->> 'id' not in (select 'm' || i from generate_series(52, 111) i))),
  t.v(:G))) = 'mass delete');
-- S1: první, skoro prázdná záloha skupiny „smazat vše“ bez značky nepustí; se značkou té zálohy je to výslovná obnova
insert into public.group_backups (group_id, version, data, taken_at) values (:G, 0, '{"entries":[]}', now() - interval '20 days');
select t.ok('S1: existuje prázdná záloha, smazat vše bez značky -> pořád mass delete',
  t.try(format('select public.save_group(%L, %L, %s)', :G, t.g(:G) || '{"entries":[]}', t.v(:G))) = 'mass delete');
-- Import ze Settle Up = nová skupina se spoustou záznamů
select t.as(:C);
select t.ok('1c: import (nová skupina, 3000 záznamů) projde', public.save_group(:H, jsonb_build_object('name', 'Import', 'members', '[{"id":"a"}]'::jsonb,
  'entries', t.ents('i', 1, 3000), 'dead', '{}'::jsonb), 0) = 1);

-- ===== 1d správce jen s aal2 =====
select t.as(:D, 'aal1');
select t.ok('1d: správce bez aal2 není správce', public.is_admin() = false);
create temp table pred as select t.g(:G) -> 'members' -> 1 -> 'iban' as iban;
select public.save_group(:G, jsonb_set(t.g(:G), '{members,1,iban}', '"CZ-PODVRH"'), t.v(:G));
select t.ok('1d: bez aal2 cizí číslo účtu nezmění', (t.g(:G) -> 'members' -> 1 -> 'iban') is not distinct from (select iban from pred)
  and coalesce(t.g(:G) -> 'members' -> 1 ->> 'iban', '') <> 'CZ-PODVRH');
select t.as(:D, 'aal2');
select t.ok('1d: správce s aal2 je správce', public.is_admin() = true);
select public.save_group(:G, jsonb_set(t.g(:G), '{members,1,iban}', '"CZ2"'), t.v(:G));
select t.ok('1d: s aal2 číslo účtu změní', t.g(:G) -> 'members' -> 1 ->> 'iban' = 'CZ2');
select t.as(:B, 'aal2');
select t.ok('1d: běžný člen s aal2 správce není', public.is_admin() = false);
select t.ok('1d: is_admin_mfa nejde volat zvenku', not has_function_privilege('authenticated', 'public.is_admin_mfa(uuid)', 'execute'));

-- ===== 1e účtenky =====
select t.as(:B);
select t.ok('1e: smaže, kdo nahrál', public.can_delete_receipt(:G || '/xxxxxxxx.jpg', :B));
select t.as(:D);
select t.ok('1e: jiný člen nesmaže', not public.can_delete_receipt(:G || '/xxxxxxxx.jpg', :B));
select t.as(:A);
select t.ok('1e: vlastník skupiny smaže', public.can_delete_receipt(:G || '/xxxxxxxx.jpg', :B));
select t.as(:C);
select t.ok('1e: nečlen nesmaže ani svůj', not public.can_delete_receipt(:G || '/xxxxxxxx.jpg', :C));
select t.as(:B);
select t.ok('S3: platná cesta člena projde', public.can_use_receipt(:G || '/abcdef12.jpg') and public.can_upload_receipt(:G || '/abcdef12.pdf'));
\set K '''abcdef00-0000-4000-8000-0000000000ab'''
insert into public.groups (id, data, owner) values (:K, '{"entries":[]}', :A);
insert into public.group_members values (:K, :B);
select t.ok('S3: skupina s písmeny v id: malými projde, VELKÝMI ne', public.can_upload_receipt(:K || '/abcdef12.jpg')
  and not public.can_use_receipt(upper(:K) || '/abcdef12.jpg') and not public.can_upload_receipt(upper(:K) || '/abcdef12.jpg')
  and not public.can_delete_receipt(upper(:K) || '/abcdef12.jpg', :B) and public.can_delete_receipt(:K || '/abcdef12.jpg', :B));
select t.ok('S3: velká písmena, uuid bez pomlček, {}, .exe, ../, prázdné jméno -> ne',
  not public.can_use_receipt(upper(:G) || '/ABCDEF12.jpg') and not public.can_upload_receipt(upper(:G) || '/abcdef12.JPG')
  and not public.can_upload_receipt(replace(:G, '-', '') || '/abcdef12.jpg') and not public.can_upload_receipt('{' || :G || '}/abcdef12.jpg')
  and not public.can_upload_receipt(:G || '/abcdef12.exe') and not public.can_upload_receipt(:G || '/ZZ.exe')
  and not public.can_upload_receipt(:G || '/../abcdef12.jpg') and not public.can_upload_receipt(:G || '/.jpg')
  and not public.can_upload_receipt(:G || '/abcdef12.jpg/x') and not public.can_upload_receipt(:G || '/ABCDEF12.JPG')
  and not public.can_delete_receipt(replace(:G, '-', '') || '/abcdef12.jpg', :B));
select t.as(:C);
select t.ok('1e: špatná cesta', not public.can_delete_receipt('nic/x.jpg', :C) and not coalesce(public.can_delete_receipt(null, null), false));
-- Skutečná politika (RLS) jako role authenticated
insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values
  ('uctenky', :G || '/bbbbbbb1.jpg', :B, :B, '{"size":"1000"}'), ('uctenky', :G || '/bbbbbbb2.jpg', :B, :B, '{"size":"1000"}'),
  ('uctenky', :G || '/starysoubor.jpg', :B, null, '{"size":"1000"}');
select t.as(:D);
set role authenticated;
delete from storage.objects where name = :G || '/bbbbbbb1.jpg';
reset role;
select t.ok('1e RLS: jiný člen soubor nesmazal', exists (select 1 from storage.objects where name = :G || '/bbbbbbb1.jpg'));
select t.as(:B);
set role authenticated;
delete from storage.objects where name in (:G || '/bbbbbbb1.jpg', :G || '/starysoubor.jpg');
reset role;
select t.ok('1e RLS: autor smazal (owner_id i jen starý sloupec owner)', not exists (select 1 from storage.objects where name in (:G || '/bbbbbbb1.jpg', :G || '/starysoubor.jpg')));
select t.as(:A);
set role authenticated;
delete from storage.objects where name = :G || '/bbbbbbb2.jpg';
reset role;
select t.ok('1e RLS: vlastník skupiny smazal', not exists (select 1 from storage.objects where name = :G || '/bbbbbbb2.jpg'));
-- Kvóta
select t.as(:B);
select t.ok('1e kvóta: prázdná skupina smí nahrát', public.can_upload_receipt(:G || '/novysoubor.jpg'));
-- Pojistka kvóty: bez politiky pro vlastníka schématu (a bez BYPASSRLS) by funkce soubory neviděla; pak nic nepovolí.
select rolbypassrls as vlastnik_bypass from pg_roles where rolname = 'postgres' \gset
select t.ok('1e kvóta: vlastník schématu je postgres bez superuživatele, politika jen pro čtení účtenek',
  (select pg_get_userbyid(proowner) from pg_proc where oid = 'public.can_upload_receipt(text)'::regprocedure) = 'postgres'
  and not (select rolsuper from pg_roles where rolname = 'postgres')
  and exists (select 1 from pg_policy where polrelid = 'storage.objects'::regclass and polname = 'uctenky vlastnik schematu'
              and polcmd = 'r' and polroles = array['postgres'::regrole::oid] and pg_get_expr(polqual, polrelid) = '(bucket_id = ''uctenky''::text)'));
begin;
drop policy if exists "uctenky vlastnik schematu" on storage.objects;
select public.can_upload_receipt(:G || '/novysoubor.jpg') as bez_politiky \gset
rollback;
select t.ok('1e kvóta: bez politiky pro vlastníka nahrát smí jen s BYPASSRLS (jinak raději nic)',
  :'bez_politiky'::boolean = :'vlastnik_bypass'::boolean, format('BYPASSRLS %s, výsledek %s', :'vlastnik_bypass', :'bez_politiky'));
insert into storage.objects (bucket_id, name, owner_id, metadata) select 'uctenky', :G || '/q' || lpad(i::text, 7, '0') || '.jpg', :B, '{"size":"100"}' from generate_series(1, 499) i;
select t.ok('1e kvóta: 499 souborů -> ještě smí', public.can_upload_receipt(:G || '/novysoubor.jpg'));
set role authenticated;
select t.ok('1e kvóta: 500. soubor přes RLS jde vložit', t.try(format('insert into storage.objects (bucket_id, name, owner_id, metadata) values (''uctenky'', %L, %L, ''{"size":"100"}'')',
  :G || '/q0000500.jpg', :B)) = 'ok');
reset role;
select t.ok('1e kvóta: 500. soubor přes RLS prošel', exists (select 1 from storage.objects where name = :G || '/q0000500.jpg'));
set role authenticated;
select t.ok('1e kvóta: 501. soubor přes RLS odmítnut', t.try(format('insert into storage.objects (bucket_id, name, owner_id) values (''uctenky'', %L, %L)', :G || '/q0000501.jpg', :B)) like '%row-level security%');
reset role;
select t.ok('1e kvóta: nečlen skupiny H nesmí', not public.can_upload_receipt(:H || '/xxxxxxxx.jpg'));
delete from storage.objects where name like :G || '/q%';
insert into storage.objects (bucket_id, name, owner_id, metadata) values ('uctenky', :G || '/velkysoubor.pdf', :B, jsonb_build_object('size', (300 * 1024 * 1024)::text));
select t.ok('1e kvóta: 300 MB -> už nesmí', not public.can_upload_receipt(:G || '/novysoubor.jpg'));
select t.as(:C);
select t.ok('1e kvóta: nečlen nesmí', not public.can_upload_receipt(:G || '/novysoubor.jpg'));
delete from storage.objects;
-- Osiřelé účtenky
update public.groups set data = jsonb_set(data, '{entries}', (data -> 'entries') || jsonb_build_array(jsonb_build_object('id', 'f1', 'u', 1, 'files', jsonb_build_array(jsonb_build_object('p', :G || '/pouzitasoubor.jpg'))))) where id = :G;
insert into public.group_backups (group_id, version, data) values (:G, 999, jsonb_build_object('entries', jsonb_build_array(jsonb_build_object('id', 'f2', 'files', jsonb_build_array(jsonb_build_object('p', :G || '/vzalozesoubor.jpg'))))));
insert into storage.objects (bucket_id, name, created_at) values
  ('uctenky', :G || '/pouzitasoubor.jpg', now() - interval '40 days'), ('uctenky', :G || '/vzalozesoubor.jpg', now() - interval '40 days'),
  ('uctenky', :G || '/sirotek01.jpg', now() - interval '31 days'), ('uctenky', :G || '/sirotek10dni.jpg', now() - interval '10 days'), ('uctenky', :G || '/cerstvysoubor.jpg', now() - interval '1 day'),
  ('uctenky', '99999999-9999-9999-9999-999999999999/zaniklasoubor.jpg', now() - interval '31 days'), ('jiny', :G || '/sirotek2.jpg', now() - interval '30 days');
select t.ok('1e úklid: jen sirotek starší 30 dní a soubor zaniklé skupiny (10 dní starý zůstane)', (select array_agg(name || ':' || group_exists order by name) from public.receipt_orphans()) =
  array[:G || '/sirotek01.jpg:true', '99999999-9999-9999-9999-999999999999/zaniklasoubor.jpg:false']);
select t.ok('1e úklid: stránkování p_after', (select array_agg(name) from public.receipt_orphans(:G || '/sirotek01.jpg', 10)) = array['99999999-9999-9999-9999-999999999999/zaniklasoubor.jpg']
  and (select count(*) from public.receipt_orphans('', 1)) = 1);
select t.ok('1e úklid: práva', not has_function_privilege('authenticated', 'public.receipt_orphans(text,integer)', 'execute')
  and has_function_privilege('service_role', 'public.receipt_orphans(text,integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.cleanup_receipts(boolean)', 'execute'));
select public.cleanup_receipts(true);
select t.ok('1e úklid: denní úloha jen dry', (select command from cron.job where jobname = 'vyrovnano-uklid-uctenek') = 'select public.cleanup_receipts(true)'
  and exists (select 1 from net.calls where body = '{"dry": true, "task": "receipts"}'));

-- ===== 2a limit notifikací =====
select t.ok('2a: 20 za minutu projde', (select bool_and(public.notify_allow(:B)) from generate_series(1, 20)));
select t.ok('2a: 21. ne', public.notify_allow(:B) = false);
select t.ok('2a: jiný uživatel nezávisle', public.notify_allow(:A));
update public.notify_log set at = now() - interval '2 minutes' where user_id = :B;
select t.ok('2a: po minutě zase smí', public.notify_allow(:B));
insert into public.notify_log (user_id, at) select :C, now() - interval '1 hour' from generate_series(1, 300);
select t.ok('2a: 300 za den -> ne', public.notify_allow(:C) = false);
select t.ok('2a: null uživatel ne', public.notify_allow(null) = false);
select t.ok('2a: práva', not has_function_privilege('authenticated', 'public.notify_allow(uuid)', 'execute') and has_function_privilege('service_role', 'public.notify_allow(uuid)', 'execute')
  and not has_table_privilege('authenticated', 'public.notify_log', 'select'));
-- Úklid starých záznamů
insert into public.notify_log (user_id, at) values (:A, now() - interval '3 days');
insert into public.group_audit (group_id, version, at) values (:G, 1, now() - interval '181 days');
select public.backup_groups();
select t.ok('úklid: notify_log > 2 dny a audit > 180 dní pryč', not exists (select 1 from public.notify_log where at < now() - interval '2 days')
  and not exists (select 1 from public.group_audit where at < now() - interval '180 days'));

-- ===== S5 razítka z budoucnosti (fix_future) přes skutečné save_group =====
-- Razítko víc než 10 minut v budoucnosti je neplatné. FUT = rok 2255.
\set F '''33333333-3333-3333-3333-333333333333'''
\set FUT 9000000000000
select t.as(:A);
select t.ok('S5: založení skupiny F', public.save_group(:F, jsonb_build_object('name', 'F', 'emoji', '🏠', 'currency', 'CZK', 'mu', 1000,
  'members', '[{"id":"a","uid":"aaaaaaaa-0000-0000-0000-000000000001"},{"id":"b"},{"id":"c"}]'::jsonb,
  'entries', '[{"id":"f1","u":1000,"amount":1,"paidBy":"a","parts":{"a":1,"b":1}},{"id":"f2","u":1000,"amount":2,"paidBy":"a","parts":{"a":1}},{"id":"f3","u":1000,"amount":3,"paidBy":"b","parts":{"b":1}}]'::jsonb,
  'dead', '{"f9":1000}'::jsonb, 'log', '[]'::jsonb), 0) = 1);
select t.ok('S5: platná změna nastavení (odebrání člena c) projde', public.save_group(:F, t.g(:F) || jsonb_build_object('mu', 2000,
  'members', '[{"id":"a","uid":"aaaaaaaa-0000-0000-0000-000000000001"},{"id":"b"}]'::jsonb), t.v(:F)) > 0
  and t.ids(t.g(:F), 'members') = '{a,b}');

select t.ok('S5: neplatné u uloženého záznamu -> uložení projde', public.save_group(:F, jsonb_set(t.g(:F), '{entries,0}',
  jsonb_build_object('id', 'f1', 'u', :FUT, 'amount', 999, 'paidBy', 'b', 'parts', '{"b":1}'::jsonb)), t.v(:F)) > 0);
select t.ok('S5: uložený záznam zůstal (obsah i u)', t.ent(:F, 'f1') = '{"id":"f1","u":1000,"amount":1,"paidBy":"a","parts":{"a":1,"b":1}}'::jsonb,
  coalesce(t.ent(:F, 'f1')::text, 'chybí'));

select t.ok('S5: neplatné u u smazaného id -> uložení projde', public.save_group(:F, jsonb_set(t.g(:F) || '{"dead":{}}', '{entries}',
  (t.g(:F) -> 'entries') || jsonb_build_array(jsonb_build_object('id', 'f9', 'u', :FUT, 'amount', 9))), t.v(:F)) > 0);
select t.ok('S5: smazaný záznam zůstal smazaný', t.ent(:F, 'f9') is null and (t.g(:F) -> 'dead' ->> 'f9') = '1000',
  coalesce(t.g(:F) ->> 'dead', 'bez dead'));

select t.ok('S5: neplatné smazání uloženého záznamu -> uložení projde', public.save_group(:F, t.g(:F) || jsonb_build_object(
  'entries', (select jsonb_agg(x) from jsonb_array_elements(t.g(:F) -> 'entries') x where x ->> 'id' <> 'f2'),
  'dead', (t.g(:F) -> 'dead') || jsonb_build_object('f2', :FUT)), t.v(:F)) > 0);
select t.ok('S5: záznam neplatné smazání přežil, smazání zahozeno', t.ent(:F, 'f2') ->> 'amount' = '2' and not (t.g(:F) -> 'dead' ? 'f2'),
  coalesce(t.g(:F) ->> 'dead', 'bez dead'));

select t.ok('S5: nový záznam s neplatným u -> uložení projde', public.save_group(:F, jsonb_set(t.g(:F), '{entries}',
  (t.g(:F) -> 'entries') || jsonb_build_array(jsonb_build_object('id', 'f10', 'u', :FUT, 'amount', 10, 'paidBy', 'a'))), t.v(:F)) > 0);
select t.ok('S5: nový záznam dostal u = teď', abs((t.ent(:F, 'f10') ->> 'u')::numeric - t.now_ms()) < 60000 and t.ent(:F, 'f10') ->> 'amount' = '10',
  coalesce(t.ent(:F, 'f10')::text, 'chybí'));

select t.ok('S5: neplatné mu -> uložení projde', public.save_group(:F, t.g(:F) || jsonb_build_object(
  'name', 'Přepsáno', 'emoji', '💥', 'currency', 'EUR', 'mu', :FUT,
  'members', '[{"id":"a","uid":"aaaaaaaa-0000-0000-0000-000000000001"},{"id":"b"},{"id":"c"},{"id":"x"},{"id":"y"}]'::jsonb,
  'entries', (t.g(:F) -> 'entries') || '[{"id":"f11","u":5000,"amount":11,"paidBy":"x","parts":{"x":1}}]'::jsonb), t.v(:F)) > 0);
select t.ok('S5: s neplatným mu zůstalo uložené nastavení', t.g(:F) ->> 'name' = 'F' and t.g(:F) ->> 'emoji' = '🏠'
  and t.g(:F) ->> 'currency' = 'CZK' and t.g(:F) ->> 'mu' = '2000', concat_ws(' ', t.g(:F) ->> 'name', t.g(:F) ->> 'currency', t.g(:F) ->> 'mu'));
select t.ok('S5: přibyl jen nový člen se záznamem (x); odebraný c ani y bez záznamů ne', t.ids(t.g(:F), 'members') = '{a,b,x}'
  and t.ent(:F, 'f11') is not null, t.ids(t.g(:F), 'members')::text);

select t.ok('S5: bez mu fix_future nic nemění',
  public.fix_future(t.g(:F) - 'mu' || '{"name":"Bez mu"}', t.g(:F)) = t.g(:F) - 'mu' || '{"name":"Bez mu"}');
select t.ok('S5: bez mu, ale s neplatným záznamem: nastavení zůstane, jak přišlo, mu se nepřidá',
  (select r ->> 'name' = 'Bez mu' and not (r ? 'mu') from (select public.fix_future(jsonb_set(t.g(:F) - 'mu' || '{"name":"Bez mu"}', '{entries}',
    (t.g(:F) -> 'entries') || jsonb_build_array(jsonb_build_object('id', 'f12', 'u', :FUT))), t.g(:F)) r) x));

select t.ok('S5: platná úprava (u = teď + 5 min) projde', public.save_group(:F, jsonb_set(t.g(:F), '{entries}',
  (select jsonb_agg(case when x ->> 'id' = 'f3' then x || jsonb_build_object('amount', 33, 'u', t.now_ms() + 300000) else x end)
     from jsonb_array_elements(t.g(:F) -> 'entries') x)), t.v(:F)) > 0);
select t.ok('S5: platná úprava se uložila beze změny razítka', t.ent(:F, 'f3') ->> 'amount' = '33'
  and (t.ent(:F, 'f3') ->> 'u')::numeric > t.now_ms() + 240000, coalesce(t.ent(:F, 'f3')::text, 'chybí'));
select t.ok('S5: platná změna nastavení s platným mu projde', public.save_group(:F, t.g(:F) || jsonb_build_object('name', 'F2', 'mu', t.now_ms()), t.v(:F)) > 0
  and t.g(:F) ->> 'name' = 'F2');

-- Neplatné smazání id, které už je uložené jako smazané: zůstane uložený čas smazání (neposune se na „teď“).
-- Na tom záleží: záznam f9 znovu vytvořený po starém smazání (u = teď) nesmí prohrát s nafouknutým smazáním.
select t.ok('S5: neplatné smazání už smazaného id + znovu vytvořený záznam -> uložení projde', public.save_group(:F, t.g(:F) || jsonb_build_object(
  'entries', (t.g(:F) -> 'entries') || jsonb_build_array(jsonb_build_object('id', 'f9', 'u', t.now_ms(), 'amount', 99, 'paidBy', 'a')),
  'dead', (t.g(:F) -> 'dead') || jsonb_build_object('f9', :FUT)), t.v(:F)) > 0);
select t.ok('S5: uložený čas smazání zůstal (1000), znovu vytvořený záznam je novější', (t.g(:F) -> 'dead' ->> 'f9') = '1000'
  and (t.ent(:F, 'f9') ->> 'u')::numeric > (t.g(:F) -> 'dead' ->> 'f9')::numeric,
  concat_ws(' ', 'dead.f9 =', t.g(:F) -> 'dead' ->> 'f9', 'f9.u =', t.ent(:F, 'f9') ->> 'u'));

-- mu z budoucnosti tam, kde žádné platné uložené mu není: nová skupina a skupina bez číselného mu -> mu = teď.
\set F2 '''44444444-4444-4444-4444-444444444444'''
\set F3 '''55555555-5555-5555-5555-555555555555'''
select t.ok('S5: nová skupina s mu z budoucnosti -> mu = teď', public.save_group(:F2, jsonb_build_object('name', 'F2', 'mu', :FUT,
  'members', '[{"id":"a","uid":"aaaaaaaa-0000-0000-0000-000000000001"}]'::jsonb, 'entries', '[]'::jsonb, 'log', '[]'::jsonb), 0) = 1
  and abs((t.g(:F2) ->> 'mu')::numeric - t.now_ms()) < 60000, t.g(:F2) ->> 'mu');
select t.ok('S5: skupina bez mu založena', public.save_group(:F3, jsonb_build_object('name', 'F3',
  'members', '[{"id":"a","uid":"aaaaaaaa-0000-0000-0000-000000000001"}]'::jsonb, 'entries', '[]'::jsonb, 'log', '[]'::jsonb), 0) = 1
  and not (t.g(:F3) ? 'mu'));
select t.ok('S5: uložení s mu z budoucnosti nad daty bez číselného mu -> mu = teď', public.save_group(:F3, t.g(:F3) || jsonb_build_object('name', 'F3b', 'mu', :FUT), t.v(:F3)) > 0
  and abs((t.g(:F3) ->> 'mu')::numeric - t.now_ms()) < 60000 and t.g(:F3) ->> 'name' = 'F3b', t.g(:F3) ->> 'mu');

\ir konec.sql
