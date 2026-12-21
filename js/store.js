/*
 * Persistent state in localStorage + derived statistics.
 * Everything stays in this browser; Settings offers JSON export/import.
 */
(function () {
  'use strict';
  var KEY = 'tapthemap.v1';
  var MAX_ROUNDS = 20000;
  var DAY = 864e5;
  var PROV_BOX = [0, 10 * 60e3, DAY, 3 * DAY, 7 * DAY, 21 * DAY, 60 * DAY];
  var DEFAULT_FOCUS = ['PAC', 'CAS', 'SAS', 'WAF', 'CAF', 'EAF', 'SAF'];

  function fresh() {
    return {
      v: 1,
      rounds: [],   // { t, id, m, g, km, s, ds, tier, tc, r, d, lat, lng, pv?, tpv? } (pv/tpv: target and tapped province)
      games: [],    // { id, t, m, ids, scores, total }
      srs: {},      // placeId -> { b, due, n, best, last }
      levels: {},   // region -> { l, at }
      real: [],     // { date: 'YYYY-MM-DD', scores: [..] or null, total, places?: [{ n, la, lo }] x5 }
      prov: {},     // "BR|Mato Grosso" -> { n, ok, b, due, last } (Provinces tab quizzes)
      settings: { provMaptap: true, borders: false, islandGlow: true, confirmTap: false, focus: DEFAULT_FOCUS.slice() }
    };
  }

  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function isPlace(p) { return isObj(p) && typeof p.n === 'string' && isNum(p.la) && isNum(p.lo); }
  function sameKind(v, d) { return Array.isArray(d) ? Array.isArray(v) : isObj(d) ? isObj(v) : typeof v === typeof d; }
  // Repair saved data field by field, so one damaged part never bricks the app
  // and never costs the rest of the history.
  function normalize(obj) {
    var st = isObj(obj) ? obj : fresh(), def = fresh();
    for (var k in def) if (!sameKind(st[k], def[k])) st[k] = def[k];
    for (var s in def.settings) if (!sameKind(st.settings[s], def.settings[s])) st.settings[s] = def.settings[s];
    st.rounds = st.rounds.filter(isObj);
    st.games = st.games.filter(isObj);
    for (var pk in st.prov) {
      var pr = st.prov[pk];
      if (!isObj(pr) || !isNum(pr.b) || !isNum(pr.due)) delete st.prov[pk];
    }
    st.real = st.real.filter(function (e) {
      if (!isObj(e) || typeof e.date !== 'string' || typeof e.total !== 'number') return false;
      if (!(Array.isArray(e.scores) && e.scores.length === 5 && e.scores.every(isNum))) e.scores = null;
      if (!(Array.isArray(e.places) && e.places.length === 5 && e.places.every(isPlace))) delete e.places;
      if (e.noPlaces !== true) delete e.noPlaces;
      return true;
    });
    return st;
  }

  var state;
  try { state = JSON.parse(localStorage.getItem(KEY)); } catch (e) { state = null; }
  state = normalize(state);

  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(KEY, JSON.stringify(state)); }
      catch (e) { console.warn('Could not save progress', e); }
    }, 50);
  }

  function median(arr) {
    if (!arr.length) return null;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function mean(arr) { return arr.length ? arr.reduce(function (a, b) { return a + b; }, 0) / arr.length : null; }

  var Store = {
    get state() { return state; },
    settings: function () { return state.settings; },
    setSetting: function (k, v) { state.settings[k] = v; save(); },
    save: save,

    addRound: function (r) {
      state.rounds.push(r);
      if (state.rounds.length > MAX_ROUNDS) state.rounds.splice(0, state.rounds.length - MAX_ROUNDS);
      save();
    },
    addGame: function (g) { state.games.push(g); save(); },

    addReal: function (entry) {
      state.real = state.real.filter(function (e) {
        if (e.date === entry.date && e.places && !entry.places) entry.places = e.places;
        if (e.date === entry.date && e.noPlaces && !entry.places) entry.noPlaces = true;
        return e.date !== entry.date;
      });
      state.real.push(entry);
      state.real.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      save();
    },
    // The five places of a logged day's game, found by TTMMapTap.
    // null = MapTap has no usable file for that day; don't ask again.
    setRealPlaces: function (date, places) {
      state.real.forEach(function (e) {
        if (e.date !== date) return;
        if (places) { e.places = places; delete e.noPlaces; } else e.noPlaces = true;
      });
      save();
    },
    removeReal: function (date) {
      state.real = state.real.filter(function (e) { return e.date !== date; });
      save();
    },

    // Province quizzes: a light spaced-repetition box per province. A right
    // answer moves it up a box (back in 10 min, 1 day, 3 days, 1 week, 3 weeks,
    // 2 months); a wrong one sends it back to the start.
    prov: function (k) { return state.prov[k] || null; },
    recordProv: function (k, ok) {
      var r = state.prov[k] || (state.prov[k] = { n: 0, ok: 0, b: 0, due: 0 });
      var now = Date.now();
      r.n++;
      if (ok) { r.ok++; r.b = Math.min(PROV_BOX.length - 1, r.b + 1); } else r.b = 0;
      r.due = now + PROV_BOX[r.b];
      r.last = now;
      save();
      return r;
    },
    PROV_LEARNED: 2,

    exportJSON: function () { return JSON.stringify(state); },
    importJSON: function (text) {
      var obj = JSON.parse(text);
      if (!obj || !Array.isArray(obj.rounds) || !obj.settings) throw new Error('Not a TapTheMap backup file');
      state = normalize(obj);
      save();
    },
    reset: function () { state = fresh(); save(); },

    // ── Derived stats ───────────────────────────────────────────────
    roundsWhere: function (fn) { return state.rounds.filter(fn); },
    regionStats: function (region, n) {
      n = n || 25;
      var all = state.rounds.filter(function (r) { return r.r === region; });
      var recent = all.slice(-n);
      var countryKnown = recent.filter(function (r) { return r.tier !== undefined; });
      return {
        total: all.length,
        n: recent.length,
        avg: mean(recent.map(function (r) { return r.s; })),
        countryRate: countryKnown.length ? countryKnown.filter(function (r) { return r.tier === 'country'; }).length / countryKnown.length : null,
        medianKm: median(recent.map(function (r) { return r.km; })),
        hit95: recent.length ? recent.filter(function (r) { return r.s >= 95; }).length / recent.length : null
      };
    },
    mean: mean,
    median: median,
    DEFAULT_FOCUS: DEFAULT_FOCUS
  };

  window.TTMStore = Store;
})();
