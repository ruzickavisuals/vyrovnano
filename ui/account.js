// Účet: přihlášení, heslo, dvoufázové ověření, notifikace, profil, zálohy, průvodce a novinky. Číslo verze (APP_VERSION).
import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { CURRENCIES, today, toIban } from '../logic.js';
import { shared, listBackups, savePushSub, deletePushSub, getNotifyPrefs, setNotifyPrefs } from '../sync.js';
import { getSession, onAuthChange, signUp, signIn, signInWithGoogle, sendPasswordReset, updatePassword, signOut, MIN_PASSWORD, mfaStart, mfaVerify, mfaDisable } from '../auth.js';
import { GOOGLE_LOGIN } from '../config.js';
import { isStandalone, isIos, pushState, enablePush, disablePush, testPush } from '../push.js';
import { stashedJoin } from './invite.js';
import { Qr } from './qr.js';
import { Logo, calm, hx, haptic, celebrate, Seg, ask, Select, Avatar, pickImage } from './base.js';

// Číslo verze, které je vidět v záložce Účet. Zvyšuje se s každým nasazením spolu se značkou v sw.js.
const APP_VERSION = 50;

function downloadFile(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function BackupSheet({ group, user, onRestore }) {
  const [list, setList] = useState(user && group.remote ? null : []);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (user && group.remote) listBackups(group.id).then(setList).catch(() => { setFailed(true); setList([]); });
  }, []);
  const when = (iso) => new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return html`
    <div class="form">
      <button class="btn wide" onClick=${() => downloadFile(
        `${group.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'skupina'}-${today()}.json`,
        JSON.stringify({ app: 'vyrovnano', exported: new Date().toISOString(), group: shared(group) }, null, 1))}>
        Stáhnout kopii skupiny do zařízení
      </button>
      <p class="hint">Soubor obsahuje všechny výdaje, členy a jejich fotky. Uložte si ho tam, kam nemá přístup nikdo cizí.</p>

      <div class="field"><span>Zálohy na serveru</span></div>
      ${list === null && html`<p class="muted">Načítám…</p>`}
      ${list && list.length === 0 && html`<p class="muted">${
        !user ? 'Zálohy na serveru jsou dostupné po přihlášení.'
        : failed ? 'Zálohy se nepodařilo načíst.'
        : 'Zatím žádná záloha. První vznikne do hodiny po změně ve skupině.'}</p>`}
      ${list && list.length > 0 && html`
        <div class="card list">
          ${list.map((b) => html`
            <div class="item static">
              <span class="grow"><strong>${when(b.at)}</strong><small class="muted">${b.entries} záznamů</small></span>
              ${onRestore && html`<button class="btn small" onClick=${() => onRestore(b.at, when(b.at))}>Obnovit</button>`}
            </div>
          `)}
        </div>`}
      <p class="hint">Záloha vzniká každou hodinu, pokud se skupina změnila. Uchovává se posledních 48 verzí; starší se přepisují.</p>
    </div>
  `;
}

/* ---------- Účet a profil ---------- */

function PasswordForm({ label = 'Změnit heslo', onDone }) {
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(ev) {
    ev.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      await updatePassword(pw);
      setPw('');
      setMsg('Heslo je změněné ✓');
      onDone && onDone();
    } catch (e) {
      setMsg(e.message);
    }
    setBusy(false);
  }
  return html`
    <form class="form" onSubmit=${submit}>
      <input class="vh" type="email" name="email" autocomplete="username" readonly tabindex="-1" aria-hidden="true" value=${getSession()?.user?.email || ''} />
      <label class="field">
        <span>Nové heslo (aspoň ${MIN_PASSWORD} znaků)</span>
        <input type="password" name="new-password" autocomplete="new-password" minlength=${MIN_PASSWORD} maxlength="72" required value=${pw} onInput=${(e) => setPw(e.target.value)} />
      </label>
      <button class="btn wide" disabled=${busy || pw.length < MIN_PASSWORD}>${busy ? 'Ukládám…' : label}</button>
      ${msg && html`<p class="hint" role="status">${msg}</p>`}
    </form>
  `;
}

// Pole na šestimístný kód z ověřovací aplikace; iPhone ho umí nabídnout sám z Hesel.
function CodeInput({ value, onInput }) {
  return html`<input class="code-input" type="text" name="one-time-code" inputmode="numeric" autocomplete="one-time-code"
    pattern="[0-9]{6}" maxlength="6" placeholder="000000" required value=${value}
    onInput=${(e) => onInput(e.target.value.replace(/\D/g, '').slice(0, 6))} />`;
}

// Dvoufázové ověření v nastavení účtu: zapnutí (QR kód + potvrzení kódem) a vypnutí.
function MfaSettings() {
  const [mfa, setMfa] = useState(getSession()?.mfa || null);
  const [setup, setSetup] = useState(null); // { id, uri, secret }
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => onAuthChange((s) => setMfa(s?.mfa || null)), []);
  const run = async (fn) => {
    setBusy(true);
    setMsg('');
    try { await fn(); } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const start = () => run(async () => setSetup(await mfaStart()));
  const confirm = (ev) => {
    ev.preventDefault();
    run(async () => {
      await mfaVerify(setup.id, code);
      setSetup(null);
      setCode('');
      setMsg('Dvoufázové ověření je zapnuté ✓');
    });
  };
  const off = async () => {
    if (!(await ask('Vypnout dvoufázové ověření? Účet pak bude chránit jen heslo.', { ok: 'Vypnout' }))) return;
    run(async () => { await mfaDisable(); setMsg('Dvoufázové ověření je vypnuté.'); });
  };
  if (setup) return html`
    <form class="form mfa-setup" onSubmit=${confirm}>
      <p class="hint"><strong>1.</strong> Otevři ověřovací aplikaci (Hesla na iPhonu, Google Authenticator, 1Password…) a naskenuj tento kód.</p>
      <div class="qr mfa-qr"><${Qr} text=${setup.uri} alt="QR kód pro ověřovací aplikaci" /></div>
      ${isIos() && html`<a class="btn wide" href=${setup.uri}>Přidat do Hesel na tomto iPhonu</a>`}
      <p class="hint">Nejde skenovat? Zadej do aplikace ručně tento klíč: <code class="secret">${setup.secret}</code></p>
      <label class="field">
        <span><strong>2.</strong> Opiš šestimístný kód, který aplikace ukazuje</span>
        <${CodeInput} value=${code} onInput=${setCode} />
      </label>
      ${msg && html`<p class="notice" role="status">${msg}</p>`}
      <div class="row">
        <button type="button" class="btn grow" onClick=${() => { setSetup(null); setCode(''); setMsg(''); }}>Zrušit</button>
        <button class="btn primary grow" disabled=${busy || code.length !== 6}>${busy ? 'Ověřuji…' : 'Zapnout'}</button>
      </div>
    </form>`;
  return html`
    <div class="form">
      <div class="row mfa-state">
        <div class="grow">
          <strong>Dvoufázové ověření</strong>
          <small class=${mfa ? 'pos' : 'muted'}>${mfa ? 'Zapnuté ✓' : 'Vypnuté'}</small>
        </div>
        <button class=${'btn small' + (mfa ? '' : ' primary')} disabled=${busy} onClick=${mfa ? off : start}>${busy ? 'Moment…' : mfa ? 'Vypnout' : 'Zapnout'}</button>
      </div>
      <p class="hint">${mfa
        ? 'Při přihlášení se kromě hesla ptáme i na kód z ověřovací aplikace. Bez něj se do účtu nedostane nikdo, ani kdyby znal heslo.'
        : 'Při přihlášení se kromě hesla zeptáme i na kód z ověřovací aplikace v telefonu. Kdyby ti někdo zjistil heslo, do účtu se bez tvého telefonu nedostane.'}</p>
      ${msg && html`<p class="hint" role="status">${msg}</p>`}
    </div>`;
}

// Obrazovka po přihlášení heslem, když má účet zapnuté dvoufázové ověření.
function MfaScreen({ factorId }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function submit(ev) {
    ev && ev.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setMsg('');
    try { await mfaVerify(factorId, code); } catch (e) { setMsg(e.message); setCode(''); setBusy(false); }
  }
  useEffect(() => { if (code.length === 6) submit(); }, [code]);
  return html`
    <div class="app auth">
      <header class="top"><h1 class="brand"><${Logo} /></h1></header>
      <main>
        <h2>Dvoufázové ověření</h2>
        <p>Zadej šestimístný kód z ověřovací aplikace.</p>
        <form class="form" onSubmit=${submit}>
          <${CodeInput} value=${code} onInput=${setCode} />
          ${msg && html`<p class="notice" role="status">${msg}</p>`}
          <button class="btn primary wide" disabled=${busy || code.length !== 6}>${busy ? 'Ověřuji…' : 'Ověřit'}</button>
        </form>
        <button class="btn link wide" onClick=${() => signOut()}>Přihlásit se jiným účtem</button>
        <p class="hint center">Nemáš přístup k ověřovací aplikaci? Napiš správci aplikace, ověření ti vypne.</p>
      </main>
    </div>
  `;
}

// Nabídka notifikací při prvním spuštění. Zapnutí musí být přímo na klepnutí, jinak ho iPhone nepovolí.
const PUSH_ASKED = 'vyrovnano.pushAsked';
/* ---------- Návod pro nové uživatele ---------- */
// Pár obrazovek, mezi kterými se přejíždí prstem do stran (nebo tlačítky). Poslední krok je živý:
// notifikace se zapínají přímo v něm.
const TOUR_KEY = 'vyrovnano.tour';
function Tour({ canGroup, demo, onDone }) {
  const [i, setI] = useState(0);
  const [push, setPush] = useState('loading'); // loading | unsupported | denied | on | off
  const [busy, setBusy] = useState(false);
  const [rung, setRung] = useState(false);
  const track = useRef();
  // `demo` = ukázka návodu bez přihlášení: notifikace se doopravdy nezapínají, jen se přehraje animace.
  useEffect(() => { if (demo) setPush('off'); else pushState().then(setPush).catch(() => setPush('unsupported')); }, []);
  const N = 6;
  const go = (n) => {
    const el = track.current;
    if (el) el.scrollTo({ left: Math.max(0, Math.min(N - 1, n)) * el.clientWidth, behavior: calm() ? 'auto' : 'smooth' });
  };
  const onScroll = () => {
    const el = track.current;
    const n = Math.round(el.scrollLeft / el.clientWidth);
    if (n !== i) { setI(n); haptic('swipe'); }
  };
  useEffect(() => {
    const key = (e) => { if (e.key === 'ArrowRight') go(i + 1); else if (e.key === 'ArrowLeft') go(i - 1); };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [i]);
  const done = () => { setPush('on'); setRung(true); haptic('success'); celebrate(); };
  async function enable() {
    if (demo) return done();
    setBusy(true);
    try {
      await enablePush(savePushSub);
      done();
    } catch {
      setPush(await pushState().catch(() => 'off'));
    }
    setBusy(false);
  }
  const needsInstall = push === 'unsupported' && isIos() && !isStandalone();
  const last = i === N - 1;
  return html`
    <div class="tour" role="dialog" aria-label="Jak Vyrovnáno funguje">
      <button class="btn link tour-skip" onClick=${() => onDone()}>Přeskočit návod</button>
      <div class="tour-track" ref=${track} onScroll=${onScroll}>
        <section class="tour-slide">
          <div class="tour-art"><span class="tour-emoji">👋</span></div>
          <h2>Vítej ve Vyrovnáno</h2>
          <p>Společné útraty s kamarády, spolubydlícími nebo kolegy. Aplikace za vás hlídá, kdo komu kolik dluží.</p>
          <p class="hint">Šest krátkých kroků. Přejeď prstem doleva →</p>
        </section>
        <section class="tour-slide">
          <div class="tour-art">
            <div class="tour-card"><span class="avatar">🏝️</span><span class="grow"><strong>Chorvatsko 2026</strong><small>4 lidi · sdílená</small></span></div>
            <div class="tour-chips"><em>Filip</em><em>Petr</em><em>Jana</em><em>+ pozvat odkazem</em></div>
          </div>
          <h2>1. Založ skupinu</h2>
          <p>Byt, dovolená, kancl. Ostatním pošleš odkaz, přihlásí se a jsou uvnitř. Všichni pak vidí totéž.</p>
        </section>
        <section class="tour-slide">
          <div class="tour-art">
            <div class="tour-card"><span class="avatar">🍽️</span><span class="grow"><strong>Večeře</strong><small>platil(a) Petr</small></span><span class="right"><strong>1 200 Kč</strong><small class="neg">−300 Kč</small></span></div>
            <div class="tour-card"><span class="avatar">🏠</span><span class="grow"><strong>Nájem 🔁</strong><small>každý měsíc, sám</small></span><span class="right"><strong>18 000 Kč</strong><small class="recv">+9 000 Kč</small></span></div>
          </div>
          <h2>2. Zapisuj, co kdo zaplatil</h2>
          <p>Zadáš částku, kdo platil a mezi koho se dělí. Zbytek se spočítá sám. Nájem nebo Netflix nastavíš jednou a zapisují se samy.</p>
        </section>
        <section class="tour-slide">
          <div class="tour-art">
            <div class="tour-card"><span class="grow"><strong>Ty → Petr</strong><small>dlužíš</small></span><span class="right"><strong class="neg">300 Kč</strong></span><span class="tour-pill">Vyrovnat</span></div>
            <div class="tour-chips"><em>QR platba</em><em>Převod</em><em>Hotově</em></div>
          </div>
          <h2>3. Vyrovnej se</h2>
          <p>V záložce Dluhy vidíš, komu poslat kolik. Zaplatíš QR kódem, převodem nebo hotově, klidně po částech.</p>
          <p class="hint">Tip: doplň si v profilu číslo účtu, ať ti ostatní můžou platit QR kódem.</p>
        </section>
        <section class="tour-slide">
          <div class="tour-art"><span class=${'tour-emoji bell' + (rung ? ' rung' : '')}>${push === 'on' ? '✅' : '🔔'}</span></div>
          <h2>${push === 'on' ? 'Notifikace jsou zapnuté' : '4. Nech si dát vědět'}</h2>
          <p>${push === 'on'
            ? 'Paráda. Ozveme se jen s tím, co se týká tebe. Podrobnosti doladíš v Účet → Notifikace.'
            : 'Nový výdaj, splátka nebo připomínka, že je čas se vyrovnat. Chodí jen to, co se týká tebe.'}</p>
          ${push === 'off' && html`<button class="btn primary wide tour-cta" disabled=${busy} onClick=${enable}>${busy ? 'Moment…' : '🔔 Zapnout notifikace'}${hx()}</button>`}
          ${push === 'denied' && html`<p class="hint">Notifikace jsou zakázané v nastavení zařízení. Povolíš je tam a pak v Účet → Notifikace.</p>`}
          ${push === 'unsupported' && html`<p class="hint">${needsInstall
            ? 'Na iPhonu fungují notifikace jen v aplikaci přidané na plochu: v Safari klepni na Sdílet → Přidat na plochu a otevři Vyrovnáno odtamtud.'
            : 'Tento prohlížeč notifikace nepodporuje. Zapnout je můžeš na telefonu.'}</p>`}
          ${push !== 'on' && html`<p class="hint">Nemusíš hned. Zapneš je kdykoli později.</p>`}
        </section>
        <section class="tour-slide">
          <div class="tour-art">
            <div class="tour-card"><span class="avatar">🔒</span><span class="grow"><strong>Soukromé skupiny</strong><small>vidí je jen lidé, které pozveš</small></span></div>
            <div class="tour-card"><span class="avatar">📱</span><span class="grow"><strong>Dvoufázové ověření</strong><small>k heslu ještě kód z telefonu</small></span></div>
            <div class="tour-card"><span class="avatar">💾</span><span class="grow"><strong>Automatické zálohy</strong><small>každou hodinu, nic se neztratí</small></span></div>
          </div>
          <h2>5. Máš to v bezpečí</h2>
          <p>Jde o peníze, tak účet zamkni pořádně. Dvoufázové ověření zapneš v Účet → Účet a zabezpečení.</p>
          <button class="btn primary wide tour-cta" onClick=${() => onDone(canGroup ? 'group' : '')}>${canGroup ? 'Vytvořit první skupinu' : 'Hotovo, jdeme na to'}${hx()}</button>
          ${!demo && html`<button class="btn link wide" onClick=${() => onDone('security')}>Zapnout dvoufázové ověření</button>`}
        </section>
      </div>
      <div class="tour-nav">
        <button class="btn small" disabled=${i === 0} onClick=${() => go(i - 1)} aria-label="Zpět">‹</button>
        <div class="tour-dots" aria-hidden="true">${Array.from({ length: N }, (_, n) => html`<i class=${n === i ? 'on' : ''} onClick=${() => go(n)}></i>`)}</div>
        <button class="btn small primary" disabled=${last} onClick=${() => go(i + 1)} aria-label="Další">›</button>
      </div>
    </div>`;
}

// Okno „Co je nového“: na každém zařízení se ukáže jednou. Při další velké novince stačí změnit označení verze.
const NEWS_KEY = 'vyrovnano.news';
// Pravidlo: označení verze se NEMĚNÍ při každé drobnosti. Mění se nejvýš jednou měsíčně, a jen když se od minula
// nasbíralo aspoň pět novinek, které uživatel uvidí. Do té doby je sem jen připisujeme:
// Do okna patří jen novinky s přínosem pro uživatele, ne drobnosti (přejmenování tlačítka apod.).
// Od posledního okna přibylo: návod pro nováčky, haptická odezva, vlastní kategorie skupin s klíčovými slovy,
// nabídka častých názvů při zápisu, potvrzení před zahozením rozpracovaného.
const NEWS_VERSION = '2026-11-automatizace';
function NewsSheet({ onSettings, onDone }) {
  return html`
    <div class="form push-ask news">
      <div class="big" aria-hidden="true">🎉</div>
      <h3>Hurá, je tu nová verze</h3>
      <p>Vyrovnáno teď spoustu věcí hlídá za tebe.</p>
      <ul>
        <li><span>📅</span><span><strong>Měsíční přehled dluhů</strong> v den, který si zvolíš, třeba po výplatě</span></li>
        <li><span>⏰</span><span><strong>Upomínka na starý dluh</strong>, když visí déle než 30 dní</span></li>
        <li><span>🔁</span><span><strong>Pravidelné výdaje</strong>: nájem nebo Netflix se zapíšou samy</span></li>
        <li><span>🏁</span><span><strong>Konec akce</strong>: den po dovolené přijde všem vyúčtování</span></li>
        <li><span>💸</span><span><strong>Vyrovnání po částech</strong> přes QR, převod nebo hotově</span></li>
      </ul>
      <p class="hint">Co ti má chodit a kdy, si nastavíš podle sebe. Všechno jde kdykoli vypnout.</p>
      <button class="btn primary wide" onClick=${onSettings}>Nastavit notifikace</button>
      <button class="btn link wide" onClick=${onDone}>Díky, teď ne</button>
    </div>`;
}
function PushAsk({ onDone }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function on() {
    setBusy(true);
    setMsg('');
    try {
      await enablePush(savePushSub);
      onDone();
    } catch {
      setMsg(Notification.permission === 'denied'
        ? 'Notifikace jsi teď nepovolil(a). Kdykoli později je zapneš v nastavení telefonu a pak tady v Účet → Notifikace.'
        : 'Notifikace se nepodařilo zapnout. Zkus to prosím později v Účet → Notifikace.');
      setBusy(false);
    }
  }
  return html`
    <div class="form push-ask">
      <div class="big" aria-hidden="true">🔔</div>
      <h3>Chceš dostávat notifikace?</h3>
      <p>Doporučujeme je zapnout. Hned se dozvíš, když:</p>
      <ul>
        <li>🧾 někdo přidá výdaj, na kterém se podílíš</li>
        <li>✅ ti někdo vyrovná dluh nebo pošle splátku</li>
        <li>👋 se do skupiny někdo připojí</li>
      </ul>
      <p class="hint">Chodí jen to, co se týká tebe. Kdykoli je vypneš nebo upravíš v Účet → Notifikace.</p>
      ${msg && html`<p class="notice" role="status">${msg}</p>`}
      <button class="btn primary wide" disabled=${busy} onClick=${on}>${busy ? 'Moment…' : 'Zapnout notifikace'}${hx()}</button>
      <button class="btn link wide" onClick=${onDone}>Teď ne</button>
    </div>`;
}

// Zapnutí a vypnutí notifikací na tomto zařízení.
function PushSettings({ focus }) {
  const box = useRef();
  // Po příchodu z okna „Co je nového“ sjedeme rovnou sem.
  useEffect(() => { if (focus) setTimeout(() => box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350); }, []);
  const [state, setState] = useState('loading'); // loading | unsupported | denied | on | off
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // Co má chodit: platí pro účet (všechna jeho zařízení) a filtruje to server.
  const [prefs, setPrefs] = useState({ scope: 'mine', types: {}, day: 1 });
  useEffect(() => { pushState().then(setState).catch(() => setState('unsupported')); }, []);
  useEffect(() => {
    getNotifyPrefs().then((p) => setPrefs({ scope: p?.scope === 'all' ? 'all' : 'mine', types: p?.types || {}, day: Number.isInteger(p?.day) && p.day >= 1 && p.day <= 28 ? p.day : 1 })).catch(() => {});
  }, []);
  const change = (next) => { setPrefs(next); setNotifyPrefs(next).catch(() => setMsg('Volbu se nepodařilo uložit. Zkus to prosím znovu.')); };
  const KINDS = [['entry', 'Nové a upravené výdaje'], ['deleted', 'Smazané záznamy'], ['paid', 'Úhrady a převody dluhů'], ['joined', 'Noví členové skupiny'], ['reminder', 'Měsíční přehled dluhů'], ['overdue', 'Upomínka na starý dluh (po 30 dnech)'], ['ended', 'Vyúčtování po konci akce']];
  async function toggle() {
    setBusy(true);
    setMsg('');
    try {
      if (state === 'on') await disablePush(deletePushSub);
      else await enablePush(savePushSub);
      setState(await pushState());
    } catch (e) {
      setMsg(Notification.permission === 'denied'
        ? 'Notifikace jsou pro tuhle aplikaci zakázané v nastavení telefonu.'
        : 'Notifikace se nepodařilo zapnout. Zkus to prosím znovu.');
      setState(await pushState().catch(() => 'off'));
    }
    setBusy(false);
  }
  const needsInstall = state === 'unsupported' && isIos() && !isStandalone();
  return html`
    <section class="card set-card" ref=${box}>
      <h3>Notifikace</h3>
      ${state === 'unsupported'
        ? html`<p class="hint">${needsInstall
            ? 'Na iPhonu fungují notifikace jen v aplikaci přidané na plochu. V Safari klepni na Sdílet → Přidat na plochu a otevři Vyrovnáno odtamtud.'
            : 'Tento prohlížeč notifikace nepodporuje.'}</p>`
        : html`
          <div class="row">
            <span class="grow">${state === 'on' ? 'Na tomto zařízení zapnuté' : state === 'denied' ? 'Zakázané v nastavení zařízení' : 'Na tomto zařízení vypnuté'}</span>
            <button class=${'btn small' + (state === 'on' ? '' : ' primary')} disabled=${busy || state === 'loading' || state === 'denied'} onClick=${toggle}>
              ${busy ? 'Moment…' : state === 'on' ? 'Vypnout' : 'Zapnout'}${hx()}
            </button>
          </div>
          <p class="hint">${msg || 'Dostaneš zprávu, když někdo ve tvé skupině přidá, upraví nebo smaže výdaj, uhradí dluh nebo se připojí. Vlastní změny ti nechodí. Jednou měsíčně ti navíc přijde přehled, komu dlužíš a kdo dluží tobě.'}</p>
          <div class="field">
            <span>Co mi má chodit</span>
            <${Seg} value=${prefs.scope} onChange=${(scope) => change({ ...prefs, scope })}
              options=${[['mine', 'Jen co se mě týká'], ['all', 'Všechno ve skupinách']]} />
          </div>
          <p class="hint">${prefs.scope === 'mine'
            ? 'Přijde ti jen to, kde figuruješ: výdaj, který platíš nebo se na něm podílíš, a úhrady, kde jsi plátce nebo příjemce.'
            : 'Přijde ti každá změna ve tvých skupinách, i mezi ostatními členy.'}</p>
          <div class="checks">
            ${KINDS.map(([id, label]) => html`
              <label class="check">
                <input type="checkbox" checked=${prefs.types[id] !== false}
                  onChange=${(e) => change({ ...prefs, types: { ...prefs.types, [id]: e.target.checked } })} />
                <span>${label}</span>
              </label>`)}
          </div>
          ${prefs.types.reminder !== false && html`
            <div class="field">
              <span>Den měsíčního přehledu</span>
              <${Select} label="Den měsíčního přehledu" value=${String(prefs.day)} onChange=${(d) => change({ ...prefs, day: Number(d) })}
                options=${Array.from({ length: 28 }, (_, i) => [String(i + 1), `${i + 1}. den v měsíci`])} />
              <small class="muted">Nastav si ho třeba na den po výplatě. Přijde dopoledne.</small>
            </div>`}
          ${state === 'on' && html`<button class="btn wide" disabled=${busy} onClick=${async () => {
            setBusy(true);
            try {
              const r = await testPush();
              setMsg(r.sent > 0 ? 'Zkušební notifikace odeslána. Měla by dorazit během pár vteřin.'
                : `Zkušební notifikaci se nepodařilo doručit${r.failed ? ` (chyba ${r.failed})` : ''}.`);
            } catch { setMsg('Zkušební notifikaci se nepodařilo odeslat.'); }
            setBusy(false);
          }}>Poslat zkušební notifikaci</button>`}`}
    </section>
  `;
}

function ProfileSheet({ focus, profile, user, admin, groupCount, onSave, onLogout, onDeleteAccount, onImport, onExportAll, onTour }) {
  const secRef = useRef();
  useEffect(() => { if (focus === 'security') setTimeout(() => secRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350); }, []);
  const [name, setName] = useState(profile.name);
  const [avatar, setAvatar] = useState(profile.avatar);
  const [iban, setIban] = useState(profile.iban || '');
  const [currency, setCurrency] = useState(profile.currency || 'CZK');
  const ibanBad = !!iban.trim() && !toIban(iban);
  const dirty = name.trim() !== profile.name || avatar !== profile.avatar || iban.trim() !== (profile.iban || '')
    || currency !== (profile.currency || 'CZK');
  const pick = async () => { const a = await pickImage(); if (a) setAvatar(a); };
  return html`
    <div class="form settings">
      <div class="profile-head">
        <button class="ava-btn" onClick=${pick} aria-label="Změnit fotku">
          <${Avatar} m=${{ id: 'me', name: name || '🙂', avatar }} size=${84} />
        </button>
        <div class="grow">
          <strong class="profile-name">${name.trim() || 'Bez jména'}</strong>
          ${user && html`<small class="muted">${user.email}</small>`}
          <div class="row profile-photo-actions">
            <button class="btn small" onClick=${pick}>${avatar ? 'Změnit fotku' : 'Přidat fotku'}</button>
            ${avatar && html`<button class="btn small danger" onClick=${() => setAvatar(undefined)}>Odebrat</button>`}
          </div>
        </div>
      </div>

      <section class="card set-card">
        <h3>Osobní údaje</h3>
        <label class="field">
          <span>Jméno</span>
          <input value=${name} maxlength="60" placeholder="Jak ti říkají" onInput=${(e) => setName(e.target.value)} />
        </label>
        <p class="hint">Jméno a fotku uvidí jen lidé ve tvých skupinách. Fotka se zmenší a uloží bez údajů o poloze.</p>
      </section>

      <section class="card set-card">
        <h3>Platební údaje</h3>
        <label class="field">
          <span>Číslo účtu</span>
          <input value=${iban} maxlength="50" inputmode="text" autocomplete="off" placeholder="např. 123456789/0800 nebo IBAN"
            onInput=${(e) => setIban(e.target.value)} />
        </label>
        ${ibanBad
          ? html`<p class="hint neg">Tohle nevypadá jako číslo účtu. Zadej ho ve tvaru 123456789/0800 nebo jako IBAN.</p>`
          : html`<p class="hint">Použije se pro QR platby ve všech tvých skupinách: kdo ti dluží, naskenuje kód a částka i účet se vyplní samy.${
              iban.trim() ? ` IBAN: ${toIban(iban)}` : ''}</p>`}
      </section>

      <section class="card set-card">
        <h3>Předvolby</h3>
        <div class="field">
          <span>Výchozí měna nových skupin</span>
          <${Select} label="Výchozí měna" value=${currency} onChange=${setCurrency} options=${CURRENCIES.map((c) => [c, c])} />
        </div>
      </section>

      ${user && html`<${PushSettings} focus=${focus === 'push'} />`}

      <button class="btn primary wide" disabled=${!dirty || ibanBad}
        onClick=${() => onSave({ name: name.trim(), avatar, iban: iban.trim(), currency })}>
        ${dirty ? 'Uložit změny' : 'Vše uloženo'}
      </button>

      ${user && html`
        <section class="card set-card" ref=${secRef}>
          <h3>Účet a zabezpečení</h3>
          <dl class="facts">
            <dt>E-mail</dt><dd>${user.email}</dd>
            <dt>Přihlášení</dt><dd>${user.provider === 'google' ? 'přes Google' : 'e-mailem a heslem'}</dd>
            <dt>Skupiny</dt><dd>${groupCount}</dd>
            ${admin && html`<dt>Role</dt><dd>správce aplikace</dd>`}
          </dl>
          <${MfaSettings} />
          ${user.provider === 'email' && html`<${PasswordForm} />`}
        </section>`}

      <section class="card set-card">
        <h3>Data</h3>
        <button class="btn wide" onClick=${onExportAll}>Stáhnout všechny moje skupiny</button>
        ${onTour && html`<button class="btn wide" onClick=${onTour}>Pustit si návod znovu</button>`}
        <p class="hint">Soubor se zálohou všech skupin, výdajů a členů. Ulož si ho tam, kam nemá přístup nikdo cizí.</p>
        <button class="btn wide" onClick=${onImport}>Importovat skupinu ze Settle Up</button>
      </section>

      <p class="hint center app-version">Verze ${APP_VERSION}</p>
      ${user && html`
        <section class="card set-card">
          <h3>Odhlášení</h3>
          <p class="hint">Jsi přihlášen jako ${user.email}. Po odhlášení se můžeš přihlásit k jinému účtu. Tvoje skupiny zůstanou uložené a po dalším přihlášení je tu zase najdeš.</p>
          <button class="btn primary wide" onClick=${onLogout}>Odhlásit se</button>
        </section>
        <section class="card set-card">
          <h3>Smazání účtu</h3>
          <p class="hint">Skupiny, kde jsi jediný, zmizí. Ve sdílených skupinách zůstanou tvoje výdaje ostatním. Nejde to vrátit.</p>
          <button class="btn danger wide" onClick=${onDeleteAccount}>Smazat účet</button>
        </section>`}
    </div>
  `;
}

function AuthScreen({ notice }) {
  const [mode, setMode] = useState('in');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState(notice || (stashedJoin()
    ? 'Máš otevřenou pozvánku do skupiny. Přihlas se nebo si vytvoř účet a skupina se ti načte sama.' : ''));
  const [busy, setBusy] = useState(false);

  async function submit(ev) {
    ev.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const mail = email.trim().toLowerCase();
      if (mode === 'in') await signIn(mail, pw);
      else if (mode === 'up') {
        if ((await signUp(mail, pw)) === 'confirm') {
          setMsg('Hotovo. Poslali jsme ti e-mail s potvrzovacím odkazem; po kliknutí na něj se přihlásíš.');
          setPw('');
        }
      } else {
        await sendPasswordReset(mail);
        setMsg('Pokud u nás účet s tímto e-mailem existuje, poslali jsme na něj odkaz pro nastavení nového hesla.');
      }
    } catch (e) {
      setMsg(e.message);
    }
    setBusy(false);
  }

  return html`
    <div class="app auth">
      <header class="top">
        <h1 class="brand"><${Logo} /></h1>
      </header>
      <main>
        ${mode !== 'forgot' && html`<${Seg} value=${mode} onChange=${(m) => { setMode(m); setMsg(''); }} options=${[['in', 'Přihlášení'], ['up', 'Nový účet']]} />`}
        ${mode === 'forgot' && html`<p>Zadej e-mail svého účtu a pošleme ti odkaz pro nastavení nového hesla.</p>`}
        <form class="form" onSubmit=${submit}>
          <label class="field">
            <span>E-mail</span>
            <input type="email" name="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck=${false}
              autocomplete="username" required maxlength="254" value=${email} onInput=${(e) => setEmail(e.target.value)} />
          </label>
          ${mode !== 'forgot' && html`
            <label class="field">
              <span>Heslo${mode === 'up' ? ` (aspoň ${MIN_PASSWORD} znaků)` : ''}</span>
              <input type="password" name="password" required minlength=${mode === 'up' ? MIN_PASSWORD : 1} maxlength="72"
                autocomplete=${mode === 'up' ? 'new-password' : 'current-password'} value=${pw} onInput=${(e) => setPw(e.target.value)} />
            </label>`}
          ${msg && html`<p class="notice" role="status">${msg}</p>`}
          <button class="btn primary wide" disabled=${busy}>
            ${busy ? 'Moment…' : mode === 'in' ? 'Přihlásit se' : mode === 'up' ? 'Vytvořit účet' : 'Poslat odkaz'}
          </button>
        </form>
        ${mode === 'in' && html`<button class="btn link wide" onClick=${() => { setMode('forgot'); setMsg(''); }}>Zapomenuté heslo</button>`}
        ${mode === 'forgot' && html`<button class="btn wide" onClick=${() => { setMode('in'); setMsg(''); }}>Zpět na přihlášení</button>`}
        ${GOOGLE_LOGIN && mode !== 'forgot' && html`
          <div class="divider">nebo</div>
          <button class="btn wide" onClick=${signInWithGoogle}>Pokračovat přes Google</button>
        `}
        <p class="hint center">Tvoje skupiny vidí jen lidé, které do nich pozveš. <a href="privacy.html">Zásady ochrany soukromí</a></p>
      </main>
    </div>
  `;
}

/* ---------- Aplikace ---------- */

export { downloadFile, BackupSheet, PasswordForm, MfaScreen, PUSH_ASKED, TOUR_KEY, Tour, NEWS_KEY, NEWS_VERSION, NewsSheet, PushAsk, ProfileSheet, AuthScreen };
