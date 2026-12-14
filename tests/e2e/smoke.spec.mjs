// Kouřový test v prohlížeči, ukázkový režim (bez účtu, nic se nikam neposílá).
// Projde hlavní cesty: ukázková skupina, nová platba všemi třemi způsoby dělení (a změna zůstatků), Vyrovnat s QR kódem,
// Přehled, Upravit skupinu a dotaz na rozpracované změny, Moje dluhy, hledání, účet.
// Test selže při jakékoli chybě v konzoli nebo nezachycené výjimce na stránce.
// Soukromí: každý požadavek mimo localhost se zablokuje (nejen Supabase, ale i kurzy měn, písma a cokoli dalšího).
import { test, expect } from '@playwright/test';

const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;

test('ukázkový režim: hlavní cesty bez chyb', async ({ page }) => {
  const errors = [];
  const blocked = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (LOCAL.test(url) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    blocked.push(url.replace(/[?#].*$/, ''));
    return route.abort('blockedbyclient');
  });
  page.on('pageerror', (e) => errors.push(`výjimka: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // Chyba načtení zablokovaného vnějšího zdroje není chyba aplikace (zablokovali jsme ho my); místní chyby načtení ano.
    const at = m.location()?.url || '';
    if (/ERR_BLOCKED_BY_CLIENT/.test(m.text()) || (at && !LOCAL.test(at) && /Failed to load resource/.test(m.text()))) return;
    errors.push(`konzole: ${m.text()}`);
  });

  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Hlavní nabídka' });
  await expect(nav).toBeVisible();

  // Ukázková skupina.
  await page.locator('.group-row', { hasText: 'Chata Krkonoše' }).click();
  await expect(page.getByRole('button', { name: 'Upravit skupinu' })).toBeVisible();

  // Zůstatky v záložce Dluhy (řádek „Já“), aby šlo ověřit, že nová platba něco změnila.
  const myBalance = async () => {
    await page.locator('.tabs').getByRole('button', { name: 'Dluhy' }).click();
    const row = page.locator('.p-debts .bal-row', { hasText: 'Já' }).first();
    await expect(row).toBeVisible();
    const text = (await row.locator('.bal-val').innerText()).trim();
    await page.locator('.tabs').getByRole('button', { name: 'Výdaje' }).click();
    return text;
  };

  // Nová platba všemi třemi způsoby dělení.
  for (const mode of ['Rovným dílem', 'Podíly', 'Přesné částky']) {
    const before = await myBalance();
    await nav.getByRole('button', { name: 'Přidat platbu' }).click();
    const sheet = page.getByRole('dialog', { name: 'Nová platba' });
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Částka').fill('1234');
    await sheet.getByPlaceholder('např. Večeře').fill(`Test ${mode}`);
    await sheet.locator('.seg').getByRole('button', { name: mode, exact: true }).click();
    if (mode === 'Podíly') {
      // První člen dostane o podíl víc.
      await sheet.locator('.stepper').first().getByRole('button', { name: '+' }).click();
    }
    if (mode === 'Přesné částky') {
      // Jednomu napíšeme částku, zbytek se dopočítá ostatním.
      await sheet.locator('input.mini').first().fill('400');
    }
    const add = sheet.getByRole('button', { name: /^Přidat/ });
    await expect(add).toBeEnabled();
    await add.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText(`Test ${mode}`).first()).toBeVisible();
    expect(await myBalance(), `zůstatek se po platbě „${mode}“ nezměnil`).not.toBe(before);
  }

  // Vyrovnat dluh s QR kódem.
  await page.locator('.tabs').getByRole('button', { name: 'Dluhy' }).click();
  await page.locator('.p-debts').getByRole('button', { name: 'Vyrovnat' }).first().click();
  const pay = page.getByRole('dialog', { name: 'Vyrovnat dluh' });
  await expect(pay).toBeVisible();
  await pay.getByRole('button', { name: 'Zavřít' }).click();
  await expect(pay).toBeHidden();
  // QR kód: platba „Já“ dlužníkovi je jen u dluhu někomu s číslem účtu; ověříme, že se QR vykreslí aspoň v jednom okně Vyrovnat.
  let qr = false;
  const buttons = page.locator('.p-debts').getByRole('button', { name: 'Vyrovnat' });
  for (let i = 0; i < await buttons.count() && !qr; i++) {
    await buttons.nth(i).click();
    const dlg = page.getByRole('dialog', { name: 'Vyrovnat dluh' });
    await expect(dlg).toBeVisible();
    qr = await dlg.locator('img[src^="data:image"]').first().isVisible({ timeout: 3000 }).catch(() => false);
    await dlg.getByRole('button', { name: 'Zavřít' }).click();
    await expect(dlg).toBeHidden();
  }
  expect(qr, 'v žádném okně Vyrovnat se nevykreslil QR kód').toBe(true);

  // Přehled.
  await page.locator('.tabs').getByRole('button', { name: 'Přehled' }).click();
  await expect(page.locator('.p-stats').getByRole('heading', { name: 'Přehled' })).toBeVisible();

  // Upravit skupinu: změna názvu, zavření → dotaz na rozpracované změny → Pokračovat → Zavřít → Zahodit.
  await page.getByRole('button', { name: 'Upravit skupinu' }).click();
  const form = page.getByRole('dialog', { name: 'Upravit skupinu' });
  await expect(form).toBeVisible();
  await form.getByPlaceholder('např. Dovolená Chorvatsko').fill('Chata – změněno v testu');
  await form.getByRole('button', { name: 'Zavřít' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('rozpracované změny');
  await ask.getByRole('button', { name: 'Pokračovat v psaní' }).click();
  await expect(form).toBeVisible();
  await form.getByRole('button', { name: 'Zavřít' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Zahodit' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText('Chata – změněno v testu')).toHaveCount(0);

  // Moje dluhy.
  await nav.getByRole('button', { name: 'Dluhy' }).click();
  const debts = page.getByRole('dialog', { name: 'Moje dluhy' });
  await expect(debts).toBeVisible();
  await debts.getByRole('button', { name: 'Zavřít' }).click();

  // Hledání: najde platbu z testu a zvýrazní shodu.
  await nav.getByRole('button', { name: 'Hledat' }).click();
  const search = page.getByRole('dialog', { name: 'Hledat' });
  await search.getByLabel('Hledat', { exact: true }).fill('Podíly');
  await expect(search.locator('mark').first()).toBeVisible();
  await search.getByRole('button', { name: 'Zavřít' }).click();

  // Účet.
  await nav.getByRole('button', { name: 'Účet' }).click();
  const account = page.getByRole('dialog', { name: 'Nastavení účtu' });
  await expect(account).toBeVisible();
  await expect(account.locator('.app-version')).toContainText('Verze');
  await account.getByRole('button', { name: 'Zavřít' }).click();

  if (blocked.length) console.log(`Zablokované požadavky mimo localhost: ${[...new Set(blocked)].join(', ')}`);
  expect(errors, 'chyby v konzoli nebo na stránce').toEqual([]);
});
