# Vyrovnáno

Webová aplikace (PWA) na dělení společných výdajů. Náhrada za Settle Up.

- Ostrý provoz: https://ruzickavisuals.github.io/vyrovnano/
- Zdrojový kód: https://github.com/ruzickavisuals/vyrovnano (větev `main`)
- Backend: Supabase (databáze, přihlášení, úložiště účtenek, jedna Edge Function)

Tento dokument je pro člověka, který aplikaci spravuje a kontroluje.

## Spuštění na vlastním počítači

Aplikace nemá žádný build. Jsou to statické soubory, stačí je servírovat přes HTTP. Není potřeba Node ani žádné balíčky, jen Python 3, který je na macOS po instalaci vývojářských nástrojů (`xcode-select --install`).

```bash
python3 -m http.server 5173
```

Pak otevři http://localhost:5173/ v prohlížeči. Přímé otevření `index.html` z disku nefunguje, protože aplikace používá ES moduly a service worker.

### Dva režimy

Chování řídí soubor `config.js`:

| `SUPABASE_KEY` | Co se stane |
| --- | --- |
| vyplněný (výchozí) | Aplikace se připojí k **ostré databázi**. Po přihlášení pracuješ se skutečnými daty uživatelů. |
| prázdný řetězec `''` | Lokální ukázkový režim bez účtů. Data jsou jen v prohlížeči (`localStorage`), nic se nikam neposílá. |

Pro zkoušení a kontrolu kódu používej ukázkový režim. Změnu `config.js` s prázdným klíčem **nikdy necommituj**, vypnula by synchronizaci všem.

Přihlášení přes Google funguje jen z adres povolených v Supabase (Authentication → URL Configuration). `localhost` tam ve výchozím stavu není.

### Service worker při vývoji

`sw.js` drží soubory v mezipaměti a novou verzi stahuje na pozadí, takže změna se projeví až při druhém načtení. Při vývoji je nejjednodušší v DevTools zapnout Application → Service Workers → „Bypass for network“, nebo otevírat stránku v anonymním okně.

## Struktura

| Soubor | Účel |
| --- | --- |
| `index.html` | Kostra stránky, CSP, načtení skriptů |
| `boot.js` | Hlídač startu: když se aplikace do 12 s nenačte, smaže mezipaměť a zkusí to znovu |
| `app.js` | Hlavní komponenta `App` (stav, synchronizace, navigace mezi okny), start aplikace, uložená data v zařízení |
| `ui/base.js` | Základní prvky rozhraní: ikony, animace a odezva, okno `Sheet`, dialogy (`ask`, `notify`), výběry, pole pro částky, avatar, výběr emoji |
| `ui/home.js` | Úvodní obrazovka se seznamem skupin a uvítáním |
| `ui/group.js` | Detail skupiny: záznamy, historie úprav, dluhy, statistiky |
| `ui/entry-form.js` | Formulář záznamu, účtenky, vysunutí klávesnice na telefonu |
| `ui/group-form.js` | Nastavení skupiny, kategorie, pravidelné platby |
| `ui/pay.js` | Vyrovnání dluhu, převod dluhu mezi skupinami |
| `ui/share.js` | Sdílení skupiny, „Kdo jsi?“, hledání |
| `ui/account.js` | Přihlášení, profil, notifikace, dvoufázové ověření, zálohy, průvodce; číslo verze `APP_VERSION` |
| `ui/qr.js` | QR kód pro platbu |
| `ui/invite.js` | Kód pozvánky z adresy a jeho úschova v zařízení |
| `logic.js` | Výpočty: dělení částek, zůstatky, vyrovnání dluhů, rozpoznání kategorií. Částky jsou celá čísla v haléřích |
| `sync.js` | Synchronizace se Supabase, slučování změn, validace dat ze serveru, účtenky |
| `auth.js` | Přihlášení (e-mail, Google) a práce s relací |
| `push.js` | Notifikace přes Web Push |
| `import.js` | Import dat ze Settle Up |
| `emoji.js` | Seznam emoji pro výběr ikon |
| `sw.js` | Service worker: offline provoz a aktualizace |
| `styles.css` | Všechny styly |
| `config.js` | Adresa a veřejný klíč Supabase |
| `vendor/preact-htm.js` | Preact a htm, přibalené, žádné CDN |
| `supabase.sql` | Kompletní schéma databáze (tabulky, RLS, funkce, plánované úlohy) |
| `supabase/migrace/` | Jednotlivé změny schématu podle data |
| `supabase/functions/notify/` | Edge Function pro rozesílání notifikací a úklid osiřelých účtenek (`paging.ts` čtení po stránkách, `text.ts` texty notifikací) |
| `privacy.html` | Zásady ochrany soukromí |
| `tests/` | Automatické testy a kontroly (viz Testy a kontroly); do aplikace ani do `sw.js` nepatří |
| `.github/workflows/kontrola.yml` | Automatické kontroly v GitHub Actions při každém push a pull requestu |
| `package.json` | Jen kvůli testům (ES moduly, Playwright pro test v prohlížeči); aplikace žádné balíčky nepoužívá |

## Nasazení

GitHub Pages servíruje větev `main` přímo. Push do `main` znamená nasazení, žádný mezikrok.

Při každém nasazení zvyš číslo verze **na dvou místech**:

- `sw.js`: `const VERSION = 'vyrovnano-vN'`
- `ui/account.js`: `const APP_VERSION = N` (zobrazuje se v záložce Účet)

Každý nový soubor aplikace (např. v `ui/`) patří do seznamu `ASSETS` v `sw.js` (jinak nefunguje offline) a do `<link rel="modulepreload">` v `index.html`. Moduly v `ui/` nesmí importovat `app.js`.

Když do aplikace přidáš nový soubor, doplň ho do seznamu `ASSETS` v `sw.js`, jinak nebude fungovat offline.

Ověření, že je nová verze venku:

```bash
curl -s "https://ruzickavisuals.github.io/vyrovnano/sw.js?$(date +%s)" | grep VERSION
```

## Backend (Supabase)

Projekt: `pfikocjcjleshidgwapi`. Přístup do administrace má jen Filip a musí ti ho přidělit zvlášť (Supabase → Organization → Team). Ze zdrojového kódu se do administrace dostat nedá.

- **Klíč v `config.js`** je veřejný (publishable). Smí být v repozitáři. Všechna ochrana dat stojí na pravidlech RLS v databázi, ne na utajení klíče.
- **Tajné klíče** (service role, heslo k databázi) v repozitáři nejsou a nesmí se tam dostat.
- **Schéma** se mění v SQL editoru v administraci. Každou změnu ulož jako nový soubor do `supabase/migrace/` a promítni do `supabase.sql`.
- **Pořadí nasazení:** nejdřív migrace v SQL editoru (a případně Edge Function), teprve potom push aplikace do `main`. Nová verze aplikace počítá s funkcemi z migrace.
- **Migrace 2026-12-13, 2026-12-14 a 2026-12-15 se spouštějí spolu, v jednom okně nasazení a v tomto pořadí.** Migraci 2026-12-13 nikdy nespouštěj samotnou později: vrátila by pomalou verzi `fix_future`, kterou 2026-12-14 nahrazuje (u velkých skupin by ukládání trvalo sekundy).
- **Edge Function `notify`** se nasazuje z administrace (Edge Functions → notify → Deploy). Klíče pro Web Push si generuje sama a ukládá do tabulky `app_secrets`.
- **Úložiště `uctenky`** je soukromé. K souborům se dostanou jen členové skupiny, kontroluje to funkce `can_use_receipt`. Cesta k souboru musí mít přesně tvar, který vytváří aplikace (`<id skupiny>/<jméno>.jpg|png|webp|pdf`, malými písmeny; `receipt_gid`). Smazat soubor smí jen ten, kdo ho nahrál, nebo vlastník skupiny (`can_delete_receipt`). Skupina má nejvýš 500 souborů a 300 MB (`can_upload_receipt`).
- **Úklid účtenek:** soubory starší než 30 dní, na které neodkazuje žádný záznam ani záloha skupiny, vybírá `receipt_orphans` a maže funkce `notify` (`{ "task": "receipts", "dry": false }`). Denní úloha `vyrovnano-uklid-uctenek` zatím běží jen na zkoušku (`cleanup_receipts(true)`): výsledek je v logu funkce `notify`. Ostré mazání zapne správce v SQL editoru: `select cron.schedule('vyrovnano-uklid-uctenek', '30 3 * * *', 'select public.cleanup_receipts(false)');`
- **Zálohy v databázi** běží přes `pg_cron` každých 15 minut (`backup_groups`). Ta zároveň maže záznamy o uloženích (`group_audit`) starší než 180 dní a záznamy notifikací (`notify_log`) starší než 2 dny.
- **Záznam o uloženích** (`group_audit`): server po každém uložení skupiny zapíše, kdo uložil a kolik záznamů přibylo, ubylo a změnilo se (u smazaných i jejich id). Členové ho čtou přes `list_audit` (zatím bez obrazovky v aplikaci).
- **Notifikace od uživatelů:** nejvýš 20 za minutu a 300 za den na uživatele (`notify_allow`), jinak funkce vrátí 429. Nadpis a jméno odesílatele skládá server z dat skupiny; text od aplikace zbaví odkazů.

### Pravidla, která je potřeba zachovat

- Cizí číslo účtu smí měnit jen administrátor. Uživatel mění jen své vlastní.
- Nastavení skupiny (název, ikona, barva, měna, konec akce, kategorie, cizí členové, obnova ze zálohy) mění jen ten, kdo skupinu založil, nebo administrátor. Běžnému členovi server změnu vrátí (`protect_group`).
- Záznam smí smazat jen ten, kdo ho zadal (`cb`; u starších záznamů bez `cb` ten, kdo platil), vlastník skupiny nebo administrátor. Jinak server vrátí `foreign delete` (`protect_entries`) a aplikace záznam vrátí zpátky. Skupinu samotnou smazat nejde, jde jen opustit.
- Administrátor má práva správce jen po přihlášení s dvoufázovým ověřením (aal2). Bez něj je jako běžný uživatel.
- Historie úprav ve skupině se jen doplňuje: server ji při uložení sloučí s uloženou, takže starý záznam nikdo nesmaže ani nepřepíše.
- Jedno uložení nesmí smazat víc než 50 záznamů a zároveň víc než 30 % skupiny (server vrátí `mass delete`, aplikace smazané záznamy vrátí a vysvětlí proč). Výjimka je výslovná obnova ze zálohy: aplikace při ní pošle čas zálohy (`restore` v datech, server ho neukládá) a výsledek musí obsahovat všechny záznamy té zálohy. Starší verze aplikace čas neposílají, takže u nich velká obnova skončí odmítnutím.
- Administrátor v aplikaci nevidí cizí skupiny.
- Platba přes QR kód nenese předvyplněnou zprávu.
- Data skupiny se při ukládání nikdy neořezávají. Skupina přes limit (5000 záznamů, 100 členů, 50 pravidelných plateb, 30 kategorií) se přestane synchronizovat a aplikace ukáže „Skupina je plná“; po smazání pár starých plateb na zařízení se synchronizace sama obnoví.
- Znaménko a barva částky u platby vždy odpovídají skutečnému směru peněz (funkce `myImpact` v `logic.js`).

## Co v repozitáři není

- Skutečná data uživatelů. Ta jsou jen v Supabase.
- Zálohovací a kontrolní skripty z Filipova Macu (`~/.config/vyrovnano/`) a šifrovací klíč k zálohám.

## Testy a kontroly

Všechno běží jen na tvém počítači nebo v GitHub Actions. Nic z toho se nepřipojuje k ostré databázi, nepotřebuje žádná hesla ani klíče a nic nikam nenasazuje. Testovací data jsou vymyšlená.

| Co | Příkaz | Co ověří |
| --- | --- | --- |
| Testy logiky | `node --test tests/` | Výpočty, slučování změn, validace dat, kontrola zálohy, texty notifikací. Potřebuje Node 23.6 nebo novější, nic se neinstaluje. Každý požadavek na Supabase v testech skončí chybou. |
| Kontroly konzistence | `node tests/checks.mjs --allow-demo` | Každý soubor aplikace je v `ASSETS` v `sw.js` (jinak by offline chyběl) a nic navíc; všechny moduly mají `modulepreload` v `index.html`; `VERSION` v `sw.js` = `APP_VERSION`; funkce, tabulky a politiky z migrací jsou v `supabase.sql` ve stejném znění; moduly nepoužívají jméno, které nedefinují ani neimportují, a nemají nepoužitý import. Bez `--allow-demo` navíc selže, když `config.js` nemá klíč (to je pojistka proti commitnutí ukázkového režimu; místně v ukázkovém režimu proto používej `--allow-demo`). |
| Testy databáze | `sh tests/sql/run.sh` | Celé schéma v dočasných databázích ve dvou variantách: nová instalace ze `supabase.sql` a starší schéma (`tests/sql/fixtures`) + migrace, každá spuštěná dvakrát. Přístupová pravidla (cizí člověk, člen, vyhozený člen, správce bez dvoufázového ověření, účtenky), ochrana historie a proti hromadnému mazání, obnova ze zálohy, rychlost u skupiny s 5 000 záznamy. Potřebuje místní Postgres 15+ a `psql`, a to samostatný cluster nastavený jako Supabase: superuživatel `supabase_admin`, role `postgres` superuživatelem není a schéma vlastní Protože testy mění role celého serveru, běží jen na clusteru se značkou `cluster_name = 'vyrovnano-test'` (nastaví ji `initdb -c cluster_name=vyrovnano-test`); jinde, třeba na místním `supabase start`, skončí dřív, než cokoli změní. Na konci role vrátí, jak byly. Připojení se nastavuje jako u `psql` (`PGHOST`, `PGPORT`, `PGUSER=supabase_admin`, `PGPASSWORD`). Testovací databáze se na konci smažou. Testy běží dvakrát: s rolí `postgres` s `BYPASSRLS` i bez (`VLASTNIK`, výchozí obojí), protože skutečné nastavení v Supabase není potvrzené. **Nikdy ho nespouštěj proti Supabase.** |
| Test v prohlížeči | `npm install` jednou, pak `npx playwright install chromium` a `npm run test:e2e` | Ukázkový režim v Chromiu: ukázková skupina, nová platba všemi třemi způsoby dělení a změna zůstatků, Vyrovnat s QR kódem, Přehled, Upravit skupinu s dotazem na rozpracované změny, Moje dluhy, hledání, účet. Selže při jakékoli chybě v konzoli. Aplikace běží z dočasné kopie s prázdným klíčem (`tests/e2e/demo-server.sh`), `config.js` v repozitáři se nemění. Každý požadavek mimo localhost test zablokuje. |

Místní Postgres na macOS: `brew install postgresql@17`, pak třeba `initdb -D /tmp/pg -U supabase_admin -A trust -c cluster_name=vyrovnano-test && pg_ctl -D /tmp/pg -o "-p 54320 -c listen_addresses=''" -l /tmp/pg.log start` a `PGHOST=/tmp PGPORT=54320 PGUSER=supabase_admin sh tests/sql/run.sh`.

**GitHub Actions** (`.github/workflows/kontrola.yml`) při každém push a pull requestu spustí: syntaxi všech JS souborů (`node --check`), testy logiky, kontroly konzistence přísně (i `config.js`), testy databáze proti dočasnému Postgresu 17 a test v prohlížeči. Workflow má jen právo číst repozitář, nepoužívá tajemství a jediné akce jsou oficiální `actions/*`. Při selhání uloží snímky obrazovky jako artefakt běhu na 3 dny. Instalace Playwrightu stahuje balíček z npm a prohlížeč od Microsoftu; samotný test pak mimo localhost nic nepošle.

## Kontrola po změně

Většinu kontrol dělají automatické testy výše (místně a v GitHub Actions). Ručně zbývá to, co automaticky ověřit nejde:

1. Přihlášený účet (ne v ukázkovém režimu, na zkušebním účtu): uložení a synchronizace na druhém zařízení, pozvánka, notifikace.
2. Účtenky: nahrání fotky a PDF, zobrazení, smazání.
3. Obnova ze zálohy (Účet → Zálohy) včetně potvrzení u velkého rozdílu.
4. Úzké okno (375 px), tmavý i světlý režim, žádná porušení CSP v konzoli.
5. Po nasazení ověř číslo verze v záložce Účet.
