// Pojistka startu. Běží dřív než aplikace a hlídá, že opravdu naběhla.
// Když start selže (chyba při načítání souborů) nebo se do 12 vteřin nic neukáže, smaže uložené soubory aplikace
// a načte ji znovu ze sítě, nejvýš dvakrát za sebou. Data skupin se nemažou, ta jsou uložená jinde.
(function () {
  var KEY = 'vyrovnano.boot';
  var done = false;
  var tries = 0;
  try { tries = Number(sessionStorage.getItem(KEY) || 0); } catch (e) {}

  function splash(text, button) {
    var el = document.getElementById('boot');
    if (!el) return;
    el.textContent = '';
    var p = document.createElement('p');
    p.textContent = text;
    el.appendChild(p);
    if (button) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Zkusit znovu';
      b.onclick = function () { try { sessionStorage.removeItem(KEY); } catch (e) {} done = false; tries = 0; recover(true); };
      el.appendChild(b);
    }
  }

  function wipe() {
    var jobs = [];
    try {
      if (navigator.serviceWorker) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); }));
      if (window.caches) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }));
    } catch (e) {}
    var all = Promise.all(jobs).catch(function () {});
    return Promise.race([all, new Promise(function (res) { setTimeout(res, 3000); })]);
  }

  function recover(force) {
    if (done) return;
    done = true;
    if (!force && tries >= 2) return splash('Aplikaci se nepodařilo spustit. Zkontroluj připojení k internetu.', true);
    try { sessionStorage.setItem(KEY, String(tries + 1)); } catch (e) {}
    splash('Načítám…');
    // Bez připojení se uložené soubory nemažou (jinak by aplikace offline nenaběhla vůbec), jen se zkusí znovu načíst.
    (navigator.onLine === false ? Promise.resolve() : wipe()).then(function () { location.reload(); });
  }

  // Aplikace zavolá po prvním vykreslení.
  window.vyrovnanoBooted = function () {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    var el = document.getElementById('boot');
    if (el) el.remove();
  };

  // Chyba souboru aplikace (nenačtený nebo vadný modul) před dokončením startu.
  window.addEventListener('error', function (e) {
    var t = e && e.target;
    if (t && t.tagName === 'SCRIPT') return recover();
    if (e && e.filename && e.filename.indexOf(location.origin) === 0) recover();
  }, true);
  var timer = setTimeout(recover, 12000);
  // Po třech vteřinách aspoň napíše, že se načítá, ať obrazovka nikdy není jen prázdná.
  setTimeout(function () { if (!done) splash('Načítám…'); }, 3000);
})();
