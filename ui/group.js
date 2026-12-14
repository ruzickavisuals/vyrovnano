// Detail skupiny: záznamy, historie úprav, dluhy a statistiky.
import { html, useState, useEffect, useMemo, useRef } from '../vendor/preact-htm.js';
import { cat, catOf, today, fmt, myImpact, baseAmount, shares, balances, settle, stats, toIban, dateLabel } from '../logic.js';
import { canon, LOG_MAX } from '../sync.js';
import { nameOf, Icon, CountUp, SwipeRow, Seg, Select, Balance, Avatar, fold, newestFirst, plural, logTime } from './base.js';
import { searchIndex, matchToken } from './share.js';

function GroupView({ group, onBack, onEdit, onShare, onEntry, onAdd, onPay, onQr, onMove, onSearch, onDelete, onAll, onLog }) {
  const [tab, setTab] = useState('entries');
  const bal = useMemo(() => balances(group), [group]);
  const st = useMemo(() => stats(group), [group]);
  const my = bal[group.me] || 0;
  const cur = group.currency;

  // Počítač: pravý sloupec jede se stránkou, a když dojede na svůj konec, zůstane stát,
  // zatímco výdaje vlevo pokračují. Je-li nižší než okno, drží se hned pod záhlavím.
  const colRef = useRef();
  useEffect(() => {
    const place = () => {
      const col = colRef.current;
      if (!col) return;
      const headH = document.querySelector('.group-top')?.offsetHeight || 0;
      const fits = col.offsetHeight <= innerHeight - headH - 16;
      col.style.top = (fits ? headH : innerHeight - col.offsetHeight - 16) + 'px';
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(colRef.current);
    addEventListener('resize', place);
    return () => { ro.disconnect(); removeEventListener('resize', place); };
  }, []);

  // Dlouhé seznamy se vykreslí znovu jen při změně dat skupiny. Otevření okna nebo jiná drobná
  // změna stavu je tak nepřepočítává a animace zůstávají plynulé.
  const cb = useRef({});
  cb.current = { onEntry, onDelete, onPay, onQr, onMove, onAll, onLog };
  const canMove = !!onMove;
  const entriesView = useMemo(() => html`<${Entries} group=${group}
    onEntry=${(e) => cb.current.onEntry(e)} onDelete=${(e) => cb.current.onDelete(e)}
    onAll=${() => cb.current.onAll()} onLog=${() => cb.current.onLog()} />`, [group]);
  const debtsView = useMemo(() => html`<${Debts} group=${group} bal=${bal}
    onPay=${(p) => cb.current.onPay(p)} onQr=${(p) => cb.current.onQr(p)}
    onMove=${canMove ? (p) => cb.current.onMove(p) : null} />`, [group, bal, canMove]);
  const statsView = useMemo(() => html`<${Stats} group=${group} st=${st} />`, [group, st]);

  return html`
    <header class="top group-top">
      <div class="row">
        <button class="icon-btn back" onClick=${onBack} aria-label="Zpět"><${Icon} name="back" size=${20} /></button>
        <h1 class="grow">${group.emoji} ${group.name}</h1>
        <button class="btn primary small only-wide add-btn" onClick=${onAdd}>+ Přidat platbu</button>
        <button class="icon-btn only-wide" onClick=${onSearch} aria-label="Hledat ve skupině" title="Hledat (klávesa /)"><${Icon} name="search" size=${18} /></button>
        <button class="icon-btn" onClick=${onShare} aria-label="Sdílet skupinu"><${Icon} name="share" size=${18} /></button>
        <button class="icon-btn" onClick=${onEdit} aria-label="Upravit skupinu"><${Icon} name="settings" size=${18} /></button>
      </div>
      <div class="hero">
        <div>
          <small>${st.total < 0 ? 'Čistý příjem skupiny' : 'Celkem utraceno'}</small>
          <strong><${CountUp} value=${Math.abs(st.total)} format=${(v) => fmt(v, cur)} /></strong>
        </div>
        <div class="right">
          <small>${my > 0 ? 'Dostaneš zpět' : my < 0 ? 'Dlužíš' : 'Tvůj stav'}</small>
          <strong class=${my > 0 ? 'recv' : my < 0 ? 'neg' : 'pos'}>${my
            ? html`<${CountUp} value=${Math.abs(my)} format=${(v) => fmt(v, cur)} />` : 'Vyrovnáno ✓'}</strong>
        </div>
      </div>
      <div class="tabs"><${Seg} value=${tab} onChange=${setTab} options=${[['entries', 'Výdaje'], ['debts', 'Dluhy'], ['stats', 'Přehled']]} /></div>
    </header>
    <main class="with-fab panels">
      <section class=${'panel p-entries' + (tab === 'entries' ? ' on' : '')}>
        <h2 class="panel-title">Výdaje</h2>
        ${entriesView}
      </section>
      <div class="col-right" ref=${colRef}>
      <section class=${'panel p-debts' + (tab === 'debts' ? ' on' : '')}>
        ${debtsView}
      </section>
      <section class=${'panel p-stats' + (tab === 'stats' ? ' on' : '')}>
        ${statsView}
      </section>
      </div>
    </main>
    <button class="fab" onClick=${onAdd} aria-label="Přidat platbu">+</button>
  `;
}

// Jeden řádek záznamu (výdaj, příjem nebo převod). Používá ho krátký seznam ve skupině i okno „Všechny záznamy“.
// Nahoře ikonka kategorie, název a celková částka; dole kdo platil → za koho a co to znamená pro mě.
// Barevný proužek vlevo říká totéž na první pohled: zelená = dostanu, červená = dlužím, šedá = netýká se mě.
function EntryRow({ group, e, onEntry, onDelete, showDate }) {
  const cur = group.currency;
  const base = baseAmount(e);
  const member = (id) => group.members.find((m) => m.id === id) || { id, name: '?' };
  const transfer = e.kind === 'transfer';
  const inc = e.kind === 'income';
  const mine = myImpact(e, group.me); // barvu a znaménko určuje jen logic.js → myImpact
  let emoji, title, total, tag = null, forWho;
  if (transfer) {
    const to = Object.keys(e.parts)[0];
    // Převedený dluh z jiné skupiny čteme jako „dlužník dluží věřiteli“, ne jako platbu.
    const moved = e.mvd === 'in';
    const paid = !e.mv && (!e.title || e.title === 'Převod' || /vyrovn|uhra[zd]/i.test(e.title));
    emoji = e.mv ? '🔀' : '🤝';
    title = moved ? `${nameOf(group, to)} dluží ${nameOf(group, e.paidBy)}` : `${nameOf(group, e.paidBy)} → ${nameOf(group, to)}`;
    total = fmt(e.amount, e.currency);
    tag = paid ? html`<span class="ent-paid">✓ ${/^Uhrazeno \S/.test(e.title) ? 'u' + e.title.slice(1) : 'uhrazeno'}</span>` : e.title ? html`<span class="muted ent-note">${e.title}</span>` : null;
    forWho = [to];
  } else {
    const sh = shares(e);
    emoji = inc && catOf(e) === 'other' ? '💰' : cat(catOf(e)).e;
    title = e.title;
    total = (inc ? '+' : '') + fmt(base, cur);
    forWho = group.members.map((m) => m.id).filter((id) => sh[id] > 0);
    if (inc) tag = html`<span class="muted ent-note">příjem</span>`;
  }
  const extra = [e.currency !== cur && !transfer ? fmt(e.amount, e.currency) : '', showDate ? dateLabel(e.date) : ''].filter(Boolean).join(' · ');
  return html`
    <${SwipeRow} onDelete=${() => onDelete(e)} onEdit=${() => onEntry(e)}>
    <button class=${'item ent ' + (mine > 0 ? 'in' : mine < 0 ? 'out' : 'off')} onClick=${() => onEntry(e)}>
      <span class="ent-top">
        <span class="ent-emo">${emoji}</span>
        <strong class="ent-title">${title}</strong>
        ${e.files?.length ? html`<span class="ent-clip" title="Přiložená účtenka" aria-label="Přiložená účtenka">📎</span>` : null}
        <strong class="ent-total">${total}</strong>
      </span>
      <span class="ent-bot">
        ${!transfer && html`
          <${Avatar} m=${member(e.paidBy)} size=${20} />
          <span class="ent-arrow" aria-label=${inc ? 'přijal(a) za' : 'platil(a) za'}></span>
          <span class="ent-stack">
            ${forWho.slice(0, 5).map((id) => html`<${Avatar} key=${id} m=${member(id)} size=${20} />`)}
            ${forWho.length > 5 && html`<span class="ent-more">+${forWho.length - 5}</span>`}
          </span>`}
        ${tag}
        ${extra && html`<span class="muted ent-note">${extra}</span>`}
        ${mine !== 0 && html`<span class="ent-mine"><${Balance} cents=${mine} currency=${cur} /></span>`}
      </span>
    </button>
    <//>
  `;
}

// Záznamy seskupené po dnech (vstup už je seřazený podle data).
function DayList({ group, items, onEntry, onDelete }) {
  const days = [];
  for (const e of items) {
    if (!days.length || days[days.length - 1].date !== e.date) days.push({ date: e.date, items: [] });
    days[days.length - 1].items.push(e);
  }
  return days.map((d) => html`
    <h3 class="day">${dateLabel(d.date)}</h3>
    <div class="card list">
      ${d.items.map((e) => html`<${EntryRow} key=${e.id} group=${group} e=${e} onEntry=${onEntry} onDelete=${onDelete} />`)}
    </div>
  `);
}

const LOG_ICON = { add: '➕', edit: '✏️', del: '🗑️', pay: '✅', move: '🔀', unmove: '↩️', join: '👋', group: '⚙️', restore: '⏪', import: '📥' };
const logWho = (group, l) => group.members.find((m) => m.id === l.by)?.name || l.n || 'Někdo';

function LogRow({ group, l }) {
  return html`
    <div class="item static log-row">
      <span class="avatar sm">${LOG_ICON[l.a] || '✏️'}</span>
      <span class="grow">
        <span class="log-text"><strong>${logWho(group, l)}</strong> · ${l.text}</span>
        <small class="muted">${logTime(l.t)}</small>
      </span>
    </div>`;
}

// Kolik posledních záznamů a úprav je vidět přímo ve skupině; zbytek je v samostatném okně.
const RECENT_ENTRIES = 5;
const RECENT_LOG = 5;

function Entries({ group, onEntry, onDelete, onAll, onLog }) {
  const total = group.entries.length;
  const recent = newestFirst(group.entries).slice(0, RECENT_ENTRIES);
  const log = group.log || [];
  const lastLog = log.slice(-RECENT_LOG).reverse();
  return html`
    ${total === 0
      ? html`<div class="empty"><div class="big">💸</div><p>Zatím žádné výdaje.<br />Přidej první tlačítkem +.</p></div>`
      : html`
        <${DayList} group=${group} items=${recent} onEntry=${onEntry} onDelete=${onDelete} />
        <button class="btn wide more-btn" onClick=${onAll}>
          ${total > RECENT_ENTRIES ? `Zobrazit vše (${total})` : 'Hledat, filtrovat a řadit'}
        </button>`}
    <h3 class="day log-title">Historie úprav</h3>
    ${log.length === 0
      ? html`<p class="hint">Zatím tu nic není. Od teď se sem zapisuje, kdo a kdy co přidal, upravil, smazal nebo uhradil.</p>`
      : html`
        <div class="card list">${lastLog.map((l) => html`<${LogRow} key=${l.id} group=${group} l=${l} />`)}</div>
        ${log.length > RECENT_LOG && html`<button class="btn wide more-btn" onClick=${onLog}>Celá historie (${log.length})</button>`}`}
  `;
}

// Okno „Všechny záznamy“: hledání, filtry a řazení přes celou historii skupiny.
// `keep` si pamatuje nastavení, když si odtud otevřeš záznam a vrátíš se zpět.
const SORTS = [['new', 'Od nejnovějších'], ['old', 'Od nejstarších'], ['high', 'Od nejvyšší částky'], ['low', 'Od nejnižší částky'], ['az', 'Podle názvu A–Z']];
const PAGE = 100;
function AllEntries({ group, keep, onEntry, onDelete }) {
  const [f, setF] = useState(() => ({ q: '', kind: '', who: '', cat: '', sort: 'new', ...(keep.current || {}) }));
  const [shown, setShown] = useState(PAGE);
  const set = (patch) => { const next = { ...f, ...patch }; keep.current = next; setF(next); setShown(PAGE); };
  const index = useMemo(() => searchIndex([group]), [group]);
  const cats = useMemo(() => {
    const used = new Set(group.entries.filter((e) => e.kind === 'expense').map(catOf));
    return [...used].map((id) => [id, `${cat(id).e} ${cat(id).n}`]).sort((a, b) => a[1].localeCompare(b[1], 'cs'));
  }, [group]);
  const tokens = fold(f.q).split(/\s+/).filter(Boolean);
  const found = useMemo(() => {
    const list = index.filter((it) =>
      tokens.every((t) => matchToken(it, t))
      && (!f.kind || it.e.kind === f.kind)
      && (!f.who || it.e.paidBy === f.who || f.who in it.e.parts)
      && (!f.cat || (it.e.kind === 'expense' && catOf(it.e) === f.cat)));
    if (f.sort === 'old') list.reverse();
    else if (f.sort === 'high') list.sort((a, b) => b.base - a.base);
    else if (f.sort === 'low') list.sort((a, b) => a.base - b.base);
    else if (f.sort === 'az') list.sort((a, b) => (a.e.title || 'Převod').localeCompare(b.e.title || 'Převod', 'cs'));
    return list;
  }, [index, f]);
  const spent = found.reduce((sum, it) => sum + (it.e.kind === 'expense' ? it.base : 0), 0);
  const filtered = !!(tokens.length || f.kind || f.who || f.cat);
  const page = found.slice(0, shown).map((it) => it.e);
  const byDay = f.sort === 'new' || f.sort === 'old';
  return html`
    <div class="form search all-entries">
      <div class="search-box">
        <${Icon} name="search" size=${18} />
        <input value=${f.q} placeholder="Název, částka, člověk, datum…" aria-label="Hledat v záznamech"
          enterkeyhint="search" autocomplete="off" autocapitalize="off" onInput=${(e) => set({ q: e.target.value })} />
        ${f.q && html`<button type="button" class="search-clear" aria-label="Smazat hledání" onClick=${() => set({ q: '' })}><${Icon} name="close" size=${12} /></button>`}
      </div>
      <div class="filters">
        <${Select} label="Typ záznamu" value=${f.kind} onChange=${(kind) => set({ kind, cat: kind && kind !== 'expense' ? '' : f.cat })}
          options=${[['', 'Všechny typy'], ['expense', 'Výdaje'], ['income', 'Příjmy'], ['transfer', 'Převody a úhrady']]} />
        <${Select} label="Člověk" value=${f.who} onChange=${(who) => set({ who })}
          options=${[['', 'Kdokoli'], ...group.members.map((m) => [m.id, m.name])]} />
        <${Select} label="Kategorie" value=${f.cat} onChange=${(c) => set({ cat: c, kind: c ? 'expense' : f.kind })}
          options=${[['', 'Všechny kategorie'], ...cats]} />
        <${Select} label="Řazení" value=${f.sort} onChange=${(sort) => set({ sort })} options=${SORTS} />
      </div>
      <div class="search-sum">
        <strong>${found.length === 0 ? 'Nic nenalezeno' : plural(found.length, 'záznam', 'záznamy', 'záznamů')}${filtered ? ` z ${group.entries.length}` : ''}</strong>
        ${spent > 0 && html`<span class="muted">výdaje celkem <strong>${fmt(spent, group.currency)}</strong></span>`}
        ${filtered && html`<button type="button" class="link-btn" onClick=${() => set({ q: '', kind: '', who: '', cat: '' })}>Zrušit filtry</button>`}
      </div>
      ${byDay
        ? html`<${DayList} group=${group} items=${page} onEntry=${onEntry} onDelete=${onDelete} />`
        : page.length > 0 && html`
          <div class="card list">
            ${page.map((e) => html`<${EntryRow} key=${e.id} group=${group} e=${e} onEntry=${onEntry} onDelete=${onDelete} showDate=${true} />`)}
          </div>`}
      ${found.length > shown && html`
        <button class="btn wide more-btn" onClick=${() => setShown(shown + PAGE)}>Zobrazit dalších ${Math.min(PAGE, found.length - shown)}</button>`}
    </div>
  `;
}

// Okno „Historie úprav“: celá historie s hledáním a filtrem podle druhu úpravy a člověka.
const LOG_KINDS = [['', 'Všechny úpravy'], ['add', 'Přidání'], ['edit', 'Úpravy'], ['del', 'Smazání'], ['pay', 'Úhrady a převody'], ['group', 'Skupina a členové']];
const LOG_GROUP = { add: 'add', import: 'add', edit: 'edit', del: 'del', unmove: 'del', pay: 'pay', move: 'pay', join: 'group', group: 'group', restore: 'group' };
function LogSheet({ group }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [who, setWho] = useState('');
  const [old, setOld] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const log = group.log || [];
  const people = useMemo(() => {
    const seen = new Map();
    for (const l of log) seen.set(l.by || l.n, logWho(group, l));
    return [...seen.entries()];
  }, [group]);
  const tokens = fold(q).split(/\s+/).filter(Boolean);
  const found = log.filter((l) =>
    (!kind || LOG_GROUP[l.a] === kind)
    && (!who || (l.by || l.n) === who)
    && tokens.every((t) => fold(`${logWho(group, l)} ${l.text} ${logTime(l.t)}`).includes(t)));
  if (!old) found.reverse();
  return html`
    <div class="form search all-entries">
      <div class="search-box">
        <${Icon} name="search" size=${18} />
        <input value=${q} placeholder="Hledat v historii…" aria-label="Hledat v historii úprav"
          enterkeyhint="search" autocomplete="off" autocapitalize="off" onInput=${(e) => { setQ(e.target.value); setShown(PAGE); }} />
        ${q && html`<button type="button" class="search-clear" aria-label="Smazat hledání" onClick=${() => setQ('')}><${Icon} name="close" size=${12} /></button>`}
      </div>
      <div class="filters">
        <${Select} label="Druh úpravy" value=${kind} onChange=${setKind} options=${LOG_KINDS} />
        <${Select} label="Člověk" value=${who} onChange=${setWho} options=${[['', 'Kdokoli'], ...people]} />
        <${Select} label="Řazení" value=${old ? 'old' : 'new'} onChange=${(v) => setOld(v === 'old')} options=${SORTS.slice(0, 2)} />
      </div>
      <div class="search-sum">
        <strong>${found.length === 0 ? 'Nic nenalezeno' : plural(found.length, 'úprava', 'úpravy', 'úprav')}</strong>
      </div>
      ${found.length > 0 && html`
        <div class="card list">${found.slice(0, shown).map((l) => html`<${LogRow} key=${l.id} group=${group} l=${l} />`)}</div>`}
      ${found.length > shown && html`
        <button class="btn wide more-btn" onClick=${() => setShown(shown + PAGE)}>Zobrazit dalších ${Math.min(PAGE, found.length - shown)}</button>`}
      <p class="hint">Historie se zapisuje od 14. 11. 2026 a drží posledních ${LOG_MAX} úprav. Starší změny v ní nejsou.</p>
    </div>
  `;
}

// Co se při úpravě záznamu změnilo – do historie úprav.
function entryChanges(g, a, b) {
  const out = [];
  const day = (d) => { const [y, m, dd] = d.split('-'); return `${+dd}. ${+m}. ${y}`; };
  if (a.title !== b.title) out.push(`název „${a.title}“ → „${b.title}“`);
  if (a.amount !== b.amount || a.currency !== b.currency) out.push(`částka ${fmt(a.amount, a.currency)} → ${fmt(b.amount, b.currency)}`);
  if (a.paidBy !== b.paidBy) out.push(`platil(a) ${nameOf(g, a.paidBy)} → ${nameOf(g, b.paidBy)}`);
  if (a.date !== b.date) out.push(`datum ${day(a.date)} → ${day(b.date)}`);
  if (a.kind !== b.kind) out.push('typ záznamu');
  else if (a.kind === 'expense' && catOf(a) !== catOf(b)) out.push(`kategorie ${cat(catOf(a)).n} → ${cat(catOf(b)).n}`);
  if (a.mode !== b.mode || canon(a.parts) !== canon(b.parts)) out.push('rozdělení mezi lidi');
  if ((a.rate || 1) !== (b.rate || 1)) out.push('kurz');
  return out;
}

function Debts({ group, bal, onPay, onQr, onMove }) {
  const cur = group.currency;
  const plan = settle(bal);
  const max = Math.max(1, ...Object.values(bal).map(Math.abs));
  return html`
    <h2 class="panel-title">Dluhy</h2>
    <h3 class="day">Jak se vyrovnat</h3>
    ${plan.length === 0
      ? html`<div class="card pad center settled">✓ Všichni jsou vyrovnaní, nikdo nikomu nic nedluží.</div>`
      : html`
        <div class="card list">
          ${plan.map((p) => {
            const iban = toIban(group.members.find((m) => m.id === p.to)?.iban);
            return html`
              <div class="pay">
                <div class="pay-row">
                  <span class="pay-who"><${Avatar} m=${group.members.find((m) => m.id === p.from)} size=${40} /><span>${nameOf(group, p.from)}</span></span>
                  <span class="pay-mid"><span class="pay-pill"><strong class=${'pay-amount' + (fmt(p.amount, cur).length > 11 ? ' long' : '')}>${fmt(p.amount, cur)}</strong><span class="pay-arrow" role="img" aria-label="platí"></span></span></span>
                  <span class="pay-who end"><span>${nameOf(group, p.to)}</span><${Avatar} m=${group.members.find((m) => m.id === p.to)} size=${40} /></span>
                </div>
                <div class="pay-actions">
                  <button class="btn small primary" onClick=${() => onPay({ ...p, iban })}>Vyrovnat</button>
                </div>
                ${onMove && html`<button class="link-btn pay-move" onClick=${() => onMove(p)}>Převést dluh do jiné skupiny</button>`}
              </div>
            `;
          })}
        </div>
        <p class="hint">Dluhy jsou přepočítané tak, aby se celá skupina vyrovnala co nejmenším počtem plateb (teď ${plan.length}).
          Klepni na „Vyrovnat“: zvolíš částku (klidně jen část dluhu) a způsob – QR platbou, převodem na účet nebo hotově.
          Platba se zapíše do historie a dluh se o ni sníží.</p>
      `}
    <h3 class="day">Zůstatky</h3>
    <div class="card pad">
      ${group.members.filter((m) => !m.inactive || bal[m.id]).map((m) => {
        const v = bal[m.id] || 0;
        return html`
          <div class="bal-row">
            <${Avatar} m=${m} size=${26} />
            <span class="bal-name">${m.name}${m.id === group.me ? html` <em class="tag">ty</em>` : ''}${m.inactive ? html` <em class="tag off">neaktivní</em>` : ''}</span>
            <span class="bal-bar">
              ${v !== 0 && html`<i class=${v > 0 ? 'p' : 'n'} style=${`width:${(Math.abs(v) / max) * 50}%`}></i>`}
            </span>
            <span class="bal-val"><${Balance} cents=${v} currency=${cur} /></span>
          </div>
        `;
      })}
    </div>
  `;
}

// Barvy výsečí grafu; co se nevejde, je šedé.
const PIE = ['#2dd4bf', '#60a5fa', '#f59e0b', '#f472b6', '#a78bfa', '#34d399', '#fb7185', '#38bdf8', '#facc15', '#c084fc'];
const MON3 = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
const monthName = (ym) => `${MON3[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;

function Stats({ group }) {
  const cur = group.currency;
  const [kind, setKind] = useState('expense');
  const [period, setPeriod] = useState('all');
  const [who, setWho] = useState('');
  const [catSel, setCatSel] = useState('');
  const now = today();
  const shift = (n) => { const d = new Date(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const PERIODS = [['all', 'Vše'], [shift(0), 'Tento měsíc'], [shift(-1), 'Minulý měsíc'], [now.slice(0, 4), 'Letos'], [String(Number(now.slice(0, 4)) - 1), 'Loni']];
  const data = useMemo(() => {
    // Částka záznamu z pohledu filtru: celá, nebo jen podíl vybraného člověka.
    const rows = [];
    for (const e of group.entries) {
      if (e.kind !== kind) continue;
      const v = who ? shares(e)[who] || 0 : baseAmount(e);
      if (v > 0) rows.push({ e, v, c: catOf(e), ym: String(e.date || '').slice(0, 7) });
    }
    const inPeriod = rows.filter((r) => period === 'all' || r.ym.startsWith(period));
    const byCat = {};
    for (const r of inPeriod) byCat[r.c] = (byCat[r.c] || 0) + r.v;
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const shown = inPeriod.filter((r) => !catSel || r.c === catSel);
    const total = shown.reduce((t, r) => t + r.v, 0);
    const paid = {};
    for (const r of shown) paid[r.e.paidBy] = (paid[r.e.paidBy] || 0) + baseAmount(r.e);
    const consumed = {};
    for (const r of shown) { const sh = shares(r.e); for (const id in sh) consumed[id] = (consumed[id] || 0) + sh[id]; }
    // Posledních 12 měsíců; období se sem nepočítá, aby šlo měsíce porovnat.
    const months = Array.from({ length: 12 }, (_, i) => ({ ym: shift(i - 11), v: 0 }));
    for (const r of rows) { if (catSel && r.c !== catSel) continue; const m = months.find((x) => x.ym === r.ym); if (m) m.v += r.v; }
    const top = [...shown].sort((a, b) => b.v - a.v).slice(0, 5);
    return { cats, catTotal: inPeriod.reduce((t, r) => t + r.v, 0), shown, total, paid, consumed, months, top, any: rows.length > 0 };
  }, [group, kind, period, who, catSel]);
  if (!group.entries.some((e) => e.kind !== 'transfer')) return html`<div class="empty"><div class="big">📊</div><p>Přehled se objeví po prvním výdaji.</p></div>`;
  const { cats, catTotal, shown, total, paid, consumed, months, top } = data;
  const maxM = Math.max(1, ...months.map((m) => m.v));
  const maxP = Math.max(1, ...group.members.map((m) => Math.max(consumed[m.id] || 0, paid[m.id] || 0)));
  const colorOf = (i) => PIE[i] || '#5b6472';
  let off = 0;
  const periodLabel = PERIODS.find((p) => p[0] === period)?.[1] || monthName(period);
  const word = kind === 'income' ? 'příjmy' : 'výdaje';
  return html`
    <h2 class="panel-title">Přehled</h2>
    <${Seg} value=${kind} onChange=${(v) => { setKind(v); setCatSel(''); }} options=${[['expense', 'Výdaje'], ['income', 'Příjmy']]} />
    <div class="chips st-filter">
      ${PERIODS.map(([id, n]) => html`<button class=${'chip' + (period === id ? ' on' : '')} onClick=${() => setPeriod(id)}>${n}</button>`)}
      ${!PERIODS.some((p) => p[0] === period) && html`<button class="chip on" onClick=${() => setPeriod('all')}>${monthName(period)} ✕</button>`}
    </div>
    <div class="chips st-filter">
      <button class=${'chip' + (!who ? ' on' : '')} onClick=${() => setWho('')}>Celá skupina</button>
      ${group.members.map((m) => html`<button class=${'chip' + (who === m.id ? ' on' : '')} onClick=${() => setWho(m.id)}><${Avatar} m=${m} size=${20} /><span>${m.name}</span></button>`)}
    </div>
    ${who && html`<p class="hint">Počítá se jen podíl, který z plateb připadá na: ${nameOf(group, who)}.</p>`}

    <div class="st-tiles">
      <div class="card pad"><small class="muted">${catSel ? cat(catSel).n : 'Celkem'} · ${periodLabel}</small><strong>${fmt(total, cur)}</strong></div>
      <div class="card pad"><small class="muted">Počet plateb</small><strong>${shown.length}</strong></div>
      <div class="card pad"><small class="muted">Průměrná platba</small><strong>${fmt(shown.length ? Math.round(total / shown.length / 100) * 100 : 0, cur)}</strong></div>
      <div class="card pad"><small class="muted">Největší platba</small><strong>${fmt(top[0]?.v || 0, cur)}</strong></div>
    </div>

    <h3 class="day">Podle kategorií</h3>
    ${cats.length === 0 ? html`<div class="card pad center muted">Pro tenhle výběr tu nejsou žádné ${word}.</div>` : html`
      <div class="card pad">
        <div class="donut">
          <svg viewBox="0 0 42 42" role="img" aria-label="Rozdělení podle kategorií">
            <circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--line)" stroke-width="5" />
            ${cats.map(([id, v], i) => {
              const p = (v / catTotal) * 100, o = off;
              off += p;
              return html`<circle cx="21" cy="21" r="15.9155" fill="none" stroke=${colorOf(i)} stroke-width=${catSel === id ? 6.5 : 5}
                opacity=${catSel && catSel !== id ? 0.25 : 1} stroke-dasharray=${`${Math.max(p - 0.6, 0.2)} ${100 - Math.max(p - 0.6, 0.2)}`} stroke-dashoffset=${25 - o}
                onClick=${() => setCatSel(catSel === id ? '' : id)} />`;
            })}
          </svg>
          <div class="donut-mid"><small class="muted">${catSel ? cat(catSel).n : 'Celkem'}</small><strong>${fmt(Math.round(total / 100) * 100, cur)}</strong></div>
        </div>
        ${cats.map(([id, v], i) => html`
          <button class=${'stat-row cat-row' + (catSel === id ? ' on' : '')} onClick=${() => setCatSel(catSel === id ? '' : id)}>
            <div class="row"><i class="dot" style=${`background:${colorOf(i)}`}></i><span class="grow">${cat(id).e} ${cat(id).n}</span><strong>${fmt(v, cur)}</strong><small class="muted pct">${Math.round((v / catTotal) * 100)} %</small></div>
          </button>
        `)}
        <small class="muted">Ťukni na kategorii a všechno ostatní na stránce se přepočítá jen pro ni.</small>
      </div>`}

    <h3 class="day">Po měsících${catSel ? ` · ${cat(catSel).n}` : ''}</h3>
    <div class="card pad">
      <div class="mbars">
        ${months.map((m) => html`
          <button class=${'mbar' + (period === m.ym ? ' on' : '')} onClick=${() => setPeriod(period === m.ym ? 'all' : m.ym)} aria-label=${`${monthName(m.ym)}: ${fmt(m.v, cur)}`}>
            <span class="mbar-col"><i style=${`height:${m.v ? Math.max(3, (m.v / maxM) * 100) : 0}%`}></i></span>
            <small>${MON3[Number(m.ym.slice(5)) - 1]}</small>
          </button>`)}
      </div>
      <small class="muted">Nejvíc: ${fmt(maxM > 1 ? maxM : 0, cur)}. Ťukni na měsíc a uvidíš jen ten.</small>
    </div>

    ${top.length > 0 && html`
      <h3 class="day">Největší ${word}</h3>
      <div class="card pad">
        ${top.map((r) => html`
          <div class="stat-row"><div class="row"><span>${cat(r.c).e}</span><span class="grow st-title">${r.e.title || cat(r.c).n}<small class="muted"> · ${dateLabel(r.e.date)}</small></span><strong>${fmt(r.v, cur)}</strong></div></div>`)}
      </div>`}

    <h3 class="day">Kdo kolik</h3>
    <div class="card pad">
      ${group.members.filter((m) => !m.inactive || paid[m.id] || consumed[m.id]).map((m) => html`
        <div class="stat-row">
          <div class="row"><${Avatar} m=${m} size=${26} /><strong class="grow">${m.name}${m.inactive ? html` <em class="tag off">neaktivní</em>` : ''}</strong></div>
          <div class="row sub"><span class="lbl">${kind === 'income' ? 'přijal(a)' : 'zaplatil(a)'}</span><div class="track grow"><i class="alt" style=${`width:${((paid[m.id] || 0) / maxP) * 100}%`}></i></div><span class="num">${fmt(paid[m.id] || 0, cur)}</span></div>
          <div class="row sub"><span class="lbl">${kind === 'income' ? 'podíl na příjmu' : 'podíl na útratě'}</span><div class="track grow"><i style=${`width:${((consumed[m.id] || 0) / maxP) * 100}%`}></i></div><span class="num">${fmt(consumed[m.id] || 0, cur)}</span></div>
        </div>
      `)}
    </div>
  `;
}

/* ---------- Formulář výdaje / převodu ---------- */

export { GroupView, AllEntries, LogSheet, entryChanges };
