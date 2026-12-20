/* Mumbai Cricket Excellence — shared site behaviour */
(function () {
  'use strict';

  var doc = document;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var coarse = window.matchMedia('(hover: none), (pointer: coarse)').matches;

  /* ---------- year ---------- */
  var yr = doc.getElementById('yr');
  if (yr) yr.textContent = new Date().getFullYear();

  /* ---------- header: stuck state ---------- */
  var topbar = doc.querySelector('.topbar');
  if (topbar) {
    var onScroll = function () {
      topbar.classList.toggle('stuck', window.scrollY > 12);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  /* ---------- mobile menu ---------- */
  var burger = doc.getElementById('burger');
  var mobile = doc.getElementById('mobile');
  if (burger && mobile) {
    var setMenu = function (open) {
      mobile.classList.toggle('open', open);
      burger.setAttribute('aria-expanded', String(open));
      doc.body.classList.toggle('menu-open', open);
    };
    burger.addEventListener('click', function () {
      setMenu(!mobile.classList.contains('open'));
    });
    mobile.addEventListener('click', function (e) {
      if (e.target.closest('a')) setMenu(false);
    });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mobile.classList.contains('open')) { setMenu(false); burger.focus(); }
    });
  }

  /* ---------- scroll reveal ---------- */
  var revealEls = doc.querySelectorAll('.reveal, .stagger');
  if ('IntersectionObserver' in window && revealEls.length) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
    revealEls.forEach(function (el) { io.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add('in'); });
  }

  /* ---------- stat counters ---------- */
  var counters = doc.querySelectorAll('[data-count]');
  if (counters.length) {
    var runCounter = function (el) {
      var target = parseInt(el.getAttribute('data-count'), 10);
      var suffix = el.getAttribute('data-suffix') || '';
      var prefix = el.getAttribute('data-prefix') || '';
      if (reduce || isNaN(target)) { el.textContent = prefix + (isNaN(target) ? el.textContent : target) + suffix; return; }
      var start = performance.now(), dur = 1200;
      function step(now) {
        var t = Math.min(1, (now - start) / dur);
        var eased = 1 - Math.pow(1 - t, 3);
        el.textContent = prefix + Math.round(target * eased) + suffix;
        if (t < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    };
    if ('IntersectionObserver' in window) {
      var co = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          co.unobserve(en.target);
          runCounter(en.target);
        });
      }, { threshold: 0.4 });
      counters.forEach(function (el) { co.observe(el); });
    } else {
      counters.forEach(runCounter);
    }
  }

  /* ---------- hero: cursor-responsive background + entrance ---------- */
  var hero = doc.querySelector('.hero');
  if (hero && !reduce && !coarse) {
    var bg = hero.querySelector('.hero-bg');
    var tx = 0, ty = 0, cx = 0, cy = 0, raf = null, running = false;
    var tick = function () {
      cx += (tx - cx) * 0.06;
      cy += (ty - cy) * 0.06;
      if (bg) bg.style.transform = 'translate3d(' + (cx * 14).toFixed(2) + 'px,' + (cy * 10).toFixed(2) + 'px,0) scale(1.06)';
      if (Math.abs(tx - cx) > 0.002 || Math.abs(ty - cy) > 0.002) { raf = requestAnimationFrame(tick); }
      else { running = false; }
    };
    hero.addEventListener('pointermove', function (e) {
      var r = hero.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      if (!running) { running = true; raf = requestAnimationFrame(tick); }
    });
    hero.addEventListener('pointerleave', function () { tx = 0; ty = 0; if (!running) { running = true; raf = requestAnimationFrame(tick); } });
  }

  /* hero entrance */
  var h1 = doc.querySelector('.hero h1');
  if (h1) {
    var words = h1.querySelectorAll('.w');
    Array.prototype.forEach.call(words, function (w, i) {
      w.style.animationDelay = (120 + i * 70) + 'ms';
      w.classList.add('in');
    });
  }
  var heroBits = doc.querySelectorAll('.hero [data-in]');
  if (heroBits.length) {
    heroBits.forEach(function (el, i) {
      el.style.opacity = 0;
      el.style.transform = 'translateY(14px)';
      el.style.transition = 'opacity .7s var(--ease), transform .7s var(--ease)';
      setTimeout(function () {
        el.style.opacity = 1;
        el.style.transform = 'none';
      }, 320 + i * 90);
    });
  }

  /* ---------- magnetic buttons (desktop, fine pointer) ---------- */
  if (!reduce && !coarse) {
    doc.querySelectorAll('.btn-gold, .btn-outline').forEach(function (btn) {
      btn.addEventListener('pointermove', function (e) {
        var r = btn.getBoundingClientRect();
        var mx = (e.clientX - r.left - r.width / 2) / r.width;
        var my = (e.clientY - r.top - r.height / 2) / r.height;
        btn.style.transform = 'translate(' + (mx * 5).toFixed(2) + 'px,' + (my * 4 - 2).toFixed(2) + 'px)';
      });
      btn.addEventListener('pointerleave', function () { btn.style.transform = ''; });
    });
  }

  /* ---------- section nav indicator ---------- */
  var navLinks = doc.querySelectorAll('.nav a[href*="#"]');
  if (navLinks.length && 'IntersectionObserver' in window) {
    var map = {};
    navLinks.forEach(function (a) {
      var id = a.getAttribute('href').split('#')[1];
      if (id) map[id] = a;
    });
    var secs = Object.keys(map).map(function (id) { return doc.getElementById(id); }).filter(Boolean);
    if (secs.length) {
      var nio = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          navLinks.forEach(function (a) { a.classList.remove('active'); });
          var link = map[en.target.id];
          if (link) link.classList.add('active');
        });
      }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });
      secs.forEach(function (s) { nio.observe(s); });
    }
  }

  /* ---------- content fetch helper ---------- */
  window.MCE = window.MCE || {};
  MCE.content = null;
  MCE.loadContent = function (cb) {
    if (MCE.content) return cb(null, MCE.content);
    fetch('data/content.json').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      MCE.content = j; cb(null, j);
    }).catch(function (e) { cb(e); });
  };

  /* ---------- helpers ---------- */
  MCE.el = function (tag, attrs, children) {
    var e = doc.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  };
  MCE.telHref = function (num) { return 'tel:' + String(num).replace(/[^+\d]/g, ''); };

  /* ---------- map (only if configured) ---------- */
  MCE.loadContent(function (err, c) {
    if (err || !c) return;
    var a = c.academy || {};
    var link = doc.getElementById('mapLink');
    if (link && a.mapsUrl) {
      link.style.display = '';
      link.href = a.mapsUrl;
      link.target = '_blank';
      link.rel = 'noopener';
    }
    var mapBox = doc.querySelector('.map');
    if (mapBox && a.mapsUrl) {
      mapBox.innerHTML = '<iframe src="' + a.mapsUrl + '" title="Map of InSportz, Al Quoz, Dubai" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>';
    }
  });
})();
