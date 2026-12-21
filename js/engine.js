/*
 * Place selection: stats-weighted regions, adaptive difficulty per region,
 * and a Leitner-style spaced-repetition schedule per place.
 */
(function () {
  'use strict';
  var G = window.TTMGeo, Store = window.TTMStore;
  var PLACES = window.TTM_PLACES;
  var byId = {};
  var byRegion = {};
  PLACES.forEach(function (p) {
    byId[p.id] = p;
    (byRegion[p.r] = byRegion[p.r] || []).push(p);
  });

  var MIN = 60 * 1000, DAY = 24 * 60 * MIN;
  // Box -> wait before the place is due again.
  var INTERVALS = [10 * MIN, 1 * DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY, 90 * DAY];
  var TARGET = 95;       // a "nailed it" round: within ~250 km
  var MISS = 85;         // below this the place resets to box 0
  var START_LEVEL = 2;
  var MAX_LEVEL = 5;

  function rand() { return Math.random(); }
  function weightedPick(items, weightFn) {
    var total = 0, ws = items.map(function (it) { var w = Math.max(0, weightFn(it)); total += w; return w; });
    if (total <= 0) return items.length ? items[Math.floor(rand() * items.length)] : null;
    var x = rand() * total;
    for (var i = 0; i < items.length; i++) { x -= ws[i]; if (x <= 0) return items[i]; }
    return items[items.length - 1];
  }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rand() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  function level(region) {
    var L = Store.state.levels[region];
    return L ? L.l : START_LEVEL;
  }

  // How much a region should be practised right now.
  function regionWeight(region) {
    var st = Store.regionStats(region, 25);
    var prior = 72, k = 6;
    var avg = st.n ? (st.avg * st.n + prior * Math.max(0, k - st.n)) / Math.max(st.n, k) : prior;
    var weakness = Math.pow(Math.max(0, 100 - avg) / 12, 1.3);
    weakness = Math.min(5, Math.max(0.5, weakness));
    var focus = Store.settings().focus.indexOf(region) >= 0 ? 2.2 : 1;
    var size = Math.sqrt((byRegion[region] || []).length);
    var w = size * weakness * focus;
    if (region === 'POL') w *= 0.25;
    return w;
  }

  function recentIds(n) {
    var set = {}, rs = Store.state.rounds;
    for (var i = Math.max(0, rs.length - n); i < rs.length; i++) set[rs[i].id] = true;
    return set;
  }

  function placeWeight(p, lvl, recent, now) {
    var w;
    if (p.d <= lvl) w = p.d === lvl ? 2 : p.d === lvl - 1 ? 1.3 : 0.7;
    else if (p.d === lvl + 1) w = 0.15;
    else return 0;
    var srs = Store.state.srs[p.id];
    if (srs) {
      var due = srs.due <= now;
      if (due && srs.last < TARGET) w *= 4;
      else if (due) w *= 1.5;
      else if (srs.b >= 4) w *= 0.3;
    } else {
      w *= 1.2;
    }
    if (recent[p.id]) w *= 0.03;
    return w;
  }

  function pickInRegion(region, exclude) {
    var pool = (byRegion[region] || []).filter(function (p) { return !exclude[p.id]; });
    var lvl = level(region), recent = recentIds(150), now = Date.now();
    return weightedPick(pool, function (p) { return placeWeight(p, lvl, recent, now); });
  }

  function pickRegion(regions, counts, maxPer) {
    var avail = regions.filter(function (r) { return !maxPer || (counts[r] || 0) < maxPer; });
    return weightedPick(avail, regionWeight);
  }

  // ── Places from your real MapTap games (found by js/maptap.js) join the
  // pool like any other place; rounds you lost points on go into review. ──
  var C = window.TTM_COUNTRIES;
  function nearestRegion(la, lo) {
    var best = null, bestKm = Infinity;
    for (var i = 0; i < PLACES.length; i++) {
      var km = G.distanceKm(la, lo, PLACES[i].la, PLACES[i].lo);
      if (km < bestKm) { bestKm = km; best = PLACES[i]; }
    }
    return best ? best.r : 'EUR';
  }
  function realId(date, i) { return 'mt-' + date + '-' + (i + 1); }
  function fmtDay(date) {
    var d = new Date(date + 'T12:00:00');
    return isNaN(d) ? date : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function realPlace(e, i) {
    var id = realId(e.date, i);
    if (byId[id]) return byId[id];
    var p = e.places[i], Globe = window.TTMGlobe;
    var pc = Globe && Globe.countryNear ? Globe.countryNear(p.la, p.lo, 25) : null;
    var iso = pc && C.poly[pc] ? C.poly[pc].i : null;
    var r = iso && C.iso[iso] ? G.regionAt(iso, C.iso[iso].r, p.la, p.lo) : null;
    if (!r || !G.REGIONS[r]) r = nearestRegion(p.la, p.lo);
    var s = e.scores ? e.scores[i] : null, mult = G.MULTIPLIERS[i];
    var place = {
      id: id, n: p.n, la: p.la, lo: p.lo, t: 'maptap', d: 1, r: r, pc: pc, pk: G.continentOf(r),
      f: 'Round ' + (i + 1) + ' of your MapTap game on ' + fmtDay(e.date) +
        (s !== null ? ': you scored ' + s + (mult > 1 ? ' at ×' + mult : '') : '') + '.'
    };
    byId[id] = place;
    (byRegion[r] = byRegion[r] || []).push(place);
    return place;
  }

  // ── MapTap-like picks (data/maptap-model.js). It brings about 2,800 places of its
  // own, mostly towns, for the 5-round game; they can be reviewed after a miss but
  // stay out of the drills. ──
  var MT = window.TTM_MAPTAP_MODEL, mtUses = {}, mtModel = null;
  var KIND = ['city', 'capital', 'city', 'site'];
  function popText(k) { return !k ? '' : ' Pop. ~' + (k >= 1000 ? (k / 1000).toFixed(k >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'M' : k + 'k') + '.'; }
  // Rows: [id, population in thousands, kind, times used, weight], then for places
  // that aren't in places.js [name, country, lat, lng, province number].
  var mtPlaces = MT.places.map(function (row) {
    var kind = row[2] & 3, p = byId[row[0]];
    if (row[3]) mtUses[row[0]] = row[3];
    if (!p) {
      var a1 = MT.adm1[row[9]], k = row[1];
      p = byId[row[0]] = {
        id: row[0], n: row[5], cc: row[6], la: row[7], lo: row[8], t: KIND[kind], r: G.regionAt(row[6], C.iso[row[6]].r, row[7], row[8]),
        d: kind === 1 ? 2 : kind === 3 ? 3 : k >= 1000 ? 2 : k >= 300 ? 3 : k >= 100 ? 4 : 5,
        f: ((kind === 1 ? 'Capital of ' + C.iso[row[6]].n + '.' : a1 ? (kind === 2 ? 'Capital of ' : 'In ') + a1 + '.' : '') + popText(k)).trim()
      };
    }
    return { id: p.id, cc: p.cc, r: p.r, la: p.la, lo: p.lo, pop: row[1] * 1000, kind: kind, sub: !!(row[2] & 4), early: !!(row[2] & 8), d: p.d, famous: p.d === 1, used: row[3], m: row[4] };
  });
  function maptapModel() { return mtModel || (mtModel = window.TTMMapTapModel.create(MT, mtPlaces)); }
  // The country outline a place is in, worked out when first needed.
  function located(p) {
    if (p.pc === undefined) {
      p.pc = window.TTMGlobe.countryNear(p.la, p.lo, 25);
      var iso = p.pc && C.poly[p.pc] ? C.poly[p.pc].i : null;
      p.pk = G.continentOf(iso && C.iso[iso] ? G.regionAt(iso, C.iso[iso].r, p.la, p.lo) : p.r);
    }
    return p;
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  var Engine = {
    PLACES: PLACES, byId: byId, byRegion: byRegion,
    realId: realId,

    // Register every logged day's places (safe to call repeatedly).
    addRealPlaces: function () {
      Store.state.real.forEach(function (e) {
        if (e.places) e.places.forEach(function (p, i) { realPlace(e, i); });
      });
    },
    // A day's places as practice places, in round order.
    realPlaces: function (e) {
      return e.places ? e.places.map(function (p, i) { return realPlace(e, i); }) : [];
    },
    // Rounds under the target go into review now, unless already scheduled.
    queueRealMisses: function (e) {
      if (!e.places || !e.scores) return 0;   // total only: no way to tell which rounds
      var st = Store.state, now = Date.now(), n = 0;
      e.places.forEach(function (p, i) {
        var s = e.scores ? e.scores[i] : 0, id = realPlace(e, i).id;
        if (s < TARGET && !st.srs[id]) { st.srs[id] = { b: 0, due: now, n: 0, best: 0, last: s }; n++; }
      });
      Store.save();
      return n;
    },
    TARGET: TARGET, MISS: MISS, MAX_LEVEL: MAX_LEVEL,
    level: level,
    regionWeight: regionWeight,

    // Five places as MapTap would pick them, in round order: not leaning to weak
    // spots (review and drills do that), but skipping places seen lately.
    dailyStyle: function () {
      var recent = recentIds(150), M = maptapModel();
      return M.day({ date: today(), seen: function (j) { return recent[M.places[j].id]; } })
        .map(function (j) { return located(byId[M.places[j].id]); });
    },
    // What today's real game will probably hold, and last year's places for the date.
    maptapForecast: function () {
      var M = maptapModel(), f = M.forecast(today()), old = M.lastYear(today());
      f.lastYear = old ? old.map(function (j) { return located(byId[M.places[j].id]); }) : null;
      f.days = MT.days; f.to = MT.to; f.reuse = MT.prm.reuse;
      return f;
    },
    // How many times MapTap used a place in the year the model learned from.
    maptapUses: function (id) { return mtUses[id] || 0; },

    // Next place for a region drill ('FOCUS' = any focus region).
    drillNext: function (region, exclude) {
      var r = region === 'FOCUS' ? pickRegion(Store.settings().focus.length ? Store.settings().focus : Store.DEFAULT_FOCUS, {}, 0) : region;
      return pickInRegion(r, exclude || {});
    },

    dueList: function () {
      var now = Date.now(), srs = Store.state.srs;
      return Object.keys(srs).filter(function (id) { return byId[id] && srs[id].due <= now; })
        .sort(function (a, b) { return (srs[a].last - srs[b].last) || (srs[a].due - srs[b].due); });
    },

    // Spaced-repetition session: due places first, topped up with weighted new picks.
    srsSession: function (n, seedIds) {
      n = n || 10;
      var ids = (seedIds && seedIds.length ? seedIds : this.dueList()).slice(0, seedIds ? n : 7);
      var out = ids.map(function (id) { return byId[id]; }).filter(Boolean).map(located);
      var exclude = {};
      out.forEach(function (p) { exclude[p.id] = true; });
      var regions = G.REGION_ORDER.slice(), guard = 0;
      while (out.length < n && guard++ < 100) {
        var r = pickRegion(regions, {}, 0);
        var p = pickInRegion(r, exclude);
        if (p) { exclude[p.id] = true; out.push(p); }
      }
      return shuffle(out);
    },

    // Update spaced repetition + adaptive level after a round.
    record: function (place, score) {
      var st = Store.state, now = Date.now();
      var e = st.srs[place.id] || { b: 0, due: now, n: 0, best: 0, last: 0 };
      e.n++; e.last = score; e.best = Math.max(e.best, score);
      if (score >= TARGET) e.b = Math.min(INTERVALS.length - 1, e.b + 1);
      else if (score < MISS) e.b = 0;
      else e.b = Math.max(1, e.b);
      var wait = score >= MISS && score < TARGET ? INTERVALS[e.b] / 2 : INTERVALS[e.b];
      e.due = now + wait;
      st.srs[place.id] = e;

      // Adaptive difficulty: every 10 rounds in a region, step the level up or down.
      var region = place.r;
      var L = st.levels[region] || { l: START_LEVEL, at: 0 };
      var inRegion = st.rounds.filter(function (r) { return r.r === region; });
      var since = inRegion.length - L.at;
      var change = null;
      if (since >= 10) {
        var avg = Store.mean(inRegion.slice(-10).map(function (r) { return r.s; }));
        if (avg >= 88 && L.l < MAX_LEVEL) { L.l++; change = 'up'; }
        else if (avg < 60 && L.l > 1) { L.l--; change = 'down'; }
        if (change) L.at = inRegion.length;
      }
      st.levels[region] = L;
      Store.save();
      return { box: e.b, levelChange: change, level: L.l };
    },

    masteredCount: function () {
      var srs = Store.state.srs, n = 0;
      for (var id in srs) if (srs[id].b >= 3) n++;
      return n;
    },

    // Nearest well-known towns to a place, for orientation.
    anchorsNear: function (place, k) {
      var res = [];
      for (var i = 0; i < PLACES.length; i++) {
        var a = PLACES[i];
        if (!a.a || a.id === place.id) continue;
        var km = G.distanceKm(a.la, a.lo, place.la, place.lo);
        if (km < 15) continue;
        res.push({ p: a, km: km });
      }
      res.sort(function (x, y) { return x.km - y.km; });
      // Skip a city within 60 km of one already chosen: its label would
      // overlap on the globe and it adds no new direction to the hint.
      var picked = [];
      for (var j = 0; j < res.length && picked.length < (k || 3); j++) {
        var c = res[j].p;
        if (picked.every(function (x) { return G.distanceKm(x.p.la, x.p.lo, c.la, c.lo) >= 60; })) picked.push(res[j]);
      }
      return picked.map(function (x) {
        return { p: x.p, km: x.km, dir: G.compass(G.bearingDeg(x.p.la, x.p.lo, place.la, place.lo)) };
      });
    }
  };

  window.TTMEngine = Engine;
})();
