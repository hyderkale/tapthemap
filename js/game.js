/*
 * Round flow for the three practice modes:
 *   daily – 5 rounds, MapTap multipliers x1 x1 x2 x3 x3, score out of 1000
 *   srs   – spaced-repetition review session (10 places, misses come back in-session)
 *   drill – endless rounds in one region
 */
(function () {
  'use strict';
  var G = window.TTMGeo, Store = window.TTMStore, Engine = window.TTMEngine, Globe = window.TTMGlobe;
  var C = window.TTM_COUNTRIES;
  var $ = function (s) { return document.querySelector(s); };

  var TYPE_LABEL = {
    city: 'City', capital: 'Capital', island: 'Island', monument: 'Landmark', ancient_monument: 'Ancient site',
    religious_site: 'Religious site', natural_wonder: 'Natural wonder', national_park: 'National park', site: 'Landmark', maptap: 'From your MapTap game'
  };

  var S = null;          // current session
  var pending = null;    // pending tap in confirm mode
  var hooks = { onExit: function () {} };

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function scoreClass(s) { return s >= 95 ? 'g4' : s >= 85 ? 'g3' : s >= 70 ? 'g2' : 'g1'; }

  // What MapTap calls the subdivision it outlines, per country.
  var REGION_WORD = { US: 'state', MX: 'state', BR: 'state', AU: 'state', IN: 'state', CA: 'province', CN: 'province',
    AR: 'province', PK: 'province', RU: 'region', ID: 'island group', GB: 'nation' };
  function isoOf(place) { return place.cc || (place.pc && C.poly[place.pc] ? C.poly[place.pc].i : null); }

  // The place's province/state (for the countries MapTap outlines them in), and its
  // name as MapTap writes it in the prompt, with that province named up front.
  var regCache = {};
  function placeRegion(place) {
    if (!Object.prototype.hasOwnProperty.call(regCache, place.id)) {
      regCache[place.id] = Globe.placeRegion(isoOf(place), place.n, place.la, place.lo) || null;
    }
    return regCache[place.id];
  }
  function displayName(place) {
    var reg = placeRegion(place);
    if (!reg) return place.n;
    return G.promptName(place.n, reg.c, reg.n, C.iso[reg.c] ? C.iso[reg.c].n : null);
  }

  function usedText(place) {
    var n = Engine.maptapUses(place.id);
    return n ? ' MapTap used it ' + (n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times') + ' in the past year.' : '';
  }

  function tapContinent(polyId, lat, lng) {
    if (!polyId) return null;
    var meta = C.poly[polyId];
    var iso = meta && meta.i;
    var base = iso && C.iso[iso] ? C.iso[iso].r : null;
    return G.continentOf(G.regionAt(iso, base, lat, lng));
  }

  function start(mode, opts) {
    opts = opts || {};
    S = {
      mode: mode, idx: 0, total: 0, results: [], reinserted: {},
      gameId: mode + '-' + Date.now(), region: opts.region || null, queue: [], seen: {}
    };
    if (mode === 'daily') S.queue = Engine.dailyStyle();
    else if (mode === 'srs') S.queue = Engine.srsSession(10, opts.seed);
    else S.queue = [];
    showHUD(true);
    nextRound();
  }

  function rounds() { return S.mode === 'daily' ? 5 : S.mode === 'srs' ? S.queue.length : null; }

  function currentPlace() {
    if (S.mode === 'drill' && !S.queue[S.idx]) {
      var p = Engine.drillNext(S.region, S.seen);
      if (p) S.queue[S.idx] = p;
    }
    return S.queue[S.idx];
  }

  function nextRound() {
    var place = currentPlace();
    if (!place) return finish();
    S.place = place;
    S.seen[place.id] = true;
    pending = null;
    $('#confirmbar').hidden = true;
    $('#result').hidden = true;
    document.body.classList.remove('revealing');
    Globe.clear();
    Globe.zoomOutForRound();
    renderHUD();
    $('#prompt .name').textContent = displayName(place);
    $('#prompt .type').textContent = TYPE_LABEL[place.t] || '';
    $('#prompt').classList.remove('pop'); void $('#prompt').offsetWidth; $('#prompt').classList.add('pop');
    Globe.setTappable(true);
  }

  function renderHUD() {
    var mult = S.mode === 'daily' ? G.MULTIPLIERS[S.idx] : 1;
    var info;
    if (S.mode === 'daily') info = 'Round ' + (S.idx + 1) + '/5' + (mult > 1 ? ' <b class="mult">×' + mult + '</b>' : '');
    else if (S.mode === 'srs') info = 'Review ' + (S.idx + 1) + '/' + S.queue.length;
    else info = (S.region === 'FOCUS' ? 'Focus regions' : G.REGIONS[S.region].name) + ' · #' + (S.idx + 1);
    $('#hud .round-info').innerHTML = info;
    var tot;
    if (S.mode === 'daily') tot = S.total + '<small>/1000</small>';
    else if (S.results.length) tot = Math.round(Store.mean(S.results.map(function (r) { return r.s; }))) + '<small> avg</small>';
    else tot = '–';
    $('#hud .total').innerHTML = tot;
  }

  function onTap(lat, lng) {
    if (!S || !S.place) return;
    if (Store.settings().confirmTap) {
      pending = { lat: lat, lng: lng };
      Globe.showPending(lat, lng);
      $('#confirmbar').hidden = false;
      return;
    }
    commit(lat, lng);
  }

  function confirmPending() { if (pending) commit(pending.lat, pending.lng); }

  function commit(lat, lng) {
    Globe.setTappable(false);
    $('#confirmbar').hidden = true;
    var place = S.place;
    var km = G.distanceKm(lat, lng, place.la, place.lo);
    var tapC = Globe.countryAt(lat, lng);
    var res = G.roundScore({
      km: km, tapCountry: tapC, targetCountry: place.pc,
      tapContinent: tapContinent(tapC, lat, lng), targetContinent: place.pk
    });
    var mult = S.mode === 'daily' ? G.MULTIPLIERS[S.idx] : 1;
    S.total += res.score * mult;
    // Province / state, for the countries MapTap outlines them in.
    var iso = isoOf(place);
    var tReg = placeRegion(place);
    var pReg = tReg && tapC && C.poly[tapC] && C.poly[tapC].i === iso ? Globe.regionAt(iso, lat, lng, 5) : null;
    var round = {
      t: Date.now(), id: place.id, m: S.mode, g: S.gameId, km: Math.round(km), s: res.score, ds: res.distanceScore,
      tier: res.tier, tc: tapC, r: place.r, d: place.d, lat: +lat.toFixed(3), lng: +lng.toFixed(3)
    };
    if (tReg) { round.pv = tReg.n; round.tpv = pReg ? pReg.n : null; }
    Store.addRound(round);
    var rec = Engine.record(place, res.score);
    S.results.push({ place: place, s: res.score, km: km, mult: mult, tier: res.tier, tc: tapC, pv: tReg && tReg.n, tpv: pReg && pReg.n });

    // In a review session, a miss comes back a few places later (once).
    if (S.mode === 'srs' && res.score < Engine.MISS && !S.reinserted[place.id]) {
      S.reinserted[place.id] = true;
      S.queue.splice(Math.min(S.queue.length, S.idx + 4), 0, place);
    }

    var anchors = Engine.anchorsNear(place, 3);
    Globe.reveal({
      tap: { lat: lat, lng: lng }, target: { lat: place.la, lng: place.lo }, km: km,
      tapCountryId: tapC, targetCountryId: place.pc, targetRegion: tReg, tapRegion: pReg,
      refs: anchors.map(function (a) { return { lat: a.p.la, lng: a.p.lo, label: a.p.n.split(',')[0] }; })
    });
    renderHUD();
    showResult(place, res, km, mult, tapC, anchors, rec, tReg, pReg);
  }

  function showResult(place, res, km, mult, tapC, anchors, rec, tReg, pReg) {
    var tierHtml;
    var word = tReg ? REGION_WORD[tReg.c] || 'province' : '';
    if (res.tier === 'country') {
      tierHtml = '<span class="chip ok">✓ Right country</span>';
      if (tReg && pReg) {
        tierHtml += pReg.n === tReg.n ? '<span class="chip ok">✓ Right ' + esc(word) + '</span>' :
          '<span class="chip bad">✗ You tapped ' + esc(pReg.n) + '</span>';
      }
    }
    else if (!tapC) tierHtml = '<span class="chip bad">✗ In the sea</span>';
    else {
      var tn = C.poly[tapC] ? C.poly[tapC].n : 'another country';
      tierHtml = '<span class="chip bad">✗ You tapped ' + esc(tn) + '</span>' +
        (res.tier === 'continent' ? '<span class="chip mid">Right continent</span>' : '');
    }
    var boost = res.boost > 0 ? '<span class="boost">+' + res.boost + ' ' + res.tier + ' bonus</span>' : '';
    var multHtml = mult > 1 ? '<span class="multx">×' + mult + ' = ' + (res.score * mult) + '</span>' : '';
    var refs = anchors.map(function (a) {
      return '<li>' + esc(G.fmtKm(a.km)) + ' ' + a.dir + ' of <b>' + esc(a.p.n.split(',')[0]) + '</b></li>';
    }).join('');
    var srsNote = rec.box === 0 ? 'Back for another try soon.' :
      rec.box >= 3 ? 'Looking solid. Next review in ' + ['', '1 day', '3 days', '1 week', '2 weeks', '5 weeks', '3 months'][rec.box] + '.' :
        'Next review in ' + ['', '1 day', '3 days'][rec.box] + '.';
    if (res.score >= Engine.MISS && res.score < Engine.TARGET) srsNote = 'Close. It comes back sooner to sharpen it.';
    var lvl = rec.levelChange === 'up' ? '<div class="levelup">▲ ' + esc(G.REGIONS[place.r].name) + ' level ' + rec.level + ': harder places unlocked</div>' :
      rec.levelChange === 'down' ? '<div class="levelup down">▼ ' + esc(G.REGIONS[place.r].name) + ' eased to level ' + rec.level + '</div>' : '';
    var last = isLastRound();
    $('#result').innerHTML =
      '<div class="res-head"><div class="pts ' + scoreClass(res.score) + '">' + res.score + '<small>pts</small></div>' +
      '<div class="res-meta"><div class="km">' + (km < 5 ? 'Spot on!' : esc(G.fmtKm(km)) + ' off') + '</div>' + multHtml + boost + '</div></div>' +
      '<div class="chips">' + tierHtml + '</div>' +
      '<h3>' + esc(displayName(place)) + ' <span class="tag">' + esc(TYPE_LABEL[place.t] || '') + ' · ' + esc(G.REGIONS[place.r].name) + '</span></h3>' +
      (tReg ? '<p class="prov"><span class="prov-key" aria-hidden="true"></span>In <b>' + esc(tReg.n) + '</b>' +
        (C.iso[tReg.c] ? ', ' + esc(C.iso[tReg.c].n) : '') + ' <span class="muted">(' + esc(word) + ' in gold)</span></p>' : '') +
      '<p class="fact">' + esc(((place.f || '') + usedText(place)).trim()) + '</p>' +
      (refs ? '<div class="refs"><div class="refs-h">It is…</div><ul>' + refs + '</ul></div>' : '') +
      lvl + '<p class="srs">' + esc(srsNote) + '</p>' +
      '<button id="next" class="btn primary">' + (last ? 'See results' : 'Next place') + ' <kbd>↵</kbd></button>';
    $('#result').hidden = false;
    document.body.classList.add('revealing');
    $('#next').onclick = advance;
    $('#next').focus({ preventScroll: true });
  }

  function isLastRound() {
    if (S.mode === 'daily') return S.idx >= 4;
    if (S.mode === 'srs') return S.idx >= S.queue.length - 1;
    return false;
  }

  function advance() {
    if (!S || $('#result').hidden) return;
    if (isLastRound()) return finish();
    S.idx++;
    nextRound();
  }

  function finish() {
    Globe.setTappable(false);
    $('#result').hidden = true;
    showHUD(false);
    var r = S.results;
    if (!r.length) { S = null; return hooks.onExit(); }
    if (S.mode === 'daily' && r.length === 5) {
      Store.addGame({ id: S.gameId, t: Date.now(), m: 'daily', ids: r.map(function (x) { return x.place.id; }), scores: r.map(function (x) { return x.s; }), total: S.total });
    }
    renderSummary();
  }

  function renderSummary() {
    var r = S.results, html = '';
    var avg = Math.round(Store.mean(r.map(function (x) { return x.s; })));
    if (S.mode === 'daily') {
      var gap = S.total - 950;
      html += '<div class="big-total ' + (S.total >= 950 ? 'g4' : S.total >= 900 ? 'g3' : 'g1') + '">' + S.total + '<small>/1000</small></div>';
      html += '<p class="goal-line">' + (gap >= 0 ? 'Above your 950 goal by ' + gap + '. 🎯' : (-gap) + ' short of 950.') + '</p>';
      var lost = r.map(function (x, i) { return { x: x, i: i, lost: (100 - x.s) * x.mult }; }).sort(function (a, b) { return b.lost - a.lost; })[0];
      if (lost && lost.lost > 0) html += '<p class="hint">Biggest leak: round ' + (lost.i + 1) + ' (' + esc(displayName(lost.x.place)) + ') cost ' + lost.lost + ' points' + (lost.x.mult > 1 ? ' at ×' + lost.x.mult : '') + '.</p>';
    } else {
      html += '<div class="big-total ' + scoreClass(avg) + '">' + avg + '<small> avg</small></div>';
      var nailed = r.filter(function (x) { return x.s >= Engine.TARGET; }).length;
      html += '<p class="goal-line">' + nailed + ' of ' + r.length + ' within the 95-point zone (≈250 km).</p>';
    }
    html += '<table class="sum-table"><thead><tr><th>#</th><th>Place</th><th class="n">km</th><th class="n">Pts</th>' + (S.mode === 'daily' ? '<th class="n">×</th>' : '') + '</tr></thead><tbody>';
    r.forEach(function (x, i) {
      html += '<tr><td>' + (i + 1) + '</td><td>' + esc(displayName(x.place)) + (x.tier !== 'country' ? ' <span class="miss-c">✗ country</span>' :
        x.tpv && x.tpv !== x.pv ? ' <span class="miss-c">✗ ' + esc(REGION_WORD[isoOf(x.place)] || 'province') + '</span>' : '') + '</td><td class="n">' + Math.round(x.km).toLocaleString('en-US') + '</td><td class="n"><span class="sc ' + scoreClass(x.s) + '">' + x.s + '</span></td>' + (S.mode === 'daily' ? '<td class="n">' + x.mult + '</td>' : '') + '</tr>';
    });
    html += '</tbody></table>';
    var misses = r.filter(function (x) { return x.s < Engine.TARGET; }).map(function (x) { return x.place.id; });
    html += '<div class="btn-row">';
    html += '<button class="btn primary" id="again">' + (S.mode === 'daily' ? 'Play another 5' : S.mode === 'srs' ? 'Another review' : 'Keep drilling') + '</button>';
    if (misses.length) html += '<button class="btn" id="redo">Review these ' + misses.length + ' misses</button>';
    html += '<button class="btn ghost" id="home-btn">Home</button></div>';
    $('#summary .content').innerHTML = html;
    $('#summary').hidden = false;
    var mode = S.mode, region = S.region;
    $('#again').onclick = function () { $('#summary').hidden = true; start(mode, { region: region }); };
    if (misses.length) $('#redo').onclick = function () { $('#summary').hidden = true; start('srs', { seed: unique(misses) }); };
    $('#home-btn').onclick = function () { $('#summary').hidden = true; S = null; hooks.onExit(); };
  }

  function unique(a) { var s = {}; return a.filter(function (x) { return s[x] ? false : (s[x] = true); }); }

  function showHUD(on) {
    if (!on) document.body.classList.remove('revealing');
    $('#hud').hidden = !on;
    $('#zoomctl').hidden = !on;
    document.body.classList.toggle('playing', on);
  }

  function quit() {
    if (!S) return;
    if (S.mode === 'drill' && S.results.length) return finish();
    if (S.mode !== 'drill' && S.results.length && !confirm('Leave this game? Rounds played so far are still saved to your stats.')) return;
    Globe.setTappable(false);
    $('#result').hidden = true;
    $('#confirmbar').hidden = true;
    Globe.clear();
    showHUD(false);
    S = null;
    hooks.onExit();
  }

  document.addEventListener('keydown', function (e) {
    if (!S) return;
    if ((e.key === 'Enter' || e.key === ' ') && !$('#result').hidden) { e.preventDefault(); advance(); }
    if (e.key === 'Enter' && pending && !$('#confirmbar').hidden) { e.preventDefault(); confirmPending(); }
    if (e.key === 'Escape') quit();
  });

  window.TTMGame = {
    start: start, onTap: onTap, confirm: confirmPending, quit: quit,
    active: function () { return !!S; },
    setHooks: function (h) { hooks = Object.assign(hooks, h); },
    TYPE_LABEL: TYPE_LABEL, scoreClass: scoreClass, esc: esc, displayName: displayName
  };
})();
