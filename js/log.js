/*
 * Log real MapTap results by pasting the game's share text (or typing the score).
 * Share text looks like:
 *   www.maptap.gg December 12
 *   83🔥 95🎉 70😐 99🎯 60🙁
 *   Final score: 845
 * Variants handled: flag tokens ("🇬🇧83"), one round per line with place names,
 * Discord/Mastodon links, "MapTap December 12" headers, streak lines.
 */
(function () {
  'use strict';
  var Store = window.TTMStore, G = window.TTMGeo;
  var $ = function (s) { return document.querySelector(s); };
  var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function parseShare(text, today) {
    today = today || new Date();
    var lines = String(text).split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    var hi = -1, month = null, day = null;
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/(?:maptap\.gg>?|maptap)\s+([A-Za-z]+)\.?\s+(\d{1,2})\b/i);
      if (m && MONTHS[m[1].toLowerCase().slice(0, m[1].toLowerCase() === 'sept' ? 4 : 3)] !== undefined) {
        month = MONTHS[m[1].toLowerCase().slice(0, m[1].toLowerCase() === 'sept' ? 4 : 3)];
        day = +m[2]; hi = i; break;
      }
    }
    var fi = -1, total = null;
    for (var j = 0; j < lines.length; j++) {
      var f = lines[j].match(/final score:\s*(-?\d+)/i);
      if (f) { total = +f[1]; fi = j; break; }
    }
    if (total === null) throw new Error('Couldn\'t find "Final score" in the text.');
    if (hi < 0) throw new Error('Couldn\'t find the date line (e.g. "www.maptap.gg December 12").');
    if (total < -1000 || total > 1000) throw new Error('That final score looks out of range.');

    // Round scores sit between the header and the final score.
    var body = lines.slice(hi + 1, fi);
    var scores = [];
    if (body.length === 1) {
      scores = (body[0].match(/\d{1,3}/g) || []).map(Number);
    } else {
      body.forEach(function (l) { var n = l.match(/\d{1,3}/); if (n) scores.push(+n[0]); });
    }
    if (scores.length !== 5 || scores.some(function (s) { return s > 100; })) scores = null;

    // Year: most recent occurrence of that month/day not in the future (+1 day slack for time zones).
    var y = today.getFullYear(), date = new Date(y, month, day);
    if (date - today > 36 * 3600 * 1000) date = new Date(y - 1, month, day);
    return { date: isoDate(date), scores: scores, total: total };
  }

  function weighted(scores) {
    return scores.reduce(function (a, s, i) { return a + s * G.MULTIPLIERS[i]; }, 0);
  }

  // ── The day's five places, from maptap.gg (js/maptap.js) ──
  var Engine = window.TTMEngine, MapTap = window.TTMMapTap;
  var tried = {}, opts = {}, backfilling = false;
  function entryFor(date) { return Store.state.real.filter(function (e) { return e.date === date; })[0]; }
  function short(n) { return n.split(',')[0]; }

  // Look up a logged day's places once per visit; quietly gives up if
  // maptap.gg is unreachable or the day isn't there.
  function findPlaces(date, announce) {
    var e = entryFor(date);
    if (!e || e.places || e.noPlaces || tried[date] || date > isoDate(new Date())) return Promise.resolve();
    tried[date] = true;
    return MapTap.fetchDay(date).then(function (places) {
      var cur = entryFor(date);
      if (!cur || cur.places) return;
      if (!places) {
        if (places === null) Store.setRealPlaces(date, null);
        if (announce) msg($('#log-msg').textContent + ' Couldn\'t find that day\'s places on maptap.gg.', true);
        return;
      }
      Store.setRealPlaces(date, places);
      Engine.addRealPlaces();
      var queued = Engine.queueRealMisses(cur);
      if (announce) msg($('#log-msg').textContent + ' Places: ' + places.map(function (p) { return short(p.n); }).join(', ') + '.' +
        (queued ? ' ' + queued + ' added to your review queue.' : ''), true);
      if (!$('#log').hidden) render();
    });
  }

  function render() {
    var real = Store.state.real.slice().reverse();
    var last7 = Store.state.real.slice(-7);
    var avg7 = last7.length ? Math.round(Store.mean(last7.map(function (e) { return e.total; }))) : null;
    var hits = Store.state.real.filter(function (e) { return e.total >= 950; }).length;
    var sumHtml = real.length ?
      '<div class="mini-kpis"><div><b>' + (avg7 ?? '–') + '</b><span>avg, last ' + last7.length + '</span></div>' +
      '<div><b>' + hits + '/' + real.length + '</b><span>days at 950+</span></div>' +
      '<div><b>' + Math.max.apply(null, real.map(function (e) { return e.total; })) + '</b><span>best</span></div></div>' : '';
    var esc = window.TTMGame.esc;
    var rows = real.slice(0, 60).map(function (e) {
      var sc = e.scores ? e.scores.map(function (s, i) { return '<span class="sc ' + window.TTMGame.scoreClass(s) + '">' + s + '</span>' + (G.MULTIPLIERS[i] > 1 ? '<sub>×' + G.MULTIPLIERS[i] + '</sub>' : ''); }).join(' ') : '<span class="muted">total only</span>';
      var pl = e.places ? '<tr class="places-row"><td colspan="4"><ol class="log-places">' + e.places.map(function (p, i) {
        var s = e.scores ? e.scores[i] : null;
        return '<li title="' + esc(p.n) + '"><span class="rn">R' + (i + 1) + '</span> ' + esc(short(p.n)) + (s !== null ? ' <span class="sc ' + window.TTMGame.scoreClass(s) + '">' + s + '</span>' : '') + '</li>';
      }).join('') + '</ol><button class="btn practise" data-date="' + e.date + '">Practise these</button></td></tr>' : '';
      return '<tr' + (pl ? ' class="has-places"' : '') + '><td>' + e.date + '</td><td>' + sc + '</td><td class="n"><b class="' + (e.total >= 950 ? 'good' : '') + '">' + e.total + '</b></td>' +
        '<td><button class="icon-btn del" data-date="' + e.date + '" title="Delete" aria-label="Delete ' + e.date + '">✕</button></td></tr>' + pl;
    }).join('');
    $('#log-list').innerHTML = sumHtml + (rows ? '<table class="log-table"><thead><tr><th>Date</th><th>Rounds</th><th class="n">Total</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' :
      '<p class="muted">No real scores yet. After today\'s MapTap, tap Share → Copy, then paste it above.</p>');
    Array.prototype.forEach.call(document.querySelectorAll('#log-list .del'), function (b) {
      b.onclick = function () { if (confirm('Delete the score for ' + b.dataset.date + '?')) { Store.removeReal(b.dataset.date); render(); } };
    });
    Array.prototype.forEach.call(document.querySelectorAll('#log-list .practise'), function (b) {
      b.onclick = function () {
        var e = entryFor(b.dataset.date);
        if (e && opts.onPractice) opts.onPractice(Engine.realPlaces(e).map(function (p) { return p.id; }));
      };
    });
    // Fill in places for days logged before this existed, or while offline:
    // one request at a time, newest first; each day is stored once found.
    if (!backfilling) {
      backfilling = true;
      real.slice(0, 60).reduce(function (chain, e) {
        return chain.then(function () { return findPlaces(e.date, false); });
      }, Promise.resolve()).then(function () { backfilling = false; });
    }
  }

  function msg(text, ok) {
    var m = $('#log-msg');
    m.textContent = text;
    m.className = 'form-msg ' + (ok ? 'ok' : 'err');
  }

  function init(o) {
    opts = o || {};
    $('#log-date').value = isoDate(new Date());
    $('#log-paste-btn').onclick = function () {
      try {
        var r = parseShare($('#log-text').value);
        Store.addReal(r);
        var note = r.scores && weighted(r.scores) !== r.total ? ' (round scores didn\'t add up to the total, so the total was kept as shared)' : '';
        msg('Saved ' + r.date + ': ' + r.total + note + '.', true);
        $('#log-text').value = '';
        findPlaces(r.date, true);
        render();
      } catch (e) { msg(e.message, false); }
    };
    $('#log-manual-btn').onclick = function () {
      var date = $('#log-date').value, total = parseInt($('#log-total').value, 10);
      var rs = Array.prototype.map.call(document.querySelectorAll('.log-round'), function (i) { return i.value === '' ? null : parseInt(i.value, 10); });
      var scores = rs.every(function (x) { return x !== null && x >= 0 && x <= 100; }) ? rs : null;
      if (isNaN(total) && scores) total = weighted(scores);
      if (!date || isNaN(total)) return msg('Enter a date and a total (or all five round scores).', false);
      if (total < -1000 || total > 1000) return msg('Total must be between -1000 and 1000.', false);
      Store.addReal({ date: date, scores: scores, total: total });
      msg('Saved ' + date + ': ' + total + '.', true);
      $('#log-total').value = '';
      document.querySelectorAll('.log-round').forEach(function (i) { i.value = ''; });
      findPlaces(date, true);
      render();
    };
  }

  window.TTMLog = { init: init, render: render, parseShare: parseShare };
})();
