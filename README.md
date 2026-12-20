# TapTheMap

A personal practice site for the daily tap-the-globe geography game. You get a place name, tap where it is on a 3D globe, and score up to 100 points by distance. The goal is a **950+ day**, every day.

Practice leans toward weak spots: the Pacific islands, Central & South Asia, Africa south of the Sahara, and the far-flung overseas territories.

## Modes

- **5-round game**: five places, rounds weighted ×1 ×1 ×2 ×3 ×3, scored out of 1000. Picks lean toward your weakest regions.
- **Smart review**: spaced repetition. Places you miss come back after 10 minutes, then 1 day, 3 days, 1 week and longer as you nail them (95+, about 250 km). A miss inside a session reappears a few places later.
- **Region drill**: endless places from one region, or from all your focus regions.

Every region has an **adaptive level** from 1 to 5. Average 88+ over 10 rounds and harder places unlock; drop below 60 and it eases off.

As in MapTap, the prompt names the province or state before you tap, for the countries MapTap outlines them in: "Pune, Maharashtra, India", "Houston, Texas, USA", "Ulan-Ude, Republic of Buryatia, Russia", "Lahore, Punjab, Pakistan", and the UK nation in place of the country ("Edinburgh, Scotland").

After each tap you see the distance, points, an arc to the answer, the target country outlined, which country you actually tapped, and (as in MapTap) the province or state outlined in gold for the USA, Canada, Mexico, Brazil, Argentina, the UK nations, Russia, India, China, Indonesia (island groups), Australia and Pakistan, with a ✓/✗ for whether you tapped in the right one, the three nearest well-known towns with distance and direction (e.g. "Lae is 300 km N of Port Moresby"), and a one-line fact.

## Scoring (same rules as the real game's published client code)

| Distance | Points |
|---|---|
| 50 km | 99 |
| 250 km | 95 |
| 500 km | 90 |
| 1,000 km | 81 |
| 2,000 km | 65 |
| 3,000 km | 52 |

- **Formula:** `100 × e^(−3.5 × km / 16,250)`. It's 0 beyond about 16,250 km.
- **Right country:** your score is lifted to at least `25 + 0.75 × score`.
- **Right continent, on land:** your score is lifted to at least `10 + 0.9 × score`.
- **Limits on the lift:** it's capped at 80 and never lowers your score.

## Stats

- **Headline numbers:**
  - real average score;
  - practice average;
  - share of rounds at 95+;
  - right-country rate;
  - the median distance you're off when the country is right ("right country, wrong spot");
  - places mastered.
- **Trend chart:** practice and real scores against the 950 goal line.
- **Region list:** weakest first, with a Drill button for each.
- **Weakest countries**, and your **recent misses**, which can be reviewed in one tap.

**Log score:** paste the game's share text (`www.maptap.gg December 12 / 83🔥 95🎉 … / Final score: 845`), or type the score in. Flag and per-line formats work too.

Once a day is logged, the site looks up that day's five places from MapTap's own daily data file (`maptap.gg/data/this_day_in_history/December13.js`, read as text, never run) and shows each round's place next to its score. Rounds under 95 go into your review queue, and **Practise these** replays the day's places. It only looks up days you have logged, so it can't show a game you haven't played. Older files without dated entries (before about autumn 2026) are skipped.

All data stays in your browser's `localStorage`. Use **Settings → Export backup** to move it to another device.

## Running it

It's a static site with no build step. Any static host works, GitHub Pages included. You can also just open `index.html` in a browser.

```sh
npm run serve        # http://localhost:8080
npm test             # scoring + share-parser checks
```

## Data

`data/places.js` (about 2,200 places), `data/countries.js`, `data/islands.js` (small remote islands that get a glow), `data/regions.js` (province and state outlines) and `assets/earth-base.js` (the globe image as data, used only when the page is opened as a file) are generated:

```sh
npm install
curl -L -o tools/ne_10m_populated_places_simple.geojson \
  https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_10m_populated_places_simple.geojson
for f in ne_10m_land ne_10m_minor_islands; do
  curl -L -o tools/$f.geojson https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/$f.geojson
done
# 40 MB, too big for jsDelivr, so fetch it from GitHub:
curl -L -o tools/ne_10m_admin_1_states_provinces.geojson \
  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
npm run build:data
```

- **Hand-curated places:** `tools/curated.js` holds about 640 landmarks, natural wonders, islands, national parks and overseas territories, each with a short fact. Add rows there and rebuild.
- **Cities:** [Natural Earth](https://www.naturalearthdata.com/) populated places. The focus regions get deeper coverage.
- **Borders and country detection:** Natural Earth 1:50m via [world-atlas](https://github.com/topojson/world-atlas).
- **Provinces and states:** Natural Earth 1:10m admin-1, simplified by `tools/build-regions.js` (uses mapshaper) into `data/regions.js`. Indonesia is grouped into islands and the UK into its four nations, the way MapTap outlines them. Pakistan (added to MapTap's reveal in December 2026) has its four provinces plus Gilgit-Baltistan, Azad Kashmir and Islamabad, with the old tribal areas inside Khyber Pakhtunkhwa.
- **Country names and regions:** [world-countries](https://github.com/mledoze/countries).
- **Imagery:** [Sentinel-2 cloudless 2024](https://s2maps.eu) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024), licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), so this site must stay non-commercial. It is loaded as zoomable map tiles from EOX (about 10 m per pixel, so rivers, cities and airports show). `assets/earth-base.jpg` is the same imagery as one whole-globe picture, reprojected by `tools/build-base.py` (`python3 tools/build-base.py`, needs Pillow and numpy, then `npm run build:data`). It sits under the tiles while they load and is all you see offline. It is a derivative under the same licence.
- **Island glow:** small islands at least 100 km from larger land, from Natural Earth 1:10m land and minor islands. Turn it off in Settings to match the real game's look.
- **Globe rendering:** [globe.gl](https://github.com/vasturiano/globe.gl), with small fixes to its map-tile engine (tiles across the date line, retrying failed tiles) applied by `tools/build-data.js`.

TapTheMap is an independent practice tool and isn't affiliated with MapTap.
