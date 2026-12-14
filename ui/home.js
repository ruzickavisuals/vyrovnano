// Úvodní obrazovka: seznam skupin, připojení pozvánkou a uvítání.
import { html, useState, useEffect, useMemo, useRef } from '../vendor/preact-htm.js';
import { fmt, balances, stats, vocative } from '../logic.js';
import { inviteToken } from './invite.js';
import { Logo, Icon, EASE, Balance, Avatar } from './base.js';

// Záchranná cesta, když se pozvánka cestou ztratila: vložit odkaz ručně.
function JoinBox({ onJoin }) {
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const go = (ev) => {
    ev.preventDefault();
    const t = inviteToken(text.trim());
    if (!t) return setBad(true);
    setText('');
    onJoin(t);
  };
  return html`
    <form class="join-box" onSubmit=${go}>
      <b>Dostal(a) jsi pozvánku do skupiny?</b>
      <p class="hint">Otevři odkaz z pozvánky znovu, nebo ho zkopíruj a vlož sem.</p>
      <input value=${text} onInput=${(e) => { setText(e.target.value); setBad(false); }} placeholder="Odkaz z pozvánky"
        aria-label="Odkaz z pozvánky" autocapitalize="off" autocorrect="off" spellcheck=${false} />
      ${bad && html`<p class="hint neg">Tohle nevypadá jako odkaz z pozvánky. Zkopíruj ho celý.</p>`}
      <button class="btn primary wide" disabled=${!text.trim()}>Připojit se ke skupině</button>
    </form>`;
}

function Home({ groups, profile, account, activeId, onOpen, onNew, onProfile, onReorder, onSortByName, onSearch, onJoin }) {
  // Změna pořadí tažením celé karty. Na dotykovém displeji se karta „chytí“ krátkým podržením
  // (aby šlo seznamem normálně rolovat), myší stačí kartu stisknout a táhnout.
  // Během tažení se hýbe jen s kartami přes transform; pořadí se uloží až po puštění.
  const listRef = useRef();
  const press = useRef(null);
  const drag = useRef(null); // { from, to, startY, h, rows }
  const justDragged = useRef(false);
  useEffect(() => {
    // Při tažení nesmí stránka rolovat.
    const el = listRef.current;
    const stop = (e) => { if (drag.current) e.preventDefault(); };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  }, []);
  const begin = (p) => {
    const rows = [...listRef.current.querySelectorAll('.group-row')];
    const h = rows.length > 1 ? rows[1].offsetTop - rows[0].offsetTop : rows[0].offsetHeight + 12;
    try { p.el.setPointerCapture(p.pointerId); } catch {}
    justDragged.current = true;
    drag.current = { from: p.index, to: p.index, startY: p.y, h, rows };
    listRef.current.classList.add('is-dragging');
    rows[p.index].classList.add('dragging');
  };
  const down = (e, index) => {
    if (groups.length < 2 || e.button > 0 || e.clientX <= 26) return;
    const p = { index, x: e.clientX, y: e.clientY, pointerId: e.pointerId, el: e.currentTarget, touch: e.pointerType !== 'mouse' };
    press.current = p;
    if (p.touch) p.timer = setTimeout(() => { if (press.current === p) begin(p); }, 240);
  };
  const move = (e) => {
    const p = press.current;
    if (!p) return;
    const d = drag.current;
    if (!d) {
      const far = Math.abs(e.clientY - p.y) > 7 || Math.abs(e.clientX - p.x) > 7;
      if (!far) return;
      if (p.touch) { clearTimeout(p.timer); press.current = null; } // pohyb před podržením = rolování
      else begin(p);
      return;
    }
    const dy = e.clientY - d.startY;
    d.rows[d.from].style.transform = `translate3d(0,${dy}px,0) scale(1.03)`;
    const to = Math.max(0, Math.min(d.rows.length - 1, Math.round(d.from + dy / d.h)));
    if (to === d.to) return;
    d.to = to;
    d.rows.forEach((row, i) => {
      if (i === d.from) return;
      const shift = to > d.from ? (i > d.from && i <= to ? -d.h : 0) : (i < d.from && i >= to ? d.h : 0);
      row.style.transform = shift ? `translate3d(0,${shift}px,0)` : '';
    });
  };
  const finish = (commit) => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const done = () => {
      listRef.current.classList.remove('is-dragging');
      d.rows.forEach((row) => { row.style.transform = ''; row.style.transition = ''; row.classList.remove('dragging'); });
      if (commit && d.to !== d.from) onReorder(d.from, d.to);
      setTimeout(() => { justDragged.current = false; }, 80);
    };
    // Karta nejdřív dojede na své nové místo, teprve pak se pořadí uloží.
    const row = d.rows[d.from];
    row.style.transition = `transform 0.2s ${EASE}`;
    row.style.transform = `translate3d(0,${(commit ? d.to - d.from : 0) * d.h}px,0)`;
    setTimeout(done, 200);
  };
  // Součty na kartách se počítají jen při změně dat, ne při každém překreslení.
  const cards = useMemo(() => groups.map((g) => ({ my: balances(g)[g.me] || 0, total: stats(g).total })), [groups]);
  return html`
    <header class="top row">
      <div class="grow">
        <h1 class="brand"><${Logo} /></h1>
      </div>
      <button class="ava-btn" onClick=${onProfile} aria-label="Můj profil">
        <${Avatar} m=${{ id: 'me', name: profile.name || '🙂', avatar: profile.avatar }} size=${44} />
      </button>
    </header>
    <main>
      <${WelcomeCard} groups=${groups} name=${profile.name} />
      ${groups.length === 0 && html`
        <div class="empty">
          <div class="big">🧾</div>
          <p>Zatím tu není žádná skupina.</p>
        </div>
        ${onJoin && html`<${JoinBox} onJoin=${onJoin} />`}
      `}
      ${groups.length > 1 && html`
        <div class="list-tools">
          <button class="search-btn only-wide" onClick=${onSearch}><${Icon} name="search" size=${16} /> Hledat <kbd>/</kbd></button>
          <button class="link-btn only-wide" onClick=${onSortByName}>Seřadit podle názvu</button>
        </div>`}
      <div class="group-list" ref=${listRef}>
      ${groups.map((g, i) => {
        const { my, total } = cards[i] || { my: 0, total: 0 };
        return html`
          <div class=${'group-row gc-' + (g.color || 'teal')} key=${g.id}
            onPointerDown=${(e) => down(e, i)} onPointerMove=${move} onPointerUp=${() => finish(true)}
            onPointerCancel=${() => finish(false)} onContextMenu=${(e) => e.preventDefault()}>
          <button class=${'card group-card' + (g.id === activeId ? ' active' : '')}
            title=${groups.length > 1 ? 'Podržením a tažením změníš pořadí' : ''}
            onClick=${() => { if (justDragged.current) return; onOpen(g.id); }}>
            <span class="avatar">${g.emoji}</span>
            <span class="grow">
              <strong>${g.name}</strong>
              <small class="muted">${g.members.filter((m) => !m.inactive).length} lidí${g.members.filter((m) => m.uid).length > 1 ? ' · sdílená' : ''}${account && !g.remote ? ' · čeká na odeslání' : ''}</small>
              <small class="muted">${total < 0 ? 'příjem ' : 'utraceno '}${fmt(Math.round(Math.abs(total) / 100) * 100, g.currency)}</small>
            </span>
            <span class="right">
              <small class="muted">${my > 0 ? 'dostaneš' : my < 0 ? 'dlužíš' : ''}</small>
              <${Balance} cents=${my} currency=${g.currency} />
            </span>
          </button>
          </div>
        `;
      })}
      </div>
      <button class="btn primary wide" onClick=${onNew}>+ Nová skupina</button>
    </main>
  `;
}

/* ---------- Úvodní plocha (když není vybraná skupina) ---------- */

const QUIPS = [
  ['🤝', 'Dobré účty dělají dobré přátele. Špatné účty dělají ze skupinového chatu žumpu.'],
  ['💸', '„Pošlu ti to večer.“ Největší kec hned po „už jsem na cestě“ a „dám si jen jedno“.'],
  ['🧾', '„Účet dohromady, rozpočítáme to potom.“ Slavná poslední slova, než se všichni poserou.'],
  ['🧠', 'Kdo platí, ten si to pamatuje do smrti. Kdo dluží, má najednou v hlavě nasráno.'],
  ['🍻', 'Kamarád se pozná podle toho, že zaplatí první kolo. Zmrd podle toho, že zmizí před posledním.'],
  ['📮', 'Nikdo nechce být ten otravný kokot, co upomíná. Červené číslo to řekne za tebe a bez emocí.'],
  ['☕', 'Peníze nejsou všechno. Ale to kafe za 89 Kč ti stejně nedaruju, ty vyžírko.'],
  ['🎯', 'Dnes je krásný den někomu připomenout pětikilo a posrat mu tím náladu.'],
  ['🧮', 'Počítat umí každý. Dopočítat se nikdo. A pak se všichni tváří, že je to v prdeli samo.'],
  ['🐢', 'Dluh není želva, sám neuteče. Zato dlužník umí zdrhat jak namydlenej blesk.'],
  ['🥂', '„Já měl jenom jedno malý.“ Jasně, vole. A účet na dva litry se vychlastal sám.'],
  ['🦗', 'Ticho po otázce „kdo ještě neposlal?“ je nejhlasitější zvuk ve vesmíru.'],
  ['🧻', 'Kdo nikdy nekoupil hajzlpapír do společného bytu, ať si příště vytře prdel účtenkou.'],
  ['🙃', '„Nemám u sebe hotovost.“ V době, kdy zaplatíš i hodinkama, je to výmluva úplně na hovno.'],
  ['⚖️', 'Rovným dílem je fér přesně do chvíle, než si nějakej chytrák objedná steak a tři negroni.'],
  ['🏦', 'Nejsem banka. Banka by ti aspoň napařila úroky a poslala na tebe exekutora.'],
  ['👻', 'Někdo po výplatě ožije. Někdo se po ní vypaří jak prd ve větru.'],
  ['🫠', 'Dlužit kámošovi je jako mít kamínek v botě. Chodit se s tím dá, ale vypadáš u toho jak debil.'],
  ['🎁', '„To je dobrý, to neřeš.“ Přeloženo: budu ti to předhazovat až do důchodu.'],
  ['🚬', 'Půjčit si kilo na cigára umí každej. Vrátit ho, to už je vyšší dívčí.'],
  ['🍕', 'Poslední kousek pizzy si vzal ten, kdo na ni dal nejmíň. Tak to prostě chodí, do prdele.'],
  ['🧾', 'Kdo řekne „to se nějak srovná“, ten to nikdy nesrovnal. Nikdy. Ani jednou.'],
  ['💩', 'Dluh je jako hovno na botě. Čím dýl ho neřešíš, tím víc smrdí celé partě.'],
  ['🕵️', 'Všichni vědí, kdo dluží. Jen ten jeden čurák dělá, že o ničem neví.'],
  ['🛒', '„Vezmu to kartou a pak mi to pošlete.“ A tak začíná každá finanční tragédie.'],
  ['🍾', 'Objednat lahev pro celej stůl je frajeřina. Ráno chtít po všech stovku je zasraná realita.'],
  ['📉', 'Tvoje kreditní skóre u kamarádů právě padá rychlejc než kurz koruny.'],
  ['🧙', 'Zaplatit hned je kouzlo, který většina lidí neovládá. Buď čaroděj, ne kretén.'],
  ['🐖', 'Kdo žere za tři a platí za jednoho, tomu se říká kamarád. Zatím.'],
  ['⏳', '„Do konce týdne to máš.“ Neřekl kterýho týdne, zmetek jeden.'],
];

// Hlášky na míru částce: kolik čeho by za ty peníze bylo. [cena v Kč, co] – ve 4. pádě za „N×“.
const THINGS = [
  [55, 'panák rumu na ex'], [62, 'pivo v hospodě'], [85, 'flat white v hipsterský kavárně'], [120, 'lahev vína z večerky'],
  [150, 'krabička cigaret'], [165, 'kebab ve tři ráno'], [189, 'avokádovej toast pro snoby'], [230, 'Uber domů, protože se ti nechce jít pěšky'],
  [259, 'měsíc Netflixu'], [270, 'lístek do kina i s předraženým popcornem'], [450, 'pořádnej burger s pivem'], [990, 'permanentka do fitka, kam stejně nechodíš'],
  [1500, 'hodina u psychologa (hodila by se)'], [1900, 'plná nádrž'], [2800, 'letenka někam, kde tě nikdo nezná'], [4500, 'víkend na chalupě s partou'],
  [9000, 'lyžák v Alpách'], [25000, 'novej iPhone'], [60000, 'ojetá fabie'],
];
const OWE_QUIPS = [
  (s, t) => `Dlužíš ${s}. To je ${t}. Tak si to kurva odpusť a pošli prachy.`,
  (s, t) => `${s} dluhu = ${t}. Vyser se na to a zaplať, než ti začnou chodit pasivně agresivní smajlíky.`,
  (s, t) => `Za těch ${s}, co dlužíš, by bylo ${t}. Jenže ty prachy nejsou tvoje, kámo.`,
  (s, t) => `Visíš ${s}. Stačí si odpustit ${t} a jsi z toho venku, ty škrte.`,
  (s, t) => `${s}. Přesně tolik stojí ${t} a tvoje pověst. Zaplať to, do prdele.`,
  (s, t) => `Tvůj dluh ${s} je ${t}. Někdo to zatáhl za tebe a už ho to sere.`,
];
const GET_QUIPS = [
  (s, t) => `Lidi ti visí ${s}. To je ${t}, co si teď kvůli těm zmrdům nedáš.`,
  (s, t) => `${s} venku. Za to by bylo ${t}. Tak jim sakra napiš.`,
  (s, t) => `Čekáš na ${s}. Mezitím si za ně někdo dává ${t}. Za tvoje, vole.`,
  (s, t) => `Dluží ti ${s}, což je ${t}. Buď hodnej, ale ne blbej.`,
  (s, t) => `${s} v cizích kapsách = ${t}. Charita je hezká věc, ale tohle je krádež s úsměvem.`,
  (s, t) => `Za ${s}, co ti dluží, by bylo ${t}. Připomeň se, nejsi zasranej bankomat.`,
];
// Vybere hlášku: když něco dlužíš nebo ti dluží v korunách, většinou tu na míru částce.
function pickQuip(totals) {
  const any = () => QUIPS[Math.floor(Math.random() * QUIPS.length)];
  const czk = totals.CZK || 0;
  const kc = Math.abs(czk) / 100;
  if (kc < 50 || Math.random() < 0.25) return any();
  // Jen přirovnání, která na částku opravdu sedí (odchylka do 15 %).
  const fit = THINGS.map(([price, what]) => [Math.round(kc / price), what, kc / price])
    .filter(([n, , exact]) => n >= 1 && n <= 12 && Math.abs(exact - n) / exact <= 0.15);
  if (!fit.length) return any();
  const [n, what] = fit[Math.floor(Math.random() * fit.length)];
  const list = czk < 0 ? OWE_QUIPS : GET_QUIPS;
  return [czk < 0 ? '💸' : '🤑', list[Math.floor(Math.random() * list.length)](fmt(Math.abs(czk), 'CZK'), `${n}× ${what}`)];
}

// Pozdrav, celkový stav přes všechny skupiny a náhodná hláška (vybraná jednou při zobrazení).
function useWelcome(groups, name) {
  const hour = new Date().getHours();
  const hello = hour < 5 ? 'Dobrou noc' : hour < 10 ? 'Dobré ráno' : hour < 18 ? 'Ahoj' : 'Dobrý večer';
  const totals = {};
  for (const g of groups) {
    const my = balances(g)[g.me] || 0;
    if (my) totals[g.currency] = (totals[g.currency] || 0) + my;
  }
  // Hláška se vybere jednou při zobrazení; při změně celkového dluhu se vybere nová, aby částka seděla.
  const quip = useMemo(() => pickQuip(totals), [totals.CZK || 0]);
  const lines = Object.entries(totals).filter(([, v]) => v);
  const sum = groups.length === 0
    ? html`Zatím tu nemáš žádnou skupinu. Vytvoř první.`
    : lines.length === 0
      ? html`<span class="pos">Se všemi jsi vyrovnaný.</span> Užij si ten vzácný pocit.`
      : html`${lines.map(([cur, v], i) => html`${i ? ' a ' : ''}${v > 0 ? 'Celkem ti lidi dluží ' : 'Celkem dlužíš '}<strong class=${v > 0 ? 'recv' : 'neg'}>${fmt(Math.abs(v), cur)}</strong>`)}.`;
  return { quip, greeting: `${hello}${name ? `, ${vocative(name)}` : ''}`, sum };
}

// Počítač: velká plocha vpravo, když není vybraná skupina.
function Welcome({ groups, name }) {
  const { quip, greeting, sum } = useWelcome(groups, name);
  return html`
    <div class="placeholder welcome">
      <div class="big">${quip[0]}</div>
      <h2>${greeting}</h2>
      <p class="welcome-sum">${sum}</p>
      <p class="welcome-quip">${quip[1]}</p>
      ${groups.length > 0 && html`<p class="muted welcome-hint">Vyber skupinu ze seznamu vlevo.</p>`}
    </div>
  `;
}

// Telefon: totéž jako karta pod seznamem skupin.
function WelcomeCard({ groups, name }) {
  const { quip, greeting, sum } = useWelcome(groups, name);
  return html`
    <section class="welcome-card only-narrow">
      <div class="row">
        <span class="welcome-emoji">${quip[0]}</span>
        <div class="grow"><h2>${greeting}</h2><p class="welcome-sum">${sum}</p></div>
      </div>
      <p class="welcome-quip">${quip[1]}</p>
    </section>
  `;
}

/* ---------- Detail skupiny ---------- */

export { Home, Welcome };
