// Collects, for every ski area of the atlas (feeds.json):
//   - a 6-day forecast at three heights per village, from Open-Meteo (https://open-meteo.com, CC BY 4.0)
//   - each resort's own bulletin: snow depths, and the status of each lift and piste,
//     from open-piste (https://open-piste.raed.dev, CC BY 4.0, sourced from Lumiplan)
// and writes live/<area>.json plus live/index.json. No dependencies: Node 20 or later.
//
// usage: node collect.mjs            fetch and write
//        node collect.mjs --dry      fetch, print what was found for each village, write nothing
//        node collect.mjs --lists    take the lift and piste lists whatever the hour on their time stamp (see LIFT_DAY
//                                    below); a stamp more than two days old is still left alone
//
// A source that fails leaves the last good values in place (they keep their own time stamp), so one bad
// run does not blank the atlas; what is kept that way is dropped once it is too old to be worth showing
// (lists after two days, snow depths after four). Nothing here needs a key or a login.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'live');
const VERSION = 4;
const UA = `sloperuns-collector/${VERSION} (personal, non-commercial ski atlas)`;
const METEO = process.env.METEO_URL || 'https://api.open-meteo.com/v1/forecast';
const PISTE = process.env.PISTE_URL || 'https://open-piste.raed.dev';
const DAYS = 6;

// Resorts show a lift as "closed" overnight and open it in the morning, so a list read at night has every lift
// shut. open-piste refreshes at 05:00, 08:00, 14:00 and 21:00 UTC and stamps each bulletin with the time; a
// resort's lists are taken only when that stamp falls in lift hours, French time (in winter that is the 14:00 UTC
// refresh: mid-afternoon, when the list shows what really opened that day). Otherwise the last good lists stay,
// under their own time. Snow depths and the forecast are taken at any hour.
const LIFT_DAY = [9 * 60 + 45, 16 * 60 + 45];
// ...and only in the ski season: the same feeds carry bike trails and walkers' lifts in summer.
const SEASON = [[11, 15], [5, 10]];                     // 15 November to 10 May
// how long a reading is worth keeping when nothing newer can be had
const LIST_MAX = 48 * 3600000, SNOW_MAX = 96 * 3600000;
// no list is this long: more is a broken feed
const MAX_LIFTS = 600, MAX_PISTES = 2500;

const FAST = process.env.COLLECT_TEST_FAST === '1';                 // tests only: no waiting between requests
const sleep = ms => new Promise(r => setTimeout(r, FAST ? Math.min(ms, 15) : ms));
// One GET. Asked again only where a second try can pass: no answer, a server error, a per-minute limit.
async function getJson(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (res.status === 404) return null;
      if (!res.ok) { const e = new Error('HTTP ' + res.status); e.status = res.status; try { e.body = (await res.text()).slice(0, 300); } catch (x) { /* no body */ } throw e; }
      return await res.json();
    } catch (err) {
      last = err;
      const limit = err.status === 429;
      if (err.status >= 400 && err.status < 500 && err.status !== 408 && !limit) break;       // refused as asked: asking again changes nothing
      if (limit && /hour|daily|tomorrow/i.test(err.body || '')) break;                         // an hourly or daily limit does not pass in a minute
      if (i < tries - 1) await sleep(limit ? 62000 : 1500 * (i + 1));
    }
  }
  throw last;
}
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = v => (num(v) === null ? null : Math.round(v));
const str = (v, max = 60) => (typeof v === 'string' ? v.slice(0, max) : null);
const hhmm = v => (typeof v === 'string' && /^\d{1,2}:\d{2}/.test(v) ? v.slice(0, 5).padStart(5, '0') : null);
const isoDay = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// lower case, accents off, anything that is not a letter or a digit becomes a space
export const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function paris(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, +x.value]));
  return { month: p.month, day: p.day, minutes: p.hour * 60 + p.minute };
}
const parisDay = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);   // YYYY-MM-DD
export const inSeason = d => { const t = paris(d), md = t.month * 100 + t.day; return md >= SEASON[0][0] * 100 + SEASON[0][1] || md <= SEASON[1][0] * 100 + SEASON[1][1]; };
export const liftHours = d => { const m = paris(d).minutes; return m >= LIFT_DAY[0] && m <= LIFT_DAY[1]; };

// ---- forecast: one request for many points; each point is a village at one of its three heights
const meteoUrl = part => METEO + '?' + new URLSearchParams({
  latitude: part.map(p => p.lat).join(','), longitude: part.map(p => p.lon).join(','), elevation: part.map(p => p.z).join(','),
  daily: 'weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,wind_gusts_10m_max', hourly: 'freezing_level_height',
  forecast_days: String(DAYS), timezone: part.map(() => 'Europe/Paris').join(','),              // one time zone for each point, as the service documents it
});
function readForecast(r) {
  const d = r && r.daily;
  if (!d || !Array.isArray(d.time) || !d.time.length) return null;
  const col = name => (Array.isArray(d[name]) ? d[name] : []), fz = (r.hourly && Array.isArray(r.hourly.freezing_level_height) && r.hourly.freezing_level_height) || [];
  const days = d.time.slice(0, 16);
  return {
    days: days.map(t => String(t).slice(0, 10)),
    code: days.map((_, j) => int(col('weather_code')[j])), tmax: days.map((_, j) => int(col('temperature_2m_max')[j])), tmin: days.map((_, j) => int(col('temperature_2m_min')[j])),
    snow: days.map((_, j) => int(col('snowfall_sum')[j])), gust: days.map((_, j) => int(col('wind_gusts_10m_max')[j])),
    fz: days.map((_, day) => { const v = num(fz[day * 24 + 13]); return v === null ? null : Math.round(v / 50) * 50; }),   // early afternoon
  };
}
async function forecasts(points) {
  const out = new Map();
  const take = (p, r) => { try { const f = readForecast(r); if (f) out.set(p.key, f); } catch (err) { console.error('forecast point skipped:', p && p.key, err.message); } };
  const why = err => `${err.message}${err.body ? ' | ' + String(err.body).replace(/\s+/g, ' ').slice(0, 200) : ''}`;
  // Open-Meteo's free service allows 600 calls a minute and counts every point as one: a long list is paced under that
  const pace = points.length > 420 ? 8500 : 400;
  const GIVE_UP = 7;                      // single points refused in a row: more than two villages' worth, so not one bad place
  let silent = 0, alone = 0, refusedAlone = 0;
  for (let i = 0; i < points.length; i += 60) {
    const part = points.slice(i, i + 60), n = i / 60 + 1;
    let res = null, err = null;
    try { res = await getJson(meteoUrl(part), 2); } catch (e) { err = e; }
    if (!err && res && !Array.isArray(res) && res.error) { err = new Error('refused'); err.status = 400; err.body = String(res.reason || ''); }
    if (!err && !res) { err = new Error('no answer (404)'); err.status = 404; }
    if (!err) {
      silent = 0;
      (Array.isArray(res) ? res : [res]).slice(0, part.length).forEach((r, k) => take(part[k], r));
    } else if (err.status === 429) {
      // the limit is counted for the address the request comes from, which this run shares with others: more requests now would not pass either
      console.error(`forecast batch ${n} over the service's rate limit (${why(err)}): the rest of the forecast is left for the next run`);
      break;
    } else if (err.status === 400 && refusedAlone < GIVE_UP && alone < 700) {
      // the request as a whole was refused: its points are asked for one at a time, so that one bad point costs only itself
      console.error(`forecast batch ${n} refused (${why(err)}): asking for its ${part.length} points one at a time`);
      for (const p of part) {
        if (refusedAlone >= GIVE_UP || alone >= 700) break;
        alone++;
        try {
          const r = await getJson(meteoUrl([p]), 1);
          if (r && !Array.isArray(r) && r.error) { const e = new Error('refused'); e.status = 400; e.body = String(r.reason || ''); throw e; }
          take(p, Array.isArray(r) ? r[0] : r); refusedAlone = 0;
        } catch (e) {
          if (e.status === 429) { refusedAlone = GIVE_UP; console.error(`forecast point ${p.key} over the service's rate limit (${why(e)})`); break; }
          refusedAlone++; console.error(`forecast point ${p.key} failed: ${why(e)}`);
        }
        await sleep(150);
      }
      if (refusedAlone >= GIVE_UP) { console.error('the forecast service refuses single points too: the rest of the forecast is left for the next run'); break; }
    } else {
      console.error(`forecast batch ${n} failed: ${why(err)}`);
      if (++silent >= 2) { console.error('forecast service not answering: the rest of the forecast is left for the next run'); break; }
    }
    if (i + 60 < points.length) await sleep(pace);
  }
  return out;
}

// ---- a resort's bulletin, cut down to what the atlas shows
// Snow depths. Left out when the bulletin does not look like this winter's: no depth above zero at any
// height (an unfilled form reads 0), or a last snowfall months ago from a resort that reports nothing else.
// between: for a bulletin shared by several resorts, the heights this village's own slopes span. A depth measured
// outside them (the top of the next mountain) is not this village's: unless the bulletin's summit reading falls
// within them, nothing is taken from it.
export function snowOf(slug, r, now, between) {
  if (!r || typeof r !== 'object') return null;
  const w = r.weather && typeof r.weather === 'object' ? r.weather : {};
  const read = Date.parse(w.updated_at || r.weather_updated_at || '');
  if (Number.isFinite(read) && now - read > SNOW_MAX) return null;      // a bulletin nobody has refreshed for days
  const end = (elev, depth, quality, fresh, freshDate) => (num(elev) === null || num(depth) === null || elev < 0 || elev > 5000 || depth > 1500
    || (between && (elev < between[0] || elev > between[1])) ? null
    : { z: int(elev), cm: Math.max(0, int(depth)), q: str(quality, 24), fresh: int(fresh), freshOn: isoDay(freshDate) });
  const base = end(w.base_elevation_m, w.base_snow_depth_cm, w.base_snow_quality, w.base_fresh_snow_cm, w.base_fresh_snow_date);
  const top = end(w.summit_elevation_m, w.summit_snow_depth_cm, w.summit_snow_quality, w.summit_fresh_snow_cm, w.summit_fresh_snow_date);
  if (!((base && base.cm > 0) || (top && top.cm > 0))) return null;
  if (between && !top) return null;
  for (const e of [base, top]) if (e && e.freshOn) { const age = (now - Date.parse(e.freshOn + 'T12:00:00Z')) / 86400000; if (age < -2 || age > 60) { e.old = age > 60; e.freshOn = null; e.fresh = null; } }
  const reportsMore = num(w.lifts_total) > 0 || (Array.isArray(r.lifts) && r.lifts.length > 0);
  if (!reportsMore && [base, top].some(e => e && e.old)) return null;
  for (const e of [base, top]) if (e) delete e.old;
  return { slug, at: str(w.updated_at || r.weather_updated_at, 30), base, top, av: num(w.avalanche_risk) >= 1 && num(w.avalanche_risk) <= 5 ? int(w.avalanche_risk) : null,
    wind: num(w.wind_speed_kmh) === null ? null : [int(w.wind_speed_kmh), str(w.wind_direction, 4)] };
}
// Is this feed's list of lifts a live winter one? (Some feeds carry last summer's bike park, all "on hold".)
export function listLive(r) {
  if (!r || !Array.isArray(r.lifts) || !r.lifts.length) return false;
  if (num(r.weather && r.weather.lifts_total) > 0) return true;
  const going = r.lifts.filter(l => l && (l.status === 'open' || l.status === 'scheduled')).length;
  return going / r.lifts.length >= 0.25;
}
// When a bulletin's lists were read upstream, if they are to be taken (see LIFT_DAY); null if not.
export function listsFrom(r, now, force) {
  if (!listLive(r)) return null;
  const t = Date.parse(r.lifts_updated_at || r.pistes_updated_at || ''), when = Number.isFinite(t) && t <= now.getTime() + 3600000 ? new Date(t) : now;
  if (!inSeason(now) || now - when > LIST_MAX) return null;           // summer, or a stamp days old: not today's mountain
  return force || liftHours(when) ? when : null;
}
const liftRow = (l, pin) => [str(l.name), str(l.status, 16), hhmm(l.opening_time), hhmm(l.closing_time), str(l.lift_type, 24), pin];
const runRow = (p, pin) => [str(p.name), str(p.status, 16), hhmm(p.opening_time), hhmm(p.closing_time), str(p.difficulty, 12), str(p.grooming, 16), pin];
const downhill = p => p && (!p.activity_type || p.activity_type === 'downhill') && ['green', 'blue', 'red', 'black'].includes(p.difficulty);
const tally = rows => { let open = 0, due = 0, total = 0; for (const r of rows) { if (r[1] === 'out_of_period') continue; total++; if (r[1] === 'open') open++; else if (r[1] === 'scheduled') due++; } return [open, total, due]; };

// ---- which village a row of a list belongs to
// A resort's own list (feeds.json: a pin's "slugs") belongs to that village, unless the row's sector names
// another village of the same ski area. A list shared by several resorts (an area's "shared") gives a
// village only the rows whose sector names it; the rest belong to places the atlas shows elsewhere or not at all.
export function attributor(area) {
  const words = [];
  for (const [pid, p] of Object.entries(area.pins)) for (const k of p.sectors || []) words.push([' ' + fold(k) + ' ', pid]);
  const owner = new Map();
  for (const [pid, p] of Object.entries(area.pins)) for (const s of p.slugs || []) if (!owner.has(s)) owner.set(s, pid);
  return (slug, sector) => {
    const s = ' ' + fold(typeof sector === 'string' ? sector : '') + ' ';
    const named = s.trim() ? [...new Set(words.filter(([k]) => s.includes(k)).map(([, pid]) => pid))] : [];
    if (owner.has(slug)) return named.length === 1 ? named[0] : owner.get(slug);
    return named.length ? named[0] : null;
  };
}

// One ski area's document, from the bulletins fetched (reports: slug -> response), the forecasts and the last document.
export function buildArea(aid, area, reports, wx, old, now, force) {
  const at = now.toISOString(), pinOf = attributor(area);
  const doc = { v: 2, area: aid, at, pins: {}, lifts: [], runs: [], src: { wx: 'Open-Meteo', rep: 'open-piste (Lumiplan)' } };
  const feeds = [...new Set([...Object.values(area.pins).flatMap(p => p.slugs || []), ...(area.shared || [])])];
  const perPin = {}, unplaced = new Map(), placed = new Set(), taken = new Set();
  for (const pid of Object.keys(area.pins)) perPin[pid] = { lifts: new Map(), runs: new Map(), when: 0 };
  for (const slug of feeds) {
    const r = reports.get(slug), when = listsFrom(r, now, force);
    if (!when) continue;
    taken.add(slug);
    const put = (kind, sector, row, key) => {
      const pid = pinOf(slug, sector), label = slug + ': ' + (typeof sector === 'string' && sector ? sector.slice(0, 50) : '(no sector)');
      if (!pid) { unplaced.set(label, (unplaced.get(label) || 0) + 1); return; }
      placed.add(label);
      row[row.length - 1] = pid;
      if (row[0] && !perPin[pid][kind].has(key)) { perPin[pid][kind].set(key, row); perPin[pid].when = Math.max(perPin[pid].when, when.getTime()); }
    };
    for (const l of r.lifts.slice(0, MAX_LIFTS)) if (l && typeof l === 'object') { const row = liftRow(l, null); put('lifts', l.sector, row, fold(row[0]) + '|' + row[4]); }
    for (const q of Array.isArray(r.pistes) ? r.pistes.slice(0, MAX_PISTES) : []) if (downhill(q)) { const row = runRow(q, null); put('runs', q.sector, row, fold(row[0]) + '|' + row[4]); }
  }
  for (const [pid, p] of Object.entries(area.pins)) {
    const oldPin = (old && old.pins && old.pins[pid]) || {};
    const bands = p.alts.map((z, b) => { const f = wx.get(aid + '/' + pid + '/' + b); return f ? { z, code: f.code, tmax: f.tmax, tmin: f.tmin, snow: f.snow, gust: f.gust } : null; });
    const f0 = wx.get(aid + '/' + pid + '/0');
    const pin = {};
    // (a forecast that could not be renewed stays while it still reaches today)
    if (f0 && bands.every(Boolean)) pin.wx = { at, days: f0.days, fz: f0.fz, bands };
    else if (oldPin.wx && Array.isArray(oldPin.wx.days) && String(oldPin.wx.days[oldPin.wx.days.length - 1]) >= parisDay(now)) pin.wx = oldPin.wx;
    // snow: the first of the village's bulletins that has a usable one; if none could be fetched at all, the last one kept
    const sources = (p.report || [...(p.slugs || []), ...(area.shared || [])]).filter((s, i, a) => a.indexOf(s) === i);
    const span = [p.alts[0] - 400, p.alts[p.alts.length - 1] + 150];
    let snow = null;
    for (const s of sources) { snow = snowOf(s, reports.get(s), now, (p.slugs || []).includes(s) ? null : span); if (snow) break; }
    const young = (t, max) => { const ms = Date.parse(t || ''); return Number.isFinite(ms) && now - ms < max; };
    if (!snow && oldPin.rep && (oldPin.rep.base || oldPin.rep.top) && young(oldPin.rep.at, SNOW_MAX) && !sources.some(s => reports.has(s)))
      snow = { slug: oldPin.rep.slug, at: oldPin.rep.at, base: oldPin.rep.base, top: oldPin.rep.top, av: oldPin.rep.av, wind: oldPin.rep.wind };
    // lists: this reading's rows for the village. If none of its bulletins gave lists this time (read at night,
    // or no answer), the rows of the last good reading stay, with the time of that reading.
    const mine = perPin[pid], rep = snow || {};
    const gave = [...(p.slugs || []), ...(area.shared || [])].some(s => taken.has(s));
    if (mine.lifts.size || mine.runs.size) {
      if (mine.lifts.size) rep.lifts = tally(mine.lifts.values());
      if (mine.runs.size) rep.runs = tally(mine.runs.values());
      rep.listAt = new Date(mine.when).toISOString();
      for (const row of mine.lifts.values()) doc.lifts.push(row);
      for (const row of mine.runs.values()) doc.runs.push(row);
    } else if (!gave && old && oldPin.rep && young(oldPin.rep.listAt, LIST_MAX) && inSeason(now)) {
      if (oldPin.rep.lifts) rep.lifts = oldPin.rep.lifts;
      if (oldPin.rep.runs) rep.runs = oldPin.rep.runs;
      rep.listAt = oldPin.rep.listAt;
      for (const row of Array.isArray(old.lifts) ? old.lifts : []) if (Array.isArray(row) && row[5] === pid && doc.lifts.length < MAX_LIFTS * 4) doc.lifts.push(row);
      for (const row of Array.isArray(old.runs) ? old.runs : []) if (Array.isArray(row) && row[6] === pid && doc.runs.length < MAX_PISTES * 4) doc.runs.push(row);
    }
    if (rep.base || rep.top || rep.lifts || rep.runs) pin.rep = rep;
    doc.pins[pid] = pin;
  }
  const times = Object.values(doc.pins).map(q => q.rep && q.rep.listAt).filter(Boolean).sort();
  if (times.length) doc.listAt = times[times.length - 1];
  return { doc, unplaced, placed, taken: taken.size };
}

async function main() {
  const DRY = process.argv.includes('--dry'), now = process.env.COLLECT_NOW ? new Date(process.env.COLLECT_NOW) : new Date();
  const force = process.argv.includes('--lists');
  const feeds = JSON.parse(fs.readFileSync(path.join(HERE, 'feeds.json'), 'utf8'));
  // the forecast first: it comes from another service, and must not wait on the bulletins
  const points = [];
  for (const [aid, a] of Object.entries(feeds.areas)) for (const [pid, p] of Object.entries(a.pins)) p.alts.forEach((z, b) => points.push({ key: aid + '/' + pid + '/' + b, lat: p.lat, lon: p.lon, z }));
  console.log(`node ${process.version}, ${Object.keys(feeds.areas).length} areas, ${points.length} forecast points, ${now.toISOString()}`);
  const wx = await forecasts(points);
  console.log(`forecast: ${wx.size} of ${points.length} points answered`);

  // which resort bulletins exist upstream (a name that has gone is skipped, not an error)
  let known = null, up = true;
  try {
    const all = await getJson(PISTE + '/resorts'), list = Array.isArray(all) ? all : (all && Array.isArray(all.resorts) ? all.resorts : null);
    if (list) known = new Set(list.map(r => (typeof r === 'string' ? r : r && r.slug)).filter(s => typeof s === 'string' && s));
  }
  catch (err) { up = false; console.error('resort list failed:', err.message); }
  const wanted = new Set();
  for (const a of Object.values(feeds.areas)) { for (const s of a.shared || []) wanted.add(s); for (const p of Object.values(a.pins)) for (const s of [...(p.slugs || []), ...(p.report || [])]) wanted.add(s); }
  // a list that names fewer than half of the bulletins wanted is not the list this was written for: each is asked for instead
  if (known) {
    const named = [...wanted].filter(s => known.has(s)).length;
    if (named < wanted.size / 2) { console.error(`the resort list names only ${named} of the ${wanted.size} bulletins wanted (${known.size} entries): not relied on, each bulletin is asked for`); known = null; }
  }
  const missing = known ? [...wanted].filter(s => !known.has(s)) : [];
  if (missing.length) console.error('not offered upstream (skipped):', missing.join(', '));
  // one bulletin at a time, politely. If the service is not answering, a handful of single tries and then no more:
  // the last good values stay, and the run ends in good time.
  const reports = new Map();
  let failsInARow = 0;
  for (const slug of wanted) {
    if (known && !known.has(slug)) continue;
    if (failsInARow >= (up ? 8 : 3)) { console.error('bulletin service not answering: the rest are left for the next run'); break; }
    try {
      const r = await getJson(PISTE + '/resorts/' + encodeURIComponent(slug), up && !failsInARow ? 3 : 1);
      if (r && typeof r === 'object' && !Array.isArray(r)) reports.set(slug, r);
      failsInARow = 0;
    } catch (err) { failsInARow++; console.error('report failed:', slug, err.message); }
    await sleep(250);
  }

  // What this reading's bulletins look like: when each was stamped, and what its lifts say. The lists are only taken
  // from a stamp in lift hours (LIFT_DAY), so these two lines show at a glance whether that rule fits the feed.
  {
    const stamps = new Map(), states = new Map();
    let live = 0, inHours = 0;
    for (const r of reports.values()) {
      const t = Date.parse(r.lifts_updated_at || r.pistes_updated_at || '');
      const key = Number.isFinite(t) ? new Date(t).toISOString().slice(5, 13).replace('T', ' ') + 'h' : 'no stamp';
      stamps.set(key, (stamps.get(key) || 0) + 1);
      if (listLive(r)) { live++; if (Number.isFinite(t) && liftHours(new Date(t))) inHours++; }
      for (const l of Array.isArray(r.lifts) ? r.lifts.slice(0, MAX_LIFTS) : []) {
        const st = l && typeof l.status === 'string' && /^[a-z_]{1,20}$/.test(l.status) ? l.status : 'other';
        if (states.has(st) || states.size < 12) states.set(st, (states.get(st) || 0) + 1);
      }
    }
    if (reports.size) {
      console.log('bulletin time stamps, UTC (month-day hour x bulletins): ' + [...stamps].sort().slice(0, 30).map(([k, n]) => `${k} x${n}`).join(', '));
      console.log(`bulletins with a winter lift list: ${live}, of them stamped in lift hours: ${inHours}; lift statuses over all bulletins: `
        + ([...states].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'));
    }
  }

  const index = { v: 2, at: now.toISOString(), pins: {} };
  let withSnow = 0, withLists = 0, withWx = 0, areas = 0, fresh = 0;
  const loose = new Map(), used = new Set(), failed = [];
  for (const [aid, a] of Object.entries(feeds.areas)) {
    const file = path.join(OUT, aid + '.json'), old = readJson(file);
    // one area's surprise in the data must not cost the others their update: it keeps its last file, and the log says why
    let built;
    try { built = buildArea(aid, a, reports, wx, old, now, force); }
    catch (err) {
      failed.push(aid);
      console.error('area failed:', aid, '-', err && err.stack ? String(err.stack).split('\n').slice(0, 3).join(' | ') : String(err));
      if (!old || typeof old !== 'object' || !old.pins) continue;
      built = { doc: old, unplaced: [], placed: [], taken: 0 };
    }
    const { doc, unplaced, placed, taken } = built;
    fresh += taken;
    for (const [k, n] of unplaced) loose.set(k, Math.max(loose.get(k) || 0, n));
    for (const k of placed) used.add(k);
    for (const [pid, pin] of Object.entries(doc.pins)) {
      const rp = pin.rep;
      if (pin.wx && pin.wx.at === doc.at) withWx++;
      if (rp && (rp.base || rp.top)) withSnow++;
      if (rp && (rp.lifts || rp.runs)) withLists++;
      index.pins[pid] = { lifts: rp && rp.lifts ? rp.lifts : null, runs: rp && rp.runs ? rp.runs : null, snow: rp ? [rp.base ? rp.base.cm : null, rp.top ? rp.top.cm : null] : null,
        repAt: rp ? rp.at || null : null, listAt: rp ? rp.listAt || null : null, code: pin.wx ? pin.wx.bands[0].code[0] : null };
      if (DRY) console.log(`${(aid + '/' + pid).padEnd(42)} snow ${rp && (rp.top || rp.base) ? `${rp.top ? rp.top.cm + ' cm at ' + rp.top.z : '-'} / ${rp.base ? rp.base.cm + ' cm at ' + rp.base.z : '-'} (${rp.slug})` : 'none'}`
        + ` | lifts ${rp && rp.lifts ? `${rp.lifts[0]} open + ${rp.lifts[2]} due of ${rp.lifts[1]}` : 'no list'} | runs ${rp && rp.runs ? `${rp.runs[0]} open + ${rp.runs[2]} due of ${rp.runs[1]}` : 'no list'} | forecast ${pin.wx ? 'yes' : 'no'}`);
    }
    if (!DRY) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(file, JSON.stringify(doc)); }
    areas++;
  }
  if (!DRY) fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
  const pins = Object.keys(index.pins).length;
  const nowhere = [...loose].filter(([k]) => !used.has(k)).sort();
  if (nowhere.length) console.log('rows of shared lists used nowhere (their sector names no village of the atlas; add a word to that village\'s "sectors" in feeds.json if one should):\n  '
    + nowhere.map(([k, n]) => `${k} (${n})`).join('\n  '));
  console.log(`${areas} areas, ${pins} villages: forecast for ${withWx}, snow depths for ${withSnow}, lift and piste lists for ${withLists} `
    + `(${reports.size} of ${wanted.size} bulletins answered; ${fresh ? 'lists taken from this reading' : 'no lists taken this time (their time stamp is outside lift hours, or it is out of season): the last ones stay'})${DRY ? ' [dry run]' : ''}`);
  if (failed.length) console.error(`${failed.length} areas could not be built from this reading: ${failed.join(', ')}`);
  if (!withWx && !reports.size) { console.error('nothing could be fetched'); process.exit(1); }
  if (failed.length && failed.length >= areas) process.exit(1);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(err => { console.error(err); process.exit(1); });
