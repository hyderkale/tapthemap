/*
 * Persistent state in localStorage + derived statistics.
 * Everything stays in this browser; Settings offers JSON export/import.
 */
(function () {
  'use strict';
  var KEY = 'tapthemap.v1';
  var MAX_ROUNDS = 20000;
  var DEFAULT_FOCUS = ['PAC', 'CAS', 'SAS', 'WAF', 'CAF', 'EAF', 'SAF'];

  function fresh() {
    return {
      v: 1,
      rounds: [],   // { t, id, m, g, km, s, ds, tier, tc, r, d, lat, lng }
      games: [],    // { id, t, m, ids, scores, total }
      srs: {},      // placeId -> { b, due, n, best, last }
      levels: {},   // region -> { l, at }
      real: [],     // { date: 'YYYY-MM-DD', scores: [..], total }
      settings: { borders: false, islandGlow: true, confirmTap: false, focus: DEFAULT_FOCUS.slice() }
    };
  }

  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function sameKind(v, d) { return Array.isArray(d) ? Array.isArray(v) : isObj(d) ? isObj(v) : typeof v === typeof d; }
  // Repair saved data field by field, so one damaged part never bricks the app
  // and never costs the rest of the history.
  function normalize(obj) {
    var st = isObj(obj) ? obj : fresh(), def = fresh();
    for (var k in def) if (!sameKind(st[k], def[k])) st[k] = def[k];
    for (var s in def.settings) if (!sameKind(st.settings[s], def.settings[s])) st.settings[s] = def.settings[s];
    st.rounds = st.rounds.filter(isObj);
    st.games = st.games.filter(isObj);
    st.real = st.real.filter(function (e) { return isObj(e) && Array.isArray(e.scores); });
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
      state.real = state.real.filter(function (e) { return e.date !== entry.date; });
      state.real.push(entry);
      state.real.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      save();
    },
    removeReal: function (date) {
      state.real = state.real.filter(function (e) { return e.date !== date; });
      save();
    },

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
