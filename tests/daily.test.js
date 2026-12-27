import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyPeriod, readDaily } from '../card/daily.js';

test('Tokyo calendar day uses HA midnight', () => {
  const period = dailyPeriod(Date.parse('2025-05-10T03:00:00Z'), 'Asia/Tokyo');
  assert.deepEqual(period, { day: '2025-05-10', start: Date.parse('2025-05-09T15:00:00Z'), end: Date.parse('2025-05-10T15:00:00Z') });
});
test('DST calendar days have 23 and 25 hours', () => {
  for (const [date, hours] of [['2026-03-08T16:00:00Z', 23], ['2026-11-01T16:00:00Z', 25]]) {
    const period = dailyPeriod(Date.parse(date), 'America/New_York');
    assert.equal((period.end - period.start) / 3600000, hours);
  }
});
test('deduplicates meters and daily buckets, preserving zero and excluding invalid changes', async () => {
  const now = Date.parse('2025-05-10T03:00:00Z');
  const period = dailyPeriod(now, 'Asia/Tokyo');
  const start = new Date(period.start).toISOString();
  let request;
  const hass = { callWS: async (value) => {
    request = value;
    return { response: { statistics: {
      'sensor.first': [{ start, change: 0.25 }, { start, change: 0.25 }],
      'sensor.zero': [{ start, change: 0 }],
      'sensor.invalid': [null, { start, change: null }, { start, change: -2 }, { start, change: Infinity }, { start, change: '3' }],
    } } };
  } };
  assert.deepEqual(await readDaily(hass, ['sensor.first', 'sensor.first', 'sensor.zero', 'sensor.invalid'], period, now), { kwh: 0.25, count: 2 });
  assert.deepEqual(request.service_data.statistic_ids, ['sensor.first', 'sensor.zero', 'sensor.invalid']);
  assert.deepEqual(request.service_data.units, { energy: 'kWh' });
  assert.equal(request.service_data.end_time, new Date(now).toISOString());
});
test('no valid rows is unknown; service failures reject', async () => {
  const now = Date.parse('2025-05-10T03:00:00Z');
  const period = dailyPeriod(now, 'Asia/Tokyo');
  assert.deepEqual(await readDaily({ callWS: async () => ({ response: { statistics: {} } }) }, ['sensor.example'], period, now), { kwh: null, count: 0 });
  await assert.rejects(readDaily({ callWS: async () => { throw new Error('offline'); } }, ['sensor.example'], period, now), /offline/);
  await assert.rejects(readDaily({ callWS: async () => ({ success: false }) }, ['sensor.example'], period, now), /failed/);
});
