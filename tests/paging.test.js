// Testy stránkování pro serverovou funkci notify (supabase/functions/notify/paging.ts).
// Node umí TypeScript bez sestavení (jen odstraní typy), proto ho můžeme importovat přímo.
import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allRows, allUsers, chunks, inChunks, PAGE } from '../supabase/functions/notify/paging.ts';

// Falešná tabulka s jedinečným klíčem `id`: vrací řádky s klíčem ostře za `after`, nejvýš min(limit, max)
// (jako PostgREST s limitem max_rows). `mutate` se zavolá po každé stránce (přidání/smazání řádků mezi stránkami).
const table = (n, max = PAGE, mutate = () => {}) => {
  let rows = Array.from({ length: n }, (_, i) => ({ id: String(i).padStart(6, '0') }));
  const calls = [];
  const query = async (after, limit) => {
    calls.push([after?.id ?? null, limit]);
    const out = rows.filter((r) => !after || r.id > after.id).slice(0, Math.min(limit, max));
    rows = mutate(rows) ?? rows;
    return { data: out, error: null };
  };
  return { get rows() { return rows; }, calls, query };
};

test('allRows: načte víc než 1000 řádků po stránkách podle klíče', async () => {
  const t = table(2500);
  const out = await allRows(t.query);
  assert.equal(out.length, 2500);
  assert.deepEqual(out.map((r) => r.id), t.rows.map((r) => r.id));
  assert.deepEqual(t.calls.slice(0, 3), [[null, 1000], ['000999', 1000], ['001999', 1000]]);
});

test('allRows: menší stránka (skupiny po 100), přesný násobek i prázdná tabulka', async () => {
  const t = table(250);
  assert.equal((await allRows(t.query, 100)).length, 250);
  assert.equal(t.calls.length, 4, '3 stránky + prázdná');
  assert.equal((await allRows(table(2000).query)).length, 2000);
  assert.equal((await allRows(table(0).query)).length, 0);
});

test('allRows: server s menším limitem (500) – kratší stránka neukončí čtení předčasně', async () => {
  assert.equal((await allRows(table(1700, 500).query)).length, 1700);
});

test('allRows: smazání řádku mezi stránkami nic nepřeskočí (keyset, ne offset)', async () => {
  let first = true;
  // Po první stránce zmizí jeden z už přečtených řádků – při stránkování posunem by se přeskočil řádek 1000.
  const t = table(1500, PAGE, (rows) => (first ? ((first = false), rows.filter((r) => r.id !== '000005')) : rows));
  const out = await allRows(t.query);
  assert.ok(out.some((r) => r.id === '001000'));
  assert.equal(new Set(out.map((r) => r.id)).size, out.length, 'bez duplicit');
  assert.equal(out.length, 1500);
});

test('allRows: chyba na kterékoli stránce = výjimka, žádná částečná data', async () => {
  let n = 0;
  const q = async (after, limit) => (++n === 2 ? { data: null, error: { message: 'timeout' } } : { data: Array.from({ length: limit }, (_, i) => ({ id: i })), error: null });
  await assert.rejects(() => allRows(q), /timeout/);
});

test('chunks a inChunks: dělí po 200 a spojí výsledky', async () => {
  const ids = Array.from({ length: 450 }, (_, i) => `u${i}`);
  assert.deepEqual(chunks(ids).map((c) => c.length), [200, 200, 50]);
  assert.deepEqual(chunks([]), []);
  const seen = [];
  const out = await inChunks(ids, async (part) => { seen.push(part.length); return { data: part.map((id) => ({ id })), error: null }; });
  assert.deepEqual(seen, [200, 200, 50]);
  assert.equal(out.length, 450);
  await assert.rejects(() => inChunks(ids, async () => ({ data: null, error: new Error('boom') })), /boom/);
});

test('allUsers: projde všechny stránky účtů, chyba = výjimka', async () => {
  const users = Array.from({ length: 2345 }, (_, i) => ({ id: `u${i}` }));
  const pages = [];
  const list = async (page, perPage) => { pages.push(page); return { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null }; };
  assert.equal((await allUsers(list)).length, 2345);
  assert.deepEqual(pages, [1, 2, 3, 4]);
  await assert.rejects(() => allUsers(async () => ({ data: null, error: { message: 'denied' } })), /denied/);
});
