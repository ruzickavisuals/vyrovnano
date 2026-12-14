// Formulář záznamu (výdaj, příjem, platba): účtenky a vysunutí klávesnice na telefonu.
import { options, html, useState, useEffect, useMemo, useRef } from '../vendor/preact-htm.js';
import { cat, catOf, guessCategory, learnedCategory, customCategory, groupCats, catHidden, titleStarts, CURRENCIES, uid, today, fmt, parseAmount, hasOp, allocate, shares, dateLabel, nextDue } from '../logic.js';
import { syncEnabled, RECEIPT_MAX, uploadReceipt, receiptBlob, deleteReceipts } from '../sync.js';
import { getSession } from '../auth.js';
import { Icon, hx, haptic, Seg, useDraft, Select, DateField, amountText, onAmountBlur, CalcKeys, onAmount, Avatar } from './base.js';
import { EntryStamp } from './pay.js';

/* ---------- Účtenky a faktury u platby ---------- */
// Jde to jen u skupin uložených na serveru (soubory vidí jen členové skupiny), ne v ukázce bez účtu.
const receiptsOn = (group) => syncEnabled && !!getSession() && /^[0-9a-f-]{36}$/.test(group?.id || '');
const sizeText = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' kB');
// Náhled jedné účtenky: obrázek se stáhne až ve chvíli, kdy je vidět, a drží se v paměti po dobu běhu aplikace.
function useReceipt(f, skip) {
  const [st, setSt] = useState({ url: '', err: '' });
  useEffect(() => {
    let url = '', dead = false;
    if (skip) return undefined;
    setSt({ url: '', err: '' });
    receiptBlob(f).then((b) => { if (dead) return; url = URL.createObjectURL(b); setSt({ url, err: '' }); })
      .catch((e) => { if (!dead) setSt({ url: '', err: e.message || 'Nejde načíst' }); });
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [f.p]);
  return st;
}
async function shareReceipt(f, title) {
  const blob = await receiptBlob(f);
  const name = `${(title || 'uctenka').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 40) || 'uctenka'}.${f.p.split('.').pop()}`;
  const file = new File([blob], name, { type: f.t });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch {}
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function ReceiptThumb({ f, onOpen, onRemove }) {
  const pdf = f.t === 'application/pdf';
  const { url, err } = useReceipt(f, pdf);
  return html`
    <div class="rc-thumb">
      <button type="button" class="rc-open" onClick=${onOpen} aria-label=${pdf ? 'Otevřít PDF' : 'Zobrazit účtenku'}>
        ${pdf ? html`<span class="rc-pdf">PDF<small>${sizeText(f.s)}</small></span>`
          : url ? html`<img src=${url} alt="" />` : html`<span class="rc-wait">${err ? '⚠️' : '…'}</span>`}
      </button>
      ${onRemove && html`<button type="button" class="rc-x" onClick=${onRemove} aria-label="Odebrat">✕</button>`}
    </div>`;
}
// Prohlížeč přes celou obrazovku: klepnutím se účtenka zvětší a dá se v ní posouvat.
function ReceiptViewer({ f, title, onClose }) {
  const { url, err } = useReceipt(f);
  const [zoom, setZoom] = useState(false);
  // Spodní lišta by účtenku překrývala, po dobu prohlížení ji schováme.
  useEffect(() => { document.body.classList.add('rc-on'); return () => document.body.classList.remove('rc-on'); }, []);
  return html`
    <div class="rc-view" role="dialog" aria-label="Účtenka">
      <div class="rc-bar">
        <button type="button" class="btn small" onClick=${() => shareReceipt(f, title)}>Sdílet / uložit</button>
        <button type="button" class="icon-btn" onClick=${onClose} aria-label="Zavřít"><${Icon} name="close" size=${18} /></button>
      </div>
      <div class=${'rc-stage' + (zoom ? ' zoom' : '')} onClick=${() => url && setZoom(!zoom)}>
        ${url ? html`<img src=${url} alt="Účtenka" />` : html`<p class="hint center">${err || 'Načítám…'}</p>`}
      </div>
      ${url && html`<p class="rc-tip">${zoom ? 'Klepnutím zmenšíš' : 'Klepnutím zvětšíš'}</p>`}
    </div>`;
}
function Receipts({ group, title, files, onChange, fresh }) {
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState('');
  const [view, setView] = useState(null);
  const open = (f) => (f.t === 'application/pdf' ? shareReceipt(f, title).catch((e) => setErr(e.message)) : setView(f));
  async function pick(ev) {
    const list = [...(ev.target.files || [])].slice(0, RECEIPT_MAX - files.length);
    ev.target.value = '';
    if (!list.length) return;
    setErr('');
    setBusy(list.length);
    let now = files;
    for (const file of list) {
      try {
        const f = await uploadReceipt(group.id, file);
        fresh.current.add(f.p);
        now = [...now, f];
        onChange(now);
      } catch (e) {
        setErr(navigator.onLine === false ? 'Bez připojení účtenku nejde nahrát.' : e.message || 'Nahrání se nepovedlo.');
      }
      setBusy((n) => n - 1);
    }
  }
  function remove(f) {
    onChange(files.filter((x) => x.p !== f.p));
    // Soubor nahraný teprve teď (platba ještě není uložená) můžeme smazat hned; dříve uložený až po uložení platby.
    if (fresh.current.has(f.p)) { fresh.current.delete(f.p); deleteReceipts([f]); }
  }
  return html`
    <div class="field">
      <span>Účtenka nebo faktura</span>
      <div class="rc-row">
        ${files.map((f) => html`<${ReceiptThumb} key=${f.p} f=${f} onOpen=${() => open(f)} onRemove=${() => remove(f)} />`)}
        ${busy > 0 && html`<div class="rc-thumb"><span class="rc-wait spin">⏳</span></div>`}
        ${files.length + busy < RECEIPT_MAX && html`
          <label class=${'rc-add' + (files.length ? ' compact' : '')}>
            <input type="file" accept="image/*,application/pdf" multiple onChange=${pick} />
            <span class="rc-ico">📎</span>
            <span>${files.length ? 'Další' : 'Vyfotit nebo vybrat'}</span>
          </label>`}
      </div>
      ${err && html`<small class="rc-err">${err}</small>`}
      ${!files.length && !err && html`<small class="muted">Fotka se sama zmenší. Uvidí ji jen členové skupiny.</small>`}
      ${view && html`<${ReceiptViewer} f=${view} title=${title} onClose=${() => setView(null)} />`}
    </div>`;
}


// iPhone otevře klávesnici jen přímo při klepnutí. Formulář se ale vykreslí až o chvilku později,
// proto se při klepnutí na + zaměří neviditelné číselné pole a formulář si pak kurzor převezme do částky.
let primer = null;
// Klávesnice na telefonu překryje spodek okna. Připnuté tlačítko formuláře proto podle skutečné polohy
// posuneme těsně nad ni (proměnná --pin); bez klávesnice platí výchozí místo nad spodní lištou.
if (window.visualViewport) {
  const vv = window.visualViewport;
  let full = 0, wide = 0;
  const place = () => {
    if (vv.width !== wide) { wide = vv.width; full = 0; }
    full = Math.max(full, vv.height, document.documentElement.clientHeight);
    const root = document.documentElement.style;
    const pin = document.querySelector('.sheet .form-pin');
    if (full - vv.height - vv.offsetTop < 80 || !pin) return root.removeProperty('--pin');
    const now = parseFloat(getComputedStyle(pin).bottom) || 0;
    const want = vv.offsetTop + vv.height - 8; // spodní hrana tlačítka kousek nad klávesnicí
    root.setProperty('--pin', Math.max(-10, Math.round(now + pin.getBoundingClientRect().bottom - want)) + 'px');
  };
  const kb = () => { place(); requestAnimationFrame(place); setTimeout(place, 350); };
  vv.addEventListener('resize', kb);
  vv.addEventListener('scroll', kb);
  document.addEventListener('focusin', kb);
}
function primeKeyboard() {
  dropPrimer();
  const el = document.createElement('input');
  el.setAttribute('inputmode', 'decimal');
  el.setAttribute('aria-hidden', 'true');
  el.tabIndex = -1;
  el.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;pointer-events:none';
  document.body.appendChild(el);
  primer = el;
  try { el.focus({ preventScroll: true }); } catch { el.focus(); }
  setTimeout(dropPrimer, 1500); // kdyby se formulář neotevřel, pole nezůstane viset
}
// Spolehlivější cesta: formulář se vykreslí hned při klepnutí (ne až o okamžik později) a částka se zaměří
// ještě v rámci toho klepnutí. Jen tak iPhone klávesnici opravdu vysune. Neviditelné pole výše zůstává jako pojistka.
function openWithKeyboard(open) {
  // Okno s formulářem tentokrát nevyjíždí zpoza okraje obrazovky: pole, které iPhone v tu chvíli nevidí, klávesnici nevysune.
  const prev = options.debounceRendering;
  options.debounceRendering = (run) => run();
  try { open(); } finally { options.debounceRendering = prev; }
  const el = document.querySelector('.sheet input.amount') || document.querySelector('input.amount');
  // Vlastní animace se oknu přidělí napořád. Dřív se po chvilce odebírala, tím se animace spustila podruhé
  // (tentokrát zpoza okraje) a okno viditelně skočilo dvakrát.
  const sheetEl = el && el.closest('.sheet');
  if (sheetEl) sheetEl.classList.add('kb');
  if (el) { try { el.focus({ preventScroll: true }); } catch { el.focus(); } }
  // Na iPhonu prst ve skutečnosti klepne na neviditelný přepínač pro odezvu (hx). Ten si hned po našem klepnutí
  // vezme kurzor pro sebe, a klávesnice proto nevyjela. Jeho vlastní klepnutí přijde vzápětí, ještě v rámci
  // stejného dotyku, takže v něm kurzor vrátíme do částky.
  if (el) {
    const again = () => { if (document.activeElement !== el && el.isConnected) { try { el.focus({ preventScroll: true }); } catch { el.focus(); } } };
    document.addEventListener('click', again, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', again, true), 0);
  }
  if (document.activeElement !== el) primeKeyboard();
}
function dropPrimer() { if (primer) { primer.remove(); primer = null; } }

function EntryForm({ group, entry, repeat, onSave, onDelete }) {
  const amountRef = useRef(null);
  // Nový záznam: kurzor rovnou v částce, ať se nemusí klepat do pole.
  useEffect(() => {
    if (!entry && amountRef.current) { try { amountRef.current.focus({ preventScroll: true }); } catch { amountRef.current.focus(); } }
    dropPrimer();
  }, []);
  const [touch, clearDraft] = useDraft();
  // Opakování jde nastavit jen u nového záznamu: '' = jednorázově, jinak každý týden / měsíc.
  const [every, setEvery] = useState(repeat || '');
  // Neaktivní členy nabízíme jen u starých záznamů, ve kterých figurují.
  const members = group.members.filter((m) => !m.inactive || (entry && (entry.paidBy === m.id || m.id in entry.parts)));
  const init = entry || {
    kind: 'expense', title: '', amount: 0, currency: group.currency, rate: 1,
    paidBy: group.me, mode: 'equal', category: 'other', date: today(),
    parts: Object.fromEntries(members.map((m) => [m.id, 1])),
  };
  const [kind, setKind] = useState(init.kind);
  const [title, setTitle] = useState(init.title);
  const [amountStr, setAmountStr] = useState(init.amount ? amountText(init.amount) : '');
  const [currency, setCurrency] = useState(init.currency);
  const [rateStr, setRateStr] = useState(String(init.rate).replace('.', ','));
  const [rateNote, setRateNote] = useState('');
  const [paidBy, setPaidBy] = useState(init.paidBy);
  const [category, setCategory] = useState(entry ? catOf(entry) : init.category);
  const [catTouched, setCatTouched] = useState(!!entry);
  const [date, setDate] = useState(init.date);
  const [files, setFiles] = useState(init.files || []);
  const freshFiles = useRef(new Set()); // nahrané v tomhle otevření formuláře
  const [mode, setMode] = useState(init.mode);
  const [parts, setParts] = useState(() =>
    Object.fromEntries(members.map((m) => {
      const v = init.kind !== 'transfer' ? init.parts[m.id] || 0 : 1;
      return [m.id, init.mode === 'exact' ? (v ? amountText(v) : '') : v];
    })));
  const [to, setTo] = useState(
    init.kind === 'transfer' ? Object.keys(init.parts)[0] : members.find((m) => m.id !== init.paidBy)?.id);

  // Nabídka často používaných začátků názvu: ukáže se po klepnutí do pole, dokud v názvu není pomlčka.
  const titleRef = useRef();
  const [titleFocus, setTitleFocus] = useState(false);
  const blurT = useRef(0);
  const starts = useMemo(() => titleStarts(group), [group]);
  const typed = title.trim().toLowerCase();
  const sugg = /\s[-–—]/.test(title) ? [] : starts.filter((s) => !typed || (s.label.toLowerCase().startsWith(typed) && s.label.toLowerCase() !== typed));
  // Kategorie se nastaví sama podle názvu, dokud ji uživatel nevybere ručně. Nejdřív klíčová slova skupiny,
  // pak kam podobný záznam zařadila tahle skupina dřív, a teprve pak obecná klíčová slova.
  function typeTitle(v) {
    // Napsaný začátek, který skupina zná („záloha“ + mezera), se sám doplní na „Záloha - “.
    if (v.length > title.length && /\S\s$/.test(v) && !/[-–—]/.test(v)) {
      const hit = starts.find((s) => s.label.toLowerCase() === v.trim().toLowerCase());
      if (hit) { v = hit.label + ' - '; if (hit.id && !catTouched) { setTitle(v); setCategory(hit.id); return; } }
    }
    setTitle(v);
    const g = customCategory(group, v) || learnedCategory(group.entries, v) || guessCategory(v);
    if (!catTouched) setCategory(catHidden(group, g) ? 'other' : g); // co nepoznáme (nebo skupina skryla), jde do Ostatní
  }
  const amount = parseAmount(amountStr);
  const rate = currency === group.currency ? 1 : parseFloat(rateStr.replace(',', '.')) || 0;
  const foreign = currency !== group.currency;

  async function pickCurrency(c) {
    setCurrency(c);
    if (c === group.currency) return;
    setRateNote('Načítám aktuální kurz…');
    try {
      const r = await fetch(`https://api.frankfurter.dev/v1/latest?base=${c}&symbols=${group.currency}`);
      const j = await r.json();
      const v = j.rates[group.currency];
      setRateStr(String(v).replace('.', ','));
      setRateNote(`Kurz ECB z ${j.date}, můžeš ho přepsat.`);
    } catch {
      setRateNote('Kurz se nepodařilo načíst, zadej ho ručně.');
    }
  }

  // Přesné částky se dělí jen mezi lidi vybrané v „Rovným dílem“ (nebo s nenulovým podílem), ne mezi celou skupinu.
  // Komu částku nenapíšu ručně, tomu se dopočítává: zbytek do celkové částky se rozdělí rovným dílem mezi všechny,
  // kdo ji ručně zadanou nemají. Součet tak sedí na celkovou částku, dokud zbývá aspoň jeden nedopsaný člověk.
  const [picked, setPicked] = useState(() => {
    const ids = members.filter((m) => init.kind !== 'transfer' && (init.parts[m.id] || 0) > 0).map((m) => m.id);
    return ids.length ? ids : members.map((m) => m.id);
  });
  // Ručně zadané částky (u uložené platby s přesnými částkami všechny).
  const [typedIds, setTypedIds] = useState(() => (init.mode === 'exact' ? picked : []));
  // Každý způsob dělení si pamatuje své hodnoty, takže přepínání tam a zpátky nic nevynuluje.
  const stash = useRef({});
  function changeMode(m) {
    if (m === mode) return;
    stash.current[mode] = parts;
    // Kdo se na platbě podílí právě teď: zaškrtnutí / nenulové podíly, v přesných částkách ti vybraní.
    let now = mode === 'exact' ? picked : members.filter((x) => Number(parts[x.id]) > 0).map((x) => x.id);
    if (!now.length) now = members.map((x) => x.id);
    const old = stash.current[m] || {};
    setPicked(now);
    setMode(m);
    if (m === 'exact') {
      const keep = typedIds.filter((id) => now.includes(id) && old[id]);
      setTypedIds(keep);
      setParts(Object.fromEntries(members.map((x) => [x.id, keep.includes(x.id) ? old[x.id] : ''])));
    } else if (m === 'shares') {
      setParts(Object.fromEntries(members.map((x) => [x.id, now.includes(x.id) ? (Number(old[x.id]) > 0 ? old[x.id] : 1) : 0])));
    } else {
      setParts(Object.fromEntries(members.map((x) => [x.id, now.includes(x.id) ? 1 : 0])));
    }
  }
  const setPart = (id, v) => setParts((p) => ({ ...p, [id]: v }));
  // Zápis do pole = ručně zadaná částka; vymazané pole se zase začne dopočítávat.
  const typeExact = (id, v) => {
    setPart(id, v);
    setTypedIds((t) => (v ? (t.includes(id) ? t : [...t, id]) : t.filter((x) => x !== id)));
  };

  const amountNow = parseAmount(amountStr);
  const typedNow = picked.filter((id) => typedIds.includes(id));
  const autoIds = picked.filter((id) => !typedIds.includes(id));
  const typedSum = typedNow.reduce((a, id) => a + parseAmount(parts[id]), 0);
  const autoShare = allocate(Math.max(0, amountNow - typedSum), Object.fromEntries(autoIds.map((id) => [id, 1])), paidBy);
  const weights = Object.fromEntries(
    members.map((m) => [m.id, mode === 'exact'
      ? (!picked.includes(m.id) ? 0 : autoIds.includes(m.id) ? autoShare[m.id] || 0 : parseAmount(parts[m.id]))
      : Number(parts[m.id]) || 0]));
  const preview = allocate(amount, weights, paidBy);
  const exactSum = Object.values(weights).reduce((a, b) => a + b, 0);
  const exactLeft = amount - exactSum;

  let error = '';
  if (!amount) error = 'Zadej částku';
  else if (foreign && !rate) error = 'Zadej kurz';
  else if (kind === 'transfer') { if (!to || to === paidBy) error = 'Vyber dva různé lidi'; }
  else if (!exactSum) error = 'Vyber, mezi koho se dělí';
  else if (mode === 'exact' && exactLeft) error = exactLeft > 0 ? `Zbývá rozdělit ${fmt(exactLeft, currency)}` : `Rozděleno o ${fmt(-exactLeft, currency)} víc`;

  function submit(ev) {
    ev.preventDefault();
    if (error) return;
    clearDraft();
    const common = { id: entry?.id || uid(), amount, currency, rate, paidBy, date, files: files.length ? files : undefined };
    // Účtenky, které byly u platby dřív a teď už nejsou, se z úložiště smažou.
    const gone = (entry?.files || []).filter((f) => !files.some((x) => x.p === f.p));
    if (gone.length) deleteReceipts(gone);
    if (kind === 'transfer') {
      onSave({ ...common, kind, title: 'Převod', mode: 'equal', category: 'other', parts: { [to]: 1 } }, every);
    } else {
      const clean = Object.fromEntries(Object.entries(weights).filter(([, v]) => v > 0));
      onSave({ ...common, kind, title: title.trim() || cat(category).n, mode, category, parts: clean }, every);
    }
  }

  return html`
    <form onSubmit=${submit} onInput=${touch} class="form">
      ${!entry && html`<${Seg} value=${kind} onChange=${setKind} options=${[['expense', 'Výdaj'], ['income', 'Příjem'], ['transfer', 'Převod']]} />`}

      <div class="amount-row">
        <input class="amount" ref=${amountRef} data-calc inputmode="decimal" placeholder="0" value=${amountStr} onInput=${onAmount(setAmountStr)} onBlur=${onAmountBlur} aria-label="Částka" />
        <div class="cur-pick"><${Select} label="Měna" value=${currency} onChange=${pickCurrency}
          options=${[...new Set([group.currency, ...CURRENCIES])].map((c) => [c, c])} /></div>
      </div>
      <div class="calc-row">
        <${CalcKeys} />
        ${hasOp(amountStr) && html`<span class="calc-out">${amount ? '= ' + fmt(amount, currency) : '…'}</span>`}
      </div>
      ${foreign && html`
        <label class="field">
          <span>Kurz: 1 ${currency} = ? ${group.currency}</span>
          <input inputmode="decimal" value=${rateStr} onInput=${(e) => setRateStr(e.target.value)} />
          <small class="muted">${rateNote}${amount && rate ? ` Celkem ${fmt(Math.round(amount * rate), group.currency)}.` : ''}</small>
        </label>
      `}

      ${kind !== 'transfer' && html`
        <label class="field">
          <span>Za co</span>
          <input ref=${titleRef} placeholder="např. Večeře" maxlength="120" value=${title}
            onFocus=${() => { clearTimeout(blurT.current); setTitleFocus(true); }}
            onBlur=${() => { blurT.current = setTimeout(() => setTitleFocus(false), 250); }}
            onInput=${(e) => typeTitle(e.target.value)} />
        </label>
        ${titleFocus && sugg.length > 0 && html`
          <div class="chips sugg" aria-label="Často používané názvy">
            ${sugg.map((s) => html`
              <button type="button" class="chip" onPointerDown=${(e) => e.preventDefault()} onMouseDown=${(e) => e.preventDefault()}
                onClick=${() => {
                  const t = s.label + ' - ';
                  typeTitle(t);
                  if (s.id && !catTouched) setCategory(s.id); // vybraná vlastní kategorie platí rovnou
                  haptic();
                  const el = titleRef.current;
                  if (el) { el.focus(); setTimeout(() => { try { el.setSelectionRange(t.length, t.length); } catch {} }, 0); }
                }}><span>${s.e}</span><span>${s.label}</span></button>`)}
          </div>`}
        <div class="chips">
          ${(() => { const list = groupCats(group); return list.some((c) => c.id === category) ? list : [...list, cat(category)]; })().map((c) => html`
            <button type="button" class=${'chip' + (c.id === category ? ' on' : '')} onClick=${() => { setCategory(c.id); setCatTouched(true); }}><span>${c.e}</span><span>${c.n}</span></button>
          `)}
        </div>
      `}

      <div class="two">
        <label class="field">
          <span>${kind === 'transfer' ? 'Kdo platí' : kind === 'income' ? 'Kdo peníze přijal' : 'Kdo platil'}</span>
          <${Select} label="Plátce" value=${paidBy} onChange=${setPaidBy}
            options=${members.map((m) => [m.id, html`<span class="opt"><${Avatar} m=${m} size=${22} />${m.name}</span>`])} />
        </label>
        ${kind === 'transfer'
          ? html`
            <label class="field">
              <span>Komu</span>
              <${Select} label="Příjemce" value=${to} onChange=${setTo}
                options=${members.map((m) => [m.id, html`<span class="opt"><${Avatar} m=${m} size=${22} />${m.name}</span>`])} />
            </label>`
          : html`
            <label class="field">
              <span>Kdy</span>
              <${DateField} value=${date} onChange=${setDate} />
            </label>`}
      </div>

      ${kind !== 'transfer' && html`
        <div class="field">
          <span>Jak rozdělit</span>
          <${Seg} value=${mode} onChange=${changeMode} options=${[['equal', 'Rovným dílem'], ['shares', 'Podíly'], ['exact', 'Přesné částky']]} />
        </div>
        <div class="card list split">
          ${members.filter((m) => mode !== 'exact' || picked.includes(m.id)).map((m) => html`
            <div class="item static">
              ${mode === 'equal' && html`
                <label class="check grow">
                  <input type="checkbox" checked=${!!parts[m.id]} onChange=${(e) => setPart(m.id, e.target.checked ? 1 : 0)} />
                  <span class="who"><${Avatar} m=${m} size=${26} />${m.name}</span>
                </label>`}
              ${mode === 'shares' && html`
                <span class="grow who"><${Avatar} m=${m} size=${26} />${m.name}</span>
                <span class="stepper">
                  <button type="button" onClick=${() => setPart(m.id, Math.max(0, (Number(parts[m.id]) || 0) - 1))}>−</button>
                  <b>${Number(parts[m.id]) || 0}×</b>
                  <button type="button" onClick=${() => setPart(m.id, (Number(parts[m.id]) || 0) + 1)}>+</button>
                </span>`}
              ${mode === 'exact' && html`
                <span class="grow who"><${Avatar} m=${m} size=${26} />${m.name}</span>
                <input class=${'mini' + (autoIds.includes(m.id) ? ' auto' : '')} data-calc inputmode="decimal"
                  placeholder=${autoIds.includes(m.id) && autoShare[m.id] ? amountText(autoShare[m.id]) : '0'}
                  value=${autoIds.includes(m.id) ? '' : parts[m.id]}
                  onInput=${onAmount((v) => typeExact(m.id, v))} onBlur=${onAmountBlur} />`}
              ${mode !== 'exact' && html`<span class="share muted">${preview[m.id] ? fmt(preview[m.id], currency) : '—'}</span>`}
            </div>
          `)}
          ${mode === 'exact' && picked.length < members.length && html`<div class="split-calc">
            <small class="muted">Jen vybraní v „Rovným dílem“ (${picked.length} z ${members.length})</small></div>`}
        </div>
      `}

      ${!entry && html`
        <div class="field">
          <span>Opakování</span>
          <${Seg} value=${every} onChange=${setEvery} options=${[['', 'Jednorázově'], ['week', 'Každý týden'], ['month', 'Každý měsíc']]} />
          ${every && html`<small class="muted">${every === 'week'
            ? `Zapíše se teď a pak sám každý týden (další ${dateLabel(nextDue(date, 'week'))}).`
            : `Zapíše se teď a pak sám každý měsíc vždy ${Number(date.slice(8))}. (další ${dateLabel(nextDue(date, 'month'))}).`} Zrušíš to v úpravě skupiny → Pravidelné výdaje.</small>`}
        </div>`}
      ${receiptsOn(group) && html`<${Receipts} group=${group} title=${title} files=${files} onChange=${(v) => { setFiles(v); touch(); }} fresh=${freshFiles} />`}
      ${entry && html`<${EntryStamp} group=${group} entry=${entry} />`}
      ${/* Připnuté tlačítko: drží se nad spodní lištou a nezávisí na rolování formuláře. */ ''}
      <div class="form-pin">
        <button class="btn primary wide" disabled=${!!error}>${error || (entry ? 'Uložit změny' : every ? 'Přidat a opakovat' : 'Přidat')}${hx()}</button>
      </div>
      ${entry && onDelete && html`<button type="button" class="btn danger wide" onClick=${onDelete}>Smazat</button>`}
    </form>
  `;
}

export { openWithKeyboard, EntryForm };
