/* Gallery lightbox + program / coach expansion */
(function () {
  'use strict';
  var doc = document;

  /* ---------- lightbox ---------- */
  var lb = doc.getElementById('lb');
  var items = Array.prototype.slice.call(doc.querySelectorAll('.gal-item'));
  if (lb && items.length) {
    var img = doc.getElementById('lbImg');
    var cap = doc.getElementById('lbCap');
    var count = doc.getElementById('lbCount');
    var prev = doc.getElementById('lbPrev');
    var next = doc.getElementById('lbNext');
    var close = doc.getElementById('lbClose');
    var idx = 0;
    var lastFocus = null;

    var photos = items.map(function (b) {
      var im = b.querySelector('img');
      var c = b.querySelector('.cap span');
      var t = b.querySelector('.cap em');
      return { src: im ? im.getAttribute('src') : '', alt: im ? im.getAttribute('alt') : '', title: c ? c.textContent : '', tag: t ? t.textContent : '' };
    });

    function show(i) {
      idx = (i + photos.length) % photos.length;
      var p = photos[idx];
      img.src = p.src;
      img.alt = p.alt;
      cap.innerHTML = '<b>' + p.title + '</b>' + p.tag;
      count.textContent = (idx + 1) + ' / ' + photos.length;
    }
    function open(i) {
      lastFocus = doc.activeElement;
      show(i);
      lb.classList.add('open');
      doc.body.style.overflow = 'hidden';
      close.focus();
    }
    function hide() {
      lb.classList.remove('open');
      doc.body.style.overflow = '';
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    items.forEach(function (b, i) {
      b.addEventListener('click', function () { open(i); });
    });
    close.addEventListener('click', hide);
    prev.addEventListener('click', function () { show(idx - 1); });
    next.addEventListener('click', function () { show(idx + 1); });
    lb.addEventListener('click', function (e) { if (e.target === lb) hide(); });
    doc.addEventListener('keydown', function (e) {
      if (!lb.classList.contains('open')) return;
      if (e.key === 'Escape') hide();
      else if (e.key === 'ArrowLeft') show(idx - 1);
      else if (e.key === 'ArrowRight') show(idx + 1);
      else if (e.key === 'Tab') {
        // simple focus trap
        var f = [close, prev, next];
        var i = f.indexOf(doc.activeElement);
        e.preventDefault();
        f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
      }
    });
    /* swipe */
    var sx = 0, sy = 0;
    lb.addEventListener('touchstart', function (e) { var t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
    lb.addEventListener('touchend', function (e) {
      var t = e.changedTouches[0];
      var dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy)) show(idx + (dx < 0 ? 1 : -1));
    }, { passive: true });
  }

  /* ---------- program details ---------- */
  doc.querySelectorAll('[data-toggle]').forEach(function (btn) {
    var key = btn.getAttribute('data-toggle');
    var host = btn.closest('[data-prog]') || btn.closest('[data-coach]');
    if (!host) return;
    btn.addEventListener('click', function () {
      var open = host.classList.toggle('open');
      btn.setAttribute('aria-expanded', String(open));
      btn.textContent = open ? (host.hasAttribute('data-coach') ? 'Close profile' : 'Hide details') : (host.hasAttribute('data-coach') ? 'Profile' : 'Details');
    });
  });
})();
