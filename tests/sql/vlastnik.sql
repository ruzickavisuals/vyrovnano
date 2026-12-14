-- Vlastník schématu jako v Supabase: objekty v public (tabulky, funkce) nepatří superuživateli (supabase_admin),
-- ale roli postgres bez superuživatelských práv (založí ji prostredi.sql). Funkce „security definer“ pak běží s jejími právy, takže test
-- odhalí chybějící práva i to, jak se na ni vztahuje RLS v storage.objects (tabulka patří jiné roli, jako v Supabase).
-- Proměnná psql „rls“: BYPASSRLS nebo NOBYPASSRLS (co má role postgres ve skutečném projektu, zatím nepotvrzeno;
-- run.sh proto zkouší obojí).
-- Spouští run.sh po načtení schématu, jako superuživatel.
\set ON_ERROR_STOP on
\set QUIET on
select coalesce(:'rls', 'BYPASSRLS') in ('BYPASSRLS', 'NOBYPASSRLS') as rls_ok \gset
\if :rls_ok
\else
  \echo 'vlastnik.sql: rls musí být BYPASSRLS nebo NOBYPASSRLS'
  select 1 / 0;
\endif

select current_user <> 'postgres' as jiny_superuzivatel \gset
\if :jiny_superuzivatel
\else
  \echo 'vlastnik.sql: připoj se jako supabase_admin, ne jako postgres'
  select 1 / 0;
\endif
alter role postgres nosuperuser :rls;

-- Práva, která má vlastník schématu v Supabase k cizím schématům (auth, storage, rozšíření).
grant usage, create on schema public to postgres;
grant usage on schema auth, storage, extensions, cron, net to postgres;
grant select, insert, update, delete on all tables in schema auth, storage, cron, net to postgres;
grant usage on all sequences in schema cron to postgres;
grant execute on all functions in schema auth, extensions, cron, net to postgres;

-- Předání vlastnictví všeho v public (funkce, tabulky, pohledy, samostatné sekvence).
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'public'::regnamespace loop
    execute format('alter routine %s owner to postgres', r.f);
  end loop;
  for r in select c.oid::regclass as n, c.relkind from pg_class c
           where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S')
             and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i')) loop
    execute format('alter %s %s owner to postgres',
      case r.relkind when 'v' then 'view' when 'm' then 'materialized view' when 'S' then 'sequence' else 'table' end, r.n);
  end loop;
end $$;
-- Kontrola: v public nezůstalo nic superuživatele a role superuživatelem není.
select count(*) = 0 as vse_predano from (
  select 1 from pg_proc p join pg_roles r on r.oid = p.proowner where p.pronamespace = 'public'::regnamespace and r.rolname <> 'postgres'
  union all
  select 1 from pg_class c join pg_roles r on r.oid = c.relowner where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and r.rolname <> 'postgres'
) x \gset
\if :vse_predano
\else
  \echo 'vlastnik.sql: některé objekty v public nepatří postgres'
  select 1 / 0;
\endif
select not rolsuper as ok from pg_roles where rolname = 'postgres' \gset
\if :ok
\else
  select 1 / 0;
\endif
