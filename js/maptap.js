/*
 * Looks up the five places of a MapTap daily game you have logged.
 *
 * MapTap publishes each day's game as a small data file named after the date
 * (e.g. data/this_day_in_history/December13.js) and serves it to any site
 * (Access-Control-Allow-Origin: *). We read it as text and pull out the five
 * round places' names and coordinates; the file is never run as code.
 *
 * Only ever called for a date you have logged a score for, so it can't show a
 * game you haven't played. The file name has no year, so the entry ids (which
 * start with YYYY-MM-DD) must match the date, or nothing is used.
 */
(function (root) {
  'use strict';
  var BASE = 'https://maptap.gg/data/this_day_in_history/';
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  function fileFor(date) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!m) return null;
    return BASE + MONTHS[+m[2] - 1] + (+m[3]) + '.js';
  }

  function str(seg, key) {
    var m = new RegExp('["\']?\\b' + key + '\\b["\']?\\s*:\\s*(["\'`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1').exec(seg);
    return m ? m[2].replace(/\\(.)/g, '$1') : null;
  }
  function num(seg, key) {
    var m = new RegExp('["\']?\\b' + key + '\\b["\']?\\s*:\\s*(-?\\d+(?:\\.\\d+)?)').exec(seg);
    return m ? parseFloat(m[1]) : null;
  }

  // Text of a day's file -> [{ n, la, lo } x 5], or null if it isn't that
  // date's game or doesn't look as expected.
  function parseDay(text, date) {
    text = String(text);
    var start = text.search(/\bcities\s*=\s*\[/);
    if (start < 0) return null;
    var rest = text.slice(start + 1);
    var end = rest.search(/\n\s*[A-Za-z_$][\w$]*\s*=\s*[\[{"'`\d]/);   // next top-level assignment
    var block = end < 0 ? rest : rest.slice(0, end);
    // Each round entry starts with its id ("YYYY-MM-DD-slug").
    var parts = block.split(/["']?\bid\b["']?\s*:\s*(?=["'`])/).slice(1);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var id = str('id:' + parts[i], 'id');
      var seg = parts[i];
      var n = str(seg, 'name'), la = num(seg, 'lat'), lo = num(seg, 'lng');
      if (!id || id.slice(0, 10) !== date) return null;
      if (!n || la === null || lo === null || Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
      out.push({ n: n, la: la, lo: lo });
    }
    return out.length === 5 ? out : null;
  }

  // -> places, null (MapTap has no usable file for that date), or undefined
  // (couldn't reach maptap.gg: worth trying again later).
  function fetchDay(date) {
    var url = fileFor(date);
    if (!url || typeof fetch !== 'function') return Promise.resolve(undefined);
    return fetch(url, { cache: 'no-cache', credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then(function (r) { return r.ok ? r.text() : r.status === 404 ? '' : undefined; })
      .then(function (t) { return t === undefined ? undefined : t ? parseDay(t, date) : null; })
      .catch(function () { return undefined; });
  }

  var api = { parseDay: parseDay, fetchDay: fetchDay, fileFor: fileFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TTMMapTap = api;
})(typeof window !== 'undefined' ? window : this);
