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
  // Colour grade for all imagery, to look like MapTap's globe: open water becomes
  // one flat navy (MapTap's own colour), which also hides the patchy, seamed sea
  // in the satellite mosaic, so coasts and islands stand out sharply; turquoise
  // shallows and reefs keep their colour. Land gets a little more light and
  // colour. Water is told apart by being blue-dominant and not bright.
  var GRADE = [
    'vec3 c = diffuseColor.rgb;',
    'vec3 s = pow(max(c, 1e-4), vec3(0.4545));',
    'float w = smoothstep(1.15, 1.35, s.b / max(s.g, 1e-3)) * smoothstep(1.2, 1.6, s.b / max(s.r, 1e-3))',
    '        * (1.0 - smoothstep(0.38, 0.5, s.b));',
    // Very dark sea (no colour to speak of, but not green like dark forest).
    'w = max(w, (1.0 - smoothstep(0.1, 0.16, max(s.r, max(s.g, s.b)))) * smoothstep(0.95, 1.05, s.b / max(s.g, 1e-3)) * smoothstep(1.0, 1.15, s.b / max(s.r, 1e-3)));',
    'c = pow(c, vec3(0.8)) * 1.15;',
    'float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
    'c = max(vec3(l) + (c - vec3(l)) * 1.15, 0.0);',
    'diffuseColor.rgb = mix(c, vec3(0.0024, 0.0137, 0.102), w);'
  ].join('\n');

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
      var rf = topojson.feature(window.TTM_REGIONS, window.TTM_REGIONS.objects.r).features;
      regions = new G.Regions(rf);
      regions.features = rf;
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
    else if (d.kind === 'plabel') e = el_('div', 'prov-label', '<span class="txt"></span>');
    else e = el_('div', 'ref-label' + (d.kind === 'cap' ? ' cap-label' : ''), '<span class="dot"></span><span class="txt"></span>');
    if (d.kind === 'ref' || d.kind === 'cap' || d.kind === 'plabel') e.querySelector('.txt').textContent = d.label;
    if (d.kind === 'plabel') { d.el = e; e.classList.toggle('sel', !!d.sel); e.classList.toggle('bad', !!d.bad); }
    return e;
  }

  // ── Camera feel, measured on maptap.gg (Dec 2026) by driving both globes
  // headlessly with the same drags, flicks, wheel notches and pinches. Heights
  // are above the ground in globe radii (MapTap's own "altitude" is the camera's
  // distance from the centre, i.e. one more than these).
  var HOME_ALT = 1.45;       // MapTap's view for every game state (its 2.45)
  var MIN_ALT = 0.019;       // closest MapTap allows (MapTap+; free stops at 0.07)
  var MAX_ALT = 9;
  var DAMPING = 0.1;         // glide after letting go
  var PINCH_SPEED = 0.4;     // two-finger pinch: distance scales by (spread ratio)^0.4
  var WHEEL_IN = 0.8, WHEEL_OUT = 1.2;  // a mouse-wheel notch: height ×0.8 in, ×1.2 out
  var EASE = 0.15, EASE_MS = 500;       // ...eased in at 15% of the gap per 60 Hz frame
  var AIM_KEEP = 0.3, AIM_PULL = 0.3;   // zooming in drifts the globe toward the pointer

  // Drag speed by height: full speed (0.5) from MapTap's start view outwards,
  // easing down to 0.01 near the ground so precise aiming is possible.
  function rotateSpeedAt(alt) {
    var t = Math.max(0, Math.min(1, (alt - 0.05) / 1.45));
    return 0.01 + t * 0.49;
  }

  function tuneControls(alt) {
    var c = globe.controls();
    c.rotateSpeed = rotateSpeedAt(alt);
    c.zoomSpeed = PINCH_SPEED;   // globe.gl resets these on every camera change
  }

  // ── Wheel and trackpad zoom, done here rather than by three.js so it moves
  // like MapTap's: each step scales the height above the ground (not the
  // distance to the centre, which dives through the last few hundred km in one
  // notch), eases in over a few frames, and when zooming in drifts the point
  // under the pointer toward the screen centre. ──
  var zoomGoal = null, zoomAt = 0, lastFrame = 0;
  function onWheel(e) {
    e.preventDefault();
    e.stopPropagation();   // keep it from three.js's own wheel zoom
    var dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 600 : 1);
    if (!dy) return;
    var step;
    if (Math.abs(dy) > 20) step = dy > 0 ? WHEEL_OUT : WHEEL_IN;      // mouse wheel notch
    else step = 1 + Math.sign(dy) * Math.sqrt(Math.abs(dy)) * 0.02;   // trackpad scroll or pinch
    if (dy < 0) aimToward(e.clientX, e.clientY);
    var now = performance.now();
    if (zoomGoal == null || now - zoomAt > EASE_MS) zoomGoal = globe.pointOfView().altitude;
    zoomGoal = Math.max(MIN_ALT, Math.min(MAX_ALT, zoomGoal * step));
    zoomAt = now;
  }

  // Turn the globe a share (AIM_PULL) of the way from the point under the pointer
  // to the point AIM_KEEP of the way from the centre to the pointer. Repeated
  // notches bring the place you're pointing at most of the way to the centre.
  function aimToward(cx, cy) {
    var rect = el.getBoundingClientRect();
    var x = cx - rect.left, y = cy - rect.top, mx = rect.width / 2, my = rect.height / 2;
    var under = globe.toGlobeCoords(x, y);
    if (!under) return;
    var hold = globe.toGlobeCoords(mx + AIM_KEEP * (x - mx), my + AIM_KEEP * (y - my)) || globe.pointOfView();
    var dLng = under.lng - hold.lng;
    if (dLng > 180) dLng -= 360;
    if (dLng < -180) dLng += 360;
    // Fed through the controls' own damped rotation, as a drag would be.
    var d = globe.controls()._sphericalDelta;
    if (!d) return;
    d.theta += dLng * Math.PI / 180 * AIM_PULL;
    d.phi += (hold.lat - under.lat) * Math.PI / 180 * AIM_PULL;
  }

  // Per frame: move the camera height toward the wheel's goal.
  function easeZoom(now) {
    var dt = Math.min(100, now - (lastFrame || now));
    lastFrame = now;
    if (zoomGoal == null) return;
    if (now - zoomAt > EASE_MS) { zoomGoal = null; return; }
    var cam = globe.camera(), R = globe.getGlobeRadius();
    var h = cam.position.length() / R - 1;
    if (Math.abs(zoomGoal - h) < 1e-5) return;
    var k = 1 - Math.pow(1 - EASE, dt / (1000 / 60));
    cam.position.setLength(R * (1 + h + (zoomGoal - h) * k));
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
      .atmosphereAltitude(0.15)
      .htmlElementsData([])
      .htmlLat('lat').htmlLng('lng').htmlAltitude(0)
      .htmlElement(markerEl)
      .arcsData([])
      .arcStartLat('a').arcStartLng('b').arcEndLat('c').arcEndLng('d')
      .arcColor(function () { return ['#ff6b6b', '#4be3a2']; })
      .arcStroke(0.45).arcsTransitionDuration(0)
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
      .onZoom(function (pov) { tuneControls(pov.altitude); camAlt = pov.altitude; fadeGlow(); fitArc(); });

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
    var R = globe.getGlobeRadius();
    c.minDistance = R * (1 + MIN_ALT);   // about 120 km up
    c.maxDistance = R * (1 + MAX_ALT);
    c.enableDamping = true;
    c.dampingFactor = DAMPING;
    // globe.gl turns on three.js's zoom-to-cursor, which shifts the orbit centre
    // off the globe and makes pinches slide sideways; MapTap zooms about the centre.
    c.zoomToCursor = false;
    c.addEventListener('start', function () { zoomGoal = null; });
    el.addEventListener('wheel', onWheel, { capture: true, passive: false });
    globe.pointOfView({ lat: 15, lng: 20, altitude: HOME_ALT });
    tuneControls(HOME_ALT);

    // Flat, even light, as on MapTap (its globe is unlit): the imagery shows its
    // own colours with no shading toward the edges.
    var lights = globe.lights();
    lights[0].color.set(0xffffff); lights[0].intensity = Math.PI;
    lights[1].intensity = 0;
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

  // Each frame: ease the wheel zoom, keep the base image visible just beneath
  // the tiles (globe.gl hides it once tiles are on) and switch tiles on or off.
  // The scene is searched only until the base globe and tile engine are found;
  // after that the per-frame work is a handful of assignments.
  var baseMesh = null;
  function upkeep(now) {
    easeZoom(now);
    var alt = globe.pointOfView().altitude;
    if (alt !== camAlt) { camAlt = alt; fadeGlow(); fitArc(); }
    if (!baseMesh || !tileEngine) findParts();
    if (tileEngine) syncTiles();
    if (baseMesh) {
      var m = baseMesh.material;
      baseMesh.visible = true;
      baseMesh.scale.setScalar(1 - baseDepth(camAlt));
      if (m.map && !m.__ttmGraded) grade(m);
      if (!glowObj && m.map && window.TTM_ISLANDS) glowObj = buildGlow(baseMesh);
    }
    requestAnimationFrame(upkeep);
  }

  function findParts() {
    var base = globe.globeMaterial();
    globe.scene().traverse(function (o) {
      if (o.thresholds && !tileEngine) adoptTileEngine(o);
      if (o.isMesh && o.material === base) baseMesh = o;
    });
  }

  // Grade each tile as globe.gl adds it, which it does the moment the tile's
  // image arrives, so a tile is never drawn even once in its raw colours (raw
  // tiles are darker, with a near-black sea, and showed as dark squares).
  function adoptTileEngine(engine) {
    tileEngine = engine;
    sharpen(engine);
    var add = engine.add;
    engine.add = function () {
      for (var i = 0; i < arguments.length; i++) {
        var m = arguments[i] && arguments[i].material;
        if (m && m.map && !m.__ttmGraded) grade(m);
      }
      return add.apply(this, arguments);
    };
    engine.traverse(function (o) { if (o.material && o.material.map && !o.material.__ttmGraded) grade(o.material); });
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

  // The answer arc's width is set on the globe, so zoomed in it would swell into
  // a thick band. Thin it in proportion to height below the reveal's usual
  // framing, so it stays about the same width on screen. Changed in 20% steps,
  // as each change rebuilds the arc.
  var arcStep = null;
  function fitArc() {
    var w = 0.45 * Math.max(0.03, Math.min(1, camAlt / 1.2));
    var st = Math.round(Math.log(w) / Math.log(1.2));
    if (st === arcStep) return;
    arcStep = st;
    globe.arcStroke(Math.pow(1.2, st));
  }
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

  // ── Reveal outlines ──
  // globe.gl draws polygon strokes as 1-pixel WebGL lines, which vanish on
  // desert, snow and busy imagery. These are wide screen-space ribbons instead:
  // a bright line over a soft dark halo, a fixed number of pixels wide at any
  // zoom, drawn over the imagery (no depth test; the far side of the globe is
  // cut off in the shader). One mesh per outline and pass, built once per
  // reveal and disposed on clear.
  var OUTLINE_VS = [
    'attribute vec3 prev;',
    'attribute vec3 next;',
    'attribute float side;',
    'uniform vec2 uRes;',
    'uniform float uHalf;',
    'uniform float uRadius;',
    'varying float vDist;',
    'varying float vVis;',
    'vec2 scr(vec4 c) { return c.xy / c.w * uRes * 0.5; }',
    'void main() {',
    '  vec4 w = modelMatrix * vec4(position, 1.0);',
    // Above the horizon seen from the camera, i.e. on the near side of the globe.
    '  vVis = dot(normalize(w.xyz), cameraPosition) - uRadius;',
    '  mat4 m = projectionMatrix * modelViewMatrix;',
    '  vec4 c = m * vec4(position, 1.0);',
    '  vec2 s = scr(c), a = s - scr(m * vec4(prev, 1.0)), b = scr(m * vec4(next, 1.0)) - s;',
    '  float la = length(a), lb = length(b);',
    '  a = la > 1e-4 ? a / la : (lb > 1e-4 ? b / lb : vec2(1.0, 0.0));',
    '  b = lb > 1e-4 ? b / lb : a;',
    '  vec2 t = a + b;',
    '  t = length(t) > 1e-4 ? normalize(t) : a;',
    '  vec2 n = vec2(-t.y, t.x);',
    // Mitred join, capped at 2x so sharp corners do not spike.
    '  float k = 1.0 / max(dot(n, vec2(-a.y, a.x)), 0.5);',
    '  c.xy += n * side * uHalf * k / (uRes * 0.5) * c.w;',
    '  vDist = side * uHalf;',
    '  gl_Position = c;',
    '}'
  ].join('\n');
  var OUTLINE_FS = [
    'uniform vec3 uColor;',
    'uniform float uOpacity;',
    'uniform float uHalf;',
    'uniform float uSoft;',
    'varying float vDist;',
    'varying float vVis;',
    'void main() {',
    '  if (vVis < 0.0) discard;',
    '  float a = 1.0 - smoothstep(uHalf - uSoft, uHalf, abs(vDist));',
    '  gl_FragColor = vec4(uColor, uOpacity * a);',
    '}'
  ].join('\n');

  var FILL_VS = [
    'uniform float uRadius;',
    'varying float vVis;',
    'void main() {',
    '  vVis = dot(normalize((modelMatrix * vec4(position, 1.0)).xyz), cameraPosition) - uRadius;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}'
  ].join('\n');
  var FILL_FS = [
    'uniform vec3 uColor;',
    'uniform float uOpacity;',
    'varying float vVis;',
    'void main() {',
    '  if (vVis < 0.0) discard;',
    '  gl_FragColor = vec4(uColor, uOpacity);',
    '}'
  ].join('\n');

  // Outline styles. Widths are CSS pixels at the reveal zoom; the halo is the
  // dark band under the line that makes it read on pale ground.
  var OUTLINE = {
    country: { color: '#4be3a2', width: 4, halo: 9, order: 1 },
    wrongCountry: { color: '#ff6b6b', width: 3.5, halo: 8.5, order: 1 },
    region: { color: '#ffd400', width: 3, halo: 8, order: 2 },
    wrongRegion: { color: '#ff6b6b', width: 2.6, halo: 7.5, order: 2 }
  };
  var OUTLINE_ALT = 0.0008;   // about 5 km up: on the ground, as far as the eye can tell
  var outlineObjs = [], fillMats = [], outlineKitCache = null;

  // three.js constructors, taken from objects globe.gl already made (its bundle
  // doesn't export THREE): Mesh from the globe, ShaderMaterial from the atmosphere.
  function outlineKit() {
    if (outlineKitCache) return outlineKitCache;
    var mesh = null, shader = null, base = globe.globeMaterial();
    globe.scene().traverse(function (o) {
      if (!mesh && o.isMesh && o.material === base) mesh = o;
      if (!shader && o.material && o.material.isShaderMaterial && !o.material.isRawShaderMaterial) shader = o.material;
    });
    if (!mesh) return null;
    var P = Object.getPrototypeOf(mesh.geometry);
    while (Object.getPrototypeOf(P) && Object.getPrototypeOf(P).setAttribute) P = Object.getPrototypeOf(P);
    var A = Object.getPrototypeOf(mesh.geometry.attributes.position);
    while (Object.getPrototypeOf(A) && Object.getPrototypeOf(A).setXYZ) A = Object.getPrototypeOf(A);
    outlineKitCache = {
      Mesh: mesh.constructor, Geometry: P.constructor, Attr: A.constructor,
      // Without a ShaderMaterial in the scene, any material will do: its shaders are replaced.
      Material: shader ? shader.constructor : base.constructor
    };
    return outlineKitCache;
  }

  // The rings of a Polygon / MultiPolygon, outer rings and holes alike, as
  // [lng, lat] polylines. Cuts along the 180° meridian (Russia, Fiji) are not
  // borders, so a ring is split there into open lines.
  function outlineLines(geom) {
    var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates :
      geom.type === 'LineString' ? [[geom.coordinates]] : geom.type === 'MultiLineString' ? [geom.coordinates] : [];
    var open = /LineString$/.test(geom.type);
    var lines = [];
    polys.forEach(function (poly) {
      poly.forEach(function (ring) {
        var n = ring.length;
        var shut = n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1];
        if (open && !shut) {
          // A border segment of a mesh: split it wherever it runs along the 180° cut.
          var part = [ring[0]];
          for (var q = 1; q < n; q++) {
            if (Math.abs(ring[q - 1][0]) > 179.99 && Math.abs(ring[q][0]) > 179.99) {
              if (part.length > 1) lines.push({ pts: part, closed: false });
              part = [];
            }
            part.push(ring[q]);
          }
          if (part.length > 1) lines.push({ pts: part, closed: false });
          return;
        }
        if (shut) n--;
        if (n < 2) return;
        var seam = function (i) { var a = ring[i], b = ring[(i + 1) % n]; return Math.abs(a[0]) > 179.99 && Math.abs(b[0]) > 179.99; };
        var start = -1;
        for (var i = 0; i < n; i++) if (seam(i)) { start = i; break; }
        if (start < 0) { lines.push({ pts: ring.slice(0, n), closed: true }); return; }
        // Walk once round from just after a seam edge, starting a new line at each seam.
        var cur = [];
        for (var j = 1; j <= n; j++) {
          var idx = (start + j) % n;
          cur.push(ring[idx]);
          if (seam(idx)) { if (cur.length > 1) lines.push({ pts: cur, closed: false }); cur = []; }
        }
        if (cur.length > 1) lines.push({ pts: cur, closed: false });
      });
    });
    return lines;
  }

  // Ribbon geometry for one feature: two vertices per point (one each side),
  // each knowing its neighbours so the vertex shader can mitre the joins.
  // Long edges are split to follow the sphere; the 50m data needs no thinning.
  function outlineGeometry(kit, geom, alt) {
    var pos = [], prev = [], next = [], side = [], index = [];
    outlineLines(geom).forEach(function (line) {
      var pts = [], src = line.pts;
      for (var i = 0; i < src.length; i++) {
        pts.push(src[i]);
        var b = line.closed || i + 1 < src.length ? src[(i + 1) % src.length] : null;
        if (!b) continue;
        // The short way round: an edge from 179.9° to -179.9° crosses the date line.
        var dl = b[0] - src[i][0], dp = b[1] - src[i][1];
        if (dl > 180) dl -= 360; else if (dl < -180) dl += 360;
        var steps = Math.ceil(Math.max(Math.abs(dl), Math.abs(dp)));
        for (var s = 1; s < steps; s++) pts.push([src[i][0] + dl * s / steps, src[i][1] + dp * s / steps]);
      }
      var n = pts.length, first = pos.length / 3;
      var xyz = pts.map(function (p) { var c = globe.getCoords(p[1], p[0], alt); return [c.x, c.y, c.z]; });
      for (var k = 0; k < n; k++) {
        var p = xyz[k];
        var pv = xyz[k > 0 ? k - 1 : line.closed ? n - 1 : 0];
        var nx = xyz[k < n - 1 ? k + 1 : line.closed ? 0 : n - 1];
        for (var sd = -1; sd <= 1; sd += 2) {
          pos.push(p[0], p[1], p[2]); prev.push(pv[0], pv[1], pv[2]); next.push(nx[0], nx[1], nx[2]); side.push(sd);
        }
      }
      var segs = line.closed ? n : n - 1;
      for (var q = 0; q < segs; q++) {
        var a0 = first + 2 * q, b0 = first + 2 * ((q + 1) % n);
        index.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0);
      }
    });
    if (!pos.length) return null;
    var g = new kit.Geometry();
    g.setAttribute('position', new kit.Attr(new Float32Array(pos), 3));
    g.setAttribute('prev', new kit.Attr(new Float32Array(prev), 3));
    g.setAttribute('next', new kit.Attr(new Float32Array(next), 3));
    g.setAttribute('side', new kit.Attr(new Float32Array(side), 1));
    g.setIndex(index);
    return g;
  }

  function hexRgb(h) { var v = parseInt(h.slice(1), 16); return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255]; }

  // Line width for the camera height: full width at country scale, a little
  // thinner with the whole globe in view so small countries aren't swallowed.
  function outlineScale(alt) { return alt <= 1 ? 1 : Math.max(0.6, 1 - 0.2 * (alt - 1)); }

  // A see-through material with our own shaders, drawn over the imagery
  // without a depth test (the shaders drop the far side of the globe).
  function revealMaterial(kit, vs, fs, key, u) {
    var mat = new kit.Material({ transparent: true, depthTest: false, depthWrite: false, side: 2 /* DoubleSide */ });
    mat.__ttmGraded = true;   // not imagery: keep the colour grade off it
    mat.onBeforeCompile = function (sh) {
      sh.vertexShader = vs;
      sh.fragmentShader = fs;
      Object.keys(u).forEach(function (k) { sh.uniforms[k] = u[k]; });
    };
    mat.customProgramCacheKey = function () { return key; };
    return mat;
  }

  // The tinted fill inside an outline: globe.gl builds the cap mesh, this is its
  // material. Drawn like the lines (no depth test, far side dropped), so it can
  // sit at ground level, matching the lines and the imagery, with no gaps where
  // large flat cap triangles would dip under the map tiles, and no flicker
  // between a province's fill and its country's.
  function fillMaterial(color, opacity) {
    var kit = outlineKit();
    if (!kit) return null;
    var mat = revealMaterial(kit, FILL_VS, FILL_FS, 'ttm-fill', {
      uRadius: { value: globe.getGlobeRadius() }, uColor: { value: hexRgb(color) }, uOpacity: { value: opacity }
    });
    fillMats.push(mat);
    return mat;
  }

  function outlineMesh(kit, geo, cssWidth, soft, color, opacity, order) {
    var u = {
      uRes: { value: [1, 1] }, uHalf: { value: 1 }, uSoft: { value: 1 }, uRadius: { value: globe.getGlobeRadius() },
      uColor: { value: hexRgb(color) }, uOpacity: { value: opacity }
    };
    var mesh = new kit.Mesh(geo, revealMaterial(kit, OUTLINE_VS, OUTLINE_FS, 'ttm-outline', u));
    mesh.frustumCulled = false;
    mesh.renderOrder = 50 + order;
    mesh.onBeforeRender = function (renderer, scene, camera) {
      var pr = renderer.getPixelRatio(), cv = renderer.domElement;
      var alt = camera.position.length() / globe.getGlobeRadius() - 1;
      var half = cssWidth * outlineScale(alt) * pr / 2;
      u.uRes.value = [cv.width, cv.height];
      u.uHalf.value = half + 0.5 * pr;     // half a pixel more for the soft edge
      u.uSoft.value = Math.min(half, soft * pr);
    };
    return mesh;
  }

  function addOutline(geom, style, alt) {
    var kit = outlineKit();
    if (!kit || !geom) return;
    var geo = outlineGeometry(kit, geom, alt);
    if (!geo) return;
    // Halos first (all of them), then country lines, then province lines on top.
    var halo = outlineMesh(kit, geo, style.halo, style.halo * 0.3, '#05080c', 0.62, 0);
    var line = outlineMesh(kit, geo, style.width, 1, style.color, 1, style.order);
    globe.scene().add(halo);
    globe.scene().add(line);
    outlineObjs.push(halo, line);
  }

  function clearOutlines() {
    var geos = [];
    outlineObjs.forEach(function (o) {
      if (o.parent) o.parent.remove(o);
      if (geos.indexOf(o.geometry) < 0) geos.push(o.geometry);
      o.material.dispose();
    });
    geos.forEach(function (g) { g.dispose(); });
    fillMats.forEach(function (m) { m.dispose(); });
    outlineObjs = []; fillMats = [];
  }

  // ── Atlas: every province of the chosen countries, for the Provinces tab ──
  // Tinted fills (neighbours never share a tint), thin white province borders,
  // a stronger line round each country, and name labels that appear as you
  // zoom in (bigger provinces first, never overlapping). Highlights (the
  // province you picked, or a quiz answer) go on top with the reveal's styles.
  var ATLAS_TINTS = ['#4be3a2', '#ffc24b', '#5aa9ff', '#ff8fa3', '#c59bff', '#7ee0e0', '#f2f27a'];
  var ATLAS_LINE = {
    inner: { color: '#ffffff', width: 1.3, halo: 3.6, opacity: 0.8 },
    outer: { color: '#fff4c8', width: 2.4, halo: 5.5, opacity: 0.95 }
  };
  var HIGHLIGHT = {
    gold: { line: OUTLINE.region, fill: '#ffd400', op: 0.34 },
    green: { line: OUTLINE.country, fill: '#4be3a2', op: 0.34 },
    red: { line: OUTLINE.wrongRegion, fill: '#ff6b6b', op: 0.3 }
  };
  var atlas = null;   // { isos, fills, polys, lineObjs, labels, showLabels, hl: { polys, objs }, marks }
  var tintMats = {};

  function tintMaterial(color, opacity) {
    var k = color + opacity;
    if (!tintMats[k]) {
      var kit = outlineKit();
      if (!kit) return null;
      tintMats[k] = revealMaterial(kit, FILL_VS, FILL_FS, 'ttm-fill', {
        uRadius: { value: globe.getGlobeRadius() }, uColor: { value: hexRgb(color) }, uOpacity: { value: opacity }
      });
    }
    return tintMats[k];
  }

  function ribbon(geom, style, bucket, order) {
    var kit = outlineKit();
    if (!kit || !geom) return;
    var geo = outlineGeometry(kit, geom, OUTLINE_ALT);
    if (!geo) return;
    var halo = outlineMesh(kit, geo, style.halo, style.halo * 0.3, '#05080c', 0.5, 0);
    var line = outlineMesh(kit, geo, style.width, 1, style.color, style.opacity == null ? 1 : style.opacity, order);
    globe.scene().add(halo);
    globe.scene().add(line);
    bucket.push(halo, line);
  }
  function dropObjs(list) {
    var geos = [];
    list.forEach(function (o) {
      if (o.parent) o.parent.remove(o);
      if (geos.indexOf(o.geometry) < 0) geos.push(o.geometry);
      o.material.dispose();
    });
    geos.forEach(function (g) { g.dispose(); });
  }

  // Greedy colouring over the shared-border graph: no two neighbours alike.
  function tintIndex(geoms) {
    var nb = topojson.neighbors(geoms), col = [];
    var order = geoms.map(function (g, i) { return i; }).sort(function (a, b) { return nb[b].length - nb[a].length; });
    order.forEach(function (i) {
      var used = {};
      nb[i].forEach(function (j) { if (col[j] != null) used[col[j]] = true; });
      var c = 0;
      while (used[c]) c++;
      col[i] = (c + i % 2 * 3) % ATLAS_TINTS.length;   // vary the start so big maps aren't two-tone
      if (nb[i].some(function (j) { return col[j] === col[i]; })) col[i] = c;
    });
    return col;
  }

  /*
   * showAtlas({ isos: ['BR', ...], fills: true, labels: true, info: TTM_PROVINCES })
   * Replaces any atlas already shown.
   */
  function showAtlas(o) {
    clearAtlas();
    clearMarks();
    var topo = window.TTM_REGIONS;
    if (!topo || !R()) return;
    var all = topo.objects.r.geometries;
    var pick = all.filter(function (g) { return o.isos.indexOf(g.properties.c) >= 0; });
    var feats = R().features.filter(function (f) { return o.isos.indexOf(f.properties.c) >= 0; });
    var col = tintIndex(pick);
    var info = o.info || {};
    atlas = { isos: o.isos.slice(), fills: o.fills !== false, polys: [], lineObjs: [], labels: [], showLabels: o.labels !== false,
      hl: { polys: [], objs: [] }, marks: [], feats: feats };
    feats.forEach(function (f, i) {
      atlas.polys.push({ type: 'Feature', geometry: f.geometry, properties: f.properties, __alt: OUTLINE_ALT,
        __tint: ATLAS_TINTS[col[i]] });
      var k = f.properties.c + '|' + f.properties.n, inf = info[k];
      if (inf && inf.l) atlas.labels.push({ kind: 'plabel', key: k, label: f.properties.n, lat: inf.l[1], lng: inf.l[0], size: Math.sqrt(inf.a || 1) });
    });
    atlas.labels.sort(function (a, b) { return b.size - a.size; });
    var coll = { type: 'GeometryCollection', geometries: pick };
    ribbon(topojson.mesh(topo, coll, function (a, b) { return a !== b; }), ATLAS_LINE.inner, atlas.lineObjs, 1);
    ribbon(topojson.mesh(topo, coll, function (a, b) { return a === b; }), ATLAS_LINE.outer, atlas.lineObjs, 1);
    drawAtlasPolys();
    drawAtlasMarks();
    if (!labelRaf) labelRaf = requestAnimationFrame(labelLoop);
  }

  function drawAtlasPolys() {
    if (!atlas) return;
    var polys = [];
    if (atlas.fills) atlas.polys.forEach(function (p) { p.__capMat = tintMaterial(p.__tint, 0.3); polys.push(p); });
    atlas.hl.polys.forEach(function (p) { polys.push(p); });
    globe.polygonCapMaterial(function (f) { return f.__capMat; }).polygonsData(polys);
  }
  function drawAtlasMarks() {
    if (!atlas) return;
    globe.htmlElementsData((atlas.showLabels || atlas.hl.labels ? atlas.labels : []).concat(atlas.marks));
    lastLabelPov = null;
  }

  /*
   * highlight([{ feature, style: 'gold' | 'green' | 'red', label?: true }], marks?)
   * marks: extra pins, e.g. [{ kind: 'cap', lat, lng, label }]. Pass [] to clear.
   */
  function highlight(list, marks, rings) {
    if (!atlas) return;
    dropObjs(atlas.hl.objs);
    atlas.hl = { polys: [], objs: [], keys: {} };
    (list || []).forEach(function (h) {
      var st = HIGHLIGHT[h.style] || HIGHLIGHT.gold;
      var f = h.feature;
      atlas.hl.polys.push({ type: 'Feature', geometry: f.geometry, properties: {}, __alt: OUTLINE_ALT, __capMat: tintMaterial(st.fill, st.op) });
      ribbon(f.geometry, st.line, atlas.hl.objs, st.line.order + 1);
      atlas.hl.keys[f.properties.c + '|' + f.properties.n] = h.style;
    });
    atlas.hl.labels = list && list.some(function (h) { return h.label; });
    atlas.labels.forEach(function (l) { var s = atlas.hl.keys[l.key]; l.sel = !!s; l.bad = s === 'red'; if (l.el) { l.el.classList.toggle('sel', l.sel); l.el.classList.toggle('bad', l.bad); } });
    atlas.marks = marks || [];
    globe.ringsData(rings || []);
    drawAtlasPolys();
    drawAtlasMarks();
  }

  function setAtlasOptions(o) {
    if (!atlas) return;
    if (o.fills != null && o.fills !== atlas.fills) { atlas.fills = !!o.fills; drawAtlasPolys(); }
    if (o.labels != null && o.labels !== atlas.showLabels) { atlas.showLabels = !!o.labels; drawAtlasMarks(); }
    if (o.lines != null) atlas.lineObjs.forEach(function (m) { m.visible = !!o.lines; });
  }

  function clearAtlas() {
    if (!atlas) return;
    dropObjs(atlas.lineObjs);
    dropObjs(atlas.hl.objs);
    atlas = null;
    globe.polygonsData([]).htmlElementsData([]).ringsData([]);
  }

  // Labels: shown once a province is big enough on screen, then placed largest first, skipping any that would overlap
  // one already placed. A picked province is always named. Rechecked a few
  // times a second while the camera moves.
  var labelRaf = null, lastLabelPov = null, lastLabelAt = 0;
  var EARTH_KM = 6371;
  function labelLoop(now) {
    if (!atlas) { labelRaf = null; return; }
    labelRaf = requestAnimationFrame(labelLoop);
    if (now - lastLabelAt < 120) return;
    var pov = globe.pointOfView();
    var key = pov.lat.toFixed(3) + ',' + pov.lng.toFixed(3) + ',' + pov.altitude.toFixed(4) + ',' + el.clientWidth;
    if (key === lastLabelPov && now - lastLabelAt < 600) return;
    lastLabelPov = key;
    lastLabelAt = now;
    // A province's rough size in screen pixels: shown from about 38 px across.
    var kmPerPx = 2 * pov.altitude * Math.tan(25 * Math.PI / 180) * EARTH_KM / Math.max(1, el.clientHeight);
    var minSize = 38 * kmPerPx;
    var taken = [];
    var list = atlas.labels.filter(function (l) { return l.el; });
    // Picked ones first so they always win a clash.
    list.sort(function (a, b) { return (b.sel ? 1 : 0) - (a.sel ? 1 : 0); });
    el.querySelectorAll('.ref-label').forEach(function (n) { taken.push(n.getBoundingClientRect()); });
    list.forEach(function (l) {
      var t = l.el.firstChild;
      var want = l.sel || (atlas.showLabels && l.size >= minSize);
      if (!want) { t.style.visibility = 'hidden'; return; }
      t.style.visibility = '';
      var r = t.getBoundingClientRect();
      if (!r.width) return;   // behind the globe
      var clash = !l.sel && taken.some(function (x) { return hits(r, x); });
      t.style.visibility = clash ? 'hidden' : '';
      if (!clash) taken.push(r);
    });
  }

  // The province at a point, among the atlas countries (or the given ones).
  function provinceAt(lat, lng, isos, nearKm) {
    var reg = R();
    if (!reg) return null;
    var list = isos || (atlas ? atlas.isos : Object.keys(reg.idx));
    for (var i = 0; i < list.length; i++) {
      var hit = reg.at(list[i], lat, lng);
      if (hit) return hit;
    }
    if (nearKm) for (var j = 0; j < list.length; j++) {
      var near = reg.at(list[j], lat, lng, nearKm);
      if (near) return near;
    }
    return null;
  }
  function provinceFeature(iso, name) {
    var reg = R();
    var ix = reg && reg.idx[iso];
    var it = ix && ix.byId(name);
    return it ? it.feature : null;
  }

  function flyTo(lat, lng, alt, ms) {
    zoomGoal = null;
    globe.controls().autoRotate = false;
    globe.pointOfView({ lat: lat, lng: lng, altitude: alt == null ? globe.pointOfView().altitude : alt }, ms == null ? 900 : ms);
  }

  // ── Round visuals ──
  function clearMarks() {
    revealing = false;
    globe.htmlElementsData([]).arcsData([]).ringsData([]).polygonsData([]);
    clearOutlines();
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

    // Each outlined shape: a faint fill (a globe.gl polygon cap with our own
    // material, no stroke) and a wide outline on top (addOutline). Province
    // lines go over country lines.
    clearOutlines();
    var polys = [], lines = [];
    var feats = features();
    function find(id) { for (var i = 0; i < feats.length; i++) if (feats[i].id === id) return feats[i]; return null; }
    function add(role, f, fill, opacity, style) {
      var rgb = hexRgb(fill).map(function (v) { return Math.round(v * 255); });
      polys.push({ type: 'Feature', id: role, geometry: f.geometry, properties: {}, __alt: OUTLINE_ALT,
        __capMat: fillMaterial(fill, opacity), __cap: 'rgba(' + rgb.join(',') + ',' + opacity + ')' });
      lines.push([f.geometry, style]);
    }
    var tf = o.targetCountryId && find(o.targetCountryId);
    if (tf) add('target-country', tf, OUTLINE.country.color, 0.18, OUTLINE.country);
    if (o.tapCountryId && o.tapCountryId !== o.targetCountryId) {
      var ff = find(o.tapCountryId);
      if (ff) add('tap-country', ff, OUTLINE.wrongCountry.color, 0.16, OUTLINE.wrongCountry);
    }
    var sameRegion = o.tapRegion && o.targetRegion && o.tapRegion.c === o.targetRegion.c && o.tapRegion.n === o.targetRegion.n;
    if (o.tapRegion && !sameRegion) add('tap-region', o.tapRegion.feature, OUTLINE.wrongRegion.color, 0.12, OUTLINE.wrongRegion);
    if (o.targetRegion) add('target-region', o.targetRegion.feature, OUTLINE.region.color, 0.2, OUTLINE.region);
    globe.polygonCapMaterial(function (f) { return f.__capMat; }).polygonsData(polys);
    lines.forEach(function (l) { addOutline(l[0], l[1], OUTLINE_ALT); });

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
    zoomGoal = null;
    globe.controls().autoRotate = false;   // home screen's slow spin must not carry into play
    var pov = globe.pointOfView();
    globe.pointOfView({ lat: Math.max(-60, Math.min(60, pov.lat)), lng: pov.lng, altitude: Math.max(pov.altitude, HOME_ALT) }, 700);
  }

  function zoomBy(f) {
    var pov = globe.pointOfView();
    zoomGoal = null;
    globe.pointOfView({ lat: pov.lat, lng: pov.lng, altitude: Math.min(MAX_ALT, Math.max(MIN_ALT, pov.altitude * f)) }, 300);
  }

  window.TTMGlobe = {
    init: init,
    resize: resize,
    setTappable: function (v) { tappable = !!v; el.classList.toggle('tappable', tappable); if (tappable) globe.controls().autoRotate = false; },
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
    showAtlas: showAtlas,
    clearAtlas: clearAtlas,
    highlight: highlight,
    setAtlasOptions: setAtlasOptions,
    provinceAt: provinceAt,
    provinceFeature: provinceFeature,
    provinceNear: function (iso, name, lat, lng, km) { var ix = R() && R().idx[iso]; return !!(ix && ix.containsNear(name, lat, lng, km)); },
    flyTo: flyTo,
    pointOfView: function () { return globe.pointOfView(); },
    screenToLatLng: function (cx, cy) { var r = el.getBoundingClientRect(); return globe.toGlobeCoords(cx - r.left, cy - r.top); },
    autoRotate: function (on) { var c = globe.controls(); c.autoRotate = !!on; c.autoRotateSpeed = 0.35; },
    pause: function () { globe.pauseAnimation(); },
    resume: function () { globe.resumeAnimation(); },
    get instance() { return globe; }
  };
})();
