// QR kód pro platbu (vlastní kodér, bez knihovny z internetu) a české číslo účtu z IBAN.
import { html, useState, useEffect } from '../vendor/preact-htm.js';

async function makeQr(text) {
  const mod = await import('../vendor/qrcode.js');
  const q = mod.default(0, 'M');
  q.addData(text);
  q.make();
  return q.createDataURL(8, 16);
}

function Qr({ text, alt }) {
  const [src, setSrc] = useState('');
  const [err, setErr] = useState(false);
  useEffect(() => {
    makeQr(text).then(setSrc).catch(() => setErr(true));
  }, [text]);
  return src
    ? html`<img src=${src} alt=${alt} />`
    : html`<p class="muted">${err ? 'QR kód se nepodařilo vytvořit (jsi offline?).' : 'Vytvářím QR kód…'}</p>`;
}

// Číslo účtu v českém tvaru (předčíslí-číslo/kód banky) z IBANu; u zahraničních účtů vrací null.
function czAccount(iban) {
  if (!/^CZ\d{22}$/.test(iban || '')) return null;
  const prefix = iban.slice(8, 14).replace(/^0+/, '');
  return `${prefix ? prefix + '-' : ''}${iban.slice(14).replace(/^0+/, '')}/${iban.slice(4, 8)}`;
}

export { Qr, czAccount };
