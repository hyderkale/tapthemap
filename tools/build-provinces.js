#!/usr/bin/env node
/*
 * Builds data/provinces.js: what the Provinces tab shows about each province or
 * state in data/regions.js (run build-regions.js first):
 *   l   – [lng, lat] a point well inside it, for its label (mapshaper -points inner)
 *   a   – area in km²
 *   cap – its capital, { n, la, lo }, from Natural Earth populated places
 *   nb  – the provinces it borders, in the same country
 *   ci  – up to four well-known cities in it, from data/places.js
 *
 *   node tools/build-provinces.js [path-to-ne_10m_populated_places_simple.geojson]
 *
 * Output: window.TTM_PROVINCES = { "BR|Mato Grosso": {...}, ... }
 */
'use strict';
const fs = require('fs');
const path = require('path');
const mapshaper = require('mapshaper');
const topojson = require('topojson-client');
const G = require('../js/geo.js');

const ROOT = path.join(__dirname, '..');
const SRC = process.argv[2] || path.join(__dirname, 'ne_10m_populated_places_simple.geojson');

function loadWindowVar(file, name) {
  const win = {};
  new Function('window', fs.readFileSync(path.join(ROOT, file), 'utf8'))(win);
  return win[name];
}

const topo = loadWindowVar('data/regions.js', 'TTM_REGIONS');
const places = loadWindowVar('data/places.js', 'TTM_PLACES');
const geoms = topo.objects.r.geometries;
const feats = topojson.feature(topo, topo.objects.r).features;
const key = p => p.c + '|' + p.n;
const loose = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\bst\.?\s*/g, 'saint ').replace(/[^a-z]+/g, '');

// Capitals Natural Earth gets wrong or leaves out: [name, lat, lng].
const CAPITAL_FIX = {
  'RU|Moscow Oblast': ['Krasnogorsk', 55.821, 37.33],
  'RU|Leningrad Oblast': ['Gatchina', 59.576, 30.128],
  'RU|Republic of Khakassia': ['Abakan', 53.721, 91.442],
  'IN|Andhra Pradesh': ['Amaravati', 16.515, 80.518],
  'IN|Ladakh': ['Leh', 34.152, 77.577],
  'IN|Jammu and Kashmir': ['Srinagar', 34.084, 74.797],
  'IN|Dadra and Nagar Haveli and Daman and Diu': ['Daman', 20.397, 72.833],
  'IN|Goa': ['Panaji', 15.49, 73.828],
  'IN|Kerala': ['Thiruvananthapuram', 8.524, 76.937],
  'IN|Odisha': ['Bhubaneswar', 20.296, 85.825],
  'IN|Telangana': ['Hyderabad', 17.385, 78.487],
  'IN|Uttarakhand': ['Dehradun', 30.317, 78.032],
  'IN|Chhattisgarh': ['Raipur', 21.251, 81.63],
  'IN|Jharkhand': ['Ranchi', 23.344, 85.31],
  'IN|Punjab': ['Chandigarh', 30.733, 76.779],
  'IN|Haryana': ['Chandigarh', 30.733, 76.779],
  'IN|Puducherry': ['Puducherry', 11.934, 79.83],
  'CN|Inner Mongolia': ['Hohhot', 40.842, 111.749],
  'CN|Tibet': ['Lhasa', 29.652, 91.172],
  'CN|Xinjiang': ['Ürümqi', 43.825, 87.617],
  'CA|Nunavut': ['Iqaluit', 63.747, -68.517],
  'PK|Gilgit-Baltistan': ['Gilgit', 35.92, 74.308],
  'PK|Azad Kashmir': ['Muzaffarabad', 34.37, 73.471],
  'AR|Río Negro': ['Viedma', -40.813, -62.997],
  'AR|Buenos Aires Province': ['La Plata', -34.921, -57.955],
  'MX|State of Mexico': ['Toluca', 19.283, -99.656],
  'AU|Australian Capital Territory': ['Canberra', -35.281, 149.13],
  // UK nations and Indonesia's island groups: the main city.
  'GB|England': ['London', 51.507, -0.128],
  'GB|Scotland': ['Edinburgh', 55.953, -3.189],
  'GB|Wales': ['Cardiff', 51.481, -3.179],
  'GB|Northern Ireland': ['Belfast', 54.597, -5.93],
  'ID|Sumatra': ['Medan', 3.595, 98.672],
  'ID|Java': ['Jakarta', -6.175, 106.827],
  'ID|Kalimantan': ['Balikpapan', -1.237, 116.853],
  'ID|Sulawesi': ['Makassar', -5.147, 119.432],
  'ID|Maluku': ['Ambon', -3.695, 128.181],
  'ID|Papua': ['Jayapura', -2.533, 140.718],
  'ID|Nusa Tenggara': ['Mataram', -8.583, 116.117],
  'ID|Bali': ['Denpasar', -8.65, 115.216]
};
// Natural Earth's spellings that differ from today's usual English ones.
const CAP_NAME = {
  'St.  Petersburg': 'Saint Petersburg', Shenyeng: 'Shenyang', Xian: "Xi'an", Rostov: 'Rostov-on-Don',
  Archangel: 'Arkhangelsk', Orel: 'Oryol', 'Yoshkar Ola': 'Yoshkar-Ola', 'Khanty Mansiysk': 'Khanty-Mansiysk',
  'Gorno Altaysk': 'Gorno-Altaysk', 'Yuzhno Sakhalinsk': 'Yuzhno-Sakhalinsk', 'Velikiy Novgorod': 'Veliky Novgorod',
  Simla: 'Shimla', 'Dehra Dun': 'Dehradun', 'Petropavlovsk-Kamchatsky': 'Petropavlovsk-Kamchatsky',
  'Naryan Mar': 'Naryan-Mar', Catamarca: 'San Fernando del Valle de Catamarca', Tucumán: 'San Miguel de Tucumán'
};
// Island groups and UK nations have no capital as such: "main city" instead.
const MAIN_CITY = { ID: true, GB: true };

(async function () {
  // 1. Label points: the pole of inaccessibility, so a label sits inside even
  //    a C-shaped province, on its largest part.
  const out = await mapshaper.applyCommands(
    '-i in.json -explode -each "a=this.area" -sort a descending -uniq k -points inner -o out.json format=geojson',
    { 'in.json': { type: 'FeatureCollection', features: feats.map(f => ({ type: 'Feature', properties: { k: key(f.properties) }, geometry: f.geometry })) } });
  const label = {};
  JSON.parse(out['out.json']).features.forEach(f => { label[f.properties.k] = f.geometry.coordinates.map(v => +v.toFixed(3)); });

  // 2. Areas (whole province, all parts).
  const areaOut = await mapshaper.applyCommands('-i in.json -each "a=this.area" -o out.json format=json',
    { 'in.json': { type: 'FeatureCollection', features: feats.map(f => ({ type: 'Feature', properties: { k: key(f.properties) }, geometry: f.geometry })) } });
  const area = {};
  JSON.parse(areaOut['out.json']).forEach(r => { area[r.k] = Math.round(r.a / 1e6); });

  // 3. Neighbours within the country, from shared arcs.
  const nbIdx = topojson.neighbors(geoms);
  const nb = {};
  geoms.forEach((g, i) => {
    nb[key(g.properties)] = nbIdx[i].map(j => geoms[j].properties).filter(p => p.c === g.properties.c).map(p => p.n).sort();
  });

  // 4. Capitals: Natural Earth admin-1 (or national) capitals lying in the province.
  const regions = new G.Regions(feats);
  const ne = JSON.parse(fs.readFileSync(SRC, 'utf8')).features.map(f => ({
    n: f.properties.name, cls: f.properties.featurecla, pop: f.properties.pop_max || 0,
    la: f.geometry.coordinates[1], lo: f.geometry.coordinates[0], iso: f.properties.iso_a2
  }));
  const isCap = c => /^Admin-(1|0) (region )?capital$/.test(c);
  const cap = {};
  const isoList = [...new Set(feats.map(f => f.properties.c))];
  for (const p of ne) {
    if (!isoList.includes(p.iso)) continue;
    if (!isCap(p.cls)) continue;
    const r = regions.at(p.iso, p.la, p.lo, 15);
    if (!r) continue;
    const k = p.iso + '|' + r.n;
    const rank = q => (q.cls.startsWith('Admin-1') ? 2e9 : 1e9) + q.pop;
    if (!cap[k] || rank(p) > rank(cap[k])) cap[k] = p;
  }
  for (const [k, v] of Object.entries(CAPITAL_FIX)) cap[k] = { n: v[0], la: v[1], lo: v[2] };
  for (const k in cap) if (CAP_NAME[cap[k].n]) cap[k] = Object.assign({}, cap[k], { n: CAP_NAME[cap[k].n] });

  // 5. Well-known cities: practice places in the province, most famous first.
  const cities = {};
  for (const p of places) {
    if (p.t !== 'city' && p.t !== 'capital') continue;
    if (!p.cc) continue;
    const r = regions.forPlace(p.cc, p.n, p.la, p.lo);
    if (!r) continue;
    (cities[key({ c: p.cc, n: r.n })] = cities[key({ c: p.cc, n: r.n })] || []).push(p);
  }

  const res = {};
  const missing = [];
  for (const f of feats) {
    const k = key(f.properties);
    const c = cap[k];
    if (!c) missing.push(k);
    const capName = c ? c.n : null;
    const ci = (cities[k] || []).sort((a, b) => (a.t === 'capital' ? -1 : 0) - (b.t === 'capital' ? -1 : 0) || a.d - b.d)
      .map(p => CAP_NAME[p.n.split(',')[0]] || p.n.split(',')[0]).filter(n => !capName || loose(capName).indexOf(loose(n)) < 0).filter((n, i, a) => a.indexOf(n) === i).slice(0, 4);
    res[k] = {
      l: label[k], a: area[k],
      cap: c ? { n: c.n, la: +c.la.toFixed(3), lo: +c.lo.toFixed(3) } : null,
      mc: MAIN_CITY[f.properties.c] ? 1 : undefined,
      nb: nb[k], ci: ci
    };
  }
  if (missing.length) console.log('No capital found:', missing.join(', '));
  const js = '// Generated by tools/build-provinces.js — do not edit by hand.\n' +
    'window.TTM_PROVINCES=' + JSON.stringify(res) + ';\n';
  fs.writeFileSync(path.join(ROOT, 'data', 'provinces.js'), js);
  console.log('data/provinces.js', Object.keys(res).length, 'provinces,', (js.length / 1024).toFixed(0) + ' KB');
})().catch(e => { console.error(e); process.exit(1); });
