import { test } from 'node:test';
import assert from 'node:assert/strict';

const elements = new Map();
globalThis.HTMLElement = class {};
globalThis.customElements = {
  get: (name) => elements.get(name),
  define: (name, element) => elements.set(name, element),
};
await import('../card/remote.js');
const Remote = elements.get('home-remote');
const items = [
  { entity: 'sensor.computer', desk: true },
  { entity: 'sensor.display', desk: true },
  { entity: 'sensor.tv' },
];
const device = (state, unit = 'W') => ({ state, attributes: { unit_of_measurement: unit } });
function readings(computer, display, tv, connected = true) {
  const card = Object.create(Remote.prototype);
  card._hass = {
    connected,
    states: { 'sensor.computer': computer, 'sensor.display': display, 'sensor.tv': tv },
  };
  card.meters = items.map((item) => ({ item, fill: { style: {} }, val: {} }));
  card.watts = {};
  card.report = {};
  card.desk = {};
  card.updateMeters();
  return card;
}
test('normalizes kW and reports desk load, standby and shares', () => {
  const card = readings(device('0.075', 'kW'), device('0'), device('25'));
  assert.equal(card.watts.textContent, '100.0 W');
  assert.match(card.report.textContent, /3 \/ 3/);
  assert.match(card.desk.textContent, /75.0 W/);
  assert.equal(card.meters[0].fill.style.width, '75%');
});
test('missing or unusable readings never count as idle', () => {
  for (const invalid of [undefined, device('unknown'), device(''), device('-1'), device('5', 'kWh')]) {
    const card = readings(invalid, device('35'), device('5'));
    assert.equal(card.watts.textContent, '40.0 W');
    assert.match(card.report.textContent, /2 \/ 3/);
    assert.match(card.desk.textContent, /不完整/);
    assert.equal(card.meters[0].val.textContent, '暂无读数');
  }
  assert.equal(readings(device('1'), device('0'), device('2'), false).watts.textContent, '—');
});
test('duplicate sensor IDs cannot inflate the total', () => {
  const card = Object.create(Remote.prototype);
  assert.throws(() => card.setConfig({ energy: [items[0], items[0]] }), /重复/);
});
const settle = () => new Promise((resolve) => setImmediate(resolve));
function dailyCard(query) {
  const card = Object.create(Remote.prototype);
  Object.assign(card, {
    isConnected: true, page: 'energy', dailyIds: ['sensor.energy'], energy: [{}],
    config: { tariff_entity: 'input_number.tariff' },
    _hass: {
      connected: true, config: { time_zone: 'Asia/Tokyo' }, callWS: query,
      states: { 'input_number.tariff': { state: '30' } },
    },
    dailyUsage: {}, dailyFee: {}, dailyNote: {},
  });
  return card;
}
function dailyResponse(start, value) {
  return { response: { statistics: { 'sensor.energy': [{ start, change: value }] } } };
}
test('a late reply from yesterday cannot overwrite today or leak into a disconnected card', async (t) => {
  let now = Date.parse('2026-01-01T23:59:58+09:00');
  t.mock.method(Date, 'now', () => now);
  const pending = [];
  const card = dailyCard(({service_data}) => new Promise(resolve => {
    pending.push(value => resolve(dailyResponse(service_data.start_time, value)));
  }));
  t.after(() => card.stopDaily());
  card.updateDaily();
  now += 3000;
  card.updateDaily();
  assert.equal(pending.length, 2);
  pending[1](0.5);
  await settle();
  pending[0](6);
  await settle();
  assert.equal(card.dailyUsage.textContent, '0.500');
  assert.equal(card.dailyFee.textContent, '¥ 15.00');
  card._hass.states['input_number.tariff'].state = 'unavailable';
  card.updateDaily();
  assert.equal(card.dailyFee.textContent, '—');
  assert.equal(card.dailyUsage.textContent, '0.500');
  card._hass.connected = false;
  card.updateDaily();
  assert.equal(card.dailyUsage.textContent, '—');
  assert.equal(card.dailyTimer, undefined);
});
test('cache expires at five minutes and inactive pages stop polling', async (t) => {
  let now = Date.parse('2026-01-02T10:30:00+09:00');
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  const card = dailyCard(async ({service_data}) => dailyResponse(service_data.start_time, ++calls));
  t.after(() => card.stopDaily());
  card.updateDaily();
  await settle();
  now += 299999;
  card.updateDaily();
  assert.equal(calls, 1);
  now++;
  card.updateDaily();
  await settle();
  assert.equal(card.dailyUsage.textContent, '2.000');
  card.page = 'tv';
  card.updateDaily();
  assert.equal(card.dailyTimer, undefined);
  assert.equal(calls, 2);
});

function waveCard(query) {
  const card = Object.create(Remote.prototype);
  const draws = [];
  Object.assign(card, {
    isConnected: true, page: 'energy', energy: [{ entity: 'sensor.load' }],
    _hass: { connected: true, states: { 'sensor.load': device('10') },
      config: { time_zone: 'Asia/Tokyo' }, callApi: query },
    wave: { update: (points, zone) => draws.push({ points, zone }) },
  });
  return { card, draws };
}
function waveResponse(at, value = '10') {
  return [[{ entity_id: 'sensor.load', ...device(value), last_changed: new Date(at).toISOString() }]];
}
test('power history preserves live changes while a request is pending and ignores unrelated updates', async (t) => {
  let now = Date.parse('2026-01-02T10:30:00+09:00');
  t.mock.method(Date, 'now', () => now);
  let resolve, calls = 0;
  const { card, draws } = waveCard(() => { calls++; return new Promise(done => { resolve = done; }); });
  t.after(() => card.stopWave());
  card.updateWave();
  now += 1000;
  card._hass.states['sensor.unrelated'] = device('99');
  card.updateWave();
  assert.equal(draws.length, 0);
  card._hass.states['sensor.load'] = device('30');
  card.updateWave();
  now += 1000;
  card._hass.states['sensor.load'] = device('unavailable');
  card.updateWave();
  resolve(waveResponse(now - 10000));
  await settle();
  const points = draws.at(-1).points;
  assert.equal(calls, 1);
  assert.equal(points.find(point => point.at === now - 1000).watts, 30);
  assert.equal(points.at(-1).watts, null);
  assert.equal(draws.at(-1).zone, 'Asia/Tokyo');
  assert.ok(points.every((point, i) => !i || point.at > points[i - 1].at));
});
test('wave refresh is limited to a minute and late replies cannot survive leaving or settings changes', async (t) => {
  let now = Date.parse('2026-01-02T10:30:00+09:00');
  t.mock.method(Date, 'now', () => now);
  const pending = [];
  const { card, draws } = waveCard(() => new Promise(resolve => pending.push(resolve)));
  t.after(() => card.stopWave());
  card.updateWave();
  pending[0](waveResponse(now - 1000));
  await settle();
  now += 59999;
  card.updateWave();
  assert.equal(pending.length, 1);
  now++;
  card.updateWave();
  assert.equal(pending.length, 2);
  card.page = 'tv';
  card.updateWave();
  const count = draws.length;
  pending[1](waveResponse(now - 1000, '900'));
  await settle();
  assert.equal(draws.length, count);
  assert.equal(card.waveTimer, undefined);
  card.page = 'energy';
  card.updateWave();
  assert.equal(pending.length, 3);
  card._hass.config.time_zone = 'UTC';
  card.updateWave();
  assert.equal(pending.length, 4);
  const before = draws.length;
  pending[2](waveResponse(now - 1000, '900'));
  await settle();
  assert.equal(draws.length, before);
});
test('wave window clips known points without backfilling an unknown beginning', () => {
  const card = Object.create(Remote.prototype);
  const now = 4000000;
  const point = (at, watts) => ({ at, watts, values: [watts] });
  assert.deepEqual(card.waveTimeline([point(now - 1000, 10)], now).map(p => p.at), [now - 1000, now]);
  const clipped = card.waveTimeline([point(0, null), point(now - 500, 10)], now);
  assert.equal(clipped[0].at, now - 1800000);
  assert.equal(clipped[0].watts, null);
});

test('hover shows the historical devices, shares and desk total until the pointer leaves', () => {
  const card = readings(device('20'), device('30'), device('50'));
  card.powerCaption = {};
  card.wave = { selection: { time: '09:10:27', values: [36, 24, 20] } };
  card.updateMeters();
  assert.equal(card.powerCaption.textContent, '历史功率 · 09:10:27');
  assert.equal(card.watts.textContent, '80.0 W');
  assert.equal(card.meters[0].fill.style.width, '45%');
  assert.match(card.desk.textContent, /60.0 W/);
  card.wave.selection.values = [36, null, 20];
  card.updateMeters();
  assert.equal(card.watts.textContent, '—');
  assert.match(card.desk.textContent, /不完整/);
  assert.equal(card.meters[0].val.textContent, '36.0 W');
  card.wave.selection = null;
  card.updateMeters();
  assert.equal(card.watts.textContent, '100.0 W');
  assert.match(card.desk.textContent, /50.0 W/);
});

test('a delayed recorder does not overwrite the current endpoint, and failures do not leave a stale trace', async (t) => {
  let now = Date.parse('2026-01-02T10:30:00+09:00');
  t.mock.method(Date, 'now', () => now);
  const { card, draws } = waveCard(async () => waveResponse(now - 6000, '9'));
  t.after(() => card.stopWave());
  card.updateWave();
  await settle();
  assert.equal(draws.at(-1).points.at(-1).watts, 10);
  assert.equal(draws.at(-1).points.at(-2).watts, 9);
  for (const response of [async () => [], async () => { throw Error('offline'); }]) {
    now += 60000;
    card._hass.callApi = response;
    card.updateWave();
    await settle();
    assert.deepEqual(draws.at(-1).points, []);
  }
});
