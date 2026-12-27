import { test } from 'node:test';
import assert from 'node:assert/strict';
import { powerAction } from '../card/power.js';

const config = {
  entity: 'media_player.demo',
  outlet_entity: 'switch.demo',
  wake_button: 'button.demo',
  tv_power: true,
};
const snapshot = (tv, plug = 'on') => ({
  connected: true,
  states: {
    [config.entity]: { state: tv },
    [config.outlet_entity]: { state: plug },
    [config.wake_button]: { state: 'unknown' },
  },
});
test('the outlet can only lose power in off or standby', () => {
  for (const state of [
    'on',
    'playing',
    'paused',
    'idle',
    'buffering',
    'unavailable',
    'unknown',
    undefined,
  ]) {
    assert.equal(powerAction(config, snapshot(state), 'outlet').service, undefined);
  }
  for (const state of ['off', 'standby']) {
    const a = powerAction(config, snapshot(state), 'outlet');
    assert.equal(a.service, 'switch.turn_off');
    assert.equal(a.entity, config.outlet_entity);
    assert.ok(a.danger && a.confirm);
  }
});
test('TV operations never target the outlet', () => {
  const wake = powerAction(config, snapshot('off'), 'tv');
  assert.equal(wake.service, 'button.press');
  assert.equal(wake.entity, config.wake_button);
  const sleep = powerAction(config, snapshot('playing'), 'tv');
  assert.equal(sleep.service, 'media_player.turn_off');
  assert.equal(sleep.entity, config.entity);
  assert.equal(powerAction(config, snapshot('off', 'off'), 'tv').service, undefined);
  assert.equal(powerAction(config, snapshot('off', 'off'), 'outlet').service, 'switch.turn_on');
});
test('missing settings and a lost connection block actions', () => {
  for (const kind of ['tv', 'outlet']) {
    assert.equal(powerAction({ entity: config.entity }, snapshot('off'), kind).service, undefined);
    assert.equal(powerAction(config, { ...snapshot('off'), connected: false }, kind).service, undefined);
    assert.equal(
      powerAction(config, { ...snapshot('off'), connection: { connected: false } }, kind).service,
      undefined,
    );
  }
  assert.equal(powerAction(config, snapshot('off', 'unavailable'), 'outlet').service, undefined);
  assert.equal(powerAction(config, snapshot('off', 'unavailable'), 'tv').service, undefined);
});
