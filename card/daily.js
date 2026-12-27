export function dailyPeriod(nowMs, timeZone) {
  if (!Number.isFinite(nowMs)) throw new TypeError('Invalid time');
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const dayAt = (ms) => {
    const parts = Object.fromEntries(formatter.formatToParts(ms).map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const day = dayAt(nowMs);
  const utc = Date.parse(`${day}T00:00:00Z`);
  const nextDay = new Date(utc + 86400000).toISOString().slice(0, 10);
  const boundary = (target, center) => {
    let low = center - 36 * 3600000;
    let high = center + 36 * 3600000;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (dayAt(mid) < target) low = mid;
      else high = mid;
    }
    return high;
  };
  return { day, start: boundary(day, utc), end: boundary(nextDay, utc + 86400000) };
}

export async function readDaily(hass, ids, period, nowMs) {
  const uniqueIds = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))];
  if (!uniqueIds.length) return { kwh: null, count: 0 };
  if (!Number.isFinite(period?.start) || !Number.isFinite(period?.end)
      || !Number.isFinite(nowMs) || nowMs < period.start || period.end <= period.start) {
    throw new TypeError('Invalid daily period');
  }
  const until = Math.min(nowMs, period.end);
  const result = await hass.callWS({
    type: 'call_service', domain: 'recorder', service: 'get_statistics',
    service_data: {
      statistic_ids: uniqueIds,
      start_time: new Date(period.start).toISOString(),
      end_time: new Date(until).toISOString(), period: 'day',
      types: ['sum', 'change'], units: { energy: 'kWh' },
    },
    return_response: true,
  });
  if (!result || result.success === false || result.error) throw new Error('Daily statistics request failed');
  const statistics = result.response?.statistics;
  if (!statistics || typeof statistics !== 'object') throw new Error('Invalid daily statistics response');
  let kwh = 0;
  let count = 0;
  for (const id of uniqueIds) {
    const rows = statistics[id];
    if (!Array.isArray(rows)) continue;
    // A daily statistic has one bucket for this calendar day. Repeated rows or
    // overlapping response entries must never multiply its energy.
    const row = rows.find((entry) => {
      if (!entry || typeof entry.change !== 'number' || !Number.isFinite(entry.change) || entry.change < 0) return false;
      const start = typeof entry.start === 'number' ? entry.start : Date.parse(entry.start);
      return Number.isFinite(start) && start === period.start && start <= until;
    });
    if (row) {
      kwh += row.change;
      count += 1;
    }
  }
  if (!Number.isFinite(kwh)) throw new Error('Daily energy total overflow');
  return { kwh: count ? kwh : null, count };
}
