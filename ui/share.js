// Sdílení skupiny, „Kdo jsi?“ a hledání v záznamech.
import { html, useState, useEffect, useMemo, useRef } from '../vendor/preact-htm.js';
import { cat, catOf, fmt, baseAmount, dateLabel } from '../logic.js';
import { groupUserIds } from '../sync.js';
import { Qr } from './qr.js';
import { nameOf, Icon, Avatar, fold, normName, sameName } from './base.js';

function ShareSheet({ group, user, syncState, onReset, onKick }) {
  const [copied, setCopied] = useState(false);
  const [ids, setIds] = useState(null);
  useEffect(() => {
    if (user && group.remote) groupUserIds(group.id).then(setIds).catch(() => setIds([]));
  }, [group.invite, group.remote]);

  if (!user) {
    return html`<div class="form"><p>Sdílení zatím není zapnuté: aplikace ještě není propojená s databází.</p>
      <p class="hint">Do té doby zůstávají všechna data jen v tomto zařízení.</p></div>`;
  }
  if (!group.invite) {
    return html`<div class="form"><p>Skupina se ještě neuložila na server. ${
      syncState === 'err' ? 'Teď se nedaří připojit, zkus to za chvíli.' : 'Chvilku strpení…'}</p></div>`;
  }
  const link = `${location.origin}${location.pathname}#join=${group.invite}`;
  return html`
    <div class="form">
      <p>Skupinu vidí jen lidé, které pozveš. Pošli jim odkaz nebo ukaž QR kód. Po otevření se přihlásí svým účtem a skupina se jim přidá.</p>
      <div class="qr"><${Qr} text=${link} alt="QR kód pozvánky" /></div>
      <input readonly value=${link} onFocus=${(e) => e.target.select()} aria-label="Odkaz pozvánky" />
      <button class="btn primary wide" onClick=${async () => {
        try { await navigator.clipboard.writeText(link); setCopied(true); } catch {}
      }}>${copied ? 'Zkopírováno ✓' : 'Zkopírovat odkaz'}</button>
      ${navigator.share && html`<button class="btn wide" onClick=${() => navigator.share({ title: group.name, url: link }).catch(() => {})}>Sdílet…</button>`}

      <div class="field"><span>Kdo má přístup</span></div>
      <div class="card list">
        ${ids === null
          ? html`<div class="item static muted">Načítám…</div>`
          : ids.map((id) => {
              const m = group.members.find((x) => x.uid === id);
              return html`
                <div class="item static">
                  <${Avatar} m=${m || { id, name: '?' }} size=${32} />
                  <span class="grow">${m ? m.name : 'Nový člen (ještě si nevybral, kdo je)'}${id === user.id ? html` <em class="tag">ty</em>` : ''}</span>
                  ${group.owner && id !== user.id && html`<button class="btn small danger" onClick=${() => onKick(id, m?.name)}>Odebrat</button>`}
                </div>
              `;
            })}
      </div>
      ${group.owner && html`
        <button class="btn wide" onClick=${onReset}>Zrušit odkaz a vytvořit nový</button>
        <p class="hint">Starý odkaz přestane fungovat. Lidem, kteří už ve skupině jsou, přístup zůstane.</p>
      `}
    </div>
  `;
}

function WhoSheet({ group, profile, known, userId, onPick }) {
  const likely = (m) => known.some((k) => sameName(k, m.name));
  // Nabízíme jen členy, které si ještě nikdo nepřivlastnil; pravděpodobná shoda je nahoře.
  const free = group.members.filter((m) => !m.uid && !m.inactive).sort((a, b) => likely(b) - likely(a));
  // Při změně „kdo jsem“ ukážeme i člena, se kterým je účet propojený teď.
  const current = userId ? group.members.find((m) => m.uid === userId) : null;
  // Nový člen se zakládá až na vyžádání a s prázdným jménem – dřív tu bylo předvyplněné jméno
  // a tlačítko hned pod seznamem, takže šlo omylem založit druhého „sebe“.
  const [adding, setAdding] = useState(free.length === 0 && !current);
  const [name, setName] = useState(free.length === 0 && !current ? profile.name : '');
  const twin = group.members.find((m) => normName(m.name) === normName(name));
  const twinFree = twin && !twin.uid && !twin.inactive;
  return html`
    <div class="form">
      <p>${current
        ? 'Vyber, kdo ze skupiny doopravdy jsi. Tvůj účet se přepojí na vybraného člena a jeho dosavadní výdaje.'
        : 'Vyber, kdo ze skupiny jsi. Tvůj účet se propojí s tímto členem a s jeho dosavadními výdaji.'}</p>
      ${(free.length > 0 || current) && html`
        <div class="card list">
          ${current && html`
            <div class="item static">
              <${Avatar} m=${current} size=${34} /><strong class="grow">${current.name}</strong>
              <em class="tag">teď jsi tento</em>
            </div>`}
          ${free.map((m) => html`
            <button class="item" onClick=${() => onPick(m.id)}>
              <${Avatar} m=${m} size=${34} /><strong class="grow">${m.name}</strong>
              ${likely(m) && html`<em class="tag">nejspíš ty</em>`}
            </button>
          `)}
        </div>`}
      ${current && free.length === 0 && html`<p class="hint">Žádný další volný člen ve skupině není.</p>`}
      ${!adding
        ? html`<button type="button" class="btn link wide" onClick=${() => setAdding(true)}>Nejsem v seznamu</button>`
        : html`
          <label class="field">
            <span>${free.length > 0 || current ? 'Nejsem v seznamu – přidat mě jako nového člena' : 'Tvoje jméno ve skupině'}</span>
            <input value=${name} maxlength="60" placeholder="Tvoje jméno" onInput=${(e) => setName(e.target.value)} />
          </label>
          ${twin && html`<p class="notice">${twinFree
            ? `Člen „${twin.name}“ už ve skupině je. Klepni na něj v seznamu nahoře, ať se ti propojí i jeho dosavadní výdaje.`
            : `Člen „${twin.name}“ už ve skupině je a patří k jinému účtu. Zvol jiné jméno.`}</p>`}
          <button class="btn wide" disabled=${!name.trim() || !!twin} onClick=${() => onPick(null, name.trim())}>Přidat mě jako nového člena</button>
          ${free.length > 0 && html`<p class="hint">Nový člen začíná bez historie. Pokud už ve skupině jsi (třeba z importu), vyber se raději v seznamu.</p>`}`}
    </div>
  `;
}

/* ---------- Vyhledávání ---------- */

const MONTHS = ['leden', 'unor', 'brezen', 'duben', 'kveten', 'cerven', 'cervenec', 'srpen', 'zari', 'rijen', 'listopad', 'prosinec'];
const KIND_WORDS = { expense: 'vydaj utrata', income: 'prijem', transfer: 'prevod platba uhrazeno vyrovnani' };

// Jedna prohledávatelná položka = jeden záznam se vším, podle čeho ho člověk může hledat.
function searchIndex(groups) {
  const out = [];
  for (const g of groups) {
    for (const e of g.entries) {
      const d = new Date(e.date + 'T12:00:00');
      const people = [e.paidBy, ...Object.keys(e.parts)].map((id) => nameOf(g, id)).join(' ');
      const dates = `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()} ${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()} ${MONTHS[d.getMonth()]} ${e.date}`;
      out.push({
        g, e, base: baseAmount(e),
        hay: fold(`${e.title} ${e.kind === 'expense' ? cat(catOf(e)).n : ''} ${people} ${KIND_WORDS[e.kind] || ''} ${e.mv ? 'prevedeny dluh' : ''} ${g.name} ${e.currency}`),
        dates: fold(dates),
      });
    }
  }
  return out.sort((a, b) => (a.e.date < b.e.date ? 1 : a.e.date > b.e.date ? -1 : (b.e.u || 0) - (a.e.u || 0)));
}

// Jedno slovo dotazu: text, částka (706 nebo 706,5), porovnání (>500, <100) nebo datum (11.11., 2026, listopad).
function matchToken(it, t) {
  const cmp = t.match(/^([<>])=?(\d+(?:[.,]\d+)?)$/);
  if (cmp) {
    const n = parseFloat(cmp[2].replace(',', '.')) * 100;
    return cmp[1] === '>' ? it.base > n : it.base < n;
  }
  if (/^\d+(?:[.,]\d*)?$/.test(t)) {
    const [whole, dec] = t.split(/[.,]/);
    const hit = (cents) => String(Math.floor(cents / 100)) === whole && (!dec || String(cents % 100).padStart(2, '0').startsWith(dec));
    return hit(it.base) || hit(it.e.amount) || it.dates.includes(t);
  }
  return it.hay.includes(t) || it.dates.includes(t);
}

// Zvýrazní v textu části odpovídající hledaným slovům (bez ohledu na diakritiku a velikost písmen).
function Marked({ text, tokens }) {
  const chars = [...String(text)];
  const folded = chars.map((c) => fold(c) || c);
  const on = new Array(chars.length).fill(false);
  const flat = folded.join('');
  if (flat.length === chars.length) {
    for (const t of tokens) {
      if (t.length < 2 || /^[<>\d]/.test(t)) continue;
      for (let i = flat.indexOf(t); i >= 0; i = flat.indexOf(t, i + 1)) on.fill(true, i, i + t.length);
    }
  }
  const parts = [];
  for (let i = 0; i < chars.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.on === on[i]) last.s += chars[i];
    else parts.push({ on: on[i], s: chars[i] });
  }
  return parts.map((p) => (p.on ? html`<mark>${p.s}</mark>` : p.s));
}

function SearchSheet({ groups, scopeName, onOpen }) {
  const [q, setQ] = useState('');
  const inputRef = useRef();
  useEffect(() => { inputRef.current && inputRef.current.focus(); }, []);
  const index = useMemo(() => searchIndex(groups), [groups]);
  const tokens = fold(q).split(/\s+/).filter(Boolean);
  const found = tokens.length ? index.filter((it) => tokens.every((t) => matchToken(it, t))) : [];
  const many = groups.length > 1;

  // Součet nalezených výdajů (bez převodů), zvlášť pro každou měnu.
  const sums = {};
  for (const it of found) if (it.e.kind === 'expense') sums[it.g.currency] = (sums[it.g.currency] || 0) + it.base;

  // Rychlé návrhy: nejčastější kategorie v prohledávaných skupinách + pár užitečných filtrů.
  const tips = useMemo(() => {
    const count = {};
    for (const it of index) if (it.e.kind === 'expense') { const c = catOf(it.e); if (c !== 'other') count[c] = (count[c] || 0) + 1; }
    const cats = Object.keys(count).sort((a, b) => count[b] - count[a]).slice(0, 5).map((id) => [`${cat(id).e} ${cat(id).n}`, cat(id).n]);
    return [...cats, ['💰 Příjmy', 'příjem'], ['🤝 Převody', 'převod'], ['Nad 1 000', '>1000'], [String(new Date().getFullYear()), String(new Date().getFullYear())]];
  }, [index]);

  return html`
    <div class="form search">
      <div class="search-box">
        <${Icon} name="search" size=${18} />
        <input ref=${inputRef} value=${q} placeholder="Název, částka, člověk, kategorie, datum…" aria-label="Hledat"
          enterkeyhint="search" autocomplete="off" autocapitalize="off" onInput=${(e) => setQ(e.target.value)} />
        ${q && html`<button type="button" class="search-clear" aria-label="Smazat hledání" onClick=${() => { setQ(''); inputRef.current.focus(); }}><${Icon} name="close" size=${12} /></button>`}
      </div>
      <p class="hint">Hledám ${many ? 've všech skupinách' : `ve skupině ${scopeName}`}. Slova můžeš kombinovat, třeba „internet michal 2026“ nebo „kafe >300“.</p>

      ${!tokens.length && html`
        <div class="chips">
          ${tips.map(([label, value]) => html`<button type="button" class="chip" onClick=${() => setQ(value)}>${label}</button>`)}
        </div>`}

      ${tokens.length > 0 && html`
        <div class="search-sum">
          <strong>${found.length === 0 ? 'Nic nenalezeno' : found.length === 1 ? '1 záznam' : found.length < 5 ? `${found.length} záznamy` : `${found.length} záznamů`}</strong>
          ${Object.entries(sums).map(([c, v]) => html`<span class="muted">výdaje celkem <strong>${fmt(v, c)}</strong></span>`)}
        </div>`}

      ${found.length > 0 && html`
        <div class="card list">
          ${found.slice(0, 80).map((it) => {
            const { e, g } = it;
            const to = Object.keys(e.parts)[0];
            const title = e.kind === 'transfer'
              ? (e.mvd === 'in' ? `${nameOf(g, to)} dluží ${nameOf(g, e.paidBy)}` : `${nameOf(g, e.paidBy)} → ${nameOf(g, to)}`)
              : e.title;
            const sub = e.kind === 'transfer' ? e.title : `${e.kind === 'income' ? 'přijal(a)' : 'platil(a)'} ${nameOf(g, e.paidBy)}`;
            return html`
              <button class="item" onClick=${() => onOpen(g.id, e)}>
                <span class="avatar sm">${e.kind === 'transfer' ? (e.mv ? '🔀' : '🤝') : e.kind === 'income' && catOf(e) === 'other' ? '💰' : cat(catOf(e)).e}</span>
                <span class="grow">
                  <strong><${Marked} text=${title} tokens=${tokens} /></strong>
                  <small class="muted"><${Marked} text=${`${dateLabel(e.date)} · ${sub}${many ? ` · ${g.name}` : ''}`} tokens=${tokens} /></small>
                </span>
                <span class="right"><strong>${e.kind === 'income' ? '+' : ''}${fmt(it.base, g.currency)}</strong></span>
              </button>`;
          })}
        </div>
        ${found.length > 80 && html`<p class="hint center">Zobrazuji prvních 80. Upřesni hledání a uvidíš zbytek.</p>`}`}
    </div>
  `;
}

/* ---------- Moje dluhy napříč skupinami ---------- */

export { ShareSheet, WhoSheet, searchIndex, matchToken, SearchSheet };
