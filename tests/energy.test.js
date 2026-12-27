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
