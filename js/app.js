/*
 * App shell: navigation between Home / Stats / Log / Settings, settings, startup.
 */
(function () {
  'use strict';
  var G = window.TTMGeo, Store = window.TTMStore, Engine = window.TTMEngine, Globe = window.TTMGlobe, Game = window.TTMGame;
  var $ = function (s) { return document.querySelector(s); };
  var esc = Game.esc;
  var VIEWS = ['home', 'stats', 'log', 'settings'];
  var Prov = window.TTMProvinces;
  var current = 'home';

  function show(view) {
    current = view;
    VIEWS.forEach(function (v) { $('#' + v).hidden = v !== view; });
    document.querySelectorAll('#nav button').forEach(function (b) { b.classList.toggle('active', b.dataset.view === view); });
    $('#nav').hidden = false;
    if (view !== 'provinces') Prov.leave();
    if (view === 'provinces') { Prov.enter(); return; }
    if (view === 'home') { renderHome(); Globe.resume(); Globe.autoRotate(true); }
    else { Globe.autoRotate(false); Globe.pause(); }
    if (view === 'stats') window.TTMStats.render();
    if (view === 'log') window.TTMLog.render();
    if (view === 'settings') renderSettings();
    var panel = $('#' + view);
    if (panel) panel.scrollTop = 0;
  }

  function play(mode, opts) {
    Prov.leave();
    VIEWS.forEach(function (v) { $('#' + v).hidden = true; });
    $('#summary').hidden = true;
    $('#nav').hidden = true;
    Globe.resume();
    Globe.autoRotate(false);
    Game.start(mode, opts);
  }

  function renderHome() {
    var st = Store.state;
    Engine.addRealPlaces();
    var real7 = st.real.slice(-7);
    var due = Engine.dueList().length;
    var stat = [];
    if (real7.length) stat.push('<b>' + Math.round(Store.mean(real7.map(function (e) { return e.total; }))) + '</b> real avg (last ' + real7.length + ')');
    if (st.games.length) stat.push('<b>' + Math.round(Store.mean(st.games.slice(-10).map(function (g) { return g.total; }))) + '</b> practice avg');
    stat.push('<b>' + due + '</b> due for review');
    $('#home-stats').innerHTML = stat.join('<span class="sep">·</span>');
    $('#srs-sub').textContent = due ? due + ' place' + (due === 1 ? '' : 's') + ' due, plus new ones from your weak spots.' : 'Nothing due yet; you\'ll get fresh places from your weak spots.';

    var focus = Store.settings().focus;
    var opts = '<option value="FOCUS">★ My focus regions</option>' + G.REGION_ORDER.map(function (r) {
      var s = Store.regionStats(r, 25);
      return '<option value="' + r + '">' + (focus.indexOf(r) >= 0 ? '★ ' : '') + esc(G.REGIONS[r].name) + (s.n ? ' (' + Math.round(s.avg) + ' avg)' : '') + '</option>';
    }).join('');
    var sel = $('#drill-region'), prev = sel.value;
    sel.innerHTML = opts;
    if (prev) sel.value = prev;
  }

  function renderSettings() {
    var s = Store.settings();
    $('#set-borders').checked = !!s.borders;
    $('#set-glow').checked = !!s.islandGlow;
    $('#set-confirm').checked = !!s.confirmTap;
    $('#focus-list').innerHTML = G.REGION_ORDER.map(function (r) {
      return '<label class="check"><input type="checkbox" value="' + r + '"' + (s.focus.indexOf(r) >= 0 ? ' checked' : '') + '> ' + esc(G.REGIONS[r].name) +
        ' <span class="muted">(' + (Engine.byRegion[r] || []).length + ')</span></label>';
    }).join('');
    document.querySelectorAll('#focus-list input').forEach(function (i) {
      i.onchange = function () {
        var f = Array.prototype.filter.call(document.querySelectorAll('#focus-list input'), function (x) { return x.checked; }).map(function (x) { return x.value; });
        Store.setSetting('focus', f);
      };
    });
  }

  function bind() {
    document.querySelectorAll('#nav button').forEach(function (b) { b.onclick = function () { show(b.dataset.view); }; });
    $('#play-daily').onclick = function () { play('daily'); };
    $('#play-srs').onclick = function () { play('srs'); };
    $('#play-drill').onclick = function () { play('drill', { region: $('#drill-region').value }); };
    $('#quit').onclick = function () { Game.quit(); };
    $('#confirm-btn').onclick = function () { Game.confirm(); };
    $('#zoom-in').onclick = function () { Globe.zoomIn(); };
    $('#zoom-out').onclick = function () { Globe.zoomOut(); };
    $('#toggle-borders').onclick = function () {
      var on = !Store.settings().borders;
      Store.setSetting('borders', on);
      Globe.setBorders(on);
      $('#toggle-borders').classList.toggle('on', on);
    };
    $('#set-glow').onchange = function (e) { Store.setSetting('islandGlow', e.target.checked); Globe.setGlow(e.target.checked); };
    $('#set-borders').onchange = function (e) {
      Store.setSetting('borders', e.target.checked); Globe.setBorders(e.target.checked);
      $('#toggle-borders').classList.toggle('on', e.target.checked);
    };
    $('#set-confirm').onchange = function (e) { Store.setSetting('confirmTap', e.target.checked); };
    $('#export-btn').onclick = function () {
      var blob = new Blob([Store.exportJSON()], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'tapthemap-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    };
    $('#import-file').onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      f.text().then(function (t) {
        try { Store.importJSON(t); alert('Backup restored.'); renderSettings(); Globe.setBorders(Store.settings().borders); Globe.setGlow(Store.settings().islandGlow); }
        catch (err) { alert('Could not import: ' + err.message); }
      });
      e.target.value = '';
    };
    $('#reset-btn').onclick = function () {
      if (confirm('Erase all practice history, reviews and logged scores on this device? Export a backup first if you want to keep them.')) {
        Store.reset(); renderSettings(); alert('All data cleared.');
      }
    };
    Game.setHooks({ onExit: function () { show('home'); } });
  }

  function start() {
    var webgl = (function () { try { var c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } })();
    if (!webgl) { $('#nogl').hidden = false; return; }
    Globe.init($('#globe'), function (lat, lng) { if (Prov.active()) Prov.onTap(lat, lng); else Game.onTap(lat, lng); });
    Globe.setBorders(!!Store.settings().borders);
    Globe.setGlow(!!Store.settings().islandGlow);
    $('#toggle-borders').classList.toggle('on', !!Store.settings().borders);
    window.TTMLog.init({ onPractice: function (ids) { play('srs', { seed: ids }); } });
    bind();
    Prov.init();
    show(location.hash === '#provinces' ? 'provinces' : 'home');
    document.body.classList.add('ready');
    // Unpack the province outlines while the home screen is idle, so the
    // Provinces tab (and the first reveal) opens without a pause.
    (window.requestIdleCallback || function (f) { setTimeout(f, 1500); })(function () { Globe.warmProvinces(); }, { timeout: 4000 });
  }

  window.TTMApp = { play: play, show: show };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
