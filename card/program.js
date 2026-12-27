(() => {
  const dayMs = 86400000;

  const clean = (text) =>
    typeof text === 'string'
      ? text
          .replace(/[\ue000-\uf8ff]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
      : '';
  const stationKey = (text) => clean(text).normalize('NFKC').replace(/\s/g, '');
  const localTime = (raw) => {
    if (typeof raw !== 'string' || !/^\d{4}(,\d{1,2}){5}$/.test(raw)) return NaN;
    const [y, m, d, h, i, s] = raw.split(',').map(Number);
    const epoch = new Date(y, m - 1, d, h, i, s).getTime();
    const v = new Date(epoch);
    if (y < 2000 || v.getMonth() !== m - 1 || v.getDate() !== d || h > 23 || i > 59 || s > 59)
      return NaN;
    return epoch;
  };
  const localDate = (epoch) => new Date(epoch - new Date(epoch).getTimezoneOffset() * 60000);
  const when = (epoch) => localDate(epoch).toISOString().slice(11, 16);
  const date = (epoch) => localDate(epoch).toISOString().slice(5, 10).replace('-', '/');
  function parseGuide(result, station, player) {
    const packet = result?.response?.[player] ?? result?.response;
    const channel = packet?.channel;
    if (
      !station ||
      !channel ||
      stationKey(channel.channelName) !== stationKey(station) ||
      !Array.isArray(packet.programList)
    )
      return [];
    return packet.programList
      .filter((p) => p && (!p.channelId || !channel.channelId || p.channelId === channel.channelId))
      .map((p) => ({
        start: localTime(p.localStartTime),
        end: localTime(p.localEndTime),
        title: clean(p.programName),
      }))
      .filter((p) => p.title && p.start < p.end && p.end - p.start <= dayMs)
      .sort((a, b) => a.start - b.start);
  }
  function currentEntry(result, station, now, player) {
    const p = result?.response?.[player] ?? result?.response;
    if (!station || stationKey(p?.channelName) !== stationKey(station)) return;
    const item = {
      start: localTime(p.localStartTime),
      end: localTime(p.localEndTime),
      title: clean(p.programName),
    };
    if (item.title && item.start <= now && now < item.end && item.end - item.start <= dayMs) return item;
  }
  function pickProgrammes(rows, now) {
    const current = rows.find((p) => p.start <= now && now < p.end);
    const upcoming = rows.filter(
      (p) => p.start > now && p.start >= (current?.end ?? now) && p.start < now + dayMs,
    );
    return { current, upcoming };
  }
  function localSchedule(raw) {
    const stamp = (text) =>
      localTime(text.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1,$2,$3,$4,$5,$6'));
    return (raw || '')
      .split('|')
      .map((line) => ({
        start: stamp(line.slice(0, 14)),
        end: stamp(line.slice(14, 28)),
        title: clean(line.slice(28)),
      }))
      .filter((p) => p.title && p.start < p.end && p.end - p.start <= dayMs)
      .sort((a, b) => a.start - b.start);
  }
  function programmeTimes(current, now) {
    const duration = current.end - current.start;
    return {
      percent: Math.max(0, Math.min(100, ((now - current.start) / duration) * 100)),
      minutes: Math.max(0, Math.ceil((current.end - now) / 60000)),
    };
  }
  const elapsed = (n) =>
    [
      Math.floor(n / 3600) || '',
      String(Math.floor(n / 60) % 60).padStart(2, '0'),
      String(Math.floor(n % 60)).padStart(2, '0'),
    ]
      .filter(Boolean)
      .join(':');
  function youtubeInfo(state, now) {
    const a = state?.attributes;
    if (
      !a ||
      !['playing', 'paused', 'buffering'].includes(state.state) ||
      !/youtube/i.test(a.app_name) ||
      !clean(a.media_title)
    )
      return null;
    const info = {
      title: clean(a.media_title),
      detail: state.state === 'paused' ? '已暂停' : state.state === 'buffering' ? '缓冲中' : '正在播放',
    };
    const dur = a.media_duration,
      pos = a.media_position;
    const age = (now - Date.parse(a.media_position_updated_at)) / 1000;
    if (
      Number.isFinite(dur) &&
      dur > 0 &&
      Number.isFinite(pos) &&
      pos >= 0 &&
      Number.isFinite(age) &&
      age >= -10
    ) {
      const progress = Math.min(dur, pos + (state.state === 'playing' ? Math.max(0, age) : 0));
      info.detail += '　' + elapsed(progress) + ' / ' + elapsed(dur);
      info.percent = Math.round((progress / dur) * 100);
    }
    return info;
  }
  if (typeof customElements === 'undefined') return;
  class HomeProgram extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = `
      <style>
       :host{display:block;min-width:0;--accent:#5b62d4;color:var(--primary-text-color,#202537)}
       :host([standalone]){border-radius:var(--ha-card-border-radius,16px);padding:13px 17px;background:var(--ha-card-background,var(--card-background-color,#fff));border:1px solid var(--divider-color,#dedee4)}
       .top,.row{display:flex;align-items:center;gap:9px;min-width:0}
       .top{justify-content:space-between;font-size:12px;line-height:19px;color:var(--secondary-text-color,#616b7b)}
       .top b,.show{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
       .top b{color:var(--primary-text-color,#202537);font-size:13px}
       .top span,.tag{flex:none}
       .row{line-height:22px;margin-top:4px;font-size:13px}
       .now{font-weight:620;font-size:15px}
       .tag{font-size:11px;font-weight:550;color:var(--primary-color,#6364cf);font-variant-numeric:tabular-nums}
       .detail{color:var(--secondary-text-color,#65707c);font-size:12px;font-variant-numeric:tabular-nums}
       :host([standalone]) .show{white-space:normal;overflow-wrap:anywhere}
       .track{height:3px;margin-top:7px;border-radius:3px;background:color-mix(in srgb,currentColor 12%, transparent);overflow:hidden}
       .track i{display:block;height:100%;background:var(--accent)}
       a{color:var(--primary-color,#5b62d4)}
       :host(:not([standalone])) .row{line-height:19px;margin-top:3px}
       .now .tag{color:var(--accent);font-weight:650}
       .now .show{cursor:help}
       .top b{font-weight:650}
       :host(:not([standalone])) .now{align-items:flex-start}
      .timeline{display:flex;align-items:center;gap:8px;font-size:11px;font-variant-numeric:tabular-nums;color:var(--secondary-text-color,#65676e);line-height:18px;margin-top:3px}
      .timeline progress{display:block;min-width:30px;flex:1;appearance:none;-webkit-appearance:none;height:5px;border:0;background:var(--line,#e5e5eb);border-radius:9px;overflow:hidden;accent-color:var(--accent)}
      progress::-webkit-progress-bar{background:var(--line,#e5e5eb);border-radius:9px}
      progress::-webkit-progress-value{background:var(--accent);border-radius:9px}
      progress::-moz-progress-bar{background:var(--accent);border-radius:9px}
      :host(:not([standalone])){--accent:var(--blue,#007aff)}
      :host(:not([standalone])) .top b{font-weight:530;font-size:12px;color:var(--secondary-text-color,#676971);white-space:normal;overflow:visible;overflow-wrap:anywhere}
      :host(:not([standalone])) .show{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;cursor:default}
      :host(:not([standalone])) .row.now{margin-top:4px}
      :host(:not([standalone])) .row.now .show{display:block;min-height:40px;font:600 14px/20px -apple-system,BlinkMacSystemFont,sans-serif}
      :host(:not([standalone])) .row.detail{margin-top:5px;font-size:12px}
      :host(:not([standalone])) .row.next{display:block;margin-top:8px}
      :host(:not([standalone])) .row.next .tag{display:block;line-height:17px}
      :host(:not([standalone])) .row.next .show{display:block;min-height:36px;margin-top:3px;font-size:13px;line-height:18px}
      :host(:not([standalone])) .tag{color:var(--accent)}
      </style>
      <div class="top"><b></b><span></span></div><div id="program"></div>`;
      this.refresh = () => this.update();
      this.reset();
    }
    setConfig(config) {
      this.reset();
      this.channels = config.channels || [];
      this.player = config.entity;
      this.cast = config.cast_entity;
      this.liveSource = config.live_source ?? 'Live TV';
      this.toggleAttribute('standalone', config.type === 'custom:home-program');
    }
    getCardSize() {
      return 2;
    }
    set hass(value) {
      const states = value?.states;
      const station = stationKey(states?.[this.player]?.attributes?.media_title);
      const id = this.channels?.find(
        (ch) => station && stationKey(ch.station) === station,
      )?.schedule_entity;
      const daily = id ? states?.[id]?.state : '';
      const different =
        daily !== this.daily ||
        this.tv !== states?.[this.player] ||
        this.video !== states?.[this.cast] ||
        this.online !== value?.connected;
      this.daily = daily;
      this.ha = value;
      this.tv = states?.[this.player];
      this.video = states?.[this.cast];
      this.online = value?.connected;
      if (different) this.update();
    }
    connectedCallback() {
      document.addEventListener('visibilitychange', this.refresh);
      this.update();
    }
    disconnectedCallback() {
      document.removeEventListener('visibilitychange', this.refresh);
      clearTimeout(this.timer);
      this.reset();
    }
    reset() {
      this.guide = [];
      this.station = '';
      this.pending = null;
      this.nextQuery = 0;
      this.failed = false;
      this.misses = 0;
    }
    async readGuide(station) {
      const marker = {};
      this.pending = marker;
      this.nextQuery = Date.now() + 180000;
      const query = (command) =>
        this.ha.callWS({
          type: 'call_service',
          domain: 'webostv',
          service: 'command',
          service_data: { entity_id: this.player, command },
          return_response: true,
        });
      const fresh = () => this.isConnected && this.pending === marker;
      const display = (entry) => {
        this.guide = [entry, ...this.guide.filter((p) => p.start >= entry.end)];
        this.update();
      };
      const read = async (command) => {
        let timeout;
        try {
          return await Promise.race([
            query(command),
            new Promise((resolve) => {
              timeout = setTimeout(() => resolve(null), 8000);
            }),
          ]);
        } catch {
          return null;
        } finally {
          clearTimeout(timeout);
        }
      };
      const present = read('tv/getChannelCurrentProgramInfo');
      const list =
        this.misses > 0 && this.misses < 4 ? Promise.resolve(null) : read('tv/getChannelProgramInfo');
      const result = await present;
      if (!fresh()) return;
      const playing = currentEntry(result, station, Date.now(), this.player);
      if (playing) display(playing);
      const guide = await list;
      if (!fresh()) return;
      const now = Date.now();
      const rows = parseGuide(guide, station, this.player);
      const active =
        playing ?? pickProgrammes(rows, now).current ?? pickProgrammes(this.guide, now).current;
      if (rows.length) this.guide = rows;
      if (active) {
        this.guide = [active, ...this.guide.filter((p) => p.start >= active.end)];
        this.nextQuery = Math.min(this.nextQuery, active.end + 500);
        this.misses = 0;
      } else {
        this.nextQuery = now + ([2500, 7000, 20000, 60000][this.misses++] ?? 180000);
      }
      this.failed = !result && !guide;
      this.pending = null;
      this.update();
    }
    update() {
      clearTimeout(this.timer);
      if (!this.isConnected || !this.ha || document.hidden) return;
      const tv = this.tv,
        a = tv?.attributes || {},
        src = clean(a.source);
      const on =
        this.online !== false && tv && !['unknown', 'unavailable', 'off', 'standby'].includes(tv.state);
      const station = on && src === this.liveSource ? clean(a.media_title) : '';
      if (this.station !== station) {
        this.reset();
        this.station = station;
      }
      const now = Date.now();
      if (station && !this.pending && now >= this.nextQuery) this.readGuide(station);
      const host = this.shadowRoot;
      host.querySelector('.top b').textContent =
        (clean(a.friendly_name) || '电视') + (on ? '　·　' + (station || src || '已开机') : '');
      host.querySelector('.top span').textContent = on
        ? a.is_volume_muted
          ? '静音'
          : Number.isFinite(a.volume_level)
            ? '音量 ' + Math.round(a.volume_level * 100)
            : ''
        : '';
      const box = host.querySelector('#program');
      const lines = document.createDocumentFragment();
      const compact = !this.hasAttribute('standalone');
      const add = (type, tag, text) => {
        const row = document.createElement('div');
        row.className = 'row ' + type;
        if (tag) {
          const t = document.createElement('span');
          t.className = 'tag';
          t.textContent = tag;
          row.append(t);
        }
        const name = document.createElement('span');
        name.className = 'show';
        name.textContent = clean(text).normalize('NFKC');
        if (!compact) name.title = text;
        row.append(name);
        lines.append(row);
      };
      if (!on) {
        add(
          'detail',
          '',
          this.online === false ? 'HA 连接中断' : tv?.state === 'off' ? '已关机' : '待机或离线',
        );
      } else if (src === this.liveSource) {
        const live = pickProgrammes(this.guide, now);
        const fallback = pickProgrammes(localSchedule(this.daily), now);
        const current = live.current || fallback.current;
        const following = [...live.upcoming, ...fallback.upcoming]
          .filter((p) => !current || p.start >= current.end)
          .sort((a, b) => a.start - b.start);
        const upcoming = following.filter((p, i) => !i || following[i - 1].start !== p.start);

        if (current) {
          const t = programmeTimes(current, now);
          add('now', compact ? '' : '正在播', current.title);
          const strip = document.createElement('div');
          strip.className = 'timeline';
          const timings = [when(current.start), when(current.end), '剩 ' + t.minutes + ' 分钟'];
          for (const [index, text] of timings.entries()) {
            const label = document.createElement('span');
            label.textContent = text;
            strip.append(label);
            if (index === 0) {
              const progress = document.createElement('progress');
              progress.max = 100;
              progress.value = t.percent;
              progress.title = '直播排期进度 ' + Math.floor(t.percent) + '%';
              progress.setAttribute('aria-label', '直播排期进度');
              strip.append(progress);
            }
          }
          lines.append(strip);
        } else
          add(
            'detail',
            '正在播',
            !station
              ? '等待电视同步频道'
              : this.pending
                ? '正在读取当前节目…'
                : this.failed
                  ? '暂时无法读取，将自动重试'
                  : '电视暂未提供节目名，将自动重试',
          );
        const detailed = !compact;
        const next = upcoming.slice(0, detailed ? 5 : 1);
        const follows = !!(current && next[0] && next[0].start - current.end <= 60000);
        if (current && !follows)
          add('detail', '接下来', this.pending ? '读取中…' : '暂无衔接的节目安排');
        if (detailed || follows)
          for (const [index, p] of next.entries()) {
            const label = index === 0 && follows ? '接下来' : '预告';
            add(
              'next',
              label +
                '　' +
                (date(p.start) !== date(now) ? date(p.start) + ' ' : '') +
                when(p.start) +
                '–' + when(p.end),
              p.title,
            );
          }
      } else if (/youtube/i.test(src)) {
        const info = youtubeInfo(this.video, now);
        if (info) {
          add('now', '正在播', info.title);
          add('detail', '', info.detail);
          if (info.percent !== undefined) {
            const bar = document.createElement('div');
            bar.className = 'track';
            const value = document.createElement('i');
            value.style.width = info.percent + '%';
            bar.append(value);
            lines.append(bar);
          }
        } else add('detail', '正在播', 'YouTube 暂未提供视频标题');
      } else {
        add('detail', '正在播', '当前信号源暂未提供节目名');
      }
      const top = host.querySelector('.top b');
      if (compact && station) top.textContent = '正在播  ·  ' + station.normalize('NFKC');
      box.replaceChildren(lines);
      if (on && (station || /youtube/i.test(src)))
        this.timer = setTimeout(
          this.refresh,
          station
            ? this.pending
              ? 15000
              : Math.max(200, Math.min(15000, this.nextQuery - Date.now()))
            : 5000,
        );
    }
  }
  if (!customElements.get('home-program')) customElements.define('home-program', HomeProgram);
})();
