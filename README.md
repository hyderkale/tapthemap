# TapTheMap

A personal practice site for the daily tap-the-globe geography game. You get a place name, tap where it is on a 3D globe, and score up to 100 points by distance. The goal is a **950+ day**, every day.

Reviews and drills lean toward weak spots: the Pacific islands, Central & South Asia, Africa south of the Sahara, and the far-flung overseas territories.

## Modes

- **5-round game**: five places, rounds weighted ×1 ×1 ×2 ×3 ×3, scored out of 1000. The places, their mix and their order follow MapTap's real games of the past year ([how](#how-the-5-round-game-picks-places)), so your practice score should be a fair guide to the real one. It doesn't lean toward your weak spots; the next two modes do.
- **Smart review**: spaced repetition. Places you miss come back after 10 minutes, then 1 day, 3 days, 1 week and longer as you nail them (95+, about 250 km). A miss inside a session reappears a few places later.
- **Region drill**: endless places from one region, or from all your focus regions.

Every region has an **adaptive level** from 1 to 5. Average 88+ over 10 rounds and harder places unlock; drop below 60 and it eases off.

As in MapTap, the prompt names the province or state before you tap, for the countries MapTap outlines them in: "Pune, Maharashtra, India", "Houston, Texas, USA", "Ulan-Ude, Republic of Buryatia, Russia", "Lahore, Punjab, Pakistan", and the UK nation in place of the country ("Edinburgh, Scotland").

After each tap you see the distance, points, an arc to the answer, the target country outlined, which country you actually tapped, and (as in MapTap) the province or state outlined in gold for the USA, Canada, Mexico, Brazil, Argentina, the UK nations, Russia, India, China, Indonesia (island groups), Australia and Pakistan, with a ✓/✗ for whether you tapped in the right one, the three nearest well-known towns with distance and direction (e.g. "Lae is 300 km N of Port Moresby"), and a one-line fact.

## Provinces tab

Learn the states and provinces of Brazil, Argentina, China, India, Canada and Russia, and also the USA, Mexico, Australia, Pakistan, Indonesia (island groups) and the UK (nations). These are the countries MapTap outlines on the reveal. Learn the provinces first and the cities in them get much easier.

- **MapTap only** (on by default) shows and quizzes just the provinces that were an answer in MapTap's daily game in the past year: 10 of Brazil's 27 states, 21 of Russia's 85 federal subjects, and so on. Turn it off to see them all. A province's card says how often MapTap used it. A province it hasn't used yet can still turn up in a future game.
- **Explore**: there's no score and nothing is recorded. Spin and zoom the globe freely. Every province is tinted so neighbours never share a colour, and names appear as you zoom in. Tap a province, or pick it from **☰ List** (which has search), to see its capital (marked on the globe), size, the provinces it borders (tap one to jump there) and its main cities. **Names** and **Colours** turn the labels and tints off, so you can test yourself by eye.
- **Tap quiz**: a province is named and you tap it. A miss outlines what you tapped in red and the answer in gold, with how far off and in which direction you were. Turn on **Hide borders** to make it harder.
- **Name quiz**: a province lights up and you pick its name from four. The wrong answers are mostly its neighbours.

Each quiz round is 10 provinces of one country. It starts with the provinces due for review, then new ones: those MapTap uses most first, then the biggest, because the big shapes anchor the small ones. A miss comes back a few questions later. Two right answers in a row count as **learned**, and each country's chip shows how many you've learned (e.g. `Brazil 4/10`). Learned provinces come back after a day, 3 days, a week and so on.

## How the 5-round game picks places

MapTap's places are chosen by hand to fit "this day in history" stories, so nothing can say exactly which five come next. The habits behind them are clear, though. `tools/build-maptap-model.js` learns them from past games, and `js/maptap-model.js` draws games with the same habits:

- **Easy to hard.** Since late August 2026, round 1 is mostly big, famous cities (nearly half in Europe) and round 5 mostly obscure places all over the world. What counts is how well known a place is, not its size alone: since late August, round 5 in the US, Canada or Australia has only been somewhere under 100,000 people, while in China it can be a city of ten million. The model learns this separately for English-speaking countries, the rest of Europe, and everywhere else. Before that, it ran from US and European towns to far-off capitals, so older games count for less.
- **Early places stay early.** A place MapTap has used three times or more, always in rounds 1–3 (Los Angeles, Tokyo, Paris, Chicago...), never turns up in rounds 4 or 5. Since August that held for all 43 such returns.
- **One US place a day at most**, on a bit over half of days. Other countries rarely come up twice in a day either.
- **Places rest** for a month or two before they're used again, so places you've seen lately are skipped.
- **Last year's date.** About 1 round in 7 returns to a place used on the same date a year earlier (chance alone would give 1 in 140). The game copies this from 1 January 2027, when it has a year to look back on.
- Weekday makes no difference.

**Checked on games it hadn't seen.** Taught only from days before 6 November 2026, it was compared with the 45 real games from then to 20 December:

| | MapTap | New picker | Old picker |
|---|---|---|---|
| Round 1 in Europe | 47% | 42% | 4% |
| Typical town size, round 1 → round 5 | 1.0M → 160k | 1.0M → 290k | not measured |
| The same for rounds 4–5 in English-speaking countries | 97k | 28k | not measured |
| Days with a country twice | 4% | 8% | 17% |
| Mix of regions wrong, by round (about 20% is luck with 45 games) | – | 18–28% | 48–62% |
| MapTap's places within 25 km of one it can pick | – | 84% | 61% |

The real place's region is among the forecast's top three for that round 52% of the time, and its country in the top ten 36% of the time. The site's own version has also learned from those 45 games, which brings its round 5 towns to about 225k, against MapTap's 246k since August. **Stats → MapTap forecast** shows these odds for today.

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

All data, including province quiz progress, stays in your browser's `localStorage`. Use **Settings → Export backup** to move it to another device.

## Running it

It's a static site with no build step. Any static host works, GitHub Pages included. You can also just open `index.html` in a browser.

```sh
npm run serve        # http://localhost:8080
npm test             # scoring + share-parser checks
```

## Data

`data/places.js` (about 2,200 places), `data/countries.js`, `data/islands.js` (small remote islands that get a glow), `data/regions.js` (province and state outlines), `data/provinces.js` (each province's capital, neighbours, size, label point and main cities, for the Provinces tab) and `assets/earth-base.js` (the globe image as data, used only when the page is opened as a file) are generated:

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
- **Province details:** `tools/build-provinces.js` builds these from `data/regions.js`. Capitals are Natural Earth's admin-1 capitals inside each province. A short list in the script fixes the ones it gets wrong or leaves out (Moscow Oblast → Krasnogorsk, Andhra Pradesh → Amaravati, Río Negro → Viedma) and modernises old spellings (Shenyeng → Shenyang, Archangel → Arkhangelsk). For Indonesia's island groups and the UK's nations it gives the main city instead. Label points come from mapshaper's `-points inner`. `npm test` checks that each label and capital lies in its own province.
- **Provinces MapTap uses:** `data/maptap-provinces.js` holds, for each province, how many times it was the answer in MapTap's daily game over a stretch of past days (now 1 January to 20 December 2026). It keeps totals only, with no places or dates, and the script refuses today and later so it can't spoil a game. It isn't part of `build:data`; refresh it now and then with `node tools/build-maptap-provinces.js FROM TO` (dates as YYYY-MM-DD, a year at most).
- **How MapTap picks:** `data/maptap-model.js` holds the habits described above, plus about 4,000 places to draw from: all those MapTap used in the past year, and similar ones from [GeoNames](https://www.geonames.org/) (CC BY 4.0). It has names, points and counts, none of MapTap's stories. It isn't part of `build:data`. To refresh it, download `cities1000.zip` (unzip it) and `admin1CodesASCII.txt` from <https://download.geonames.org/export/dump/> into a folder and run `node tools/build-maptap-model.js FROM TO FOLDER`. Add `--backtest` to repeat the check above without writing anything. Like the province counts, it refuses today and later.
- **Country names and regions:** [world-countries](https://github.com/mledoze/countries).
- **Imagery:** [Sentinel-2 cloudless 2024](https://s2maps.eu) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024), licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), so this site must stay non-commercial. It is loaded as zoomable map tiles from EOX (about 10 m per pixel, so rivers, cities and airports show). `assets/earth-base.jpg` is the same imagery as one whole-globe picture, reprojected by `tools/build-base.py` (`python3 tools/build-base.py`, needs Pillow and numpy, then `npm run build:data`). It sits under the tiles while they load and is all you see offline. It is a derivative under the same licence.
- **Island glow:** small islands at least 100 km from larger land, from Natural Earth 1:10m land and minor islands. Turn it off in Settings to match the real game's look.
- **Globe rendering:** [globe.gl](https://github.com/vasturiano/globe.gl), with small fixes to its map-tile engine (tiles across the date line, retrying failed tiles) applied by `tools/build-data.js`.

TapTheMap is an independent practice tool and isn't affiliated with MapTap.
