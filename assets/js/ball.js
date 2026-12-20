/* 3D cricket ball — loads the academy's GLB model, drag / throw / bowl */
(function () {
  'use strict';
  var host = document.getElementById('ball');
  if (!host) return;
  var stage = host.parentElement;
  var hint = document.getElementById('heroHint');

  function sizeHost() {
    var w = host.offsetWidth || 260;
    host.style.height = w + 'px';
  }

  /* Position the ball in the hero before any 3D code runs, so it lands in the
     right-hand column immediately — including when WebGL is unavailable. */
  function homeNow() {
    var r = stage.getBoundingClientRect();
    var hr = host.getBoundingClientRect();
    var inner = document.querySelector('.hero-in');
    var left = 0, width = r.width, height = r.height;
    if (inner) { var ir = inner.getBoundingClientRect(); left = ir.left - r.left; width = ir.width; height = ir.height; }
    var x = Math.max(0, left + width * 0.70 - hr.width * 0.5);
    var y = Math.max(0, height * 0.09);
    if (r.width < 940) { x = Math.max(0, r.width * 0.5 - hr.width * 0.5); y = 26; }
    host.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    return { x: x, y: y };
  }
  sizeHost();
  homeNow();
  window.addEventListener('resize', function () { sizeHost(); homeNow(); });

  function loadThree(cb) {
    if (window.THREE) return cb(true);
    var s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
    s.onload = function () { cb(true); };
    s.onerror = function () { cb(false); };
    document.head.appendChild(s);
  }

  function loadGLTF(cb) {
    if (window.THREE && THREE.GLTFLoader) return cb();
    var urls = [
      'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js',
      'https://unpkg.com/three@0.128.0/examples/js/loaders/GLTFLoader.js'
    ];
    var i = 0;
    (function next() {
      if (THREE.GLTFLoader || i >= urls.length) return cb();
      var s = document.createElement('script');
      s.src = urls[i++];
      s.onload = function () { cb(); };
      s.onerror = function () { next(); };
      document.head.appendChild(s);
    })();
  }

  if (hint) setTimeout(function () { hint.classList.add('gone'); }, 7000);

  loadThree(function (ok) {
    if (!ok || !window.THREE) {
      document.getElementById('ballFallback').classList.add('on');
      return;
    }
    var THREE = window.THREE;
    var W = host.offsetWidth || 260;

    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (err) {
      document.getElementById('ballFallback').classList.add('on');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, W);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    host.insertBefore(renderer.domElement, host.firstChild);

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(0, 0, 4.6);

    var group = new THREE.Group();
    scene.add(group);

    var ball = null;
    var ready = false;
    var BALL_URL = 'assets/ball/cricket-ball.glb';

    function buildFromGLB(gltf) {
      var model = gltf.scene;
      var holder = new THREE.Group();
      holder.add(model);
      holder.updateMatrixWorld(true);
      var box = new THREE.Box3().setFromObject(holder);
      var size = new THREE.Vector3(); box.getSize(size);
      var centre = new THREE.Vector3(); box.getCenter(centre);
      var span = Math.max(size.x, size.y, size.z) || 1;
      model.position.sub(centre);
      holder.updateMatrixWorld(true);
      ball = new THREE.Group();
      ball.add(holder);
      holder.scale.setScalar(2 / span);
      group.add(ball);
      ball.rotation.x = -0.55;
      ball.rotation.y = 0.35;
      ready = true;
      apply();
    }

    function startBall() {
      if (!THREE.GLTFLoader) {
        document.getElementById('ballFallback').classList.add('on');
        return;
      }
      new THREE.GLTFLoader().load(BALL_URL, function (gltf) {
        buildFromGLB(gltf);
      }, undefined, function () {
        document.getElementById('ballFallback').classList.add('on');
      });
    }
    loadGLTF(startBall);

    /* lighting */
    var key = new THREE.DirectionalLight(0xFFF1D6, 1.25);
    key.position.set(3, 4, 5); scene.add(key);
    var rim = new THREE.DirectionalLight(0xEBCB86, 0.9);
    rim.position.set(-4, -2, 2); scene.add(rim);
    scene.add(new THREE.AmbientLight(0x8FA6C0, 0.55));
    var spot = new THREE.PointLight(0xD6A843, 0.9, 12);
    spot.position.set(0, 0, 3); scene.add(spot);

    /* interaction */
    var stageRect = function () { return stage.getBoundingClientRect(); };
    var hostRect = function () { return host.getBoundingClientRect(); };
    var state = { x: 0, y: 0, gravity: false, vx: 0, vy: 0, rx: 0, ry: 0, spin: 0.0016, dragging: false, lastX: 0, lastY: 0, bounce: 0 };

    function home() {
      var r = stageRect(), hr = hostRect();
      // Park the ball in the empty right-hand column of the hero, clear of the headline.
      var inner = document.querySelector('.hero-in');
      var left = 0, width = r.width, height = r.height;
      if (inner) {
        var ir = inner.getBoundingClientRect();
        left = ir.left - r.left;
        width = ir.width;
        height = ir.height;
      }
      state.x = Math.max(0, left + width * 0.70 - hr.width * 0.5);
      state.y = Math.max(0, height * 0.09);
      if (r.width < 940) { state.x = Math.max(0, r.width * 0.5 - hr.width * 0.5); state.y = 26; }
    }
    home();
    apply();
    window.addEventListener('resize', function () { home(); apply(); });

    function apply() {
      host.style.transform = 'translate3d(' + state.x + 'px,' + state.y + 'px,0)';
      if (ball) {
        ball.rotation.x = state.rx;
        ball.rotation.y = state.ry;
        ball.scale.setScalar(1 + state.bounce * 0.12);
      }
    }

    host.addEventListener('pointerdown', function (e) {
      state.dragging = true;
      host.classList.add('dragging');
      host.setPointerCapture(e.pointerId);
      state.lastX = e.clientX; state.lastY = e.clientY;
      state.vx = state.vy = 0;
      if (hint) hint.classList.add('gone');
      e.preventDefault();
    });
    host.addEventListener('pointermove', function (e) {
      if (!state.dragging) return;
      var dx = e.clientX - state.lastX, dy = e.clientY - state.lastY;
      state.x += dx; state.y += dy;
      state.ry += dx * 0.012; state.rx += dy * 0.012;
      state.vx = dx; state.vy = dy;
      state.lastX = e.clientX; state.lastY = e.clientY;
      apply();
    });
    function endDrag() {
      if (!state.dragging) return;
      state.dragging = false;
      host.classList.remove('dragging');
      state.vx = Math.max(-30, Math.min(30, state.vx));
      state.vy = Math.max(-30, Math.min(30, state.vy));
      state.spin = 0.004 + Math.min(0.02, Math.hypot(state.vx, state.vy) * 0.0009);
      state.gravity = true;
    }
    host.addEventListener('pointerup', endDrag);
    host.addEventListener('pointercancel', endDrag);

    var downAt = null;
    host.addEventListener('pointerdown', function (e) { downAt = { x: e.clientX, y: e.clientY, t: Date.now() }; });
    host.addEventListener('pointerup', function (e) {
      if (!downAt) return;
      var moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
      var dt = Date.now() - downAt.t;
      downAt = null;
      if (moved > 6 || dt > 350) return;
      var ang = Math.random() * Math.PI * 2;
      var power = 16 + Math.random() * 8;
      state.vx = Math.cos(ang) * power;
      state.vy = Math.sin(ang) * power - 6;
      state.spin = 0.02; state.bounce = 0.9; state.gravity = true;
      if (hint) hint.classList.add('gone');
    });

    var last = performance.now();
    function frame(now) {
      var dt = Math.min(2.5, (now - last) / 16.666); last = now;
      var r = stageRect(), hr = hostRect();
      var maxX = Math.max(0, r.width - hr.width);
      var maxY = Math.max(0, r.height - hr.height);
      if (!state.dragging) {
        if (state.gravity) state.vy += 0.55 * dt;
        state.x += state.vx * dt; state.y += state.vy * dt;
        state.vx *= Math.pow(0.965, dt); state.vy *= Math.pow(0.985, dt);
        state.ry += state.spin * dt * 2.2; state.rx += state.spin * dt * 0.9;
        var bounced = false;
        if (state.x < 0) { state.x = 0; state.vx = Math.abs(state.vx) * 0.55; bounced = true; }
        if (state.x > maxX) { state.x = maxX; state.vx = -Math.abs(state.vx) * 0.55; bounced = true; }
        if (state.y < 0) { state.y = 0; state.vy = Math.abs(state.vy) * 0.55; bounced = true; }
        if (state.y > maxY) { state.y = maxY; state.vy = -Math.abs(state.vy) * 0.62; bounced = true; }
        if (bounced) state.bounce = Math.max(state.bounce, 0.7);
        if (state.gravity && state.y >= maxY - 0.5 && Math.abs(state.vy) < 1.2) state.gravity = false;
        if (Math.hypot(state.vx, state.vy) < 0.12) {
          var inner2 = document.querySelector('.hero-in');
          var lx = 0, lw = r.width, lh = r.height;
          if (inner2) { var ir2 = inner2.getBoundingClientRect(); lx = ir2.left - r.left; lw = ir2.width; lh = ir2.height; }
          var hx = Math.max(0, lx + lw * 0.70 - hr.width * 0.5), hy = Math.max(0, lh * 0.09);
          if (r.width < 940) { hx = r.width * 0.5 - hr.width * 0.5; hy = 26; }
          state.x += (hx - state.x) * 0.02 * dt;
          state.y += (hy - state.y) * 0.02 * dt;
          state.spin += (0.0016 - state.spin) * 0.04 * dt;
        }
      }
      state.bounce *= Math.pow(0.88, dt);
      apply();
      if (ready && !state.dragging && Math.hypot(state.vx, state.vy) < 0.12) {
        ball.rotation.y += 0.0022 * dt; ball.rotation.x += 0.0009 * dt;
      }
      renderer.render(scene, camera);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    window.addEventListener('load', function () { home(); apply(); });
    setTimeout(function () { home(); apply(); }, 400);
  });
})();
