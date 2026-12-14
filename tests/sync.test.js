// Testy slučování a synchronizace (sync.js). Spuštění: node --test tests/
import { BLOCKED, mockServer, restoreGuard, GID, member, entry, group } from './setup.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  merge, sanitize, canon, shared, syncGroup, checkClock, pruneDead, resolveFuture, mergeRemote, wasTruncated,
  GroupFullError, MassDeleteError, undoDeletes, LIMITS, DEAD_MAX,
} from '../sync.js';
import { clock, clockKnown, later, setClockSkew, loadClock, CLOCK_TTL, FUTURE_MAX, runRecurring, recStamp } from '../logic.js';

beforeEach(() => { restoreGuard(); setClockSkew(0); });

const DAY = 864e5;
const NOW = Date.now();
const many = (n, u = 1000, pfx = 'e') => Array.from({ length: n }, (_, i) => entry(`${pfx}${i}`, u + i));

/* ---------- pojistka proti produkci ---------- */
test('pojistka: požadavek na *.supabase.co bez podvrženého serveru vyhodí chybu', async () => {
  await assert.rejects(() => fetch('https://pfikocjcjleshidgwapi.supabase.co/rest/v1/rpc/get_group'), new RegExp(BLOCKED));
  await assert.rejects(() => syncGroup({ ...group(), remote: true }), new RegExp(BLOCKED));
});

/* ---------- canon ---------- */
test('canon: nezáleží na pořadí klíčů a vynechá undefined', () => {
  assert.equal(canon({ b: 1, a: [1, { y: 2, x: undefined, z: null }] }), canon({ a: [1, { z: null, y: 2 }], b: 1 }));
  assert.notEqual(canon({ a: [1, 2] }), canon({ a: [2, 1] }));
});

/* ---------- merge ---------- */
const A = group({
  mu: 10, name: 'Ze zařízení A',
  entries: [entry('x1', 100), entry('x2', 200, { title: 'A verze' }), entry('x3', 300)],
  dead: { gone: 50 },
  log: [{ id: 'l1', t: 1, n: 'A', a: 'add', text: 'a' }],
});
const B = group({
  mu: 20, name: 'Ze zařízení B', members: [member('a'), member('b'), member('c')],
  entries: [entry('x2', 250, { title: 'B verze' }), entry('x4', 400, { paidBy: 'c', parts: { c: 1, a: 1 } }), entry('gone', 40)],
  dead: { x3: 350 },
  log: [{ id: 'l2', t: 2, n: 'B', a: 'add', text: 'b' }],
});
const C = group({ mu: 15, entries: [entry('x1', 500, { title: 'C verze' })], dead: { x4: 300 } });

test('merge: nezávisí na pořadí', () => {
  for (const [x, y] of [[A, B], [A, C], [B, C]]) assert.equal(canon(merge(x, y)), canon(merge(y, x)));
  assert.equal(canon(merge(merge(A, B), C)), canon(merge(A, merge(B, C))));
  assert.equal(canon(merge(merge(A, C), B)), canon(merge(merge(B, A), C)));
});

test('merge: je idempotentní', () => {
  const m = merge(A, B);
  assert.equal(canon(merge(m, m)), canon(m));
  assert.equal(canon(merge(m, A)), canon(m));
  assert.equal(canon(merge(m, B)), canon(m));
});

test('merge: novější úprava vyhrává, smazání platí jen na starší verzi', () => {
  const m = merge(A, B);
  assert.equal(m.entries.find((e) => e.id === 'x2').title, 'B verze');
  assert.ok(!m.entries.some((e) => e.id === 'x3'), 'smazání (350) je novější než záznam (300)');
  assert.ok(!m.entries.some((e) => e.id === 'gone'));
  assert.equal(m.name, 'Ze zařízení B');
  // Úprava po smazání záznam vrátí (je novější než razítko smazání).
  const back = merge(m, group({ entries: [entry('x3', 400)] }));
  assert.ok(back.entries.some((e) => e.id === 'x3'));
});

test('merge: při stejném razítku rozhodne obsah, ne pořadí (shodné u i mu)', () => {
  const p = group({ mu: 5, name: 'P', entries: [entry('t', 100, { title: 'první' })] });
  const q = group({ mu: 5, name: 'Q', entries: [entry('t', 100, { title: 'druhý' })] });
  assert.equal(canon(merge(p, q)), canon(merge(q, p)));
});

test('merge: člen, na kterého odkazuje záznam, nezmizí', () => {
  const m = merge(group({ mu: 99 }), B);
  assert.ok(m.members.some((x) => x.id === 'c'));
});

/* ---------- sanitize a limity ---------- */
test('sanitize: data ze serveru přes limit ořízne a označí (wasTruncated)', () => {
  const d = sanitize(shared(group({ entries: many(LIMITS.entries + 1) })));
  assert.equal(d.entries.length, LIMITS.entries);
  assert.equal(wasTruncated(d), 'entries');
  assert.equal(wasTruncated(sanitize(shared(group({ entries: many(10) })))), '');
});

test('sanitize(strict): přes limit vyhodí GroupFullError místo oříznutí', () => {
  for (const [k, list] of [
    ['entries', { entries: many(LIMITS.entries + 1) }],
    ['members', { members: Array.from({ length: LIMITS.members + 1 }, (_, i) => member(`m${i}`)) }],
  ]) {
    assert.throws(() => sanitize(shared(group(list)), true), (e) => e instanceof GroupFullError && /Skupina je plná/.test(e.message), k);
  }
  assert.doesNotThrow(() => sanitize(shared(group({ entries: many(LIMITS.entries) })), true));
});

/* ---------- smazané záznamy (dead) ---------- */
test('pruneDead: nad limitem nechá nejnovější podle času, ne podle pořadí vložení', () => {
  const dead = {};
  // Nejnovější smazání vložíme jako první – dřív by je oříznutí podle pořadí zahodilo.
  for (let i = 0; i < 100; i++) dead[`new${i}`] = NOW - i;
  for (let i = 0; i < DEAD_MAX; i++) dead[`old${i}`] = NOW - DAY - i;
  const out = pruneDead(dead);
  assert.equal(Object.keys(out).length, DEAD_MAX);
  for (let i = 0; i < 100; i++) assert.ok(`new${i}` in out);
  assert.ok(!(`old${DEAD_MAX - 1}` in out), 'zahodí se nejstarší');
});

test('pruneDead: podle stáří nic nezapomíná', () => {
  const out = pruneDead({ stary: NOW - 400 * DAY, cerstvy: NOW - DAY, spatny: 'x' });
  assert.deepEqual(Object.keys(out).sort(), ['cerstvy', 'stary']);
});

test('smazání starší než 180 dní se nevrátí ze zařízení, které půl roku nikdo neotevřel', async () => {
  const srv = mockServer().install();
  const deletedAt = NOW - 200 * DAY;
  srv.groups.set(GID, { data: shared(group({ entries: [entry('keep', NOW - DAY)], dead: { trip: deletedAt } })), version: 7, invite: 'b'.repeat(32) });
  // Zařízení z výletu: záznam „trip“ má pořád (naposledy upravený před smazáním).
  await syncGroup({ ...group({ entries: [entry('trip', deletedAt - DAY), entry('keep', NOW - DAY)] }), remote: true });
  const saved = srv.groups.get(GID).data;
  assert.ok(!saved.entries.some((e) => e.id === 'trip'));
  assert.equal(saved.dead.trip, deletedAt);
});

test('sanitize: dead nad limitem nevyhodí chybu ani ve strict, ale nechá nejnovější', () => {
  const dead = {};
  for (let i = 0; i < DEAD_MAX + 10; i++) dead[`d${i}`] = NOW - i;
  const d = sanitize(shared(group({ dead })), true);
  assert.equal(Object.keys(d.dead).length, DEAD_MAX);
  assert.ok('d0' in d.dead && !(`d${DEAD_MAX + 9}` in d.dead));
});

/* ---------- syncGroup: nikdy neuloží méně, než přečetl ---------- */
test('syncGroup: běžná synchronizace sloučí a uloží', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: [entry('s1', 100)] })), version: 3, invite: 'b'.repeat(32) });
  const res = await syncGroup({ ...group({ entries: [entry('l1', 200)] }), remote: true });
  assert.equal(res.version, 4);
  assert.deepEqual(srv.groups.get(GID).data.entries.map((e) => e.id).sort(), ['l1', 's1']);
});

test('syncGroup: lokální skupina přes limit se neuloží (žádné oříznutí)', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: many(10) })), version: 1, invite: 'b'.repeat(32) });
  await assert.rejects(() => syncGroup({ ...group({ entries: many(LIMITS.entries + 1) }), remote: true }), GroupFullError);
  assert.equal(srv.saves().length, 0);
  assert.equal(srv.groups.get(GID).data.entries.length, 10);
});

test('syncGroup: skupina na serveru přes limit se neuloží oříznutá', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: many(LIMITS.entries + 3) })), version: 1, invite: 'b'.repeat(32) });
  await assert.rejects(() => syncGroup({ ...group({ entries: [entry('l1', 1)] }), remote: true }), GroupFullError);
  assert.equal(srv.saves().length, 0);
  assert.equal(srv.groups.get(GID).data.entries.length, LIMITS.entries + 3);
});

test('syncGroup: když by sloučení přesáhlo limit, neuloží nic', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: many(3000, 1000, 's') })), version: 1, invite: 'b'.repeat(32) });
  await assert.rejects(() => syncGroup({ ...group({ entries: many(3000, 1000, 'l') }), remote: true }), /Skupina je plná/);
  assert.equal(srv.saves().length, 0);
});

test('syncGroup: počet záznamů uložených = počet sloučených (nic se neztratí)', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: many(2500, 1000, 's') })), version: 1, invite: 'b'.repeat(32) });
  await syncGroup({ ...group({ entries: many(2500, 1000, 'l') }), remote: true });
  assert.equal(srv.groups.get(GID).data.entries.length, 5000);
});

test('syncGroup: smazání z offline zařízení se nevrátí (dead nad limitem drží nejnovější)', async () => {
  const srv = mockServer().install();
  const dead = {};
  for (let i = 0; i < DEAD_MAX; i++) dead[`old${i}`] = NOW - 2 * DAY - i;
  srv.groups.set(GID, { data: shared(group({ dead })), version: 1, invite: 'b'.repeat(32) });
  // Lokálně právě smazaný záznam; offline zařízení ho pak pošle s původním razítkem.
  await syncGroup({ ...group({ dead: { fresh: NOW } }), remote: true });
  assert.ok('fresh' in srv.groups.get(GID).data.dead);
  const offline = merge(sanitize(srv.groups.get(GID).data), group({ entries: [entry('fresh', NOW - DAY)] }));
  assert.ok(!offline.entries.some((e) => e.id === 'fresh'));
});

/* ---------- špatné hodiny zařízení ---------- */
test('later: nové razítko je vždy větší než přepisované, i když hodiny jdou pozadu', () => {
  const ahead = Date.now() + 5 * 60000; // úprava z jiného zařízení s hodinami o 5 min napřed (ještě platné)
  assert.equal(later(ahead), ahead + 1);
  assert.ok(later(1) >= Date.now());
  assert.equal(later(undefined, ahead, 7), ahead + 1);
});

test('hodiny pozadu (neověřené): úprava záznamu z „pozdního“ zařízení přesto vyhraje', () => {
  const correct = group({ entries: [entry('x', NOW, { title: 'správné hodiny' })] });
  // Zařízení s hodinami o 2 dny pozadu, server_time ještě neodpověděl (hodiny neověřené).
  const realNow = Date.now;
  Date.now = () => realNow() - 2 * DAY;
  setClockSkew(NaN);
  try {
    const old = correct.entries[0];
    const edited = { ...old, title: 'oprava z pozdního zařízení', u: later(old.u) };
    // Ani slučování se serverem platnou cizí verzi nezahodí.
    const m = mergeRemote(group({ entries: [edited] }), correct);
    assert.equal(m.entries[0].title, 'oprava z pozdního zařízení');
  } finally { Date.now = realNow; }
});

test('hodiny pozadu (ověřené přes server_time): clock() je správně, úprava vyhraje', () => {
  const realNow = Date.now;
  Date.now = () => realNow() - 2 * DAY;
  setClockSkew(2 * DAY);
  try {
    const old = entry('x', realNow() - 1000);
    const u = later(old.u);
    assert.ok(u > old.u && u <= realNow() + 50);
  } finally { Date.now = realNow; }
});

/* ---------- razítka z budoucnosti (B1) ---------- */
const F = NOW + 30 * DAY; // razítko ze zařízení s hodinami napřed (z doby před opravou)
const seed = (srv, data, version = 5) => srv.groups.set(GID, { data: shared(data), version, invite: 'b'.repeat(32) });

test('later: neplatné budoucí razítko ignoruje (nová úprava dostane platný čas)', () => {
  setClockSkew(0);
  assert.ok(later(F) <= Date.now() + 5);
  assert.equal(later(NOW + FUTURE_MAX - 1000), NOW + FUTURE_MAX - 999);
});

test('resolveFuture: neplatná položka prohraje s platnou verzí druhé strany, bez protějšku se srovná na teď', () => {
  const t = NOW;
  const local = group({ mu: F, entries: [entry('x', F, { title: 'stará z budoucnosti' }), entry('solo', F)], dead: { d1: F, d2: F } });
  const remote = group({ mu: t - 5, entries: [entry('x', t - 10, { title: 'platná' })], dead: { d1: t - 3 } });
  const [l, r] = resolveFuture(local, remote, t, true);
  assert.ok(!l.entries.some((e) => e.id === 'x'), 'neplatná verze x zmizí');
  assert.equal(l.entries.find((e) => e.id === 'solo').u, t, 'bez protějšku → teď');
  assert.deepEqual(l.dead, { d2: t });
  assert.equal(l.mu, 0, 'nastavení skupiny se vezme ze serveru');
  assert.equal(r, remote, 'platná strana zůstane beze změny');
  // Symetricky: neplatná je verze na serveru.
  const [r2, l2] = resolveFuture(remote, local, t, true);
  assert.equal(canon(merge(r2, l2)), canon(merge(...resolveFuture(local, remote, t, true))));
  // Bez ověřených hodin se nic nemění.
  const [l3, r3] = resolveFuture(local, remote, t, false);
  assert.ok(l3 === local && r3 === remote);
});

test('B1(a) úprava: server má e1 s budoucím u, nový klient ho upraví – úprava se uloží a vydrží', async () => {
  const srv = mockServer().install();
  seed(srv, group({ entries: [entry('e1', F, { title: 'z budoucnosti' })] }));
  const local = group({ entries: [entry('e1', F, { title: 'z budoucnosti' })] });
  const old = local.entries[0];
  const edited = { ...local, entries: [{ ...old, title: 'oprava', u: later(old.u) }], remote: true };
  const res = await syncGroup(edited);
  assert.equal(srv.groups.get(GID).data.entries[0].title, 'oprava');
  assert.ok(srv.groups.get(GID).data.entries[0].u <= Date.now() + FUTURE_MAX);
  assert.equal(res.data.entries[0].title, 'oprava');
  // A po sloučení v aplikaci zůstane oprava i lokálně.
  assert.equal(mergeRemote(sanitize(shared(edited)), res.data).entries[0].title, 'oprava');
});

test('B1(a) smazání: server má e1 s budoucím u, nový klient ho smaže – smazání vydrží', async () => {
  const srv = mockServer().install();
  seed(srv, group({ entries: [entry('e1', F), entry('e2', NOW - DAY)] }));
  const g = group({ entries: [entry('e1', F), entry('e2', NOW - DAY)] });
  const del = { ...g, entries: g.entries.filter((e) => e.id !== 'e1'), dead: { e1: later(F, g.dead.e1) }, remote: true };
  await syncGroup(del);
  const saved = srv.groups.get(GID).data;
  assert.deepEqual(saved.entries.map((e) => e.id), ['e2']);
  assert.ok(saved.dead.e1 <= Date.now() + FUTURE_MAX);
});

test('B1(b) zastaralé zařízení s budoucím u nepřebije pozdější skutečnou úpravu', async () => {
  const srv = mockServer().install();
  const T2 = NOW - 60000;
  seed(srv, group({ entries: [entry('e1', T2, { title: 'úprava ze Z' })] }));
  const y = { ...group({ entries: [entry('e1', F, { title: 'stará verze z Y' })] }), remote: true };
  const res = await syncGroup(y);
  assert.equal(srv.groups.get(GID).data.entries[0].title, 'úprava ze Z');
  assert.equal(res.data.entries[0].title, 'úprava ze Z');
  assert.equal(srv.saves().length, 0, 'není co ukládat');
});

test('nový klient s budoucím u a server už srovnaný: žádné ukládání dokola', async () => {
  const srv = mockServer().install();
  const C = NOW - 1000;
  seed(srv, group({ entries: [entry('e1', C)] }));
  let local = group({ entries: [entry('e1', F)] });
  const res = await syncGroup({ ...local, remote: true });
  assert.equal(srv.saves().length, 0);
  // Aplikace si výsledek sloučí k sobě (app.js) – a další synchronizace už také nic neukládá.
  local = { ...local, ...mergeRemote(sanitize(shared(local)), res.data) };
  assert.equal(local.entries[0].u, C);
  await syncGroup({ ...local, remote: true });
  assert.equal(srv.saves().length, 0);
});

test('nastavení skupiny: neplatné lokální mu prohraje s platným ze serveru', async () => {
  const srv = mockServer().install();
  seed(srv, group({ mu: NOW - DAY, name: 'Správný název' }));
  const res = await syncGroup({ ...group({ mu: F, name: 'Starý název z budoucnosti' }), remote: true });
  assert.equal(res.data.name, 'Správný název');
  assert.equal(srv.groups.get(GID).data.name, 'Správný název');
});

test('starý klient znovu nahraje budoucí u: obsah na serveru se nezmění (pravidlo fix_future)', async () => {
  const srv = mockServer().install();
  seed(srv, group({ entries: [entry('e1', NOW - 1000, { title: 'platná' })], dead: { z: NOW - 5 } }), 9);
  // Starý klient: obyčejné merge bez resolveFuture, jeho F vyhraje a pošle ho.
  const oldMerged = merge(group({ mu: F, name: 'X', entries: [entry('e1', F, { title: 'stará' })], dead: { z: F } }), srv.groups.get(GID).data);
  const before = canon(srv.groups.get(GID).data);
  const fetched = await (await fetch('https://test.invalid/rest/v1/rpc/save_group', { method: 'POST',
    body: JSON.stringify({ p_gid: GID, p_data: oldMerged, p_expected: 9 }) })).json();
  assert.equal(fetched, 10);
  assert.equal(canon(srv.groups.get(GID).data), before);
});

test('checkClock: rozdíl hodin proti serveru se promítne do clock() a hodiny jsou ověřené', async () => {
  setClockSkew(NaN);
  mockServer({ now: () => Date.now() + 3 * 3600e3 }).install();
  await checkClock(true);
  assert.ok(Math.abs(clock() - (Date.now() + 3 * 3600e3)) < 2000);
  assert.ok(clockKnown());
  // Malou odchylku (síť) ignoruje.
  mockServer({ now: () => Date.now() + 1000 }).install();
  await checkClock(true);
  assert.ok(Math.abs(clock() - Date.now()) < 50);
});

test('checkClock: bez funkce server_time (starý server) nic nerozbije, hodiny zůstanou neověřené', async () => {
  setClockSkew(NaN);
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  await checkClock(true);
  assert.ok(Math.abs(clock() - Date.now()) < 50);
  assert.ok(!clockKnown());
});

/* ---------- uložené ověření hodin (S1) ---------- */
test('hodiny napřed, ověřené dřív, spuštěno offline: úprava i smazání po připojení vydrží', async () => {
  const realNow = Date.now;
  const HOUR = 3600e3;
  try {
    // Server zná e1 a e2. Telefon jde o hodinu napřed a rozdíl si ověřil včera.
    const srv = mockServer({ now: () => realNow() }).install();
    seed(srv, group({ entries: [entry('e1', realNow() - DAY), entry('e2', realNow() - DAY)] }));
    Date.now = () => realNow() + HOUR;
    setClockSkew(NaN);
    localStorage.setItem('vyrovnano.clock', JSON.stringify({ skew: -HOUR, at: realNow() - DAY }));
    loadClock(); // nové spuštění aplikace, bez připojení
    assert.ok(clockKnown());
    const g = group({ entries: [entry('e1', realNow() - DAY), entry('e2', realNow() - DAY)] });
    const e1 = { ...g.entries[0], title: 'offline oprava', u: later(g.entries[0].u) };
    const dead = { e2: later(g.entries[1].u) };
    assert.ok(e1.u <= realNow() + 1000 && dead.e2 <= realNow() + 1000, 'razítka podle opraveného času');
    // Připojení: syncGroup si hodiny znovu ověří (server_time) a sloučí.
    await syncGroup({ ...g, entries: [e1], dead, remote: true });
    const saved = srv.groups.get(GID).data;
    assert.equal(saved.entries.find((e) => e.id === 'e1')?.title, 'offline oprava');
    assert.ok(!saved.entries.some((e) => e.id === 'e2'));
  } finally { Date.now = realNow; }
});

test('uložené ověření hodin starší než 7 dní se nepoužije', () => {
  setClockSkew(NaN);
  localStorage.setItem('vyrovnano.clock', JSON.stringify({ skew: 0, at: Date.now() - CLOCK_TTL - DAY }));
  loadClock();
  assert.ok(!clockKnown());
});

/* ---------- členové při neplatném mu (S2, pravidlo fix_future) ---------- */
test('starý klient s neplatným mu nevrátí odebraného člena; nového s výdajem doplní', async () => {
  const srv = mockServer().install();
  seed(srv, group({ mu: NOW - DAY, members: [member('a'), member('b')] }), 3); // člen x byl na serveru odebrán
  const stale = shared(group({ mu: F, members: [member('a'), member('b'), member('x'), member('n')],
    entries: [entry('e9', NOW - 1000, { paidBy: 'n', parts: { a: 1, n: 1 } })] }));
  await (await fetch('https://test.invalid/rest/v1/rpc/save_group', { method: 'POST',
    body: JSON.stringify({ p_gid: GID, p_data: stale, p_expected: 3 }) })).json();
  assert.deepEqual(srv.groups.get(GID).data.members.map((m) => m.id), ['a', 'b', 'n']);
});

/* ---------- pravidelné záznamy (S3) ---------- */
const recGroup = (over = {}) => group({ rec: [{ id: 'r1', kind: 'expense', title: 'Nájem', amount: 100, currency: 'CZK', rate: 1, paidBy: 'a',
  mode: 'equal', parts: { a: 1, b: 1 }, category: 'bills', every: 'month', day: 14, next: '2026-12-14' }], ...over });
const at = (iso, fn) => { const realNow = Date.now; Date.now = () => Date.parse(iso); try { return fn(); } finally { Date.now = realNow; } };

test('pravidelný záznam má razítko v minulosti; smazání v 6:00 SEČ zůstane smazané', () => at('2026-12-14T05:00:00Z', () => {
  setClockSkew(0);
  const g = runRecurring(recGroup(), '2026-12-14');
  const e = g.entries.find((x) => x.id === 'r1-20261214');
  assert.equal(e.u, recStamp('2026-12-14'));
  assert.ok(e.u < Date.now());
  // Smazání (jako deleteEntry v app.js).
  const del = { ...g, entries: [], dead: { [e.id]: later(e.u) } };
  // Jiné (nové) zařízení záznam vygenerovalo také; po sloučení zůstane smazaný a znovu se nevytvoří.
  const other = runRecurring(recGroup(), '2026-12-14');
  const m = mergeRemote(sanitize(shared(del)), sanitize(shared(other)));
  assert.ok(!m.entries.some((x) => x.id === e.id));
  const again = runRecurring({ ...del, ...m, rec: del.rec }, '2026-12-14');
  assert.ok(!again.entries.some((x) => x.id === e.id));
}));

test('pravidelný záznam ze starší verze (u = 8:00 UTC): bez zdvojení a smazaný se nevrátí ani po 8:00', () => {
  const legacy = entry('r1-20261214', Date.parse('2026-12-14T08:00:00Z'), { rid: 'r1', date: '2026-12-14', title: 'Nájem' });
  at('2026-12-14T05:00:00Z', () => {
    setClockSkew(0);
    // Nové zařízení vygeneruje stejný záznam, staré ho má s razítkem 8:00 → jeden záznam.
    const fresh = runRecurring(recGroup(), '2026-12-14');
    const both = merge(sanitize(shared(fresh)), sanitize(shared(group({ entries: [legacy] }))));
    assert.equal(both.entries.filter((x) => x.id === 'r1-20261214').length, 1);
  });
  // Smazáno v 6:00 SEČ na novém zařízení.
  const deadAt = at('2026-12-14T05:00:00Z', () => { setClockSkew(0); return later(recStamp('2026-12-14')); });
  at('2026-12-14T09:00:00Z', () => {
    setClockSkew(0);
    // Po 8:00 přijde verze se starým razítkem (staré zařízení): po sanitize prohraje se smazáním.
    const m = merge(sanitize(shared(group({ dead: { 'r1-20261214': deadAt } }))), sanitize(shared(group({ entries: [legacy] }))));
    assert.ok(!m.entries.some((x) => x.id === 'r1-20261214'));
  });
  // Upravený záznam (jiné u) se nepřevádí.
  const edited = sanitize(shared(group({ entries: [{ ...legacy, u: legacy.u + 5 }] })));
  assert.equal(edited.entries[0].u, legacy.u + 5);
});

/* ---------- ručně přenastavené hodiny po ověření ---------- */
test('hodiny přenastavené po ověření: další synchronizace je hned ověří znovu (i před uplynutím 6 hodin)', async () => {
  const realNow = Date.now;
  try {
    const srv = mockServer({ now: () => realNow() }).install();
    await checkClock(true); // ověřeno, rozdíl ≈ 0
    await checkClock();
    assert.equal(srv.calls.filter((c) => c.fn === 'server_time').length, 1, 'bez změny se v 6 h neověřuje');
    Date.now = () => realNow() + 3600e3; // uživatel posunul hodiny o hodinu napřed
    assert.ok(Math.abs(later() - (realNow() + 3600e3)) < 1000, 'do nového ověření platí starý rozdíl');
    await checkClock();
    assert.equal(srv.calls.filter((c) => c.fn === 'server_time').length, 2, 'skok hodin vynutí nové ověření');
    assert.ok(Math.abs(clock() - realNow()) < 2000, 'po ověření jde clock() zase správně');
    assert.ok(clockKnown());
    // Úprava teď dostane platné razítko.
    assert.ok(later() <= realNow() + 2000);
  } finally { Date.now = realNow; }
});

// ===== Pojistka proti hromadnému smazání (server: 'mass delete') =====
test('syncGroup: hromadné smazání server odmítne -> MassDeleteError s českou zprávou a stavem ze serveru', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: many(100) })), version: 1, invite: 'b'.repeat(32) });
  // Na zařízení smazáno 60 ze 100 (náhrobky novější než záznamy).
  const dead = Object.fromEntries(many(60).map((e) => [e.id, 5000]));
  const local = { ...group({ entries: many(100).slice(60), dead }), remote: true };
  const err = await syncGroup(local).then(() => null, (e) => e);
  assert.ok(err instanceof MassDeleteError, String(err));
  assert.match(err.message, /Tolik záznamů najednou smazat nejde/);
  assert.equal(err.remote.entries.length, 100);
  assert.equal(srv.groups.get(GID).data.entries.length, 100);
  assert.equal(srv.groups.get(GID).version, 1);
  // Vrácení: smazané záznamy zpátky, náhrobky pryč, další synchronizace projde a nic nesmaže.
  const back = undoDeletes(local, err.remote);
  assert.equal(back.entries.length, 100);
  assert.deepEqual(Object.keys(back.dead), []);
  const res = await syncGroup(back);
  assert.equal(res.data.entries.length, 100);
});

test('syncGroup: smazat 50 záznamů projde (pod limitem)', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: many(100) })), version: 1, invite: 'b'.repeat(32) });
  const dead = Object.fromEntries(many(50).map((e) => [e.id, 5000]));
  const res = await syncGroup({ ...group({ entries: many(100).slice(50), dead }), remote: true });
  assert.equal(res.data.entries.length, 50);
  assert.equal(srv.groups.get(GID).data.entries.length, 50);
});

test('undoDeletes: vrací jen záznamy smazané tady, ne ty smazané i na serveru; ostatní změny zůstanou', () => {
  const remote = { entries: [entry('a', 1), entry('b', 1)], dead: { c: 9 } };
  const g = { ...group({ entries: [entry('n', 7)], dead: { a: 9, b: 9, c: 9 } }) };
  const out = undoDeletes(g, { ...remote, entries: [...remote.entries, entry('c', 1)] });
  assert.deepEqual(out.entries.map((e) => e.id).sort(), ['a', 'b', 'n']);
  assert.deepEqual(out.dead, { c: 9 });
  assert.equal(undoDeletes(g, { entries: [entry('n', 7)] }), g);
});

test('rpc: jiná chyba serveru zůstane obecnou chybou (ne MassDeleteError)', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: many(3) })), version: 1, invite: 'b'.repeat(32) });
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => (/save_group$/.test(url)
    ? { ok: false, status: 400, json: async () => ({ code: 'P0001', message: 'forbidden' }) } : orig(url, opts));
  const err = await syncGroup({ ...group({ entries: [...many(3), entry('x', 9000)] }), remote: true }).then(() => null, (e) => e);
  assert.ok(err && !(err instanceof MassDeleteError));
  assert.equal(err.reason, 'forbidden');
  assert.match(err.message, /Server odpověděl 400/);
});

test('syncGroup: obnova ze zálohy pošle čas zálohy, server ji pustí přes limit a značku neuloží', async () => {
  const srv = mockServer().install();
  const at = '2026-12-14T10:15:00.123456+00:00';
  srv.groups.set(GID, { data: shared(group({ entries: many(160) })), version: 1, invite: 'b'.repeat(32) });
  srv.backups.set(`${GID}|${at}`, shared(group({ entries: many(100) })));
  // Obnova: 60 záznamů přidaných po záloze je smazaných (60 > 50 a 37 % skupiny).
  const dead = Object.fromEntries(many(160).slice(100).map((e) => [e.id, 9000]));
  const g = { ...group({ entries: many(100, 9000), dead }), remote: true, restoreFrom: at };
  const res = await syncGroup(g);
  assert.equal(res.data.entries.length, 100);
  assert.equal(srv.saves().at(-1).body.p_data.restore, at);
  assert.equal(srv.groups.get(GID).data.restore, undefined);
  assert.equal(srv.groups.get(GID).data.entries.length, 100);
});

test('syncGroup: značka obnovy s neexistující zálohou nepomůže -> mass delete', async () => {
  const srv = mockServer().install();
  srv.groups.set(GID, { data: shared(group({ entries: many(160) })), version: 1, invite: 'b'.repeat(32) });
  const dead = Object.fromEntries(many(160).slice(100).map((e) => [e.id, 9000]));
  const g = { ...group({ entries: many(100, 9000), dead }), remote: true, restoreFrom: '2020-01-01T00:00:00+00:00' };
  await assert.rejects(() => syncGroup(g), MassDeleteError);
});

test('mergeRemote: u stejného id v historii vyhrává záznam ze serveru (jako na serveru)', () => {
  const remote = shared(group({ log: [{ id: 'L1', t: 1000, n: 'A', a: 'add', text: 'původní' }] }));
  const local = shared(group({ log: [{ id: 'L1', t: 1000, n: 'A', a: 'add', text: 'PŘEPSANÉ' }, { id: 'L2', t: 2000, n: 'A', a: 'add', text: 'nový' }] }));
  const m = mergeRemote(local, remote);
  assert.deepEqual(m.log.map((l) => l.text), ['původní', 'nový']);
});
