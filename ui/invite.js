// Pozvánka do skupiny: kód z adresy nebo vloženého textu a jeho úschova v zařízení (přežije přihlášení).


const JKEY = 'vyrovnano.join';
// Pozvánka otevřená před přihlášením. Držíme ji v zařízení 7 dní, aby přežila přihlášení přes Google,
// potvrzení e-mailu v novém panelu i zavření prohlížeče, a použijeme ji hned po přihlášení.
const stashJoin = (t) => { try { localStorage.setItem(JKEY, JSON.stringify({ t, at: Date.now() })); } catch {} };
const clearJoin = () => { try { localStorage.removeItem(JKEY); sessionStorage.removeItem(JKEY); } catch {} };
function stashedJoin() {
  try {
    const j = JSON.parse(localStorage.getItem(JKEY));
    if (j && /^[a-f0-9]{32}$/.test(j.t) && Date.now() - j.at < 7 * 864e5) return j.t;
  } catch {}
  return null;
}
// Pozvánka, která se vrátila v adrese z přihlášení (viz back() v auth.js): uložíme ji a adresu vyčistíme.
// Kód pozvánky v adrese. Hledáme ho kdekoli za ? i za #, protože některé aplikace (Messenger, Instagram)
// si do odkazu přidávají vlastní sledovací přívěsky a přesný tvar adresy tím rozbijí.
// Vrací kód, null (v adrese žádná pozvánka není), nebo false (pozvánka tam je, ale poškozená či neúplná).
function urlInvite() {
  let raw = location.search + location.hash;
  try { raw = decodeURIComponent(raw); } catch {}
  if (!/join=/i.test(raw)) return null;
  const m = raw.match(/join=([a-f0-9]{32})(?![a-f0-9])/i);
  return m ? m[1].toLowerCase() : false;
}
// Z vloženého textu (celý odkaz nebo jen kód) vytáhne kód pozvánky.
const inviteToken = (text) => (String(text).toLowerCase().match(/(?:join=|^\s*)([a-f0-9]{32})(?![a-f0-9])/) || [])[1] || null;

export { stashJoin, clearJoin, stashedJoin, urlInvite, inviteToken };
