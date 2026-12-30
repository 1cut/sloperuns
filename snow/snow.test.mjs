import test from 'node:test'; import assert from 'node:assert/strict'; import { lastDay, byArea, age, doubt } from './snow.mjs';
const H = 'num_massif;dat;altitude;exposition;pente;neigetot;equivalent_eau;ecoulement', row = (m, d, z, snow, side = '-1;0') => `${m};${d};${z};${side};${snow};1;`;
const file = [H, row(2, 20261228, 1200, 21), row(2, 20261229, 1200, 20), row(2, 20261229, 1200, 32, '0;20'), row(2, 20261229, 1200, 31, '0;40'), row(2, 20261229, 1500, 49)];
test('only flat ground on the last day counts, in any order', async () => {
  const want = {day: '2026-12-29', depth: {'2/1200': 20, '2/1500': 49}};
  assert.deepEqual(await lastDay(file), want); assert.deepEqual(await lastDay([H, ...file.slice(1).reverse()]), want);
});
test('an area gets the altitudes of its runs', async () => {
  const d = await lastDay(file), at = (low, high, massif = 2) => byArea(d, {x: {massif, name: 'Aravis', low, high}});
  assert.deepEqual(at(1100, 1600).out.x, {group: 'Aravis', levels: [[1200, 20], [1500, 49]]});
  assert.deepEqual(at(1301, 1450).out.x.levels, [[1500, 49]]);
  assert.match(at(1100, 1800).left.x, /1800/); assert.match(at(1100, 1600, 3).left.x, /1200/); assert.match(at(1310, 1390).left.x, /no altitude/);
});
test('a file that has changed stops the run', async () => {
  await assert.rejects(lastDay(['massif;date']), /columns/); await assert.rejects(lastDay([H]), /empty/); await assert.rejects(lastDay([]), /empty/);
  for (const bad of ['-3', '', '12.5', 'x', '9000']) await assert.rejects(lastDay([H, row(2, 20261229, 1200, bad)]), /not a depth/);
});
test('their words give GitHub no orders', async () => {
  for (const bad of ['##[error]x', '::error::x', 'x\r::error::x']) for (const lines of [[bad], [H, row(2, 20261229, 1200, bad)]])
    await assert.rejects(lastDay(lines), e => /error/.test(e.message) && !/##\[|::|[\r\n]/.test(e.message));
});
test('figures that cannot be right are not published', () => {
  const at = (day, high, now) => doubt({day, depth: {'3/3000': high}}, Date.parse(now));
  assert.equal(at('2026-12-31', 201, '2027-01-02T05:00:00Z'), ''); assert.equal(at('2026-07-10', 0, '2026-07-11T05:00:00Z'), '');
  for (const day of ['2026-99-99', '2026-12-32', '2026-02-30', '0000-00-00']) assert.match(at(day, 201, '2026-03-03T05:00:00Z'), /not a day/);
  assert.match(at('2027-01-15', 201, '2027-01-02T05:00:00Z'), /to come/); assert.match(at('2026-12-31', 201, '2027-01-06T05:00:00Z'), /too old/);
  for (const high of [0, 2, undefined]) assert.match(at('2027-02-01', high, '2027-02-02T05:00:00Z'), /Mont-Blanc/);
});
test('age in days', () => { assert.equal(age('2026-12-29', Date.parse('2026-12-30T05:00:00Z')), 1); assert.equal(age('2026-12-31', Date.parse('2027-01-02T05:00:00Z')), 2); });
