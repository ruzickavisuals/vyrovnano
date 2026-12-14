import { html, render, useState, useEffect, useRef } from './vendor/preact-htm.js';
import { cat, catOf, registerCats, applyCats, setCatGroup, CURRENCIES, uid, today, fmt, debtMove, dateLabel, seed, nextDue, runRecurring, clock, later, canManage, canDelete } from './logic.js';
import { syncEnabled, shared, canon, sanitize, sig, LOG_MAX, deleteReceipts, listRemote, joinRemote, leaveRemote, resetInvite, kickRemote, remoteVersion, deleteAccount, syncGroup, mergeRemote, GroupFullError, ForeignDeleteError, MassDeleteError, undoDeletes, getBackup, isAdmin, savePushSub, deletePushSub } from './sync.js';
import { getSession, onAuthChange, signOut, consumeUrl, refreshMfa } from './auth.js';
import { parseSettleUp, decodeText } from './import.js';
import { pushState, pausePush, resumePush, notifyGroup } from './push.js';
import { stashJoin, clearJoin, stashedJoin, urlInvite } from './ui/invite.js';
import { nameOf, Icon, calm, tick, hx, haptic, celebrate, Sheet, draft, ask, notify, DialogHost, plural, normName, setDraft } from './ui/base.js';
import { Home, Welcome } from './ui/home.js';
import { GroupView, AllEntries, LogSheet, entryChanges } from './ui/group.js';
import { openWithKeyboard, EntryForm } from './ui/entry-form.js';
import { GroupForm, RecSheet } from './ui/group-form.js';
import { PAY_VIA, PaySheet, AllDebts, MoveSheet, MovedInfo } from './ui/pay.js';
import { ShareSheet, WhoSheet, SearchSheet } from './ui/share.js';
import { downloadFile, BackupSheet, PasswordForm, MfaScreen, PUSH_ASKED, TOUR_KEY, Tour, NEWS_KEY, NEWS_VERSION, NewsSheet, PushAsk, ProfileSheet, AuthScreen } from './ui/account.js';

const KEY = 'vyrovnano.v1';
// Aplikace je jen tmavá, bez ohledu na nastavení systému i dřívější volbu v profilu.
document.documentElement.dataset.theme = 'dark';
// Při startu: pozvánku z adresy si uložíme (přežije přihlášení) a adresu vyčistíme. Přihlašovací údaje za # necháme být.
let brokenInvite = false;
try {
  const t = urlInvite();
  if (t !== null) {
    if (t) stashJoin(t); else brokenInvite = true;
    history.replaceState(null, '', location.pathname + (/access_token=|error/.test(location.hash) ? location.hash : ''));
  }
} catch {}
function load(key, demo) {
  try {
    const d = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(d)) return d;
  } catch {}
  return demo ? [seed()] : [];
}

const PKEY = 'vyrovnano.profile';
function loadProfile(key) {
  try {
    const p = JSON.parse(localStorage.getItem(key));
    if (p && typeof p === 'object') {
      return {
        name: String(p.name || ''), avatar: p.avatar, iban: String(p.iban || ''),
        currency: CURRENCIES.includes(p.currency) ? p.currency : 'CZK',
        theme: ['light', 'dark'].includes(p.theme) ? p.theme : 'auto',
      };
    }
  } catch {}
  return { name: '', iban: '', currency: 'CZK', theme: 'auto' };
}

function App({ user, recovery }) {
  const gkey = user ? `${KEY}.${user.id}` : KEY;
  const pkey = user ? `${PKEY}.${user.id}` : PKEY;
  const [groups, setGroups] = useState(() => load(gkey, !user));
  const [profile, setProfile] = useState(() => loadProfile(pkey));
  const [gid, setGid] = useState(null);
  const [sheet, setSheet] = useState(recovery ? { type: 'newpw' } : null);
  const [syncState, setSyncState] = useState('');
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    if (!user) return;
    isAdmin().then((v) => setAdmin(v === true)).catch(() => {});
    // Notifikace zapnuté na tomto zařízení připojíme k přihlášenému účtu (po odhlášení a novém přihlášení).
    resumePush(savePushSub).catch(() => {});
  }, []);
  const ref = useRef(groups);
  ref.current = groups;
  const gidRef = useRef(gid);
  gidRef.current = gid;
  const busy = useRef({});
  const fullWarned = useRef({}); // skupiny, u kterých už uživatel ví, že jsou plné
  const synced = useRef({});
  const versions = useRef({});
  // Zprávy pro ostatní členy čekají, až se změna uloží na server; pak se odešlou jako notifikace.
  const outbox = useRef({});
  // type: entry | deleted | paid | joined. memberIds = členové, kterých se změna přímo týká;
  // podle toho server pozná, komu ji poslat, když má někdo zapnuté „jen co se mě týká“.
  // Notifikace ostatním: nadpis je skupina s její ikonou, text začíná ikonou podle toho, co se stalo
  // (✅ vyrovnaný dluh, 💸 splátka, 🗑️ smazání…), pak kdo to udělal a co. `bare` = text už jméno obsahuje.
  const announce = (g, text, type = 'entry', memberIds = [], icon = '🔔', bare = false) => {
    if (!user || !g) return;
    const who = g.members.find((m) => m.id === g.me)?.name || prof.name || 'Někdo';
    const involved = [...new Set(memberIds.map((id) => g.members.find((m) => m.id === id)?.uid).filter(Boolean))];
    (outbox.current[g.id] = outbox.current[g.id] || { name: `${g.emoji || ''} ${g.name}`.trim(), items: [] })
      .items.push({ text: `${icon} ${bare ? text : `${who}: ${text}`}`, type, involved });
  };
  const leaving = useRef(false);

  useEffect(() => { if (!leaving.current) localStorage.setItem(gkey, JSON.stringify(groups)); }, [groups]);
  useEffect(() => { if (!leaving.current) localStorage.setItem(pkey, JSON.stringify(profile)); }, [profile]);

  registerCats(groups);
  const group = groups.find((g) => g.id === gid);
  setCatGroup(group); // ikony a názvy kategorií podle právě otevřené skupiny
  // Záznam otevřený z okna „Všechny záznamy“ se po zavření vrací zpět do něj (sheet.back).
  // Samotné okno se záznamy zůstává otevřené i po smazání řádku přímo v něm.
  const close = async () => {
    if (draft && !(await ask('Máš tu rozpracované změny. Opravdu zavřít? Co jsi napsal(a), se neuloží.', { ok: 'Zahodit', cancel: 'Pokračovat v psaní' }))) return;
    setDraft(false);
    setSheet((cur) => (cur?.back ? { type: cur.back } : cur?.type === 'entries' ? cur : null));
  };
  const allKeep = useRef(null);
  // Dotyk: tažení od levého okraje doprava = zpět. Aktuální obrazovka (okno, nebo skupina) jede
  // s prstem a pod ní je vidět ta, na kterou se vracíš. Po puštění buď dojede pryč, nebo se vrátí.
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  useEffect(() => {
    let st = null;
    const root = document.documentElement;
    const start = (e) => {
      const t = e.touches[0];
      if (t.clientX > 26 || e.touches.length > 1 || document.querySelector('.dialog')) return;
      const el = sheetRef.current
        ? document.querySelector('.overlay:not(.dialog-overlay) .sheet')
        : gidRef.current ? document.querySelector('.main-pane') : null;
      if (el) st = { x: t.clientX, y: t.clientY, el, sheet: !!sheetRef.current, on: false, dx: 0, under: sheetRef.current ? null : document.querySelector('.side') };
    };
    const move = (e) => {
      if (!st) return;
      const t = e.touches[0];
      const dx = t.clientX - st.x, dy = t.clientY - st.y;
      if (!st.on) {
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { st = null; return; } // svislý pohyb = rolování
        if (dx < 8) return;
        st.on = true;
        root.classList.add(st.sheet ? 'peek-sheet' : 'peek-back');
        st.el.style.transition = 'none';
        if (st.under) st.under.style.transition = 'none';
      }
      e.preventDefault();
      st.dx = Math.max(0, dx);
      st.el.style.transform = `translateX(${st.dx}px)`;
      if (st.under) {
        // Spodní obrazovka lehce „dojíždí“ zleva a rozjasňuje se.
        const p = Math.min(1, st.dx / innerWidth);
        st.under.style.transform = `translateX(${Math.round(-60 * (1 - p))}px)`;
        st.under.style.opacity = String(0.55 + 0.45 * p);
      }
    };
    const end = () => {
      const s = st;
      st = null;
      if (!s || !s.on) return;
      const go = s.dx > Math.min(130, innerWidth * 0.33);
      s.el.style.transition = 'transform 0.22s ease-out';
      s.el.style.transform = go ? 'translateX(100%)' : 'translateX(0)';
      if (s.under) {
        s.under.style.transition = 'transform 0.22s ease-out, opacity 0.22s ease-out';
        s.under.style.transform = go ? 'translateX(0)' : 'translateX(-60px)';
        s.under.style.opacity = go ? '1' : '0.55';
      }
      setTimeout(() => {
        if (go) { if (s.sheet) { if (draft) close(); else setSheet(null); } else setGid(null); }
        // Úklid až po překreslení, aby obrazovka neproblikla.
        requestAnimationFrame(() => {
          root.classList.remove('peek-sheet', 'peek-back');
          for (const el of [s.el, s.under]) if (el) { el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''; }
        });
      }, 230);
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', end, { passive: true });
    return () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', end);
      document.removeEventListener('touchcancel', end);
    };
  }, []);
  // Klávesové zkratky pro hledání: „/“ nebo Ctrl/Cmd + K (když se zrovna nepíše do pole).
  useEffect(() => {
    const key = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        setSheet((cur) => (cur ? cur : { type: 'search', all: !ref.current.some((g) => g.id === gidRef.current) }));
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  // S účtem se „kdo jsem já“ neukládá do zařízení, ale pozná se podle účtu propojeného se členem.
  const withMe = (g) => (user ? { ...g, me: g.members.find((m) => m.uid === user.id)?.id ?? null } : g);
  const prof = { ...profile, name: profile.name || (user ? user.name || user.email.split('@')[0] : '') };
  // Jména, pod kterými už tenhle účet vystupuje v jiných skupinách – pro návrh v „Kdo jsi?“.
  const known = [prof.name, ...groups.flatMap((g) => g.members.filter((m) => user && m.uid === user.id).map((m) => m.name))];

  /* --- synchronizace --- */
  async function sync(id) {
    const g = ref.current.find((x) => x.id === id);
    if (!user || !g || busy.current[id]) return;
    busy.current[id] = true;
    try {
      // Nic jsem nezměnil a server má stejnou verzi jako minule: není co stahovat (šetří data i baterii).
      if (g.remote && versions.current[id] != null && sig(g) === synced.current[id]) {
        const v = await remoteVersion(id).catch(() => undefined);
        if (v != null && v === versions.current[id]) { setSyncState('ok'); return; }
      }
      const res = await syncGroup(g);
      if (res.gone) {
        // Přístup mi byl odebrán nebo skupina zanikla: zmizí i z tohoto zařízení.
        delete synced.current[id];
        setGroups((gs) => gs.filter((x) => x.id !== id));
        setGid((cur) => (cur === id ? null : cur));
      } else {
        synced.current[id] = canon(res.data);
        versions.current[id] = res.version;
        const box = outbox.current[id];
        if (box) {
          delete outbox.current[id];
          for (const it of box.items.slice(0, 6)) notifyGroup(id, box.name, it.text, it.type, it.involved);
        }
        // Sloučíme znovu s aktuálním stavem, kdyby uživatel mezitím něco změnil.
        setGroups((gs) => {
          const x = gs.find((g) => g.id === id);
          if (!x) return gs;
          // Mezitím se skupina přes limit nezvětší potichu: oříznutou kopii bychom uložili místo celé.
          let local;
          try { local = sanitize(shared(x), true); } catch { return gs; }
          // Razítka „z budoucnosti“ (zařízení se špatnými hodinami) prohrají s platnou verzí ze serveru.
          const m = mergeRemote(local, res.data);
          // Obnova ze zálohy je uložená: značka pro server už není potřeba.
          const restored = !!x.restoreFrom && x.restoreFrom === g.restoreFrom;
          const same = canon(m) === canon(local) && x.invite === res.invite && x.owner === res.owner && x.remote && !restored;
          // Beze změny vracíme tentýž seznam, takže se nic nepřekresluje ani znovu neukládá.
          if (same) return gs;
          const next = withMe({ ...x, ...m, invite: res.invite, owner: res.owner, remote: true });
          if (restored) delete next.restoreFrom;
          return gs.map((g) => (g.id === id ? next : g));
        });
      }
      setSyncState('ok');
    } catch (e) {
      setSyncState('err');
      // Plná skupina se sama nespraví: řekneme to (jednou za spuštění aplikace), jinak by se změny tiše neukládaly.
      if (e instanceof GroupFullError && fullWarned.current[id] !== e.message) {
        fullWarned.current[id] = e.message;
        notify(e.message);
      }
      // Hromadné smazání server odmítl: smazané záznamy vrátíme, jinak by se skupina už nikdy neuložila.
      if (e instanceof MassDeleteError || e instanceof ForeignDeleteError) {
        setGroups((gs) => gs.map((x) => {
          if (x.id !== id) return x;
          const back = undoDeletes(x, e.remote);
          if (!back.restoreFrom) return back;
          const { restoreFrom, ...rest } = back;
          return rest;
        }));
        notify(e.message);
      }
    } finally {
      busy.current[id] = false;
    }
  }
  // Seznam mých skupin ze serveru (např. po přihlášení na novém zařízení).
  async function refreshList() {
    if (!user) return;
    try {
      const rows = await listRemote();
      setGroups((gs) => {
        const add = rows.filter((r) => !gs.some((g) => g.id === r.id));
        return add.length
          ? [...gs, ...add.map((r) => withMe({ id: r.id, remote: true, invite: r.invite, owner: r.owner, ...r.data }))]
          : gs;
      });
      setProfile((p) => {
        if (p.name || p.avatar) return p;
        const mine = rows.flatMap((r) => r.data.members).find((m) => m.uid === user.id);
        return mine ? { ...p, name: mine.name, avatar: mine.avatar, iban: mine.iban || '' } : p;
      });
      setSyncState('ok');
    } catch {
      setSyncState('err');
    }
  }
  useEffect(() => {
    if (gid === null) refreshList();
  }, [gid]);
  // Po každé změně odešleme skupiny, které se liší od poslední synchronizace.
  useEffect(() => {
    if (!user) return;
    const t = setTimeout(() => {
      for (const g of groups) if (sig(g) !== synced.current[g.id]) sync(g.id);
    }, 400);
    return () => clearTimeout(t);
  }, [groups]);
  // Otevřená skupina se pravidelně ptá serveru na změny od ostatních.
  useEffect(() => {
    if (!user) return;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      if (gid) sync(gid);
      else refreshList();
    };
    const iv = setInterval(tick, gid ? 6000 : 30000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', tick); };
  }, [gid]);

  /* --- pozvánky --- */
  async function join(token) {
    if (!user) return notify('Sdílení zatím není zapnuté.');
    try {
      const row = await joinRemote(token);
      clearJoin();
      if (!row) return notify('Pozvánka je neplatná nebo už byla zrušena.');
      setGroups((gs) => (gs.some((g) => g.id === row.id)
        ? gs
        : [...gs, withMe({ id: row.id, remote: true, invite: row.invite, owner: row.owner, ...row.data })]));
      setSheet(null);
      setGid(row.id);
    } catch {
      notify('Pozvánku se nepodařilo otevřít. Jsi online?');
    }
  }
  useEffect(() => {
    const fromHash = () => {
      const t = urlInvite();
      if (t === null) return;
      history.replaceState(null, '', location.pathname);
      if (t) join(t); else notify('Odkaz z pozvánky je neúplný nebo poškozený. Popros o nový a otevři ho celý.');
    };
    const stashed = stashedJoin();
    if (stashed) join(stashed);
    else if (brokenInvite) { brokenInvite = false; notify('Odkaz z pozvánky je neúplný nebo poškozený. Popros o nový a otevři ho celý.'); }
    addEventListener('hashchange', fromHash);
    return () => removeEventListener('hashchange', fromHash);
  }, []);

  /* --- úpravy dat --- */
  // Přidá do skupiny řádek historie úprav: kdo (já), kdy (teď) a co se stalo.
  const logged = (g, a, text) => {
    const me = g.members.find((m) => m.id === g.me);
    const row = { id: uid(), t: clock(), by: me?.id, n: me?.name || prof.name || '', a, text: String(text).slice(0, 300) };
    return { ...g, log: [...(g.log || []), row].slice(-LOG_MAX) };
  };
  const putGroup = (g) => {
    setGroups((gs) => (gs.some((x) => x.id === g.id) ? gs.map((x) => (x.id === g.id ? g : x)) : [...gs, g]));
    close();
  };
  function saveGroupForm(g) {
    let out = { ...g, mu: later(g.mu, groups.find((x) => x.id === g.id)?.mu) };
    if (user) {
      if (!groups.some((x) => x.id === g.id)) out.id = crypto.randomUUID();
      out.members = out.members.map((m) => ({ ...m, uid: m.id === out.me ? user.id : m.uid === user.id ? undefined : m.uid }));
    }
    const before = groups.find((x) => x.id === g.id);
    if (!before) out = logged(out, 'group', `skupina „${out.name}“ vytvořena`);
    else {
      const ch = [];
      if (before.name !== out.name) ch.push(`název „${before.name}“ → „${out.name}“`);
      if (before.currency !== out.currency) ch.push(`měna ${before.currency} → ${out.currency}`);
      const was = new Map(before.members.map((m) => [m.id, m]));
      const now = new Map(out.members.map((m) => [m.id, m]));
      for (const m of out.members) {
        const o = was.get(m.id);
        if (!o) ch.push(`přidán člen ${m.name}`);
        else {
          if (o.name !== m.name) ch.push(`člen ${o.name} přejmenován na ${m.name}`);
          if ((o.iban || '') !== (m.iban || '')) ch.push(`změna čísla účtu (${m.name})`);
          if (!!o.inactive !== !!m.inactive) ch.push(`${m.name} ${m.inactive ? 'označen jako neaktivní' : 'znovu aktivní'}`);
        }
      }
      for (const m of before.members) if (!now.has(m.id)) ch.push(`odebrán člen ${m.name}`);
      if (before.emoji !== out.emoji || before.color !== out.color) ch.push('vzhled skupiny');
      if (JSON.stringify([before.cats || [], before.catx || null]) !== JSON.stringify([out.cats || [], out.catx || null])) {
        const applied = applyCats(out);
        const moved = applied.moved || 0;
        out = { ...applied };
        delete out.moved;
        ch.push(`kategorie${moved ? ` (zpětně zařazeno ${plural(moved, 'záznam', 'záznamy', 'záznamů')})` : ''}`);
      }
      if (!out.cats?.length) delete out.cats;
      if (!out.catx) delete out.catx;
      if ((before.ends || '') !== (out.ends || '')) ch.push(out.ends ? `konec akce ${dateLabel(out.ends)}` : 'zrušen konec akce');
      if (ch.length) out = logged(out, 'group', `upravena skupina: ${ch.join(', ')}`);
    }
    putGroup(out);
  }
  const saveEntry = (e, note, type = 'entry', push = null, every = '') => {
    const old = group.entries.find((x) => x.id === e.id);
    const now = clock();
    // c = kdy byl záznam zadán, cb = kdo ho zadal; při úpravách se nemění.
    // u = čas úpravy: vždy novější než verze, kterou úprava přepisuje (i když hodiny zařízení jdou pozadu).
    const entry = { ...e, u: later(old?.u, e.u), c: old ? old.c : now, cb: old ? old.cb : group.me || undefined };
    const has = !!old;
    const what = e.kind === 'transfer' ? 'převod' : e.kind === 'income' ? 'příjem' : 'výdaj';
    const text = note || `${has ? 'upraven' : 'nový'} ${what} „${e.title}“ (${fmt(e.amount, e.currency)})`;
    // Text notifikace: s ikonou podle druhu záznamu (u nového výdaje ikona jeho kategorie).
    const sum = fmt(e.amount, e.currency);
    const payer = e.paidBy !== group.me ? `, ${e.kind === 'income' ? 'přijal(a)' : 'platil(a)'} ${nameOf(group, e.paidBy)}` : '';
    const msg = push
      || (e.kind === 'transfer' ? { icon: has ? '✏️' : '💸', text: `${has ? 'upravená platba' : 'platba'} ${nameOf(group, e.paidBy)} → ${nameOf(group, Object.keys(e.parts)[0])} · ${sum}` }
        : e.kind === 'income' ? { icon: has ? '✏️' : '💰', text: `${has ? 'upravený' : 'nový'} příjem „${e.title}“ · ${sum}${payer}` }
        : { icon: has ? '✏️' : cat(catOf(e)).e, text: `${has ? 'upravený' : 'nový'} výdaj „${e.title}“ · ${sum}${payer}` });
    announce(group, msg.text, e.kind === 'transfer' ? 'paid' : type, [e.paidBy, ...Object.keys(e.parts)], msg.icon);
    // Historie úprav: u úpravy zapisujeme i to, co se změnilo; uložení beze změny se nezapisuje.
    const changes = has ? entryChanges(group, old, e) : [];
    const base = !has ? logged(group, e.kind === 'transfer' ? 'pay' : 'add', text)
      : changes.length ? logged(group, 'edit', `${text}: ${changes.join(', ')}`) : group;
    let out = { ...base, entries: has ? group.entries.map((x) => (x.id === e.id ? entry : x)) : [...group.entries, entry] };
    // Nový záznam s opakováním: uloží se i jako šablona, podle které se další zapíšou samy.
    if (!has && (every === 'week' || every === 'month')) {
      const day = Number(e.date.slice(8));
      const r = { id: uid(), kind: e.kind, title: e.title, amount: e.amount, currency: e.currency, rate: e.rate, paidBy: e.paidBy,
        mode: e.mode, parts: e.parts, category: e.category, every, day, next: nextDue(e.date, every, day) };
      out = { ...logged(out, 'group', `nastaveno opakování „${e.title}“ (${fmt(e.amount, e.currency)}, ${every === 'week' ? 'každý týden' : 'každý měsíc'})`),
        rec: [...(out.rec || []), r].slice(-50), mu: later(group.mu) };
    }
    if (!push) haptic(has ? 'light' : 'success');
    putGroup(out);
  };
  async function removeRec(r) {
    if (!(await ask(`Zrušit opakování „${r.title}“ (${fmt(r.amount, r.currency)})? Už zapsané záznamy zůstanou, nové se přestanou přidávat.`, { ok: 'Zrušit opakování' }))) return;
    setGroups((gs) => gs.map((g) => (g.id !== group.id ? g : {
      ...logged(g, 'group', `zrušeno opakování „${r.title}“ (${fmt(r.amount, r.currency)})`),
      rec: (g.rec || []).filter((x) => x.id !== r.id), mu: later(g.mu),
    })));
  }
  // Pravidelné výdaje, jejichž den už nastal, se zapíšou samy: při každé změně dat a při návratu do aplikace.
  useEffect(() => {
    const run = () => setGroups((gs) => {
      const next = gs.map((g) => runRecurring(g));
      return next.some((g, i) => g !== gs[i]) ? next : gs;
    });
    run();
    const vis = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [groups]);
  // Mazání a zápis platby jsou špatně vratné, proto se vždy ptáme.
  async function deleteEntry(id) {
    const e = group.entries.find((x) => x.id === id);
    if (!e) return;
    if (!canDelete(group, e, user, admin)) {
      return notify('Tenhle záznam zadal někdo jiný. Smazat ho může jen on, nebo ten, kdo skupinu založil.');
    }
    // Razítko smazání musí být novější než poslední úprava záznamu, jinak by se smazaný záznam při slučování vrátil.
    const drop = (g, eid) => ({ ...g, entries: g.entries.filter((x) => x.id !== eid),
      dead: { ...(g.dead || {}), [eid]: later(g.entries.find((x) => x.id === eid)?.u, g.dead?.[eid]) } });
    if (e.mv) {
      // Převedený dluh: druhá část leží v jiné skupině a maže se zároveň.
      const other = groups.find((g) => g.id === e.mvg);
      const twin = other?.entries.find((x) => x.mv === e.mv);
      if (!other) {
        return notify('Druhá část tohoto převodu je ve skupině, ke které nemáš přístup. Zrušit ho může jen někdo, kdo je v obou skupinách.');
      }
      const where = e.mvd === 'in' ? `vrátí do skupiny „${other.name}“` : `vrátí sem ze skupiny „${other.name}“`;
      if (!(await ask(`Zrušit převod dluhu ${fmt(e.amount, e.currency)}? Smaže se v obou skupinách a dluh se ${where}.`, { ok: 'Zrušit převod' }))) return;
      announce(group, `zrušen převod dluhu ${fmt(e.amount, e.currency)}, dluh se vrátil do skupiny „${e.mvd === 'in' ? other.name : group.name}“`, 'deleted', [e.paidBy, ...Object.keys(e.parts)], '↩️');
      if (twin) announce(other, `zrušen převod dluhu ${fmt(e.amount, e.currency)}, dluh se vrátil do skupiny „${e.mvd === 'in' ? other.name : group.name}“`, 'deleted', [twin.paidBy, ...Object.keys(twin.parts)], '↩️');
      const undo = `zrušen převod dluhu ${fmt(e.amount, e.currency)}`;
      setGroups((gs) => gs.map((g) => (
        g.id === group.id ? drop(logged(g, 'unmove', `${undo} (druhá část byla ve skupině „${other.name}“)`), e.id)
        : twin && g.id === other.id ? drop(logged(g, 'unmove', `${undo} (druhá část byla ve skupině „${group.name}“)`), twin.id) : g)));
      return close();
    }
    if (!(await ask(`Opravdu smazat záznam „${e.title || 'Převod'}“ (${fmt(e.amount, e.currency)})? Zmizí všem členům skupiny.`, { ok: 'Smazat' }))) return;
    const gone = `smazán záznam „${e.title || 'Převod'}“ (${fmt(e.amount, e.currency)}, ${nameOf(group, e.paidBy)}${e.kind === 'transfer' ? ' → ' + nameOf(group, Object.keys(e.parts)[0]) : ''})`;
    announce(group, e.kind === 'transfer'
      ? `smazána platba ${nameOf(group, e.paidBy)} → ${nameOf(group, Object.keys(e.parts)[0])} · ${fmt(e.amount, e.currency)}`
      : `smazán ${e.kind === 'income' ? 'příjem' : 'výdaj'} „${e.title}“ · ${fmt(e.amount, e.currency)}`, 'deleted', [e.paidBy, ...Object.keys(e.parts)], '🗑️');
    haptic();
    if (e.files?.length) deleteReceipts(e.files);
    putGroup(drop(logged(group, 'del', gone), id));
  }
  // Zápis platby z okna „Vyrovnat“: celý dluh, jeho část i přeplatek; způsob úhrady se uloží do názvu.
  function payDebt(p, { amount, via, date }) {
    if (!amount) return;
    const cur = group.currency;
    const who = `${nameOf(group, p.from)} → ${nameOf(group, p.to)}`;
    const how = PAY_VIA[via] || PAY_VIA.cash;
    const note = amount < p.amount ? `uhrazena část dluhu: ${fmt(amount, cur)} z ${fmt(p.amount, cur)} (${who}), ${how}`
      : amount > p.amount ? `uhrazeno ${fmt(amount, cur)} (${who}), ${how}; o ${fmt(amount - p.amount, cur)} víc, než byl dluh`
      : `uhrazeno ${fmt(amount, cur)} (${who}), ${how}`;
    if (amount >= p.amount) celebrate();
    haptic(amount >= p.amount ? 'success' : 'light');
    saveEntry({
      id: uid(), kind: 'transfer', title: `Uhrazeno ${how}`, amount, currency: cur, rate: 1,
      paidBy: p.from, mode: 'equal', parts: { [p.to]: 1 }, category: 'other', date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today(),
    }, note, 'entry', amount < p.amount
      ? { icon: '💸', text: `splátka ${fmt(amount, cur)} ${how} (${who}), zbývá doplatit ${fmt(p.amount - amount, cur)}` }
      : amount > p.amount
        ? { icon: '✅', text: `uhrazeno ${fmt(amount, cur)} ${how} (${who}), o ${fmt(amount - p.amount, cur)} víc, než byl dluh` }
        : { icon: '✅', text: `dluh vyrovnán · ${fmt(amount, cur)} ${how} (${who})` });
  }
  // Převod dluhu: tady vznikne převod, který dluh vyrovná, a v cílové skupině opačný převod,
  // který tam stejný dluh založí. Do statistik útraty se ani jeden nepočítá.
  async function moveDebt(pay, target, f, t) {
    const amount = fmt(pay.amount, group.currency);
    const msg = `Převést dluh ${amount} do skupiny „${target.name}“? ${nameOf(group, pay.from)} bude dál dlužit ${nameOf(group, pay.to)}, jen v jiné skupině: tady dluh zmizí a tam se připočte.`;
    if (!(await ask(msg, { ok: 'Převést' }))) return;
    const pair = debtMove(group, target, pay, f, t);
    pair.out.cb = group.me || undefined;
    pair.in.cb = target.me || undefined;
    announce(group, `dluh ${amount} (${nameOf(group, pay.from)} → ${nameOf(group, pay.to)}) převeden do skupiny „${target.name}“`, 'paid', [pay.from, pay.to], '🔀');
    announce(target, `dluh ${amount} (${f.name} → ${t.name}) převeden ze skupiny „${group.name}“`, 'paid', [f.id, t.id], '🔀');
    setGroups((gs) => gs.map((g) => (
      g.id === group.id
        ? { ...logged(g, 'move', `dluh ${amount} (${nameOf(group, pay.from)} → ${nameOf(group, pay.to)}) převeden do skupiny „${target.name}“`), entries: [...g.entries, pair.out] }
      : g.id === target.id
        ? { ...logged(g, 'move', `dluh ${amount} (${f.name} → ${t.name}) převeden ze skupiny „${group.name}“`), entries: [...g.entries, pair.in] }
      : g)));
    close();
  }
  const needsWho = group && !group.members.some((m) => m.id === group.me);
  // Návod: úplně novému uživateli (po chvíli pořád žádná skupina) se ukáže jednou. Kdo už skupiny má, ten ho nepotřebuje;
  // znovu si ho může pustit v nastavení účtu.
  const [tour, setTour] = useState(false);
  useEffect(() => {
    if (!user) return;
    try { if (localStorage.getItem(TOUR_KEY)) return; } catch { return; }
    const t = setTimeout(() => {
      try { localStorage.setItem(TOUR_KEY, '1'); } catch {}
      if (ref.current.length) return;
      // Nováčkovi neukazujeme „co je nového“ ani zvláštní dotaz na notifikace, obojí je v návodu.
      try { localStorage.setItem(NEWS_KEY, NEWS_VERSION); localStorage.setItem(PUSH_ASKED, '1'); } catch {}
      setSheet(null);
      setTour(true);
    }, 1500);
    return () => clearTimeout(t);
  }, []);
  // Správci aplikace se přepracovaný návod ukáže jednou i se skupinami, aby viděl, co uvidí nováčci.
  useEffect(() => {
    if (!admin) return;
    try { if (localStorage.getItem(TOUR_KEY + 'Admin') === '2') return; localStorage.setItem(TOUR_KEY + 'Admin', '2'); } catch { return; }
    setSheet(null);
    setTour(true);
  }, [admin]);
  // Okno „Co je nového“: jednou na zařízení, a jen tomu, kdo už aplikaci používal (má v ní nějakou skupinu).
  useEffect(() => {
    if (!user || sheet || needsWho || tour) return;
    try { if (localStorage.getItem(NEWS_KEY) === NEWS_VERSION) return; } catch { return; }
    const t = setTimeout(() => {
      try { localStorage.setItem(NEWS_KEY, NEWS_VERSION); } catch {}
      if (ref.current.length) setSheet((cur) => cur || { type: 'news' });
    }, 700);
    return () => clearTimeout(t);
  }, [!!sheet, !!needsWho, tour]);
  // Při prvním spuštění na zařízení nabídneme zapnutí notifikací (jen jednou a jen tam, kde zapnout jdou).
  // Počkáme, až nic jiného nepřekáží: žádné otevřené okno ani výběr „Kdo jsi?“.
  useEffect(() => {
    if (!user || sheet || needsWho) return;
    try { if (localStorage.getItem(PUSH_ASKED)) return; } catch { return; }
    const t = setTimeout(async () => {
      if ((await pushState().catch(() => 'unsupported')) !== 'off') return;
      try { localStorage.setItem(PUSH_ASKED, '1'); } catch {}
      setSheet((cur) => cur || { type: 'pushask' });
    }, 1800);
    return () => clearTimeout(t);
  }, [!!sheet, !!needsWho]);
  // Propojení mého účtu s členem skupiny. Slouží i k opravě, když se někdo spároval špatně:
  // dosavadní „já“ se odpojí, a pokud je prázdné (vzniklo omylem, nemá žádný záznam), rovnou zmizí.
  function pickWho(id, newName) {
    const mine = { uid: user?.id };
    // Zadané jméno se shoduje s volným členem: propojíme s ním, druhého stejného nezakládáme.
    if (!id && newName) {
      const same = group.members.find((m) => normName(m.name) === normName(newName));
      if (same && !same.uid && !same.inactive) id = same.id;
      else if (same) return notify(`Člen „${same.name}“ už ve skupině je. Zvol prosím jiné jméno.`);
    }
    const taken = id && group.members.find((m) => m.id === id)?.uid;
    if (taken && taken !== user?.id) return notify('Tohoto člena si mezitím vybral někdo jiný. Vyber prosím jiného.');
    const used = new Set(group.entries.flatMap((e) => [e.paidBy, ...Object.keys(e.parts)]));
    const wasMine = (m) => !!user && m.uid === user.id && m.id !== id;
    const had = group.members.some(wasMine);
    // Odpojenému členovi nenecháme moje číslo účtu ani fotku, které se k němu při spárování propsaly.
    const unlink = (m) => ({ ...m, uid: undefined,
      iban: m.iban && m.iban === profile.iban ? undefined : m.iban,
      avatar: m.avatar && m.avatar === profile.avatar ? undefined : m.avatar });
    const rest = group.members.filter((m) => !(wasMine(m) && !used.has(m.id))).map((m) => (wasMine(m) ? unlink(m) : m));
    const who = id ? nameOf(group, id) : newName;
    if (!had) announce(group, `${who} se připojil(a) ke skupině`, 'joined', [], '👋', true);
    const joined = (g) => logged(g, 'join', had ? `změnil(a), kdo ve skupině je: teď ${who}`
      : id ? `připojil(a) se ke skupině jako ${who}` : `připojil(a) se ke skupině jako nový člen ${who}`);
    if (id) {
      putGroup(joined({ ...group, mu: later(group.mu), me: id,
        members: rest.map((m) => (m.id === id ? { ...m, ...mine, avatar: m.avatar || profile.avatar, iban: m.iban || profile.iban || undefined } : m)) }));
    } else {
      const m = { id: uid(), name: newName, avatar: profile.avatar, iban: profile.iban || undefined, ...mine };
      putGroup(joined({ ...group, mu: later(group.mu), me: m.id, members: [...rest, m] }));
      if (!profile.name) setProfile({ ...profile, name: newName });
    }
  }
  function saveProfile(p) {
    setProfile(p);
    // Jméno, fotka a číslo účtu se propíšou k „mému“ členovi ve všech skupinách.
    setGroups((gs) => gs.map((g) => {
      const me = g.members.find((m) => m.id === g.me);
      if (!me) return g;
      const name = p.name && (me.name === 'Já' || me.name === prof.name) ? p.name : me.name;
      const iban = p.iban !== (profile.iban || '') ? (p.iban || undefined) : me.iban;
      if (name === me.name && me.avatar === p.avatar && (me.iban || '') === (iban || '')) return g;
      return { ...g, mu: later(g.mu), members: g.members.map((m) => (m === me ? { ...m, name, avatar: p.avatar, iban } : m)) };
    }));
    close();
  }
  function exportAll() {
    downloadFile(`vyrovnano-vsechny-skupiny-${today()}.json`,
      JSON.stringify({ app: 'vyrovnano', exported: new Date().toISOString(), groups: groups.map(shared) }, null, 1));
  }
  function importSettleUp() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        const { group: g, imported, skipped } = parseSettleUp(decodeText(await file.arrayBuffer()), file.name);
        if (ref.current.some((x) => x.name === g.name) &&
            !(await ask(`Skupinu „${g.name}“ už máš. Importovat ji znovu jako další skupinu?`))) return;
        const id = user ? crypto.randomUUID() : uid();
        setGroups((gs) => [...gs, logged({ ...g, id, mu: clock() }, 'import', `skupina importována ze Settle Up (${plural(imported, 'záznam', 'záznamy', 'záznamů')})`)]);
        setGid(id);
        if (skipped) notify(`Načteno ${imported} záznamů. ${skipped} řádků se nepodařilo přečíst a bylo přeskočeno.`);
      } catch (e) {
        notify(e.message || 'Soubor se nepodařilo načíst.');
      }
    };
    input.click();
  }
  async function removeGroup(g) {
    if (user) {
      const others = g.members.some((m) => m.uid && m.uid !== user.id);
      const msg = others
        ? `Opustit skupinu „${g.name}“? Ztratíš k ní přístup, ostatním členům zůstane.`
        : `Smazat skupinu „${g.name}“ se všemi výdaji? Nikdo další k ní přístup nemá, takže zmizí úplně.`;
      if (!(await ask(msg))) return;
      if (g.remote) {
        try { await leaveRemote(g.id); } catch { return notify('Nepodařilo se. Zkus to znovu, až budeš online.'); }
      }
    } else if (!(await ask(`Opravdu smazat skupinu „${g.name}“ se všemi výdaji?`))) return;
    delete synced.current[g.id];
    setGroups((gs) => gs.filter((x) => x.id !== g.id));
    setGid(null);
    close();
  }
  // Obnova ze zálohy: záznamy ze zálohy dostanou nové časové razítko, aby při slučování
  // vyhrály nad novějším stavem; záznamy, které v záloze nejsou, se označí jako smazané.
  async function restoreBackup(at, label) {
    if (!canManage(group, user, admin)) return notify('Obnovit skupinu ze zálohy může jen ten, kdo ji založil.');
    if (!(await ask(`Obnovit skupinu do stavu z ${label}? Změny provedené po tomto čase zmizí všem členům.`))) return;
    try {
      const data = await getBackup(group.id, at);
      if (!data) throw new Error('nenalezeno');
      // Jedno razítko novější než cokoli ve skupině: obnovené záznamy i nová smazání tak při slučování vyhrají.
      const now = later(group.mu, ...group.entries.map((e) => e.u), ...Object.values(group.dead || {}), ...data.entries.map((e) => e.u));
      const keep = new Set(data.entries.map((e) => e.id));
      const dead = { ...(group.dead || {}) };
      for (const e of group.entries) if (!keep.has(e.id)) dead[e.id] = now;
      // Propojení členů s účty bereme ze současného stavu, ať nikdo nepřijde o přístup k „sobě“.
      const members = data.members.map((m) => ({ ...m, uid: group.members.find((x) => x.id === m.id)?.uid }));
      for (const m of group.members) if (m.uid && !members.some((x) => x.id === m.id)) members.push(m);
      putGroup(withMe({
        ...logged(group, 'restore', `skupina obnovena ze zálohy (${label})`), name: data.name, emoji: data.emoji, color: data.color, members, dead, mu: now,
        // Čas zálohy jde při synchronizaci na server (smí pak odebrat záznamy přidané po záloze); po uložení se smaže.
        restoreFrom: at,
        entries: data.entries.map((e) => ({ ...e, u: now })),
      }));
    } catch {
      notify('Zálohu se nepodařilo obnovit. Zkus to prosím znovu.');
    }
  }
  async function doReset() {
    if (!(await ask('Zrušit současný odkaz? Kdo ho má a ještě se nepřipojil, už se s ním nepřipojí.'))) return;
    try {
      const t = await resetInvite(group.id);
      if (/^[0-9a-f]{32}$/.test(t)) setGroups((gs) => gs.map((g) => (g.id === group.id ? { ...g, invite: t } : g)));
    } catch {
      notify('Nepodařilo se. Zkus to prosím znovu.');
    }
  }
  async function doKick(userId, name) {
    if (!(await ask(`Odebrat přístup: ${name || 'tento účet'}? Skupinu už neuvidí a starý odkaz přestane platit. Jeho výdaje ve skupině zůstanou.`))) return;
    try {
      const t = await kickRemote(group.id, userId);
      setGroups((gs) => gs.map((g) => (g.id !== group.id ? g : {
        ...g, mu: later(g.mu), invite: /^[0-9a-f]{32}$/.test(t) ? t : g.invite,
        members: g.members.map((m) => (m.uid === userId ? { ...m, uid: undefined } : m)),
      })));
    } catch {
      notify('Nepodařilo se. Zkus to prosím znovu.');
    }
  }
  async function logout(skipConfirm) {
    const dirty = groups.some((g) => sig(g) !== synced.current[g.id]);
    if (!skipConfirm && !(await ask(dirty
      ? 'Některé změny se ještě neodeslaly na server a odhlášením se ztratí. Opravdu se odhlásit?'
      : 'Odhlásit se z tohoto zařízení?', { ok: 'Odhlásit se' }))) return;
    // Po odhlášení sem nemají chodit zprávy tohoto účtu; zařízení ale zůstane k notifikacím přihlášené
    // a po dalším přihlášení se připojí samo (viz resumePush níže), nic se nemusí zapínat znovu.
    if (!skipConfirm) await pausePush(deletePushSub).catch(() => {});
    // Při odhlášení z tohoto zařízení mažeme i uložená data, ať je neuvidí další člověk u stejného telefonu.
    leaving.current = true;
    localStorage.removeItem(gkey);
    localStorage.removeItem(pkey);
    await signOut();
  }
  async function removeAccount() {
    if (!(await ask('Opravdu smazat účet? Skupiny, kde jsi jediný, zmizí. Tohle nejde vrátit.'))) return;
    try {
      await deleteAccount();
      await logout(true);
    } catch {
      notify('Účet se nepodařilo smazat. Zkus to prosím znovu.');
    }
  }

  return html`
    <div class="app wide">
      <div class="layout">
        <aside class=${'side' + (group ? ' has-group' : '')}>
          <${Home} groups=${groups} profile=${prof} account=${!!user} activeId=${gid} onOpen=${setGid}
            onNew=${() => setSheet({ type: 'group' })} onProfile=${() => setSheet({ type: 'profile' })}
            onSearch=${() => setSheet({ type: 'search', all: true })}
            onReorder=${(from, to) => setGroups((gs) => { const a = [...gs]; const [x] = a.splice(from, 1); a.splice(to, 0, x); return a; })}
            onSortByName=${() => setGroups((gs) => [...gs].sort((a, b) => a.name.localeCompare(b.name, 'cs', { sensitivity: 'base' })))}
            onJoin=${user ? join : null} />
        </aside>
        <section class=${'main-pane gc-' + (group?.color || 'teal')}>
          ${group
            ? html`<${GroupView} key=${group.id} group=${group}
            onBack=${() => setGid(null)}
            onEdit=${() => setSheet({ type: 'group', group })}
            onShare=${() => setSheet({ type: 'share' })}
            onAdd=${() => openWithKeyboard(() => setSheet({ type: 'entry' }))}
            onEntry=${(entry) => setSheet({ type: 'entry', entry })}
            onSearch=${() => setSheet({ type: 'search' })}
            onDelete=${(entry) => deleteEntry(entry.id)}
            onAll=${() => { allKeep.current = null; setSheet({ type: 'entries' }); }}
            onLog=${() => setSheet({ type: 'log' })}
            onMove=${groups.length > 1 ? (pay) => setSheet({ type: 'move', pay }) : null}
            onPay=${(pay) => setSheet({ type: 'pay', pay })} />`
            : html`<${Welcome} groups=${groups} name=${prof.name} />`}
        </section>
      </div>

<nav class="tabbar" aria-label="Hlavní nabídka">
        <button class=${!group && !sheet ? 'on' : ''} onClick=${() => { setSheet(null); setGid(null); }}><${Icon} name="home" /><span>Skupiny</span></button>
        <button class=${sheet?.type === 'search' ? 'on' : ''} onClick=${() => setSheet({ type: 'search', all: !group })}><${Icon} name="search" /><span>Hledat</span></button>
        ${/* U nové platby tlačítko nemá přepínač pro odezvu (hx): bral si kurzor a iPhone pak nevysunul klávesnici. */ ''}
        <button class="add" aria-label=${group ? 'Přidat platbu' : 'Nová skupina'} onClick=${() => (group ? openWithKeyboard(() => setSheet({ type: 'entry' })) : setSheet({ type: 'group' }))}>
          <span class="plus"><${Icon} name="plus" size=${26} /></span><span>${group ? 'Platba' : 'Skupina'}</span>${!group && hx()}
        </button>
        <button class=${sheet?.type === 'alldebts' ? 'on' : ''} onClick=${() => setSheet({ type: 'alldebts' })}><${Icon} name="swap" /><span>Dluhy</span></button>
        <button class=${sheet?.type === 'profile' ? 'on' : ''} onClick=${() => setSheet({ type: 'profile' })}><${Icon} name="user" /><span>Účet</span></button>
      </nav>

      ${sheet?.type === 'group' && html`
        <${Sheet} title=${sheet.group ? 'Upravit skupinu' : 'Nová skupina'} onClose=${close}>
          <${GroupForm} group=${sheet.group} profile=${prof} userId=${user?.id} admin=${admin} onSave=${saveGroupForm}
            locked=${!!sheet.group && !canManage(sheet.group, user, admin)}
            onWho=${sheet.group ? () => setSheet({ type: 'who' }) : null}
            deleteLabel=${!user ? 'Smazat skupinu' : sheet.group?.members.some((m) => m.uid && m.uid !== user.id) ? 'Opustit skupinu' : 'Smazat skupinu'}
            onDelete=${() => removeGroup(sheet.group)} onBackups=${() => setSheet({ type: 'backups' })}
            onRec=${sheet.group ? () => setSheet({ type: 'rec' }) : null} />
        <//>`}
      ${sheet?.type === 'entry' && group && html`
        <${Sheet} title=${sheet.entry?.mv ? 'Převedený dluh' : sheet.entry ? 'Upravit platbu' : 'Nová platba'} onClose=${close}>
          ${sheet.entry?.mv
            ? html`<${MovedInfo} group=${group} entry=${sheet.entry} other=${groups.find((g) => g.id === sheet.entry.mvg)}
                onDelete=${canDelete(group, sheet.entry, user, admin) ? () => deleteEntry(sheet.entry.id) : null} />`
            : html`<${EntryForm} group=${group} entry=${sheet.entry} repeat=${sheet.repeat}
                onSave=${(e, every) => saveEntry(e, undefined, 'entry', null, every)}
                onDelete=${sheet.entry && canDelete(group, sheet.entry, user, admin) ? () => deleteEntry(sheet.entry.id) : null} />`}
        <//>`}
      ${sheet?.type === 'entries' && group && html`
        <${Sheet} title="Všechny záznamy" onClose=${() => setSheet(null)}>
          <${AllEntries} group=${group} keep=${allKeep}
            onEntry=${(entry) => setSheet({ type: 'entry', entry, back: 'entries' })}
            onDelete=${(entry) => deleteEntry(entry.id)} />
        <//>`}
      ${sheet?.type === 'rec' && group && html`
        <${Sheet} title="Pravidelné výdaje" onClose=${close}>
          <${RecSheet} group=${group} onAdd=${() => openWithKeyboard(() => setSheet({ type: 'entry', repeat: 'month', back: 'rec' }))} onRemove=${removeRec} />
        <//>`}
      ${sheet?.type === 'log' && group && html`
        <${Sheet} title="Historie úprav" onClose=${close}>
          <${LogSheet} group=${group} />
        <//>`}
      ${sheet?.type === 'alldebts' && html`
        <${Sheet} title="Moje dluhy" onClose=${close}>
          <${AllDebts} groups=${groups} onOpen=${(id) => { close(); setGid(id); }} />
        <//>`}
      ${sheet?.type === 'search' && html`
        <${Sheet} title="Hledat" onClose=${close}>
          <${SearchSheet} groups=${sheet.all || !group ? groups : [group]} scopeName=${group?.name}
            onOpen=${(id, entry) => { setGid(id); setSheet({ type: 'entry', entry }); }} />
        <//>`}
      ${sheet?.type === 'move' && group && html`
        <${Sheet} title="Převést dluh" onClose=${close}>
          <${MoveSheet} group=${group} groups=${groups} pay=${sheet.pay} onMove=${(g, f, t) => moveDebt(sheet.pay, g, f, t)} />
        <//>`}
      ${tour && html`<${Tour} canGroup=${groups.length === 0}
        onDone=${(next) => { setTour(false); if (next === 'group') setSheet({ type: 'group' }); else if (next === 'security') setSheet({ type: 'profile', focus: 'security' }); }} />`}
      ${sheet?.type === 'news' && html`
        <${Sheet} title="Co je nového" onClose=${close}>
          <${NewsSheet} onDone=${close} onSettings=${() => setSheet({ type: 'profile', focus: 'push' })} />
        <//>`}
      ${sheet?.type === 'pushask' && html`
        <${Sheet} title="Notifikace" onClose=${close}>
          <${PushAsk} onDone=${close} />
        <//>`}
      ${sheet?.type === 'pay' && group && html`
        <${Sheet} title="Vyrovnat dluh" onClose=${close}>
          <${PaySheet} group=${group} pay=${sheet.pay} onSave=${(x) => payDebt(sheet.pay, x)} />
        <//>`}
      ${sheet?.type === 'share' && group && html`
        <${Sheet} title="Sdílení skupiny" onClose=${close}>
          <${ShareSheet} group=${group} user=${user} syncState=${syncState} onReset=${doReset} onKick=${doKick} />
        <//>`}
      ${sheet?.type === 'backups' && group && html`
        <${Sheet} title="Zálohy a export" onClose=${close}>
          <${BackupSheet} group=${group} user=${user} onRestore=${canManage(group, user, admin) ? restoreBackup : null} />
        <//>`}
      ${sheet?.type === 'profile' && html`
        <${Sheet} title="Nastavení účtu" onClose=${close}>
          <${ProfileSheet} focus=${sheet.focus} profile=${profile} user=${user} admin=${admin} groupCount=${groups.length} onSave=${saveProfile}
            onLogout=${() => logout()} onDeleteAccount=${removeAccount} onExportAll=${exportAll}
            onTour=${() => { setSheet(null); setTour(true); }}
            onImport=${() => { close(); importSettleUp(); }} />
        <//>`}
      ${sheet?.type === 'newpw' && html`
        <${Sheet} title="Nastav si nové heslo" onClose=${close}>
          <${PasswordForm} label="Uložit nové heslo" onDone=${() => setTimeout(close, 1200)} />
        <//>`}
      ${needsWho && !sheet && html`
        <${Sheet} title="Kdo jsi?" onClose=${() => setGid(null)}>
          <${WhoSheet} group=${group} profile=${prof} known=${known} onPick=${pickWho} />
        <//>`}
      ${sheet?.type === 'who' && group && html`
        <${Sheet} title="Kdo jsi?" onClose=${close}>
          <${WhoSheet} group=${group} profile=${prof} known=${known} userId=${user?.id} onPick=${pickWho} />
        <//>`}
    </div>
  `;
}

function Root() {
  const [sess, setSess] = useState(getSession());
  const [boot, setBoot] = useState(syncEnabled ? null : {});
  useEffect(() => onAuthChange(setSess), []);
  useEffect(() => {
    if (!syncEnabled) return;
    // Pozvánku otevřenou bez přihlášení si odložíme a použijeme hned po přihlášení.
    consumeUrl().then(setBoot).catch(() => setBoot({ error: 'Přihlášení se nepodařilo dokončit. Zkus to prosím znovu.' }));
    // Dvoufázové ověření mohlo být zapnuto nebo vypnuto na jiném zařízení; zjistíme to při startu a při návratu do aplikace.
    const check = () => { if (!document.hidden) refreshMfa().catch(() => {}); };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);

  // Ukázka návodu bez přihlášení (adresa končící #navod): jen k prohlédnutí, nic se neukládá.
  const [demo, setDemo] = useState(location.hash === '#navod');
  if (demo) return html`<${Tour} demo=${true} canGroup=${false} onDone=${() => { history.replaceState(null, '', location.pathname); setDemo(false); }} />`;
  if (!boot) return html`<div class="empty">Načítám…</div>`;
  if (syncEnabled && !sess) return html`<${AuthScreen} notice=${boot.error} /><${DialogHost} />`;
  if (syncEnabled && sess.mfa && !sess.mfa.ok) return html`<${MfaScreen} factorId=${sess.mfa.id} /><${DialogHost} />`;
  const user = syncEnabled ? sess.user : null;
  return html`<${App} key=${user?.id || 'local'} user=${user} recovery=${boot.type === 'recovery'} /><${DialogHost} />`;
}

// Úvodní animace při otevření aplikace. Nejdřív se nakreslí logo (asi 1,7 s), pak „odletí“ na své místo
// v záhlaví, pozadí se rozplyne a obsah aplikace se k tomu postupně vynoří a lišta vyjede zespodu.
function intro() {
  // Po automatickém přepnutí na novou verzi se úvodní animace nepřehrává podruhé.
  try {
    if (sessionStorage.getItem('vyrovnano.skipIntro')) { sessionStorage.removeItem('vyrovnano.skipIntro'); return; }
  } catch {}
  if (calm()) return;
  const body = document.body;
  const layer = document.createElement('div');
  layer.className = 'splash';
  body.appendChild(layer);
  // intro: obsah aplikace čeká schovaný a jeho animace stojí; intro-hold: skutečné logo v záhlaví je skryté, než doletí to animované.
  body.classList.add('intro', 'intro-hold');
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    const svg = layer.querySelector('svg');
    const target = [...document.querySelectorAll('.brand .logo img')].find((el) => el.getBoundingClientRect().width > 0);
    body.classList.add('intro-go');
    body.classList.remove('intro');
    setTimeout(() => body.classList.remove('intro-go'), 1200);
    if (svg && target) {
      const a = svg.getBoundingClientRect(), b = target.getBoundingClientRect();
      const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
      layer.classList.add('fly');
      svg.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${b.width / a.width})`;
      setTimeout(() => { body.classList.remove('intro-hold'); layer.remove(); }, 760);
    } else {
      body.classList.remove('intro-hold');
      layer.classList.add('out');
      setTimeout(() => layer.remove(), 450);
    }
  };
  const fallback = setTimeout(done, 2500);
  fetch('brand/logo-dark.svg').then((r) => r.text()).then((txt) => {
    const svg = new DOMParser().parseFromString(txt, 'image/svg+xml').documentElement;
    if (svg.nodeName !== 'svg') throw new Error('logo');
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    const [arrows, slash, word] = [...svg.children].filter((n) => n.nodeName !== 'title');
    arrows.children[0].setAttribute('class', 'sp-a sp-a1');
    arrows.children[1].setAttribute('class', 'sp-a sp-a2');
    slash.setAttribute('class', 'sp-slash');
    word.setAttribute('class', 'sp-word');
    [...word.children].forEach((p, i) => {
      p.setAttribute('class', 'sp-l');
      p.style.animationDelay = `${0.55 + i * 0.05}s`;
    });
    layer.appendChild(document.importNode(svg, true));
    clearTimeout(fallback);
    setTimeout(done, 1700);
  }).catch(() => { clearTimeout(fallback); done(); });
}
intro();

render(html`<${Root} />`, document.getElementById('root'));
// Start se povedl: pojistka v boot.js se vypne (jinak by po 12 vteřinách zkusila aplikaci načíst znovu).
try { window.vyrovnanoBooted && window.vyrovnanoBooted(); } catch {}

// Telefon: aplikace se nemá zvětšovat štípnutím ani dvojím klepnutím, stejně jako nativní.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

if ('serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  // Na pozadí se stáhla novější verze aplikace. Přepneme na ni sami, bez tlačítka:
  //  - hned, pokud se aplikace právě otevřela a ještě na nic nikdo nesáhl,
  //  - jinak při příštím návratu do aplikace (když není rozdělaný žádný formulář).
  // Rozdělaná data se neztratí: skupiny se průběžně ukládají v zařízení.
  let freshSince = Date.now(); // kdy se aplikace otevřela nebo se do ní uživatel naposledy vrátil
  let checkedAt = Date.now();
  let touched = false;
  let pending = false;
  for (const t of ['pointerdown', 'keydown']) addEventListener(t, () => { touched = true; }, { capture: true, passive: true });
  const applyUpdate = (force) => {
    try {
      // Pojistka proti opakovanému načítání dokola: nejvýš jednou za minutu (ťuknutí na tlačítko platí vždy).
      if (!force && Date.now() - Number(sessionStorage.getItem('vyrovnano.updated') || 0) < 60000) return;
      sessionStorage.setItem('vyrovnano.updated', String(Date.now()));
      sessionStorage.setItem('vyrovnano.skipIntro', '1');
    } catch {}
    location.reload();
  };
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'updated') return;
    if (!touched && Date.now() - freshSince < 10000 && !document.querySelector('.sheet, .dialog')) applyUpdate();
    else { pending = true; showUpdateBar(); }
  });
  // Když se nejde přepnout potichu (člověk zrovna něco dělá), nabídneme to lištou s tlačítkem.
  // Nic se neztratí: skupiny jsou uložené v zařízení; rozepsaný formulář si ale člověk má nejdřív dopsat.
  function showUpdateBar() {
    if (document.querySelector('.update-bar')) return;
    const bar = document.createElement('div');
    bar.className = 'update-bar';
    bar.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = '✨ Je tu nová verze';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Obnovit';
    btn.onclick = () => { btn.disabled = true; btn.textContent = 'Načítám…'; applyUpdate(true); };
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'update-later';
    later.setAttribute('aria-label', 'Později');
    later.textContent = '✕';
    later.onclick = () => bar.remove(); // přepne se samo při příštím návratu do aplikace
    bar.append(text, btn, later);
    document.body.append(bar);
  }
  // Otevřená aplikace se sama ptá na novou verzi každých pět minut, nejen při návratu z pozadí.
  setInterval(() => {
    if (document.visibilityState !== 'visible' || pending) return;
    checkedAt = Date.now();
    navigator.serviceWorker.controller?.postMessage({ type: 'check' });
  }, 300000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (pending && !document.querySelector('.sheet, .dialog')) return applyUpdate();
    // Telefon aplikaci často jen uspí. Při návratu se proto zeptáme, jestli není novější verze (nejvýš jednou za minutu).
    freshSince = Date.now();
    touched = false;
    if (Date.now() - checkedAt > 60000) {
      checkedAt = Date.now();
      navigator.serviceWorker.controller?.postMessage({ type: 'check' });
    }
  });
}
