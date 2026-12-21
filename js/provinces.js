/*
 * Provinces tab: learn the provinces and states of the big countries.
 *   explore – spin the globe with every province tinted and named; tap one
 *             (or pick it from the list) for its capital, size, neighbours and
 *             main cities. No score, nothing recorded.
 *   tap     – quiz: a province is named, tap it on the globe.
 *   name    – quiz: a province is lit up, pick its name from four.
 * Quiz answers feed a small spaced-repetition record per province (TTMStore.prov),
 * so missed and new provinces come up first and learned ones come back later.
 */
(function () {
  'use strict';
  var Globe = window.TTMGlobe, Store = window.TTMStore, G = window.TTMGeo;
  var INFO = window.TTM_PROVINCES || {};
  // Times each province was the answer in MapTap's daily game over a year of past days.
  var MT = window.TTM_MAPTAP_PROVINCES || null;
  var $ = function (s) { return document.querySelector(s); };
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // The countries, in the order the chips show them. view: [lat, lng] of the
  // middle and the rough [height, width] in km to fit on screen.
  var COUNTRIES = [
    { c: 'BR', n: 'Brazil', view: [-14, -53], km: [4300, 4300] },
    { c: 'AR', n: 'Argentina', view: [-39, -64], km: [3700, 1500] },
    { c: 'CN', n: 'China', view: [35.5, 104], km: [3600, 5000] },
    { c: 'IN', n: 'India', view: [22, 81], km: [3300, 3000] },
    { c: 'CA', n: 'Canada', view: [61, -97], km: [3600, 5000] },
    { c: 'RU', n: 'Russia', view: [63, 98], km: [3600, 6800] },
    { c: 'US', n: 'USA', view: [39, -98], km: [2700, 4600] },
    { c: 'MX', n: 'Mexico', view: [23.5, -102], km: [2000, 3000] },
    { c: 'AU', n: 'Australia', view: [-27, 134], km: [3300, 4000] },
    { c: 'PK', n: 'Pakistan', view: [30, 69.5], km: [1600, 1400] },
    { c: 'ID', n: 'Indonesia', view: [-2.5, 118], km: [2000, 5100] },
    { c: 'GB', n: 'UK', view: [54.8, -3.5], km: [1000, 650] }
  ];
  var BY_ISO = {};
  COUNTRIES.forEach(function (c) { BY_ISO[c.c] = c; });
  var ALL_ISOS = COUNTRIES.map(function (c) { return c.c; });

  // Specks too small to quiz on (they still show on the globe). Natural Earth's
  // Puducherry is only its Mahé enclave on the Kerala coast, far from Puducherry itself.
  var SKIP = { 'AU|Ashmore and Cartier Islands': 1, 'AU|Jervis Bay Territory': 1, 'AU|Lord Howe Island': 1, 'AU|Macquarie Island': 1,
    'IN|Puducherry': 1 };

  // What each country calls its provinces, and the exceptions.
  var WORD = { BR: 'state', AR: 'province', CN: 'province', IN: 'state', CA: 'province', RU: 'federal subject', US: 'state',
    MX: 'state', AU: 'state', PK: 'province', ID: 'island group', GB: 'nation' };
  var PLURAL = { 'federal subject': 'federal subjects', 'island group': 'island groups', nation: 'nations', state: 'states', province: 'provinces' };
  var KIND = {
    'CA|Yukon': 'territory', 'CA|Northwest Territories': 'territory', 'CA|Nunavut': 'territory',
    'CN|Inner Mongolia': 'autonomous region', 'CN|Tibet': 'autonomous region', 'CN|Xinjiang': 'autonomous region',
    'CN|Guangxi': 'autonomous region', 'CN|Ningxia': 'autonomous region',
    'CN|Beijing': 'municipality', 'CN|Shanghai': 'municipality', 'CN|Tianjin': 'municipality', 'CN|Chongqing': 'municipality',
    'IN|Delhi': 'union territory', 'IN|Chandigarh': 'union territory', 'IN|Puducherry': 'union territory',
    'IN|Lakshadweep': 'union territory', 'IN|Andaman and Nicobar Islands': 'union territory', 'IN|Ladakh': 'union territory',
    'IN|Jammu and Kashmir': 'union territory', 'IN|Dadra and Nagar Haveli and Daman and Diu': 'union territory',
    'AU|Northern Territory': 'territory', 'AU|Australian Capital Territory': 'territory',
    'BR|Federal District': 'federal district', 'AR|Buenos Aires City': 'autonomous city', 'US|District of Columbia': 'federal district',
    'MX|Mexico City': 'capital city', 'PK|Islamabad': 'capital territory', 'PK|Gilgit-Baltistan': 'administrative territory',
    'PK|Azad Kashmir': 'administrative territory',
    'RU|Moscow': 'federal city', 'RU|Saint Petersburg': 'federal city', 'RU|Sevastopol': 'federal city'
  };
  function kindOf(k) {
    if (KIND[k]) return KIND[k];
    var iso = k.split('|')[0], n = k.split('|')[1];
    if (iso === 'RU') {
      if (/Oblast$/.test(n) && !/Autonomous/.test(n)) return 'oblast';
      if (/Krai$/.test(n)) return 'krai';
      if (/Okrug$/.test(n)) return 'autonomous okrug';
      if (/Autonomous Oblast$/.test(n)) return 'autonomous oblast';
      return 'republic';
    }
    return WORD[iso];
  }
  function nameOf(k) { return k.split('|')[1]; }
  function isoOf(k) { return k.split('|')[0]; }
  function countryName(iso) { return BY_ISO[iso] ? BY_ISO[iso].n : iso; }
  function fullCountry(iso) { return iso === 'US' ? 'the USA' : iso === 'GB' ? 'the UK' : countryName(iso); }

  // The "MapTap only" filter (on by default): show and quiz just the provinces
  // MapTap has used. null when it's off.
  function only() { return MT && Store.settings().provMaptap ? MT.n : null; }
  var keysCache = {};
  function allOf(iso) {
    if (!keysCache[iso]) {
      keysCache[iso] = Object.keys(INFO).filter(function (k) { return isoOf(k) === iso && !SKIP[k]; })
        .sort(function (a, b) { return nameOf(a).localeCompare(nameOf(b)); });
    }
    return keysCache[iso];
  }
  function provincesOf(iso) {
    var f = only();
    return f ? allOf(iso).filter(function (k) { return f[k]; }) : allOf(iso);
  }
  function learnedCount(iso) {
    return provincesOf(iso).filter(function (k) { var r = Store.prov(k); return r && r.b >= Store.PROV_LEARNED; }).length;
  }
  function sizeRank(k) {
    var list = allOf(isoOf(k)).slice().sort(function (a, b) { return INFO[b].a - INFO[a].a; });
    return list.indexOf(k) + 1;
  }
  function fmtArea(a) {
    if (a >= 1e6) return (a / 1e6).toFixed(a >= 1e7 ? 0 : 2).replace(/\.?0+$/, '') + ' million km²';
    return a.toLocaleString('en-US') + ' km²';
  }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

  // ── State ──
  var on = false;              // the tab is showing
  var mode = 'explore';        // explore | tap | name
  var country = 'BR';          // explore filter: an ISO code or ALL
  var quizCountry = 'BR';
  var sel = null;              // explore: picked province key
  var Q = null;                // quiz session
  var opts = { labels: true, fills: true, lines: true };

  // ── Entering and leaving ──
  function enter() {
    on = true;
    $('#provinces').hidden = false;
    $('#zoomctl').hidden = false;
    $('#toggle-borders').hidden = true;
    Globe.resume();
    Globe.autoRotate(false);
    Globe.setTappable(true);
    renderChips();
    setMode(mode, mode === 'explore' && !entered);
    entered = true;
  }
  var entered = false;
  function leave() {
    if (!on) return;
    on = false;
    Q = null;
    $('#provinces').hidden = true;
    $('#pv-list').hidden = true;
    $('#pv-tip').hidden = true;
    $('#zoomctl').hidden = true;
    $('#toggle-borders').hidden = false;
    document.body.classList.remove('pv-on');
    Globe.setTappable(false);
    Globe.clearAtlas();
  }

  function setMode(m, fly) {
    mode = m;
    document.body.classList.add('pv-on');
    document.querySelectorAll('#pv-modes button').forEach(function (b) { b.classList.toggle('on', b.dataset.pmode === m); });
    $('#pv-tip').hidden = true;
    $('#pv-list').hidden = true;
    if (m === 'explore') {
      Q = null;
      $('#pv-prompt').hidden = true;
      drawExplore();
      renderChips();
      if (sel) select(sel, false); else renderExplore();
      if (fly && country !== 'ALL') flyCountry(country);
    } else {
      if (country !== 'ALL') quizCountry = country;
      renderChips();
      startQuiz();
    }
  }

  function drawExplore() {
    Globe.showAtlas({ isos: ALL_ISOS, first: country === 'ALL' ? 'BR' : country, only: only(), info: INFO, fills: opts.fills, labels: opts.labels });
  }

  function flyCountry(iso, ms) {
    var c = BY_ISO[iso];
    frame(c.view[0], c.view[1], c.km[0], c.km[1], ms == null ? 1000 : ms);
  }

  // Fly so that a box of hKm × wKm around lat/lng fits the part of the screen
  // left clear between the bar at the top and the card at the bottom, and sits
  // in its middle. Heights are flat-earth estimates, fine at country scale.
  var TAN_HALF_FOV = Math.tan(25 * Math.PI / 180);   // globe.gl's camera: 50° vertical
  function freeArea() {
    var H = window.innerHeight, top = 0, bottom = H;
    ['.pv-top', '#pv-prompt'].forEach(function (s) {
      var e = $(s);
      if (e && !e.hidden && e.offsetParent !== null) top = Math.max(top, e.getBoundingClientRect().bottom);
    });
    var card = $('#pv-card');
    // On wide screens the card sits at the side, clear of the middle.
    if (card && !card.hidden && window.innerWidth < 900) bottom = Math.min(bottom, card.getBoundingClientRect().top);
    else bottom = Math.min(bottom, $('#provinces').getBoundingClientRect().bottom);
    if (bottom - top < H * 0.25) { top = 0; bottom = H; }
    return { top: top, bottom: bottom, H: H, W: window.innerWidth };
  }
  function frame(lat, lng, hKm, wKm, ms) {
    var f = freeArea(), R = 6371;
    var freeFrac = (f.bottom - f.top) / f.H;
    var tanH = TAN_HALF_FOV * Math.min(f.W, f.H * 2.2) / f.H;   // wide screens: the globe overhangs the sides
    var alt = Math.max(hKm * 1.12 / (2 * TAN_HALF_FOV * R * freeFrac), wKm * 1.08 / (2 * tanH * R), 0.08);
    alt = Math.min(alt, 3.2);
    // Move the camera's aim down so the box shows in the middle of the free part.
    var shift = (f.H / 2 - (f.top + f.bottom) / 2) / f.H;   // fraction of screen height
    var degPerScreen = 2 * alt * TAN_HALF_FOV * R / 111.2;
    var aimLat = Math.max(-80, Math.min(80, lat - shift * degPerScreen));
    Globe.flyTo(aimLat, lng, alt, ms == null ? 900 : ms);
  }

  // ── Country chips ──
  function renderChips() {
    var quiz = mode !== 'explore';
    var cur = quiz ? quizCountry : country;
    var html = quiz ? '' : '<button class="pv-chip' + (cur === 'ALL' ? ' on' : '') + '" data-c="ALL">All</button>';
    COUNTRIES.forEach(function (c) {
      var total = provincesOf(c.c).length, got = learnedCount(c.c);
      html += '<button class="pv-chip' + (cur === c.c ? ' on' : '') + '" data-c="' + c.c + '">' + esc(c.n) +
        '<span class="pv-prog' + (got === total ? ' done' : '') + '">' + got + '/' + total + '</span></button>';
    });
    var box = $('#pv-chips');
    box.innerHTML = html;
    box.querySelectorAll('.pv-chip').forEach(function (b) {
      b.onclick = function () { pickCountry(b.dataset.c); };
    });
    var active = box.querySelector('.pv-chip.on');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  function pickCountry(c) {
    if (mode === 'explore') {
      country = c;
      sel = null;
      if (c !== 'ALL') Globe.readyCountry(c);
      Globe.highlight([], []);
      renderChips();
      renderExplore();
      if (c !== 'ALL') flyCountry(c);
      else { var p = Globe.pointOfView(); Globe.flyTo(p.lat, p.lng, 2.2, 900); }
    } else {
      if (c === 'ALL') return;
      quizCountry = c;
      country = c;
      renderChips();
      startQuiz();
    }
  }

  // ── Explore ──
  function renderExplore() {
    var card = $('#pv-card');
    var c = country !== 'ALL' ? BY_ISO[country] : null;
    if (!sel) {
      var count = c && (only() ? provincesOf(c.c).length + ' of ' : '') + allOf(c.c).length + ' ' + (PLURAL[WORD[c.c]] || WORD[c.c] + 's');
      var head = c ? '<h3>' + esc(c.n) + ' <span class="muted">' + esc(count) + (only() ? ' used by MapTap' : '') + '</span></h3>' +
        '<p class="pv-hint">Tap any ' + esc(WORD[c.c]) + ' to see its name, capital and neighbours. ' + learnedCount(c.c) + ' learned so far in the quizzes.</p>' :
        '<h3>Province explorer</h3><p class="pv-hint">Spin and zoom the globe: names appear as you get closer. Tap any province or state to see its capital and neighbours, or pick a country above.</p>';
      card.innerHTML = head + toolsRow(c);
    } else {
      card.innerHTML = provinceCard(sel) + toolsRow(BY_ISO[isoOf(sel)]);
      card.querySelectorAll('[data-k]').forEach(function (b) { b.onclick = function () { select(b.dataset.k, true); }; });
      $('#pv-close').onclick = function () { select(null); };
    }
    card.hidden = false;
    bindTools(c || (sel ? BY_ISO[isoOf(sel)] : null));
  }

  function toolsRow(c) {
    return '<div class="pv-tools">' +
      '<button class="btn tiny" id="pv-list-btn">☰ List</button>' +
      '<button class="btn tiny' + (opts.labels ? ' on' : '') + '" id="pv-labels" aria-pressed="' + opts.labels + '">Names</button>' +
      '<button class="btn tiny' + (opts.fills ? ' on' : '') + '" id="pv-fills" aria-pressed="' + opts.fills + '">Colours</button>' +
      (MT ? '<button class="btn tiny' + (only() ? ' on' : '') + '" id="pv-only" aria-pressed="' + !!only() + '">MapTap only</button>' : '') +
      (c ? '<button class="btn tiny primary" id="pv-quizme">Quiz me on ' + esc(c.n) + '</button>' : '') +
      '</div>';
  }
  function bindTools(c) {
    $('#pv-list-btn').onclick = openList;
    $('#pv-labels').onclick = function () { opts.labels = !opts.labels; Globe.setAtlasOptions({ labels: opts.labels }); renderExplore(); };
    $('#pv-fills').onclick = function () { opts.fills = !opts.fills; Globe.setAtlasOptions({ fills: opts.fills }); renderExplore(); };
    if ($('#pv-only')) $('#pv-only').onclick = function () {
      Store.setSetting('provMaptap', !only());
      drawExplore();
      renderChips();
      if (sel) select(sel, false); else renderExplore();
    };
    if (c && $('#pv-quizme')) $('#pv-quizme').onclick = function () { quizCountry = c.c; country = c.c; setMode('tap'); };
  }

  function provinceCard(k) {
    var inf = INFO[k], iso = isoOf(k), rec = Store.prov(k);
    var kind = kindOf(k);
    var rows = '';
    if (inf.cap) rows += '<div class="pv-row"><span class="pv-k">' + (inf.mc ? 'Main city' : 'Capital') + '</span><b class="pv-cap">★ ' + esc(inf.cap.n) + '</b></div>';
    rows += '<div class="pv-row"><span class="pv-k">Size</span><span>' + fmtArea(inf.a) +
      (allOf(iso).indexOf(k) >= 0 ? ' <span class="muted">· ' + ordinal(sizeRank(k)) + ' largest of ' + allOf(iso).length + '</span>' : '') + '</span></div>';
    if (MT) rows += '<div class="pv-row"><span class="pv-k">MapTap</span><span>' + (MT.n[k] ? 'The answer ' + times(MT.n[k]) : '<span class="muted">Not used') + ' in the past year' + (MT.n[k] ? '' : '</span>') + '</span></div>';
    if (inf.ci && inf.ci.length) rows += '<div class="pv-row"><span class="pv-k">Cities</span><span>' + inf.ci.map(esc).join(', ') + '</span></div>';
    if (inf.nb && inf.nb.length) {
      rows += '<div class="pv-row"><span class="pv-k">Borders</span><span class="pv-nbs">' + inf.nb.map(function (n) {
        return '<button class="pv-nb' + (only() && !only()[iso + '|' + n] ? ' off' : '') + '" data-k="' + esc(iso + '|' + n) + '">' + esc(n) + '</button>';
      }).join('') + '</span></div>';
    } else rows += '<div class="pv-row"><span class="pv-k">Borders</span><span class="muted">No other ' + esc(PLURAL[WORD[iso]] || 'provinces') + ' (' + (/island/i.test(k) || iso === 'ID' ? 'islands' : 'coast or foreign borders only') + ')</span></div>';
    if (rec) rows += '<div class="pv-row"><span class="pv-k">Quizzes</span><span>' + rec.ok + ' of ' + rec.n + ' right' + (rec.b >= Store.PROV_LEARNED ? ' · <span class="good">learned</span>' : '') + '</span></div>';
    return '<button class="icon-btn pv-x" id="pv-close" aria-label="Close">✕</button>' +
      '<h3 class="pv-name">' + esc(nameOf(k)) + '</h3>' +
      '<p class="pv-kind">' + esc(cap1(kind)) + ' of ' + esc(fullCountry(iso)) + '</p>' + rows;
  }
  function times(n) { return n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times'; }
  function cap1(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function ordinal(n) { return n === 1 ? 'the' : n + (n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : n % 10 === 1 && n % 100 !== 11 ? 'st' : 'th'); }

  // Pick a province (or null to clear). fly: move the camera to it.
  function select(k, fly) {
    sel = k && INFO[k] ? k : null;
    if (!sel) { Globe.highlight([], []); renderExplore(); return; }
    var f = Globe.provinceFeature(isoOf(sel), nameOf(sel));
    var inf = INFO[sel];
    var marks = inf.cap ? [{ kind: 'cap', lat: inf.cap.la, lng: inf.cap.lo, label: inf.cap.n }] : [];
    Globe.highlight(f ? [{ feature: f, style: 'gold', label: true }] : [], marks);
    if (country !== 'ALL' && country !== isoOf(sel)) { country = isoOf(sel); renderChips(); }
    renderExplore();
    if (fly) { var d = Math.max(260, Math.sqrt(inf.a) * 1.5); frame(inf.l[1], inf.l[0], d, d, 900); }
  }

  // ── List of provinces ──
  function openList() {
    var isos = country === 'ALL' ? ALL_ISOS : [country];
    var html = '<div class="pv-list-head"><h2>' + (country === 'ALL' ? 'All provinces and states' : esc(BY_ISO[country].n)) + '</h2>' +
      '<button class="icon-btn" id="pv-list-x" aria-label="Close list">✕</button></div>' +
      (only() ? '<p class="pv-hint">Only the ones MapTap used in the past year. Turn off <b>MapTap only</b> to list them all.</p>' : '') +
      '<input type="search" id="pv-search" placeholder="Search…" autocomplete="off">';
    isos.forEach(function (iso) {
      var keys = provincesOf(iso);
      html += '<section class="card pv-group"><h3>' + esc(BY_ISO[iso].n) + ' <span class="muted">' + learnedCount(iso) + ' of ' + keys.length + ' learned</span></h3><ul class="pv-ul">' +
        keys.map(function (k) {
          var r = Store.prov(k), cls = !r ? '' : r.b >= Store.PROV_LEARNED ? ' learned' : r.b === 0 ? ' missed' : ' seen';
          var inf = INFO[k];
          return '<li><button data-k="' + esc(k) + '" data-s="' + esc((nameOf(k) + ' ' + (inf.cap ? inf.cap.n : '')).toLowerCase()) + '"><span class="pv-dot' + cls + '"></span>' +
            '<span class="pv-ln">' + esc(nameOf(k)) + '</span><span class="pv-lc">' + (inf.cap ? esc(inf.cap.n) : '') + '</span></button></li>';
        }).join('') + '</ul></section>';
    });
    html += '<p class="note"><span class="pv-dot learned"></span> learned <span class="pv-dot seen"></span> getting there <span class="pv-dot missed"></span> missed last time <span class="pv-dot"></span> not quizzed yet</p>';
    var panel = $('#pv-list');
    panel.querySelector('.content').innerHTML = html;
    panel.hidden = false;
    panel.scrollTop = 0;
    $('#pv-list-x').onclick = function () { panel.hidden = true; };
    panel.querySelectorAll('[data-k]').forEach(function (b) {
      b.onclick = function () { panel.hidden = true; if (mode !== 'explore') setMode('explore'); select(b.dataset.k, true); };
    });
    $('#pv-search').oninput = function (e) {
      var q = e.target.value.trim().toLowerCase();
      panel.querySelectorAll('.pv-ul li').forEach(function (li) {
        li.hidden = q && li.firstChild.dataset.s.indexOf(q) < 0;
      });
      panel.querySelectorAll('.pv-group').forEach(function (g) { g.hidden = !g.querySelector('li:not([hidden])'); });
    };
  }

  // ── Quizzes ──
  var SESSION = 10;
  function buildQueue(iso) {
    var keys = provincesOf(iso), now = Date.now();
    var due = [], fresh = [], later = [];
    keys.forEach(function (k) {
      var r = Store.prov(k);
      if (!r) fresh.push(k); else if (r.due <= now) due.push(k); else later.push(k);
    });
    var byBox = function (a, b) { return Store.prov(a).b - Store.prov(b).b || Store.prov(a).due - Store.prov(b).due; };
    due.sort(byBox);
    later.sort(byBox);
    // New ones: the ones MapTap uses most first when filtered, then biggest
    // first, as the big shapes anchor the small ones.
    var f = only() || {};
    fresh.sort(function (a, b) { return (f[b] || 0) - (f[a] || 0) || INFO[b].a - INFO[a].a; });
    var n = Math.min(SESSION, keys.length);
    var newSlots = Math.min(fresh.length, Math.max(3, n - due.length));
    var q = due.slice(0, n - newSlots).concat(fresh.slice(0, newSlots));
    var rest = due.slice(n - newSlots).concat(fresh.slice(newSlots), later);
    while (q.length < n && rest.length) q.push(rest.shift());
    return shuffle(q);
  }

  function startQuiz(seed) {
    var iso = quizCountry;
    Globe.showAtlas({ isos: [iso], only: only(), info: INFO, fills: false, labels: false, lines: opts.lines });
    Q = { iso: iso, queue: seed ? shuffle(seed.slice()) : buildQueue(iso), idx: 0, right: 0, firstTry: {}, missed: [], answered: false, retried: {}, framed: false };
    $('#pv-list').hidden = true;
    nextQ();
  }

  function nextQ() {
    if (!Q) return;
    if (Q.idx >= Q.queue.length) return summary();
    Q.k = Q.queue[Q.idx];
    Q.answered = false;
    Q.choices = null;
    var k = Q.k, inf = INFO[k];
    var pr = $('#pv-prompt');
    pr.hidden = false;
    if (mode === 'tap') {
      pr.querySelector('.lbl').textContent = 'Tap';
      pr.querySelector('.name').textContent = nameOf(k);
      pr.querySelector('.type').textContent = cap1(kindOf(k)) + ' of ' + fullCountry(Q.iso);
      Globe.highlight([], []);
    } else {
      pr.querySelector('.lbl').textContent = 'Name the lit-up ' + WORD[Q.iso];
      pr.querySelector('.name').textContent = 'Which one is this?';
      pr.querySelector('.type').textContent = countryName(Q.iso);
      var f = Globe.provinceFeature(Q.iso, nameOf(k));
      // Small ones get a pulsing ring so they can be found at country scale.
      var rings = inf.a < 25000 ? [{ lat: inf.l[1], lng: inf.l[0] }] : [];
      Globe.highlight(f ? [{ feature: f, style: 'gold' }] : [], [], rings);
      Q.choices = choicesFor(k);
    }
    pr.classList.remove('pop'); void pr.offsetWidth; pr.classList.add('pop');
    renderQuizCard();
    // Back to the whole country each question (it's the frame of reference),
    // unless you've only nudged the view.
    var v = BY_ISO[Q.iso].view, pov = Globe.pointOfView();
    if (!Q.framed || Q.moved || G.distanceKm(pov.lat, pov.lng, v[0], v[1]) > 1200) flyCountry(Q.iso, Q.framed ? 700 : 1000);
    Q.framed = true;
    Q.moved = false;
  }

  function choicesFor(k) {
    var iso = isoOf(k), all = provincesOf(iso).filter(function (x) { return x !== k; });
    var nb = shuffle((INFO[k].nb || []).map(function (n) { return iso + '|' + n; }).filter(function (x) { return all.indexOf(x) >= 0; }));
    var pick = nb.slice(0, 2);
    shuffle(all.slice()).forEach(function (x) { if (pick.length < 3 && pick.indexOf(x) < 0) pick.push(x); });
    return shuffle(pick.concat([k]));
  }

  function progressLine() {
    return '<div class="pv-qhead"><span>' + (Q.idx + 1) + ' / ' + Q.queue.length + '</span><span class="good">' + Q.right + ' right</span>' +
      '<button class="btn tiny ghost" id="pv-end">End</button></div>';
  }

  function renderQuizCard(feedback) {
    var card = $('#pv-card'), html = progressLine();
    if (feedback) html += feedback;
    else if (mode === 'tap') {
      html += '<p class="pv-hint">Tap inside ' + esc(nameOf(Q.k)) + ' on the globe.</p><div class="pv-tools">' +
        '<button class="btn tiny" id="pv-lines">' + (opts.lines ? 'Hide' : 'Show') + ' borders</button>' +
        '<button class="btn tiny" id="pv-reveal">Show me</button></div>';
    } else {
      html += '<div class="pv-choices">' + Q.choices.map(function (c) {
        return '<button class="btn pv-choice" data-k="' + esc(c) + '">' + esc(nameOf(c)) + '</button>';
      }).join('') + '</div>';
    }
    card.innerHTML = html;
    card.hidden = false;
    $('#pv-end').onclick = function () { if (Q.idx > 0 || Q.answered) summary(); else setMode('explore'); };
    if ($('#pv-lines')) $('#pv-lines').onclick = function () { opts.lines = !opts.lines; Globe.setAtlasOptions({ lines: opts.lines }); renderQuizCard(); };
    if ($('#pv-reveal')) $('#pv-reveal').onclick = function () { answerTap(null); };
    card.querySelectorAll('.pv-choice').forEach(function (b) { b.onclick = function () { answerName(b.dataset.k); }; });
    if ($('#pv-next')) { $('#pv-next').onclick = advance; $('#pv-next').focus({ preventScroll: true }); }
  }

  function record(ok) {
    if (ok) Q.right += Q.firstTry[Q.k] === undefined ? 1 : 0;
    if (Q.firstTry[Q.k] === undefined) {
      Q.firstTry[Q.k] = ok;
      Store.recordProv(Q.k, ok);
      if (!ok) Q.missed.push(Q.k);
    }
    // A miss comes back once, a few questions later.
    if (!ok && !Q.retried[Q.k]) {
      Q.retried[Q.k] = true;
      Q.queue.splice(Math.min(Q.queue.length, Q.idx + 4), 0, Q.k);
    }
  }

  function capLine(k) {
    var inf = INFO[k];
    return inf.cap ? '<p class="pv-capline">' + (inf.mc ? 'Main city' : 'Capital') + ': <b>' + esc(inf.cap.n) + '</b>' +
      (inf.nb && inf.nb.length ? ' · borders ' + inf.nb.slice(0, 4).map(esc).join(', ') + (inf.nb.length > 4 ? '…' : '') : '') + '</p>' : '';
  }

  // tap: lat/lng of the tap, or null for "Show me".
  function answerTap(tap) {
    if (!Q || Q.answered) return;
    Q.answered = true;
    var k = Q.k, iso = Q.iso, inf = INFO[k], name = nameOf(k);
    var target = Globe.provinceFeature(iso, name);
    var hit = tap ? Globe.provinceAt(tap.lat, tap.lng, [iso], 8) : null;
    var ok = !!tap && ((hit && hit.n === name) || (inf.a < 8000 && Globe.provinceNear(iso, name, tap.lat, tap.lng, 25)));
    record(ok);
    var hl = [], fb;
    if (ok) {
      hl.push({ feature: target, style: 'green', label: true });
      fb = '<p class="pv-res ok">✓ ' + esc(name) + '</p>';
    } else {
      if (hit && hit.n !== name) hl.push({ feature: hit.feature, style: 'red', label: true });
      hl.push({ feature: target, style: 'gold', label: true });
      if (!tap) fb = '<p class="pv-res">' + esc(name) + ' is outlined in gold.</p>';
      else {
        var km = G.distanceKm(tap.lat, tap.lng, inf.l[1], inf.l[0]);
        var dir = G.compass(G.bearingDeg(tap.lat, tap.lng, inf.l[1], inf.l[0]));
        fb = '<p class="pv-res bad">✗ ' + (hit ? 'That’s ' + esc(hit.n) : 'That’s outside ' + esc(fullCountry(iso))) + '</p>' +
          '<p class="pv-hint">' + esc(name) + ' (gold) is about ' + esc(G.fmtKm(km)) + ' ' + dir + ' of your tap.</p>';
      }
    }
    var marks = tap ? [{ kind: 'tap', lat: tap.lat, lng: tap.lng }] : [];
    if (inf.cap) marks.push({ kind: 'cap', lat: inf.cap.la, lng: inf.cap.lo, label: inf.cap.n });
    Globe.highlight(hl, marks);
    feedback(fb + capLine(k), ok);
    if (!ok) showAnswer(inf, tap);
  }

  // After a miss, frame the right province (and the tap, if there was one) in
  // the space the feedback card leaves free.
  function showAnswer(inf, tap) {
    var lat = inf.l[1], lng = inf.l[0], d = Math.max(400, Math.sqrt(inf.a) * 1.6);
    if (tap) {
      var km = G.distanceKm(tap.lat, tap.lng, lat, lng);
      var mid = G.destination(tap.lat, tap.lng, km / 2, G.bearingDeg(tap.lat, tap.lng, lat, lng));
      lat = mid[0]; lng = mid[1]; d = Math.max(d, km * 1.5);
    }
    frame(lat, lng, d, d, 800);
    Q.moved = true;
  }

  function answerName(pick) {
    if (!Q || Q.answered) return;
    Q.answered = true;
    var k = Q.k, ok = pick === k;
    record(ok);
    var hl = [{ feature: Globe.provinceFeature(Q.iso, nameOf(k)), style: ok ? 'green' : 'gold', label: true }];
    if (!ok) hl.unshift({ feature: Globe.provinceFeature(Q.iso, nameOf(pick)), style: 'red', label: true });
    var inf = INFO[k];
    Globe.highlight(hl, inf.cap ? [{ kind: 'cap', lat: inf.cap.la, lng: inf.cap.lo, label: inf.cap.n }] : []);
    var fb = ok ? '<p class="pv-res ok">✓ ' + esc(nameOf(k)) + '</p>' :
      '<p class="pv-res bad">✗ It’s ' + esc(nameOf(k)) + '</p><p class="pv-hint">' + esc(nameOf(pick)) + ' is the one in red.</p>';
    feedback(fb + capLine(k), ok);
    if (!ok) { var pi = INFO[pick]; showAnswer(inf, { lat: pi.l[1], lng: pi.l[0] }); }
  }

  var autoNext = null;
  function feedback(html, ok) {
    var last = Q.idx >= Q.queue.length - 1;
    renderQuizCard(html + '<button class="btn primary" id="pv-next">' + (last ? 'See results' : 'Next') + ' <kbd>↵</kbd></button>');
    clearTimeout(autoNext);
    // Right answers move on by themselves; misses wait so you can look.
    if (ok && !last) {
      var at = Q.idx;
      autoNext = setTimeout(function () { if (Q && Q.idx === at && Q.answered) advance(); }, 1500);
    }
  }

  function advance() {
    if (!Q || !Q.answered) return;
    clearTimeout(autoNext);
    Q.idx++;
    nextQ();
  }

  function summary() {
    clearTimeout(autoNext);
    var firstTry = Object.keys(Q.firstTry), n = firstTry.length;
    var good = firstTry.filter(function (k) { return Q.firstTry[k]; }).length;
    var iso = Q.iso, total = provincesOf(iso).length;
    $('#pv-prompt').hidden = true;
    Globe.highlight([], []);
    var html = '<h3>' + good + ' of ' + n + ' right first time</h3>' +
      '<p class="pv-hint">' + esc(countryName(iso)) + ': <b>' + learnedCount(iso) + ' of ' + total + '</b> ' + esc(PLURAL[WORD[iso]] || 'provinces') + ' learned. ' +
      'A province counts as learned after two right answers in a row; misses come back in the next round.</p>';
    if (Q.missed.length) {
      html += '<ul class="pv-missed">' + Q.missed.map(function (k) {
        return '<li><button data-k="' + esc(k) + '">' + esc(nameOf(k)) + (INFO[k].cap ? ' <span class="muted">· ' + esc(INFO[k].cap.n) + '</span>' : '') + '</button></li>';
      }).join('') + '</ul>';
    }
    html += '<div class="pv-tools"><button class="btn primary" id="pv-again">Next ' + Math.min(SESSION, total) + '</button>' +
      (Q.missed.length ? '<button class="btn" id="pv-redo">Redo misses</button>' : '') +
      '<button class="btn ghost" id="pv-explore">Explore ' + esc(countryName(iso)) + '</button></div>';
    var missed = Q.missed.slice();
    Q = null;
    var card = $('#pv-card');
    card.innerHTML = html;
    renderChips();
    $('#pv-again').onclick = function () { startQuiz(); };
    if ($('#pv-redo')) $('#pv-redo').onclick = function () { startQuiz(missed); };
    $('#pv-explore').onclick = function () { country = iso; sel = null; setMode('explore', true); };
    card.querySelectorAll('[data-k]').forEach(function (b) {
      b.onclick = function () { country = iso; setMode('explore'); select(b.dataset.k, true); };
    });
  }

  // ── Globe taps and hover ──
  function onTap(lat, lng) {
    if (!on) return;
    $('#pv-tip').hidden = true;
    if (mode === 'explore') {
      var hit = Globe.provinceAt(lat, lng, null, 6);
      if (hit && INFO[hit.c + '|' + hit.n]) select(hit.c + '|' + hit.n, false);
      else if (sel) select(null);
      return;
    }
    if (mode === 'tap' && Q && !Q.answered) answerTap({ lat: lat, lng: lng });
  }

  var hoverRaf = null, hoverEv = null;
  function onHover(e) {
    if (!on || mode !== 'explore' || e.pointerType !== 'mouse' || e.buttons) { if (on) $('#pv-tip').hidden = true; return; }
    hoverEv = e;
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(function () {
      hoverRaf = null;
      var ev = hoverEv, tip = $('#pv-tip');
      var p = Globe.screenToLatLng(ev.clientX, ev.clientY);
      var hit = p && Globe.provinceAt(p.lat, p.lng);
      if (!hit) { tip.hidden = true; return; }
      tip.textContent = hit.n + (country === 'ALL' || country !== hit.c ? ', ' + countryName(hit.c) : '');
      tip.style.left = ev.clientX + 14 + 'px';
      tip.style.top = ev.clientY + 12 + 'px';
      tip.hidden = false;
    });
  }

  function bind() {
    document.querySelectorAll('#pv-modes button').forEach(function (b) {
      b.onclick = function () { if (b.dataset.pmode !== mode || mode !== 'explore') setMode(b.dataset.pmode, true); };
    });
    $('#globe').addEventListener('pointermove', onHover);
    $('#globe').addEventListener('pointerleave', function () { $('#pv-tip').hidden = true; });
    document.addEventListener('keydown', function (e) {
      if (!on || e.target.tagName === 'INPUT') return;
      if (e.key === 'Enter' && Q && Q.answered) { e.preventDefault(); advance(); }
      if (e.key === 'Escape') {
        if (!$('#pv-list').hidden) $('#pv-list').hidden = true;
        else if (mode === 'explore' && sel) select(null);
      }
      if (Q && !Q.answered && Q.choices && /^[1-4]$/.test(e.key)) answerName(Q.choices[+e.key - 1]);
    });
  }

  window.TTMProvinces = {
    init: bind, enter: enter, leave: leave, onTap: onTap,
    active: function () { return on; },
    COUNTRIES: COUNTRIES
  };
})();
