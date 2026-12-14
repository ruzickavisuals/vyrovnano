// Kontroly konzistence (tests/checks.mjs): na repozitáři musí projít, a na schválně pokažené kopii musí každá zachytit chybu.
import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, runAll, checkAssets, checkPreload, checkVersion, checkConfig, checkSecrets, findSecrets, checkSql, checkNames, staticImports, sqlObjects } from './checks.mjs';

// Kopie potřebných souborů do dočasné složky (bez gitu: kontroly projdou složky samy).
function copy() {
  const dir = mkdtempSync(join(tmpdir(), 'vyrovnano-kontrola-'));
  for (const p of ['index.html', 'sw.js', 'app.js', 'logic.js', 'sync.js', 'auth.js', 'push.js', 'import.js', 'emoji.js', 'boot.js', 'styles.css',
    'config.js', 'privacy.html', 'manifest.webmanifest', 'ui', 'vendor', 'brand', 'supabase.sql', 'supabase/migrace', 'tests/sql/run.sh']) {
    cpSync(join(ROOT, p), join(dir, p), { recursive: true });
  }
  return dir;
}
const edit = (dir, f, from, to) => {
  const s = readFileSync(join(dir, f), 'utf8');
  assert.ok(s.includes(from), `${f}: nenalezeno ${from}`);
  writeFileSync(join(dir, f), s.replace(from, to));
};

test('kontroly: repozitář projde (ukázkový režim config.js povolen)', () => {
  for (const [name, problems] of Object.entries(runAll({ allowDemo: true }))) assert.deepEqual(problems, [], name);
});

test('kontroly: chybějící soubor v ASSETS, chybějící modulepreload, rozdílná verze, rozdílné supabase.sql', () => {
  const dir = copy();
  try {
    assert.deepEqual(checkAssets(dir), []);
    edit(dir, 'sw.js', "'ui/pay.js', ", '');
    assert.match(checkAssets(dir).join('\n'), /ui\/pay\.js chybí v ASSETS/);
    edit(dir, 'index.html', '<link rel="modulepreload" href="ui/share.js" />', '');
    assert.match(checkPreload(dir).join('\n'), /ui\/share\.js chybí/);
    edit(dir, 'sw.js', "'vyrovnano-v", "'vyrovnano-v9");
    assert.match(checkVersion(dir).join('\n'), /verze nesouhlasí/);
    edit(dir, 'supabase.sql', '(jpg|png|webp|pdf)$', '(jpg|png|webp|pdf|exe)$');
    assert.match(checkSql(dir).join('\n'), /funkce receipt_gid se liší/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Vymyšlené klíče jen pro test (nejsou skutečné).
const URL_OK = "export const SUPABASE_URL = 'https://pfikocjcjleshidgwapi.supabase.co';\n";
const cfg = (url, key) => `export const SUPABASE_URL = '${url}';\nexport const SUPABASE_KEY = '${key}';\n`;
const jwt = (payload) => ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'podpis_neni_skutecny'].join('.');
const PK = 'sb_publishable_TESTtestTESTtestTEST12';

test('kontroly: config.js bez klíče neprojde, s --allow-demo ano', () => {
  const demo = URL_OK + "export const SUPABASE_KEY = '';\n";
  assert.match(checkConfig(demo).join(), /SUPABASE_KEY je prázdný/);
  assert.deepEqual(checkConfig(demo, { allowDemo: true }), []);
  assert.deepEqual(checkConfig(URL_OK + `export const SUPABASE_KEY = '${PK}';\n`), []);
});

test('kontroly: config.js jen se správnou adresou a veřejným klíčem, tajný klíč nikdy', () => {
  const ok = 'https://pfikocjcjleshidgwapi.supabase.co';
  assert.match(checkConfig(cfg('https://jiny-projekt.supabase.co', PK)).join(), /SUPABASE_URL musí být/);
  assert.match(checkConfig(cfg('https://jiny-projekt.supabase.co', ''), { allowDemo: true }).join(), /SUPABASE_URL musí být/);
  assert.match(checkConfig(cfg(ok, 'sb_secret_TESTtestTESTtestTEST12')).join(), /sb_secret_/);
  assert.match(checkConfig(cfg(ok, 'sb_secret_TESTtestTESTtestTEST12'), { allowDemo: true }).join(), /sb_secret_/);
  assert.match(checkConfig(cfg(ok, jwt({ iss: 'supabase', role: 'service_role' }))).join(), /service_role/);
  assert.match(checkConfig(cfg(ok, jwt({ iss: 'supabase', role: 'anon' }))).join(), /musí být veřejný klíč sb_publishable_/);
  // Tajný klíč jinde v souboru (třeba v komentáři) taky neprojde.
  assert.match(checkConfig(cfg(ok, PK) + `// ${jwt({ role: 'service_role' })}\n`).join(), /service_role/);
  assert.match(checkConfig(cfg(ok, '') + "export const KLIC = 'sb_secret_x';\n", { allowDemo: true }).join(), /sb_secret_/);
  // service_role mimo token (komentář vedle obyčejného JWT s rolí anon) není tajný klíč.
  assert.deepEqual(findSecrets(`// service_role se v aplikaci nepoužívá\nconst k = '${jwt({ role: 'anon' })}';\n`), []);
  assert.deepEqual(findSecrets(`const k = '${jwt({ role: 'anon', note: 'x' })}'; // role: service_role\n`), []);
});

test('kontroly: tajný klíč v kterémkoli souboru aplikace se zachytí', () => {
  const dir = copy();
  try {
    assert.deepEqual(checkSecrets(dir), []);
    edit(dir, 'ui/pay.js', '\n', `\nconst x = '${jwt({ role: 'service_role' })}';\n`);
    edit(dir, 'sync.js', '\n', "\nconst y = 'sb_secret_TESTtestTESTtestTEST12';\n");
    const p = checkSecrets(dir).join('\n');
    assert.match(p, /ui\/pay\.js: obsahuje JWT s rolí service_role/);
    assert.match(p, /sync\.js: obsahuje tajný klíč sb_secret_/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('kontroly jmen: použití za ... bez importu se zachytí (případ CURRENCIES)', () => {
  const known = new Set(['CURRENCIES', 'fmt', 'Select']);
  const bad = "import { fmt } from '../logic.js';\nconst list = (c) => [...new Set([c, ...CURRENCIES])].map(fmt);\n";
  assert.deepEqual(checkNames({ 'ui/x.js': bad }, known), ['ui/x.js: používá, ale nedefinuje ani neimportuje: CURRENCIES']);
  const good = "import { fmt, CURRENCIES } from '../logic.js';\nconst list = (c) => [...new Set([c, ...CURRENCIES])].map(fmt);\n";
  assert.deepEqual(checkNames({ 'ui/x.js': good }, known), []);
});

test('kontroly jmen: nepoužitý import; vlastnost, atribut, klíč ani třída CSS nejsou použití', () => {
  const known = new Set(['fmt', 'calc', 'options', 'Select']);
  const src = "import { fmt, calc } from '../logic.js';\n" +
    'const a = (o) => o.fmt + html`<div class="calc-row" data-calc options=${o}>${{ fmt: 1 }}</div>`;\n';
  assert.deepEqual(checkNames({ 'ui/x.js': src }, known), ['ui/x.js: nepoužitý import: fmt, calc']);
  // Místní proměnná se stejným jménem jako hlídané jméno není chyba.
  assert.deepEqual(checkNames({ 'ui/y.js': 'function f() { const options = [1]; return options; }\n' }, known), []);
  assert.deepEqual(checkNames({ 'ui/z.js': 'const f = ({ options }) => options;\n' }, known), []);
});

test('kontroly: statické importy a objekty SQL', () => {
  assert.deepEqual(staticImports("import { a } from './a.js';\nexport { b } from '../b.js';\nimport './c.js';\nconst m = await import('./d.js');\n// import { x } from './x.js';\n"),
    ['./a.js', '../b.js', './c.js']);
  const o = sqlObjects("create or replace function public.f(a int)\nreturns int\nas $$\n  select 1\n$$;\nrevoke execute on function public.f(int) from public;\n" +
    'create table if not exists public.t (\n  id int\n);\ncreate policy "p" on storage.objects for select using (true);\n');
  assert.deepEqual([...o.keys()], ['funkce f', 'tabulka t', 'politika p']);
  assert.match(o.get('funkce f'), /revoke execute/);
});
