// How many lifts are open in each ski area of the app, from LiftRadar's public list: node lifts/lifts.mjs <folder for lifts.json> [list.json]
// areas.json says which of LiftRadar's resorts make up an area, and how many lifts the app's map has there.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';

const SOURCE = 'https://liftradar.eu/json/index.json';       // CC BY 4.0, to be read at most once an hour
const CREDIT = {name: 'LiftRadar (liftradar.eu)', link: 'https://liftradar.eu', note: 'CC BY 4.0, adapted. LiftRadar draws on Lumiplan, Intermaps and the resorts.'};
const COUNTRIES = ['fr'];                                     // the countries whose counts are published: the ones that are open in the app
const BARRED = /(^|[./])infosnow\.ch/;                        // its terms forbid passing its figures on without written permission (30 December 2026)
const FEWEST = 25;                                            // fewer areas than this: something is wrong with the list, so keep the last file

const day = at => new Date(at).toLocaleDateString('en-CA', {timeZone: 'Europe/Paris'});
const plain = theirs => String(theirs).slice(0, 40).replace(/[^\w:+. -]|:(?=:)/g, '?');     // for the log: GitHub takes ::this:: or ##[this] in it for an order
const whole = (n, min) => Number.isInteger(n) && n >= min && n < 1000;

/** The areas that lie in those countries with all of their resorts. */
export const published = areas => Object.fromEntries(Object.entries(areas).filter(([, {from}]) => from.every(name => COUNTRIES.includes(name.split('/')[0]))));

export function count(list, areas, now) {
  const by = new Map((Array.isArray(list?.resorts) ? list.resorts : []).map(r => [`${r?.country}/${r?.id}`, r]));
  const out = {}, left = {};
  for (const [id, {lifts, from}] of Object.entries(areas)) {
    let open = 0, total = 0, read = Infinity, last = 0, why = '';
    for (const name of from) {
      const r = by.get(name), at = Date.parse(r?.checked_at);
      if (!r) why ||= `${name} is not in the list`;
      else if (BARRED.test(JSON.stringify([r.sources, r.source_details]))) why ||= `${name} comes from a source that may not be passed on`;
      else if (!['open', 'closed'].includes(r.status) || !whole(r.lifts?.total, 1) || !whole(r.lifts?.open, 0) || r.lifts.open > r.lifts.total) why ||= `no count for ${name}`;
      else if (!(at > now - 36 * 3600e3 && at < now + 3600e3)) why ||= `${name} was read ${plain(r.checked_at)}`;
      else { open += r.lifts.open; total += r.lifts.total; read = Math.min(read, at); last = Math.max(last, at); }
    }
    // half of it from today and half from yesterday was never true at any moment
    if (!why && day(read) !== day(last)) why = `its resorts were read on ${day(read)} and ${day(last)}`;
    // a list that has far more or fewer lifts than the map is of another area, or of a part of it
    if (!why && Math.abs(total - lifts) > Math.max(3, lifts / 4)) why = `${total} lifts in the list, ${lifts} on the map`;
    if (why) left[id] = why; else out[id] = {open, total, read: new Date(read).toISOString().replace(/\.\d+Z$/, 'Z')};
  }
  return {out, left};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [,, folder, file] = process.argv, areas = published(JSON.parse(fs.readFileSync(new URL('./areas.json', import.meta.url), 'utf8')));
  let text;
  if (file) text = fs.readFileSync(file, 'utf8');
  else {
    const r = await fetch(SOURCE, {headers: {'user-agent': 'ski-lift-counts/1 (four times a day)'}, signal: AbortSignal.timeout(60000)});
    if (!r.ok) throw new Error(`${SOURCE} answered ${r.status}`);
    text = await r.text();
  }
  const {out, left} = count(JSON.parse(text), areas, Date.now()), n = Object.keys(out).length;
  console.log(`${n} of ${Object.keys(areas).length} areas have a count`); for (const [id, why] of Object.entries(left)) console.log(`  left out: ${id}, ${why}`);
  if (n < FEWEST) throw new Error('too few: the last file stays as it is');
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(path.join(folder, 'lifts.json'), JSON.stringify({v: 1, credit: CREDIT, areas: out}) + '\n');
}
