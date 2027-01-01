// Snow depth by altitude for the French ski areas of the app, from Météo-France's snow model: node snow/snow.mjs <folder for snow.json> [file.csv.gz]
// areas.json says which of Météo-France's mountain groups an area lies in, and between which altitudes its runs are.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import readline from 'node:readline';
import { Readable } from 'node:stream'; import { fileURLToPath } from 'node:url';

const SOURCE = year => `https://meteofrance.s3.sbg.io.cloud.ovh.net/data/REF_CC/NIVO/donnees_nivologiques_${year}.csv.gz`;
const CREDIT = {name: 'Météo-France', link: 'https://www.data.gouv.fr/datasets/donnees-de-modele-de-simulation-nivologique', note: 'Licence Ouverte 2.0. Snow model figures, picked and rearranged; not an official Météo-France product.'};
const HEAD = 'num_massif;dat;altitude;exposition;pente;neigetot;equivalent_eau;ecoulement';
const OLDEST = 4;                                             // days: an older file is not worth publishing
const plain = text => text.slice(0, 120).replace(/[^\w;., -]/g, '?');     // theirs, for the log: GitHub takes ::this:: or ##[this] in it for an order
const FLAT = '-1', MOST = 2000;                                // flat ground; more than 20 m of snow is a fault

// the last day in the file, on flat ground: {day: '2026-12-29', depth: {'2/1200': 20}}
export async function lastDay(lines) {
  let head = true, day = '', depth = {};
  for await (const line of lines) {
    if (head) { if (line.trim() !== HEAD) throw new Error(`the columns have changed: ${plain(line)}`); head = false; continue; }
    const [massif, dat, alt, facing, slope, snow] = line.split(';');
    if (!/^\d{8}$/.test(dat ?? '') || dat < day) continue;
    if (dat > day) { day = dat; depth = {}; }
    if (facing !== FLAT || slope !== '0') continue;
    if (!/^\d{1,4}$/.test(snow) || +snow > MOST) throw new Error(`not a depth: ${plain(line)}`);
    depth[`${massif}/${alt}`] = +snow;
  }
  if (!day) throw new Error('the file is empty');
  return {day: day.replace(/(....)(..)(..)/, '$1-$2-$3'), depth};
}

// [altitude in m, depth in cm] every 300 m, from 100 m below the lowest run to 100 m above the highest
export function byArea({depth}, areas) {
  const out = {}, left = {};
  for (const [id, {massif, name, low, high}] of Object.entries(areas)) {
    const levels = []; let gap = '';
    for (let z = Math.ceil((low - 100) / 300) * 300; z <= high + 100; z += 300) {
      const d = depth[`${massif}/${z}`];
      if (d === undefined) gap ||= `no figure at ${z} m`; else levels.push([z, d]);
    }
    if (gap || !levels.length) left[id] = gap || 'no altitude'; else out[id] = {group: name, levels};
  }
  return {out, left};
}

// what a sound file never shows: a day that doesn't exist or is still to come, or almost no snow at 3000 m by Mont Blanc in January to April (146 cm was the least in 2024 to 2026)
export function doubt({day, depth}, now) {
  const old = age(day, now), month = +day.slice(5, 7), high = depth['3/3000'];
  if (Number.isNaN(old) || !new Date(`${day}T00:00:00Z`).toISOString().startsWith(day)) return `${day} is not a day`;      // (99 December, 30 February)
  if (old < 0) return `the figures are of ${day}, which is still to come`;
  if (old > OLDEST) return `the figures are of ${day}, too old`;
  return month <= 4 && !(high >= 50) ? `${high} cm at 3000 m in the Mont-Blanc group in winter` : '';
}

export const age = (day, now) => Math.floor((now - Date.parse(`${day}T00:00:00Z`)) / 864e5);

async function open(now) {                                    // one file a year: on 1 January the last figures are still in the old one
  const year = new Date(now - 864e5).getUTCFullYear();
  for (const y of [year, year - 1]) {
    const r = await fetch(SOURCE(y), {headers: {'user-agent': 'snow-by-altitude/1 (five times a day)'}, signal: AbortSignal.timeout(180000)});
    if (r.ok) return Readable.fromWeb(r.body);
    await r.body?.cancel(); console.log(`${SOURCE(y)} answered ${r.status}`);
    if (r.status !== 404) break;                              // only a file that isn't there yet sends us to the old year
  }
  throw new Error('no file to read: the last one published stays as it is');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [,, folder, file] = process.argv, areas = JSON.parse(fs.readFileSync(new URL('./areas.json', import.meta.url), 'utf8')), now = Date.now();
  const raw = file ? fs.createReadStream(file) : await open(now), text = raw.pipe(zlib.createGunzip());
  raw.on('error', e => text.destroy(e));
  const last = await lastDay(readline.createInterface({input: text, crlfDelay: Infinity})), {out, left} = byArea(last, areas), n = Object.keys(out).length;
  console.log(`${last.day}: ${n} of ${Object.keys(areas).length} areas have figures`); for (const [id, why] of Object.entries(left)) console.log(`  left out: ${id}, ${why}`);
  const why = doubt(last, now) || (n < Object.keys(areas).length ? 'an area has no figures' : '');
  if (why) throw new Error(`${why}: the last file stays as it is`);
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(path.join(folder, 'snow.json'), JSON.stringify({v: 1, credit: CREDIT, day: last.day, unit: ['m', 'cm'], areas: out}) + '\n');
}
