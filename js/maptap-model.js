/*
 * Picks places the way MapTap's daily game does.
 *
 * tools/build-maptap-model.js learns the habits from a year of past games and
 * writes data/maptap-model.js; this file turns them into chances and draws
 * five-round games from them. The site's 5-round game, the forecast on the
 * Stats tab, and the script that checks both against real games all use it.
 *
 * Chance of a place in round i =
 *   region in round i  x  place in that region, where a place's share is
 *   country in region  x  place in country  x  how well it suits round i
 * (big and famous early, small and obscure late). Then, within a day, MapTap
 * rarely repeats a country, and about one round in seven goes back to a place
 * from the same date the year before.
 */
(function (root) {
  'use strict';

  // Kinds of place: 0 town, 1 national capital, 2 provincial capital, 3 landmark, island, park...
  var SITE_POP = 2e5;   // a landmark counts like a town of this size
  // How often MapTap picks a place next to others in its country.
  function placeWeight(q, prm) {
    var w = Math.pow(q.kind === 3 ? SITE_POP : Math.max(q.pop, 2000), prm.gam);
    if (q.kind === 1) w *= prm.cap;
    else if (q.kind === 2) w *= prm.a1;
    else if (q.kind === 3) w *= prm.site * ([0, 1.6, 1.2, 0.7, 0.35, 0.2][q.d] || 0.7);
    if (q.sub) w *= prm.sub;                      // a suburb of somewhere much bigger
    return w * (1 + prm.lam * (q.used || 0));     // used before
  }
  // How much better a place suits one round than the average round.
  function roundFit(q, i, prm) {
    return Math.pow((q.kind === 3 ? SITE_POP : Math.max(q.pop, 2000)) / 5e5, prm.size[i]) * (q.kind === 1 ? prm.capital[i] : 1);
  }

  function km(a, b) {
    var r = Math.PI / 180, x = Math.sin((b.la - a.la) * r / 2), y = Math.sin((b.lo - a.lo) * r / 2);
    return 12742 * Math.asin(Math.min(1, Math.sqrt(x * x + Math.cos(a.la * r) * Math.cos(b.la * r) * y * y)));
  }

  /*
   * data: { to, prm, regions, slot: [5][region] chances, ctry: { "US|NAM": chance in region },
   *         day: { "0131": [five place numbers] } }
   * places: [{ cc, r, la, lo, pop, kind, d, sub, used, m }], in the order data.day counts them. m: how many
   * places like it this one stands for (the site gets a sample of the small towns, not all).
   */
  function create(data, places) {
    var prm = data.prm, cum = [], P = [];
    var tot = {}, base = places.map(function (q) {
      var x = placeWeight(q, prm) * (q.m || 1), k = q.cc + '|' + q.r;
      tot[k] = (tot[k] || 0) + x;
      return x;
    }).map(function (x, j) { var k = places[j].cc + '|' + places[j].r; return (data.ctry[k] || 0) * x / tot[k]; });
    for (var i = 0; i < 5; i++) {
      var inR = {}, s = 0, c = [], w = base.map(function (x, j) {
        x *= roundFit(places[j], i, prm);
        inR[places[j].r] = (inR[places[j].r] || 0) + x;
        return x;
      });
      w = w.map(function (x, j) {
        var ri = data.regions.indexOf(places[j].r);
        return ri < 0 || !x ? 0 : data.slot[i][ri] * x / inR[places[j].r];
      });
      w.forEach(function (x) { s += x; });
      P.push(w = w.map(function (x) { return x / s; }));
      var run = 0;
      w.forEach(function (x) { run += x; c.push(run); });
      cum.push(c);
    }

    function draw(i, rand) {
      var c = cum[i], x = rand() * c[c.length - 1], lo = 0, hi = c.length - 1;
      while (lo < hi) { var m = (lo + hi) >> 1; if (c[m] < x) lo = m + 1; else hi = m; }
      return lo;
    }
    // Last year's five for this date, once the data is from an earlier day.
    function lastYear(date) {
      return date && date > data.to && data.day[date.slice(5, 7) + date.slice(8, 10)] || null;
    }
    // Chance of keeping place j given what the day already has.
    function fits(j, day) {
      var q = places[j], f = 1;
      for (var k = 0; k < day.length; k++) {
        var o = places[day[k]];
        if (day[k] === j || km(o, q) < 50) return 0;
        if (o.cc === q.cc) f *= q.cc === 'US' ? prm.sameUS : prm.same;
      }
      return f;
    }

    return {
      places: places, P: P, lastYear: lastYear,
      // Five place numbers in round order. opt: { date, rand, seen(j) -> true to skip it }
      day: function (opt) {
        opt = opt || {};
        var rand = opt.rand || Math.random, out = [], old = lastYear(opt.date);
        for (var i = 0; i < 5; i++) {
          var pick = -1;
          if (old && rand() < prm.reuse) {
            var o = old[Math.floor(rand() * old.length)];
            if (fits(o, out) > 0) pick = o;
          }
          for (var t = 0; pick < 0; t++) {
            var j = draw(i, rand);
            if (t < 200 && opt.seen && opt.seen(j)) continue;
            if (rand() < fits(j, out)) pick = j;
          }
          out.push(pick);
        }
        return out;
      },
      // What to expect on a date, from many drawn games: each round's regions and
      // countries, and how often a country turns up at all. Shares of 1, biggest first.
      forecast: function (date, games) {
        var n = games || 4000, seed = 1, any = {}, rounds = [0, 1, 2, 3, 4].map(function () { return { regions: {}, countries: {} }; });
        var rand = function () { seed = seed * 16807 % 2147483647; return seed / 2147483647; };   // same answer every time
        function add(o, k) { o[k] = (o[k] || 0) + 1 / n; }
        function sorted(o) { return Object.keys(o).map(function (k) { return [k, o[k]]; }).sort(function (a, b) { return b[1] - a[1]; }); }
        for (var g = 0; g < n; g++) {
          var seen = {};
          this.day({ date: date, rand: rand }).forEach(function (j, i) {
            var q = places[j];
            add(rounds[i].regions, q.r); add(rounds[i].countries, q.cc);
            if (!seen[q.cc]) { seen[q.cc] = 1; add(any, q.cc); }
          });
        }
        return { rounds: rounds.map(function (r) { return { regions: sorted(r.regions), countries: sorted(r.countries) }; }), countries: sorted(any) };
      }
    };
  }

  var api = { create: create, placeWeight: placeWeight, roundFit: roundFit };
  root.TTMMapTapModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
