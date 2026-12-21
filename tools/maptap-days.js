/*
 * Reads MapTap's past daily games, for the scripts that count what it uses.
 *
 * MapTap serves one public data file per calendar day, named without a year
 * (js/maptap.js has the details). Each is read as text, never run as code.
 * Today and later are refused, so no script here can see a game that hasn't
 * been played. Many files also keep the previous year's game in a comment under
 * the current one; `last` holds that game when it is complete.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const topojson = require('topojson-client');
const G = require('../js/geo.js');
const { fileFor } = require('../js/maptap.js');

const ROOT = path.join(__dirname, '..');
const iso = d => d.toISOString().slice(0, 10);
const isDate = s => /^\d{4}-\d\d-\d\d$/.test(s || '');

function load(file, name) {
  const win = {};
  new Function('window', fs.readFileSync(path.join(ROOT, file), 'utf8'))(win);
  return win[name];
}

// The text of the first `cities = [...]` array, brackets matched outside strings.
function citiesArray(t) {
  const s = t.search(/\bcities\s*=\s*\[/);
  if (s < 0) return null;
  const from = t.indexOf('[', s);
  let depth = 0, q = null;
  for (let i = from; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '\\') i++;
      else if (c === q || (c === '\n' && q !== '`')) q = null;
    } else if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '/' && t[i + 1] === '/') { i = t.indexOf('\n', i); if (i < 0) break; }
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { if (--depth === 0) return t.slice(from, i + 1); }
  }
  return null;
}

function fivePlaces(block) {
  if (!block) return null;
  // Keys at the start of a line, so nothing inside a story's text can match.
  const all = (re, f) => Array.from(block.matchAll(re), f);
  const n = all(/^\s*["']?name["']?\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/gm, m => m[2].replace(/\\(.)/g, '$1').trim());
  const la = all(/^\s*["']?lat["']?\s*:\s*["']?(-?[\d.]+)/gm, m => +m[1]);
  const lo = all(/^\s*["']?lng["']?\s*:\s*["']?(-?[\d.]+)/gm, m => +m[1]);
  return n.length === 5 && la.length === 5 && lo.length === 5 ? n.map((x, i) => ({ n: x, la: la[i], lo: lo[i] })) : null;
}

function parseFile(text) {
  const live = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const at = text.search(/^\s*cities\s*=\s*\[/m);
  const below = at < 0 ? '' : text.slice(at + 10).split('\n').map(l => l.replace(/^\s*(\/\/\s?)+/, '')).join('\n');
  const k = below.search(/^\s*cities\s*=\s*\[/m);
  return { p: fivePlaces(citiesArray(live)), last: k < 0 ? null : fivePlaces(citiesArray(below.slice(k))) };
}

// -> [{ date, p: [{n, la, lo} x 5], last }], oldest first
async function loadDays(from, to, cacheArg) {
  if (!isDate(from) || !isDate(to)) throw new Error('FROM and TO must be dates like 2026-01-31');
  if (to >= iso(new Date())) throw new Error('TO must be before today (UTC): no peeking at unplayed games.');
  if (Date.parse(to) - Date.parse(from) > 364 * 864e5) throw new Error('MapTap keeps one file per calendar day, so a year at most.');
  const cache = cacheArg || path.join(os.tmpdir(), 'maptap-days');
  fs.mkdirSync(cache, { recursive: true });
  const out = [], odd = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) {
    const date = iso(new Date(t)), file = path.join(cache, date + '.js');
    if (!fs.existsSync(file)) {
      const r = await fetch(fileFor(date));
      if (!r.ok) { odd.push(date + ' (HTTP ' + r.status + ')'); continue; }
      fs.writeFileSync(file, await r.text());
      await new Promise(res => setTimeout(res, 150));
    }
    const d = parseFile(fs.readFileSync(file, 'utf8'));
    if (d.p) out.push({ date, p: d.p, last: d.last }); else odd.push(date);
  }
  if (odd.length) console.log('Skipped (not five places):', odd.join(', '));
  return out;
}

// ── Which country a MapTap place is in ───────────────────────────────
const C = load('data/countries.js', 'TTM_COUNTRIES');
const world = load('data/countries.js', 'TTM_TOPO');
const countries = new G.CountryIndex(topojson.feature(world, world.objects.countries).features, f => f.id);
const BY_NAME = { England: 'GB', Scotland: 'GB', Wales: 'GB', 'Northern Ireland': 'GB', UK: 'GB', USA: 'US' };
load('data/regions.js', 'TTM_REGIONS').objects.r.geometries.forEach(g => { if (/^(US|CA|AU)$/.test(g.properties.c)) BY_NAME[g.properties.n] = g.properties.c; });
Object.keys(C.iso).forEach(k => { BY_NAME[C.iso[k].n] = k; });
// Territories MapTap may name by their country ("Apra Harbor, Guam, United States").
const TERRITORIES = new Set(('AS GU MP PR UM VI AI BM IO KY FK GI MS PN SH TC VG GG JE IM GF PF NC PM WF GP MQ RE YT ' +
  'BL MF AW CW SX BQ GL FO AX SJ CK NU TK NF CX CC').split(' '));
function countryOf(p) {
  // The country (or US state...) the name ends with wins (MapTap names Crimea as Ukraine, and a
  // border town's point can fall just over the line), else the one it's in or near.
  const tail = p.n.split(',').pop().trim();
  const named = p.n.includes(',') && tail !== 'Georgia' ? BY_NAME[tail] : null;
  const hit = countries.lookupNear(p.la, p.lo, 25);
  const at = (hit && C.poly[hit.id] && C.poly[hit.id].i) || null;
  return named && !TERRITORIES.has(at) ? named : at;
}

module.exports = { ROOT, C, TERRITORIES, load, loadDays, parseFile, countryOf };
