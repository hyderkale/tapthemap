/*
 * Stats dashboard: KPIs, score trend vs the 950 goal, region breakdown,
 * weakest countries, recent misses.
 */
(function () {
  'use strict';
  var G = window.TTMGeo, Store = window.TTMStore, Engine = window.TTMEngine;
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return window.TTMGame.esc(s); };
  var C = window.TTM_COUNTRIES;
  var GOAL = 950;

  function pct(x) { return x == null ? '–' : Math.round(x * 100) + '%'; }
  function num(x) { return x == null ? '–' : Math.round(x).toLocaleString('en-US'); }
  function dayKey(t) { var d = new Date(t); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  function kpis() {
    var st = Store.state;
    var last100 = st.rounds.slice(-100);
    var real7 = st.real.slice(-7);
    var games10 = st.games.slice(-10);
    var countryRight = last100.filter(function (r) { return r.tier === 'country'; });
    // Rounds in a country MapTap outlines provinces for, where the country was right.
    var provRounds = countryRight.filter(function (r) { return r.pv && r.tpv; });
    var tiles = [
      { label: 'Real MapTap, last ' + (real7.length || 7), value: real7.length ? num(Store.mean(real7.map(function (e) { return e.total; }))) : '–',
        sub: real7.length ? real7.filter(function (e) { return e.total >= GOAL; }).length + ' of ' + real7.length + ' at 950+' : 'Log scores on the Log tab' },
      { label: 'Practice 5-round avg', value: games10.length ? num(Store.mean(games10.map(function (g) { return g.total; }))) : '–',
        sub: games10.length ? 'last ' + games10.length + ' games' : 'No games yet' },
      { label: 'Rounds scoring 95+', value: pct(last100.length ? last100.filter(function (r) { return r.s >= 95; }).length / last100.length : null),
        sub: 'last ' + last100.length + ' rounds · need ~all for 950' },
      { label: 'Right country', value: pct(last100.length ? countryRight.length / last100.length : null),
        sub: 'last ' + last100.length + ' rounds' + (provRounds.length ? ' · ' + pct(provRounds.filter(function (r) { return r.tpv === r.pv; }).length / provRounds.length) + ' right province/state' : '') },
      { label: 'Off by, when country is right', value: countryRight.length ? num(Store.median(countryRight.map(function (r) { return r.km; }))) + ' km' : '–',
        sub: 'median · 250 km ≈ 95 pts' },
      { label: 'Places mastered', value: num(Engine.masteredCount()), sub: 'of ' + Object.keys(st.srs).length + ' seen · ' + Engine.dueList().length + ' due now' }
    ];
    return '<div class="kpi-grid">' + tiles.map(function (t) {
      return '<div class="kpi"><div class="kpi-label">' + esc(t.label) + '</div><div class="kpi-value">' + t.value + '</div><div class="kpi-sub">' + esc(t.sub) + '</div></div>';
    }).join('') + '</div>';
  }

  // ── Trend chart (SVG, one y-axis, two series + goal line) ─────────────
  function trendData() {
    var practice = {}, real = {};
    Store.state.games.forEach(function (g) { var k = dayKey(g.t); (practice[k] = practice[k] || []).push(g.total); });
    Store.state.real.forEach(function (e) { real[e.date] = e.total; });
    var days = Object.keys(practice).concat(Object.keys(real)).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort().slice(-60);
    return days.map(function (d) {
      return { d: d, p: practice[d] ? Store.mean(practice[d]) : null, pn: practice[d] ? practice[d].length : 0, r: real[d] != null ? real[d] : null };
    });
  }

  function trendChart() {
    var data = trendData();
    if (data.length < 1) return '<div class="empty">Play a 5-round game or log a real score to see your trend.</div>';
    var W = 680, H = 240, m = { l: 44, r: 16, t: 14, b: 28 };
    var vals = [];
    data.forEach(function (x) { if (x.p != null) vals.push(x.p); if (x.r != null) vals.push(x.r); });
    var lo = Math.min(GOAL - 50, Math.floor((Math.min.apply(null, vals) - 20) / 50) * 50);
    lo = Math.max(lo, Math.min.apply(null, vals) < 0 ? -1000 : 0);
    var hi = 1000;
    var X = function (i) { return m.l + (data.length === 1 ? (W - m.l - m.r) / 2 : i * (W - m.l - m.r) / (data.length - 1)); };
    var Y = function (v) { return m.t + (hi - v) / (hi - lo) * (H - m.t - m.b); };
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart" role="img" aria-label="Daily scores over time against the 950 goal">';
    var step = (hi - lo) > 400 ? 100 : 50;
    for (var v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      svg += '<line class="grid" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/>' +
        '<text class="tick" x="' + (m.l - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    }
    svg += '<line class="goal" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + Y(GOAL) + '" y2="' + Y(GOAL) + '"/>' +
      '<text class="goal-lbl" x="' + (m.l + 6) + '" y="' + (Y(GOAL) - 6) + '" text-anchor="start">Goal 950</text>';
    var ticks = data.length <= 7 ? data.map(function (_, i) { return i; }) : [0, Math.floor(data.length / 2), data.length - 1];
    ticks.forEach(function (i) {
      svg += '<text class="tick" x="' + X(i) + '" y="' + (H - 8) + '" text-anchor="middle">' + data[i].d.slice(5) + '</text>';
    });
    function line(key, cls) {
      var pts = [], out = '';
      data.forEach(function (x, i) { if (x[key] != null) pts.push([X(i), Y(x[key])]); });
      if (pts.length > 1) out += '<polyline class="ln ' + cls + '" points="' + pts.map(function (p) { return p.join(','); }).join(' ') + '"/>';
      pts.forEach(function (p) { out += '<circle class="pt ' + cls + '" cx="' + p[0] + '" cy="' + p[1] + '" r="4"/>'; });
      return out;
    }
    svg += line('p', 's1') + line('r', 's2');
    svg += '<line class="xhair" x1="0" x2="0" y1="' + m.t + '" y2="' + (H - m.b) + '" visibility="hidden"/>';
    svg += '<rect class="hit" x="' + m.l + '" y="' + m.t + '" width="' + (W - m.l - m.r) + '" height="' + (H - m.t - m.b) + '" fill="transparent"/>';
    svg += '</svg>';
    var legend = '<div class="legend"><span><i class="sw s1"></i>Practice 5-round (daily avg)</span><span><i class="sw s2"></i>Real MapTap</span><span><i class="sw goal"></i>Goal</span></div>';
    return legend + '<div class="chart-wrap" id="trend">' + svg + '<div class="tip" hidden></div></div>';
  }

  function bindTrend() {
    var wrap = $('#trend');
    if (!wrap) return;
    var data = trendData(), svg = wrap.querySelector('svg'), tip = wrap.querySelector('.tip'), xh = wrap.querySelector('.xhair');
    var W = 680, m = { l: 44, r: 16 };
    function move(ev) {
      var rect = svg.getBoundingClientRect();
      var x = (ev.clientX - rect.left) / rect.width * W;
      var i = data.length === 1 ? 0 : Math.round((x - m.l) / ((W - m.l - m.r) / (data.length - 1)));
      i = Math.max(0, Math.min(data.length - 1, i));
      var px = data.length === 1 ? m.l + (W - m.l - m.r) / 2 : m.l + i * (W - m.l - m.r) / (data.length - 1);
      xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible');
      var d = data[i];
      tip.innerHTML = '<b>' + d.d + '</b>' +
        '<div><i class="sw s1"></i>Practice: ' + (d.p != null ? Math.round(d.p) + (d.pn > 1 ? ' (avg of ' + d.pn + ')' : '') : '—') + '</div>' +
        '<div><i class="sw s2"></i>Real: ' + (d.r != null ? d.r : '—') + '</div>';
      tip.hidden = false;
      var left = px / W * rect.width;
      tip.style.left = Math.min(rect.width - 170, Math.max(0, left + 12)) + 'px';
    }
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', function () { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); });
  }

  // ── Region table with inline bars ─────────────────────────────────────
  function regionTable() {
    var focus = Store.settings().focus;
    var rows = G.REGION_ORDER.map(function (r) { return { r: r, st: Store.regionStats(r, 25) }; });
    rows.sort(function (a, b) {
      if (a.st.n === 0 && b.st.n === 0) return 0;
      if (a.st.n === 0) return 1; if (b.st.n === 0) return -1;
      return a.st.avg - b.st.avg;
    });
    var html = '<div class="region-list" role="table" aria-label="Average score by region">';
    rows.forEach(function (x) {
      var st = x.st, avg = st.avg;
      var cls = st.n ? (avg >= 95 ? 'g4' : avg >= 85 ? 'g3' : avg >= 70 ? 'g2' : 'g1') : '';
      var bar = '<div class="bar" title="' + (st.n ? Math.round(avg) + ' avg over last ' + st.n + ' rounds' : 'not played yet') + '">' +
        (st.n ? '<span style="width:' + Math.max(2, avg) + '%" class="' + cls + '"></span>' : '') + '<i class="target" title="95 target"></i></div>';
      var meta = st.n ? pct(st.countryRate) + ' right country · ' + (st.medianKm != null ? num(st.medianKm) + ' km median' : '') + ' · ' + st.total + (st.total === 1 ? ' round' : ' rounds') + ' · level ' + Engine.level(x.r) + '/5'
        : 'Not played yet · level ' + Engine.level(x.r) + '/5';
      html += '<div class="rl-row" role="row">' +
        '<div class="rl-name" role="cell">' + (focus.indexOf(x.r) >= 0 ? '<span class="star" title="Focus region">★</span> ' : '') + esc(G.REGIONS[x.r].name) + '</div>' +
        '<div class="rl-bar" role="cell">' + bar + '</div>' +
        '<div class="rl-val ' + cls + '" role="cell">' + (st.n ? Math.round(avg) : '–') + '</div>' +
        '<div class="rl-act" role="cell"><button class="btn tiny drill-btn" data-region="' + x.r + '">Drill</button></div>' +
        '<div class="rl-meta" role="cell">' + meta + '</div></div>';
    });
    return html + '</div><p class="note">Bars show the average round score over the last 25 rounds; the white tick marks 95, the per-round level a 950 day needs. Level is the difficulty the adaptive picker has unlocked.</p>';
  }

  function countryTable() {
    var by = {};
    Store.state.rounds.forEach(function (r) {
      var p = Engine.byId[r.id];
      if (!p) return;
      var k = p.cc;
      (by[k] = by[k] || []).push(r);
    });
    var rows = Object.keys(by).filter(function (k) { return by[k].length >= 2; }).map(function (k) {
      var rs = by[k].slice(-15);
      return { k: k, n: by[k].length, avg: Store.mean(rs.map(function (r) { return r.s; })), km: Store.median(rs.map(function (r) { return r.km; })),
        cr: rs.filter(function (r) { return r.tier === 'country'; }).length / rs.length };
    }).sort(function (a, b) { return a.avg - b.avg; }).slice(0, 12);
    if (!rows.length) return '<div class="empty">Countries appear here once you\'ve seen them twice.</div>';
    return '<div class="table-scroll" tabindex="0" role="region" aria-label="Weakest countries table"><table class="ctry-table"><thead><tr><th>Country / territory</th><th class="n c-rounds">Rounds</th><th class="n">Avg</th><th class="n">Median off</th><th class="n">Right country</th></tr></thead><tbody>' +
      rows.map(function (x) {
        return '<tr><td>' + esc(C.iso[x.k] ? C.iso[x.k].n : x.k) + '</td><td class="n c-rounds">' + x.n + '</td><td class="n"><span class="sc ' + window.TTMGame.scoreClass(x.avg) + '">' + Math.round(x.avg) + '</span></td><td class="n">' + num(x.km) + ' km</td><td class="n">' + pct(x.cr) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function missesList() {
    var misses = Store.state.rounds.filter(function (r) { return r.s < Engine.MISS; }).slice(-12).reverse();
    if (!misses.length) return '<div class="empty">No misses below 85 yet.</div>';
    var ids = [];
    var html = '<ul class="miss-list">' + misses.map(function (r) {
      var p = Engine.byId[r.id]; if (!p) return '';
      if (ids.indexOf(p.id) < 0) ids.push(p.id);
      return '<li><span class="sc ' + window.TTMGame.scoreClass(r.s) + '">' + r.s + '</span> ' + esc(window.TTMGame.displayName(p)) + ' <span class="muted">· ' + num(r.km) + ' km' + (r.tier !== 'country' ? ' · wrong country' : '') + '</span></li>';
    }).join('') + '</ul>';
    return html + '<button class="btn" id="review-misses" data-ids="' + ids.join(',') + '">Review these now</button>';
  }

  // ── What MapTap will probably ask today ───────────────────────────────
  function forecast() {
    var f = Engine.maptapForecast(), p1 = function (x) { return Math.round(x * 100) + '%'; };
    var name = function (cc) { return C.iso[cc] ? C.iso[cc].n : cc; };
    var list = function (xs, n, label, sep) { return xs.slice(0, n).map(function (x) { return esc(label(x[0])) + ' <span class="muted">' + p1(x[1]) + '</span>'; }).join(sep); };
    var to = new Date(f.to + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    return '<div class="table-scroll" tabindex="0" role="region" aria-label="Forecast by round"><table class="fc-table"><thead><tr><th>Round</th><th>Likeliest regions</th><th>Likeliest countries</th></tr></thead><tbody>' +
      f.rounds.map(function (r, i) {
        return '<tr><td>' + (i + 1) + (G.MULTIPLIERS[i] > 1 ? ' <b class="mult">×' + G.MULTIPLIERS[i] + '</b>' : '') + '</td><td>' + list(r.regions, 3, function (k) { return G.REGIONS[k].name; }, '<br>') + '</td><td>' + list(r.countries, 3, name, '<br>') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="note">Most likely to come up in any round: ' + list(f.countries, 8, name, ', ') + '.</p>' +
      (f.lastYear ? '<details class="fc-last"><summary>Last year on this date</summary><p>About 1 round in ' + Math.round(1 / f.reuse) + ' goes back to a place from the same date a year earlier. Last year: ' +
        f.lastYear.map(function (p) { return esc(window.TTMGame.displayName(p)); }).join('; ') + '.</p></details>' : '') +
      '<p class="note">Learned from ' + f.days + ' daily games up to ' + to + '. MapTap picks places by hand to fit that day\'s history stories, so this gives the odds for regions and countries, not the exact places. The 5-round game draws from the same odds.</p>';
  }

  function render() {
    var st = Store.state;
    var html = '<h2>Your progress</h2>' + kpis() +
      '<section class="card"><h3>Daily score vs. 950 goal</h3>' + trendChart() + '</section>' +
      '<section class="card"><h3>MapTap forecast <span class="muted">today\'s game</span></h3>' + forecast() + '</section>' +
      '<section class="card"><h3>By region <span class="muted">weakest first</span></h3>' + regionTable() + '</section>' +
      '<div class="two-col"><section class="card"><h3>Weakest countries</h3>' + countryTable() + '</section>' +
      '<section class="card"><h3>Recent misses</h3>' + missesList() + '</section></div>' +
      '<p class="note">' + st.rounds.length.toLocaleString('en-US') + ' rounds played · ' + st.games.length + ' practice games · ' + st.real.length + ' real scores logged.</p>';
    $('#stats .content').innerHTML = html;
    bindTrend();
    Array.prototype.forEach.call(document.querySelectorAll('#stats .drill-btn'), function (b) {
      b.onclick = function () { window.TTMApp.play('drill', { region: b.dataset.region }); };
    });
    var rm = $('#review-misses');
    if (rm) rm.onclick = function () { window.TTMApp.play('srs', { seed: rm.dataset.ids.split(',') }); };
  }

  window.TTMStats = { render: render };
})();
