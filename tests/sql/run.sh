#!/bin/sh
# Testy SQL proti dočasné databázi. Připojení k Postgresu jako u psql: proměnné PGHOST, PGPORT, PGUSER, PGPASSWORD
# (a PGDATABASE pro databázi, ze které se zakládají ty dočasné; výchozí postgres). Jako v Supabase: připojuje se
# superuživatel supabase_admin (PGUSER=supabase_admin, cluster založený initdb -U supabase_admin) a role postgres
# superuživatelem není. Na serveru, kde je postgres superuživatel, testy hned skončí chybou (nic nezmění).
# Pojistka: testy mění role celého serveru (zakládají anon, authenticated…, mění BYPASSRLS role postgres), proto běží
# jen na clusteru výslovně založeném pro ně, se značkou cluster_name = 'vyrovnano-test' (initdb -c cluster_name=…).
# Jinde (např. místní „supabase start“) skončí dřív, než cokoli změní. Na konci vrátí role do původního stavu:
# role, které předtím neexistovaly, smaže, a roli postgres vrátí původní BYPASSRLS.
# Dvě varianty:
#   nova    = čistá instalace: celé supabase.sql,
#   upgrade = stav před změnami (fixtures/supabase-pred-zmenami.sql) a migrace 2026-12-09 až 2026-12-15, každá dvakrát.
# Ke každé variantě: scenare.sql (pravidla), utoky.sql (přístupová práva), casy.sql (rychlost u 5000 záznamů).
# Objekty v public pak patří roli postgres bez superuživatelských práv (vlastnik.sql), jako v Supabase.
# VLASTNIK = atribut RLS role postgres; výchozí obojí ("BYPASSRLS NOBYPASSRLS"), protože skutečné nastavení nevíme.
# Rozšíření pg_cron a pg_net v běžném Postgresu nejsou: jejich „create extension“ se vynechá a nahradí je prostredi.sql.
# Vypíše PASS/FAIL ke každému testu; při jakékoli chybě skončí nenulovým kódem.
set -u
cd "$(dirname "$0")"
ROOT=../..
ADMIN_DB=${PGDATABASE:-postgres}
VLASTNIK=${VLASTNIK:-BYPASSRLS NOBYPASSRLS}
PSQL="psql -X -q -v ON_ERROR_STOP=1"
MIGRACE="2026-12-09-uctenky 2026-12-13-casova-razitka 2026-12-14-bezpecnost 2026-12-15-spolehlivost"
TMP=$(mktemp -d)
DBS=""
fail=0

ROLE="anon authenticated service_role postgres supabase_storage_admin"
NOVE_ROLE=""
POSTGRES_BYPASS=""

uklid() {
  for db in $DBS; do $PSQL -d "$ADMIN_DB" -c "drop database if exists \"$db\"" >/dev/null 2>&1; done
  if [ -n "$POSTGRES_BYPASS" ]; then
    $PSQL -d "$ADMIN_DB" -c "alter role postgres $POSTGRES_BYPASS" >/dev/null 2>&1 || echo "VAROVÁNÍ: roli postgres se nepodařilo vrátit $POSTGRES_BYPASS"
  fi
  for r in $NOVE_ROLE; do
    $PSQL -d "$ADMIN_DB" -c "drop role if exists $r" >/dev/null 2>&1 || echo "VAROVÁNÍ: roli $r se nepodařilo smazat"
  done
  rm -rf "$TMP"
}
trap uklid EXIT
trap 'exit 130' INT TERM

# Jen na clusteru založeném pro testy (značka cluster_name). Nic předtím nesmí změnit role.
ZNACKA=$($PSQL -At -d "$ADMIN_DB" -c "select current_setting('cluster_name')" 2>/dev/null)
if [ "$ZNACKA" != vyrovnano-test ]; then
  echo "FAIL: cluster nemá značku cluster_name = 'vyrovnano-test' (má '${ZNACKA}'). Testy SQL mění role celého serveru,"
  echo "      proto běží jen na clusteru založeném pro ně: initdb -U supabase_admin -c cluster_name=vyrovnano-test (viz README)."
  exit 1
fi
# Výchozí stav rolí, aby šel na konci vrátit.
for r in $ROLE; do
  [ "$($PSQL -At -d "$ADMIN_DB" -c "select count(*) from pg_roles where rolname = '$r'")" = 0 ] && NOVE_ROLE="$NOVE_ROLE $r"
done
case "$($PSQL -At -d "$ADMIN_DB" -c "select rolbypassrls from pg_roles where rolname = 'postgres'")" in
  t) POSTGRES_BYPASS=BYPASSRLS ;;
  f) POSTGRES_BYPASS=NOBYPASSRLS ;;
esac

# Soubor schématu bez rozšíření, která v testu nahrazuje prostredi.sql.
bez_rozsireni() { sed -E '/^create extension if not exists pg_(cron|net)/d' "$1"; }

# Založí databázi a načte do ní prostředí a schéma podle varianty.
priprav() { # $1 = varianta, $2 = jméno databáze, $3 = BYPASSRLS / NOBYPASSRLS
  $PSQL -d "$ADMIN_DB" -c "create database \"$2\"" >/dev/null || return 1
  DBS="$DBS $2"
  {
    cat prostredi.sql
    if [ "$1" = nova ]; then
      bez_rozsireni "$ROOT/supabase.sql"
    else
      bez_rozsireni fixtures/supabase-pred-zmenami.sql
      for kolo in 1 2; do for m in $MIGRACE; do bez_rozsireni "$ROOT/supabase/migrace/$m.sql"; done; done
    fi
  } > "$TMP/schema.sql"
  $PSQL -d "$2" -f "$TMP/schema.sql" > "$TMP/schema.out" 2>&1 || { echo "FAIL $1: schéma se nenačetlo"; grep -m5 ERROR "$TMP/schema.out"; return 1; }
  $PSQL -d "$2" -v rls="$3" -f vlastnik.sql > "$TMP/vlastnik.out" 2>&1 || { echo "FAIL $1: vlastník schématu"; grep -m5 -E "ERROR|vlastnik" "$TMP/vlastnik.out"; return 1; }
}

# Jako v Supabase nesmí být role postgres superuživatel (jinak by testy RLS nic neověřily). Na takovém serveru nic neměníme.
if [ "$($PSQL -At -d "$ADMIN_DB" -c "select coalesce(bool_or(rolsuper), false) from pg_roles where rolname = 'postgres'")" != f ]; then
  echo "FAIL: role postgres je na tomto serveru superuživatel nebo se nejde připojit. Testy SQL potřebují samostatný cluster"
  echo "      se superuživatelem supabase_admin: initdb -U supabase_admin, pak PGUSER=supabase_admin (viz README)."
  exit 1
fi

for rls in $VLASTNIK; do
for varianta in nova upgrade; do
  for test in scenare utoky casy; do
    db="vyrovnano_test_$$_${varianta}_$test"
    if ! priprav "$varianta" "$db" "$rls"; then fail=1; continue; fi
    out="$TMP/$varianta-$test.out"
    if ! $PSQL -d "$db" -f "$test.sql" > "$out" 2>&1; then
      echo "FAIL $rls $varianta/$test: chyba při běhu"; grep -m5 -E "ERROR|psql:" "$out"; fail=1
    fi
    grep -E '^(PASS|FAIL|ČAS) ' "$out" | sed "s|^|[$rls $varianta/$test] |"
    grep -q '^FAIL ' "$out" && fail=1
    grep -q '^SOUHRN ' "$out" || { echo "FAIL $rls $varianta/$test: chybí souhrn"; fail=1; }
    grep '^SOUHRN ' "$out" | sed "s|^|[$rls $varianta/$test] |"
    $PSQL -d "$ADMIN_DB" -c "drop database if exists \"$db\"" >/dev/null 2>&1
  done
done
done

if [ $fail -eq 0 ]; then echo "SQL testy: vše prošlo"; else echo "SQL testy: SELHALO"; fi
exit $fail
