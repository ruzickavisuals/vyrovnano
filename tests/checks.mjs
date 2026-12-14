// Kontroly konzistence repozitáře (bez závislostí, jen Node). Spuštění: node tests/checks.mjs [--allow-demo]
//  1. soubory aplikace ↔ seznam ASSETS v sw.js (jinak aplikace offline nefunguje), modulepreload v index.html,
//  2. číslo verze v sw.js (VERSION) = APP_VERSION v ui/account.js,
//  3. config.js: přesně adresa projektu a veřejný klíč sb_publishable_… (ukázkový režim s prázdným klíčem povolí jen
//     --allow-demo); nikde v souborech aplikace žádný tajný klíč (sb_secret_…, JWT s rolí service_role),
//  4. funkce, tabulky a politiky z migrací (od stavu tests/sql/fixtures) jsou v supabase.sql ve stejném znění,
//  5. každé jméno, které moduly app.js a ui/*.js používají, je v modulu definované nebo importované (i za `...`),
//     a žádný import nezůstal nepoužitý.
//     Známé meze (kontrola je textová, ne parser): jméno deklarované kdekoli v modulu (i v jiné funkci) se bere jako
//     definované všude v modulu, takže chybějící import se neodhalí, když stejné jméno má i nějaká místní proměnná;
//     jméno uvnitř řetězce nebo šablony (mimo ${…}) se počítá jako použití, takže nepoužitý import zůstane
//     neodhalený, když se jeho jméno objeví v textu; blokové komentáře /* */ se neodstraňují.
// Vypíše nalezené problémy a skončí kódem 1, když nějaký je. Funkce se dají volat i z testů (tests/checks.test.js).
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (root, f) => readFileSync(join(root, f), 'utf8');

/* ---------- 1. Soubory aplikace, ASSETS a modulepreload ---------- */

// Soubory, které patří do aplikace: v kořeni *.js (kromě sw.js), *.css, *.html, *.webmanifest; ui/*.js; vendor/*; brand/*.
const isClientFile = (f) =>
  (/^[^/]+\.(js|css|html|webmanifest)$/.test(f) && f !== 'sw.js')
  || /^ui\/[^/]+\.js$/.test(f) || /^vendor\/[^/]+$/.test(f) || /^brand\/[^/]+$/.test(f);

// Soubory repozitáře (sledované i nové, bez ignorovaných); bez gitu prostý výpis složek.
export function repoFiles(root = ROOT) {
  try {
    return execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
      .split('\n').filter(Boolean).filter((f) => existsSync(join(root, f)));
  } catch {
    const out = [];
    const walk = (d) => {
      for (const n of readdirSync(join(root, d))) {
        if (n.startsWith('.') || n === 'node_modules') continue;
        const p = d ? `${d}/${n}` : n;
        if (statSync(join(root, p)).isDirectory()) walk(p); else out.push(p);
      }
    };
    walk('');
    return out;
  }
}

export function parseAssets(sw) {
  const m = sw.match(/const ASSETS = \[([\s\S]*?)\];/);
  if (!m) return null;
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

export function checkAssets(root = ROOT, files = repoFiles(root)) {
  const problems = [];
  const assets = parseAssets(read(root, 'sw.js'));
  if (!assets) return ['sw.js: seznam ASSETS nenalezen'];
  const client = files.filter(isClientFile);
  for (const f of client) if (!assets.includes(f)) problems.push(`sw.js: soubor ${f} chybí v ASSETS (offline by chyběl)`);
  for (const a of assets) {
    if (a === './') continue;
    if (!existsSync(join(root, a))) problems.push(`sw.js: ASSETS obsahuje ${a}, který neexistuje`);
    else if (!isClientFile(a)) problems.push(`sw.js: ASSETS obsahuje ${a}, který do aplikace nepatří`);
  }
  if (!assets.includes('./')) problems.push("sw.js: ASSETS musí obsahovat './'");
  if (new Set(assets).size !== assets.length) problems.push('sw.js: ASSETS obsahuje některý soubor dvakrát');
  return problems;
}

// Statické importy modulu (import … from './x.js', export … from './x.js', import './x.js'); dynamické import() ne.
export function staticImports(src) {
  const code = src.replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(/(?:^|[\s;])(?:import|export)\s+(?:[^'";]*?\sfrom\s+)?['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
}

// Všechny moduly, které aplikace načte staticky z app.js (bez app.js samotného).
export function moduleGraph(root = ROOT, entry = 'app.js') {
  const seen = new Set();
  const visit = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    if (!existsSync(join(root, f))) return;
    for (const spec of staticImports(read(root, f))) visit(normalize(join(dirname(f), spec)).split('\\').join('/'));
  };
  visit(entry);
  seen.delete(entry);
  return [...seen];
}

export function checkPreload(root = ROOT) {
  const problems = [];
  const html = read(root, 'index.html');
  const pre = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
  const mods = moduleGraph(root);
  for (const m of mods) {
    if (!existsSync(join(root, m))) problems.push(`import: modul ${m} neexistuje`);
    else if (!pre.includes(m)) problems.push(`index.html: modul ${m} chybí v <link rel="modulepreload">`);
  }
  for (const p of pre) if (!mods.includes(p)) problems.push(`index.html: modulepreload ${p} aplikace staticky nenačítá`);
  return problems;
}

/* ---------- 2. Verze ---------- */

export function checkVersion(root = ROOT) {
  const sw = read(root, 'sw.js').match(/const VERSION = 'vyrovnano-v(\d+)'/);
  const app = read(root, 'ui/account.js').match(/const APP_VERSION = (\d+);/);
  if (!sw) return ["sw.js: const VERSION = 'vyrovnano-vN' nenalezeno"];
  if (!app) return ['ui/account.js: const APP_VERSION = N nenalezeno'];
  return sw[1] === app[1] ? [] : [`verze nesouhlasí: sw.js VERSION ${sw[1]}, ui/account.js APP_VERSION ${app[1]}`];
}

/* ---------- 3. config.js ---------- */

// Jediná povolená adresa a tvar veřejného klíče. Tajný klíč do aplikace nikdy nepatří: kdo by ho z ní vyčetl,
// obešel by všechna pravidla databáze.
export const SUPABASE_URL = 'https://pfikocjcjleshidgwapi.supabase.co';
const PUBLISHABLE = /^sb_publishable_[A-Za-z0-9_-]{20,}$/;
const JWT = /eyJ[A-Za-z0-9_-]{5,}\.(eyJ[A-Za-z0-9_-]{5,})\.[A-Za-z0-9_-]*/g;

// Tajné klíče v textu souboru: sb_secret_… a JWT, jehož vlastní obsah (dekódovaný payload) má roli service_role.
// Samotné slovo service_role jinde v souboru (komentář, název role v kódu) chybou není.
export function findSecrets(src) {
  const found = [];
  if (/sb_secret_/.test(src)) found.push('tajný klíč sb_secret_');
  for (const m of src.matchAll(JWT)) {
    let payload = '';
    try { payload = Buffer.from(m[1], 'base64url').toString('utf8'); } catch {}
    if (/"role"\s*:\s*"service_role"/.test(payload)) found.push('JWT s rolí service_role');
  }
  return found;
}

export function checkConfig(src, { allowDemo = false } = {}) {
  const problems = findSecrets(src).map((s) => `config.js: obsahuje ${s} – nikdy do repozitáře, klíč hned zneplatni v Supabase`);
  const url = src.match(/^export const SUPABASE_URL = '([^']*)';$/m);
  const key = src.match(/^export const SUPABASE_KEY = '([^']*)';$/m);
  if (!url || !key) return [...problems, 'config.js: SUPABASE_URL nebo SUPABASE_KEY nenalezeno'];
  if (url[1] !== SUPABASE_URL) problems.push(`config.js: SUPABASE_URL musí být ${SUPABASE_URL}`);
  if (key[1] === '') {
    if (!allowDemo) problems.push('config.js: SUPABASE_KEY je prázdný (ukázkový režim) – do repozitáře patří skutečný veřejný klíč');
  } else if (!PUBLISHABLE.test(key[1])) {
    problems.push('config.js: SUPABASE_KEY musí být veřejný klíč sb_publishable_…');
  }
  return problems;
}

// Žádný soubor aplikace (to, co se posílá do prohlížeče) nesmí obsahovat tajný klíč.
export function checkSecrets(root = ROOT, files = repoFiles(root)) {
  const problems = [];
  for (const f of files.filter((x) => isClientFile(x) && !/\.(png|jpe?g|webp|ico)$/.test(x))) {
    for (const s of findSecrets(read(root, f))) problems.push(`${f}: obsahuje ${s}`);
  }
  return problems;
}

/* ---------- 4. supabase.sql ↔ migrace ---------- */

// Migrace, které platí od stavu tests/sql/fixtures (stejný seznam jako MIGRACE v tests/sql/run.sh).
export function migrationList(root = ROOT) {
  const m = read(root, 'tests/sql/run.sh').match(/^MIGRACE="([^"]+)"/m);
  return m ? m[1].split(/\s+/).map((n) => `supabase/migrace/${n}.sql`) : [];
}

// Definice objektů v SQL: funkce (i s revoke/grant hned za ní), tabulky, politiky. Klíč → poslední znění.
export function sqlObjects(sql) {
  const out = new Map();
  const add = (k, v) => { out.delete(k); out.set(k, v); };
  for (const m of sql.matchAll(/create or replace function public\.(\w+)\([\s\S]*?\n\$\$;\n(?:(?:revoke|grant) [^\n]*\n)*/g)) add(`funkce ${m[1]}`, m[0]);
  for (const m of sql.matchAll(/create table if not exists public\.(\w+) \([\s\S]*?\n\);\n/g)) add(`tabulka ${m[1]}`, m[0]);
  for (const m of sql.matchAll(/create policy "([^"]+)"[\s\S]*?(?=;|\$p\$)/g)) add(`politika ${m[1]}`, m[0]);
  return out;
}

export function checkSql(root = ROOT) {
  const problems = [];
  const list = migrationList(root);
  if (!list.length) return ['tests/sql/run.sh: seznam MIGRACE nenalezen'];
  const want = new Map();
  for (const f of list) {
    if (!existsSync(join(root, f))) { problems.push(`migrace ${f} neexistuje`); continue; }
    for (const [k, v] of sqlObjects(read(root, f))) want.set(k, { v, f });
  }
  const have = sqlObjects(read(root, 'supabase.sql'));
  for (const [k, { v, f }] of want) {
    if (!have.has(k)) problems.push(`supabase.sql: chybí ${k} (z ${f})`);
    else if (have.get(k) !== v) problems.push(`supabase.sql: ${k} se liší od poslední verze v ${f}`);
  }
  return problems;
}

/* ---------- 5. Nedefinovaná jména a nepoužité importy ---------- */

const DEF = /^(?:export )?(?:async )?(?:function\*?|const|let|var|class) ([A-Za-z_$][\w$]*)/gm;
const IMPORT = /import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g;
const EXPORTS = /^export (?:async )?(?:function\*?|const|let|var|class) ([A-Za-z_$][\w$]*)|^export \{([^}]*)\}/gm;
// Použití jména: ne za tečkou (vlastnost), ne jako atribut šablony (jmeno=${…}) ani klíč objektu ({ jmeno: … }),
// ne jako část slova s pomlčkou (data-calc, calc-row: atributy a třídy CSS).
// Rozbalení `...X` je použití X: tři tečky se předem nahradí mezerami.
const USE = /(?<![\w$.]|\w-)([A-Za-z_$][\w$]*)(?!\s*=\s*[$"'{])(?![\w$]|-\w)/g;
const KEY = /(?<=[{,]\s*)([A-Za-z_$][\w$]*)(?=\s*:)/g;

const importsOf = (src) => [...src.matchAll(IMPORT)].flatMap((m) => m[1].split(',').map((n) => n.trim().split(/\s+as\s+/).pop()).filter(Boolean));
const exportsOf = (src) => [...src.matchAll(EXPORTS)].flatMap((m) => (m[1] ? [m[1]] : m[2].split(',').map((n) => n.trim().split(/\s+as\s+/).pop()).filter(Boolean)));
// Kód bez řádkových komentářů, importů a exportních seznamů; spread `...` nahrazený mezerami.
// (Blokové komentáře projekt nepoužívá; jejich odstranění by spletl text jako accept="image/*".)
const codeOf = (src) => src.replace(/\.\.\./g, '   ')
  .split('\n').filter((l) => !/^\s*(\/\/|import |export \{)/.test(l)).join('\n');
// Jméno deklarované kdekoli v modulu (i lokálně): const/let/var/function/class, parametr, destrukturace.
const declaredLocally = (code, n) => new RegExp(
  `(?:\\b(?:const|let|var|function\\*?|class)\\s+${n}\\b)` +
  `|(?:\\b(?:const|let|var)\\s*[\\[{][^=;]*?(?<![\\w$.])${n}(?![\\w$])[^=;]*?[\\]}]\\s*=)` +
  `|(?:\\(\\s*(?:[^()]*?[,{\\[]\\s*)?${n}\\s*(?:=[^,)]*)?(?:[,}\\]][^()]*?)?\\)\\s*=>)` +
  `|(?:(?<![\\w$.])${n}\\s*=>)` +
  `|(?:\\bfunction\\s*[\\w$]*\\s*\\([^)]*?(?<![\\w$.])${n}(?![\\w$])[^)]*\\))` +
  `|(?:\\bcatch\\s*\\(\\s*${n}\\s*\\))` +
  `|(?:\\bfor\\s*\\(\\s*(?:const|let|var)\\s+[\\[{]?[^;)]*?(?<![\\w$.])${n}(?![\\w$]))`).test(code);

// sources: { 'app.js': text, 'ui/x.js': text, … } – moduly ke kontrole; known: jména, která hlídáme
// (definovaná nebo exportovaná některým modulem aplikace). Vrací seznam problémů.
export function checkNames(sources, known) {
  const problems = [];
  for (const [f, src] of Object.entries(sources)) {
    const imported = importsOf(src);
    const top = new Set([...src.matchAll(DEF)].map((m) => m[1]));
    const code = codeOf(src);
    const keys = new Set([...code.matchAll(KEY)].map((m) => m.index));
    const used = new Set();
    for (const m of code.matchAll(USE)) if (!keys.has(m.index)) used.add(m[1]);
    const missing = [...used].filter((n) => known.has(n) && !top.has(n) && !imported.includes(n) && !declaredLocally(code, n)).sort();
    const unused = imported.filter((n) => !used.has(n));
    if (missing.length) problems.push(`${f}: používá, ale nedefinuje ani neimportuje: ${missing.join(', ')}`);
    if (unused.length) problems.push(`${f}: nepoužitý import: ${unused.join(', ')}`);
  }
  return problems;
}

export function checkModuleNames(root = ROOT) {
  const files = ['app.js', ...readdirSync(join(root, 'ui')).filter((f) => f.endsWith('.js')).sort().map((f) => `ui/${f}`)];
  const sources = Object.fromEntries(files.map((f) => [f, read(root, f)]));
  // Hlídaná jména: co exportuje kterýkoli modul aplikace (i vendor) a co definují app.js a ui/*.js na nejvyšší
  // úrovni – tedy jména, která se mezi moduly přesouvají a importují. Vnitřní pomocníci jiných souborů (např. `str`
  // v sync.js) se nehlídají: stejné jméno mívají místní proměnné.
  const known = new Set();
  for (const f of repoFiles(root).filter((x) => isClientFile(x) && x.endsWith('.js'))) for (const n of exportsOf(read(root, f))) known.add(n);
  for (const src of Object.values(sources)) for (const m of src.matchAll(DEF)) known.add(m[1]);
  return checkNames(sources, known);
}

/* ---------- Spuštění ---------- */

export function runAll({ root = ROOT, allowDemo = false } = {}) {
  return {
    'soubory a ASSETS': checkAssets(root),
    modulepreload: checkPreload(root),
    verze: checkVersion(root),
    'config.js': checkConfig(read(root, 'config.js'), { allowDemo }),
    'tajné klíče v aplikaci': checkSecrets(root),
    'supabase.sql a migrace': checkSql(root),
    'jména v modulech': checkModuleNames(root),
  };
}

if (process.argv[1] && relative(process.argv[1], fileURLToPath(import.meta.url)) === '') {
  const allowDemo = process.argv.includes('--allow-demo');
  let bad = 0;
  for (const [name, problems] of Object.entries(runAll({ allowDemo }))) {
    if (problems.length) {
      bad += problems.length;
      console.log(`FAIL ${name}`);
      for (const p of problems) console.log(`  - ${p}`);
    } else console.log(`PASS ${name}`);
  }
  console.log(bad ? `Kontroly: ${bad} problémů` : 'Kontroly: vše v pořádku');
  process.exit(bad ? 1 : 0);
}
