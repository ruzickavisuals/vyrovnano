// Čtení po stránkách. Databáze (PostgREST) vrátí na jeden dotaz nejvýš 1000 řádků a o zbytku mlčí –
// bez stránkování by záloha nebo připomínky tiše pracovaly s neúplnými daty.
// Bez závislostí, aby šel soubor otestovat i mimo Deno (tests/paging.test.js).

export const PAGE = 1000;
type Page<T> = { data: T[] | null; error: unknown };
const fail = (error: unknown) => (error instanceof Error ? error : new Error(String((error as { message?: string })?.message ?? error)));

// Načte všechny řádky stránkováním podle klíče (keyset): `query(after, limit)` vrátí nejvýš `limit` řádků
// seřazených podle jedinečného klíče a ostře za řádkem `after` (null = od začátku). Na rozdíl od posunu (offset)
// se tak nic nepřeskočí ani nezdvojí, když se mezi stránkami řádky přidají nebo smažou.
// Končí až prázdnou stránkou: kratší stránka nestačí, protože server může mít nastavený menší limit než `page`.
// Při jakékoli chybě vyhodí výjimku – nikdy nevrátí jen část dat.
export async function allRows<T>(query: (after: T | null, limit: number) => PromiseLike<Page<T>>, page = PAGE): Promise<T[]> {
  const out: T[] = [];
  for (let guard = 0; guard < 1000000; guard++) {
    const { data, error } = await query(out.length ? out[out.length - 1] : null, page);
    if (error) throw fail(error);
    const rows = data ?? [];
    if (!rows.length) return out;
    out.push(...rows);
  }
  throw new Error("too many pages");
}

// Rozdělí seznam na kousky (pro dotazy `.in(...)`, aby adresa dotazu nebyla příliš dlouhá).
export function chunks<T>(list: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// `.in(sloupec, hodnoty)` po kouscích; výsledky spojí. Při chybě vyhodí výjimku.
export async function inChunks<T>(values: string[], query: (part: string[]) => PromiseLike<Page<T>>, size = 200): Promise<T[]> {
  const out: T[] = [];
  for (const part of chunks(values, size)) {
    const { data, error } = await query(part);
    if (error) throw fail(error);
    out.push(...(data ?? []));
  }
  return out;
}

// Všechny účty (auth.admin.listUsers stránkuje od 1). Končí prázdnou stránkou, chyba = výjimka.
export async function allUsers<T>(list: (page: number, perPage: number) => PromiseLike<{ data: { users?: T[] } | null; error: unknown }>, perPage = PAGE): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page < 100000; page++) {
    const { data, error } = await list(page, perPage);
    if (error) throw fail(error);
    const users = data?.users ?? [];
    if (!users.length) return out;
    out.push(...users);
  }
  throw new Error("too many pages");
}
