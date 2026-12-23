# GPS Site Survey

A phone web app for surveying exterior lighting: walk up to a fixture, tap **PIN HERE**, pick the style, and get counts, a list and a map.

Live at: https://jermy-noienergygroup.github.io/GPS-Site-Survey/

## Using it

1. Open the link on your phone and add it to the home screen (Chrome: ⋮ → Add to Home screen / Install app). Allow location when asked.
2. **New survey**: name it, add the fixture and pole styles for this site (one at a time; a name can have commas in it), and optionally lots or zones (comma separated works). Each style has its **usual heads** and an optional **lamp type** (LED fixture, LED bulb, LED retrofit, MH, HPS; plain "LED" in a name means a full LED fixture; leave it blank when it doesn't matter). Both are guessed from the name ("38ft pole 2 Head LED" → 2 heads, LED); check them before you start.
3. **Survey screen**: the map is on top with your live position. The badge shows GPS accuracy (green ≤16ft, yellow ≤40ft, red worse). The chip next to it is the current lot; tap it to switch lots or add one.
4. **PIN HERE** saves your position at the moment you tap, then opens the pin sheet:
   - When GPS is weak (worse than ±40ft), there is also a *Save and place it on the map* button.
   - Tap a style to select it; tap it again to unselect.
   - − / + counts **heads** when the style name has the word "pole", and **pieces** for everything else. The other number is under More details, for the rare spot that needs it.
   - Every card has the same layout on every job, following the usual way of describing a fixture (size, heads or bulbs, bulb type, mounting): a colored strip with the bulb type, the fixture's name, then size, heads or bulbs (2 or more), wattage, flood or spot, and mounting style. For example "30ft square pole, 2 square head shoebox, MH, right angle arm". Word order and commas don't matter. Heights go from light to dark at 15, 20, 25 and 30ft. Only the card is shortened; lists and exports keep the full name. The look is in `js/cards.js`, the words in `styleCard` in `js/logic.js`.
   - **📷 Photo spot** marks a place for notes and photos only (a lot overview, a sign). It shows as a blue camera tile, is left out of pin counts and totals, and gets its own "Photo spots" section.
   - **+ New style** adds a style to this survey for all later pins.
   - **📷 Photo taken** sits beside More details, one tap on any pin.
   - **More details** (collapsed) has wattage, height, **heads with a different lamp** (this changes the lamp on heads already counted; for an extra fixture on the same pole, tap its card too), condition and notes. Recent wattages and heights show as one-tap chips.
5. Tap a pin on the map → **Move** to slide the map until the crosshair is on the right spot, or **Edit** to change it, re-pin it where you stand, or delete it.
6. **☰ menu**:
   - **List and totals**: pcs-first counts by lot and overall, plus every pin.
   - **Finish and share**: *Finish survey* makes the map PDF and, with OneDrive connected, saves everything there in one tap. *Send one file* has each file on its own. The files are a **map PDF** (satellite or street) with numbered pins, shaded lots, legend, scale and north arrow, then the summary, pin table and photo pages; the summary as text; KML (Google Earth / My Maps); CSV; and a backup file.
     - **Photos are linked here and only here.** Tap *Add photos from camera roll* before downloading the PDF. Each photo is matched to a pin by time, or by GPS when it was clearly taken elsewhere. The links are saved to the pins, and *Review matches* lets you change any. Within 25ft of its pin a photo shows as a badge on the pin; farther away it gets its own camera icon with a line to the pin. Up to 6 appear as callouts around the map. The photos themselves are never stored in the app, so pick them again for each new PDF.
   - **Edit survey**: rename, add or remove styles and lots (only unused ones can be removed), delete the survey.

## Where the data lives

Surveys are saved in the phone's browser storage. The ☰ button shows an amber dot and the survey list shows "Not backed up" when there are changes since the last backup, and a daily banner offers a one-tap backup; the first screen also says whether the phone keeps the storage permanently. Nothing is sent to GitHub or any server, except your own OneDrive if you connect it, and the survey's address (or your location, if you tap *Here*) to New Jersey's address service to check it. Clearing the browser's site data deletes them, so **back up** after each survey:

- **Back up all** (first screen) saves every survey to one file. Finish and share → Send one file saves a single survey.
- **Restore from file** takes either kind, on any phone. It only adds surveys and pins that are missing; nothing on the phone is changed or removed. Pins deleted since the backup come back.
- **Recent changes** lists the last 20 edits and deletions per survey, for 30 days, with an Undo for each. It is kept on that phone.

## OneDrive

Set up in `js/config.js` (an empty `clientId` hides it). Once you sign in with a work account, the app does two things in its own OneDrive folder (Apps):

- **Current surveys:** one file per survey, always its current state. Readable at the top (counts, pins, short change list), with everything needed to carry on underneath. Saved a few seconds after each change. A green dot means everything is saved; *Open from OneDrive* brings a survey back on any phone. Deleting a survey from the phone leaves its file.
- **Completed:** ☰ → Finish and share → *Finish survey* makes the PDF if needed and saves it, the full-size photos chosen for it (named by pin, in a Photos folder), and the summary, KML, CSV and backup file. You can keep editing and finish again.

With no signal, changes and finished files wait on the phone. Microsoft ends browser sign-ins after 24 hours, so the first screen asks you to sign in once a day, before the old sign-in runs out. A file that another phone saved is never written over: the second phone continues in its own file.

**Entra app registration** (once):

1. New registration, `GPS Site Survey`, single tenant.
2. Platform **Single-page application**, redirect URI `https://jermy-noienergygroup.github.io/GPS-Site-Survey/` (exact, with the final slash).
3. API permissions, Microsoft Graph, **delegated**: `Files.ReadWrite.AppFolder`, `offline_access`, `openid`, `profile`. No client secret.
4. Put the Application (client) ID and Directory (tenant) ID in `js/config.js`.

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
| `js/address-check.js`, `js/address.js` | Survey naming and the address check. The second is shared with noi-job-intake |
| `js/cards.js` | The layout of the style cards |
| `js/backup.js` | Backup file, add-only restore, change history and undo (no browser code; tested) |
| `js/history.js` | On-phone storage for recent changes and files waiting for OneDrive |
| `js/onedrive.js`, `js/config.js` | OneDrive sign-in and saving; its settings |
| `sw.js` | Offline caching. **Bump `VERSION` when you change app files.** |
| `manifest.webmanifest`, `icons/` | Home-screen install |
| `tests/` | `node tests/test-logic.mjs` and `node tests/test-backup.mjs` for logic; `ui-backup-check.mjs`, `ui-cards-check.mjs`, `ui-onedrive-check.mjs` (simulated Microsoft servers), `ui-check.mjs`, `ui-v2-check.mjs` and `pdf-check.mjs` are Playwright smoke tests. Never commit real survey backups here: the repo is public. |

No build step: GitHub Pages serves the files as they are. Map: [Leaflet](https://leafletjs.com) from unpkg; satellite imagery from Esri World Imagery, street map from OpenStreetMap. Both tile sources have usage terms; light use like this is normally fine, but heavy commercial use of Esri imagery officially calls for an ArcGIS account.

## GitHub Pages setup

Repo → Settings → Pages → Source: **Deploy from a branch** → Branch: **main**, folder **/(root)** → Save.

## Data format

Surveys are saved as schema 2 (see the comment at the top of `js/logic.js`). Older saves and backups are upgraded automatically when they load (`migrateProject`): heads and lamp are guessed from style names and flagged for checking in Edit survey.
