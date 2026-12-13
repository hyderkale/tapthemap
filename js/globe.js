/*
 * Globe wrapper around globe.gl: tap handling, borders-on-texture toggle,
 * reveal visuals (pins, arc, country outlines, reference labels).
 */
(function () {
  'use strict';
  var G = window.TTMGeo;
  // On file:// browsers block the .jpg as a WebGL texture, so index.html loads
  // the same image as a data URL instead (assets/earth-blue-marble.js).
  var TEXTURE = window.TTM_TEXTURE_DATA || 'assets/earth-blue-marble.jpg';

  var globe, el, tapHandler = null, tappable = false;
  var countryFeatures = null, countryIndex = null;
  var baseImage = null, bordersCanvas = null, bordersOn = false;
  var down = null;

  function features() {
    if (!countryFeatures) {
      countryFeatures = topojson.feature(window.TTM_TOPO, window.TTM_TOPO.objects.countries).features;
      countryIndex = new G.CountryIndex(countryFeatures, function (f) { return f.id; });
    }
    return countryFeatures;
  }

  function el_(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  function markerEl(d) {
    var e;
    if (d.kind === 'tap') e = el_('div', 'pin pin-tap');
    else if (d.kind === 'pending') e = el_('div', 'pin pin-pending');
    else if (d.kind === 'target') e = el_('div', 'pin pin-target');
    else e = el_('div', 'ref-label', '<span class="dot"></span><span class="txt"></span>');
    if (d.kind === 'ref') e.querySelector('.txt').textContent = d.label;
    return e;
  }

  // Slow down rotation when zoomed in so precise aiming is possible.
  function tuneControls(alt) {
    var c = globe.controls();
    c.rotateSpeed = Math.max(0.05, Math.min(1, alt * 0.55));
    c.zoomSpeed = 1.1;
  }

  function init(container, onTap) {
    el = container;
    tapHandler = onTap;
    globe = Globe({ rendererConfig: { antialias: true, alpha: true, preserveDrawingBuffer: false } })(el)
      .globeImageUrl(TEXTURE)
      .backgroundColor('rgba(0,0,0,0)')
      .showAtmosphere(true)
      .atmosphereColor('#79b4ff')
      .atmosphereAltitude(0.16)
      .htmlElementsData([])
      .htmlLat('lat').htmlLng('lng').htmlAltitude(0)
      .htmlElement(markerEl)
      .arcsData([])
      .arcStartLat('a').arcStartLng('b').arcEndLat('c').arcEndLng('d')
      .arcColor(function () { return ['#ff6b6b', '#4be3a2']; })
      .arcStroke(0.45)
      .arcAltitudeAutoScale(0.35)
      .arcDashLength(0.5).arcDashGap(0.15).arcDashInitialGap(1).arcDashAnimateTime(1200)
      .ringsData([])
      .ringColor(function () { return function (t) { return 'rgba(75,227,162,' + (1 - t) + ')'; }; })
      .ringMaxRadius(2.5).ringPropagationSpeed(1.6).ringRepeatPeriod(1100)
      .polygonsData([])
      .polygonCapColor(function (f) { return f.__cap; })
      .polygonSideColor(function () { return 'rgba(0,0,0,0)'; })
      .polygonStrokeColor(function (f) { return f.__stroke; })
      .polygonAltitude(0.004)
      .polygonsTransitionDuration(0)
      .onZoom(function (pov) { tuneControls(pov.altitude); });

    // Our own tap detection (works the same for mouse and touch): a short press that
    // barely moves, with a single pointer, is a tap; anything else is a drag or pinch.
    var active = {}, multi = false;
    el.addEventListener('pointerdown', function (e) {
      active[e.pointerId] = true;
      if (Object.keys(active).length > 1) multi = true;
      if (Object.keys(active).length === 1) { multi = false; down = { x: e.clientX, y: e.clientY, t: Date.now() }; }
    }, true);
    function release(e) {
      var wasMulti = multi;
      delete active[e.pointerId];
      if (e.type !== 'pointerup' || !down || wasMulti || Object.keys(active).length) return;
      var moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      var held = Date.now() - down.t;
      down = null;
      if (moved > 10 || held > 700 || !tappable || !tapHandler) return;
      var rect = el.getBoundingClientRect();
      var pos = globe.toGlobeCoords(e.clientX - rect.left, e.clientY - rect.top);
      if (pos) tapHandler(pos.lat, pos.lng);
    }
    el.addEventListener('pointerup', release, true);
    el.addEventListener('pointercancel', release, true);

    var c = globe.controls();
    c.minDistance = 101.2;   // globe radius is 100: lets you zoom right down
    c.maxDistance = 600;
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    globe.pointOfView({ lat: 15, lng: 20, altitude: 2.3 });
    tuneControls(2.3);

    resize();
    window.addEventListener('resize', resize);
    features();
    return globe;
  }

  function resize() {
    if (!globe) return;
    globe.width(el.clientWidth).height(el.clientHeight);
  }

  // ── Borders: draw country lines onto a copy of the satellite texture ──
  function waitForTexture(cb, tries) {
    tries = tries || 0;
    var mat = globe.globeMaterial();
    if (mat && mat.map && mat.map.image && mat.map.image.width) return cb(mat);
    if (tries > 200) return;
    setTimeout(function () { waitForTexture(cb, tries + 1); }, 50);
  }

  function buildBordersCanvas(img) {
    var W = img.width, H = img.height;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0, W, H);
    var mesh = topojson.mesh(window.TTM_TOPO, window.TTM_TOPO.objects.countries);
    ctx.strokeStyle = 'rgba(255, 244, 200, 0.85)';
    ctx.lineWidth = Math.max(1, W / 2600);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    mesh.coordinates.forEach(function (line) {
      for (var i = 0; i < line.length; i++) {
        var x = (line[i][0] + 180) / 360 * W, y = (90 - line[i][1]) / 180 * H;
        if (i === 0 || Math.abs(line[i][0] - line[i - 1][0]) > 180) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    return cv;
  }

  function setBorders(on) {
    bordersOn = !!on;
    waitForTexture(function (mat) {
      if (!baseImage) baseImage = mat.map.image;
      if (bordersOn && !bordersCanvas) bordersCanvas = buildBordersCanvas(baseImage);
      mat.map.image = bordersOn ? bordersCanvas : baseImage;
      mat.map.needsUpdate = true;
    });
  }

  // ── Round visuals ──
  function clearMarks() {
    revealing = false;
    globe.htmlElementsData([]).arcsData([]).ringsData([]).polygonsData([]);
  }

  function showPending(lat, lng) {
    globe.htmlElementsData([{ kind: 'pending', lat: lat, lng: lng }]);
  }

  /*
   * reveal({ tap:{lat,lng}, target:{lat,lng}, tapCountryId, targetCountryId, refs:[{lat,lng,label}], km })
   */
  function reveal(o) {
    var marks = [{ kind: 'tap', lat: o.tap.lat, lng: o.tap.lng }, { kind: 'target', lat: o.target.lat, lng: o.target.lng }];
    (o.refs || []).forEach(function (r) { marks.push({ kind: 'ref', lat: r.lat, lng: r.lng, label: r.label }); });
    globe.htmlElementsData(marks);
    if (o.km > 30) globe.arcsData([{ a: o.tap.lat, b: o.tap.lng, c: o.target.lat, d: o.target.lng }]);
    globe.ringsData([{ lat: o.target.lat, lng: o.target.lng }]);

    var polys = [];
    var feats = features();
    function find(id) { for (var i = 0; i < feats.length; i++) if (feats[i].id === id) return feats[i]; return null; }
    var tf = o.targetCountryId && find(o.targetCountryId);
    if (tf) polys.push(Object.assign({}, tf, { __cap: 'rgba(75,227,162,0.16)', __stroke: 'rgba(75,227,162,0.95)' }));
    if (o.tapCountryId && o.tapCountryId !== o.targetCountryId) {
      var ff = find(o.tapCountryId);
      if (ff) polys.push(Object.assign({}, ff, { __cap: 'rgba(255,107,107,0.12)', __stroke: 'rgba(255,107,107,0.9)' }));
    }
    globe.polygonsData(polys);

    // Frame both points.
    var mid = midpoint(o.tap.lat, o.tap.lng, o.target.lat, o.target.lng);
    var alt = Math.min(2.6, Math.max(0.35, o.km / 3200 + 0.25));
    globe.pointOfView({ lat: mid[0], lng: mid[1], altitude: alt }, 1100);
    revealing = true;
    if (!declutterRaf) declutterRaf = requestAnimationFrame(declutter);
  }

  // Hide a reference city's name (its dot stays) wherever it would cover a pin,
  // a dot or an earlier name. Runs each frame while labels are on the globe,
  // because the camera keeps moving them; stops when the reveal is cleared.
  var declutterRaf = null, revealing = false;
  function hits(a, b) { return a.left < b.right + 2 && a.right > b.left - 2 && a.top < b.bottom + 2 && a.bottom > b.top - 2; }
  function declutter() {
    if (!revealing) { declutterRaf = null; return; }
    var labels = el.querySelectorAll('.ref-label');
    var taken = [];
    el.querySelectorAll('.pin, .ref-label .dot').forEach(function (n) { taken.push(n.getBoundingClientRect()); });
    labels.forEach(function (l) {
      var t = l.querySelector('.txt'), r = t.getBoundingClientRect();
      var clash = taken.some(function (x) { return hits(r, x); });
      t.style.visibility = clash ? 'hidden' : '';
      if (!clash) taken.push(r);
    });
    declutterRaf = requestAnimationFrame(declutter);
  }

  function midpoint(lat1, lng1, lat2, lng2) {
    var r = Math.PI / 180;
    var p1 = lat1 * r, p2 = lat2 * r, l1 = lng1 * r, dl = (lng2 - lng1) * r;
    var bx = Math.cos(p2) * Math.cos(dl), by = Math.cos(p2) * Math.sin(dl);
    var p3 = Math.atan2(Math.sin(p1) + Math.sin(p2), Math.sqrt((Math.cos(p1) + bx) * (Math.cos(p1) + bx) + by * by));
    var l3 = l1 + Math.atan2(by, Math.cos(p1) + bx);
    return [p3 / r, ((l3 / r + 540) % 360) - 180];
  }

  // Start of a round: zoom back out a little, keeping the current centre (no hints).
  function zoomOutForRound() {
    var pov = globe.pointOfView();
    globe.pointOfView({ lat: Math.max(-60, Math.min(60, pov.lat)), lng: pov.lng, altitude: Math.max(pov.altitude, 1.9) }, 700);
  }

  function zoomBy(f) {
    var pov = globe.pointOfView();
    globe.pointOfView({ lat: pov.lat, lng: pov.lng, altitude: Math.min(5, Math.max(0.03, pov.altitude * f)) }, 300);
    tuneControls(pov.altitude * f);
  }

  window.TTMGlobe = {
    init: init,
    resize: resize,
    setTappable: function (v) { tappable = !!v; el.classList.toggle('tappable', tappable); },
    setBorders: setBorders,
    clear: clearMarks,
    showPending: showPending,
    reveal: reveal,
    zoomOutForRound: zoomOutForRound,
    zoomIn: function () { zoomBy(0.6); },
    zoomOut: function () { zoomBy(1.6); },
    countryAt: function (lat, lng) { features(); var hit = countryIndex.lookup(lat, lng); return hit ? hit.id : null; },
    autoRotate: function (on) { var c = globe.controls(); c.autoRotate = !!on; c.autoRotateSpeed = 0.35; },
    pause: function () { globe.pauseAnimation(); },
    resume: function () { globe.resumeAnimation(); },
    get instance() { return globe; }
  };
})();
