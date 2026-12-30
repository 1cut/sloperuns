import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import { count, published } from './lifts.mjs';
const now = Date.parse('2026-12-30T08:00:00Z'), r = (id, open, total, more = {}) => ({country: 'fr', id, status: 'open', checked_at: '2026-12-30T08:24:46.12+01:00', lifts: {open, total}, ...more});
const one = (resorts, lifts = 10, from = ['fr/a']) => { const {out, left} = count({resorts}, {x: {lifts, from}}, now); return out.x ?? left.x; };
test('one resort', () => assert.deepEqual(one([r('a', 9, 10)]), {open: 9, total: 10, read: '2026-12-30T07:24:46Z'}));
test('several add up, as old as the oldest', () => assert.deepEqual(one([r('a', 9, 10), r('b', 1, 5, {checked_at: '2026-12-30T07:43:00+01:00'})], 15, ['fr/a', 'fr/b']), {open: 10, total: 15, read: '2026-12-30T06:43:00Z'}));
test('two days are not added up', () => assert.match(one([r('a', 9, 10), r('b', 1, 5, {checked_at: '2026-12-29T13:43:00+01:00'})], 15, ['fr/a', 'fr/b']), /2026-12-29 and 2026-12-30/));
test('all closed is a count too', () => assert.equal(one([r('a', 0, 10, {status: 'closed'})]).open, 0));
test('nothing is guessed', () => {
  assert.match(one([r('a', 9, 10)], 15, ['fr/a', 'fr/b']), /not in the list/);
  assert.match(one([r('a', 0, 10, {status: 'no_report'})]), /no count/);
  for (const lifts of [null, {}, {open: null, total: 10}, {open: 11, total: 10}, {open: '9', total: 10}, {open: 0, total: 0}, {open: 1.5, total: 10}]) assert.match(one([r('a', 0, 0, {lifts})]), /no count/);
  assert.match(one([r('a', 9, 10, {checked_at: '2026-12-28T08:00:00Z'})]), /was read/);
  assert.match(one([r('a', 9, 10, {checked_at: 'soon'})]), /was read/);
  assert.match(one([r('a', 9, 14)]), /on the map/); assert.equal(one([r('a', 9, 13)]).total, 13);
});
test('their words give GitHub no orders', () => {
  for (const checked_at of ['x\n::error::y', '##[error]y', 'x\r::error::y', ['##[error]y']]) { const said = one([r('a', 9, 10, {checked_at})]); assert.match(said, /was read .*error/); assert.doesNotMatch(said, /##\[|::|[\r\n]/); }
  assert.match(one([r('a', 9, 10, {checked_at: '2026-12-28T08:24:46.12+01:00'})]), /was read 2026-12-28T08:24:46\.12\+01:00$/);      // a real time stays readable
});
test('nothing from infosnow is passed on', () => {
  for (const more of [{sources: ['https://infosnow.ch/']}, {sources: ['https://www.infosnow.ch']}, {source_details: {conditions: [{url: 'https://infosnow.ch/x'}]}}]) assert.match(one([r('a', 9, 10, more)]), /may not be passed on/);
  assert.equal(one([r('a', 9, 10, {sources: ['https://www.lumiplan.com/']})]).open, 9);
});
test('only France is published', () => {
  const all = JSON.parse(fs.readFileSync(new URL('./areas.json', import.meta.url), 'utf8')), left = published(all);
  assert.equal(Object.keys(left).length, 46); assert.ok(Object.values(left).every(a => a.from.every(name => name.startsWith('fr/'))));
  assert.deepEqual(published({x: {lifts: 3, from: ['fr/a', 'ch/b']}}), {});
});
test('a list that is not one', () => { for (const l of [null, {}, {resorts: 'x'}, {resorts: [null, 7]}]) assert.deepEqual(count(l, {x: {lifts: 3, from: ['fr/a']}}, now).out, {}); });
