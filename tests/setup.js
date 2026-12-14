// Společná příprava testů. Musí se importovat jako první (před sync.js / auth.js).
// 1) Pojistka: žádný test nesmí sáhnout na skutečný server. Každý požadavek na *.supabase.co bez podvrženého
//    serveru vyhodí chybu; podvržený server (mockServer) odpovídá z paměti a do sítě nejde vůbec.
// 2) Přihlášení: auth.js čte relaci z localStorage, tak mu podstrčíme falešnou, platnou ještě hodinu.

export const BLOCKED = 'Test se pokusil o skutečný požadavek';
const guard = async (url) => {
  const u = String(url?.url ?? url);
  throw new Error(/\.supabase\.co/i.test(u) ? `${BLOCKED} na produkční Supabase: ${u}` : `${BLOCKED} do sítě: ${u}`);
};
globalThis.fetch = guard;

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
localStorage.setItem('vyrovnano.session', JSON.stringify({
  access_token: 'test-token', refresh_token: 'test-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: '00000000-0000-4000-8000-000000000001' },
}));

// Podvržený server: skupiny v paměti a RPC funkce, které syncGroup volá. Vrací objekt pro kontrolu volání.
// `now` = čas serveru (pro server_time a pravidlo fix_future z SQL, tady přepsané do JS).
export const FUTURE = 600000;
// Stejné pravidlo jako public.fix_future v supabase.sql: položka s neplatným (budoucím) razítkem
// → uložená verze téže položky beze změny; když uložená není → razítko na teď.
export function fixFuture(d, old, t) {
  const bad = (v) => typeof v === 'number' && v > t + FUTURE;
  const oldE = new Map((old?.entries || []).map((e) => [e.id, e]));
  const oldD = old?.dead || {};
  const dead = { ...(d.dead || {}) };
  const entries = [];
  for (const e of d.entries) {
    if (!bad(e.u)) entries.push(e);
    else if (oldE.has(e.id)) entries.push(oldE.get(e.id));
    else if (e.id in oldD) dead[e.id] = oldD[e.id];
    else entries.push({ ...e, u: t });
  }
  for (const k of Object.keys(dead)) {
    if (!bad(dead[k])) continue;
    if (k in oldD) dead[k] = oldD[k];
    else if (oldE.has(k)) { delete dead[k]; if (!entries.some((e) => e.id === k)) entries.push(oldE.get(k)); }
    else dead[k] = t;
  }
  let out = { ...d, entries, dead };
  if (bad(d.mu)) {
    if (typeof old?.mu === 'number') {
      for (const k of ['name', 'emoji', 'color', 'currency', 'rec', 'ends', 'cats', 'catx', 'mu']) out[k] = old[k];
      const used = new Set(entries.flatMap((e) => [e.paidBy, ...Object.keys(e.parts || {})]));
      out.members = [...old.members, ...d.members.filter((m) => !old.members.some((o) => o.id === m.id) && used.has(m.id))];
    } else out.mu = t;
  }
  return out;
}
const dbError = (message) => Object.assign(new Error(message), { db: true });
export function mockServer({ now = () => Date.now() } = {}) {
  const groups = new Map();
  const backups = new Map(); // `${gid}|${taken_at}` -> data
  const calls = [];
  const rpc = {
    server_time: () => now(),
    get_group: ({ p_gid }) => {
      const g = groups.get(p_gid);
      return g ? [{ id: p_gid, data: structuredClone(g.data), version: g.version, invite: g.invite, is_owner: true }] : [];
    },
    group_version: ({ p_gid }) => groups.get(p_gid)?.version ?? null,
    save_group: ({ p_gid, p_data, p_expected }) => {
      const g = groups.get(p_gid);
      if (p_expected === 0) {
        if (g) return -1;
        const { restore: _, ...fresh } = p_data;
        groups.set(p_gid, { data: fixFuture(fresh, null, now()), version: 1, invite: 'a'.repeat(32) });
        return 1;
      }
      if (!g || g.version !== p_expected) return -1;
      // Pojistka proti hromadnému smazání (zrcadlo check_mass_delete v SQL): výslovná obnova projde,
      // když výsledek obsahuje všechny záznamy té zálohy. Značka 'restore' se do dat neukládá.
      const { restore, ...rest } = p_data;
      p_data = rest;
      const kept = new Set(p_data.entries.map((e) => e.id));
      const backup = typeof restore === 'string' ? backups.get(`${p_gid}|${restore}`) : null;
      const isRestore = !!backup && backup.entries.every((e) => kept.has(e.id));
      const removed = g.data.entries.filter((e) => !kept.has(e.id)).length;
      if (!isRestore && removed > 50 && removed * 10 > g.data.entries.length * 3) throw dbError('mass delete');
      g.data = fixFuture(p_data, g.data, now());
      g.version++;
      return g.version;
    },
  };
  const fetch = async (url, opts = {}) => {
    const m = String(url).match(/\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (!m || !rpc[m[1]]) throw new Error(`Neočekávaný požadavek v testu: ${url}`);
    const body = opts.body ? JSON.parse(opts.body) : {};
    calls.push({ fn: m[1], body });
    let out;
    try { out = rpc[m[1]](body); } catch (e) {
      if (!e.db) throw e;
      // Chyba z databáze: PostgREST vrátí 400 a v těle { code, message }.
      return { ok: false, status: 400, json: async () => ({ code: 'P0001', message: e.message }) };
    }
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(out)) };
  };
  return {
    groups, calls, backups,
    install() { globalThis.fetch = fetch; return this; },
    saves: () => calls.filter((c) => c.fn === 'save_group'),
  };
}
export const restoreGuard = () => { globalThis.fetch = guard; };

// Testovací data.
export const GID = '11111111-2222-4333-8444-555555555555';
export const member = (id) => ({ id, name: id.toUpperCase() });
export const entry = (id, u, extra = {}) => ({
  id, kind: 'expense', title: `Výdaj ${id}`, amount: 1000, currency: 'CZK', rate: 1, paidBy: 'a', mode: 'equal',
  parts: { a: 1, b: 1 }, category: 'food', date: '2026-12-01', u, ...extra,
});
export const group = (over = {}) => ({
  id: GID, name: 'Test', emoji: '👥', currency: 'CZK', members: [member('a'), member('b')], entries: [], dead: {}, mu: 1, log: [],
  ...over,
});
