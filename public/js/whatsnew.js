// The pop-up of the newest update: shown once per browser, never again after it
// is dismissed (close button, Esc, click outside, or either link).
//
// "Dismissed" is kept twice. localStorage works at once and offline. The cookie
// is set by the server, because Safari erases localStorage, and any cookie made
// by a script, after seven days without a visit; one that came from the server
// stays. If the browser keeps neither, the pop-up does not open at all: showing
// it on every page would be worse than not showing it.
(function () {
  'use strict';
  var me = document.currentScript, id = me.dataset.id, KEY = 'neoradar.updates', dlg = document.getElementById('whatsnew');

  function local() { try { return (localStorage.getItem(KEY) || '').split('~').filter(Boolean); } catch (e) { return []; } }
  function cookie() { var m = document.cookie.match(/(?:^|;\s*)nr_updates=([^;]*)/); return m ? decodeURIComponent(m[1]).split('~').filter(Boolean) : []; }
  function seen() { return local().indexOf(id) >= 0 || cookie().indexOf(id) >= 0; }
  function remembers() {
    try { localStorage.setItem(KEY + '.test', '1'); localStorage.removeItem(KEY + '.test'); return true; } catch (e) { return navigator.cookieEnabled; }
  }
  function save() {
    var l = local(); if (l.indexOf(id) < 0) l.push(id);
    try { localStorage.setItem(KEY, l.slice(-20).join('~')); } catch (e) { /* the cookie will do */ }
    if (cookie().indexOf(id) < 0 && navigator.cookieEnabled) fetch('/api/updates/seen/' + encodeURIComponent(id), { method: 'POST', keepalive: true }).catch(function () {});
  }

  if (seen()) return save();                       // refills whichever copy is missing
  if ('read' in me.dataset) return save();         // the updates page itself: it has been read
  if (!dlg || !dlg.showModal || !remembers()) return;

  function open() {
    if (dlg.open || seen()) return;
    var img = dlg.querySelector('img'); img.src = img.dataset.src;
    dlg.showModal(); dlg.focus();
  }
  // Behind the pop-up the map must not react to keys meant for it
  dlg.tabIndex = -1;
  dlg.addEventListener('keydown', function (e) { e.stopPropagation(); });
  dlg.addEventListener('close', save);
  dlg.addEventListener('click', function (e) {
    var a = e.target.closest('a');
    if (a) {
      save();
      if (a.dataset.go && window.radarGo) { e.preventDefault(); dlg.close(); window.radarGo(a.dataset.go); }
    } else if (e.target === dlg || e.target.closest('[data-close]')) dlg.close();
  });
  // Dismissed in another tab, or on a page the back button brings back
  window.addEventListener('storage', function () { if (dlg.open && seen()) dlg.close(); });
  window.addEventListener('pageshow', function (e) { if (e.persisted && dlg.open && seen()) dlg.close(); });

  // Not before the page is there to be seen: after the radar's loading screen,
  // and not in a tab opened in the background
  function whenVisible() {
    if (!document.hidden) return open();
    document.addEventListener('visibilitychange', function f() { if (!document.hidden) { document.removeEventListener('visibilitychange', f); setTimeout(open, 500); } });
  }
  var loader = document.querySelector('.radar-loader');
  if (loader && !loader.classList.contains('is-done')) {
    var o = new MutationObserver(function () { if (loader.classList.contains('is-done')) { o.disconnect(); setTimeout(whenVisible, 1200); } });
    o.observe(loader, { attributes: true, attributeFilter: ['class'] });
  } else window.addEventListener('load', function () { setTimeout(whenVisible, 700); });
})();
