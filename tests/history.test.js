import { test } from 'node:test';
import assert from 'node:assert/strict';
import { powerWatts, readPowerHistory } from '../card/history.js';

const end = Date.parse('2026-12-27T12:00:00Z');
const start = end - 1800000;
const reading = (id, offset, state, unit = 'W') => ({ entity_id: id, last_changed: new Date(start + offset).toISOString(), state, attributes: { unit_of_measurement: unit } });
const source = histories => ({ callApi: async () => histories });

test('power conversion preserves zero and rejects incomplete or invalid readings', () => {
  assert.equal(powerWatts(reading('a', 0, '0')), 0);
  assert.equal(powerWatts(reading('a', 0, '1.25', 'kW')), 1250);
  for (const value of ['', ' ', 'unknown', 'unavailable', '-1', 'Infinity', undefined, null, true]) {
    assert.equal(powerWatts(reading('a', 0, value)), null);
  }
  assert.equal(powerWatts(reading('a', 0, '12', 'V')), null);
  assert.equal(powerWatts(undefined), null);
});

test('one full history GET uses exact bounds and sensor order', async () => {
  const calls = [];
  const hass = { callApi: async (...args) => { calls.push(args); return [[reading('b', -50, '0.1', 'kW')], [reading('a', -100, '20')]]; } };
  const points = await readPowerHistory(hass, ['a', 'b'], end);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'GET');
  const [path, query] = calls[0][1].split('?');
  assert.equal(path, `history/period/${new Date(start).toISOString()}`);
  assert.deepEqual([...new URLSearchParams(query)], [['filter_entity_id', 'a,b'], ['end_time', new Date(end).toISOString()]]);
  assert.deepEqual(points, [{ at: start, watts: 120, values: [20, 100] }, { at: end, watts: 120, values: [20, 100] }]);
});

test('late first readings never fill earlier gaps; unavailable and missing stay gaps', async () => {
  const points = await readPowerHistory(source([[reading('a', 100, '10'), reading('a', 200, 'unavailable'), reading('a', 300, '0')]]), ['a', 'b'], end);
  assert.deepEqual(points.map(p => p.values), [[null, null], [10, null], [null, null], [0, null], [0, null]]);
  assert.ok(points.every(p => p.watts === null));
  assert.deepEqual(await readPowerHistory(source([]), ['a'], end), [{ at: start, watts: null, values: [null] }, { at: end, watts: null, values: [null] }]);
});

test('simultaneous changes merge, last tie wins, and brief spikes survive', async () => {
  const histories = [[reading('a', 101, '2'), reading('a', -10, '1'), reading('a', 100, '999'), reading('a', 100, '1000'), reading('a', 1800001, '99')], [reading('b', 100, '3'), reading('b', 0, '0'), reading('b', 1800000, '4')]];
  const points = await readPowerHistory(source(histories), ['a', 'b'], new Date(end));
  assert.deepEqual(points, [
    { at: start, watts: 1, values: [1, 0] },
    { at: start + 100, watts: 1003, values: [1000, 3] },
    { at: start + 101, watts: 5, values: [2, 3] },
    { at: end, watts: 6, values: [2, 4] },
  ]);
});

test('last known pre-window state wins and network failures propagate', async () => {
  const points = await readPowerHistory(source([[reading('a', -1, '4'), reading('a', -100, '1')]]), ['a'], end);
  assert.equal(points[0].watts, 4);
  const error = new Error('offline');
  await assert.rejects(readPowerHistory({ callApi: async () => { throw error; } }, ['a'], end), error);
  assert.deepEqual(await readPowerHistory({}, [], end), []);
});
