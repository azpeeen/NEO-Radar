// ─── "Email me before big events" ───────────────────────────────────────────
// The same small form sits in the list of events and in the bar of an event.
// The server passes the address on to the mailing list (routes/alerts.js).

document.addEventListener('DOMContentLoaded', function () {
  var forms = [].slice.call(document.querySelectorAll('.mailme')), open = document.getElementById('ev-mail'), box = document.getElementById('ev-mailbox'); if (!forms.length) return;
  var on = false; try { on = localStorage.getItem('neoradar.mail') === '1'; } catch (e) { /* storage blocked */ }
  if (on) { open.hidden = box.hidden = true; return; }
  open.addEventListener('click', function () { open.hidden = true; var f = document.querySelector('#ev-bar .mailme'); f.hidden = false; f.elements.email.focus(); });
  box.addEventListener('toggle', function () { if (box.open && !('ontouchstart' in window)) document.getElementById('mm-list').focus(); });
  forms.forEach(function (f) {
    var say = f.querySelector('[role="status"]'), btn = f.querySelector('button'), mail = f.elements.email;
    mail.addEventListener('input', function () { mail.removeAttribute('aria-invalid'); });
    f.addEventListener('submit', function (e) {
      e.preventDefault(); if (btn.disabled) return;
      if (!mail.value.trim() || !mail.checkValidity()) { bad('That email does not look right.'); mail.setAttribute('aria-invalid', 'true'); mail.focus(); return; }
      btn.disabled = true; btn.textContent = 'Sending';
      fetch('/api/alerts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: mail.value.trim(), website: f.elements.website.value }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(j.error || ''); }); })
        .then(done, function (x) { btn.disabled = false; btn.textContent = 'Email me'; bad(x.message && x.message !== 'Failed to fetch' ? x.message : 'No connection. Please try again.'); });
    });
    function bad(t) { say.textContent = t; say.classList.add('bad'); }
    function done() {
      try { localStorage.setItem('neoradar.mail', '1'); } catch (e) { /* fine */ }
      open.hidden = true; if (!box.contains(f)) box.hidden = true; else forms.forEach(function (o) { if (o !== f) o.hidden = true; });
      f.classList.add('sent'); say.classList.remove('bad'); say.textContent = 'You are on the list. If a confirmation email arrives, click the link in it to finish.';
    }
  });
});
