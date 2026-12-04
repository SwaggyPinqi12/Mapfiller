# Mapfiller

Fill a world map with the places where your photos were taken, using the GPS data embedded in their EXIF. Everything runs locally: photo parsing, reverse geocoding, border data and Leaflet assets are all served by the app itself — **no online APIs and no CDN**.

[中文说明](README.md)

[**Quick start**](#quick-start) · [Features](#features) · [Usage](#usage) · [API](#api)

![Mapfiller main UI](docs/images/screenshot-map.jpg)

## Features

- **Photo folder scanning** — enter one absolute path per line; the server walks the folders recursively and accepts jpg/jpeg/png/tif/tiff/heic/heif/webp/avif. `exifr` reads GPS coordinates. Photos without GPS are skipped but still recorded in the log.
- **Background job with cancel** — progress (processed / total), the current file and a cancel button are available in the sidebar.
- **Incremental merging** — re-scanning only adds cities that are not recorded yet. Existing cities are never duplicated and their enabled/disabled state is preserved.
- **Offline city + country lookup** — cities come from `all-the-cities`, Chinese country names from `world-countries` (`translations.zho`). Well populated cities are preferred over the nearest neighbourhood (Beijing instead of Gulou, Paris instead of a hamlet). Places in the Taiwan region are aggregated into China (CN) for statistics and map display.
- **Tiered filling** — configurable threshold zoom (default 5). Below it, visited countries are filled red with country labels; at or above it, red city dots take over, visited countries keep a desaturated pale tint, and country labels remain.
- **World / China map modes** — switch at the top centre of the map. China mode fits the Chinese extent, shows province boundaries and province fills by default; above the “China city zoom” (default 6) it shows city boundaries and city fills, province borders become noticeably thicker, and visited provinces keep a pale tint. The city list in China mode only shows Chinese cities, grouped by province.
- **City name language** — all Chinese / all English / Chinese for China and English elsewhere (default). Chinese names are built from `china-division` + `pinyin-pro`, with a built-in table for common foreign cities and ambiguous Chinese romanisations. Unknown names fall back to English.
- **Manual management** — cities are grouped by country (by province in China mode) with expandable groups; enable/disable any city; each city has a delete button with confirmation; turn on “manual add” and click anywhere on the map; clear the whole map or one country with a confirmation dialog.
- **Per-scan management** — in a scan log, block (hide but keep, with one-click restore) or delete the cities added by that scan (a re-scan can add them back); the dialog shows how many are currently visible or blocked.
- **Country exclusions** — excluded countries are not filled and are skipped by both scanning and manual adds. Exclusions can be removed at any time.
- **Scan logs** — every scan writes `logs/scan-<timestamp>.json` with each file’s path, GPS, detected city/country, summaries, additions and errors. The sidebar can list logs and open a detail dialog.
- **Atomic persistence** — every write to `data/visited.json` goes to a temporary file first and is then renamed, so a crash cannot leave broken JSON behind.

### City-level view

![City mode](docs/images/screenshot-city.jpg)

### China map mode

Province boundaries and province fills at the default zoom:

![China province mode](docs/images/screenshot-china-province.jpg)

City boundaries and city fills after zooming in, with visited provinces kept pale:

![China city mode](docs/images/screenshot-china-city.jpg)

### Scan log details

![Scan log](docs/images/screenshot-log.jpg)

## Requirements

- Node.js **18+** (developed and verified with Node 24)
- No internet connection at runtime (npm is only needed for the first install)

## Quick start

```bash
npm install
npm start
```

Open <http://localhost:3000>. To use another port:

```bash
PORT=3100 npm start
```

Paste your photo folders into “照片目录与扫描” (one absolute path per line) and press “开始扫描”.

## Usage

### Scanning

1. Enter absolute photo folders such as `D:\Photos\2024` or `/home/me/Pictures`.
2. Start the scan. The job first indexes the folders, then reads EXIF data; progress and the current file update live.
3. When it finishes, the map and city list refresh automatically and the newest log appears in the sidebar.
4. Press “取消扫描” at any time. Already processed photos stay on the map and the log is marked as cancelled.

### Map interaction

- Zoom with the wheel or the bottom-right buttons, drag to pan. Both the zoom level and the fill mode are shown in the top-right corner.
- Switch between “世界地图” and “中国地图” at the top centre; China mode fits the Chinese extent automatically.
- In country mode, click a country to see its city count, clear that country or exclude it.
- Once the threshold zoom is reached, red dots represent cities and visited countries keep a pale rose tint. Click a dot for its names, country, coordinates, sources, date, and a “取消填充” (disable) button.
- In China mode, provinces are filled by default and city boundaries appear after the city zoom, with thicker province outlines. Clicking a province or city shows its visited count; visited provinces stay pale in city mode. The city list only shows Chinese cities grouped by province.
- The initial view can be set through URL parameters, e.g. `/?z=5&lat=47&lng=8`.

### Settings

- **Threshold zoom**: 1–10 (default 5), applied immediately.
- **China city zoom**: 3–10 (default 6). Below it China mode shows provinces, at or above it shows city boundaries.
- **City name language**: `cn-zh-other-en` (default), `all-zh`, `all-en`.

### Manual management

- **Manual add**: with the switch on, clicking the map resolves the nearest major city and adds it. Excluded countries are rejected with a message.
- **Disable a city**: uncheck it in the city list or use the button in its popup.
- **Delete a city**: use the × button on the right of its city-list row; a confirmation removes it from the footprint and a re-scan can add it back.
- **Clear all**: keeps configuration and exclusions; re-scanning photos adds cities back.
- **Clear a country**: removes only that country; a re-scan can restore it.
- **Exclude a country**: existing footprints are hidden but kept in the data file, and new scans/manual adds are skipped. Removing the exclusion shows them again.

### Logs

The sidebar lists scan records from `logs/`. Each detail dialog shows status, start/end time, total files, GPS counts, new cities/countries, errors, scanned folders, detected countries/cities, newly added cities, error messages, and a per-file table (path, GPS, city, country, status).

The “本次新增城市” section also shows the current visible/blocked counts and has block, restore and delete actions for the cities added by that scan. Blocking keeps the records but hides them; the dialog then offers “恢复本次新增城市” to undo the block in one click. Deleting removes them and a later scan can add them back. The dialog refreshes after each action so the inverse action is immediately available.

## How it works

### Offline reverse geocoding

`lib/geo.js` loads ~135k GeoNames places at startup and indexes them in a grid at **4-decimal coordinate precision** (0.01° cells), searched ring by ring.

Taking the nearest place would yield neighbourhoods (Gulou, Eixample, West End). The lookup therefore works in two steps:

1. find the nearest place and its country;
2. within 25 km in that country, score candidates with `sqrt(population) / (distance + 1)` and pick the best.

A photo of Beijing resolves to Beijing, while a photo taken in Versailles still resolves to Versailles.

Cities in the Taiwan region are stored with the country code `CN` (city names such as Taipei and Kaohsiung are kept). Taiwan and the mainland share a single “中国” label on the map, and country statistics, country exclusions and country clearing treat them as one China. Legacy `TW:...` city keys are migrated to `CN:...` on startup.

Chinese names first check the built-in table (common foreign cities, irregular spellings such as Harbin/Lhasa/Ürümqi, ambiguous names such as Suzhou/Fuzhou/Taizhou), then a pinyin index generated from `china-division` provinces/cities/counties, and finally fall back to the English name.

### World map

- Borders come from `world-atlas` `countries-50m.json` (Natural Earth 1:50m), converted with `topojson-client`.
- Features crossing the 180th meridian (Russia, Fiji, Antarctica) are cut with `antimeridian-ts`, avoiding horizontal lines and duplicated copies.
- Antarctica is filled but never stroked (`weight: 0`), preventing a line along the bottom of the map.
- Country labels use `world-countries` approximate centroids; multi-polygon countries get a single label.
- No online tile layer is loaded: the ocean is a dark background and land is drawn from country polygons.

### China map

- Province and city boundaries come from `china-geojson` (MIT, antvis/china-geojson): 34 province features and 455 city/county features, all loaded locally.
- Each footprint city is located in its province and prefecture/county with a ray-casting lookup when state is returned; results are cached at 4-decimal precision. If coastal simplification puts a point outside its province polygon, the city polygon is used to recover the province.
- China mode switches layers by zoom: province boundaries and province fills below the city zoom, then city boundaries and city fills with visited provinces kept pale. Province borders are rendered in a separate pane above the city layer, roughly three times the city line weight.
- Province outlines are rebuilt by merging their city polygons (turf union), so province borders, coastlines and city outer boundaries share the same vertices; the mismatch caused by the different simplification levels of the original province and city files disappears.
- The South China Sea inset rectangle is excluded so it does not draw an empty box in the corner.

### Data and logs

`data/visited.json`:

```json
{
  "cities": {
    "CN:1816670": {
      "key": "CN:1816670",
      "name": "Beijing",
      "nameZh": "北京",
      "countryCode": "CN",
      "countryName": "中国",
      "countryNameEn": "China",
      "lat": 39.9075,
      "lng": 116.39723,
      "enabled": true,
      "sources": ["scan"],
      "addedAt": "2026-12-03T12:56:19.682Z"
    }
  },
  "excluded": [],
  "excludedCountries": [],
  "config": {
    "directories": [],
    "thresholdZoom": 5,
    "chinaCityZoom": 6,
    "cityNameMode": "cn-zh-other-en"
  }
}
```

- `excluded` stores keys of cities that were unchecked.
- `excludedCountries` stores ISO 3166-1 alpha-2 codes.
- `sources` records `scan` and/or `manual`.

Log excerpt:

```json
{
  "status": "completed",
  "directories": ["D:\\Photos\\2024"],
  "totalFiles": 31,
  "gpsCount": 29,
  "noGpsCount": 1,
  "errorCount": 1,
  "addedCityCount": 28,
  "addedCountryCount": 20,
  "cities": [{ "key": "FR:2988507", "name": "Paris", "nameZh": "巴黎", "count": 2 }],
  "addedCities": [{ "key": "FR:2988507", "name": "Paris", "nameZh": "巴黎" }],
  "files": [
    {
      "path": "D:\\Photos\\2024\\paris.jpg",
      "status": "added",
      "gps": { "lat": 48.8566, "lng": 2.3522 },
      "city": { "key": "FR:2988507", "name": "Paris", "nameZh": "巴黎", "countryCode": "FR", "countryName": "法国" }
    }
  ],
  "errors": [{ "path": "D:\\Photos\\2024\\broken.jpg", "message": "Unknown file format" }]
}
```

### Scan jobs

`lib/scanner.js` indexes image files first (`stage: indexing`) and then reads EXIF data file by file (`stage: scanning`). Pending changes are flushed every 20 photos. Completed, cancelled and failed jobs all write a log. Cancellation is a shared flag checked between files; the photo currently being parsed is allowed to finish.

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/world` | Processed world GeoJSON (Chinese names, label points, Antarctica flag) |
| GET | `/api/china` | Processed China province + city GeoJSON, view bounds and label points |
| GET | `/api/state` | Cities (with province/city membership), exclusions, config, stats and the active scan |
| GET | `/api/countries` | All countries, visited countries with counts, exclusions |
| POST | `/api/config` | Update `directories` / `thresholdZoom` / `chinaCityZoom` / `cityNameMode` |
| POST | `/api/scan` | Start a scan: `{ "directories": ["..."] }` (falls back to saved folders) |
| GET | `/api/scan/:id` | Scan progress and result |
| POST | `/api/scan/:id/cancel` | Cancel a running scan |
| GET | `/api/logs` | Latest 100 scan logs |
| GET | `/api/logs/:name` | Full log detail |
| POST | `/api/logs/:name/cities` | Act on cities added by that scan: `block`, `restore` or `delete` |
| POST | `/api/cities` | Add by coordinate: `{ "lat": 48.85, "lng": 2.35 }` |
| POST | `/api/cities/toggle` | Enable/disable: `{ "key": "...", "enabled": false }` |
| POST | `/api/cities/delete` | Delete one city: `{ "key": "..." }` |
| POST | `/api/cities/clear` | `{ "scope": "all" }` or `{ "scope": "country", "countryCode": "FR" }` |
| POST | `/api/exclusions` | `{ "type": "country", "countryCode": "IT", "action": "add" }` |

Errors are returned as `{ "error": "..." }` with an appropriate HTTP status.

## Project layout

```
Mapfiller/
├─ server.js              Express server and API (port 3000, PORT override)
├─ lib/
│  ├─ geo.js              City lookup, country info, world GeoJSON
│  ├─ chinaGeo.js         China province/city boundaries and membership lookup
│  ├─ regions.js          Country display normalisation (Taiwan → China)
│  ├─ cityNames.js        Chinese city names and display modes
│  ├─ scanner.js          Folder walk, EXIF parsing, cancellable jobs
│  ├─ store.js            Atomic persistence and state assembly
│  └─ logs.js             Log read/write with legacy compatibility
├─ public/
│  ├─ index.html          Single page UI
│  ├─ app.js              Leaflet map and sidebar logic
│  └─ style.css           Dark theme
├─ data/                  visited.json (generated at runtime)
├─ logs/                  scan-*.json (generated at runtime)
├─ docs/images/           README screenshots
├─ package.json
├─ README.md
└─ README_en.md
```

## Verification

Tested on Windows with Node 24 and 34 test files (31 with GPS, 1 without GPS, 1 broken, 1 non-image file):

- 30 cities and 20 countries detected (Taipei and Kaohsiung are counted under China); Beijing, Shanghai, Lhasa and Ürümqi resolved to the major city;
- a second scan added 0 cities;
- clearing France and re-scanning added Paris back;
- excluding Italy made the scan skip Italian photos and manual adds of Rome return 409;
- clearing everything kept exclusions and a re-scan restored 28 cities;
- cancelling a 3000-photo scan stopped at 1360 processed files; job and log were marked `cancelled`;
- all three name modes, the threshold switch, manual map adding, city checkboxes and the log dialog were exercised through the UI;
- per-scan block/restore/delete actions, country group expand/collapse, and the top-right zoom badge were exercised through the UI; blocking can be undone with one click;
- China mode was verified with an isolated 36-city fixture: it fits China, shows 34 province labels and province fills by default, switches to city boundaries at zoom 6 with 29 visited city labels, keeps visited provinces pale, and restores the original world view when switching back;
- city-list delete buttons remove individual cities after confirmation; China mode shows only Chinese cities grouped by province, and switching back restores country groups;
- province outlines are clearly thicker than city outlines in China city mode; province outlines are rebuilt from city polygons so the coastline/national border aligns with city outer boundaries;
- homophonous Chinese places are disambiguated by coordinates (Taizhou/Taizhou, Suzhou/Suzhou, Fuzhou/Fuzhou, Fuyang/Fuyang, ...) and missing names such as Lanxi, Lanjiang, Wuyuan, Jishui, Yuhu, Songyang and Ziyang were fixed.

## Known limitations

- Fully offline, so there is no OSM basemap; the ocean is a solid colour and land comes from country polygons.
- City/country data comes from GeoNames; extremely remote spots (e.g. Machu Picchu) resolve to the closest place in the database.
- HEIC/HEIF/AVIF EXIF support depends on `exifr` and the file encoding.
- Logs keep absolute local paths; moving the photo folders does not rewrite old logs.

## Possible next steps

Timeline filters, JSON/GeoJSON/KML import-export, user-editable translations, full UI localisation, drag-and-drop photos, file hash deduplication, scan ignore rules, automatic backups, city search, statistics dashboard, light theme, offline OSM tiles.

## License

MIT
