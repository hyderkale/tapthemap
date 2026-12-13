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

if (failed) { console.log('\n' + failed + ' failed'); process.exit(1); }
console.log('\nAll passed');
