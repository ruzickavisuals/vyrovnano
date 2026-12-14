-- Pokusy o neoprávněný přístup: nepřihlášený návštěvník, cizí uživatel, člen, odebraný člen, uživatel s dvoufázovým
-- ověřením přihlášený jen heslem (aal1) a správce bez dvoufázového ověření. PASS = útok neprošel.
-- Volání běží pod rolemi anon/authenticated s výchozími právy jako v Supabase (viz prostredi.sql).
\ir pomocne.sql
\set A '''aaaaaaaa-0000-0000-0000-00000000000a'''
\set B '''aaaaaaaa-0000-0000-0000-00000000000b'''
\set C '''aaaaaaaa-0000-0000-0000-00000000000c'''
\set D '''aaaaaaaa-0000-0000-0000-00000000000d'''
\set M '''aaaaaaaa-0000-0000-0000-00000000000e'''
-- Id skupiny s písmeny, aby zkouška VELKÝCH písmen v cestě k účtence něco znamenala.
\set G '''abcdef12-3456-4789-8abc-def012345678'''
\set su 'reset role;'
\set anon 'reset role; select t.as(null); set role anon;'

insert into auth.users (id, email) values (:A, 'a@x'), (:B, 'b@x'), (:C, 'c@x'), (:D, 'd@x'), (:M, 'm@x');
insert into public.app_admins (user_id) values (:M);

-- A založí skupinu.
select t.as(:A); set role authenticated;
select public.save_group(:G, jsonb_build_object('name', 'Byt', 'currency', 'CZK', 'mu', 1,
  'members', jsonb_build_array(
    jsonb_build_object('id', 'm1', 'name', 'Anna', 'uid', :A, 'iban', 'CZ6508000000192000145399'),
    jsonb_build_object('id', 'm2', 'name', 'Bára'),
    jsonb_build_object('id', 'm3', 'name', 'Dan')),
  'entries', jsonb_build_array(jsonb_build_object('id', 'e1', 'title', 'Nájem', 'amount', 100000, 'currency', 'CZK', 'rate', 1,
    'paidBy', 'm1', 'mode', 'equal', 'parts', jsonb_build_object('m1', 1, 'm2', 1), 'category', 'other', 'date', '2026-12-01', 'u', 1765000000000)),
  'dead', '{}'::jsonb, 'log', '[{"id":"L1","t":1765000000000,"a":"add","text":"Nájem"}]'::jsonb), 0);
:su
-- B, D a správce M se připojí pozvánkou (D a M s ověřením kódem).
select invite as inv from public.groups where id = :G \gset
select t.as(:B); set role authenticated;
select count(*) from public.join_group(:'inv');
:su
select t.as(:D, 'aal2'); set role authenticated;
select count(*) from public.join_group(:'inv');
:su
select t.as(:M, 'aal2'); set role authenticated;
select count(*) from public.join_group(:'inv');
:su
select t.ok('příprava: B, D, M jsou členové', (select count(*) from public.group_members where group_id = :G) = 4);
insert into auth.mfa_factors (user_id, status) values (:D, 'verified');
insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('uctenky', :G || '/abcdefgh12.jpg', :A, :A, '{"size": 1000}');
insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://push.example/secret-a', :A, 'k', 'a');
create table t.invite_old as select invite from public.groups where id = :G;
grant select on t.invite_old to anon, authenticated;

----------------------------------------------------------------- NEPŘIHLÁŠENÝ NÁVŠTĚVNÍK
:anon
select t.must_fail('anon: my_groups', 'select * from public.my_groups()');
select t.must_fail('anon: get_group', format('select * from public.get_group(%L)', :G));
select t.must_fail('anon: save_group', format('select public.save_group(%L, ''{}'', 1)', :G));
select t.must_fail('anon: join_group', format('select * from public.join_group(%L)', (select invite from t.invite_old)));
select t.must_fail('anon: list_backups', format('select * from public.list_backups(%L)', :G));
select t.must_fail('anon: get_backup', format('select public.get_backup(%L, now())', :G));
select t.must_fail('anon: group_version', format('select public.group_version(%L)', :G));
select t.must_fail('anon: list_audit', format('select * from public.list_audit(%L)', :G));
select t.must_fail('anon: kick_member', format('select public.kick_member(%L, %L)', :G, :A));
select t.must_fail('anon: reset_invite', format('select public.reset_invite(%L)', :G));
select t.must_fail('anon: delete_account', 'select public.delete_account()');
select t.must_fail('anon: is_admin', 'select public.is_admin()');
select t.must_fail('anon: server_time', 'select public.server_time()');
select t.must_fail('anon: can_use_receipt', format('select public.can_use_receipt(%L)', :G || '/abcdefgh12.jpg'));
select t.must_fail('anon: save_push_subscription', 'select public.save_push_subscription(''https://x'', ''k'', ''a'')');
select t.must_fail('anon: studio_sync se špatným klíčem', 'select public.studio_sync(repeat(''x'', 50), ''[]'')');
select t.must_fail('anon: tabulka groups', 'select * from public.groups');
select t.must_fail('anon: tabulka group_members', 'select * from public.group_members');
select t.must_fail('anon: tabulka app_secrets', 'select * from public.app_secrets');
select t.must_fail('anon: tabulka group_backups', 'select * from public.group_backups');
select t.must_fail('anon: tabulka push_subscriptions', 'select * from public.push_subscriptions');
select t.must_fail('anon: tabulka group_audit', 'select * from public.group_audit');
select t.must_fail('anon: tabulka notify_log', 'select * from public.notify_log');
select t.ok('anon: účtenky nevidí', (select count(*) from storage.objects) = 0);
select t.must_fail('anon: nahrát účtenku', format('insert into storage.objects (bucket_id, name) values (''uctenky'', %L)', :G || '/zzzzzzzz12.jpg'));

----------------------------------------------------------------- CIZÍ UŽIVATEL C (přihlášený, není člen)
:su
select t.as(:C); set role authenticated;
select t.ok('C: my_groups je prázdné', (select count(*) from public.my_groups()) = 0);
select t.ok('C: get_group nic nevrátí', (select count(*) from public.get_group(:G)) = 0);
select t.ok('C: group_version je null', public.group_version(:G) is null);
select t.ok('C: list_backups je prázdné', (select count(*) from public.list_backups(:G)) = 0);
select t.ok('C: get_backup je null', public.get_backup(:G, now()) is null);
select t.ok('C: list_audit je prázdné', (select count(*) from public.list_audit(:G)) = 0);
select t.ok('C: group_user_ids je prázdné', (select count(*) from public.group_user_ids(:G)) = 0);
select t.must_fail('C: save_group do cizí skupiny', format('select public.save_group(%L, ''{"members":[],"entries":[]}'', 1)', :G));
select t.ok('C: save_group „založit“ přes existující id', public.save_group(:G, '{"name":"x","members":[],"entries":[]}', 0) = -1);
select t.must_fail('C: reset_invite', format('select public.reset_invite(%L)', :G));
select t.must_fail('C: kick_member', format('select public.kick_member(%L, %L)', :G, :A));
select public.leave_group(:G);
select t.ok('C: špatná pozvánka nic neudělá', (select count(*) from public.join_group(repeat('0', 32))) = 0);
select t.ok('C: zkrácená pozvánka nic neudělá', (select count(*) from public.join_group(left((select invite from t.invite_old), 8))) = 0);
select t.ok('C: pozvánka se zástupným znakem LIKE nic neudělá', (select count(*) from public.join_group(repeat('%', 32))) = 0);
select t.must_fail('C: tabulka groups', 'select * from public.groups');
select t.must_fail('C: tabulka app_secrets', 'select * from public.app_secrets');
select t.must_fail('C: tabulka group_audit', 'select * from public.group_audit');
select t.must_fail('C: tabulka app_admins', 'select * from public.app_admins');
select t.must_fail('C: zápis do app_admins', format('insert into public.app_admins values (%L)', :C));
select t.must_fail('C: vnitřní uid()', 'select public.uid()');
select t.must_fail('C: vnitřní protect_members', 'select public.protect_members(null, ''{}'', null, true, true)');
select t.must_fail('C: vnitřní fix_future', 'select public.fix_future(''{}'', null)');
select t.must_fail('C: vnitřní merge_log', 'select public.merge_log(null, null)');
select t.must_fail('C: vnitřní entries_diff', 'select public.entries_diff(null, null)');
select t.must_fail('C: vnitřní backup_groups', 'select public.backup_groups()');
select t.must_fail('C: vnitřní daily_reminders', 'select public.daily_reminders()');
select t.must_fail('C: vnitřní notify_allow', format('select public.notify_allow(%L)', :C));
select t.must_fail('C: vnitřní receipt_orphans', 'select * from public.receipt_orphans(null, 10)');
select t.must_fail('C: vnitřní cleanup_receipts', 'select public.cleanup_receipts(false)');
select t.must_fail('C: vnitřní is_admin_mfa', format('select public.is_admin_mfa(%L)', :C));
select t.ok('C: is_admin je false', public.is_admin() = false);
select t.ok('C: účtenky cizí skupiny nevidí', (select count(*) from storage.objects) = 0);
select t.must_fail('C: nahrát do cizí skupiny', format('insert into storage.objects (bucket_id, name, owner_id) values (''uctenky'', %L, %L)', :G || '/zzzzzzzz12.jpg', :C));
select t.must_fail('C: nahrát do cizí skupiny (id VELKÝMI)', format('insert into storage.objects (bucket_id, name, owner_id) values (''uctenky'', %L, %L)', upper(:G) || '/zzzzzzzz12.jpg', :C));
delete from storage.objects;
select public.delete_push_subscription('https://push.example/secret-a');
:su
select t.ok('C: leave_group nikoho jiného neodebral', (select count(*) from public.group_members where group_id = :G) = 4);
select t.ok('C: mazání se účtenky nedotklo', (select count(*) from storage.objects) = 1);
select t.ok('C: odběr notifikací uživatele A zůstal', (select count(*) from public.push_subscriptions where user_id = :A) = 1);
-- Převzetí odběru notifikací přes známou adresu (endpoint) se netestuje: adresa je tajemství prohlížeče a odhlášení
-- odběr maže. Přijaté riziko (fáze 1).

----------------------------------------------------------------- ČLEN B (není vlastník)
select t.as(:B); set role authenticated;
select t.must_fail('B: reset_invite (jen vlastník)', format('select public.reset_invite(%L)', :G));
select t.must_fail('B: kick_member vlastníka', format('select public.kick_member(%L, %L)', :G, :A));
-- B zkusí změnit Annino číslo účtu a propojit člena s Anniným účtem.
select public.save_group(:G, jsonb_set(jsonb_set(g.data, '{members,0,iban}', '"CZ0000000000000000000666"'), '{members,1,uid}', to_jsonb(:A::text)), g.version)
  from public.get_group(:G) g;
:su
select t.ok('B: Annino číslo účtu nezmění', (select data #>> '{members,0,iban}' from public.groups where id = :G) = 'CZ6508000000192000145399');
select t.ok('B: člena s Anniným účtem nepropojí', coalesce((select data #>> '{members,1,uid}' from public.groups where id = :G), '') <> :A);
select t.as(:B); set role authenticated;
-- B zkusí smazat historii a hromadně smazat záznamy.
select public.save_group(:G, g.data || '{"log":[]}', g.version) from public.get_group(:G) g;
delete from storage.objects where name = :G || '/abcdefgh12.jpg';
:su
select t.ok('B: Anninu účtenku nesmaže', (select count(*) from storage.objects) = 1);
select t.ok('B: historii nesmaže', jsonb_array_length((select data -> 'log' from public.groups where id = :G)) > 0);

----------------------------------------------------------------- D: dvoufázové ověření nastavené, přihlášení jen heslem (aal1)
select t.as(:D, 'aal1'); set role authenticated;
select t.must_fail('D aal1: get_group bez kódu', format('select * from public.get_group(%L)', :G));
select t.must_fail('D aal1: save_group bez kódu', format('select public.save_group(%L, ''{}'', 1)', :G));
select t.ok('D aal1: účtenky bez kódu nevidí', (select count(*) from storage.objects) = 0);

----------------------------------------------------------------- M: správce, ale přihlášený jen heslem (aal1)
:su
select t.as(:M, 'aal1'); set role authenticated;
select t.ok('M aal1: bez dvoufázového ověření není správce', public.is_admin() = false);
select public.save_group(:G, jsonb_set(g.data, '{members,0,iban}', '"CZ0000000000000000000777"'), g.version) from public.get_group(:G) g;
:su
select t.ok('M aal1: bez dvoufázového ověření cizí číslo účtu nezmění', (select data #>> '{members,0,iban}' from public.groups where id = :G) = 'CZ6508000000192000145399');

----------------------------------------------------------------- ODEBRANÝ ČLEN B
select t.as(:A); set role authenticated;
select public.kick_member(:G, :B);
:su
select t.as(:B); set role authenticated;
select t.ok('B odebraný: get_group nic nevrátí', (select count(*) from public.get_group(:G)) = 0);
select t.ok('B odebraný: zálohy nevidí', (select count(*) from public.list_backups(:G)) = 0);
select t.ok('B odebraný: záznam o uloženích nevidí', (select count(*) from public.list_audit(:G)) = 0);
select t.ok('B odebraný: účtenky nevidí', (select count(*) from storage.objects) = 0);
select t.ok('B odebraný: stará pozvánka už neplatí', (select count(*) from public.join_group((select invite from t.invite_old))) = 0);
:su

----------------------------------------------------------------- CESTY K ÚČTENKÁM (člen A)
select t.as(:A); set role authenticated;
select t.ok('A: id skupiny VELKÝMI odmítnuto', not public.can_upload_receipt(upper(:G) || '/zzzzzzzz12.jpg'));
select t.ok('A: id skupiny bez pomlček odmítnuto', not public.can_upload_receipt(replace(:G, '-', '') || '/zzzzzzzz12.jpg'));
select t.ok('A: id skupiny ve {} odmítnuto', not public.can_upload_receipt('{' || :G || '}/zzzzzzzz12.jpg'));
select t.ok('A: .exe odmítnuto', not public.can_upload_receipt(:G || '/zzzzzzzz12.exe'));
select t.ok('A: ../ odmítnuto', not public.can_upload_receipt(:G || '/../zzzzzzzz12.jpg'));
select t.ok('A: platná cesta projde', public.can_upload_receipt(:G || '/zzzzzzzz12.jpg'));
select t.must_fail('A: nahrát .exe přes RLS', format('insert into storage.objects (bucket_id, name, owner_id) values (''uctenky'', %L, %L)', :G || '/zzzzzzzz12.exe', :A));

----------------------------------------------------------------- POLITIKA PRO VLASTNÍKA SCHÉMATU
-- Politika „uctenky vlastnik schematu“ (čtení pro roli postgres) nesmí nikomu jinému nic odkrýt.
:su
insert into storage.objects (bucket_id, name, owner_id) values
  ('uctenky', '99999999-9999-4999-8999-999999999999/cizicizi.jpg', :C),
  ('jiny', :G || '/jinykbelik.jpg', :A);
select t.as(:A); set role authenticated;
select t.ok('A: vidí jen účtenky své skupiny, ne cizí skupiny ani jiný kbelík',
  (select coalesce(array_agg(name order by name), '{}') from storage.objects) = array[:G || '/abcdefgh12.jpg'],
  (select string_agg(name, ', ') from storage.objects));
:anon
select t.ok('anon: ani s politikou pro vlastníka nevidí nic', (select count(*) from storage.objects) = 0);
:su
select t.as(:C); set role authenticated;
select t.ok('C: nevidí ani soubor, který sám nahrál do skupiny, kde není členem', (select count(*) from storage.objects) = 0);
:su
select t.ok('politika pro vlastníka: jen select, jen role postgres',
  (select array_agg(polcmd::text || ':' || array_to_string(polroles::regrole[], ',')) from pg_policy
     where polrelid = 'storage.objects'::regclass and polname = 'uctenky vlastnik schematu') = array['r:postgres']);

\ir konec.sql
