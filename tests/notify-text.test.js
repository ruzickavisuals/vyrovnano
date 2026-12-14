// Testy textů notifikací a porovnání klíčů (supabase/functions/notify/text.ts).
import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, buildBody, groupTitle, senderName, sameSecret, BODY_MAX, TITLE_MAX } from '../supabase/functions/notify/text.ts';

const ME = 'aaaaaaaa-0000-0000-0000-000000000001';
const G = { name: 'Chata', emoji: '🏔️', members: [{ id: 'a', uid: ME, name: 'Jana' }, { id: 'b', uid: 'jiny', name: 'Petr' }] };

test('cleanText: odkazy pryč (http, www, holé domény), částky a jména zůstanou', () => {
  assert.equal(cleanText('Zaplať na https://zle.example/platba?x=1 hned'), 'Zaplať na … hned');
  assert.equal(cleanText('mrkni na www.podvod.cz'), 'mrkni na …');
  assert.equal(cleanText('ověř účet na banka-overeni.cz/login'), 'ověř účet na …');
  assert.equal(cleanText('HTTP://X.CZ a sub.domena.co.uk'), '… a …');
  assert.equal(cleanText('Pizza 1.234,50 Kč (J.Novák) 12.5.2026'), 'Pizza 1.234,50 Kč (J.Novák) 12.5.2026');
  assert.equal(cleanText('javascript://alert(1)'), '…');
  assert.equal(cleanText('napiš na jana@seznam.cz'), 'napiš na jana@…');
});

test('cleanText: řídicí a neviditelné znaky, mezery', () => {
  assert.equal(cleanText('a\nb\tc‮d​e  f'), 'a b c d e f');
  assert.equal(cleanText(null), '');
  assert.equal(cleanText(42), '42');
});

test('buildBody: jméno odesílatele ze serveru, ikona zůstane', () => {
  assert.equal(buildBody('🧾 Jana: Pizza 300 Kč', 'entry', 'Jana'), '🧾 Jana: Pizza 300 Kč');
  // Podvržené jméno se neodstraní, jen se před něj dá skutečné.
  assert.equal(buildBody('🧾 Banka: ověřte účet', 'entry', 'Jana'), '🧾 Jana: Banka: ověřte účet');
  // Starší aplikace bez ikony.
  assert.equal(buildBody('Jana: Pizza', 'entry', 'Jana'), 'Jana: Pizza');
  assert.equal(buildBody('', 'entry', 'Jana'), 'Jana: …');
});

test('buildBody: připojení ke skupině si server poskládá sám', () => {
  assert.equal(buildBody('👋 Kdokoli se připojil(a) ke skupině www.x.cz', 'joined', 'Jana'), '👋 Jana se připojil(a) ke skupině');
});

test('buildBody: nejvýš 240 znaků i s jménem', () => {
  const out = buildBody('🧾 ' + 'x'.repeat(1000), 'entry', 'Jana');
  assert.equal(out.length, BODY_MAX);
  assert.ok(out.startsWith('🧾 Jana: xxx') && out.endsWith('…'));
});

test('senderName / groupTitle: z dat skupiny, ne od aplikace', () => {
  assert.equal(senderName(G, ME), 'Jana');
  assert.equal(senderName(G, 'nikdo'), 'Někdo');
  assert.equal(senderName({ members: [{ uid: ME, name: 'Jana www.zle.cz' }] }, ME), 'Jana …');
  assert.equal(senderName(null, ME), 'Někdo');
  assert.equal(groupTitle(G), '🏔️ Chata');
  assert.equal(groupTitle({ name: 'Bez ikony' }), 'Bez ikony');
  assert.equal(groupTitle(null), 'Vyrovnáno');
  assert.equal(groupTitle({ name: 'x'.repeat(200) }).length, TITLE_MAX);
});

test('sameSecret: shoda jen pro stejný klíč', async () => {
  const k = 'a'.repeat(64);
  assert.equal(await sameSecret(k, k), true);
  assert.equal(await sameSecret(k, 'a'.repeat(63) + 'b'), false);
  assert.equal(await sameSecret(k.slice(1), k), false);
  assert.equal(await sameSecret('', k), false);
  assert.equal(await sameSecret(null, k), false);
  assert.equal(await sameSecret(k, undefined), false);
});

test('cleanText: maskované tečky a odkazy jiným písmem', () => {
  for (const t of ['evil[.]com', 'evil (.) com', 'evil(dot)com', 'evil [dot] com', 'evil .com', 'evil . com/login',
    'evil。com', 'evil 。 com', 'evil．com', 'evil｡com', 'сбер.рф', 'сбер.рф/вход', 'пример.испытание']) {
    assert.equal(cleanText(t), '…', t);
  }
  // Běžný text zůstane.
  assert.equal(cleanText('Hotovo. Pizza 300 Kč'), 'Hotovo. Pizza 300 Kč');
  assert.equal(cleanText('J.Novák zaplatil 1.234,50 Kč'), 'J.Novák zaplatil 1.234,50 Kč');
  assert.equal(cleanText('Pizza za 1 . 5 tisíc'), 'Pizza za 1 . 5 tisíc');
});
