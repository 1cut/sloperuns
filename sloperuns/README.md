# sloperuns

Live data for the ski atlas: a forecast, the snow report and the open or closed status of lifts and pistes
for each ski area the atlas shows.

## What it does

`collect.mjs` reads `feeds.json` (the atlas's ski areas, their villages and which resort bulletins belong
to them) and writes one small JSON file per ski area, plus `index.json`, to the `live` branch of this
repository. That branch holds a single commit, replaced on every run, so the repository does not grow.

The workflow in `.github/workflows/collect.yml` runs it once a day at 14:07 UTC, and it can be started by hand
from the Actions tab ("Run workflow").

The repository keeps the collector as one zip file: the workflow unpacks `collect.mjs` and `feeds.json` from
it on every run. To update the collector, upload the new zip. The file name does not matter, and an older zip
left behind does no harm: the workflow takes the zip whose collector has the highest version number.

The atlas covers France, Switzerland, Italy and Austria: 145 ski areas, 216 villages. Every village gets a
forecast. The bulletin service covers France and two Italian resorts, so elsewhere there is no snow report
and no open or closed list. A run takes about three minutes: the forecast requests are paced to stay under
the weather service's limit of 600 points a minute.

Nothing here needs a key, a login or a secret. The workflow's only permission is to push to this repository,
and the only outside code it runs is GitHub's own checkout action, pinned to one commit.

## Sources

| What | From | Licence |
|---|---|---|
| Forecast: weather, temperatures, snowfall, gusts and freezing level for six days, at three heights per village | [Open-Meteo](https://open-meteo.com) | CC BY 4.0, free for non-commercial use |
| Resort bulletin: snow depth at the base and the summit, avalanche risk, the status of each lift and piste | [open-piste](https://open-piste.raed.dev), which says its data is sourced from Lumiplan | CC BY 4.0 |

Both are free services with no guarantee. The forecast is a model's, brought down to each height.
The bulletin is what each resort published at open-piste's last refresh (05:00, 08:00, 14:00 and 21:00 UTC).

## Why once a day, in the afternoon

Resorts show a lift as closed overnight and open it in the morning, so a list read at night has every lift
shut. Each bulletin carries the time it was refreshed, and the collector takes a resort's lift and piste
lists only when that time falls in lift hours, French time (09:45 to 16:45), and only between 15 November
and 10 May. In winter that means the 14:00 UTC refresh: mid-afternoon, when the list shows what really
opened that day. At any other reading the last good lists stay, each under the time it was read, for up
to two days; after that they are dropped, and so are snow depths that could not be renewed for four days.
Snow depths and the forecast are taken at every run.

So the atlas shows today's openings from mid-afternoon, and yesterday's until then, and says which.

## What to expect from the bulletins

A snapshot of the live service on 28 December 2026 (it will change):

- Many resorts publish a full bulletin (Val Thorens, Courchevel, Les Menuires, La Plagne, Flaine, La Clusaz,
  the Chamonix valley, the Sybelles and more).
- Some publish snow depths but no lists (Châtel, Serre Chevalier, Villard-de-Lans, Vaujany).
- Some publish nothing usable this way (Morzine, Les Gets, Chamrousse, Montgenèvre, Les Orres, Val Cenis),
  and Alpe d'Huez was still serving its summer bike-park list. Those villages get the forecast only.
- Avoriaz's lists come from the Portes du Soleil list (`pds`), the Chamonix areas' from the valley's single
  list, split by its sector labels.

The collector leaves out what does not look like this winter's bulletin: depths of zero at every height,
a last snowfall months ago from a resort that reports nothing else, a lift list that is mostly "on hold".

## Files

- `collect.mjs`: the collector. Node 20 or later, no dependencies.
  `node collect.mjs --dry` fetches and prints one line per village (snow, lists, forecast) without writing.
  `node collect.mjs --lists` takes the lists whatever the hour on their time stamp (not if it is over two days old).
- `feeds.json`: villages, forecast points and bulletin names per ski area.
  - `slugs`: a village's own bulletins. The rows of their lists belong to that village, except a row whose sector
    label names another village of the same ski area (see `sectors`), which goes to that one.
  - `shared` (on an area): lists that cover several resorts. A village takes only the rows whose sector label
    contains one of its `sectors` words (whole words; accents and capitals ignored).
  - `report`: where a village's snow depths come from, if not from those in that order. From a bulletin that is
    not the village's own, a depth is taken only if it was measured within the heights of the village's slopes.
  Names that upstream does not offer are skipped and listed in the run's log, as are sector labels of shared
  lists that no village claimed.
- `live` branch: `index.json` and `<area>.json`, as the atlas reads them.
- `log` branch: `run.log` (what the collector printed on its last run) and `about.txt` (run number, time,
  collector version, exit code, how each step ended). It is written whether the run worked or not, so a
  failure can be read without signing in to GitHub.

## When a run fails

A source that does not answer is not a failure: the run ends well with what it could fetch, and the last good
values stay for the rest. The forecast service counts requests for the address they come from, which a GitHub
runner shares with other people's jobs, so on some days it may refuse the run ("rate limit" in the log); the
next day's run renews the forecast, and the atlas shows the last one while it still reaches today.

The run fails only if nothing at all could be fetched, or a step around the collector broke. `about.txt` on
the `log` branch says which step, and `run.log` what the collector printed.

## First run

1. Upload `sloperuns-collector.zip` to the default branch, and create `.github/workflows/collect.yml` there with
   the workflow text (a copy is inside the zip).
2. Actions tab, "Collect live data", "Run workflow". Tick the box if it is after 22:00 or before 15:00 in France
   and you want lists straight away (they may then show the overnight state; the next scheduled run corrects them).
3. Read the run's log: its last line says how many villages got a forecast, snow depths and lists.
4. Look at the `live` branch: `index.json` and one file per ski area.

## Things to know

- GitHub starts scheduled workflows late when it is busy, sometimes by half an hour or more. The time-stamp
  rule above means a late run still takes the afternoon lists.
- GitHub pauses schedules in a repository that has had no activity for 60 days (check GitHub's documentation
  for the current rule, and whether the daily push to `live` counts). If the data stops, look at the Actions tab.
- In a private repository each run uses a minute or two of the account's Actions allowance.

## Shape of a ski area's file

```
{ "v": 2, "area": "3-vallees", "at": "<when collected, UTC>", "listAt": "<latest list reading>",
  "pins": { "<village>": {
      "wx":  { "at", "days": ["YYYY-MM-DD" x6], "fz": [freezing level in m, early afternoon],
               "bands": [ { "z": height in m, "code": [WMO weather codes], "tmax", "tmin", "snow": [cm], "gust": [km/h] } x3 ] },
      "rep": { "slug", "at": "<when the bulletin was refreshed>",
               "base": { "z", "cm", "q", "fresh", "freshOn" }, "top": { ... },
               "av": avalanche risk 1 to 5, "wind": [km/h, direction],
               "lifts": [open, total, due to open], "runs": [open, total, due to open],
               "listAt": "<when this village's lists were refreshed>" } } },
  "lifts": [ [name, status, opens, closes, type, village] ],
  "runs":  [ [name, status, opens, closes, difficulty, grooming, village] ] }
```

Totals leave out rows marked `out_of_period`. Pistes are the downhill ones with a colour; sledge runs,
walking paths and the like are left out.
