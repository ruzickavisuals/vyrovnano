// Nastavení testu v prohlížeči (Playwright). Spuštění: npx playwright test -c tests/e2e/playwright.config.mjs
// Aplikace běží v ukázkovém režimu z dočasné kopie (demo-server.sh), jen na localhostu. Test sám blokuje každý
// požadavek mimo localhost (smoke.spec.mjs). Nic se nikam nenahrává: bez stopy a videa, snímek obrazovky jen při
// selhání a jen do složky test-results v počítači (v CI artefakt GitHub Actions, viz .github/workflows/kontrola.yml).
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PORT || 8123);

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.mjs$/,
  outputDir: '../../test-results',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Pixel 7'],
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 375, height: 800 },
    locale: 'cs-CZ',
    timezoneId: 'Europe/Prague',
    // Bez úvodní animace a bez service workeru (jinak by test mohl běžet nad starou kopií z mezipaměti).
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    command: 'sh demo-server.sh',
    cwd: '.',
    env: { PORT: String(PORT) },
    url: `http://127.0.0.1:${PORT}/index.html`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
