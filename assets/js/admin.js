/* MCE admin dashboard */
(function () {
  'use strict';
  var API = (function () {
    var q = new URLSearchParams(location.search).get('api');
    if (window.MCE_API_BASE) return window.MCE_API_BASE;
    if (q) return q;
    if (location.protocol === 'file:') return 'http://127.0.0.1:8787';
    return location.origin;
  })();
  var $ = function (id) { return document.getElementById(id); };
  var loginView = $('loginView'), dashView = $('dashView'), logoutBtn = $('logoutBtn');
  var loginForm = $('loginForm'), loginStatus = $('loginStatus');
  var rowsEl = $('rows'), emptyMsg = $('emptyMsg'), statsEl = $('stats'), filtersEl = $('filters');
  var STATUSES = ['new', 'contacted', 'scheduled', 'completed', 'cancelled'];
  var LABEL = { new: 'New', contacted: 'Contacted', scheduled: 'Trial scheduled', completed: 'Completed', cancelled: 'Cancelled' };
  var PROGRAM = { u10: 'Under 10', u12: 'Under 12', u16: 'Under 16' };
  var current = 'all', cache = [];

  function show(view) {
    loginView.hidden = view !== 'login';
    dashView.hidden = view !== 'dash';
    logoutBtn.hidden = view !== 'dash';
  }

  function fmt(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function load() {
    fetch(API + '/api/bookings', { credentials: 'include' }).then(function (r) {
      if (r.status === 401) { show('login'); throw new Error('auth'); }
      return r.json();
    }).then(function (j) {
      if (!j.ok) throw new Error(j.error || 'failed');
      cache = j.bookings || [];
      render();
      show('dash');
    }).catch(function () {});
  }

  function render() {
    var counts = { all: cache.length };
    STATUSES.forEach(function (s) { counts[s] = 0; });
    cache.forEach(function (b) { counts[b.status] = (counts[b.status] || 0) + 1; });

    statsEl.innerHTML =
      '<div><b>' + counts.all + '</b><small>Total requests</small></div>' +
      '<div><b>' + (counts.new || 0) + '</b><small>New</small></div>' +
      '<div><b>' + (counts.scheduled || 0) + '</b><small>Scheduled</small></div>' +
      '<div><b>' + (counts.completed || 0) + '</b><small>Completed</small></div>';

    filtersEl.innerHTML = ['all'].concat(STATUSES).map(function (s) {
      return '<button type="button" data-f="' + s + '" class="' + (current === s ? 'on' : '') + '">' + (s === 'all' ? 'All' : LABEL[s]) + ' (' + (counts[s] || 0) + ')</button>';
    }).join('');
    filtersEl.querySelectorAll('button').forEach(function (btn) {
      btn.addEventListener('click', function () { current = btn.getAttribute('data-f'); render(); });
    });

    var list = current === 'all' ? cache : cache.filter(function (b) { return b.status === current; });
    emptyMsg.hidden = list.length > 0;
    rowsEl.innerHTML = list.map(function (b) {
      var opts = STATUSES.map(function (s) {
        return '<option value="' + s + '"' + (b.status === s ? ' selected' : '') + '>' + LABEL[s] + '</option>';
      }).join('');
      return '<tr>' +
        '<td><span class="ref">' + esc(b.ref) + '</span></td>' +
        '<td>' + esc(fmt(b.created_at)) + '</td>' +
        '<td>' + esc(b.player_name) + '<small>Age ' + esc(b.player_age) + '</small></td>' +
        '<td>' + esc(b.guardian_name) + '</td>' +
        '<td>' + esc(b.phone) + '<small>' + esc(b.email) + '</small></td>' +
        '<td>' + esc(PROGRAM[b.program] || b.program) + '</td>' +
        '<td>' + esc(b.trial_date) + (b.preferred_time ? '<small>' + esc(b.preferred_time) + '</small>' : '') + '</td>' +
        '<td>' + (b.notes ? esc(b.notes) : '<small>—</small>') + '</td>' +
        '<td><select data-id="' + b.id + '" aria-label="Status for ' + esc(b.ref) + '">' + opts + '</select></td>' +
      '</tr>';
    }).join('');

    rowsEl.querySelectorAll('select').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var id = sel.getAttribute('data-id');
        sel.disabled = true;
        fetch(API + '/api/bookings/' + id + '/status', {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: sel.value })
        }).then(function (r) { return r.json(); }).then(function (j) {
          sel.disabled = false;
          if (j.ok) {
            cache.forEach(function (b) { if (String(b.id) === String(id)) b.status = sel.value; });
            render();
          }
        }).catch(function () { sel.disabled = false; });
      });
    });
  }

  loginForm.addEventListener('submit', function (e) {
    e.preventDefault();
    loginStatus.className = 'form-status';
    loginStatus.textContent = '';
    fetch(API + '/api/login', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('pw').value })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (res.ok && res.body.ok) { $('pw').value = ''; load(); }
        else { loginStatus.className = 'form-status bad'; loginStatus.innerHTML = '<b>Sign in failed.</b>' + esc((res.body && res.body.error) || 'Try again.'); }
      }).catch(function () {
        loginStatus.className = 'form-status bad';
        loginStatus.innerHTML = '<b>Booking service unreachable.</b>Start it with: python3 api/mce_api.py';
      });
  });

  logoutBtn.addEventListener('click', function () {
    fetch(API + '/api/logout', { method: 'POST', credentials: 'include' }).then(function () {
      cache = []; show('login');
    });
  });
  $('refreshBtn').addEventListener('click', load);
  $('csvLink').addEventListener('click', function (e) {
    e.preventDefault();
    window.open(API + '/api/export.csv', '_blank');
  });

  /* session probe */
  fetch(API + '/api/bookings', { credentials: 'include' }).then(function (r) {
    if (r.status === 401) { show('login'); return null; }
    return r.json();
  }).then(function (j) {
    if (j && j.ok) { cache = j.bookings || []; render(); show('dash'); }
  }).catch(function () { show('login'); });
})();
