-- Výpis výsledků testu: řádek na test a souhrn.
reset role;
select case when ok then 'PASS ' else 'FAIL ' end || name || coalesce(case when not ok and detail <> '' then ' (' || detail || ')' end, '') from t.res order by n;
select 'SOUHRN ' || count(*) || ' testů, ' || count(*) filter (where not ok) || ' FAIL' from t.res;
