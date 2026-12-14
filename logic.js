// Výpočty: všechny částky jsou celá čísla v haléřích (centech), aby se nic neztrácelo zaokrouhlováním.

export const CATS = [
  { id: 'food', e: '🍽️', n: 'Jídlo' },
  { id: 'groceries', e: '🛒', n: 'Nákup' },
  { id: 'coffee', e: '☕', n: 'Káva' },
  { id: 'drinks', e: '🍺', n: 'Pití' },
  { id: 'household', e: '🧽', n: 'Domácnost' },
  { id: 'gear', e: '🛠️', n: 'Vybavení' },
  { id: 'internet', e: '🌐', n: 'Internet' },
  { id: 'bills', e: '💡', n: 'Energie a služby' },
  { id: 'home', e: '🏠', n: 'Ubytování' },
  { id: 'transport', e: '🚗', n: 'Doprava' },
  { id: 'sport', e: '🎾', n: 'Sport' },
  { id: 'fun', e: '🎉', n: 'Zábava' },
  { id: 'gifts', e: '🎁', n: 'Dárky' },
  { id: 'health', e: '💊', n: 'Zdraví' },
  { id: 'deposit', e: '💰', n: 'Zálohy' },
  { id: 'wedding', e: '💍', n: 'Svatba cash' },
  { id: 'other', e: '📦', n: 'Ostatní' },
];

// Rozpoznání kategorie z názvu výdaje. Běží přímo v zařízení, nic se nikam neposílá.
// Pravidla jsou začátky slov bez diakritiky; platí první kategorie, která se trefí.
const RULES = [
  // Záloha má přednost před vším. „Svatba cash“ se pozná jen podle začátku názvu („Svatba – Novákovi“, „Cash – …“),
  // aby třeba „Benzin svatba“ zůstal v dopravě.
  ['deposit', 'zaloh|deposit|kauc'],
  ['wedding', '^svatb|^cash\\b|^wedding'],
  ['coffee', 'kav|kafe|kafi|kafc|coffee|espress|latte|cappuc|costa|tchibo|starbucks|nespresso|mot mot|kyselac|flat ?white|americano|lungo|macchiat|kavarn|cafe\\b|caffe|matcha|chai\\b|caj\\b|caje\\b|cajovn'],
  ['health', 'lekarn|leky|lek\\b|vitamin|elektrolyt|electrolyt|doktor|zubar|vilgain|protein|lekar|nemocnic|pohotovost|recept|ibalgin|paralen|naplast|brufen|kapky|mast\\b|masaz|fyzio|optik|bryle|cock[yu]|ockovan|test na'],
  ['gifts', 'dar\\b|darek|dark[yu]|darec|narozenin|kytk|kvetin|vanoc|svatebni dar|dar na|prani\\b|pranic|kytic|buket|mikulas|jezisek|valentyn'],
  ['internet', 'internet'],
  ['bills', 'energi|elektrin|elektrik|plyn\\b|vodne|najem|najm|doplatek|poplat|pojist|netflix|spotify|predplat|tarif|elektrina|vodne a stocne|teplo\\b|svj\\b|fond oprav|zalohy na energ|o2\\b|t-mobile|tmobile|vodafone|hbo|disney|apple music|icloud|youtube premium|hypotek|splatk|dan\\b|dane\\b'],
  ['sport', 'padel|tenis|fotbal|squash|badminton|bowling|posilovn|fitko|fitness|lyz|skipas|plavan|bazen|golf|volejbal|basket|hokej|florbal|joga|yoga|pilates|crossfit|beh\\b|zavod|startovn|lezen|stena lezeck|boulder|kolo\\b|cyklo|brusl|snowboard|permanentk|trener|kurt\\b'],
  ['fun', 'kino|vstupen|listk|koncert|ples\\b|festival|divadl|wellness|sauna|hry\\b|hra\\b|unikov|party|zabav|entertain|muzeum|galeri|vystav|zoo\\b|aquapark|akvapark|lanov|motokar|laser ?game|escape|kulecnik|sipky|karaoke|diskot|klub\\b|club\\b|rave|stand ?up|cirkus|pout\\b|kolotoc|vylet|exkurz'],
  ['transport', 'benzin|nafta|phm|tankov|uber|bolt\\b|taxi|vlak|jizden|letenk|parkov|dalnic|mhd|autobus|cesta|pokut|transport|doprav|fuel|benzink|natankov|tank\\b|shell\\b|omv\\b|mol\\b|orlen|eurooil|liftago|leo express|regiojet|flixbus|ceske drahy|jizdn|listek na|metro|tramvaj|salin|lodenk|trajekt|myto|znamk|pujcovn.* aut|rekola|nextbike|kolobezk|lime\\b|letadl|ryanair|wizz|servis aut|pneu|stk\\b|myck'],
  ['drinks', 'pivo|piva\\b|pivk|vino|vina\\b|vinec|drink|bar\\b|hospod|alkohol|rum\\b|gin\\b|prosecc|koktejl|panak|shot|ginger|piti|pivec|pivecko|pivni|plzen|pilsner|kozel\\b|birell|radler|cider|aperol|spritz|mojito|whisk|vodk|tequil|slivovic|becherovk|jager|fernet|sampan|sekt|burcak|svarak|svarene|punc|limonad|limo\\b|cola\\b|kofola|dzus|juice|smoothie|redbull|red bull|energetak|monster|mineralk|vinotek|vinarn|pub\\b|napoj|tonic|rundu|runda|rundy'],
  ['groceries', 'nakup|lidl|billa|tesco|kaufland|penny|globus|potravin|rohlik|kosik|makro|supermarket|grocer|albert|coop\\b|zabka|jednota|norma\\b|flop\\b|hruska\\b|vecerk|trznic|trh\\b|trhy\\b|farmar|reznictv|zelinar|spar\\b|interspar|sklizeno|countrylife'],
  ['food', 'restaur|obed|vecer|snidan|pizz|burger|sushi|poke|wolt|foodora|jidl|bistro|kebab|vietnam|pho\\b|asie|mexik|mechik|salsa|saigon|palacink|wafl|chalk|mcdonald|kfc|ramen|japchae|svacin|zmrzlin|dort|food|baget|polevk|gril|pad ?thai|thai|thaj|kari\\b|curry|nudl|ryz[eio]|rizek|rizk|gulas|svickov|knedl|hranolk|smazak|smazen|pecen|kure|kuraci|steak|zebr|krid|hotdog|hot dog|parek|langos|trdl|tortill|burrit|taco|quesadill|nachos|wrap|sendvic|sandwich|toast|chlebic|oblozen|bagel|croissant|kolac|buchta|buchty|kobli|donut|muffin|zakusek|cukrarn|pekarn|pekar|pecivo|rohlik[yu]?\\b|salat|testovin|spaget|lasagn|rizot|gnocchi|ravioli|bolones|carbonar|tatarak|bramborak|halusk|pirohy|dumpling|knedlick|gyoza|bao\\b|bun ?bo|bun ?cha|banh|dim ?sum|tapas|paell|falafel|hummus|gyros|shawarma|kimchi|bibimbap|tempur|udon|sashimi|nigiri|maki\\b|bowl|brunch|menu|menicko|jidelna|kantyn|bufet|obcerstv|street ?food|fastfood|fast food|bageterie|subway|burger ?king|\\bbk\\b|mekac|mcd|popeyes|dominos|pizza hut|ugo\\b|bolt food|dameji|dame jidlo|rozvoz|donask|take ?away|hody|hostina|raut|catering|popcorn|chips|bramburk|susenk|cokolad|bonbon|sladkost|dezert|kolacek|lívan|livan|vdolk|ovoce|zelenin|maso\\b|syr\\b|sunka|vajic|vejce|chleb|chleba|majka|pastik|jogurt'],
  ['home', 'ubytov|accommod|airbnb|booking|hotel|chat[auye]\\b|chalup|apartm|hostel|kemp|penzion|pension|chata\\b|chaty\\b|ubytko|nocleh|glamping|resort'],
  ['household', 'dm\\b|drogerie|uterk|pytl|mydl|houbic|sanytol|cistic|praci|toalet|airwick|vune|osvezov|uklid|uklizec|tepovan|kuchyn|prkynk|nuz\\b|pribor|talir|misk|sklenic|vidlic|filtr|odpad|drogeri|ubrousk|zarovk|led\\b|jar\\b|savo|persil|ariel|avivaz|tablety do myck|toaletak|papirov.* uterk|kapesnik|houbick|smetak|mop\\b|rossmann|teta\\b|svick'],
  ['gear', 'batoh|brasn|kufr|regal|router|kamer|microsd|sd kart|zebrik|pohovk|gauc|vysavac|stativ|slider|box|hub\\b|usb|kabel|platn|sten[ay]\\b|bauhaus|hornbach|obi\\b|penetrac|vymalb|barv|kotv|narad|nabyt|stul\\b|zidl|monitor|ps5|konzol|desk[ay]\\b|ikea'],
].map(([id, words]) => [id, new RegExp('\\b(?:' + words + ')')]);

export function guessCategory(text) {
  const t = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  for (const [id, re] of RULES) if (re.test(t)) return id;
  return 'other';
}
// „Učení“ z historie skupiny: když název začíná stejným slovem jako některý dřívější záznam,
// vezme se kategorie, kterou měl ten nejnovější (včetně ručně vybrané). Nic se nikam neposílá.
const firstWord = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().split(/[^a-z0-9]+/)[0] || '';
export function learnedCategory(entries, text) {
  const w = firstWord(text);
  if (w.length < 3) return '';
  let best = null;
  for (const e of entries) {
    if (e.kind === 'transfer' || firstWord(e.title) !== w) continue;
    if (!best || (e.c || e.u || 0) > (best.c || best.u || 0)) best = e;
  }
  const c = best ? catOf(best) : '';
  return c && c !== 'other' ? c : '';
}
// Kategorie záznamu; kde chybí, odhadne se z názvu (platí i pro starší a importované výdaje).
export function catOf(e) {
  if (!e.category || e.category === 'other') return guessCategory(e.title);
  // Starší importy řadily kávu pod „Pití“; kde název jasně mluví o kávě, opravíme to.
  if (e.category === 'drinks' && guessCategory(e.title) === 'coffee') return 'coffee';
  // Než vznikly kategorie Zálohy a Svatba, padaly tyhle záznamy do Dárků; podle názvu je přeřadíme.
  if (e.category === 'gifts' && ['deposit', 'wedding'].includes(guessCategory(e.title))) return guessCategory(e.title);
  return e.category;
}
// Vlastní kategorie skupin: { id, e (ikona), n (název), k (klíčová slova) }. Aby je šlo dohledat odkudkoli jen podle id,
// drží se v jednom seznamu, který aplikace obnoví při každé změně skupin.
const custom = new Map();
export function registerCats(groups) {
  custom.clear();
  for (const g of groups) for (const c of g.cats || []) custom.set(c.id, c);
}
// Úpravy kategorií ve skupině (catx): { o: pořadí id, s: řazení 'manual' | 'abc' | 'pop',
// b: { id vestavěné kategorie: { e: ikona, n: název, k: klíčová slova, h: skrytá } } }.
// Ikona a název se berou podle skupiny, která je právě otevřená (nastavuje aplikace); mimo skupinu platí výchozí.
let activeX = null;
export function setCatGroup(group) { activeX = group?.catx?.b || null; }
const BASE = new Map(CATS.map((c) => [c.id, c]));
export const isBuiltin = (id) => BASE.has(id);
const withOver = (c, o) => (o && (o.e || o.n) ? { ...c, e: o.e || c.e, n: o.n || c.n } : c);
export const cat = (id) => custom.get(id) || withOver(BASE.get(id) || CATS[CATS.length - 1], activeX?.[BASE.has(id) ? id : 'other']);
// Všechny kategorie skupiny v pořadí, jaké si skupina nastavila. Skryté jen na vyžádání; „Ostatní“ skrýt nejde.
export function groupCats(group, hidden = false) {
  const x = group?.catx || {};
  const b = x.b || {};
  let list = [...(group?.cats || []).map((c) => ({ id: c.id, e: c.e, n: c.n, k: c.k || [] })),
    ...CATS.map((c) => ({ ...withOver(c, b[c.id]), k: b[c.id]?.k || [], h: c.id !== 'other' && !!b[c.id]?.h, builtin: true }))];
  if (x.s === 'abc') list.sort((p, q) => p.n.localeCompare(q.n, 'cs', { sensitivity: 'base' }));
  else if (x.s === 'pop') {
    const n = {};
    for (const e of group.entries || []) if (e.kind !== 'transfer') { const c = catOf(e); n[c] = (n[c] || 0) + 1; }
    list = list.map((c, i) => [c, i]).sort((p, q) => (n[q[0].id] || 0) - (n[p[0].id] || 0) || p[1] - q[1]).map((p) => p[0]);
  } else if (Array.isArray(x.o) && x.o.length) {
    const at = new Map(x.o.map((id, i) => [id, i]));
    list = list.map((c, i) => [c, i]).sort((p, q) => (at.has(p[0].id) ? at.get(p[0].id) : 1000 + p[1]) - (at.has(q[0].id) ? at.get(q[0].id) : 1000 + q[1])).map((p) => p[0]);
  }
  return hidden ? list : list.filter((c) => !c.h);
}
export const catHidden = (group, id) => id !== 'other' && !!group?.catx?.b?.[id]?.h;
const fold = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
// Kategorie podle klíčových slov skupiny: slovo musí v názvu začínat (stačí začátek slova, takže „balíček“ najde i „balíčky“);
// krátká slova do tří písmen (třeba „FA“) musí sedět celá. „^slovo“ = jen na začátku názvu.
export function customCategory(group, text) {
  const t = fold(text);
  if (!t) return '';
  // Vlastní kategorie mají přednost, pak klíčová slova, která si skupina přidala k vestavěným kategoriím.
  const extra = Object.entries(group?.catx?.b || {}).filter(([id, o]) => BASE.has(id) && !o.h && o.k?.length).map(([id, o]) => ({ id, k: o.k }));
  for (const c of [...(group?.cats || []), ...extra]) {
    for (const raw of c.k || []) {
      const k = fold(raw);
      if (!k) continue;
      if (k[0] === '^' ? t.startsWith(k.slice(1)) : new RegExp('(?:^|[^a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (k.length <= 3 ? '(?![a-z0-9])' : '')).test(t)) return c.id;
    }
  }
  return '';
}
// Často používané začátky názvů ve skupině („Záloha – …“, „Balíček – …“), které se nabídnou při psaní nového záznamu.
// Bere vlastní kategorie skupiny a k nim začátky, které se v názvech opakují aspoň třikrát
// (část před pomlčkou, nebo celý krátký název). Vrací [{ label, e }] seřazené podle abecedy.
export function titleStarts(group) {
  const seen = new Map();
  for (const e of group.entries) {
    if (e.kind === 'transfer' || e.mv) continue;
    const parts = String(e.title || '').split(/\s+[-–—]\s*|\s*[-–—]\s+/);
    const p = parts[0].trim();
    if (p.length < 2 || p.length > 30 || (parts.length < 2 && p.split(/\s+/).length > 3)) continue;
    const k = fold(p);
    const s = seen.get(k) || { n: 0, forms: {} };
    s.n++;
    s.forms[p] = (s.forms[p] || 0) + 1;
    seen.set(k, s);
  }
  const out = (group.cats || []).map((c) => ({ label: c.n, e: c.e, id: c.id }));
  const have = new Set(out.map((o) => fold(o.label)));
  const auto = [...seen.entries()].filter(([k, s]) => s.n >= 3 && !have.has(k) && !customCategory(group, k))
    .sort((a, b) => b[1].n - a[1].n).slice(0, 12 - Math.min(out.length, 8));
  for (const [, s] of auto) {
    const form = Object.entries(s.forms).sort((a, b) => b[1] - a[1])[0][0];
    const label = form[0].toUpperCase() + form.slice(1);
    out.push({ label, e: cat(guessCategory(label)).e });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, 'cs', { sensitivity: 'base' }));
}
// Zpětné zařazení: záznamy, jejichž název odpovídá klíčovým slovům vlastní kategorie, do ní přesune.
export function applyCats(group, now = clock()) {
  let n = 0;
  const entries = group.entries.map((e) => {
    if (e.kind === 'transfer') return e;
    const c = customCategory(group, e.title);
    if (!c || e.category === c) return e;
    n++;
    return { ...e, category: c, u: Math.max(now, (e.u || 0) + 1) };
  });
  return n ? { ...group, entries, moved: n } : group;
}

export const CURRENCIES = ['CZK', 'EUR', 'USD', 'GBP', 'PLN', 'HUF', 'CHF'];

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/* ---------- Časová razítka změn ---------- */
// Při slučování z více zařízení vyhrává novější razítko (u záznamu `u`, u nastavení skupiny `mu`, u smazání `dead`).
// Hodiny zařízení ale můžou jít špatně. Proto: 1) čas opravíme o rozdíl proti serveru, když ho známe (setClockSkew),
// 2) nové razítko je vždy aspoň o 1 ms větší než to, které přepisuje – úprava tak vyhraje i na zařízení, kterému hodiny jdou pozadu.
// Ověřený rozdíl si pamatujeme i v zařízení (vyrovnano.clock = { skew, at }), platí CLOCK_TTL od ověření.
// Jinak by po každém spuštění bez připojení byly hodiny neověřené: úprava z telefonu s hodinami napřed
// by dostala budoucí razítko a po připojení (už s ověřenými hodinami) by tiše prohrála.
const CLOCK_KEY = 'vyrovnano.clock';
export const CLOCK_TTL = 7 * 864e5;
let skew = 0, known = false;
// Kotva pro poznání ručně přenastavených hodin: čas zařízení a monotónní čas (performance.now) v okamžiku ověření.
let anchor = null;
const mark = () => { anchor = typeof performance !== 'undefined' ? { wall: Date.now(), mono: performance.now() } : null; };
// Posunuly se hodiny zařízení od ověření jinak než monotónní čas (o víc než minutu)? Pak někdo hodiny přenastavil
// – nebo zařízení spalo (performance.now během spánku často stojí), to rozlišit nejde. Ohlásí to jednou a kotvu posune.
// Volající (sync.js, checkClock) pak hodiny hned znovu ověří proti serveru.
export function clockJumped(limit = 60000) {
  if (!anchor) return false;
  const d = (Date.now() - anchor.wall) - (performance.now() - anchor.mono);
  if (Math.abs(d) <= limit) return false;
  mark();
  return true;
}
// Rozdíl proti serveru (ms). Neplatná hodnota = rozdíl neznáme (server_time ještě neodpověděl).
export const setClockSkew = (ms) => {
  known = Number.isFinite(ms);
  skew = known ? Math.round(ms) : 0;
  if (known) mark(); else anchor = null;
  try {
    if (known) localStorage.setItem(CLOCK_KEY, JSON.stringify({ skew, at: Date.now() + skew }));
    else localStorage.removeItem(CLOCK_KEY);
  } catch {}
};
// Načte uložený rozdíl (při startu aplikace). `at` je čas ověření podle serveru, porovnává se s opraveným časem.
export function loadClock() {
  try {
    const c = JSON.parse(localStorage.getItem(CLOCK_KEY));
    if (c && Number.isFinite(c.skew) && Number.isFinite(c.at) && Math.abs(Date.now() + c.skew - c.at) < CLOCK_TTL) {
      skew = Math.round(c.skew);
      known = true;
      mark();
    }
  } catch {}
}
loadClock();
export const clock = () => Date.now() + skew;
// Jsou hodiny ověřené proti serveru? Jen pak smíme cizí razítko prohlásit za „z budoucnosti“ – zařízení,
// kterému hodiny jdou pozadu, by jinak za budoucí považovalo i úplně správná razítka ostatních.
export const clockKnown = () => known;
// Razítko víc než FUTURE_MAX v budoucnosti je neplatné (zařízení se špatnými hodinami): s ním se nesoupeří,
// prohraje s každou platnou verzí téhož záznamu (sync.js, resolveFuture; na serveru fix_future).
export const FUTURE_MAX = 10 * 60000;
// Razítko pro změnu, která přepisuje stav s razítky `prev` (jedno nebo víc čísel). Neplatná budoucí razítka
// se nepočítají – nová úprava pak dostane platný čas a vyhraje nad verzí, kterou server srovnal.
// Dokud hodiny nejsou ověřené, počítá se každé razítko (nová úprava je pak vždy o 1 ms novější než přepisovaná).
export const later = (...prev) => {
  const now = clock(), max = known ? now + FUTURE_MAX : Infinity;
  return Math.max(now, ...prev.map((p) => (Number.isFinite(p) && p <= max ? p + 1 : 0)));
};

export const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

// Tisíce oddělujeme tečkou (10.000 Kč), desetinná místa čárkou.
export function fmt(cents, currency) {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat('cs-CZ', {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100).replace(/[\s\u00a0\u202f](?=\d)/g, '.');
}

// Text částky do pole: "10000,5" → "10.000,5". Tečky bere jako oddělovače tisíců, čárku jako desetinnou.
export function groupAmount(v) {
  let t = String(v).replace(/\s/g, '');
  // Jediná tečka, za kterou nejsou přesně tři číslice, je desetinná (třeba vložené "2.5").
  if (!t.includes(',') && /^\d*\.\d*$/.test(t) && !/^\d{1,3}\.\d{3}$/.test(t)) t = t.replace('.', ',');
  t = t.replace(/\./g, '');
  const i = t.indexOf(',');
  const whole = (i < 0 ? t : t.slice(0, i)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return i < 0 ? whole : whole + ',' + t.slice(i + 1).replace(/,/g, '');
}

// Počítání přímo v poli s částkou: „250+180“, „3×120“, „1.000−15÷2“. Znaménka se sjednotí na + − × ÷
// (z klávesnice projde i * x / : a obyčejná pomlčka), každé číslo se zformátuje zvlášť.
// `typing` = text právě psaný do pole, kde jsou tečky jen naše oddělovače tisíců.
export const hasOp = (str) => /[+−×÷]/.test(String(str || ''));
export function groupExpr(v, typing) {
  const t = String(v ?? '').replace(/\s/g, '').replace(/[*xX]/g, '×').replace(/[/:]/g, '÷').replace(/[-–]/g, '−')
    .replace(/[^0-9.,+−×÷]/g, '').replace(/^[+−×÷]+/, '').replace(/[+−×÷]+(?=[+−×÷])/g, '');
  return t.split(/([+−×÷])/).map((p, i) => (i % 2 || !p ? p : groupAmount(typing ? p.replace(/\./g, '') : p))).join('');
}
// Výsledek výrazu jako číslo (ne haléře). Násobení a dělení má přednost; nedopsaný konec („250+“) se nepočítá.
export function calc(str) {
  const parts = groupExpr(str).replace(/[+−×÷]$/, '').split(/([+−×÷])/);
  const num = (p) => parseFloat(p.replace(/\./g, '').replace(',', '.'));
  const sum = [];
  let cur = num(parts[0] || '');
  if (!Number.isFinite(cur)) return NaN;
  let sign = 1;
  for (let i = 1; i < parts.length; i += 2) {
    const op = parts[i], n = num(parts[i + 1] || '');
    if (!Number.isFinite(n)) return NaN;
    if (op === '×') cur *= n;
    else if (op === '÷') cur /= n;
    else { sum.push(sign * cur); sign = op === '+' ? 1 : -1; cur = n; }
  }
  sum.push(sign * cur);
  return sum.reduce((x, y) => x + y, 0);
}

export function parseAmount(str) {
  const n = calc(str);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

// Rozdělí `total` podle vah tak, aby součet seděl přesně na haléř (metoda největších zbytků).
// Haléře, které po dělení zbudou, jdou nejdřív plátci (`first`), stejně jako v Settle Up.
// Pořadí je pevně dané (podle id), aby na všech zařízeních vyšlo totéž.
export function allocate(total, weights, first) {
  const ids = Object.keys(weights).filter((k) => weights[k] > 0).sort();
  const sum = ids.reduce((s, k) => s + weights[k], 0);
  const out = {};
  if (!sum || !total) return out;
  let used = 0;
  const rem = ids.map((id) => {
    const exact = (total * weights[id]) / sum;
    const fl = Math.floor(exact);
    out[id] = fl;
    used += fl;
    return { id, r: exact - fl };
  });
  rem.sort((a, b) => (b.id === first) - (a.id === first) || b.r - a.r || (a.id < b.id ? -1 : 1));
  for (let i = 0; i < total - used; i++) out[rem[i % rem.length].id]++;
  return out;
}

// Částka záznamu přepočtená do měny skupiny.
export const baseAmount = (e) => Math.round(e.amount * (e.rate || 1));
// Kolik z daného záznamu připadá na koho (v měně skupiny).
export const shares = (e) => allocate(baseAmount(e), e.parts, e.paidBy);

// Kladný zůstatek = má dostat, záporný = dluží.
export function balances(group) {
  const b = Object.fromEntries(group.members.map((m) => [m.id, 0]));
  for (const e of group.entries) {
    const s = shares(e);
    // Příjem (např. prodej společné věci) je opak výdaje: kdo peníze přijal, dluží podíly ostatním.
    const sign = e.kind === 'income' ? -1 : 1;
    b[e.paidBy] = (b[e.paidBy] || 0) + sign * baseAmount(e);
    for (const id in s) b[id] = (b[id] || 0) - sign * s[id];
  }
  return group.currency === 'CZK' ? wholeCrowns(b) : b;
}

// Koruny zaokrouhlíme na celé (haléři se neplatí): do 49 haléřů dolů, od 50 nahoru.
// Součet musí zůstat nula, takže korunu, která zaokrouhlením vznikne nebo zmizí,
// vrátíme tomu, komu zaokrouhlení pomohlo nejvíc. Pořadí je pevné (podle id), aby všude vyšlo totéž.
export function wholeCrowns(bal) {
  const ids = Object.keys(bal).sort();
  const r = {};
  let diff = 0;
  for (const id of ids) {
    r[id] = Math.round(bal[id] / 100) * 100;
    diff += r[id];
  }
  const gain = (id) => r[id] - bal[id];
  for (let n = 0; diff !== 0 && n < ids.length * 2; n++) {
    const up = diff > 0;
    const pick = ids.reduce((best, id) => (up ? gain(id) > gain(best) : gain(id) < gain(best)) ? id : best, ids[0]);
    r[pick] += up ? -100 : 100;
    diff += up ? -100 : 100;
  }
  return r;
}

// Co záznam znamená pro mě – jediné místo, které určuje barvu a znaménko u řádku. Kladné = zelená, záporné = červená, 0 = netýká se mě.
// Pravidlo (Filip, 25. 11. 2026): řádek má vždy ukazovat skutečný směr peněz z mého pohledu, nikdy účetní změnu zůstatku.
//  - splátka dluhu (převod): přišly mi peníze = plus; poslal jsem je = minus,
//  - výdaj: zaplatil jsem za ostatní = plus (vrátí se mi); někdo platil za mě = minus (dlužím),
//  - příjem: přijal ho někdo jiný a mám z něj podíl = plus (dostanu); přijal jsem ho já a část patří ostatním = minus (dlužím jim),
//  - převod dluhu mezi skupinami (mv): peníze netečou; věřiteli plus (dostane), dlužníkovi minus (dluží).
export function myImpact(e, me) {
  if (!me) return 0;
  const base = baseAmount(e);
  if (e.kind === 'transfer') {
    const to = Object.keys(e.parts || {})[0];
    if (e.mv) return e.paidBy === me ? base : to === me ? -base : 0;
    return to === me ? base : e.paidBy === me ? -base : 0;
  }
  const net = (e.paidBy === me ? base : 0) - (shares(e)[me] || 0);
  return e.kind === 'income' ? -net : net;
}

// Navrhne co nejméně plateb: největší dlužník platí největšímu věřiteli.
export function settle(bal) {
  const debt = [], cred = [];
  for (const id in bal) {
    if (bal[id] < 0) debt.push({ id, v: -bal[id] });
    else if (bal[id] > 0) cred.push({ id, v: bal[id] });
  }
  const out = [];
  while (debt.length && cred.length) {
    debt.sort((a, b) => b.v - a.v);
    cred.sort((a, b) => b.v - a.v);
    const d = debt[0], c = cred[0];
    const amount = Math.min(d.v, c.v);
    out.push({ from: d.id, to: c.id, amount });
    d.v -= amount;
    c.v -= amount;
    if (!d.v) debt.shift();
    if (!c.v) cred.shift();
  }
  return out;
}

// Převod dluhu mezi skupinami. `pay` = { from: dlužník, to: věřitel, amount } ve zdrojové skupině,
// `debtorIn` a `creditorIn` jsou titíž lidé v cílové skupině. Vrací dva provázané záznamy:
//  out (do zdrojové skupiny)  – dlužník „zaplatil“ věřiteli, takže tam dluh zmizí,
//  in  (do cílové skupiny)    – věřitel „půjčil“ dlužníkovi, takže tam stejný dluh vznikne.
// Směr se nikdy neotáčí: kdo dlužil, dluží dál, jen v jiné skupině.
export function debtMove(source, target, pay, debtorIn, creditorIn, now = clock()) {
  const mv = uid();
  const base = { kind: 'transfer', amount: pay.amount, rate: 1, mode: 'equal', category: 'other', date: today(), u: now, c: now, mv };
  return {
    out: { ...base, id: uid(), mvd: 'out', mvg: target.id, currency: source.currency,
      title: `Převedeno do skupiny „${target.name}“`.slice(0, 120), paidBy: pay.from, parts: { [pay.to]: 1 } },
    in: { ...base, id: uid(), mvd: 'in', mvg: source.id, currency: target.currency,
      title: `Převedeno ze skupiny „${source.name}“`.slice(0, 120), paidBy: creditorIn.id, parts: { [debtorIn.id]: 1 } },
  };
}

// Oslovení: křestní jméno v 5. pádu (Filip → Filipe, Patrik → Patriku, Vašek → Vašku, Petr → Petře).
// Pravidla pokrývají běžná česká jména; co nepoznají (přezdívky s číslicemi, cizí tvary), nechají beze změny.
const VOC_KEEP = new Set(['ester', 'dagmar', 'miriam', 'ingrid', 'karin', 'rut', 'ruth', 'judit', 'edit', 'nikol', 'nicol',
  'carmen', 'ellen', 'elen', 'helen', 'karen', 'dolores', 'agnes', 'ines', 'iris', 'doris', 'lilian', 'vivien', 'marlen',
  'sharon', 'kim', 'rachel', 'ráchel', 'abigail', 'mercedes', 'vanes']);
const VOC_DROP_E = new Set(['pavel', 'karel', 'havel']);
const VOWELS = 'aeiouyáéíóúýěů';
export function vocative(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  if (!/^\p{L}{2,}$/u.test(first)) return first;
  const low = first.toLowerCase();
  if (VOC_KEEP.has(low)) return first;
  const cut = (n, add) => first.slice(0, first.length - n) + add;
  const last = low.slice(-1), last2 = low.slice(-2), last3 = low.slice(-3);
  if (last === 'a') return cut(1, 'o'); // Honza → Honzo, Jana → Jano
  if ('eiíyýoóuúůéěá'.includes(last)) return first; // Jiří, Marie, Hugo
  if (last3 === 'něk') return cut(3, 'ňku'); // Zdeněk → Zdeňku
  if (last3 === 'děk') return cut(3, 'ďku'); // Luděk → Luďku
  if (last3 === 'těk') return cut(3, 'ťku');
  if (last2 === 'ek' || last2 === 'ěk') return cut(2, 'ku'); // Vašek → Vašku
  if (last2 === 'ec') return cut(2, 'če'); // Vavřinec → Vavřinče
  if (last2 === 'el') return VOC_DROP_E.has(low) ? cut(2, 'le') : first + 'i'; // Pavel → Pavle, Daniel → Danieli
  if (last2 === 'ch' || 'kgh'.includes(last)) return first + 'u'; // Patrik → Patriku, Oldřich → Oldřichu
  if (last === 'r') return VOWELS.includes(low.slice(-2, -1)) ? first + 'e' : cut(1, 'ře'); // Viktor → Viktore, Petr → Petře
  if ('šžčřjcňťďsxz'.includes(last)) return first + 'i'; // Tomáš → Tomáši, Ondřej → Ondřeji
  return first + 'e'; // Filip → Filipe, Albert → Alberte, Michal → Michale
}

export function stats(group) {
  const byCat = {}, consumed = {}, paid = {};
  let total = 0;
  for (const e of group.entries) {
    // Příjem (např. prodej společné věci) celkovou útratu snižuje.
    if (e.kind === 'income') total -= baseAmount(e);
    if (e.kind !== 'expense') continue;
    const base = baseAmount(e);
    total += base;
    const c = catOf(e);
    byCat[c] = (byCat[c] || 0) + base;
    paid[e.paidBy] = (paid[e.paidBy] || 0) + base;
    const s = shares(e);
    for (const id in s) consumed[id] = (consumed[id] || 0) + s[id];
  }
  return { total, byCat, consumed, paid };
}

// České číslo účtu (např. 19-123456789/0800) nebo IBAN -> IBAN. Vrací '' když to nejde.
export function toIban(input) {
  const s = String(input || '').replace(/\s/g, '').toUpperCase();
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return s;
  const m = s.match(/^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/);
  if (!m) return '';
  const bban = m[3] + (m[1] || '').padStart(6, '0') + m[2].padStart(10, '0');
  const check = 98n - (BigInt(bban + '123500') % 97n); // "CZ00" -> 12 35 00
  return 'CZ' + String(check).padStart(2, '0') + bban;
}

// Řetězec pro český standard QR Platba.
// QR platba bez zprávy pro příjemce: do banky se předvyplní jen účet, částka a měna (Filip, 26. 11. 2026: žádný předepsaný předmět platby).
export function spayd(iban, cents, currency) {
  return `SPD*1.0*ACC:${iban}*AM:${(cents / 100).toFixed(2)}*CC:${currency}`;
}

export function dateLabel(iso) {
  const t = today();
  if (iso === t) return 'Dnes';
  const y = new Date(Date.now() - 864e5);
  const yIso = new Date(y.getTime() - y.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (iso === yIso) return 'Včera';
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('cs-CZ', {
    day: 'numeric',
    month: 'long',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

export function seed() {
  const [a, b, c, d] = [uid(), uid(), uid(), uid()];
  const all = { [a]: 1, [b]: 1, [c]: 1, [d]: 1 };
  const t = today();
  const E = (o) => ({ id: uid(), kind: 'expense', currency: 'CZK', rate: 1, mode: 'equal', parts: all, date: t, ...o });
  return {
    id: uid(),
    name: 'Chata Krkonoše (ukázka)',
    emoji: '🏔️',
    currency: 'CZK',
    me: a,
    members: [
      { id: a, name: 'Já', iban: '123456789/0800' },
      { id: b, name: 'Petra' },
      { id: c, name: 'Tomáš' },
      { id: d, name: 'Klára' },
    ],
    entries: [
      E({ title: 'Ubytování', amount: 720000, paidBy: a, category: 'home' }),
      E({ title: 'Nákup na víkend', amount: 184500, paidBy: b, category: 'groceries' }),
      E({ title: 'Benzín', amount: 120000, paidBy: c, category: 'transport', mode: 'shares', parts: { [a]: 1, [c]: 1, [d]: 2 } }),
      E({ title: 'Večeře v Polsku', amount: 32000, currency: 'PLN', rate: 5.7, paidBy: d, category: 'food' }),
    ],
  };
}

/* ---------- Pravidelné výdaje ---------- */
const pad = (n) => String(n).padStart(2, '0');
// Další termín po `date`: o týden později, nebo stejný den v dalším měsíci (31. se v kratším měsíci zkrátí na poslední den).
export function nextDue(date, every, day) {
  const [y, m, d] = date.split('-').map(Number);
  if (every === 'week') {
    const t = new Date(Date.UTC(y, m - 1, d + 7));
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
  }
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const len = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${pad(nm)}-${pad(Math.min(day || d, len))}`;
}
// Razítko automaticky zapsaného pravidelného záznamu. Starší verze aplikace dávaly 8:00 UTC v den termínu
// (ráno ještě „v budoucnosti“); sync.js takové razítko u nezměněného záznamu převede na tohle (legacyRec).
export const recStamp = (date) => Date.parse(date + 'T00:00:00Z') - 864e5;
// Zapíše do skupiny všechny pravidelné výdaje, jejichž termín už nastal, a posune jim další termín.
// Vrací tutéž skupinu, když není co dělat. Záznam má pevné id (šablona + datum) a pevný čas úpravy,
// takže když ho ve stejnou chvíli vytvoří dvě zařízení, nezdvojí se, a ručně smazaný se nevrátí.
export function runRecurring(g, now = today()) {
  if (!g.rec?.length || !g.rec.some((r) => r.next <= now)) return g;
  const ids = new Set(g.members.map((m) => m.id));
  const have = new Set(g.entries.map((e) => e.id));
  const added = [], log = [];
  const rec = g.rec.map((r) => {
    if (r.next > now || !ids.has(r.paidBy)) return r;
    const parts = Object.fromEntries(Object.entries(r.parts).filter(([k]) => ids.has(k)));
    let next = r.next;
    for (let i = 0; i < 36 && next <= now; i++) {
      const id = `${r.id}-${next.replace(/-/g, '')}`;
      // Pevné razítko úpravy, na všech zařízeních stejné a vždy v minulosti (den před termínem, 00:00 UTC):
      // budoucí razítko by bylo neplatné a ruční smazání by se mohlo vrátit. Čas zadání (c) a historie zůstávají v 8:00 UTC.
      const t = recStamp(next), shown = Date.parse(next + 'T08:00:00Z');
      if (Object.keys(parts).length && !have.has(id) && !(g.dead?.[id] >= t)) {
        have.add(id);
        added.push({ id, kind: r.kind, title: r.title, amount: r.amount, currency: r.currency, rate: r.rate, paidBy: r.paidBy,
          mode: r.mode, parts, category: r.category, date: next, u: t, c: shown, rid: r.id });
        log.push({ id: `r${id}`, t: shown, n: 'Automaticky', a: 'add', text: `pravidelný ${r.kind === 'income' ? 'příjem' : r.kind === 'transfer' ? 'převod' : 'výdaj'} „${r.title}“ (${fmt(r.amount, r.currency)})` });
      }
      next = nextDue(next, r.every, r.day);
    }
    return { ...r, next };
  });
  const seen = new Set((g.log || []).map((x) => x.id));
  if (!rec.some((r, i) => r !== g.rec[i])) return g; // jen šablony s plátcem, který už ve skupině není
  return { ...g, rec, mu: later(g.mu), entries: [...g.entries, ...added],
    log: [...(g.log || []), ...log.filter((x) => !seen.has(x.id))].sort((a, b) => a.t - b.t).slice(-300) };
}

// Práva ve skupině (totéž hlídá server): nastavení skupiny mění jen ten, kdo ji založil, nebo správce aplikace.
// Bez účtu a u skupiny, která ještě není na serveru, smí uživatel všechno.
export const canManage = (g, user, admin) => !user || !g || !g.remote || !!g.owner || !!admin;
// Záznam smí smazat ten, kdo ho zadal (u starších záznamů bez autora ten, kdo platil), a kdo smí skupinu spravovat.
export const canDelete = (g, e, user, admin) => canManage(g, user, admin) || (!!g.me && (e.cb || e.paidBy) === g.me);
