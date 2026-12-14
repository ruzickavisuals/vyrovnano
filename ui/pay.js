// Placení: QR platba, vyrovnání dluhu, převod dluhu mezi skupinami, informace o převedeném záznamu.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { today, fmt, parseAmount, hasOp, balances, settle, spayd } from '../logic.js';
import { Qr, czAccount } from './qr.js';
import { nameOf, hx, DateField, amountText, onAmountBlur, CalcKeys, onAmount, Avatar, logTime, sameName } from './base.js';

const PAY_VIA = { qr: 'QR platbou', bank: 'převodem', cash: 'hotově' };

// Vyrovnání dluhu: kolik (celý dluh, část, i víc) a jak (QR platba, převod na účet, hotově).
// Aplikace peníze neposílá; tady se platba připraví a zapíše.
function PaySheet({ group, pay, onSave }) {
  const cur = group.currency;
  const from = nameOf(group, pay.from), to = nameOf(group, pay.to);
  const asText = amountText;
  const [str, setStr] = useState(asText(pay.amount));
  const [via, setVia] = useState(pay.iban ? 'qr' : 'cash');
  const [date, setDate] = useState(today());
  const [copied, setCopied] = useState('');
  const amount = parseAmount(str);
  const rest = pay.amount - amount;
  const half = Math.round(pay.amount / 200) * 100;
  // QR kód překreslíme až chvilku po dopsání částky, ať při psaní neproblikává.
  const [qrAmount, setQrAmount] = useState(amount);
  useEffect(() => {
    const t = setTimeout(() => setQrAmount(amount), 350);
    return () => clearTimeout(t);
  }, [amount]);
  const copy = async (what, text) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); } catch {}
  };
  const account = czAccount(pay.iban);
  const noIban = html`<p class="notice">${to} nemá v téhle skupině vyplněné číslo účtu, takže ho tu nemůžu nabídnout.
    Číslo účtu si každý doplní sám v nastavení skupiny. Zaplatit můžeš i tak (třeba hotově) a platbu tady zapsat.</p>`;
  const row = (label, value, key, text = value) => html`
    <div class="copy-row">
      <span><small>${label}</small><strong>${value}</strong></span>
      <button class="btn small" onClick=${() => copy(key, text)}>${copied === key ? 'Zkopírováno ✓' : 'Kopírovat'}${hx()}</button>
    </div>`;
  return html`
    <div class="form pay-sheet">
      <p class="pay-head"><strong>${from}</strong> platí <strong>${to}</strong> · dluh ${fmt(pay.amount, cur)}</p>
      <label class="field">
        <span>Kolik se teď platí</span>
        <div class="amount-row">
          <input class="amount" data-calc inputmode="decimal" placeholder="0" value=${str} onInput=${onAmount(setStr)} onBlur=${onAmountBlur} aria-label="Částka" />
          <span class="pay-cur">${cur}</span>
        </div>
      </label>
      <div class="calc-row">
        <${CalcKeys} scope=".sheet-body" />
        ${hasOp(str) && html`<span class="calc-out">${amount ? '= ' + fmt(amount, cur) : '…'}</span>`}
      </div>
      <div class="chips">
        <button class=${'chip' + (rest === 0 ? ' on' : '')} onClick=${() => setStr(asText(pay.amount))}>Celý dluh</button>
        ${half > 0 && half < pay.amount && html`
          <button class=${'chip' + (amount === half ? ' on' : '')} onClick=${() => setStr(asText(half))}>Polovina · ${fmt(half, cur)}</button>`}
      </div>
      <p class=${'hint pay-rest' + (amount && rest === 0 ? ' ok' : '')} role="status">
        ${!amount ? 'Zadej částku.'
          : rest > 0 ? html`Je to část dluhu. Po zapsání zbude doplatit <strong>${fmt(rest, cur)}</strong>.`
          : rest === 0 ? 'Tím bude tenhle dluh celý vyrovnaný.'
          : html`Je to o <strong>${fmt(-rest, cur)}</strong> víc, než kolik je dluh. Přeplatek se neztratí: ${to} ho bude ve skupině dlužit zpět.`}
      </p>

      <div class="field"><span>Jak</span></div>
      <div class="seg" role="tablist">
        <button class=${via === 'qr' ? 'on' : ''} onClick=${() => setVia('qr')}>QR platba</button>
        <button class=${via === 'bank' ? 'on' : ''} onClick=${() => setVia('bank')}>Převod</button>
        <button class=${via === 'cash' ? 'on' : ''} onClick=${() => setVia('cash')}>Hotově</button>
      </div>
      ${via === 'qr' && (!pay.iban ? noIban : !qrAmount ? html`<p class="hint">QR kód se ukáže po zadání částky.</p>` : html`
        <div class="qr">
          <${Qr} alt="QR platba" text=${spayd(pay.iban, qrAmount, cur)} />
          <p class="hint">Naskenuj v bankovní aplikaci; účet i částka ${fmt(qrAmount, cur)} se vyplní samy. Po zaplacení platbu dole zapiš.</p>
        </div>`)}
      ${via === 'bank' && (!pay.iban ? noIban : html`
        <div class="card pad copy-list">
          ${account && row('Číslo účtu', account, 'acc')}
          ${row('IBAN', pay.iban, 'iban')}
          ${amount > 0 && row('Částka', fmt(amount, cur), 'amt', (amount / 100).toFixed(2).replace('.', ','))}
        </div>
        <p class="hint">Pošli peníze ze své banky jakkoli a pak platbu dole zapiš.</p>`)}
      ${via === 'cash' && html`<p class="hint">Peníze si předejte osobně a platbu dole zapište, ať o ní ví celá skupina.</p>`}

      <label class="field">
        <span>Kdy</span>
        <${DateField} value=${date} onChange=${setDate} />
      </label>
      <button class="btn done wide" disabled=${!amount} onClick=${() => onSave({ amount, via, date })}>
        ${amount ? `Zapsat platbu ${fmt(amount, cur)}` : 'Zapsat platbu'}${hx()}
      </button>
      <p class="hint center">Aplikace sama peníze neposílá. Zapsáním se platba uloží do historie a dluh se všem ve skupině sníží.</p>
    </div>
  `;
}

/* ---------- Sdílení ---------- */

function AllDebts({ groups, onOpen }) {
  const rows = [];
  const get = {}, owe = {};
  for (const g of groups) {
    for (const p of settle(balances(g))) {
      if (p.from !== g.me && p.to !== g.me) continue;
      const mine = p.to === g.me; // true = někdo dluží mně
      rows.push({ g, p, mine, other: g.members.find((m) => m.id === (mine ? p.from : p.to)) });
      (mine ? get : owe)[g.currency] = ((mine ? get : owe)[g.currency] || 0) + p.amount;
    }
  }
  rows.sort((a, b) => b.p.amount - a.p.amount);
  const total = (o) => Object.entries(o).map(([c, v]) => fmt(v, c)).join(' + ') || fmt(0, 'CZK');
  return html`
    <div class="form">
      <div class="two">
        <div class="card set-card tile"><small class="muted">Dostaneš</small><strong class="recv">${total(get)}</strong></div>
        <div class="card set-card tile"><small class="muted">Dlužíš</small><strong class="neg">${total(owe)}</strong></div>
      </div>
      ${rows.length === 0
        ? html`<div class="card pad center settled">✓ Se všemi jsi vyrovnaný.</div>`
        : html`
          <div class="card list">
            ${rows.map(({ g, p, mine, other }) => html`
              <button class="item" onClick=${() => onOpen(g.id)}>
                <${Avatar} m=${other} size=${40} />
                <span class="grow">
                  <strong>${other?.name || '?'}</strong>
                  <small class="muted">${mine ? 'dluží ti' : 'dlužíš'} · ${g.emoji} ${g.name}</small>
                </span>
                <span class="right"><strong class=${mine ? 'recv' : 'neg'}>${mine ? '+' : '−'}${fmt(p.amount, g.currency)}</strong></span>
              </button>`)}
          </div>
          <p class="hint">Klepnutím otevřeš skupinu, kde dluh uhradíš, pošleš QR platbu nebo ho převedeš jinam.</p>`}
    </div>
  `;
}

/* ---------- Převod dluhu do jiné skupiny ---------- */

// Najde ve skupině člena odpovídajícího danému členovi jiné skupiny: nejdřív podle
// propojeného účtu, jinak podle jména. Vrací null, když si není jistý (žádná nebo víc shod).
function matchMember(target, src) {
  if (src.uid) {
    const byUid = target.members.find((m) => m.uid === src.uid);
    if (byUid) return byUid;
  }
  const byName = target.members.filter((m) => !m.inactive && sameName(m.name, src.name));
  return byName.length === 1 ? byName[0] : null;
}

function MoveSheet({ group, groups, pay, onMove }) {
  const from = group.members.find((m) => m.id === pay.from);
  const to = group.members.find((m) => m.id === pay.to);
  const options = groups.filter((g) => g.id !== group.id).map((g) => {
    const f = matchMember(g, from), t = matchMember(g, to);
    const why = g.currency !== group.currency ? `jiná měna (${g.currency})`
      : !f ? `chybí ${from.name}` : !t ? `chybí ${to.name}` : f.id === t.id ? 'nejde rozlišit členy' : '';
    return { g, f, t, why };
  });
  return html`
    <div class="form">
      <p><strong>${from.name}</strong> dluží <strong>${to.name}</strong> <strong class="neg">${fmt(pay.amount, group.currency)}</strong>.
        Vyber skupinu, kam se má tento dluh přesunout.</p>
      ${options.length === 0 && html`<p class="muted">Nemáš žádnou další skupinu.</p>`}
      <div class="card list">
        ${options.map(({ g, f, t, why }) => html`
          <button class="item" disabled=${!!why} onClick=${() => onMove(g, f, t)}>
            <span class="avatar sm">${g.emoji}</span>
            <span class="grow">
              <strong>${g.name}</strong>
              <small class="muted">${why ? `Nelze: ${why}` : `${f.name} bude dlužit ${t.name}`}</small>
            </span>
          </button>
        `)}
      </div>
      <p class="hint">Tady se dluh označí jako převedený a zmizí. V cílové skupině se stejná částka připočte k tomu, co si tam ti dva dluží. Obě změny jsou vidět v historii a dají se smazat.</p>
    </div>
  `;
}

// Záznam o převedeném dluhu se neupravuje (musel by se měnit v obou skupinách zároveň),
// dá se jen smazat – a to vždy v obou skupinách najednou.
// Kdy (a kdo) záznam zadal a kdy byl naposledy upraven. Čas zadání se ukládá od 14. 11. 2026;
// u starších záznamů známe jen čas posledního uložení.
function EntryStamp({ group, entry }) {
  const who = entry.cb && group.members.find((m) => m.id === entry.cb)?.name;
  const edited = entry.c && entry.u - entry.c > 60000;
  if (!entry.c && !entry.u) return null;
  return html`
    <p class="hint stamp">
      ${entry.c
        ? html`${entry.rid && !who ? 'Zapsáno automaticky (pravidelný výdaj), termín' : who ? `Zadal(a) ${who}` : 'Zadáno'} <strong>${logTime(entry.c)}</strong>${edited ? html` · naposledy upraveno <strong>${logTime(entry.u)}</strong>` : ''}`
        : html`Naposledy uloženo <strong>${logTime(entry.u)}</strong>. Přesný čas zadání se u starších záznamů neukládal.`}
    </p>`;
}

function MovedInfo({ group, entry, other, onDelete }) {
  const to = Object.keys(entry.parts)[0];
  const debtor = entry.mvd === 'in' ? to : entry.paidBy;
  const creditor = entry.mvd === 'in' ? entry.paidBy : to;
  return html`
    <div class="form">
      <p><strong>${nameOf(group, debtor)}</strong> dluží <strong>${nameOf(group, creditor)}</strong> <strong class="neg">${fmt(entry.amount, entry.currency)}</strong>.</p>
      <p>${entry.mvd === 'in'
        ? `Tento dluh sem byl převeden ze skupiny „${other ? other.name : 'ke které nemáš přístup'}“, kde tím zmizel.`
        : `Tento dluh byl odsud převeden do skupiny „${other ? other.name : 'ke které nemáš přístup'}“, kde se připočetl.`}</p>
      <${EntryStamp} group=${group} entry=${entry} />
      <p class="hint">Převod má dvě části, v každé skupině jednu. Mazat je jde jen společně, aby dluh nikde nezmizel ani nepřibyl navíc.</p>
      ${onDelete && html`<button class="btn danger wide" onClick=${onDelete}>Zrušit převod v obou skupinách</button>`}
    </div>
  `;
}

/* ---------- Zálohy ---------- */

export { PAY_VIA, PaySheet, AllDebts, MoveSheet, EntryStamp, MovedInfo };
