#!/usr/bin/env node
// Quick checks for scoring and share-text parsing: `npm test`
'use strict';
const assert = require('assert');
const G = require('../js/geo.js');

let failed = 0;
function t(name, fn) {
  try { fn(); console.log('  ✓', name); } catch (e) { failed++; console.log('  ✗', name, '\n    ', e.message); }
}

console.log('Distance score (MapTap curve)');
const table = [[0, 100], [100, 98], [250, 95], [500, 90], [1000, 81], [2000, 65], [3000, 52], [5000, 34], [16300, 1], [17000, 0]];
for (const [km, pts] of table) t(km + ' km → ' + pts, () => assert.strictEqual(G.distanceScore(km), pts));

console.log('Country / continent floors');
t('same country at 2000 km → 74', () => assert.strictEqual(G.roundScore({ km: 2000, tapCountry: 'A', targetCountry: 'A' }).score, 74));
t('same continent at 2000 km → 69', () => assert.strictEqual(G.roundScore({ km: 2000, tapCountry: 'B', targetCountry: 'A', tapContinent: 'Asia', targetContinent: 'Asia' }).score, 69));
t('ocean tap gets no floor', () => assert.strictEqual(G.roundScore({ km: 2000, tapCountry: null, targetCountry: 'A', tapContinent: null, targetContinent: 'Asia' }).score, 65));
t('floor never lowers a close tap', () => assert.strictEqual(G.roundScore({ km: 100, tapCountry: 'A', targetCountry: 'A' }).score, 98));
t('boost capped at 80', () => assert.strictEqual(G.roundScore({ km: 1300, tapCountry: 'A', targetCountry: 'A' }).score, 80));
t('max game = 1000', () => assert.strictEqual(G.MULTIPLIERS.reduce((a, m) => a + 100 * m, 0), 1000));

console.log('Geometry');
t('London→Paris ≈ 344 km', () => assert(Math.abs(G.distanceKm(51.5074, -0.1278, 48.8566, 2.3522) - 344) < 3));
t('compass bearing Port Moresby→Lae is N/NW', () => assert(['N', 'NW'].includes(G.compass(G.bearingDeg(-9.44, 147.18, -6.72, 147.0)))));

console.log('Prompt names the province, as MapTap does');
const pn = (n, iso, reg, cn) => G.promptName(n, iso, reg, cn);
t('city + country → city, province, country', () => assert.strictEqual(pn('Pune, India', 'IN', 'Maharashtra', 'India'), 'Pune, Maharashtra, India'));
t('US state name gets USA', () => assert.strictEqual(pn('Houston, Texas', 'US', 'Texas', 'United States'), 'Houston, Texas, USA'));
t('"United States" becomes USA', () => assert.strictEqual(pn('Grand Canyon, USA', 'US', 'Arizona', 'United States'), 'Grand Canyon, Arizona, USA'));
t('UK nation stands in for the country', () => assert.strictEqual(pn('Edinburgh, United Kingdom', 'GB', 'Scotland', 'United Kingdom'), 'Edinburgh, Scotland'));
t('MapTap\'s own names are kept as they are', () => {
  assert.strictEqual(pn('Chicago, Illinois, USA', 'US', 'Illinois', 'United States'), 'Chicago, Illinois, USA');
  assert.strictEqual(pn('Ternate, Maluku Islands, Indonesia', 'ID', 'Maluku', 'Indonesia'), 'Ternate, Maluku Islands, Indonesia');
  assert.strictEqual(pn('Plymouth, England', 'GB', 'England', 'United Kingdom'), 'Plymouth, England');
});
t('no repeat when the city is the province', () => assert.strictEqual(pn('Beijing, China', 'CN', 'Beijing', 'China'), 'Beijing, China'));
t('St. matches Saint', () => assert.strictEqual(pn('St. Petersburg, Russia', 'RU', 'Saint Petersburg', 'Russia'), 'St. Petersburg, Russia'));
t('sub-locality kept', () => assert.strictEqual(pn('Old Faithful, Yellowstone', 'US', 'Wyoming', 'United States'), 'Old Faithful, Yellowstone, Wyoming, USA'));
t('D.C. counts as the district', () => assert.strictEqual(pn('Washington, D.C.', 'US', 'District of Columbia', 'United States'), 'Washington, D.C., USA'));
t('Pakistan, as MapTap names it', () => {
  assert.strictEqual(pn('Lahore, Pakistan', 'PK', 'Punjab', 'Pakistan'), 'Lahore, Punjab, Pakistan');
  assert.strictEqual(pn('Islamabad, Pakistan', 'PK', 'Islamabad', 'Pakistan'), 'Islamabad, Pakistan');
});
t('no province → name unchanged', () => assert.strictEqual(pn('Suva, Fiji', 'FJ', null, 'Fiji'), 'Suva, Fiji'));

console.log('Share-text parser');
global.window = { TTMStore: {}, TTMGeo: G };
global.document = { querySelector: () => null };
require('../js/log.js');
const parse = global.window.TTMLog.parseShare;
const today = new Date(2026, 11, 12, 20, 0, 0);
t('emoji format', () => {
  const r = parse('www.maptap.gg December 12\n83🔥 95🎉 70😐 99🎯 60🙁\nFinal score: 845', today);
  assert.deepStrictEqual(r, { date: '2026-12-12', scores: [83, 95, 70, 99, 60], total: 845 });
});
t('flag format', () => {
  const r = parse('www.maptap.gg December 11\n🇬🇧83 🇫🇯95 🇰🇿70 🇳🇦99 🇵🇬60\nFinal score: 845', today);
  assert.deepStrictEqual(r.scores, [83, 95, 70, 99, 60]);
});
t('names per line + streak', () => {
  const r = parse('<https://maptap.gg> Sept 3\n🇬🇧83 Kingston upon Hull\n95🎉 Suva\n70😐 Almaty\n99🎯 Windhoek\n60🙁 Lae\nFinal score: 845\n🔥 12 day streak', today);
  assert.strictEqual(r.date, '2026-09-03'); assert.deepStrictEqual(r.scores, [83, 95, 70, 99, 60]);
});
t('hidden-link header, previous year', () => {
  const r = parse('MapTap December 30\n1 2 3 4 5\nFinal score: 30', today);
  assert.strictEqual(r.date, '2025-12-30');
});
t('missing final score throws', () => assert.throws(() => parse('www.maptap.gg December 12\n83 95', today)));

console.log('MapTap day file');
const MT = require('../js/maptap.js');
// Shaped like maptap.gg's daily files (made-up content).
const dayFile = (date, n) => 'cities = [\n' + Array.from({ length: n }, (_, i) => `    {
        id: "${date}-place${i}",
        title: "A title, with: colons",
        name: "Place ${i}, Country",
        orangeText: "It's \"quoted\" here.",
        lat: ${-10.5 + i},
        lng: ${100 + i * 3},
        labelLat: 47,
        labelLng: 30,
        trivia: "Long text (p) with lat: 99 inside",
        sources: ["https://example.org/a"]
    }`).join(',\n') + '\n];\n\nreadOrder = [\n    { name: "Other", lat: 1, lng: 2 }\n];\n\narcPoints = [];\n';
t('file name from date', () => assert.strictEqual(MT.fileFor('2026-12-03'), 'https://maptap.gg/data/this_day_in_history/December3.js'));
t('five places in order', () => {
  const r = MT.parseDay(dayFile('2026-12-13', 5), '2026-12-13');
  assert.strictEqual(r.length, 5);
  assert.deepStrictEqual(r[0], { n: 'Place 0, Country', la: -10.5, lo: 100 });
  assert.deepStrictEqual(r[4], { n: 'Place 4, Country', la: -6.5, lo: 112 });
});
t('other year\'s file is ignored', () => assert.strictEqual(MT.parseDay(dayFile('2025-12-13', 5), '2026-12-13'), null));
t('wrong count is ignored', () => assert.strictEqual(MT.parseDay(dayFile('2026-12-13', 4), '2026-12-13'), null));
t('junk is ignored', () => assert.strictEqual(MT.parseDay('<html>Not found</html>', '2026-12-13'), null));

console.log('Provinces and states');
{
  const vm = require('vm');
  const ctx = { window: {} };
  vm.runInNewContext(require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'regions.js'), 'utf8'), ctx);
  const topo = ctx.window.TTM_REGIONS;
  const RG = new G.Regions(require('topojson-client').feature(topo, topo.objects.r).features);
  // Real towns, including MapTap's own daily-game names.
  const cases = [
    ['CN', 'Chengdu, China', 30.66, 104.06, 'Sichuan'],
    ['CN', 'Kaifeng, Henan Province, China', 34.80, 114.31, 'Henan'],
    ['CN', 'Jingdezhen, Jiangxi, China', 29.27, 117.18, 'Jiangxi'],
    ['CN', 'Sanya, Hainan, China', 18.25, 109.51, 'Hainan'],
    ['CN', 'Lhasa, China', 29.65, 91.11, 'Tibet'],
    ['CN', 'Beijing, China', 39.90, 116.40, 'Beijing'],
    ['CN', 'Tianjin, China', 39.13, 117.20, 'Tianjin'],
    ['RU', 'Yakutsk, Russia', 62.03, 129.73, 'Sakha (Yakutia)'],
    ['RU', 'Vladivostok, Russia', 43.12, 131.89, 'Primorsky Krai'],
    ['RU', 'Anadyr, Russia', 64.73, 177.51, 'Chukotka Autonomous Okrug'],
    ['RU', 'Kaliningrad, Russia', 54.71, 20.51, 'Kaliningrad Oblast'],
    ['RU', 'Moscow, Russia', 55.75, 37.62, 'Moscow'],
    ['RU', 'Nizhny Novgorod, Russia', 56.33, 44.0, 'Nizhny Novgorod Oblast'],
    ['IN', 'Agra, India', 27.18, 78.01, 'Uttar Pradesh'],
    ['IN', 'Kochi, India', 9.97, 76.24, 'Kerala'],
    ['ID', 'Surabaya, Java, Indonesia', -7.25, 112.75, 'Java'],
    ['ID', 'Ternate, Maluku Islands, Indonesia', 0.79, 127.38, 'Maluku'],
    ['ID', 'Sorong, Papua, Indonesia', -0.88, 131.25, 'Papua'],
    ['ID', 'Denpasar, Indonesia', -8.65, 115.22, 'Bali'],
    ['GB', 'Plymouth, England', 50.37, -4.14, 'England'],
    ['GB', 'Edinburgh, Scotland', 55.95, -3.19, 'Scotland'],
    ['US', 'Point Reyes, California', 38.07, -122.88, 'California'],
    ['US', 'Honolulu, Hawaii', 21.31, -157.86, 'Hawaii'],
    ['CA', 'Vancouver, British Columbia, Canada', 49.28, -123.12, 'British Columbia'],
    ['CA', 'Halifax, Canada', 44.65, -63.57, 'Nova Scotia'],
    ['MX', 'Tijuana, Baja California, Mexico', 32.51, -117.04, 'Baja California'],
    ['MX', 'Mexico City, Mexico', 19.43, -99.13, 'Mexico City'],
    ['BR', 'Salvador, Brazil', -12.97, -38.50, 'Bahia'],
    ['AR', 'Ushuaia, Argentina', -54.80, -68.30, 'Tierra del Fuego'],
    ['AR', 'Viedma, Río Negro, Argentina', -40.81, -62.99, 'Río Negro'],
    ['AU', 'Port Hedland, Western Australia, Australia', -20.31, 118.60, 'Western Australia'],
    ['AU', 'Hobart, Australia', -42.88, 147.33, 'Tasmania'],
    ['PK', 'Lahore, Punjab, Pakistan', 31.56, 74.35, 'Punjab'],
    ['PK', 'Karachi, Pakistan', 24.86, 67.01, 'Sindh'],
    ['PK', 'Quetta, Pakistan', 30.18, 66.99, 'Balochistan'],
    ['PK', 'Peshawar, Pakistan', 34.01, 71.58, 'Khyber Pakhtunkhwa'],
    ['PK', 'Gilgit, Pakistan', 35.92, 74.31, 'Gilgit-Baltistan'],
    ['PK', 'Muzaffarabad, Pakistan', 34.37, 73.47, 'Azad Kashmir'],
    ['PK', 'Islamabad, Pakistan', 33.69, 73.06, 'Islamabad'],
    ['IN', 'Amritsar, Punjab, India', 31.63, 74.87, 'Punjab'],
    ['US', 'Springfield, Texas', 39.80, -89.65, 'Illinois'],   // a wrong name far away loses to the coordinates
  ];
  for (const [iso, name, la, lo, want] of cases) {
    t(name + ' → ' + want, () => { const r = RG.forPlace(iso, name, la, lo); assert.strictEqual(r && r.n, want); });
  }
  // Two Punjabs: each country only ever finds its own.
  t('Pakistan\'s Punjab is not India\'s', () => {
    assert.strictEqual(RG.at('IN', 31.56, 74.35), null);           // Lahore, in India's index
    assert.strictEqual(RG.at('PK', 31.63, 74.87), null);           // Amritsar, in Pakistan's
    assert.strictEqual(RG.forPlace('PK', 'Ludhiana, Punjab, Pakistan', 30.90, 75.85), null);
    assert.strictEqual(RG.forPlace('IN', 'Amritsar, Punjab, India', 31.63, 74.87).c, 'IN');
  });
  t('no provinces outside the twelve countries', () => assert.strictEqual(RG.forPlace('FR', 'Lyon, France', 45.76, 4.84), null));
  t('every province has a name and a country', () => {
    const fs = require('topojson-client').feature(topo, topo.objects.r).features;
    assert.ok(fs.length > 300);
    fs.forEach(f => assert.ok(f.properties.n && /^[A-Z]{2}$/.test(f.properties.c)));
  });

  console.log('Provinces tab data');
  const pctx = { window: {} };
  new Function('window', require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'provinces.js'), 'utf8'))(pctx.window);
  const P = pctx.window.TTM_PROVINCES;
  const keys = Object.keys(P);
  t('one entry per province outline', () => assert.strictEqual(keys.length, topo.objects.r.geometries.length));
  t('every label point lies in its own province', () => {
    const bad = keys.filter(k => { const [c, n] = k.split('|'); const r = RG.at(c, P[k].l[1], P[k].l[0]); return !r || r.n !== n; });
    assert.deepStrictEqual(bad, []);
  });
  t('every capital lies in (or within 30 km of) its province', () => {
    const bad = keys.filter(k => P[k].cap && !RG.idx[k.split('|')[0]].containsNear(k.split('|')[1], P[k].cap.la, P[k].cap.lo, 30) &&
      !['IN|Punjab', 'IN|Haryana', 'IN|Puducherry'].includes(k));   // Chandigarh is outside both; NE's Puducherry is only Mahé
    assert.deepStrictEqual(bad, []);
  });
  t('every quizzable province has a capital', () => {
    const skip = ['AU|Ashmore and Cartier Islands', 'AU|Jervis Bay Territory', 'AU|Lord Howe Island', 'AU|Macquarie Island'];
    assert.deepStrictEqual(keys.filter(k => !P[k].cap && !skip.includes(k)), []);
  });
  t('neighbours go both ways', () => {
    keys.forEach(k => { const c = k.split('|')[0]; P[k].nb.forEach(n => assert.ok(P[c + '|' + n].nb.includes(k.split('|')[1]), k + ' / ' + n)); });
  });
  t('spot checks', () => {
    assert.strictEqual(P['BR|Mato Grosso'].cap.n, 'Cuiabá');
    assert.strictEqual(P['RU|Sverdlovsk Oblast'].cap.n, 'Yekaterinburg');
    assert.strictEqual(P['CN|Liaoning'].cap.n, 'Shenyang');
    assert.strictEqual(P['AR|Río Negro'].cap.n, 'Viedma');
    assert.ok(P['IN|Karnataka'].nb.includes('Goa'));
  });

  console.log('Provinces MapTap uses');
  const mctx = { window: {} };
  new Function('window', require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'maptap-provinces.js'), 'utf8'))(mctx.window);
  const M = mctx.window.TTM_MAPTAP_PROVINCES, used = Object.keys(M.n);
  t('every one is a province we have', () => assert.deepStrictEqual(used.filter(k => !P[k] || !(M.n[k] > 0)), []));
  t('every country keeps at least four, enough for a name quiz', () => {
    const n = {}; keys.forEach(k => { n[k.split('|')[0]] = 0; }); used.forEach(k => { n[k.split('|')[0]]++; });
    assert.deepStrictEqual(Object.keys(n).filter(c => n[c] < 4), []);
  });
  t('counted over past days only', () => assert.ok(M.from <= M.to && M.to < new Date().toISOString().slice(0, 10)));
  t('places MapTap names under Ukraine are not counted as Russian', () => {
    assert.deepStrictEqual(used.filter(k => /Crimea|Sevastopol/.test(k)), []);
  });
}

{
  console.log('Picking places like MapTap');
  const fs = require('fs'), path = require('path');
  const win = {};
  for (const f of ['places', 'countries', 'maptap-model']) new Function('window', fs.readFileSync(path.join(__dirname, '..', 'data', f + '.js'), 'utf8'))(win);
  const D = win.TTM_MAPTAP_MODEL, C = win.TTM_COUNTRIES, own = {};
  win.TTM_PLACES.forEach(p => { own[p.id] = p; });
  const places = D.places.map(r => {
    const p = own[r[0]] || { cc: r[6], la: r[7], lo: r[8] };
    return { id: r[0], n: p.n || r[5], cc: p.cc, r: p.r || G.regionAt(p.cc, C.iso[p.cc].r, p.la, p.lo), la: p.la, lo: p.lo, pop: r[1] * 1000, kind: r[2] & 3, sub: !!(r[2] & 4), early: !!(r[2] & 8), d: p.d || 3, famous: p.d === 1, used: r[3], m: r[4] };
  });
  const M = require('../js/maptap-model.js').create(D, places);
  let seed = 11;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  t('every place has a name, a region and a point, once', () => {
    assert.ok(places.length > 3000);
    assert.strictEqual(new Set(places.map(p => p.id)).size, places.length);
    assert.deepStrictEqual(places.filter(p => !p.n || !G.REGIONS[p.r] || !(Math.abs(p.la) <= 90) || !(Math.abs(p.lo) <= 180)).map(p => p.id), []);
  });
  t('learned from past days only', () => assert.ok(D.to < new Date().toISOString().slice(0, 10)));
  t('chances in each round add up to 1', () => M.P.forEach(w => assert.ok(Math.abs(w.reduce((s, x) => s + x, 0) - 1) < 1e-9)));
  const games = Array.from({ length: 5000 }, () => M.day({ rand }).map(j => places[j]));
  t('five different places, at least 50 km apart', () => games.forEach(g => {
    assert.strictEqual(g.length, 5);
    g.forEach((a, i) => g.slice(i + 1).forEach(b => assert.ok(G.distanceKm(a.la, a.lo, b.la, b.lo) > 49)));
  }));
  t('each round has MapTap\'s mix of regions', () => {
    // Later rounds lose a little of the USA to the one-a-day rule.
    for (let i = 0; i < 5; i++) D.regions.forEach((r, k) => {
      const got = games.filter(g => g[i].r === r).length / games.length;
      assert.ok(Math.abs(got - D.slot[i][k]) < 0.06, `round ${i + 1} ${r}: ${got} vs ${D.slot[i][k]}`);
    });
  });
  t('big places first, small ones last', () => {
    const mid = i => games.map(g => g[i].pop).sort((a, b) => a - b)[2500];
    assert.ok(mid(0) > 1.5 * mid(2) && mid(0) > 1.5 * mid(4), [0, 1, 2, 3, 4].map(mid).join(' '));
  });
  t('round 5 is obscure for its part of the world', () => {
    const five = games.map(g => g[4]), home = five.filter(p => /^(US|CA|AU|NZ|GB|IE)$/.test(p.cc) && p.kind !== 3).map(p => p.pop).sort((a, b) => a - b);
    assert.ok(home[home.length >> 1] < 100000 && home[Math.floor(home.length * 0.95)] < 400000, home[home.length >> 1] + ' ' + home[Math.floor(home.length * 0.95)]);
    assert.ok(five.filter(p => p.famous).length < 0.05 * five.length);
  });
  t('Los Angeles, Tokyo and the like are never in rounds 4 or 5', () => {
    const next = (+D.to.slice(0, 4) + 1) + '-01-03';    // a date when LA was one of last year's five
    const late = [].concat(...games.map(g => g.slice(3)), ...Array.from({ length: 3000 }, () => M.day({ rand, date: next }).slice(3).map(j => places[j])));
    ['Los Angeles', 'New York', 'Chicago', 'San Francisco', 'London', 'Paris', 'Rome', 'Tokyo', 'Singapore', 'Sydney', 'Toronto'].forEach(n => {
      const big = p => p.n.startsWith(n) && p.pop > 500000;   // Los Angeles, Chile and Paris, Kentucky are fair game
      assert.ok(places.some(big), n + ' is in the game');
      assert.strictEqual(late.filter(big).length, 0, n);
    });
  });
  t('hardly ever two US places in a day', () => assert.ok(games.filter(g => g.filter(p => p.cc === 'US').length > 1).length < 0.03 * games.length));
  t('places seen lately are skipped', () => {
    const seen = new Set(M.day({ rand }));
    for (let k = 0; k < 500; k++) M.day({ rand, seen: j => seen.has(j) }).forEach(j => assert.ok(!seen.has(j)));
  });
  t('about 1 round in 7 returns to last year\'s date, only once a year has passed', () => {
    const next = (+D.to.slice(0, 4) + 1) + '-01-05';
    assert.strictEqual(M.lastYear(D.to), null);
    const old = M.lastYear(next);
    assert.ok(old.length >= 4);
    const share = Array.from({ length: 3000 }, () => M.day({ rand, date: next })).reduce((s, g) => s + g.filter(j => old.includes(j)).length, 0) / 15000;
    assert.ok(share > 0.1 && share < 0.17, String(share));
  });

  const { parseFile } = require('./maptap-days.js');
  const five = tag => 'cities = [\n' + [1, 2, 3, 4, 5].map(i => `  {\n    name: "${tag} ${i}, [${tag}]",\n    lat: ${i}.5,\n    lng: -${i},\n    trivia: "It\\'s lat: 9, cities = [x] \\"quoted\\""\n  }`).join(',\n') + '\n];\n';
  t('reads a day\'s game and the year before\'s from the comment under it', () => {
    const d = parseFile(five('New') + '\n// ===== 2025 =====\n' + five('Old').split('\n').map(l => '// ' + l).join('\n'));
    assert.deepStrictEqual(d.p.map(p => p.n)[4], 'New 5, [New]');
    assert.deepStrictEqual([d.p[2].la, d.p[2].lo], [3.5, -3]);
    assert.strictEqual(d.last[0].n, 'Old 1, [Old]');
  });
  t('no earlier game → none', () => assert.strictEqual(parseFile(five('New')).last, null));
}

if (failed) { console.log('\n' + failed + ' failed'); process.exit(1); }
console.log('\nAll passed');
