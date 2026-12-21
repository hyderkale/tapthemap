#!/usr/bin/env node
/*
 * Learns how MapTap picks its daily five, and writes data/maptap-model.js for
 * the site's 5-round game and forecast (js/maptap-model.js does the picking).
 *
 *   node tools/build-maptap-model.js FROM TO GEONAMES_DIR [cache-dir]
 *   node tools/build-maptap-model.js FROM TO GEONAMES_DIR [cache-dir] --backtest
 *   node tools/build-maptap-model.js FROM TO GEONAMES_DIR [cache-dir] --tune
 *
 * GEONAMES_DIR holds cities1000.txt and admin1CodesASCII.txt from
 * https://download.geonames.org/export/dump/ (CC BY 4.0).
 *
 * --backtest writes nothing. It learns from the days before HOLDOUT only, then
 * scores itself on the days after, next to the game's old picker and to chance.
 * --tune refits PRM on TUNE, which is before HOLDOUT, so the backtest stays fair.
 *
 * What a year of games shows (all tested against shuffled days):
 *   - rounds run from easy to hard. Until late August 2026 that meant US and
 *     European towns first and far-off capitals last. Since then it has meant
 *     famous places first and obscure ones last: in the US that's any town under
 *     100,000, in China it can be a city of ten million (learnFit below). Days
 *     before SINCE count for less in what each round holds;
 *   - a place used three times or more, always in rounds 1-3, stays there: 43 such
 *     returns since SINCE and none in rounds 4-5 (Los Angeles, Tokyo, Paris...);
 *   - a place rests for a month or two before it is used again;
 *   - about 1 round in 7 is a place from the same date a year earlier (1 in 140
 *     by chance), because the stories are about this day in history;
 *   - two US places on one day: once since SINCE, where chance would give a dozen;
 *   - weekday, and how recently a country was used, make no clear difference.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../js/geo.js');
const Model = require('../js/maptap-model.js');
const { ROOT, C, TERRITORIES, load, loadDays, countryOf } = require('./maptap-days.js');

const args = process.argv.slice(2), flags = args.filter(a => a.startsWith('--'));
const [from, to, geoDir, cacheArg] = args.filter(a => !a.startsWith('--'));
if (!geoDir) { console.error('usage: build-maptap-model.js FROM TO GEONAMES_DIR [cache-dir] [--backtest | --tune]'); process.exit(1); }

const POOL = 4000;                                   // places the site gets
const SMALLEST = 5000;                               // towns under this only if MapTap used them
const SINCE = '2026-08-25';                          // the best single split of the year: see above
const TUNE = ['2026-09-10', '2026-11-05'], HOLDOUT = '2026-11-06';
// Fitted by --tune. half: days until a day counts half towards the rounds' region mix;
// before: how much days before SINCE count towards it. kr, kc: how strongly few
// observations are pulled to the average / to population. The rest: js/maptap-model.js.
const NOFIT = [0, 1, 2, 3, 4].map(() => [0, 0, 0, 0, 0, 0]);
const PRM = {"half":400,"before":0.2,"kr":30,"kc":8,"gam":0.7,"cap":3,"a1":3,"site":2,"lam":0.7,"sub":0.1,"fit":NOFIT,
  // Counted from SINCE to the end of TUNE: real days with two places in one country / how many chance would give.
  "same":0.7,"sameUS":0.08,"reuse":0.14};
// How likely a place is to come back after so many days, next to an unused one.
const rested = g => g <= 7 ? 0.15 : g <= 14 ? 0.45 : g <= 30 ? 0.7 : 1;

// ── Places it could pick ─────────────────────────────────────────────
const PLACES = load('data/places.js', 'TTM_PLACES');
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const head = n => norm(n.split(/[,(]/)[0].replace(/^the /i, ''));
const regionOf = (cc, la, lo) => C.iso[cc] ? G.regionAt(cc, C.iso[cc].r, la, lo) : null;
const adm1 = {};
fs.readFileSync(path.join(geoDir, 'admin1CodesASCII.txt'), 'utf8').trim().split('\n').forEach(l => { const c = l.split('\t'); adm1[c[0]] = c[1]; });

function gridIndex() {
  const g = {}, key = (a, b) => Math.floor(a) + ',' + Math.floor(b);
  return {
    add: q => { const k = key(q.la, q.lo); (g[k] = g[k] || []).push(q); },
    near: (la, lo, km) => {
      const out = [];
      for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) (g[key(la + x, lo + y)] || []).forEach(q => { const d = G.distanceKm(la, lo, q.la, q.lo); if (d <= km) out.push([d, q]); });
      return out.sort((a, b) => a[0] - b[0]);
    }
  };
}
const towns = gridIndex(), cand = [], pool = gridIndex();
function addCand(q) { q.i = cand.length; cand.push(q); pool.add(q); return q; }
for (const line of fs.readFileSync(path.join(geoDir, 'cities1000.txt'), 'utf8').trim().split('\n')) {
  const c = line.split('\t'), code = c[7];
  if (/^PPL[XHQW]$/.test(code) || c[0] === '2422442') continue;   // parts of towns, abandoned places; Camayenne is Conakry again
  const q = { id: 'gn' + c[0], n: c[1], alt: new Set(c[3].split(',').concat(c[1], c[2]).map(norm)), la: +c[4], lo: +c[5], cc: c[8], a1: adm1[c[8] + '.' + c[10]] || '',
    pop: +c[14], kind: code === 'PPLC' ? 1 : code === 'PPLA' ? 2 : 0 };
  q.r = regionOf(q.cc, q.la, q.lo);
  if (!q.r) continue;
  towns.add(q);
  if (q.pop >= SMALLEST || q.kind) addCand(q);
}
cand.forEach(q => { if (!q.kind && towns.near(q.la, q.lo, 25).some(([, o]) => o.pop > 4 * q.pop)) q.sub = 1; });
// Our own places: towns join the GeoNames entry they match, the rest are added.
for (const p of PLACES) {
  const site = p.t !== 'city' && p.t !== 'capital';
  let m = null;
  if (!site) {
    const near = pool.near(p.la, p.lo, 30).map(x => x[1]).filter(q => q.cc === p.cc && !q.pid && q.kind !== 3);
    m = near.filter(q => (q.alt.has(head(p.n)) || q.alt.has(head(p.n).replace(/city$/, '')))).sort((a, b) => b.pop - a.pop)[0];
  }
  if (m) { m.pid = p.id; m.sub = 0; m.famous = p.d === 1; if (p.t === 'capital') m.kind = 1; continue; }
  addCand({ id: p.id, pid: p.id, n: p.n, alt: new Set([head(p.n)]), la: p.la, lo: p.lo, cc: p.cc, r: p.r, pop: site ? 0 : 8000, kind: site ? 3 : p.t === 'capital' ? 1 : 0, d: p.d, famous: p.d === 1 });
}

// ── MapTap's places, matched to those ────────────────────────────────
// Riddles, and a point in no country.
const DROP = /^(the deepest lake|the country with|the location where the titanic)/i;
const RENAME = {
  'Punxsutawney': 'Punxsutawney, Pennsylvania', 'The Kentucky Derby': 'Churchill Downs (Kentucky Derby), Louisville', 'Battle of Iwo Jima': 'Iwo Jima, Japan',
  'Battle of Antietam, Maryland': 'Antietam Battlefield, Maryland', 'The Battle of Waterloo (Belgium)': 'Waterloo, Belgium', 'Santa Monica Beach': 'Santa Monica Beach, California',
  'Three Rivers, California, Sequoia National Park, USA': 'Three Rivers (Sequoia National Park), California', 'Lagash, Sumer (modern-day Iraq)': 'Lagash, Iraq',
  'Manas National Park, Bhutan/India': 'Manas National Park, India', 'Simpson Bay, Sint Maarten, Caribbean': 'Simpson Bay, Sint Maarten',
  'Elephant Island, Antarctica (near(ish) Cape Horn)': 'Elephant Island, Antarctica', 'University of Southern California (USC)': 'University of Southern California (USC), Los Angeles',
  'Harvard': 'Harvard University, Massachusetts', 'Battle of Okinawa, Japan': 'Okinawa, Japan', 'Yellowstone National Park': 'Yellowstone National Park, Wyoming',
  'Dover Strait, England': 'Strait of Dover, England', 'St Paul, St Paul Island, Pribilof Islands, Alaska, USA': 'St Paul Island, Alaska'
};
const extra = [];                                    // used places not in cand: small towns and landmarks
function match(p) {
  if (DROP.test(p.n)) return null;
  const cc = /Iwo Jima/.test(p.n) ? 'JP' : countryOf(p), h = head(p.n);
  const same = q => (!cc || q.cc === cc || TERRITORIES.has(q.cc)) && (q.alt.has(h) || q.alt.has(h.replace(/city$/, '')));
  const byName = (km, pop) => towns.near(p.la, p.lo, km).map(x => x[1]).filter(q => q.pop >= pop && same(q)).sort((a, b) => b.pop - a.pop)[0];
  // A few of MapTap's points are well off their town, so look further for a sizeable one of that name.
  const named = byName(30, 0) || (pool.near(p.la, p.lo, 4).some(x => x[1].pid) ? null : byName(150, 30000));
  if (named) {
    if (named.i == null && !extra.includes(named)) { named.late = 1; extra.push(named); }
    if (!named.pid && !named.said) named.said = p.n.split(/[,(]/)[0].trim();   // MapTap's spelling
    return named;
  }
  const own = pool.near(p.la, p.lo, 20).filter(x => x[1].pid && (x[1].alt.has(h) || x[0] < 4))[0];
  if (own) return own[1];
  const again = extra.filter(q => G.distanceKm(q.la, q.lo, p.la, p.lo) < 12)[0];
  if (again) return again;
  const r = regionOf(cc, p.la, p.lo);
  if (!r) return null;
  const n = (RENAME[p.n] || p.n).replace(/^the /i, '').replace(/, (USA|United States|British Overseas Territory|UK|United Kingdom|Caribbean)(?=,|$)/g, '');
  const q = { id: 'mt_' + norm(n), n, full: n, alt: new Set([h]), la: p.la, lo: p.lo, cc, r, pop: 0, kind: 3, d: 3, late: 1 };
  extra.push(q);
  return q;
}

// ── Learning ─────────────────────────────────────────────────────────
const DAY = 864e5, dayNo = d => Date.parse(d) / DAY;
const REGIONS = G.REGION_ORDER;
const groups = {};                                   // "US|NAM" -> its candidates
const groupPop = {};
function regroup(list) {
  for (const k in groups) delete groups[k];
  for (const k in groupPop) delete groupPop[k];
  list.forEach(q => { const k = q.cc + '|' + q.r; (groups[k] = groups[k] || []).push(q); groupPop[k] = Math.pow(Math.pow(groupPop[k] || 0, 1 / 0.35) + q.pop, 0.35); });
}

// From the days before `date`: chances of each region per round and of each country in its region.
function learn(days, date, prm) {
  const t = dayNo(date), slot = [0, 1, 2, 3, 4].map(() => REGIONS.map(() => 0)), all = REGIONS.map(() => 0), n = [0, 0, 0, 0, 0];
  const ctry = {}, used = new Map(), last = new Map();
  const mean = REGIONS.map(() => 0);
  let nMean = 0;
  for (const d of days) {
    const age = t - dayNo(d.date);
    if (age <= 0) continue;
    const w = Math.pow(0.5, age / prm.half) * (d.date < SINCE && t > dayNo(SINCE) + 14 ? prm.before : 1);
    d.q.forEach((q, i) => {
      if (!q) return;
      const ri = REGIONS.indexOf(q.r), k = q.cc + '|' + q.r;
      slot[i][ri] += w; n[i] += w; all[ri]++; mean[ri] += w; nMean += w;
      ctry[k] = (ctry[k] || 0) + 1;
      used.set(q, (used.get(q) || 0) + 1);
      last.set(q, Math.min(last.get(q) || 1e9, age));
    });
  }
  const share = mean.map(x => (x + 0.2) / (nMean + 0.2 * REGIONS.length));
  const out = { slot: slot.map((s, i) => s.map((x, r) => (x + prm.kr * share[r]) / (n[i] + prm.kr))), ctry: {}, used, last };
  REGIONS.forEach((r, ri) => {
    const ks = Object.keys(groups).filter(k => k.endsWith('|' + r)), k0 = prm.kc * Math.sqrt(ks.length);
    const wt = k => groupPop[k] + 40, tot = ks.reduce((s, k) => s + wt(k), 0);
    ks.forEach(k => { out.ctry[k] = ((ctry[k] || 0) + k0 * wt(k) / tot) / (all[ri] + k0); });
  });
  return out;
}

// What suits each round, from the days in [a, b): a logit choice among all the places
// in the region that came up, with a pull towards "no difference" where games are few.
function learnFit(days, a, b, prm) {
  const m = learn(days, b, prm), byR = {}, K = NOFIT[0].length, PULL = 1;
  const list = cand.concat(extra);                   // so tiny towns MapTap used teach it that small is fine
  const tot = {};
  list.forEach(q => { q.used = m.used.get(q) || 0; const k = q.cc + '|' + q.r; q.w = Model.placeWeight(q, prm); q.x = Model.features(q); tot[k] = (tot[k] || 0) + q.w; });
  list.forEach(q => { q.w *= (m.ctry[q.cc + '|' + q.r] || 0) / tot[q.cc + '|' + q.r]; (byR[q.r] = byR[q.r] || []).push(q); });
  return [0, 1, 2, 3, 4].map(i => {
    const seen = days.filter(d => d.date >= a && d.date < b && d.q[i]).map(d => d.q[i]), n = {};
    seen.forEach(q => { n[q.r] = (n[q.r] || 0) + 1; });
    let f = NOFIT[0].slice();
    for (let step = 0; step < 30; step++) {           // Newton's method
      const g = f.map(v => -PULL * v), H = f.map((v, r) => f.map((u, c) => r === c ? PULL : 0));
      seen.forEach(q => q.x.forEach((v, k) => { g[k] += v; }));
      for (const r in n) {
        const N = n[r], E = f.map(() => 0), EE = f.map(() => f.map(() => 0));
        let z = 0;
        byR[r].forEach(q => { const p = q.w * Math.exp(q.x.reduce((s, v, k) => s + v * f[k], 0)); z += p; for (let k = 0; k < K; k++) if (q.x[k]) { E[k] += p * q.x[k]; for (let l = 0; l < K; l++) EE[k][l] += p * q.x[k] * q.x[l]; } });
        for (let k = 0; k < K; k++) { g[k] -= N * E[k] / z; for (let l = 0; l < K; l++) H[k][l] += N * (EE[k][l] / z - E[k] * E[l] / z / z); }
      }
      const d = solve(H, g);
      f = f.map((v, k) => v + Math.max(-1, Math.min(1, d[k])));
      if (Math.max(...d.map(Math.abs)) < 1e-5) break;
    }
    return f.map(v => +v.toFixed(3));
  });
}
function solve(A, b) {                                // Gaussian elimination
  const M = A.map((r, i) => r.concat(b[i])), n = b.length;
  for (let i = 0; i < n; i++) {
    const p = M.slice(i).reduce((m, r, k) => Math.abs(r[i]) > Math.abs(M[m][i]) ? k + i : m, i);
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

// Model.roundFit, remembered per place while the settings stay the same.
let fitFor = [];
function fit(q, i, prm) {
  if (fitFor[0] !== prm.fit) { fitFor = [prm.fit]; cand.forEach(o => { o.f = [0, 1, 2, 3, 4].map(k => Model.roundFit(o, k, prm)); }); }
  return q.f[i];
}

// Average surprise (-log chance; lower is better) of the real places over some days.
function score(days, a, b, prm, opt) {
  opt = opt || {};
  const s = { region: 0, country: 0, place: 0, n: 0, np: 0, top3: 0, c10: 0 };
  for (const d of days) {
    if (d.date < a || d.date > b) continue;
    const m = learn(days, d.date, opt.flat ? Object.assign({}, prm, { half: 1e6, before: 1 }) : prm), sums = [0, 1, 2, 3, 4].map(() => ({}));
    const share = {};                                 // a country's chance / the weight of its places
    for (const k in groups) {
      let x = 0;
      groups[k].forEach(q => { q.used = m.used.get(q) || 0; q.w = Model.placeWeight(q, prm) * (m.last.has(q) && !opt.noRest ? rested(m.last.get(q)) : 1); x += q.w; });
      share[k] = m.ctry[k] / x;
      const r = k.split('|')[1];
      for (let i = 0; i < 5; i++) {
        let y = 0;
        groups[k].forEach(q => { y += q.w * fit(q, i, prm); });
        sums[i][k] = y * share[k];
        sums[i][r] = (sums[i][r] || 0) + sums[i][k];
      }
    }
    d.q.forEach((q, i) => {
      if (!q || !groups[q.cc + '|' + q.r]) return;
      const ri = REGIONS.indexOf(q.r), pr = m.slot[i][ri], k = q.cc + '|' + q.r;
      const pOf = o => { const r = o.split('|')[1]; return m.slot[i][REGIONS.indexOf(r)] * sums[i][o] / sums[i][r]; }, pc = pOf(k);
      s.n++; s.region -= Math.log(pr); s.country -= Math.log(pc);
      if (m.slot[i].filter(x => x > pr).length < 3) s.top3++;
      if (Object.keys(groups).filter(o => pOf(o) > pc).length < 10) s.c10++;
      if (q.late) return;                             // couldn't have been in the list beforehand
      let p = pr * q.w * fit(q, i, prm) * share[k] / sums[i][q.r];
      if (d.old && !opt.noReuse) p = (1 - prm.reuse) * p + prm.reuse * (d.old.includes(q) ? 0.2 : 0);
      s.np++; s.place -= Math.log(p);
    });
  }
  return { region: s.region / s.n, country: s.country / s.n, place: s.place / s.np, top3: s.top3 / s.n, c10: s.c10 / s.n, n: s.n };
}

const withFit = (days, before) => Object.assign({}, PRM, { fit: learnFit(days, SINCE, before, PRM) });

function tune(days) {
  let p = withFit(days, TUNE[0]), best = score(days, TUNE[0], TUNE[1], p).place;
  const grid = { half: [60, 90, 150, 400], before: [0.05, 0.1, 0.2, 0.4, 1], kr: [8, 16, 30, 60], kc: [4, 8, 16], gam: [0.5, 0.6, 0.7, 0.8, 0.9], cap: [1.5, 2, 3, 4.5], a1: [1.5, 2.5, 4], site: [1, 2, 3], lam: [0, 0.7, 1.5], sub: [0.05, 0.1, 0.2] };
  const tryIt = q => { const e = score(days, TUNE[0], TUNE[1], q).place; if (e < best - 1e-4) { best = e; p = q; } };
  for (let pass = 0; pass < 1; pass++) {   // start from PRM; run again to go further
    for (const k in grid) for (const v of grid[k]) if (v !== p[k]) tryIt(Object.assign({}, p, { [k]: v }));
    console.log('pass', pass + 1, best.toFixed(4), JSON.stringify(p));
  }
}

// ── The site's file ──────────────────────────────────────────────────
const seeded = s => () => (s = s * 16807 % 2147483647) / 2147483647;
function shipped(days, date, prm) {
  // Small places only count once MapTap has used them, so the backtest can't peek.
  const known = new Set([].concat(...days.filter(d => d.date < date).map(d => d.q)));
  const list = cand.concat(extra.filter(q => known.has(q)));
  regroup(list);
  const m = learn(days, date, prm);
  const rounds = new Map();
  days.forEach(d => { if (d.date < date) d.q.forEach((q, i) => { if (q) rounds.set(q, (rounds.get(q) || []).concat(i)); }); });
  list.forEach(q => { const r = rounds.get(q) || []; q.used = r.length; q.early = r.length >= 3 && Math.max(...r) < 3; });
  const data = { from: days[0].date, to: days[days.length - 1].date, days: days.length, prm, regions: REGIONS, slot: m.slot, ctry: m.ctry, day: {} };
  const full = Model.create(data, list);
  const mean = list.map((q, j) => full.P.reduce((s, w) => s + w[j], 0) / 5);
  const order = list.map((q, j) => j).sort((a, b) => mean[b] - mean[a]);
  // All MapTap has used, and a sample of the rest: the likelier a place, the surer it
  // is to be in, and each stands for the ones like it left out, so sizes stay true
  // and no single small town comes up again and again.
  const rand = seeded(7), keep = [], perCtry = {}, tail = order.filter(j => !list[j].used && !list[j].sub);
  const room = POOL - list.filter(q => q.used).length;
  let c = 1;
  for (let k = 0; k < 60; k++) c *= room / tail.reduce((s, j) => s + Math.min(1, c * mean[j]), 0);
  list.forEach((q, j) => { q.m = 1; if (q.used) keep.push(j); });
  tail.forEach(j => { const p = Math.min(1, c * mean[j]); if (rand() < p) { list[j].m = 1 / p; keep.push(j); } });
  keep.forEach(j => { perCtry[list[j].cc] = 1; });
  tail.forEach(j => { if (!perCtry[list[j].cc]) { perCtry[list[j].cc] = 1; keep.push(j); } });   // every country has one
  const kept = keep.sort((a, b) => mean[b] - mean[a]).map(j => list[j]);
  days.forEach(d => { if (d.date < date) data.day[d.date.slice(5, 7) + d.date.slice(8)] = d.q.map(q => kept.indexOf(q)).filter(j => j >= 0); });
  return { data, kept };
}

function write(days) {
  const next = new Date(Date.parse(days[days.length - 1].date) + DAY).toISOString().slice(0, 10);
  const { data, kept } = shipped(days, next, withFit(days, next));
  console.log('Fit by round (size at home, in Europe, elsewhere; famous; capital; landmark):', JSON.stringify(data.prm.fit));
  const STATE_STYLE = new Set(['US', 'CA', 'AU']), names = {}, a1s = [], a1 = {};
  const base = q => q.said || q.n;
  kept.forEach(q => { const k = q.cc + norm(base(q)); names[k] = (names[k] || 0) + 1; });
  const round = (x, n) => +x.toPrecision(n);
  data.slot = data.slot.map(s => s.map(x => round(x, 3)));
  for (const k in data.ctry) data.ctry[k] = round(data.ctry[k], 3);
  data.places = kept.map(q => {
    const pk = Math.round(q.pop / 1000), kind = q.kind + (q.sub ? 4 : 0) + (q.early ? 8 : 0);
    if (q.pid) return [q.pid, pk, kind, q.used, +q.m.toPrecision(2)];
    let n = q.full;
    if (!n) {
      const cn = C.iso[q.cc].n, twice = names[q.cc + norm(base(q))] > 1;
      n = base(q) + (q.a1 && norm(q.a1) !== norm(base(q)) && (STATE_STYLE.has(q.cc) || twice) ? ', ' + q.a1 : '') + (STATE_STYLE.has(q.cc) && q.a1 || norm(base(q)) === norm(cn) ? '' : ', ' + cn);
    }
    if (q.a1 && a1[q.a1] == null) { a1[q.a1] = a1s.length; a1s.push(q.a1); }
    return [q.id, pk, kind, q.used, +q.m.toPrecision(2), n, q.cc, +q.la.toFixed(3), +q.lo.toFixed(3), q.a1 ? a1[q.a1] : -1];
  });
  data.adm1 = a1s;
  fs.writeFileSync(path.join(ROOT, 'data/maptap-model.js'),
    '// Generated by tools/build-maptap-model.js — do not edit by hand.\n// Towns, populations and provinces: GeoNames (geonames.org), CC BY 4.0.\nwindow.TTM_MAPTAP_MODEL=' + JSON.stringify(data) + ';\n');
  console.log(days.length, 'days,', kept.length, 'places (' + kept.filter(q => q.used).length + ' used by MapTap)');
  console.log('Landmarks and small places added from MapTap:', kept.filter(q => q.full).map(q => q.n).join('; '));
}

// ── Backtest ─────────────────────────────────────────────────────────
// Distance between two mixes: the share that would have to move (0 = same, 1 = nothing shared).
function apart(a, b) { return [...new Set([...Object.keys(a), ...Object.keys(b)])].reduce((s, k) => s + Math.abs((a[k] || 0) - (b[k] || 0)), 0) / 2; }
function mix(list, key) { const o = {}; list.forEach(q => { const k = key(q); o[k] = (o[k] || 0) + 1 / list.length; }); return o; }
// The picker the 5-round game had before, for a new player with the default settings.
function oldPicker() {
  const by = {}, focus = new Set(['PAC', 'CAS', 'SAS', 'WAF', 'CAF', 'EAF', 'SAF']);
  PLACES.forEach(p => { (by[p.r] = by[p.r] || []).push(p); });
  const pick = (xs, f) => { let x = Math.random() * xs.reduce((s, q) => s + f(q), 0); for (const q of xs) if ((x -= f(q)) <= 0) return q; return xs[0]; };
  const rw = r => Math.sqrt(by[r].length) * (focus.has(r) ? 2.2 : 1) * (r === 'POL' ? 0.25 : 1);
  return () => { const r = pick(Object.keys(by), rw); return pick(by[r], p => [0, 1.3, 2, 0.15, 0, 0][p.d]); };
}

function backtest(days) {
  const prm = withFit(days, HOLDOUT);
  const last = days[days.length - 1].date, test = days.filter(d => d.date >= HOLDOUT), f = x => x.toFixed(2);
  console.log(`Held-out test: ${test.length} days from ${HOLDOUT} to ${last}. Surprise, lower is better:`);
  const show = (l, s) => console.log('  ' + l.padEnd(34), 'region', f(s.region), ' country', f(s.country), ' place', f(s.place), s.top3 ? ` | region in top 3: ${(s.top3 * 100).toFixed(0)}%  country in top 10: ${(s.c10 * 100).toFixed(0)}%` : '');
  show('model', score(days, HOLDOUT, last, prm));
  show('  whole year counted equally', score(days, HOLDOUT, last, prm, { flat: 1 }));
  show('  ignoring rest between uses', score(days, HOLDOUT, last, prm, { noRest: 1 }));
  show('  ignoring last year\'s date', score(days, HOLDOUT, last, prm, { noReuse: 1 }));
  show('pure chance', { region: Math.log(REGIONS.length), country: Math.log(Object.keys(groups).length), place: Math.log(cand.length) });

  // Simulated games from the site's own picker, taught only the days before the test.
  const { data, kept } = shipped(days.filter(d => d.date < HOLDOUT), HOLDOUT, prm);
  data.to = '9999';
  const sim = Model.create(data, kept), games = [], old = oldPicker(), olds = [];
  for (let k = 0; k < 4000; k++) { games.push(sim.day().map(j => kept[j])); olds.push([old(), old(), old(), old(), old()]); }
  const real = test.map(d => d.q);
  // How far apart two honest samples of this size are anyway: the best a perfect picker could score.
  const noise = i => { let s = 0; for (let k = 0; k < 50; k++) s += apart(mix(real.map(() => games[Math.floor(Math.random() * games.length)][i]), q => q.r), mix(games.map(g => g[i]), q => q.r)); return s / 50; };
  const med = xs => xs.sort((a, b) => a - b)[xs.length >> 1];
  console.log('\nShare of each round\'s regions in the wrong place (0% = the same mix):');
  for (let i = 0; i < 5; i++) {
    const R = mix(real.map(q => q[i]).filter(Boolean), q => q.r), S = mix(games.map(g => g[i]), q => q.r), O = mix(olds.map(g => g[i]), q => q.r);
    const top = m => Object.keys(m).sort((a, b) => m[b] - m[a]).slice(0, 4).map(k => k + ' ' + Math.round(m[k] * 100)).join(', ');
    console.log(`  round ${i + 1}: new ${(apart(R, S) * 100).toFixed(0)}%  old ${(apart(R, O) * 100).toFixed(0)}%  (sampling noise ${(noise(i) * 100).toFixed(0)}%)  MapTap: ${top(R)} | new: ${top(S)} | old: ${top(O)}`);
  }
  const popOf = qs => Math.round(med(qs.filter(q => q && q.pop).map(q => q.pop)) / 1000) + 'k', pct = (qs, g) => Math.round(qs.filter(q => q && g(q)).length / qs.filter(Boolean).length * 100) + '%';
  console.log('\nTypical size, national capitals, landmarks, by round:');
  for (let i = 0; i < 5; i++) { const R = real.map(q => q[i]), S = games.map(g => g[i]); console.log(`  round ${i + 1}: MapTap ${popOf(R)}, ${pct(R, q => q.kind === 1)}, ${pct(R, q => q.kind === 3)} | new ${popOf(S)}, ${pct(S, q => q.kind === 1)}, ${pct(S, q => q.kind === 3)}`); }
  const HOME = new Set(['US', 'CA', 'AU', 'NZ', 'GB', 'IE']), groups3 = { 'English-speaking': q => HOME.has(q.cc), 'rest of Europe': q => !HOME.has(q.cc) && q.r === 'EUR', elsewhere: q => !HOME.has(q.cc) && q.r !== 'EUR' };
  console.log('  Typical size by part of the world, rounds 1-2 and 4-5:');
  for (const k in groups3) console.log('   ', k.padEnd(17), [[0, 1], [3, 4]].map(rs => { const pick = gs => [].concat(...rs.map(i => gs.map(g => g[i]))).filter(q => q && groups3[k](q)); return 'MapTap ' + popOf(pick(real)) + ' (' + pick(real).length + '), new ' + popOf(pick(games)); }).join('  |  '));
  const twice = gs => Math.round(gs.filter(g => new Set(g.filter(Boolean).map(q => q.cc)).size < g.filter(Boolean).length).length / gs.length * 100) + '%';
  console.log('  days with a country twice: MapTap', twice(real), '| new', twice(games), '| old', twice(olds.map(g => g.map(p => ({ cc: p.cc })))));
  const inPool = (qs, ps) => Math.round(qs.filter(q => ps.some(p => G.distanceKm(p.la, p.lo, q.la, q.lo) < 25)).length / qs.length * 100) + '%';
  const all = [].concat(...test.map(d => d.p));
  console.log('  MapTap places within 25 km of one the game can pick: new', inPool(all, kept), '| old', inPool(all, PLACES));
}

(async function () {
  const days = await loadDays(from, to, cacheArg);
  days.forEach(d => { d.q = d.p.map(match); d.old = d.last && d.last.map(match); });
  extra.forEach(q => { if (!days.some(d => d.q.includes(q))) q.oldOnly = 1; });
  for (let i = extra.length - 1; i >= 0; i--) if (extra[i].oldOnly) extra.splice(i, 1);
  regroup(cand);
  console.log('Not matched:', [].concat(...days.map(d => d.p.filter((p, i) => !d.q[i]).map(p => p.n))).join('; '));
  if (flags.includes('--tune')) tune(days);
  else if (flags.includes('--backtest')) backtest(days);
  else write(days);
})().catch(e => { console.error(e); process.exit(1); });
