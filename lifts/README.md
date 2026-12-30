# Open lifts

How many lifts are open in each ski area of the app. `.github/workflows/lifts.yml` runs `lifts.mjs` four times a day and
puts the result, one small file, on the branch `open-lifts`:
https://raw.githubusercontent.com/1cut/sloperuns/open-lifts/lifts.json

- **Source:** LiftRadar, https://liftradar.eu, under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Changed here: its
  resorts are added up to the app's ski areas, and left out where they do not match.
- **Published: France only,** since 30 December 2026 (`COUNTRIES` in `lifts.mjs`). Another country is added there once the app
  opens it and its sources allow it. Nothing that LiftRadar has from infosnow, whose terms forbid passing it on without
  written permission, is published for any country (`BARRED`); most Swiss lists come from there.
- **`areas.json`** has all four countries and says which LiftRadar resorts make up an area, and how many lifts the app's map has there.
- **What is left out:** an area where a resort has no report, where the report is older than 36 hours, or whose number of
  lifts is more than a quarter (and more than three lifts) away from the map's; and one whose resorts were read on
  different days. Each run prints which and why.
- **Not in `areas.json`:** areas LiftRadar has no list of their own for (Chamonix is one list there), and Megève, Madonna di
  Campiglio and Espace Diamant, whose resorts list the same lifts twice. Those three could be added from LiftRadar's
  lift-by-lift files.
- **When it goes wrong:** the run fails and the last file stays. The app stops showing a count the day after it was read.
- **Another source:** make the same `lifts.json` from it. The app needs no change.
- **Test:** `node --test lifts/lifts.test.mjs`. Try it by hand with a saved copy of the list, so as not to ask twice in an hour:
  `node lifts/lifts.mjs out list.json`.
