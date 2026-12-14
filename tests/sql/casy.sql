-- Časování: ukládání a úklid u velkých skupin (5000 záznamů). Pod zámkem skupiny nesmí nic trvat sekundy
-- (Supabase ukončí dotaz po 8 s a skupina by se pak nikdy neuložila). Prahy mají rezervu pro pomalejší stroj v CI.
\ir pomocne.sql
\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
insert into auth.users (id) values (:A);
-- ===== Časování (B1, B2, S4) =====
\set P '''33333333-3333-3333-3333-333333333333'''
\set Q '''44444444-4444-4444-4444-444444444444'''
select t.as(:A);
select public.save_group(:P, jsonb_build_object('name', 'Velka', 'members', '[{"id":"a"}]'::jsonb, 'entries',
  (select jsonb_agg(jsonb_build_object('id', 'p' || i, 'u', 1000 + i, 'amount', i, 'paidBy', 'a', 'title', 'Výdaj číslo ' || i, 'parts', jsonb_build_object('a', i)))
   from generate_series(1, 5000) i), 'dead', '{}'::jsonb), 0);
create temp table tm (name text, ms numeric);
insert into tm select 'entries_diff 5000/1 změna', t.ms(format('select public.entries_diff(%L, %L)', t.g(:P), jsonb_set(t.g(:P), '{entries,10,amount}', '7')));
insert into tm select 'save_group 5000/1 změna', t.ms(format('select public.save_group(%L, %L, %s)', :P, jsonb_set(t.g(:P), '{entries,10,amount}', '7'), t.v(:P)));
insert into tm select 'save_group 5000, 1 razítko z budoucnosti', t.ms(format('select public.save_group(%L, %L, %s)', :P,
  jsonb_set(jsonb_set(t.g(:P), '{entries,20,u}', '9000000000000000'), '{mu}', '9000000000000000'), t.v(:P)));
select t.ok('B1: pomalá cesta fix_future 5000 pod 600 ms', (select ms from tm where name like '%budoucnosti') < 600);
-- B2: 3000 záznamů, 50 záloh, pak +1000 a obnova = odebrat těch 1000
select public.save_group(:Q, jsonb_build_object('name', 'Obnova', 'members', '[{"id":"a"}]'::jsonb, 'entries', t.ents('q', 1, 3000), 'dead', '{}'::jsonb), 0);
insert into public.group_backups (group_id, version, data, taken_at) select :Q, 1000 + i, t.g(:Q), now() - (i || ' hours')::interval from generate_series(1, 50) i;
select public.save_group(:Q, t.g(:Q) || jsonb_build_object('entries', (t.g(:Q) -> 'entries') || t.ents('z', 1, 1000)), t.v(:Q));
insert into tm select 'obnova 4000->3000 (50 záloh)', t.ms(format('select public.save_group(%L, %L, %s)', :Q,
  t.g(:Q) || jsonb_build_object('entries', t.ents('q', 1, 3000), 'restore', (select max(taken_at) from public.group_backups where group_id = :Q)), t.v(:Q)));
select t.ok('B2: obnova prošla jako restore', exists (select 1 from public.group_audit where group_id = :Q and kind = 'restore' and removed = 1000));
-- S4: 20 skupin × 50 záloh (200 záznamů s účtenkou), 500 souborů (půlka bez odkazu)
insert into public.groups (id, data, owner)
  select ('55555555-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, jsonb_build_object('entries',
    (select jsonb_agg(jsonb_build_object('id', 'f' || i, 'files', jsonb_build_array(jsonb_build_object('p', '55555555-0000-0000-0000-' || lpad(g::text, 12, '0') || '/soubor' || lpad(i::text, 4, '0') || '.jpg'))))
     from generate_series(0, 200) i)), :A from generate_series(1, 20) g;
insert into public.group_backups (group_id, version, data, taken_at) select g.id, b, g.data, now() - (b || ' hours')::interval
  from public.groups g, generate_series(1, 50) b where g.id::text like '55555555%';
insert into storage.objects (bucket_id, name, created_at)
  select 'uctenky', '55555555-0000-0000-0000-' || lpad(((i % 20) + 1)::text, 12, '0') || '/soubor' || lpad((i / 20)::text, 4, '0') || case when i % 2 = 0 then '.jpg' else '.png' end, now() - interval '60 days'
  from generate_series(0, 499) i;
insert into tm select 'receipt_orphans 500 souborů, 20×50 záloh', t.ms('select count(*) from public.receipt_orphans('''', 1000)');
select t.ok('S4: sirotci správně (jen .png)', (select count(*) from public.receipt_orphans('', 1000) where name like '55555555%') = 250
  and not exists (select 1 from public.receipt_orphans('', 1000) where name like '55555555%.jpg'));
select t.ok('B1: entries_diff 5000 pod 250 ms', (select ms from tm where name like 'entries_diff%') < 250);
select t.ok('B1: save_group 5000 pod 600 ms', (select ms from tm where name = 'save_group 5000/1 změna') < 600);
select t.ok('B2: obnova 4000->3000 s 50 zálohami pod 1 s', (select ms from tm where name like 'obnova%') < 1000);
select t.ok('S4: receipt_orphans pod 5 s', (select ms from tm where name like 'receipt%') < 5000);
select 'ČAS ' || name || ': ' || round(ms) || ' ms' from tm;

\ir konec.sql
