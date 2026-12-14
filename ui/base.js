// Základní stavební kameny rozhraní: logo, ikony, animace a odezva, okna (Sheet), dialogy, výběry, pole pro částky, avatar, výběr emoji.
import { options, html, useState, useEffect, useLayoutEffect, useRef } from '../vendor/preact-htm.js';
import { cat, today, fmt, parseAmount, groupAmount, groupExpr, hasOp } from '../logic.js';
import { EMOJI } from '../emoji.js';

// První emoji z napsaného textu (i složené, např. vlajky nebo rodina).
function firstEmoji(text) {
  const parts = typeof Intl.Segmenter === 'function'
    ? [...new Intl.Segmenter('cs', { granularity: 'grapheme' }).segment(text)].map((x) => x.segment)
    : [...text];
  return parts.find((p) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(p)) || '';
}
const nameOf = (g, id) => g.members.find((m) => m.id === id)?.name || '?';

// Logo aplikace; varianta se volí podle světlého/tmavého režimu.
function Logo() {
  return html`
    <span class="logo">
      <img class="logo-d" src="brand/logo-dark.svg" alt="Vyrovnáno" width="590" height="116" />
      <img class="logo-l" src="brand/logo-light.svg" alt="Vyrovnáno" width="590" height="116" />
    </span>`;
}

// Linkové ikony pro spodní lištu a vyhledávání.
const ICONS = {
  home: 'M4 11l8-7 8 7M6 10v9h12v-9',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  plus: 'M12 5v14M5 12h14',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0',
  swap: 'M6 8h12l-3-3M18 16H6l3 3',
  back: 'M15 5l-7 7 7 7',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  share: 'M12 15V4M8 8l4-4 4 4M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
};
function Icon({ name, size = 22 }) {
  return html`<svg class="ic" width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${ICONS[name]} /></svg>`;
}

/* ---------- Drobné animace ---------- */

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Místo posledního klepnutí – odtud vyletí konfety.
let lastTap = { x: innerWidth / 2, y: innerHeight / 2 };
document.addEventListener('pointerdown', (e) => { lastTap = { x: e.clientX, y: e.clientY }; }, { passive: true, capture: true });

// Krátký výbuch konfet v barvách aplikace (asi vteřina, bez zvuku). Použije se při úhradě dluhu.
// Haptická odezva. iPhone webovým aplikacím vibrace nedovolí, ale systémový přepínač při přepnutí jemně
// ťukne – proto na okamžik vytvoříme neviditelný přepínač a „klepneme“ na něj (funguje od iOS 17.4,
// jen přímo při dotyku uživatele). Jinde (Android) použijeme běžnou vibraci. Druhy: light = jedno ťuknutí,
// success = dvě rychlá za sebou.
function tick() {
  try {
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.head.appendChild(label);
    label.click();
    document.head.removeChild(label);
  } catch {}
}
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Od iOS 26.5 přepínač ťukne jen při skutečném dotyku, ne na pokyn z kódu. Proto do důležitých tlačítek
// vkládáme neviditelný přepínač přes celou plochu (hx): prst ve skutečnosti klepne na něj, iPhone ťukne
// a klepnutí normálně doputuje k tlačítku. Druhé, odvozené klepnutí na přepínač zastavíme, aby se akce neprovedla dvakrát.
const stopClick = (e) => e.stopPropagation();
const hx = () => (IS_IOS
  ? html`<label class="hx" aria-hidden="true"><input type="checkbox" switch=${true} tabindex="-1" onClick=${stopClick} /></label>`
  : null);
// Odezva vyvolaná z kódu: na Androidu běžná vibrace; na iPhonu jen tam, kde není tlačítko s hx
// (přejetí prstem v návodu) – a i tam funguje jen do iOS 26.4.
function haptic(kind = 'light') {
  try {
    if (IS_IOS) { if (kind === 'swipe') tick(); return; }
    if (navigator.vibrate) navigator.vibrate(kind === 'success' ? [12, 60, 18] : 10);
  } catch {}
}

function celebrate() {
  if (calm()) return;
  const css = getComputedStyle(document.documentElement);
  const colors = [css.getPropertyValue('--accent').trim(), css.getPropertyValue('--pos').trim(), '#fbbf24', '#60a5fa', '#f472b6'];
  const layer = document.createElement('div');
  layer.className = 'confetti';
  document.body.appendChild(layer);
  for (let i = 0; i < 56; i++) {
    const p = document.createElement('i');
    const angle = Math.random() * Math.PI * 2;
    const dist = 70 + Math.random() * 190;
    const dx = Math.cos(angle) * dist, dy = Math.sin(angle) * dist - 70;
    const size = 5 + Math.random() * 6;
    p.style.cssText = `left:${lastTap.x}px;top:${lastTap.y}px;width:${size}px;height:${size * (Math.random() < 0.5 ? 1 : 0.45)}px;` +
      `background:${colors[i % colors.length]};border-radius:${Math.random() < 0.4 ? '50%' : '2px'}`;
    layer.appendChild(p);
    p.animate([
      { transform: 'translate3d(0,0,0) rotate(0deg) scale(0.4)', opacity: 1 },
      { transform: `translate3d(${dx}px,${dy}px,0) rotate(${Math.random() * 540 - 270}deg) scale(1)`, opacity: 1, offset: 0.4 },
      { transform: `translate3d(${dx * 1.2}px,${dy + 190}px,0) rotate(${Math.random() * 720 - 360}deg) scale(0.9)`, opacity: 0 },
    ], { duration: 1700 + Math.random() * 800, easing: 'cubic-bezier(0.16, 0.8, 0.3, 1)', fill: 'forwards' });
  }
  setTimeout(() => layer.remove(), 2800);
}

// Částka, která při změně plynule „doběhne“ na novou hodnotu.
function CountUp({ value, format }) {
  const el = useRef();
  const prev = useRef(0);
  useLayoutEffect(() => {
    const from = prev.current, to = value;
    prev.current = value;
    if (from === to || calm() || document.hidden) { el.current.textContent = format(to); return; }
    const t0 = performance.now();
    let raf;
    el.current.textContent = format(Math.round(from / 100) * 100);
    const step = (t) => {
      const p = Math.min(1, (t - t0) / 650);
      const eased = 1 - Math.pow(1 - p, 3);
      el.current.textContent = p < 1 ? format(Math.round((from + (to - from) * eased) / 100) * 100) : format(to);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // Pojistka: kdyby prohlížeč animaci pozastavil, částka stejně skončí správně.
    const safety = setTimeout(() => { if (el.current) el.current.textContent = format(to); }, 900);
    return () => { cancelAnimationFrame(raf); clearTimeout(safety); };
  }, [value]);
  return html`<span ref=${el}></span>`;
}

/* ---------- Drobné stavební prvky ---------- */

// Plynulost gest: při tažení se nemění stav aplikace (to by překreslovalo celé obrazovky),
// hýbe se jen s jedním prvkem přes transform. Stav se změní až po puštění prstu.
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'; // průběh podobný animacím v iOS

function Sheet({ title, onClose, children }) {
  // Dotyk: okno jde zavřít stažením záhlaví dolů.
  const el = useRef();
  const g = useRef(null);
  const down = (e) => {
    if (e.pointerType === 'mouse' || e.clientX <= 26 || e.target.closest('button')) return;
    g.current = { y: e.clientY, dy: 0 };
    el.current.style.transition = 'none';
  };
  const move = (e) => {
    const p = g.current;
    if (!p) return;
    p.dy = Math.max(0, e.clientY - p.y);
    el.current.style.transform = `translate3d(0,${p.dy}px,0)`;
    el.current.classList.toggle('pulling', p.dy > 0);
  };
  const up = () => {
    const p = g.current;
    if (!p) return;
    g.current = null;
    const node = el.current;
    const go = p.dy > 110;
    node.style.transition = `transform 0.3s ${EASE}`;
    node.style.transform = go ? 'translate3d(0,100%,0)' : 'translate3d(0,0,0)';
    setTimeout(() => {
      if (go) return onClose();
      node.style.transition = ''; node.style.transform = ''; node.classList.remove('pulling');
    }, 300);
  };
  return html`
    <div class="overlay" onClick=${(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet" role="dialog" aria-label=${title} ref=${el}>
        <div class="sheet-head" onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}>
          <span class="grabber" aria-hidden="true"></span>
          <h2>${title}</h2>
          <button class="icon-btn" onClick=${onClose} aria-label="Zavřít"><${Icon} name="close" size=${18} /></button>
        </div>
        <div class="sheet-body">${children}</div>
      </div>
    </div>
  `;
}

// Dotyk: řádek jde odsunout. Doleva = smazat (vždy s potvrzením), doprava = upravit.
function SwipeRow({ onDelete, onEdit, children }) {
  const wrap = useRef();
  const fg = useRef();
  const st = useRef(null);
  const swiped = useRef(false);
  const LIMIT = 132, TRIGGER = 84;
  const down = (e) => { if (e.pointerType !== 'mouse' && e.clientX > 26) st.current = { x: e.clientX, y: e.clientY, on: false, dx: 0 }; };
  const move = (e) => {
    const p = st.current;
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { st.current = null; return; } // svislé rolování
      if (Math.abs(dx) < 10) return;
      p.on = true;
      swiped.current = true;
      fg.current.style.transition = 'none';
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    }
    // Za hranicí klade řádek odpor, jako v iOS.
    const over = Math.abs(dx) - LIMIT;
    p.dx = over > 0 ? Math.sign(dx) * (LIMIT + over * 0.25) : dx;
    fg.current.style.transform = `translate3d(${p.dx}px,0,0)`;
    const c = wrap.current.classList;
    c.toggle('to-delete', p.dx < 0);
    c.toggle('to-edit', p.dx > 0);
    c.toggle('armed', Math.abs(p.dx) > TRIGGER);
  };
  const up = () => {
    const p = st.current;
    st.current = null;
    if (!p || !p.on) return;
    fg.current.style.transition = `transform 0.32s ${EASE}`;
    fg.current.style.transform = 'translate3d(0,0,0)';
    setTimeout(() => {
      if (fg.current) { fg.current.style.transition = ''; fg.current.style.transform = ''; }
      if (wrap.current) wrap.current.classList.remove('to-delete', 'to-edit', 'armed');
      swiped.current = false;
    }, 320);
    if (p.dx < -TRIGGER) onDelete();
    else if (p.dx > TRIGGER) onEdit();
  };
  return html`
    <div class="swipe" ref=${wrap}>
      <span class="swipe-bg edit" aria-hidden="true">Upravit</span>
      <span class="swipe-bg del" aria-hidden="true">Smazat</span>
      <div class="swipe-fg" ref=${fg}
        onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}
        onClickCapture=${(e) => { if (swiped.current) { e.stopPropagation(); e.preventDefault(); } }}>
        ${children}
      </div>
    </div>
  `;
}

function Seg({ options, value, onChange }) {
  return html`
    <div class="seg">
      ${options.map(([v, label]) => html`
        <button type="button" class=${v === value ? 'on' : ''} onClick=${() => { if (v !== value) haptic(); onChange(v); }}>${label}${hx()}</button>
      `)}
    </div>
  `;
}

/* ---------- Vlastní okna a nabídky (žádné systémové dialogy ani rozbalovací seznamy) ---------- */

let openDialog = null;
// Potvrzovací okno ve vzhledu aplikace; vrací true/false.
// Rozpracovaný formulář: jakmile do něj uživatel něco napíše, zavření okna (křížek, tažení zpět, klepnutí vedle,
// Esc) se nejdřív zeptá. `touch` formulář označí, `clear` označení zruší těsně před uložením.
let draft = false;
function useDraft() {
  const [t, setT] = useState(false);
  useEffect(() => { draft = t; return () => { draft = false; }; }, [t]);
  return [() => { if (!t) setT(true); }, () => { draft = false; }];
}

const ask = (message, opts = {}) =>
  new Promise((resolve) => (openDialog ? openDialog({ message, resolve, ...opts }) : resolve(false)));
// Informační okno s jedním tlačítkem.
const notify = (message) =>
  new Promise((resolve) => (openDialog ? openDialog({ message, resolve, info: true }) : resolve(true)));

function DialogHost() {
  const [d, setD] = useState(null);
  const done = (v) => { setD(null); d.resolve(v); };
  useEffect(() => { openDialog = setD; return () => { openDialog = null; }; }, []);
  useEffect(() => {
    if (!d) return;
    const key = (e) => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [d]);
  if (!d) return null;
  return html`
    <div class="overlay dialog-overlay" onClick=${(e) => e.target === e.currentTarget && done(false)}>
      <div class="dialog" role="alertdialog" aria-modal="true">
        <p>${d.message}</p>
        <div class="dialog-actions">
          ${!d.info && html`<button class="btn" onClick=${() => done(false)}>${d.cancel || 'Zrušit'}</button>`}
          <button class="btn primary" onClick=${() => done(true)}>${d.info ? 'Rozumím' : d.ok || 'Potvrdit'}${!d.info && hx()}</button>
        </div>
      </div>
    </div>
  `;
}

// Zavře otevřenou nabídku při kliknutí mimo ni nebo klávesou Esc.
function useDismiss(ref, open, close) {
  useEffect(() => {
    if (!open) return;
    const out = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    // Při posunu stránky nebo okna by nabídka zůstala viset jinde než tlačítko, proto ji zavřeme.
    const scroll = (e) => { if (!ref.current || !ref.current.contains(e.target)) close(); };
    document.addEventListener('pointerdown', out);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', out);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
}

// Umístění nabídky pod tlačítko (nebo nad něj, když dole není místo), vždy uvnitř obrazovky.
function popupStyle(anchor, width, height) {
  const r = anchor.getBoundingClientRect();
  const w = Math.max(width || 0, r.width);
  const left = Math.max(12, Math.min(r.left, innerWidth - w - 12));
  const below = innerHeight - r.bottom >= height + 12 || r.top < height + 12;
  return `left:${Math.round(left)}px;width:${Math.round(w)}px;` +
    (below ? `top:${Math.round(r.bottom + 6)}px` : `bottom:${Math.round(innerHeight - r.top + 6)}px`);
}

// Rozbalovací nabídka. options = [[hodnota, popisek], …]; popisek může být i obsah s fotkou.
function Select({ value, options, onChange, label, disabled }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState('');
  const ref = useRef();
  useDismiss(ref, open, () => setOpen(false));
  const cur = options.find((o) => o[0] === value);
  const toggle = () => {
    if (!open) setPos(popupStyle(ref.current, 0, Math.min(260, options.length * 42 + 14)));
    setOpen(!open);
  };
  return html`
    <div class="select" ref=${ref} onClick=${(e) => e.preventDefault()}>
      <button type="button" class="select-btn" aria-haspopup="listbox" aria-expanded=${open} aria-label=${label}
        disabled=${disabled} onClick=${toggle}>
        <span class="select-val">${cur ? cur[1] : ''}</span><${Icon} name="down" size=${16} />
      </button>
      ${open && html`
        <div class="select-menu" role="listbox" style=${pos}>
          ${options.map(([v, l]) => html`
            <button type="button" role="option" aria-selected=${v === value} class=${'menu-item' + (v === value ? ' on' : '')}
              onClick=${() => { onChange(v); setOpen(false); }}>${l}</button>
          `)}
        </div>`}
    </div>
  `;
}

// Výběr data s vlastním kalendářem.
function DateField({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(value.slice(0, 7));
  const [pos, setPos] = useState('');
  const ref = useRef();
  useDismiss(ref, open, () => setOpen(false));
  const [y, m] = view.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(y, m, 0).getDate();
  const shift = (d) => {
    const n = new Date(y, m - 1 + d, 1);
    setView(`${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`);
  };
  const iso = (d) => `${view}-${String(d).padStart(2, '0')}`;
  const label = new Date(value + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
  return html`
    <div class="select" ref=${ref} onClick=${(e) => e.preventDefault()}>
      <button type="button" class="select-btn" aria-label="Datum" aria-expanded=${open}
        onClick=${() => { setView(value.slice(0, 7)); if (!open) setPos(popupStyle(ref.current, 308, 348)); setOpen(!open); }}>
        <span class="select-val">${label}</span><${Icon} name="down" size=${16} />
      </button>
      ${open && html`
        <div class="select-menu cal" style=${pos}>
          <div class="cal-head">
            <button type="button" class="cal-nav" onClick=${() => shift(-1)} aria-label="Předchozí měsíc"><${Icon} name="left" size=${18} /></button>
            <strong>${first.toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' })}</strong>
            <button type="button" class="cal-nav" onClick=${() => shift(1)} aria-label="Další měsíc"><${Icon} name="right" size=${18} /></button>
          </div>
          <div class="cal-grid">
            ${['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'].map((d) => html`<span class="dow">${d}</span>`)}
            ${Array.from({ length: offset }, () => html`<span></span>`)}
            ${Array.from({ length: days }, (_, i) => html`
              <button type="button" class=${'cal-day' + (iso(i + 1) === value ? ' on' : iso(i + 1) === today() ? ' today' : '') + ((offset + i) % 7 > 4 ? ' weekend' : '')}
                onClick=${() => { onChange(iso(i + 1)); setOpen(false); }}>${i + 1}</button>
            `)}
          </div>
        </div>`}
    </div>
  `;
}

function Balance({ cents, currency, zero }) {
  // Barvy stavů v celé aplikaci: vyrovnáno = zelená, dlužím = červená, mám dostat = zelená.
  if (!cents) return zero ? html`<span class="muted">${zero}</span>` : html`<span class="pos">vyrovnáno ✓</span>`;
  return html`<span class=${cents > 0 ? 'recv' : 'neg'}>${cents > 0 ? '+' : '−'}${fmt(Math.abs(cents), currency)}</span>`;
}

// Částky v polích: tisíce oddělené tečkou (10.000), desetinná čárka. Kurzor zůstane, kde byl.
const amountText = (cents) => groupAmount(String(cents / 100).replace('.', ','));
// Když pole s výpočtem („250+180“) ztratí kurzor, zůstane v něm rovnou výsledek.
const settleAmount = (el) => {
  if (!el || !hasOp(el.value)) return;
  const cents = parseAmount(el.value);
  el.value = cents ? amountText(cents) : '';
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
};
const onAmountBlur = (e) => settleAmount(e.target);
// Tlačítka + − × ÷ pod částkou (číselná klávesnice telefonu je nemá). Píšou do pole s částkou, ve kterém je
// zrovna kurzor, jinak do toho posledního; kurzor v poli nechávají, takže klávesnice zůstane otevřená.
let lastCalc = null;
addEventListener('focusin', (e) => { if (e.target?.matches?.('input[data-calc]')) lastCalc = e.target; });
function CalcKeys({ scope }) {
  const ref = useRef();
  const target = () => {
    const root = ref.current?.closest(scope || 'form') || document;
    const a = document.activeElement;
    if (a?.matches?.('input[data-calc]') && root.contains(a)) return a;
    return lastCalc && lastCalc.isConnected && root.contains(lastCalc) ? lastCalc : root.querySelector('input[data-calc]');
  };
  const put = (op) => {
    const el = target();
    if (!el) return;
    if (op === '=') return settleAmount(el);
    const from = el.selectionStart ?? el.value.length, to = el.selectionEnd ?? from;
    if (!el.value.slice(0, from).replace(/[+−×÷]/g, '')) return; // výpočet nezačíná znaménkem
    el.value = el.value.slice(0, from) + op + el.value.slice(to);
    try { el.setSelectionRange(from + 1, from + 1); } catch {}
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: op, inputType: 'insertText' }));
    if (document.activeElement !== el) el.focus({ preventScroll: true });
  };
  const keep = (e) => e.preventDefault();
  return html`
    <div class="calc-keys" ref=${ref} role="group" aria-label="Počítání v částce">
      ${[['+', 'plus'], ['−', 'minus'], ['×', 'krát'], ['÷', 'děleno'], ['=', 'spočítat']].map(([op, name]) => html`
        <button type="button" class=${op === '=' ? 'eq' : ''} aria-label=${name} onPointerDown=${keep} onMouseDown=${keep} onClick=${() => put(op)}>${op}</button>`)}
    </div>`;
}
const onAmount = (set) => (e) => {
  const el = e.target;
  let raw = el.value, at = el.selectionStart ?? raw.length;
  // Právě napsaná tečka znamená desetinnou čárku; ostatní tečky jsou jen oddělovače tisíců.
  if (e.data === '.' && at > 0 && raw[at - 1] === '.') raw = raw.slice(0, at - 1) + ',' + raw.slice(at);
  const before = raw.slice(0, at).replace(/[\s.]/g, '').length;
  // Při psaní jsou všechny zbylé tečky jen naše oddělovače; u vloženého textu to pozná groupAmount.
  const v = groupExpr(raw, e.inputType !== 'insertFromPaste');
  set(v);
  el.value = v;
  let pos = 0;
  for (let n = 0; pos < v.length && n < before; pos++) if (v[pos] !== '.') n++;
  try { el.setSelectionRange(pos, pos); } catch {}
};

function Avatar({ m, size = 32 }) {
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px`;
  if (m?.avatar) return html`<img class="ava" style=${style} src=${m.avatar} alt="" />`;
  const hue = ([...(m?.id || 'x')].reduce((a, c) => a + c.charCodeAt(0), 0) * 37) % 360;
  const letter = [...(m?.name || '?').trim()][0] || '?';
  return html`<span class="ava" style=${`${style};background:hsl(${hue} 50% 42%)`}>${letter.toUpperCase()}</span>`;
}

// Vybere fotku, ořízne ji na čtverec a zmenší na 128 px. Překreslením se zároveň
// zahodí metadata fotky (poloha, čas, typ telefonu), takže se s nikým nesdílí.
function pickImage() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
      try {
        const bmp = await createImageBitmap(input.files[0], { imageOrientation: 'from-image' });
        const side = Math.min(bmp.width, bmp.height);
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 128, 128);
        resolve(c.toDataURL('image/jpeg', 0.8));
      } catch {
        resolve(null);
      }
    };
    input.click();
  });
}

// Výběr ikony skupiny: malé okno s nabídkou emoji a hledáním podle českých slov.
const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function EmojiPicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState('');
  const ref = useRef();
  useDismiss(ref, open, () => setOpen(false));
  const query = fold(q).trim();
  const typed = firstEmoji(q); // emoji vložené do hledání z klávesnice
  const cats = EMOJI
    .map(([name, items]) => [name, items.filter(([, k]) => !query || k.includes(query) || fold(name).includes(query))])
    .filter(([, items]) => items.length);
  const pick = (e) => { onChange(e); setOpen(false); };
  return html`
    <div class="select" ref=${ref} onClick=${(e) => e.preventDefault()}>
      <button type="button" class="select-btn emoji-btn" aria-label="Vybrat ikonu skupiny" aria-expanded=${open}
        onClick=${() => { if (!open) { setQ(''); setPos(popupStyle(ref.current, 340, 396)); } setOpen(!open); }}>
        <span class="select-val"><span class="emoji-now">${value}</span>Změnit ikonu</span><${Icon} name="down" size=${16} />
      </button>
      ${open && html`
        <div class="select-menu emoji-menu" style=${pos}>
          <input class="emoji-search" placeholder="Hledat: pivo, hory, auto…" aria-label="Hledat emoji" value=${q}
            onInput=${(e) => setQ(e.target.value)} />
          <div class="emoji-scroll">
            ${typed && html`
              <div class="emoji-cat">Vložené z klávesnice</div>
              <div class="emoji-grid"><button type="button" class="emoji-cell" onClick=${() => pick(typed)}>${typed}</button></div>`}
            ${cats.map(([name, items]) => html`
              <div class="emoji-cat">${name}</div>
              <div class="emoji-grid">
                ${items.map(([e, k]) => html`
                  <button type="button" class=${'emoji-cell' + (e === value ? ' on' : '')} title=${k} onClick=${() => pick(e)}>${e}</button>`)}
              </div>`)}
            ${!cats.length && !typed && html`<p class="muted emoji-none">Nic jsem nenašel. Emoji sem můžeš i vložit z klávesnice.</p>`}
          </div>
        </div>`}
    </div>
  `;
}

/* ---------- Domovská obrazovka ---------- */

// Od nejnovějšího: podle data, v rámci dne naposledy přidané nahoře.
const newestFirst = (entries) => [...entries].reverse().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;

/* ---------- Historie úprav ---------- */

const logTime = (t) => new Date(t).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
// Jména se porovnávají bez ohledu na velikost písmen; stačí shoda jména nebo příjmení.
const normName = (s) => String(s || '').trim().toLowerCase();
const sameName = (a, b) => {
  const x = normName(a), y = normName(b);
  return !!x && !!y && (x === y || x.split(/\s+/).some((w) => w.length > 2 && y.split(/\s+/).includes(w)));
};
// `draft` čtou i jiné moduly (živá vazba), měnit ho ale smí jen tento modul.
const setDraft = (v) => { draft = v; };

export { nameOf, Logo, Icon, calm, tick, hx, haptic, celebrate, CountUp, EASE, Sheet, SwipeRow, Seg, draft, useDraft, ask, notify, DialogHost, Select, DateField, Balance, amountText, onAmountBlur, CalcKeys, onAmount, Avatar, pickImage, fold, EmojiPicker, newestFirst, plural, logTime, normName, sameName, setDraft };
