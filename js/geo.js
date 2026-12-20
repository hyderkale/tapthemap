/*
 * TapTheMap geography + scoring core. Shared by the browser app and the Node data build.
 * Exposes globalThis.TTMGeo (and module.exports under Node).
 *
 * Scoring mirrors MapTap's published client logic:
 *   distanceScore = round(100 * e^(-3.5 * km / 16250)), 0 beyond 16,250 km (1 point up to 16,750 km)
 *   country floor 25 / continent floor 10: boosted = floor + ds * (100 - floor) / 100,
 *   capped at 80 and never lower than the raw distance score.
 *   Round multipliers in a 5-round game: x1, x1, x2, x3, x3 (max 1000).
 */
(function (root) {
  'use strict';

  var EARTH_R = 6371.0088;
  var SCORING = { maxDistance: 16250, k: 3.5, countryFloor: 25, continentFloor: 10, floorCap: 80 };
  var MULTIPLIERS = [1, 1, 2, 3, 3];

  // Practice regions. `cont` is the continent used for MapTap's continent floor.
  var REGIONS = {
    PAC: { name: 'Pacific Islands', cont: 'Oceania' },
    ANZ: { name: 'Australia & New Zealand', cont: 'Oceania' },
    CAS: { name: 'Central Asia & Mongolia', cont: 'Asia' },
    SAS: { name: 'South Asia', cont: 'Asia' },
    EAS: { name: 'East Asia', cont: 'Asia' },
    SEA: { name: 'Southeast Asia', cont: 'Asia' },
    SIB: { name: 'Siberia & Russian Far East', cont: 'Asia' },
    MEA: { name: 'Middle East & Caucasus', cont: 'Asia' },
    NAF: { name: 'North Africa', cont: 'Africa' },
    WAF: { name: 'West Africa', cont: 'Africa' },
    CAF: { name: 'Central Africa', cont: 'Africa' },
    EAF: { name: 'East Africa & Indian Ocean', cont: 'Africa' },
    SAF: { name: 'Southern Africa', cont: 'Africa' },
    EUR: { name: 'Europe', cont: 'Europe' },
    NAM: { name: 'USA, Canada & Greenland', cont: 'North America' },
    CAM: { name: 'Mexico, Central America & Caribbean', cont: 'North America' },
    SAM: { name: 'South America', cont: 'South America' },
    POL: { name: 'Polar & Remote', cont: 'Antarctica' }
  };
  var REGION_ORDER = ['PAC', 'ANZ', 'CAS', 'SAS', 'EAS', 'SEA', 'SIB', 'MEA', 'NAF', 'WAF', 'CAF', 'EAF', 'SAF', 'EUR', 'NAM', 'CAM', 'SAM', 'POL'];

  var SUBREGION_TO_REGION = {
    'Polynesia': 'PAC', 'Melanesia': 'PAC', 'Micronesia': 'PAC',
    'Australia and New Zealand': 'ANZ',
    'Central Asia': 'CAS', 'Southern Asia': 'SAS', 'Eastern Asia': 'EAS', 'South-Eastern Asia': 'SEA',
    'Western Asia': 'MEA',
    'Northern Africa': 'NAF', 'Western Africa': 'WAF', 'Middle Africa': 'CAF', 'Eastern Africa': 'EAF', 'Southern Africa': 'SAF',
    'Northern Europe': 'EUR', 'Western Europe': 'EUR', 'Southern Europe': 'EUR', 'Eastern Europe': 'EUR', 'Central Europe': 'EUR', 'Southeast Europe': 'EUR',
    'North America': 'NAM', 'Northern America': 'NAM', 'Central America': 'CAM', 'Caribbean': 'CAM', 'South America': 'SAM'
  };
  // Country-level overrides of the UN-style subregion grouping.
  var ISO_REGION_OVERRIDE = { MN: 'CAS', IR: 'MEA', ZM: 'SAF', ZW: 'SAF', MW: 'SAF', MZ: 'SAF', MX: 'CAM', AQ: 'POL', BV: 'POL', HM: 'POL', TF: 'POL', GS: 'POL', CY: 'EUR' };

  function baseRegionFromSub(subregion, region, iso) {
    if (ISO_REGION_OVERRIDE[iso]) return ISO_REGION_OVERRIDE[iso];
    if (region === 'Antarctic') return 'POL';
    return SUBREGION_TO_REGION[subregion] || (region === 'Europe' ? 'EUR' : null);
  }

  // Region for a point given its country/territory ISO2 and base region: handles
  // countries whose polygons span continents (Russia, France, USA, Netherlands, Chile).
  function regionAt(iso, baseRegion, lat, lng) {
    if (iso === 'RU' && (lng > 60 || lng < -160)) return 'SIB';
    if (iso === 'US') {
      if (lng < -150 && lat < 30) return 'PAC';
      return 'NAM';
    }
    if (iso === 'FR') {
      if (lng < -30) return lat < 9 ? 'SAM' : (lat > 40 ? 'NAM' : 'CAM');
      if (lng > 40 && lat < 0) return 'EAF';
      if (lng > 150 || lng < -140) return 'PAC';
    }
    if (iso === 'NL' && lng < -30) return 'CAM';
    if (iso === 'CL' && lng < -100) return 'PAC';
    return baseRegion;
  }

  function continentOf(region) { return REGIONS[region] ? REGIONS[region].cont : null; }

  var toRad = Math.PI / 180, toDeg = 180 / Math.PI;

  function distanceKm(lat1, lng1, lat2, lng2) {
    var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function bearingDeg(lat1, lng1, lat2, lng2) {
    var y = Math.sin((lng2 - lng1) * toRad) * Math.cos(lat2 * toRad);
    var x = Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
      Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos((lng2 - lng1) * toRad);
    return (Math.atan2(y, x) * toDeg + 360) % 360;
  }

  var COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  function compass(deg) { return COMPASS[Math.round(deg / 45) % 8]; }

  // Point at a given distance/bearing (used to probe for coastlines near targets).
  function destination(lat, lng, km, deg) {
    var d = km / EARTH_R, b = deg * toRad, p1 = lat * toRad, l1 = lng * toRad;
    var p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    var l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return [p2 * toDeg, ((l2 * toDeg + 540) % 360) - 180];
  }

  function distanceScoreFloat(km) {
    if (km >= SCORING.maxDistance) return km < 16750 ? 0.01 : 0;
    return Math.exp(-(km / SCORING.maxDistance) * SCORING.k);
  }
  function distanceScore(km) {
    return Math.round(Math.max(0, Math.min(100, 100 * distanceScoreFloat(Math.round(km)))));
  }

  /*
   * opts: { km, tapCountry, targetCountry, tapContinent, targetContinent }
   * Countries are polygon ids (null = ocean / unknown). Returns { score, distanceScore, tier }.
   */
  function roundScore(opts) {
    var ds = distanceScore(opts.km);
    var floor = 0, tier = 'none';
    if (opts.tapCountry && opts.targetCountry && opts.tapCountry === opts.targetCountry) {
      floor = SCORING.countryFloor; tier = 'country';
    } else if (opts.tapCountry && opts.tapContinent && opts.targetContinent && opts.tapContinent === opts.targetContinent) {
      floor = SCORING.continentFloor; tier = 'continent';
    }
    var boosted = floor + (ds / 100) * (100 - floor);
    var score = Math.round(Math.max(ds, Math.min(boosted, SCORING.floorCap)));
    return { score: score, distanceScore: ds, tier: tier, boost: score - ds };
  }

  // ── Country polygons: bounding boxes + even-odd ray casting on lng/lat ──
  function CountryIndex(features, idFn) {
    this.items = [];
    for (var i = 0; i < features.length; i++) {
      var f = features[i];
      if (!f.geometry) continue;
      var polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] :
        f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
      var parts = [];
      for (var p = 0; p < polys.length; p++) {
        var minX = 999, minY = 999, maxX = -999, maxY = -999;
        var rings = polys[p].map(unwrapRing);
        for (var r = 0; r < rings.length; r++) {
          for (var c = 0; c < rings[r].length; c++) {
            var pt = rings[r][c];
            if (pt[0] < minX) minX = pt[0]; if (pt[0] > maxX) maxX = pt[0];
            if (pt[1] < minY) minY = pt[1]; if (pt[1] > maxY) maxY = pt[1];
          }
        }
        parts.push({ rings: rings, bbox: [minX, minY, maxX, maxY] });
      }
      this.items.push({ id: idFn(f), feature: f, parts: parts });
    }
  }
  // Rings that cross the antimeridian (Russia's Chukotka, Fiji) jump from +180 to -180;
  // shift their western half by +360 so the ring is continuous. Antarctica's ring runs
  // along the pole edge on purpose, so rings reaching the pole are left alone.
  function unwrapRing(ring) {
    var crosses = false, minLat = 90;
    for (var i = 0; i < ring.length; i++) {
      if (ring[i][1] < minLat) minLat = ring[i][1];
      if (i > 0 && Math.abs(ring[i][0] - ring[i - 1][0]) > 180) crosses = true;
    }
    if (!crosses || minLat < -85) return ring;
    return ring.map(function (pt) { return [pt[0] < 0 ? pt[0] + 360 : pt[0], pt[1]]; });
  }
  function ringsContain(rings, x, y) {
    var inside = false;
    for (var r = 0; r < rings.length; r++) {
      var ring = rings[r];
      for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
      }
    }
    return inside;
  }
  function itemContains(it, lat, lng) {
    for (var p = 0; p < it.parts.length; p++) {
      var b = it.parts[p].bbox;
      if (lat < b[1] || lat > b[3]) continue;
      if (lng >= b[0] && lng <= b[2] && ringsContain(it.parts[p].rings, lng, lat)) return true;
      if (b[2] > 180 && lng < 0 && lng + 360 >= b[0] && lng + 360 <= b[2] &&
          ringsContain(it.parts[p].rings, lng + 360, lat)) return true;
    }
    return false;
  }
  CountryIndex.prototype.lookup = function (lat, lng) {
    for (var i = 0; i < this.items.length; i++) if (itemContains(this.items[i], lat, lng)) return this.items[i];
    return null;
  };
  // Whether one item holds the point or lies within maxKm of it.
  CountryIndex.prototype.containsNear = function (id, lat, lng, maxKm) {
    var it = this.byId(id);
    if (!it) return false;
    if (itemContains(it, lat, lng)) return true;
    for (var km = 3; km <= maxKm; km += 4) {
      for (var b = 0; b < 360; b += 30) {
        var q = destination(lat, lng, km, b);
        if (itemContains(it, q[0], q[1])) return true;
      }
    }
    return false;
  };
  // Like lookup, but if the point is just offshore (coarse coastline) probe nearby.
  CountryIndex.prototype.lookupNear = function (lat, lng, maxKm) {
    var hit = this.lookup(lat, lng);
    if (hit) return hit;
    for (var km = 3; km <= (maxKm || 25); km += 4) {
      for (var b = 0; b < 360; b += 30) {
        var q = destination(lat, lng, km, b);
        hit = this.lookup(q[0], q[1]);
        if (hit) return hit;
      }
    }
    return null;
  };
  CountryIndex.prototype.byId = function (id) {
    for (var i = 0; i < this.items.length; i++) if (this.items[i].id === id) return this.items[i];
    return null;
  };

  // ── Provinces / states for the countries MapTap outlines them in ──
  // features: GeoJSON features with properties { c: ISO2, n: name }.
  function Regions(features) {
    var byC = {};
    for (var i = 0; i < features.length; i++) {
      var c = features[i].properties.c;
      (byC[c] = byC[c] || []).push(features[i]);
    }
    this.idx = {};
    for (var k in byC) this.idx[k] = new CountryIndex(byC[k], function (f) { return f.properties.n; });
  }
  function regionResult(iso, it) { return it ? { n: it.id, c: iso, feature: it.feature } : null; }
  // The province holding the point. `nearKm` lets a coastal point that the
  // simplified coastline leaves just offshore still find one.
  Regions.prototype.at = function (iso, lat, lng, nearKm) {
    var ix = iso && this.idx[iso];
    if (!ix) return null;
    return regionResult(iso, nearKm ? ix.lookupNear(lat, lng, nearKm) : ix.lookup(lat, lng));
  };
  function foldName(s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+(province|state|oblast|krai|islands)$/, '').trim();
  }
  // A province the place's own name declares ("Kaifeng, Henan Province, China",
  // "Surabaya, Java, Indonesia"), provided it lies within 60 km of the point so a
  // same-named place elsewhere can't misfire.
  Regions.prototype.named = function (iso, name, lat, lng) {
    var ix = iso && this.idx[iso];
    if (!ix || !name) return null;
    var parts = String(name).split(',').slice(1);
    for (var i = 0; i < parts.length; i++) {
      var want = foldName(parts[i]);
      if (!want) continue;
      for (var j = 0; j < ix.items.length; j++) {
        var it = ix.items[j];
        if (foldName(it.id) === want && ix.containsNear(it.id, lat, lng, 60)) return regionResult(iso, it);
      }
    }
    return null;
  };
  // As MapTap does: a declared province wins (simplified outlines put some border
  // towns on the wrong side); otherwise the one at the point, or within 20 km.
  Regions.prototype.forPlace = function (iso, name, lat, lng) {
    return this.named(iso, name, lat, lng) || this.at(iso, lat, lng, 20);
  };

  // ── The name shown in the prompt, written as MapTap writes it ──
  // MapTap names the province before you tap, for the countries it outlines them in:
  // "Pune, Maharashtra, India", "Chicago, Illinois, USA", "Banda Aceh, Sumatra, Indonesia",
  // and the UK nation in place of the country ("Plymouth, England").
  var COUNTRY_LABEL = { US: 'USA', GB: null };   // null: the nation stands in for the country
  var COUNTRY_ALIASES = {
    US: ['usa', 'us', 'u.s.', 'u.s.a.', 'united states', 'united states of america', 'america'],
    GB: ['uk', 'u.k.', 'united kingdom', 'great britain', 'britain'],
    CN: ['prc', "people's republic of china"], RU: ['russian federation']
  };
  var REGION_ALIASES = { 'd.c.': 'district of columbia', 'dc': 'district of columbia' };
  function plainFold(s) { return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(); }
  function looseName(s) {
    return plainFold(s).replace(/\bst\.?(?=\s|-)/g, 'saint').replace(/[-.'\s]+/g, ' ').trim();
  }
  function sameRegion(seg, region) {
    var a = foldName(seg), b = foldName(region);
    return a === b || REGION_ALIASES[plainFold(seg)] === plainFold(region);
  }
  /*
   * name: the place's own name ("Houston, Texas", "Beijing, China", "London, United Kingdom").
   * region: the province/state it lies in (null if MapTap doesn't outline any there).
   * countryName: the country's full name. Returns the name with the province spelt out.
   */
  function promptName(name, iso, region, countryName) {
    if (!region || !name) return name;
    var parts = String(name).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var head = parts[0], label = region;
    var country = Object.prototype.hasOwnProperty.call(COUNTRY_LABEL, iso) ? COUNTRY_LABEL[iso] : countryName;
    var aliases = (COUNTRY_ALIASES[iso] || []).concat(countryName ? [plainFold(countryName)] : []);
    var mids = parts.slice(1).filter(function (seg) {
      if (sameRegion(seg, region)) { label = seg; return false; }   // keep the name's own spelling
      return aliases.indexOf(plainFold(seg)) < 0;
    });
    var out = [head].concat(mids);
    // "Beijing, China", not "Beijing, Beijing, China" (nor "St. Petersburg, Saint Petersburg").
    if (looseName(head) !== looseName(label)) out.push(label);
    if (country) out.push(country);
    return out.join(', ');
  }

  function fmtKm(km) {
    if (km < 1) return '<1 km';
    if (km < 10) return km.toFixed(1) + ' km';
    return Math.round(km).toLocaleString('en-US') + ' km';
  }

  var api = {
    SCORING: SCORING, MULTIPLIERS: MULTIPLIERS, REGIONS: REGIONS, REGION_ORDER: REGION_ORDER,
    baseRegionFromSub: baseRegionFromSub, regionAt: regionAt, continentOf: continentOf,
    distanceKm: distanceKm, bearingDeg: bearingDeg, compass: compass, destination: destination,
    distanceScore: distanceScore, roundScore: roundScore, CountryIndex: CountryIndex, Regions: Regions, promptName: promptName, fmtKm: fmtKm
  };
  root.TTMGeo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
