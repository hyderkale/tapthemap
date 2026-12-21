#!/usr/bin/env node
/*
 * Builds the static data files the site loads:
 *   data/countries.js  – country polygons (Natural Earth 1:50m via world-atlas) + country/region table
 *   data/places.js     – practice places: curated list + Natural Earth populated places
 *   js/vendor/*        – globe.gl, topojson-client and earcut browser bundles
 *   assets/earth-base.js – the globe texture (assets/earth-base.jpg, made by
 *                        tools/build-base.py) as a data URL, used only when
 *                        index.html is opened from file:// (browsers refuse
 *                        file:// images as WebGL textures)
 *
 * Usage:
 *   npm install
 *   curl -L -o tools/ne_10m_populated_places_simple.geojson \
 *     https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_10m_populated_places_simple.geojson
 *   node tools/build-data.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../js/geo.js');
const topojson = require('topojson-client');
const topo = require('world-atlas/countries-50m.json');
const wc = require('world-countries');
const curated = require('./curated.js');

const ROOT = path.join(__dirname, '..');
const PP_PATH = process.argv[2] || path.join(__dirname, 'ne_10m_populated_places_simple.geojson');

// ── Country table ────────────────────────────────────────────────────
const isoInfo = {};      // ISO2 -> { n: name, r: base region }
const ccn3ToIso = {};
const a3ToIso = {};
for (const c of wc) {
  const r = G.baseRegionFromSub(c.subregion, c.region, c.cca2);
  isoInfo[c.cca2] = { n: c.name.common, r: r };
  if (c.ccn3) ccn3ToIso[c.ccn3] = c.cca2;
  a3ToIso[c.cca3] = c.cca2;
}
// Friendlier names for a few long official-ish ones.
const NAME_FIX = { CD: 'DR Congo', CG: 'Republic of the Congo', CF: 'Central African Republic', KP: 'North Korea', KR: 'South Korea', CZ: 'Czechia', MK: 'North Macedonia', VA: 'Vatican City', FM: 'Micronesia', UM: 'US Minor Outlying Islands', SH: 'Saint Helena', SJ: 'Svalbard' };
for (const k in NAME_FIX) if (isoInfo[k]) isoInfo[k].n = NAME_FIX[k];
for (const k in isoInfo) if (!isoInfo[k].r) console.warn('No region for', k, isoInfo[k].n);
Object.assign(a3ToIso, { SOL: 'SO', PSX: 'PS', CYN: 'CY', KOS: 'XK', SAH: 'EH', ALD: 'AX', SDS: 'SS' });
if (!isoInfo.XK) isoInfo.XK = { n: 'Kosovo', r: 'EUR' };

// Polygon ids: ISO numeric where present, otherwise a name key.
const NAMED_POLY = {
  'Somaliland': { i: 'SO', n: 'Somaliland' },
  'Kosovo': { i: 'XK', n: 'Kosovo' },
  'N. Cyprus': { i: 'CY', n: 'Northern Cyprus' },
  'Indian Ocean Ter.': { i: 'AU', n: 'Australian Indian Ocean Territories' },
  'Siachen Glacier': { i: 'IN', n: 'Siachen Glacier' }
};
const polyMeta = {};
const geoms = topo.objects.countries.geometries;
for (const g of geoms) {
  if (!g.id) {
    g.id = 'X-' + g.properties.name.replace(/[^A-Za-z]/g, '');
    const m = NAMED_POLY[g.properties.name];
    polyMeta[g.id] = m || { i: null, n: g.properties.name };
  } else {
    const iso = ccn3ToIso[g.id];
    polyMeta[g.id] = { i: iso || null, n: iso ? isoInfo[iso].n : g.properties.name };
  }
}
const features = topojson.feature(topo, topo.objects.countries).features;
const index = new G.CountryIndex(features, f => f.id);

function regionFor(iso, lat, lng) {
  const base = isoInfo[iso] ? isoInfo[iso].r : null;
  return G.regionAt(iso, base, lat, lng);
}
// Continent of a point as the scoring sees it: polygon country first, own territory second.
function continentAt(polyId, iso, lat, lng) {
  const pIso = polyId && polyMeta[polyId] ? polyMeta[polyId].i : null;
  const r = regionFor(pIso || iso, lat, lng);
  return G.continentOf(r);
}

// ── Helpers ──────────────────────────────────────────────────────────
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
function fmtPop(p) {
  if (!p || p < 1000) return null;
  if (p >= 1e6) return (p / 1e6).toFixed(p >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
  return Math.round(p / 1000) + 'k';
}

const places = [];
const ids = new Set();
function addPlace(p) {
  let id = p.id, k = 2;
  while (ids.has(id)) id = p.id + '_' + (k++);
  p.id = id; ids.add(id);
  const hit = index.lookupNear(p.la, p.lo, 25);
  p.pc = hit ? hit.id : null;
  p.pk = continentAt(p.pc, p.cc, p.la, p.lo);
  places.push(p);
}

// ── Curated ──────────────────────────────────────────────────────────
for (const row of curated) {
  const [name, iso, lat, lng, type, diff, fact, regionOverride] = row;
  if (!isoInfo[iso]) throw new Error('Unknown ISO ' + iso + ' for ' + name);
  const r = regionOverride || regionFor(iso, lat, lng);
  if (!G.REGIONS[r]) throw new Error('Bad region ' + r + ' for ' + name);
  const isTown = type === 'city' || type === 'capital';
  addPlace({
    id: slug(name), n: name, cc: iso, cn: isoInfo[iso].n, la: +lat.toFixed(4), lo: +lng.toFixed(4),
    t: type, d: diff, r: r, f: fact, a: isTown && diff <= 3 ? 1 : 0, src: 'c'
  });
}
const curatedTowns = places.filter(p => p.t === 'city' || p.t === 'capital');

// ── Natural Earth populated places ───────────────────────────────────
const ne = JSON.parse(fs.readFileSync(PP_PATH, 'utf8')).features.map(f => f.properties);
const FOCUS = new Set(['PAC', 'CAS', 'SAS', 'WAF', 'CAF', 'EAF', 'SAF']);
const MAX_RANK = r => FOCUS.has(r) ? 7 : (['SEA', 'EAS', 'MEA', 'NAF', 'ANZ', 'SIB', 'CAM', 'SAM'].includes(r) ? 4 : 3);
const STATE_STYLE = new Set(['US', 'CA', 'AU']);
// Natural Earth's "Admin-0 capital alt" mixes official capitals, seats of government and
// former capitals; label each correctly (unlisted ones are skipped).
const ALT_CAPITALS = {
  'The Hague': ['city', 'Seat of the Dutch government (Amsterdam is the capital).'],
  'Sri Jayawardenepura Kotte': ['capital', 'Legislative capital of Sri Lanka, beside Colombo.'],
  'Baguio': ['city', 'Summer capital of the Philippines, in the Luzon highlands.'],
  'Dodoma': ['capital', 'Official capital of Tanzania (Dar es Salaam is the largest city).'],
  'Putrajaya': ['city', 'Malaysia\'s planned administrative centre south of Kuala Lumpur.'],
  'Kyoto': ['city', 'Japan\'s imperial capital for over 1,000 years.'],
  'Porto-Novo': ['capital', 'Official capital of Benin (Cotonou is the seat of government).'],
  'Valparaíso': ['city', 'Port city and seat of Chile\'s National Congress.'],
  'Tel Aviv': ['city', 'Israel\'s economic and tech hub on the Mediterranean.'],
  'Lagos': ['city', 'Nigeria\'s largest city and capital until 1991.']
};
const SKIP_CLASS = new Set(['Scientific station', 'Meteorological Station', 'Historic place']);

const candidates = [];
for (const p of ne) {
  p.name = String(p.name).replace(/\s+/g, " ").trim();
  if (SKIP_CLASS.has(p.featurecla)) continue;
  let iso = (p.iso_a2 && p.iso_a2 !== '-99' && isoInfo[p.iso_a2]) ? p.iso_a2 : a3ToIso[p.adm0_a3];
  if (!iso || !isoInfo[iso]) { continue; }
  const lat = p.latitude, lng = p.longitude;
  const r = regionFor(iso, lat, lng);
  if (!r) continue;
  const isCap = /^Admin-0 capital/.test(p.featurecla);
  const isTerr = p.featurecla === 'Admin-0 region capital';
  const alt = p.featurecla === 'Admin-0 capital alt' ? ALT_CAPITALS[p.name] : null;
  if (p.featurecla === 'Admin-0 capital alt' && !alt) continue;
  const rank = p.scalerank;
  if (!(isCap || isTerr || rank <= MAX_RANK(r))) continue;
  // Focus regions: rank 7 only if it is a provincial capital or has a real population.
  if (!isCap && !isTerr && rank === 7 && !(p.featurecla === 'Admin-1 capital' || p.pop_max >= 150000)) continue;
  candidates.push({ p, iso, r, isCap: alt ? alt[0] === 'capital' : isCap, isTerr, rank, lat, lng, altFact: alt && alt[1] });
}
// Drop near-duplicates (same name within 30 km), keeping the most prominent.
candidates.sort((a, b) => a.rank - b.rank || b.p.pop_max - a.p.pop_max);
const kept = [];
for (const c of candidates) {
  const nn = norm(c.p.name);
  const dupNE = kept.some(k => norm(k.p.name) === nn && G.distanceKm(k.lat, k.lng, c.lat, c.lng) < 30);
  const dupCur = curatedTowns.some(t => G.distanceKm(t.la, t.lo, c.lat, c.lng) < 12 &&
    (norm(t.n).startsWith(nn.slice(0, 4)) || nn.startsWith(norm(t.n).slice(0, 4))));
  if (!dupNE && !dupCur) kept.push(c);
}
// Disambiguate same-named cities within a country by adding the province.
const nameCount = {};
for (const c of kept) { const k = c.iso + ':' + norm(c.p.name); nameCount[k] = (nameCount[k] || 0) + 1; }

for (const c of kept) {
  const { p, iso, r, isCap, isTerr, rank } = c;
  const cn = isoInfo[iso].n;
  const pop = p.pop_max;
  let d;
  if (isCap) d = (pop >= 3e6 || rank <= 1) ? 1 : pop >= 5e5 ? 2 : pop >= 1e5 ? 3 : 4;
  else if (isTerr) d = 4;
  else d = rank <= 1 ? 1 : rank === 2 ? 2 : rank <= 4 ? 3 : rank <= 6 ? 4 : 5;
  if (!isCap && pop > 5e6 && d > 1) d--;
  const adm1 = p.adm1name && norm(p.adm1name) !== norm(p.name) ? p.adm1name : null;
  const dupName = nameCount[iso + ':' + norm(p.name)] > 1;
  let n;
  const CITY_STATES = new Set(['SG', 'MC', 'VA', 'SM', 'HK', 'MO']);
  if (norm(p.name) === norm(cn)) n = CITY_STATES.has(iso) ? p.name : `${p.name} City, ${cn}`;
  else if (STATE_STYLE.has(iso) && adm1) n = p.name.includes(",") ? p.name : `${p.name}, ${adm1}`;
  else if (dupName && adm1) n = `${p.name}, ${adm1}, ${cn}`;
  else n = `${p.name}, ${cn}`;
  const facts = [];
  if (c.altFact) facts.push(c.altFact);
  else if (isCap) facts.push(`Capital of ${cn}.`);
  else if (isTerr) facts.push(`Main town of ${cn}.`);
  else if (adm1 && !STATE_STYLE.has(iso)) facts.push(`In ${adm1}.`);
  const fp = fmtPop(pop);
  if (fp) facts.push(`Pop. ~${fp}.`);
  addPlace({
    id: slug(p.name) + '_' + iso.toLowerCase(), n, cc: iso, cn, la: +c.lat.toFixed(4), lo: +c.lng.toFixed(4),
    t: isCap ? 'capital' : 'city', d, r, f: facts.join(' '),
    a: (isCap || rank <= 3 || pop >= 1e6) ? 1 : 0, src: 'n'
  });
}

// ── Output ───────────────────────────────────────────────────────────
const out = places.map(p => {
  const o = { id: p.id, n: p.n, cc: p.cc, la: p.la, lo: p.lo, t: p.t, d: p.d, r: p.r, f: p.f, pc: p.pc, pk: p.pk };
  if (p.a) o.a = 1;
  return o;
});
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'data/places.js'),
  '// Generated by tools/build-data.js — do not edit by hand.\nwindow.TTM_PLACES=' + JSON.stringify(out) + ';\n');
const isoOut = {};
for (const k in isoInfo) isoOut[k] = isoInfo[k];
fs.writeFileSync(path.join(ROOT, 'data/countries.js'),
  '// Generated by tools/build-data.js from world-atlas (Natural Earth 1:50m) and world-countries.\n' +
  'window.TTM_COUNTRIES=' + JSON.stringify({ iso: isoOut, poly: polyMeta }) + ';\n' +
  'window.TTM_TOPO=' + JSON.stringify(topo) + ';\n');

// Fixes to globe.gl 2.46.2's map-tile engine. Above level 7 it works out which
// tiles are in view from a longitude range but clamps that range at ±180°, so
// tiles across the date line never load (Fiji, Tonga, Kiribati, Tuvalu go
// blurry there when zoomed in): let the range run past ±180° and wrap the tile
// column instead. And it never retries a tile that failed. Each patch must
// match exactly once.
function patchGlobe(src) {
  const patches = [
    // longitude -> tile column: no clamping
    ['s=Math.max(0,Math.min(i-1,Math.floor((n+180)*i/360)))', 's=Math.floor((n+180)*i/360)'],
    // tile list: allow columns past the last one...
    ['A=Math.min(o-1,c)', 'A=c'],
    // ...and wrap them (position stays continuous, the URL uses the real column)
    ['a.push({x:d,y:p,lng:_,lat:v,latLen:y})', 'a.push({x:(d%o+o)%o,y:p,lng:_,lat:v,latLen:y})'],
    // tile cache key: by real column
    ['var b="".concat(v,"_").concat(y);', 'var b="".concat((v%(1<<e.level)+(1<<e.level))%(1<<e.level),"_").concat(y);'],
    // a tile that fails to load (network blip, server busy) is retried on a
    // later camera move, at most every 3 s, instead of staying blurry
    ['e.add(r)),t.loading=!1}))', 'e.add(r)),t.loading=!1},void 0,function(){t.loading=!1,t.failedAt=Date.now()}))'],
    ['t.filter(function(e){return!e.obj})', 't.filter(function(e){return!e.obj||!e.obj.material.map})'],
    ['t.loading||(t.loading=!0,(new io).load(', 't.loading||Date.now()-(t.failedAt||0)<3e3||(t.loading=!0,(new io).load('],
  ];
  for (const [a, b] of patches) {
    if (src.split(a).length !== 2) throw new Error('globe.gl patch target not found once: ' + a);
    src = src.replace(a, () => b);
  }
  return src;
}

// Vendor browser bundles.
fs.mkdirSync(path.join(ROOT, 'js/vendor'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'js/vendor/globe.gl.min.js'),
  patchGlobe(fs.readFileSync(path.join(ROOT, 'node_modules/globe.gl/dist/globe.gl.min.js'), 'utf8')));
fs.copyFileSync(path.join(ROOT, 'node_modules/topojson-client/dist/topojson-client.min.js'), path.join(ROOT, 'js/vendor/topojson-client.min.js'));
fs.copyFileSync(path.join(ROOT, 'node_modules/earcut/dist/earcut.min.js'), path.join(ROOT, 'js/vendor/earcut.min.js'));
fs.writeFileSync(path.join(ROOT, 'assets/earth-base.js'),
  '// Generated by tools/build-data.js from earth-base.jpg. Loaded only on file://.\n' +
  'window.TTM_TEXTURE_DATA = "data:image/jpeg;base64,' +
  fs.readFileSync(path.join(ROOT, 'assets/earth-base.jpg')).toString('base64') + '";\n');

// ── Report ───────────────────────────────────────────────────────────
const by = (k) => { const m = {}; out.forEach(p => m[p[k]] = (m[p[k]] || 0) + 1); return m; };
console.log('Places:', out.length, '(curated', places.filter(p => p.src === 'c').length + ')');
console.log('By region:', by('r'));
console.log('By type:', by('t'));
console.log('By difficulty:', by('d'));
console.log('No polygon country:', out.filter(p => !p.pc).length);
