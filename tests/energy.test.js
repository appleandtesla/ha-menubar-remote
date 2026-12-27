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
