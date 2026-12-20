/* Trial booking form — client validation + API submission */
(function () {
  'use strict';
  var API_BASE = window.MCE_API_BASE || (location.protocol === 'file:' ? 'http://127.0.0.1:8787' : location.origin);
  var form = document.getElementById('bookForm');
  if (!form) return;
  var status = document.getElementById('bookStatus');
  var submit = document.getElementById('bookSubmit');
  var dateInput = document.getElementById('trialDate');
  var programSel = document.getElementById('program');

  /* pre-select program from ?program=u12 */
  try {
    var q = new URLSearchParams(location.search).get('program');
    if (q && programSel && [].some.call(programSel.options, function (o) { return o.value === q; })) programSel.value = q;
  } catch (e) {}

  /* min date = today */
  if (dateInput) {
    var d = new Date();
    var iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    dateInput.min = iso;
  }

  function setErr(el, bad, msg) {
    var field = el.closest('.field');
    if (!field) return;
    field.classList.toggle('invalid', !!bad);
    if (msg) { var e = field.querySelector('.err'); if (e) e.textContent = msg; }
    el.setAttribute('aria-invalid', bad ? 'true' : 'false');
  }

  function validate() {
    var ok = true;
    var f = form.elements;
    function check(el, bad, msg) { setErr(el, bad, msg); if (bad) ok = false; }

    check(f.playerName, !f.playerName.value.trim() || f.playerName.value.trim().length < 2, 'Please enter the player\'s full name.');
    var age = parseInt(f.playerAge.value, 10);
    check(f.playerAge, isNaN(age) || age < 5 || age > 18, 'Enter an age between 5 and 18.');
    check(f.guardianName, !f.guardianName.value.trim() || f.guardianName.value.trim().length < 2, 'Please enter the parent or guardian\'s name.');

    var phone = f.phone.value.replace(/[^\d]/g, '');
    check(f.phone, phone.length < 7 || phone.length > 15, 'Enter a valid phone number (7–15 digits).');

    var email = f.email.value.trim();
    check(f.email, !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email), 'Enter a valid email address.');

    check(f.program, !f.program.value, 'Choose an age group.');

    var dateVal = f.trialDate.value;
    var badDate = !dateVal;
    if (!badDate) {
      var chosen = new Date(dateVal + 'T00:00:00');
      var today = new Date(); today.setHours(0, 0, 0, 0);
      if (chosen < today) badDate = true;
    }
    check(f.trialDate, badDate, 'Choose a date from today onwards.');
    return ok;
  }

  ['playerName', 'playerAge', 'guardianName', 'phone', 'email', 'program', 'trialDate'].forEach(function (n) {
    var el = form.elements[n];
    if (el) el.addEventListener('blur', function () { validate(); });
  });

  var sending = false;

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending) return;
    if (!validate()) {
      var first = form.querySelector('.field.invalid input, .field.invalid select');
      if (first) first.focus();
      return;
    }
    sending = true;
    submit.disabled = true;
    submit.textContent = 'Sending…';
    status.className = 'form-status';
    status.textContent = '';

    var f = form.elements;
    var payload = {
      playerName: f.playerName.value.trim(),
      playerAge: parseInt(f.playerAge.value, 10),
      guardianName: f.guardianName.value.trim(),
      phone: f.phone.value.trim(),
      email: f.email.value.trim(),
      program: f.program.value,
      trialDate: f.trialDate.value,
      preferredTime: f.preferredTime.value.trim(),
      notes: f.notes.value.trim(),
      website: (f.website && f.website.value) || ''
    };

    fetch(API_BASE + '/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, body: j }; });
    }).then(function (res) {
      if (res.ok && res.body && res.body.ok) {
        status.className = 'form-status ok';
        status.innerHTML = '<b>Trial request received.</b><span style="display:block;margin-top:4px">Your booking reference is ' + (res.body.id || '') + '. We will call you on the number you gave us to confirm the slot.</span>';
        form.reset();
        submit.textContent = 'Request trial';
        submit.disabled = false;
        sending = false;
        return;
      }
      status.className = 'form-status bad';
      status.innerHTML = '<b>That did not go through.</b>' + ((res.body && res.body.error) || 'Please try again, or call 050 643 8727.');
      submit.textContent = 'Request trial';
      submit.disabled = false;
      sending = false;
    }).catch(function () {
      status.className = 'form-status bad';
      status.innerHTML = '<b>That did not go through.</b>The booking service could not be reached. Please call 050 643 8727.';
      submit.textContent = 'Request trial';
      submit.disabled = false;
      sending = false;
    });
  });
})();
