/*
 * Globe wrapper around globe.gl: tap handling, borders-on-texture toggle,
 * reveal visuals (pins, arc, country outlines, reference labels).
 */
(function () {
  'use strict';
  var G = window.TTMGeo;
  // Whole-globe image, made from the same imagery as the tiles
  // (tools/build-base.py), so areas still loading match what replaces them.
  // On file:// browsers block the .jpg as a WebGL texture, so index.html loads
  // the same image as a data URL instead (assets/earth-base.js).
  var TEXTURE = window.TTM_TEXTURE_DATA || 'assets/earth-base.jpg';
  // Sharp imagery when zoomed in: Sentinel-2 cloudless 2024 from EOX, the same
  // kind of imagery MapTap uses. Level 13 is about 19 m per pixel: rivers,
  // cities and airports show. The image above stays underneath: it shows
  // while tiles load, near the poles, and offline.
  var TILES = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/';
  var TILE_MAX_LEVEL = 13;
  // The base image is as sharp as level 4, so tiles only start at level 5
  // (closer than about one globe radius up). Saves ~80 downloads on open.
  var TILE_MIN_LEVEL = 5;
  function tileUrl(x, y, l) { return TILES + l + '/' + y + '/' + x + '.jpg'; }
  // Colour grade for all imagery: lift the dark navy ocean so islands, reefs
  // and shelves stand out, without washing out land and ice.
  var GRADE = 'diffuseColor.rgb = pow(diffuseColor.rgb, vec3(0.72)) * 1.08;';

  var globe, el, tapHandler = null, tappable = false;
  var countryFeatures = null, countryIndex = null;
  var bordersOn = false, bordersObj = null;
  var glowOn = true, glowObj = null, camAlt = 2.3;
  var tileEngine = null;
  var down = null;

  function features() {
    if (!countryFeatures) {
      countryFeatures = topojson.feature(window.TTM_TOPO, window.TTM_TOPO.objects.countries).features;
      countryIndex = new G.CountryIndex(countryFeatures, function (f) { return f.id; });
    }
    return countryFeatures;
  }

  // Provinces / states (data/regions.js), indexed on first use. See TTMGeo.Regions.
  var regions = null;
  function R() {
    if (!regions && window.TTM_REGIONS) {
      regions = new G.Regions(topojson.feature(window.TTM_REGIONS, window.TTM_REGIONS.objects.r).features);
    }
    return regions;
  }
  function regionAt(iso, lat, lng, nearKm) { return R() ? R().at(iso, lat, lng, nearKm) : null; }
  function placeRegion(iso, name, lat, lng) { return R() ? R().forPlace(iso, name, lat, lng) : null; }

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
      .globeTileEngineMaxLevel(TILE_MAX_LEVEL)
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
      .polygonAltitude(function (f) { return f.__alt || 0.004; })
      .polygonsTransitionDuration(0)
      .onZoom(function (pov) { tuneControls(pov.altitude); camAlt = pov.altitude; fadeGlow(); });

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
    c.minDistance = 100.3;   // globe radius is 100: about 20 km up, street-grid scale
    c.maxDistance = 600;
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    globe.pointOfView({ lat: 15, lng: 20, altitude: 2.3 });
    tuneControls(2.3);

    // Even, white light so the imagery shows its real colours (the default grey
    // ambient plus a single sun left most of the globe at ~60% brightness).
    var lights = globe.lights();
    lights[0].color.set(0xffffff); lights[0].intensity = Math.PI * 0.85;
    lights[1].intensity = Math.PI * 0.3;
    var gm = globe.globeMaterial();
    gm.specular.set(0x000000); gm.shininess = 0;
    requestAnimationFrame(upkeep);

    resize();
    window.addEventListener('resize', resize);
    features();
    return globe;
  }

  function grade(m) {
    m.__ttmGraded = true;
    m.onBeforeCompile = function (sh) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
        '#include <map_fragment>\n#ifdef USE_MAP\n' + GRADE + '\n#endif');
    };
    m.customProgramCacheKey = function () { return 'ttm-grade'; };
    m.needsUpdate = true;
  }

  // How far below the tiles the base image sits, as a fraction of the radius.
  // Tiles are drawn as flat facets that dip up to ~0.12% below the sphere
  // when large (zoomed out), so the base must sit deeper than that or it pokes
  // through as a grid of dark crosses. Zoomed in, the facets are tiny and the
  // base must sit close, or it would look shifted (parallax) while tiles load.
  function baseDepth(alt) { return Math.min(0.003, 0.4 * alt * alt); }

  // Each frame: colour-grade new tiles as they arrive, and keep the base image
  // visible just beneath the tiles (globe.gl hides it once tiles are on).
  function upkeep() {
    var base = globe.globeMaterial();
    var alt = globe.pointOfView().altitude;
    if (alt !== camAlt) { camAlt = alt; fadeGlow(); }
    globe.scene().traverse(function (o) {
      var m = o.material;
      if (o.thresholds && !tileEngine) { tileEngine = o; sharpen(o); }
      if (o === tileEngine) syncTiles();
      if (!o.isMesh || !m || Array.isArray(m)) return;
      if (m === base) { o.visible = true; o.scale.setScalar(1 - baseDepth(camAlt)); }
      if (m === base && !glowObj && m.map && window.TTM_ISLANDS) glowObj = buildGlow(o);
      if (m.map && !m.__ttmGraded) grade(m);
    });
    requestAnimationFrame(upkeep);
  }

  // globe.gl picks the tile level for 256 px tiles on a standard screen; one
  // level finer keeps text-sized detail (rivers, airports) crisp on phones
  // and high-density displays.
  function sharpen(engine) {
    engine.thresholds = engine.thresholds.map(function (t) { return t * 2; });
  }

  // Tiles on only when they'd be sharper than the base image (setting the
  // engine's tileUrl makes it fetch what's in view straight away).
  function syncTiles() {
    var lvl = tileEngine.thresholds.findIndex(function (t) { return t && t <= camAlt; });
    var on = lvl < 0 || lvl >= TILE_MIN_LEVEL;
    tileEngine.visible = on;
    if (on !== !!tileEngine.tileUrl) tileEngine.tileUrl = on ? tileUrl : null;
  }

  // ── Island glow: a soft pale halo around small remote islands, so they can
  // be found with the whole globe in view. Drawn once onto a transparent copy
  // of the globe sphere just above the imagery; fades out as you zoom in,
  // where the islands themselves are visible. ──
  function buildGlow(baseMesh) {
    var W = 4096, H = 2048, pxDeg = W / 360;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    window.TTM_ISLANDS.forEach(function (d) {
      var lat = d[0], lng = d[1], core = Math.max(2.5, d[2] / 111.32 * pxDeg + 1.5), glow = core + 1.3 * pxDeg;
      var sx = 1 / Math.max(0.2, Math.cos(lat * Math.PI / 180));
      var y = (90 - lat) / 180 * H, x = (lng + 180) / 360 * W;
      [x, x - W, x + W].forEach(function (cx) {
        if (cx < -glow * sx || cx > W + glow * sx) return;
        ctx.save();
        ctx.translate(cx, y); ctx.scale(sx, 1);
        var g = ctx.createRadialGradient(0, 0, 0, 0, 0, glow);
        g.addColorStop(0, 'rgba(230, 252, 255, 0.9)');
        g.addColorStop(core / glow, 'rgba(185, 240, 255, 0.5)');
        g.addColorStop(Math.min(0.99, core / glow + 0.3), 'rgba(150, 225, 255, 0.12)');
        g.addColorStop(1, 'rgba(150, 225, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, glow, 0, 2 * Math.PI); ctx.fill();
        ctx.restore();
      });
    });
    var base = baseMesh.material;
    var tex = new base.map.constructor(cv);
    tex.colorSpace = base.map.colorSpace;
    tex.anisotropy = 4;
    tex.premultiplyAlpha = true;   // keeps filtered edges from darkening
    tex.needsUpdate = true;
    var mat = new base.constructor({ map: tex, transparent: true, premultipliedAlpha: true, depthWrite: false, shininess: 0 });
    mat.specular.set(0x000000);
    mat.__ttmGraded = true;
    var obj = baseMesh.clone();
    obj.material = mat;
    obj.scale.setScalar(1.003);   // clear of the tiles' facets (see baseDepth)
    obj.renderOrder = 1;
    baseMesh.parent.add(obj);
    fadeGlowOn(obj);
    return obj;
  }
  function fadeGlowOn(obj) {
    var t = Math.max(0, Math.min(1, (camAlt - 0.4) / (1.4 - 0.4)));
    obj.material.opacity = t;
    obj.visible = glowOn && t > 0;
  }
  function fadeGlow() { if (glowObj) fadeGlowOn(glowObj); }
  function setGlow(on) { glowOn = !!on; fadeGlow(); }

  function resize() {
    if (!globe) return;
    globe.width(el.clientWidth).height(el.clientHeight);
  }

  // ── Borders: country and coast lines as one line mesh over the globe ──
  // (1,600 separate paths would be too many draw calls on a phone). The three.js
  // classes come from globe.gl's own graticule lines, as the bundle doesn't export them.
  function buildBorders() {
    var grat = null;
    globe.scene().traverse(function (o) { if (!grat && o.isLineSegments) grat = o; });
    if (!grat) return null;
    var mesh = topojson.mesh(window.TTM_TOPO, window.TTM_TOPO.objects.countries);
    var pos = [];
    mesh.coordinates.forEach(function (line) {
      for (var i = 1; i < line.length; i++) {
        var a = globe.getCoords(line[i - 1][1], line[i - 1][0], 0.0012), b = globe.getCoords(line[i][1], line[i][0], 0.0012);
        pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    });
    // Walk up to the plain BufferGeometry class (the graticule's own subclass needs arguments).
    var P = Object.getPrototypeOf(grat.geometry);
    while (Object.getPrototypeOf(P) && Object.getPrototypeOf(P).setAttribute) P = Object.getPrototypeOf(P);
    var geo = new P.constructor();
    var Attr = grat.geometry.attributes.position.constructor;
    geo.setAttribute('position', new Attr(new Float32Array(pos), 3));
    var mat = new grat.material.constructor({ color: 0xfff4c8, transparent: true, opacity: 0.7 });
    var obj = new grat.constructor(geo, mat);
    globe.scene().add(obj);
    return obj;
  }

  function setBorders(on) {
    bordersOn = !!on;
    if (bordersOn && !bordersObj) bordersObj = buildBorders();
    if (bordersObj) bordersObj.visible = bordersOn;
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
   * reveal({ tap:{lat,lng}, target:{lat,lng}, tapCountryId, targetCountryId, targetRegion, tapRegion,
   *          refs:[{lat,lng,label}], km })
   * targetRegion / tapRegion come from regionAt(). As in MapTap, the target's
   * province is outlined in gold inside its country; a different province you
   * tapped in the same country is outlined in red.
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
    // Provinces sit a hair above the country so their outline doesn't z-fight its cap.
    if (o.tapRegion && (!o.targetRegion || o.tapRegion.n !== o.targetRegion.n)) {
      polys.push(Object.assign({}, o.tapRegion.feature, { __cap: 'rgba(255,107,107,0.08)', __stroke: 'rgba(255,107,107,0.85)', __alt: 0.0055 }));
    }
    if (o.targetRegion) {
      polys.push(Object.assign({}, o.targetRegion.feature, { __cap: 'rgba(255,215,0,0.12)', __stroke: 'rgba(255,215,0,0.95)', __alt: 0.006 }));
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
    globe.pointOfView({ lat: pov.lat, lng: pov.lng, altitude: Math.min(5, Math.max(0.003, pov.altitude * f)) }, 300);
    tuneControls(pov.altitude * f);
  }

  window.TTMGlobe = {
    init: init,
    resize: resize,
    setTappable: function (v) { tappable = !!v; el.classList.toggle('tappable', tappable); },
    setBorders: setBorders,
    setGlow: setGlow,
    clear: clearMarks,
    showPending: showPending,
    reveal: reveal,
    zoomOutForRound: zoomOutForRound,
    zoomIn: function () { zoomBy(0.6); },
    zoomOut: function () { zoomBy(1.6); },
    countryAt: function (lat, lng) { features(); var hit = countryIndex.lookup(lat, lng); return hit ? hit.id : null; },
    regionAt: regionAt,
    placeRegion: placeRegion,
    countryNear: function (lat, lng, km) { features(); var hit = countryIndex.lookupNear(lat, lng, km); return hit ? hit.id : null; },
    autoRotate: function (on) { var c = globe.controls(); c.autoRotate = !!on; c.autoRotateSpeed = 0.35; },
    pause: function () { globe.pauseAnimation(); },
    resume: function () { globe.resumeAnimation(); },
    get instance() { return globe; }
  };
})();
