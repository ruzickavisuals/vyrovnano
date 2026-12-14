// Texty notifikací a porovnání tajných klíčů. Bez závislostí, aby šel soubor otestovat i mimo Deno (tests/notify-text.test.js).
// Nadpis ani jméno odesílatele nepřebíráme od aplikace: podvržená zpráva („Banka: ověřte účet na …“) by jinak
// vypadala jako od skupiny. Server je skládá z dat skupiny v databázi; od aplikace bere jen text a ten čistí.

export const BODY_MAX = 240;
export const TITLE_MAX = 80;

// Odkazy pryč: http(s)://…, www.…, a holé domény (něco.cz, a.b.com/cesta, i za @ v e-mailu, i сбер.рф).
// Koncovka domény je buď z písmen a–z, nebo z písmen jiného než latinského písma. Částky jako 1.234,50 se tak
// nedotknou a ani jména s tečkou a diakritikou („J.Novák“: za koncovkou nesmí být další písmeno).
const URL_RE = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*|(?<![\p{L}\p{N}-])(?:[\p{L}\p{N}-]+\.)+(?:[a-z]{2,24}|(?:(?!\p{Script=Latin})\p{L}){2,24})(?![\p{L}\p{N}])(?:[/:?#]\S*)?/giu;
// Tečky, kterými se odkazy maskují: ideografické a plnošířkové tečky, „[.]“, „(dot)“, mezera před tečkou („evil .com“, „evil . com“).
// Běžná věta („Hotovo. Pizza“) mezeru před tečkou nemá, takže zůstane.
const DOT_RE = /\s*[\u3002\uFF0E\uFF61]\s*|\s*[[({]\s*(?:\.|dot|tečka)\s*[\])}]\s*|(?<=[\p{L}\p{N}])\s+\.\s*(?=\p{L})/giu;
// Řídicí znaky a neviditelné formátovací znaky (obrácení směru textu apod.) nahradíme mezerou.
const CONTROL_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

// Vyčistí text od aplikace: bez odkazů, bez řídicích znaků, mezery srovnané.
export function cleanText(text: unknown): string {
  return String(text ?? "")
    .replace(CONTROL_RE, " ")
    .replace(DOT_RE, ".")
    .replace(URL_RE, "…")
    .replace(/(?:…\s*){2,}/g, "… ")
    .replace(/\s+/g, " ")
    .trim();
}

type Member = { id?: unknown; uid?: unknown; name?: unknown };
type Group = { name?: unknown; emoji?: unknown; members?: unknown };
const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// Jméno odesílatele podle dat skupiny (člen propojený s účtem volajícího), jinak „Někdo“.
export function senderName(group: Group | null | undefined, me: string): string {
  const members = Array.isArray(group?.members) ? (group!.members as Member[]) : [];
  const m = members.find((x) => x && typeof x === "object" && x.uid === me);
  return short(cleanText(m?.name) || "Někdo", 40);
}

// Nadpis: ikona a název skupiny z databáze.
export function groupTitle(group: Group | null | undefined): string {
  const name = cleanText(group?.name) || "Vyrovnáno";
  const emoji = cleanText(group?.emoji).slice(0, 16);
  return short(emoji ? `${emoji} ${name}` : name, TITLE_MAX);
}

// Ikona na začátku textu (aplikace ji posílá jako první „slovo“).
const ICON_RE = /^([^\p{L}\p{N}\s„"(]{1,16})\s+/u;

// Text notifikace: [ikona] Jméno ze serveru: text. Když aplikace na začátek dala jméno odesílatele („Jana: …“),
// odstraní se, jen pokud se shoduje se jménem ze serveru (jinak zůstane jako součást textu, takže se nic nepodvrhne).
// Připojení ke skupině si server poskládá celé sám.
export function buildBody(text: unknown, type: string, sender: string): string {
  if (type === "joined") return short(`👋 ${sender} se připojil(a) ke skupině`, BODY_MAX);
  let t = cleanText(text);
  let icon = "";
  const m = t.match(ICON_RE);
  if (m) { icon = m[1]; t = t.slice(m[0].length); }
  if (t.startsWith(`${sender}: `)) t = t.slice(sender.length + 2);
  return short(`${icon ? icon + " " : ""}${sender}: ${t || "…"}`, BODY_MAX);
}

// Porovnání tajného klíče v konstantním čase: porovnávají se otisky SHA-256 (stejně dlouhé) bajt po bajtu,
// takže z doby odpovědi nejde uhádnout, kolik znaků klíče sedí.
export async function sameSecret(given: string | null | undefined, want: string | null | undefined): Promise<boolean> {
  if (!given || !want) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(want)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
