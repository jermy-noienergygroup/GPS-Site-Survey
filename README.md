# GPS Site Survey

A phone web app for surveying exterior lighting: walk up to a fixture, tap **PIN HERE**, pick the style, and get counts, a list and a map.

Live at: https://jermy-noienergygroup.github.io/GPS-Site-Survey/

## Using it

1. Open the link on your phone and add it to the home screen (Chrome: ⋮ → Add to Home screen / Install app). Allow location when asked.
2. **New survey**: name it, add the fixture and pole styles for this site (comma separated works), and optionally lots or zones. Each style has **heads per unit** and a **lamp type** (LED, MH, HPS). Both are guessed from the name ("38ft pole 2 Head LED" → 2 heads, LED); check them before you start.
3. **Survey screen**: the map is on top with your live position. The badge shows GPS accuracy (green ≤16ft, yellow ≤40ft, red worse). The chip next to it is the current lot; tap it to switch lots or add one.
4. **PIN HERE** saves your position at the moment you tap, then opens the pin sheet:
   - Tap a style once per fixture at that spot (tap Shoebox twice = 2pcs). Use − / + to fix counts.
   - **+ New style** adds a style to this survey for all later pins.
   - **More details** (collapsed) has wattage, height, **heads with a different lamp** (e.g. 1 MH head on an LED pole), condition, a "took a photo" check and notes. Recent wattages and heights show as one-tap chips.
5. Tap a pin on the map → **Edit** to change it, move it on the map, re-pin it where you stand, or delete it.
6. **☰ menu**:
   - **List and totals**: pcs-first counts by lot and overall, plus every pin.
   - **Match photos**: take photos with your normal camera. Afterward, pick them here and each one is linked to a pin by its GPS location or time. Photos stay in your camera roll; only file names are saved.
   - **Export and backup**: a **map PDF** (tap *Add photos from camera roll* first to include photos: they are matched to pins by file name, time and GPS, shown on the map as a badge when within 25ft of their pin or as a camera icon with a line when farther, as callouts around the map, and on photo pages; nothing is stored) (satellite or street) with numbered pins, shaded lots, legend, scale and north arrow, followed by the summary and pin list; copy or share the summary; download or share the KML (Google Earth / My Maps), CSV, or a backup file.
   - **Edit survey**: rename, add or remove styles and lots (only unused ones can be removed), delete the survey.

## Where the data lives

Surveys are saved in the phone's browser storage only. The ☰ button shows an amber dot and the survey list shows "Not backed up" when there are changes since the last backup; the first screen also says whether the phone keeps the storage permanently. Nothing is sent to GitHub or any server. Clearing the browser's site data deletes them, so **export a backup** after each survey (Export → Backup). Restore it from the first screen on any phone.

The app works with no signal once it has been opened online once. Map tiles you have already looked at are cached; new areas need signal, but pinning works without the map.

## Files

| File | What it is |
|---|---|
| `index.html` | Page layout |
| `css/app.css` | Styling |
| `js/app.js` | Screens, map, GPS, pin sheet, photos, exports |
| `js/pdf.js` | Map PDF: stitches map tiles onto a canvas, draws pins/lots/legend, adds summary pages |
| `js/vendor/pdf-lib.esm.min.js` | [pdf-lib](https://pdf-lib.js.org) 1.17.1 (MIT), bundled so PDFs work offline |
| `js/logic.js` | Counts, summary text, CSV, KML, photo matching, EXIF reader (no browser code; tested) |
| `sw.js` | Offline caching. **Bump `VERSION` when you change app files.** |
| `manifest.webmanifest`, `icons/` | Home-screen install |
| `tests/` | `node tests/test-logic.mjs` for logic; `ui-check.mjs`, `ui-v2-check.mjs` and `pdf-check.mjs` are Playwright smoke tests. Never commit real survey backups here: the repo is public. |

No build step: GitHub Pages serves the files as they are. Map: [Leaflet](https://leafletjs.com) from unpkg; satellite imagery from Esri World Imagery, street map from OpenStreetMap. Both tile sources have usage terms; light use like this is normally fine, but heavy commercial use of Esri imagery officially calls for an ArcGIS account.

## GitHub Pages setup

Repo → Settings → Pages → Source: **Deploy from a branch** → Branch: **main**, folder **/(root)** → Save.

## Data format

Surveys are saved as schema 2 (see the comment at the top of `js/logic.js`). Older saves and backups are upgraded automatically when they load (`migrateProject`): heads and lamp are guessed from style names and flagged for checking in Edit survey.
