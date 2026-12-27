export function powerWatts(state) {
  const raw = state?.state;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  if (typeof raw === 'string' && !raw.trim()) return null;
  const unit = state?.attributes?.unit_of_measurement;
  if (unit !== 'W' && unit !== 'kW') return null;
  const watts = Number(raw) * (unit === 'kW' ? 1000 : 1);
  return Number.isFinite(watts) && watts >= 0 ? watts : null;
}

export async function readPowerHistory(hass, ids, end) {
  const finish = end instanceof Date ? end.getTime() : Number(end);
  if (!Number.isFinite(finish)) throw new RangeError('Invalid history end time');
  const start = finish - 1800000;
  const values = ids.map(() => null);
  const events = new Map([[start, []], [finish, []]]);
  if (!ids.length) return [];
  const indexes = new Map(ids.map((id, index) => [id, index]));
  if (indexes.size !== ids.length) throw Error('功率设备重复');
  const query = new URLSearchParams({
    filter_entity_id: ids.join(','),
    end_time: new Date(finish).toISOString(),
  });
  const histories = await hass.callApi('GET', `history/period/${new Date(start).toISOString()}?${query}`);
  for (const history of histories || []) {
    for (const state of history || []) {
      const index = indexes.get(state?.entity_id);
      const at = Date.parse(state?.last_changed);
      if (index === undefined || !Number.isFinite(at) || at > finish) continue;
      const time = Math.max(start, at);
      if (!events.has(time)) events.set(time, []);
      events.get(time).push({ at, index, watts: powerWatts(state) });
    }
  }
  return [...events].sort(([a], [b]) => a - b).map(([at, changes]) => {
    changes.sort((a, b) => a.at - b.at);
    for (const change of changes) values[change.index] = change.watts;
    const complete = values.every(value => value !== null);
    return { at, watts: complete ? values.reduce((sum, value) => sum + value, 0) : null, values: [...values] };
  });
}
