import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const source = readFileSync(new URL('../card/program.js', import.meta.url), 'utf8');
const helpers = runInNewContext(
  source.replace(
    "if (typeof customElements === 'undefined') return;",
    'return {parseGuide, currentEntry, pickProgrammes, localTime, youtubeInfo, localSchedule, programmeTimes};',
  ),
);
const station = 'Demo';
const tv = 'media_player.demo';
const now = new Date(2026, 0, 1, 23, 55).getTime();
const show = {
  channelName: station,
  programName: 'Example',
  localStartTime: '2026,1,1,23,40,0',
  localEndTime: '2026,1,2,0,0,0',
};
const response = (data) => ({ response: { [tv]: data } });
test('scheduled progress and next title at midnight, ignoring invalid rows', () => {
  const rows = helpers.localSchedule(
    '2026010200000020260102001500Next|bad|2026010123500020260102000000Current',
  );
  const {current, upcoming} = helpers.pickProgrammes(rows, now);
  assert.equal(rows.length, 2);
  assert.equal(current.title, 'Current');
  assert.equal(upcoming[0].title, 'Next');
  assert.equal(upcoming[0].start, current.end);
  assert.equal(helpers.programmeTimes(current, now).percent, 50);
  assert.equal(helpers.programmeTimes(current, now).minutes, 5);
  assert.equal(helpers.pickProgrammes(rows, current.end).current.title, 'Next');
  assert.equal(helpers.localSchedule('unavailable').length, 0);
});
test('current show can cross a date boundary, but cannot survive its end or a channel change', () => {
  const current = helpers.currentEntry(response(show), station, now, tv);
  assert.equal(current.title, 'Example');
  assert.equal(helpers.currentEntry(response(show), station, current.end, tv), undefined);
  assert.equal(helpers.currentEntry(response(show), 'Another', now, tv), undefined);
  assert.ok(Number.isNaN(helpers.localTime('2026,2,30,0,0,0')));
});
test('a future-only guide does not supply a current title', () => {
  const later = { ...show, localStartTime: '2026,1,2,12,0,0', localEndTime: '2026,1,2,13,0,0' };
  const guide = response({ channel: { channelName: station }, programList: [later] });
  const rows = helpers.parseGuide(guide, station, tv);
  assert.equal(rows.length, 1);
  assert.equal(helpers.pickProgrammes(rows, now).current, undefined);
  assert.equal(helpers.parseGuide(guide, 'Another', tv).length, 0);
});
test('cast metadata follows the active application', () => {
  const stream = {
    state: 'playing',
    attributes: {
      app_name: 'YouTube',
      media_title: 'Demo',
      media_duration: 100,
      media_position: 10,
      media_position_updated_at: new Date(now - 5000).toISOString(),
    },
  };
  assert.equal(helpers.youtubeInfo(stream, now).percent, 15);
  stream.attributes.app_name = 'Another';
  assert.equal(helpers.youtubeInfo(stream, now), null);
});
