// Nastavení skupiny: kategorie, členové, pravidelné platby.
import { html, useState, useEffect, useMemo, useRef } from '../vendor/preact-htm.js';
import { CATS, cat, catOf, groupCats, CURRENCIES, uid, today, fmt, toIban, dateLabel } from '../logic.js';
import { COLORS } from '../emoji.js';
import { nameOf, Icon, hx, haptic, EASE, Seg, useDraft, Select, DateField, Avatar, pickImage, EmojiPicker } from './base.js';

/* ---------- Správa kategorií skupiny ---------- */
// Z řádků editoru udělá to, co se ukládá do skupiny: vlastní kategorie (cats) a úpravy (catx).
function catsOut(rows, sort) {
  const keys = (c) => c.ks.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
  const live = rows.filter((c) => c.builtin || c.n.trim());
  const custom = live.filter((c) => !c.builtin).slice(0, 30)
    .map((c) => ({ id: c.id, e: (c.e || '').trim() || '🏷️', n: c.n.trim().slice(0, 30), k: keys(c) }));
  const b = {};
  for (const c of live.filter((x) => x.builtin)) {
    const base = CATS.find((x) => x.id === c.id);
    const e = (c.e || '').trim(), n = c.n.trim().slice(0, 30), k = keys(c);
    const one = {};
    if (e && e !== base.e) one.e = e;
    if (n && n !== base.n) one.n = n;
    if (k.length) one.k = k;
    if (c.h && c.id !== 'other') one.h = true;
    if (Object.keys(one).length) b[c.id] = one;
  }
  const order = live.map((c) => c.id);
  const plain = [...custom.map((c) => c.id), ...CATS.map((c) => c.id)];
  const o = order.join() === plain.join() ? undefined : order;
  const s = sort === 'abc' || sort === 'pop' ? sort : undefined;
  const catx = o || s || Object.keys(b).length ? { o, s, b: Object.keys(b).length ? b : undefined } : undefined;
  return { cats: custom, catx };
}
function CatManager({ group, cats, setCats, sort, setSort }) {
  const [open, setOpen] = useState(null); // řádek s rozbalenými klíčovými slovy
  const listRef = useRef();
  const drag = useRef(null);
  const upd = (id, patch) => setCats(cats.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const count = useMemo(() => {
    const n = {};
    for (const e of group.entries) if (e.kind !== 'transfer') { const c = catOf(e); n[c] = (n[c] || 0) + 1; }
    return n;
  }, [group]);
  const shown = cats.filter((c) => !c.h);
  const hidden = cats.filter((c) => c.h);
  const view = sort === 'abc' ? [...shown].sort((a, b) => a.n.localeCompare(b.n, 'cs', { sensitivity: 'base' }))
    : sort === 'pop' ? shown.map((c, i) => [c, i]).sort((a, b) => (count[b[0].id] || 0) - (count[a[0].id] || 0) || a[1] - b[1]).map((p) => p[0])
    : shown;
  // Přetažení: pořadí, které je zrovna vidět, se stane vlastním pořadím.
  const reorder = (from, to) => {
    const next = [...view];
    next.splice(to, 0, next.splice(from, 1)[0]);
    setSort('manual');
    setCats([...next, ...hidden]);
  };
  function remove(c) {
    if (c.builtin) upd(c.id, { h: true });
    else setCats(cats.filter((x) => x.id !== c.id));
    setOpen(null);
  }
  const place = (clientY) => {
    const d = drag.current;
    if (!d) return;
    d.lastY = clientY;
    const dy = clientY - d.startY + (d.scroller ? d.scroller.scrollTop - d.scroll0 : 0);
    d.rows[d.from].style.transform = `translate3d(0,${dy}px,0)`;
    const to = Math.max(0, Math.min(d.rows.length - 1, Math.round(d.from + dy / d.h)));
    if (to === d.to) return;
    d.to = to;
    haptic();
    d.rows.forEach((row, i) => {
      if (i === d.from) return;
      const shift = to > d.from ? (i > d.from && i <= to ? -d.h : 0) : (i < d.from && i >= to ? d.h : 0);
      row.style.transform = shift ? `translate3d(0,${shift}px,0)` : '';
    });
  };
  const down = (e, index) => {
    if (e.button > 0 || view.length < 2) return;
    if (open) return setOpen(null); // rozbalený řádek má jinou výšku; nejdřív se zavře
    e.preventDefault();
    const rows = [...listRef.current.querySelectorAll('.kat-row')];
    const h = rows[1].offsetTop - rows[0].offsetTop;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    const scroller = listRef.current.closest('.sheet-body');
    drag.current = { from: index, to: index, startY: e.clientY, lastY: e.clientY, h, rows, scroller, scroll0: scroller ? scroller.scrollTop : 0 };
    listRef.current.classList.add('is-dragging');
    rows[index].classList.add('dragging');
    haptic();
    // U okraje obrazovky se seznam sám posouvá, aby šlo táhnout i přes celý dlouhý seznam.
    drag.current.timer = setInterval(() => {
      const d = drag.current;
      if (!d || !d.scroller) return;
      const r = d.scroller.getBoundingClientRect();
      const step = d.lastY < r.top + 70 ? -9 : d.lastY > r.bottom - 150 ? 9 : 0;
      if (step) { d.scroller.scrollTop += step; place(d.lastY); }
    }, 16);
  };
  const move = (e) => { if (drag.current) { e.preventDefault(); place(e.clientY); } };
  const finish = (commit) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    clearInterval(d.timer);
    const row = d.rows[d.from];
    row.style.transition = `transform 0.2s ${EASE}`;
    row.style.transform = `translate3d(0,${(commit ? d.to - d.from : 0) * d.h}px,0)`;
    setTimeout(() => {
      listRef.current?.classList.remove('is-dragging');
      d.rows.forEach((r) => { r.style.transform = ''; r.style.transition = ''; r.classList.remove('dragging'); });
      if (commit && d.to !== d.from) reorder(d.from, d.to);
    }, 200);
  };
  useEffect(() => {
    // Při tažení nesmí seznam rolovat prstem.
    const el = listRef.current;
    const stop = (e) => { if (drag.current) e.preventDefault(); };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => { el.removeEventListener('touchmove', stop); if (drag.current) clearInterval(drag.current.timer); };
  }, []);
  return html`
    <div class="field">
      <span>Kategorie</span>
      <${Seg} value=${sort} onChange=${setSort} options=${[['manual', 'Vlastní pořadí'], ['abc', 'Abeceda'], ['pop', 'Oblíbenost']]} />
      <div class="card list kat-list" ref=${listRef}>
        ${view.map((c, i) => html`
          <div class="kat-row" key=${c.id}>
            <div class="row">
              <button type="button" class="kat-grip" aria-label="Přesunout tažením" title="Přesunout tažením"
                onPointerDown=${(e) => down(e, i)} onPointerMove=${move} onPointerUp=${() => finish(true)} onPointerCancel=${() => finish(false)}>
                <i></i><i></i><i></i>
              </button>
              <input class="cat-emoji" maxlength="8" aria-label="Ikona" value=${c.e} onInput=${(e) => upd(c.id, { e: e.target.value })} />
              <input class="grow" placeholder="Název kategorie" maxlength="30" value=${c.n} onInput=${(e) => upd(c.id, { n: e.target.value })} />
              <button type="button" class=${'icon-btn kat-more' + (c.ks.trim() ? ' has' : '')} title="Klíčová slova" aria-label="Klíčová slova" aria-expanded=${open === c.id}
                onClick=${() => setOpen(open === c.id ? null : c.id)}>#</button>
              ${c.id !== 'other' && html`<button type="button" class="icon-btn" title=${c.builtin ? 'Skrýt kategorii' : 'Odebrat kategorii'} aria-label=${c.builtin ? 'Skrýt kategorii' : 'Odebrat kategorii'}
                onClick=${() => remove(c)}><${Icon} name="close" size=${16} /></button>`}
            </div>
            ${open === c.id && html`
              <input class="iban" maxlength="300" placeholder="Klíčová slova oddělená čárkou, např. tisk, fotky" value=${c.ks}
                onInput=${(e) => upd(c.id, { ks: e.target.value })} />
              <small class="muted">${count[c.id] ? `${count[c.id]}× použito. ` : ''}Platba, jejíž název obsahuje některé slovo, se sem zařadí sama.</small>`}
          </div>`)}
      </div>
      <button type="button" class="btn wide" onClick=${() => { const id = 'k' + uid(); setCats([{ id, e: '🏷️', n: '', ks: '', h: false, builtin: false }, ...cats]); setSort('manual'); setOpen(null); }}>+ Přidat kategorii</button>
      ${hidden.length > 0 && html`
        <div class="kat-hidden">
          <small class="muted">Skryté kategorie (klepnutím vrátíš):</small>
          <div class="chips">
            ${hidden.map((c) => html`<button type="button" class="chip" key=${c.id} onClick=${() => upd(c.id, { h: false })}><span>${c.e}</span><span>${c.n}</span></button>`)}
          </div>
        </div>`}
      <small class="muted">Tažením za tři tečky změníš pořadí. Ikonu i název přepíšeš přímo v řádku, # otevře klíčová slova. Skrytá kategorie se přestane nabízet; platby, které ji už mají, si ji nechají. Po uložení se podle klíčových slov přeřadí i starší platby.</small>
    </div>`;
}

/* ---------- Formulář skupiny ---------- */

function GroupForm({ group, profile, userId, admin, locked, deleteLabel, onSave, onDelete, onBackups, onWho, onRec }) {
  const [touch, clearDraft] = useDraft();
  const [ends, setEnds] = useState(group?.ends || '');
  // Vlastní kategorie: klíčová slova se píšou jako text oddělený čárkami.
  // Kategorie skupiny (vlastní i vestavěné) v ručně nastaveném pořadí; klíčová slova se píšou jako text oddělený čárkami.
  const [cats, setCats] = useState(() => groupCats(group ? { ...group, catx: { ...(group.catx || {}), s: undefined } } : null, true)
    .map((c) => ({ id: c.id, e: c.e, n: c.n, ks: (c.k || []).join(', '), h: !!c.h, builtin: !!c.builtin })));
  const [catSort, setCatSort] = useState(group?.catx?.s || 'manual');
  const [name, setName] = useState(group?.name || '');
  const [emoji, setEmoji] = useState(group?.emoji || '👥');
  const [color, setColor] = useState(group?.color || 'teal');
  const [currency, setCurrency] = useState(group?.currency || profile.currency || 'CZK');
  const [members, setMembers] = useState(group?.members || [{ id: uid(), name: profile.name || 'Já', avatar: profile.avatar, iban: profile.iban || undefined }, { id: uid(), name: '' }]);
  const [me, setMe] = useState(group?.me || members[0].id);
  const used = new Set((group?.entries || []).flatMap((e) => [e.paidBy, ...Object.keys(e.parts)]));
  // Číslo účtu smí měnit jen ten, komu člen patří, nebo správce aplikace (totéž hlídá server).
  const mayIban = (m) => !userId || admin || m.id === me || m.uid === userId;
  const upd = (id, patch) => setMembers((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)));

  const valid = members.filter((m) => m.name.trim());
  const error = !name.trim() ? 'Zadej název skupiny' : valid.length < 2 ? 'Přidej aspoň dva lidi' : '';

  function submit(ev) {
    ev.preventDefault();
    if (error) return;
    clearDraft();
    const ms = members.filter((m) => m.name.trim() || used.has(m.id)).map((m) => ({ ...m, name: m.name.trim() || '?', iban: (m.iban || '').trim() }));
    onSave({
      ...(group || {}), id: group?.id || uid(), entries: group?.entries || [],
      name: name.trim(), emoji, color, currency, members: ms, me: ms.some((m) => m.id === me) ? me : ms[0].id,
      ends: ends || undefined,
      ...catsOut(cats, catSort),
    });
  }

  return html`
    <form onSubmit=${(ev) => { if (locked) return ev.preventDefault(); submit(ev); }} onInput=${touch} class="form">
      <fieldset class="plain" disabled=${!!locked}>
      <label class="field">
        <span>Název</span>
        <input placeholder="např. Dovolená Chorvatsko" value=${name} onInput=${(e) => setName(e.target.value)} />
      </label>
      <div class="field">
        <span>Ikona</span>
        <${EmojiPicker} value=${emoji} onChange=${setEmoji} />
      </div>
      <div class="field">
        <span>Barva skupiny</span>
        <div class="swatches">
          ${COLORS.map(([id, label]) => html`
            <button type="button" class=${'swatch gc-' + id + (id === color ? ' on' : '')} title=${label} aria-label=${label}
              aria-pressed=${id === color} onClick=${() => setColor(id)}></button>`)}
        </div>
      </div>
      <label class="field">
        <span>Měna skupiny</span>
        <${Select} label="Měna skupiny" value=${currency} disabled=${!!group?.entries.length} onChange=${setCurrency}
          options=${CURRENCIES.map((c) => [c, c])} />
        ${group?.entries.length ? html`<small class="muted">Měnu nejde změnit, skupina už má výdaje.</small>` : ''}
      </label>

      <div class="field">
        <span>Konec akce</span>
        <label class="check">
          <input type="checkbox" checked=${!!ends} onChange=${(e) => setEnds(e.target.checked ? today() : '')} />
          <span>Skupina má datum konce (dovolená, výlet, akce)</span>
        </label>
        ${ends && html`<${DateField} value=${ends} onChange=${setEnds} />`}
        <small class="muted">${ends ? 'Den po konci přijde všem členům notifikace s vyúčtováním: kdo komu kolik dluží.' : 'Hodí se pro jednorázové akce. U běžné domácnosti nech vypnuté.'}</small>
      </div>

      ${group && html`<${CatManager} group=${group} cats=${cats} setCats=${(v) => { setCats(v); touch(); }} sort=${catSort} setSort=${(v) => { setCatSort(v); touch(); }} />`}

      <div class="field"><span>Členové</span></div>
      <div class="card list">
        ${members.map((m) => html`
          <div class="member">
            <div class="row">
              <button type="button" class="ava-btn" aria-label="Změnit fotku"
                onClick=${async () => { const a = await pickImage(); if (a) upd(m.id, { avatar: a }); }}>
                <${Avatar} m=${m} size=${36} />
              </button>
              <input class="grow" placeholder="Jméno" maxlength="60" value=${m.name} onInput=${(e) => upd(m.id, { name: e.target.value })} />
              ${m.uid && m.uid !== userId
                ? html`<em class="tag" title="Tento člen je propojený s jiným účtem">má účet</em>`
                : html`<label class="me-pick"><input type="radio" name="me" checked=${me === m.id} onChange=${() => setMe(m.id)} /> já</label>`}
              <button type="button" class="icon-btn" disabled=${used.has(m.id) || members.length <= 2}
                title=${used.has(m.id) ? 'Má výdaje, nejde odebrat' : 'Odebrat'}
                onClick=${() => setMembers((ms) => ms.filter((x) => x.id !== m.id))}><${Icon} name="close" size=${16} /></button>
            </div>
            <input class="iban" maxlength="50" value=${m.iban || ''} onInput=${(e) => upd(m.id, { iban: e.target.value })}
              disabled=${!mayIban(m)}
              placeholder=${mayIban(m) ? 'Číslo účtu pro QR platbu (nepovinné)' : 'Číslo účtu si vyplní člen sám'} />
            ${m.iban && !toIban(m.iban) ? html`<small class="neg">Zadej ve tvaru 123456789/0800 nebo IBAN.</small>` : ''}
            ${group && html`
              <label class="check small">
                <input type="checkbox" checked=${!!m.inactive} onChange=${(e) => upd(m.id, { inactive: e.target.checked || undefined })} />
                <span>Neaktivní (historie zůstane, v nových výdajích a seznamech se nenabízí)</span>
              </label>`}
          </div>
        `)}
      </div>
      <button type="button" class="btn wide" onClick=${() => setMembers((ms) => [...ms, { id: uid(), name: '' }])}>+ Přidat člena</button>
      </fieldset>
      ${group && userId && onWho && html`
        <button type="button" class="btn link wide" onClick=${onWho}>Jsem ve skupině někdo jiný · změnit, kdo jsem</button>`}

      ${locked
        ? html`<p class="muted small center">Nastavení skupiny může měnit jen ten, kdo ji založil. Své jméno a číslo účtu si upravíš v záložce Účet.</p>`
        : html`<button class="btn primary wide" disabled=${!!error}>${error || (group ? 'Uložit' : 'Vytvořit skupinu')}${hx()}</button>`}
      ${group && onRec && !locked && html`<button type="button" class="btn wide" onClick=${onRec}>🔁 Pravidelné výdaje${group.rec?.length ? ` (${group.rec.length})` : ''}</button>`}
      ${group && html`<button type="button" class="btn wide" onClick=${onBackups}>Zálohy a export</button>`}
      ${group && html`<button type="button" class="btn danger wide" onClick=${onDelete}>${deleteLabel}</button>`}
    </form>
  `;
}

/* ---------- Pravidelné výdaje ---------- */

const WEEKDAYS = ['neděli', 'pondělí', 'úterý', 'středu', 'čtvrtek', 'pátek', 'sobotu'];
function RecSheet({ group, onAdd, onRemove }) {
  const list = group.rec || [];
  return html`
    <div class="form">
      <p class="hint">Nájem, internet, Netflix… Zapíšou se samy v daný den, nikdo na ně nemusí myslet. Nový přidáš i přímo v okně „Nová platba“ volbou Opakování.</p>
      ${list.length === 0 && html`<p class="hint center">Zatím tu žádný pravidelný výdaj není.</p>`}
      ${list.length > 0 && html`
        <div class="card list">
          ${list.map((r) => html`
            <div class="row rec-row" key=${r.id}>
              <span class="avatar">${r.kind === 'transfer' ? '💸' : r.kind === 'income' ? '💰' : cat(r.category).e}</span>
              <span class="grow">
                <strong>${r.title}</strong>
                <small class="muted">${r.every === 'week'
                  ? `každý týden v ${WEEKDAYS[new Date(r.next + 'T12:00').getDay()]}`
                  : `každý měsíc vždy ${r.day}.`} · platí ${nameOf(group, r.paidBy)}</small>
                <small class="muted">další ${dateLabel(r.next)}</small>
              </span>
              <span class="right"><strong>${fmt(r.amount, r.currency)}</strong></span>
              <button type="button" class="icon-btn" title="Zrušit opakování" aria-label="Zrušit opakování" onClick=${() => onRemove(r)}><${Icon} name="close" size=${16} /></button>
            </div>`)}
        </div>`}
      <button type="button" class="btn primary wide" onClick=${onAdd}>+ Nový pravidelný výdaj</button>
    </div>`;
}

/* ---------- QR kódy ---------- */

export { GroupForm, RecSheet };
