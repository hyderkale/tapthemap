#!/usr/bin/env node
/*
 * Builds data/regions.js: province / state outlines for the countries where
 * MapTap outlines the province on the answer reveal (USA, Canada, Mexico,
 * Brazil, Argentina, UK nations, Russia, India, China, Indonesia, Australia,
 * Pakistan).
 *
 * Source: Natural Earth 1:10m admin-1 states and provinces (public domain).
 *   curl -L -o tools/ne_10m_admin_1_states_provinces.geojson \
 *     https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
 *   node tools/build-regions.js [path-to-geojson]
 *
 * Output: window.TTM_REGIONS, a TopoJSON topology with one object, `r`, whose
 * features carry { c: ISO2 country code, n: English name }.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const mapshaper = require('mapshaper');

const ROOT = path.join(__dirname, '..');
const SRC = process.argv[2] || path.join(__dirname, 'ne_10m_admin_1_states_provinces.geojson');

const COUNTRIES = ['US', 'CA', 'MX', 'BR', 'AR', 'GB', 'RU', 'IN', 'CN', 'ID', 'AU', 'PK'];

// Indonesia is outlined by island group, as MapTap names it ("Surabaya, Java,
// Indonesia"), not by its 38 provinces.
const ID_GROUP = {
  Aceh: 'Sumatra', 'Sumatera Utara': 'Sumatra', 'Sumatera Barat': 'Sumatra', Riau: 'Sumatra',
  'Kepulauan Riau': 'Sumatra', Jambi: 'Sumatra', Bengkulu: 'Sumatra', 'Sumatera Selatan': 'Sumatra',
  'Bangka-Belitung': 'Sumatra', Lampung: 'Sumatra',
  Banten: 'Java', 'Jakarta Raya': 'Java', 'Jawa Barat': 'Java', 'Jawa Tengah': 'Java', Yogyakarta: 'Java', 'Jawa Timur': 'Java',
  Bali: 'Bali',
  'Nusa Tenggara Barat': 'Nusa Tenggara', 'Nusa Tenggara Timur': 'Nusa Tenggara',
  'Kalimantan Barat': 'Kalimantan', 'Kalimantan Tengah': 'Kalimantan', 'Kalimantan Selatan': 'Kalimantan',
  'Kalimantan Timur': 'Kalimantan', 'Kalimantan Utara': 'Kalimantan',
  'Sulawesi Utara': 'Sulawesi', Gorontalo: 'Sulawesi', 'Sulawesi Tengah': 'Sulawesi', 'Sulawesi Barat': 'Sulawesi',
  'Sulawesi Selatan': 'Sulawesi', 'Sulawesi Tenggara': 'Sulawesi',
  Maluku: 'Maluku', 'Maluku Utara': 'Maluku',
  Papua: 'Papua', 'Papua Barat': 'Papua'
};

// Russian federal subjects: Natural Earth's English names, with the usual
// "Oblast" / "Krai" / "Okrug" wording and a few corrections.
const RU_FIX = {
  Altay: 'Altai Krai', 'Gorno-Altay': 'Altai Republic', Chita: 'Zabaykalsky Krai', Yevrey: 'Jewish Autonomous Oblast',
  Moskovskaya: 'Moscow Oblast', Moskva: 'Moscow', 'City of St. Petersburg': 'Saint Petersburg', Sevastopol: 'Sevastopol',
  Crimea: 'Crimea', 'Kabardin-Balkar': 'Kabardino-Balkaria', 'Sakha (Yakutia)': 'Sakha (Yakutia)'
};
const NAME_FIX = {
  MX: { México: 'State of Mexico', 'Distrito Federal': 'Mexico City' },
  BR: { 'Distrito Federal': 'Federal District' },
  AR: { 'Buenos Aires': 'Buenos Aires Province', 'Ciudad de Buenos Aires': 'Buenos Aires City' },
  CA: { Québec: 'Quebec' },
  // Pakistan as MapTap names it since Dec 2026 ("Lahore, Punjab, Pakistan"): English
  // names, the former tribal areas merged into Khyber Pakhtunkhwa (2018), and the
  // capital territory as plain "Islamabad". Its Punjab shares a name with India's;
  // every lookup is per country, so the two never meet.
  PK: { 'F.A.T.A.': 'Khyber Pakhtunkhwa', 'F.C.T.': 'Islamabad' }
};

function displayName(p) {
  const c = p.iso_a2, name = p.name;
  if (c === 'GB') return p.geonunit;                       // England, Scotland, Wales, Northern Ireland
  if (c === 'ID') return ID_GROUP[name] || null;
  if (NAME_FIX[c] && NAME_FIX[c][name]) return NAME_FIX[c][name];
  if (c === 'RU') {
    if (RU_FIX[name]) return RU_FIX[name];
    const en = p.name_en || name;
    if (p.type_en === 'Region' && !/Krai$/.test(en)) return en + ' Oblast';
    return en;
  }
  if (c === 'CN' || c === 'IN' || c === 'PK') return p.name_en || name;
  return name;                                             // US, CA, MX, BR, AR, AU keep local spelling
}

const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const feats = [];
const dropped = [];
for (const f of src.features) {
  const p = f.properties;
  if (!COUNTRIES.includes(p.iso_a2)) continue;
  const n = p.name ? displayName(p) : null;
  if (!n || p.name === 'Paracel Islands') { dropped.push(p.iso_a2 + ':' + (p.name || p.adm1_code)); continue; }
  feats.push({ type: 'Feature', properties: { c: p.iso_a2, n: n, k: p.iso_a2 + '|' + n }, geometry: f.geometry });
}
console.log('Dropped (unnamed or disputed specks):', dropped.join(', '));

const G = require('../js/geo.js');

// Douglas–Peucker on one ring (degrees), keeping at least 4 points.
function dp(ring, tol) {
  const keep = new Array(ring.length).fill(false);
  keep[0] = keep[ring.length - 1] = true;
  (function walk(a, b) {
    let best = -1, bi = -1;
    const [x1, y1] = ring[a], [x2, y2] = ring[b];
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * ring[i][0] - dx * ring[i][1] + x2 * y1 - y2 * x1) / len;
      if (d > best) { best = d; bi = i; }
    }
    if (bi > 0 && best > tol) { keep[bi] = true; walk(a, bi); walk(bi, b); }
  })(0, ring.length - 1);
  let out = ring.filter((_, i) => keep[i]);
  if (out.length < 5) out = ring.filter((_, i) => i % Math.max(1, Math.floor(ring.length / 5)) === 0 || i === ring.length - 1);
  return out;
}
// Rough ring area in km² (equirectangular, fine for islands).
function areaKm2(ring) {
  let s = 0;
  const k = Math.cos(ring[0][1] * Math.PI / 180) * 111.32 * 110.57;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(s / 2) * k;
}

(async function () {
  const input = { 'in.json': { type: 'FeatureCollection', features: feats } };
  // 1. Merge into named provinces / groups / nations and simplify.
  const simp = JSON.parse((await mapshaper.applyCommands(
    '-i in.json -dissolve2 k copy-fields=c,n -simplify 4% weighted keep-shapes -clean -o out.json format=geojson', input))['out.json']);

  // 2. Simplification at this level drops small islands (Komodo, Fernando de
  //    Noronha, the Lakshadweep atolls) even with keep-shapes. Put back every
  //    island of 0.5 km² or more whose middle no longer falls in its province,
  //    lightly simplified, so islands still find their province.
  const byKey = {};
  simp.features.forEach(f => { f.properties.k = f.properties.c + '|' + f.properties.n; byKey[f.properties.k] = f; });
  const idx = new G.CountryIndex(simp.features, f => f.properties.k);
  let restored = 0;
  for (const f of feats) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) {
      const ring = poly[0];
      const a = areaKm2(ring);
      if (a < 0.5 || a > 20000) continue;
      // Only islands that vanished: their middle (vertex average) now lies in no
      // province at all. A big ring whose middle falls in an enclave (Hebei around
      // Beijing) is not an island and must not be pasted back over it.
      const mx = ring.reduce((s, p) => s + p[0], 0) / ring.length, my = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      if (idx.lookup(my, mx)) continue;
      const tgt = byKey[f.properties.k];
      const g = tgt.geometry;
      if (g.type === 'Polygon') { g.type = 'MultiPolygon'; g.coordinates = [g.coordinates]; }
      g.coordinates.push([dp(ring, 0.004)]);
      restored++;
    }
  }
  console.log('Small islands restored:', restored);

  // 3. TopoJSON (shared borders stored once).
  const out = await mapshaper.applyCommands(
    '-i in.json -clean -filter-fields c,n -rename-layers r -o out.json format=topojson quantization=60000',
    { 'in.json': simp });
  const topo = JSON.parse(out['out.json']);
  const count = {};
  topo.objects.r.geometries.forEach(function (g) { count[g.properties.c] = (count[g.properties.c] || 0) + 1; });
  const js = '// Generated by tools/build-regions.js from Natural Earth admin-1 — do not edit by hand.\n' +
    'window.TTM_REGIONS=' + JSON.stringify(topo) + ';\n';
  fs.writeFileSync(path.join(ROOT, 'data', 'regions.js'), js);
  console.log('Regions per country:', JSON.stringify(count));
  console.log('data/regions.js', (js.length / 1024).toFixed(0) + ' KB');
})().catch(function (e) { console.error(e); process.exit(1); });
