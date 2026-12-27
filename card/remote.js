import { powerAction } from './power.js';
import './program.js';
import { dailyPeriod, readDaily } from './daily.js';
import { powerWatts, readPowerHistory } from './history.js';
import { PowerWave } from './wave.js';

(() => {
  const KEY_ICONS = {
    UP: 'chevron-up',
    DOWN: 'chevron-down',
    LEFT: 'chevron-left',
    RIGHT: 'chevron-right',
    BACK: 'arrow-u-left-top',
    HOME: 'home-outline',
    VOLUMEUP: 'volume-plus',
    VOLUMEDOWN: 'volume-minus',
    MUTE: 'volume-mute',
  };
  class HomeRemote extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this.page = 'tv';
      this.section = 'channels';
      this.pending = false;
      this.error = '';
      this.controls = [];
    }
    setConfig(config) {
      const entity = (value, domain, required = false) => {
        if (value === undefined && !required) return;
        if (typeof value !== 'string' || !new RegExp('^' + domain + '\\.[a-z0-9_]+$').test(value))
          throw new Error('设备标识配置无效');
        return value;
      };
      this.energy = (config.energy || []).map((item) => ({
        entity: entity(item.entity, 'sensor', true),
        name: String(item.name || item.entity),
        desk: item.desk === true,
        energy_entity: entity(item.energy_entity, 'sensor'),
      }));
      if (new Set(this.energy.map((e) => e.entity)).size !== this.energy.length)
        throw Error('功率设备重复');
      for (const ch of config.channels || []) entity(ch.schedule_entity, 'sensor');
      this.tv = entity(config.entity, 'media_player', true);
      entity(config.wake_button, 'button');
      entity(config.outlet_entity, 'switch');
      if (config.tv_power !== undefined && typeof config.tv_power !== 'boolean')
        throw new Error('tv_power 需要布尔值');
      entity(config.cast_entity, 'media_player');
      this.liveSource = config.live_source ?? 'Live TV';
      if (typeof this.liveSource !== 'string' || !this.liveSource.trim())
        throw new Error('直播来源配置无效');
      entity(config.tariff_entity, 'input_number');
      if (config.partial_date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(config.partial_date))
        throw new Error('安装日期配置无效');
      this.stopDaily();
      this.stopWave();
      this.dailyCache = undefined;
      this.config = { ...config };
      this.purifier = undefined;
      if (config.purifier !== undefined) {
        if (!config.purifier || typeof config.purifier !== 'object' || Array.isArray(config.purifier))
          throw new Error('净化器配置无效');
        const p = config.purifier;
        this.purifier = {
          entity: entity(p.entity, 'fan', true),
          fault_entity: entity(p.fault_entity, 'binary_sensor'),
        };
        for (const key of ['temperature', 'humidity', 'pm25', 'power'])
          this.purifier[key] = entity(p[key], 'sensor');
      }
      const keys = {
        BACK: '返回',
        UP: '上',
        HOME: '主页',
        LEFT: '左',
        ENTER: '确定',
        RIGHT: '右',
        INFO: '信息',
        DOWN: '下',
        EXIT: '退出',
        VOLUMEDOWN: '音量减',
        MUTE: '静音',
        VOLUMEUP: '音量加',
        CHANNELDOWN: '频道 −',
        CHANNELUP: '频道 ＋',
      };
      this.actions = Object.entries(keys).map(([key, name]) => ({
        key,
        name,
        group: 'keys',
        tap: { perform_action: 'webostv.button', data: { button: key, entity_id: this.tv } },
      }));
      const add = (group, items, field) => {
        if (!Array.isArray(items)) throw new Error('频道或应用配置无效');
        for (const item of items) {
          if (
            !item ||
            typeof item.name !== 'string' ||
            !item.name.trim() ||
            typeof item[field] !== 'string' ||
            !item[field].trim()
          )
            throw new Error('频道或应用配置无效');
          this.actions.push({
            name: item.name,
            key: item[field],
            group,
            tap: {
              perform_action:
                group === 'channels' ? 'media_player.play_media' : 'media_player.select_source',
              data:
                group === 'channels'
                  ? { media: { media_content_id: item.id, media_content_type: 'channel' } }
                  : { source: item.source },
              target: { entity_id: this.tv },
            },
          });
        }
      };
      add('channels', config.channels ?? [], 'id');
      add('apps', config.apps ?? [], 'source');
      this.actions.push({
        name: '回到直播',
        key: this.liveSource,
        group: 'apps',
        live: true,
        tap: {
          perform_action: 'media_player.select_source',
          data: { source: this.liveSource },
          target: { entity_id: this.tv },
        },
      });
      if (!this.purifier) this.page = 'tv';
      this.build();
      this.update();
    }
    set hass(hass) {
      this._hass = hass;
      this.update();
    }
    getCardSize() {
      return 8;
    }
    connectedCallback() {
      this.dailyVisibility ||= () => {
        if (this.page === 'energy') { this.updateDaily(); this.updateWave(); }
      };
      document.addEventListener?.('visibilitychange', this.dailyVisibility);
      this.update();
    }
    disconnectedCallback() {
      document.removeEventListener?.('visibilitychange', this.dailyVisibility);
      this.stopDaily();
      this.stopWave();
    }
    stopDaily() {
      clearTimeout(this.dailyTimer);
      this.dailyTimer = undefined;
      this.dailyRequest = (this.dailyRequest || 0) + 1;
      this.dailyLoading = false;
    }
    el(tag, cls, text) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    }
    button(label, run, cls = '', icon, repeat = false) {
      const b = this.el('button', cls);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      if (icon) {
        b.title = label;
        const i = this.el('ha-icon');
        i.setAttribute('icon', 'mdi:' + icon);
        b.append(i);
      } else b.textContent = label;
      b.addEventListener('click', (ev) => {
        if ((repeat || ev.detail < 2) && !b.disabled) run();
      });
      return b;
    }
    build() {
      this.shadowRoot.replaceChildren();
      this.controls = [];
      const style = this.el('style');
      style.textContent = `
      :host{display:block;color:var(--primary-text-color,#242633);font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--accent:#5957cf;--surface:var(--card-background-color,#fffdf9);--soft:var(--secondary-background-color,#f0efec);--muted:var(--secondary-text-color,#737581)}
      *{box-sizing:border-box} .shell{max-width:430px;min-height:530px;overflow-anchor:none;margin:auto;padding:14px 16px 10px;background:var(--surface);border-radius:25px}  .segments{display:flex;gap:3px;background:var(--soft);border-radius:13px;padding:4px}button{appearance:none;display:flex;align-items:center;justify-content:center;min-width:0;border:0;background:var(--soft);color:inherit;border-radius:12px;min-height:42px;font:inherit;font-weight:550;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}button:focus-visible{outline:3px solid var(--accent);outline-offset:2px}button:active:not(:disabled){background:color-mix(in srgb,var(--accent) 17%,var(--soft));filter:brightness(.96)}button:disabled{opacity:.35;cursor:default}.segments button{flex:1;min-height:32px;background:transparent;font-size:13px}.segments button[aria-selected=true]{background:var(--surface);box-shadow:0 2px 7px #00000012;color:var(--accent)} .status{font-size:11px;line-height:16px;height:22px;color:var(--muted);padding-top:4px;overflow-wrap:anywhere}.status.error{color:var(--error-color,#b94040)}home-program{display:block;min-height:151px;margin:10px 2px 9px;overflow-anchor:none}.remote{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:8px 0 12px}.pad{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}.pad button{height:40px;min-height:40px;background:transparent}.pad button.center{background:var(--accent);color:white;border-radius:50%;font-size:12px}.pad{background:var(--soft);border-radius:24px;padding:6px}.volume{display:grid;grid-template-columns:repeat(3,1fr);gap:5px}.volume button{min-height:42px}.extras{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px}.extras button:last-child{grid-column:span 2;min-height:41px}.mode button.selected:disabled,.speeds button.selected:disabled{opacity:1}.pad button{font-size:12px}.extras button{font-size:13px;min-height:41px}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:9px;grid-template-rows:repeat(3,39px)}.grid button{font-size:12px;min-height:39px;padding:5px;overflow-wrap:anywhere}.grid button.selected{color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}.metrics{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:16px 0}.metric{background:var(--soft);border-radius:16px;padding:13px}.metric small{display:block;color:var(--muted);font-size:11px;margin-bottom:6px}.metric strong{font-size:23px;font-weight:600}.metric span{font-size:11px;color:var(--muted);margin-left:4px}.subtitle{font-size:12px;color:var(--muted);margin:15px 0 8px}.purifier-state{font-size:15px;margin-top:16px;font-weight:600}.mode{display:grid;grid-template-columns:1fr 1fr;gap:8px}.speeds{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}.mode button.selected,.speeds button.selected{background:var(--accent);color:#fff}.note{font-size:11px;color:var(--muted);line-height:1.6;margin-top:12px}ha-icon{display:block;--mdc-icon-size:21px;width:21px;height:21px;line-height:21px;pointer-events:none} @media (prefers-color-scheme:dark){:host{--accent:#8480ec}}@media (hover:hover){button:hover:not(:disabled){filter:brightness(.95);box-shadow:inset 0 0 0 1px var(--accent)}}`;
      style.textContent += `
      .toolbar{display:flex;gap:7px;align-items:center}
      .toolbar .segments{flex:1;min-width:0}
      .toolbar .segments button{padding-inline:4px}
      .power{gap:4px;padding:0 10px;min-height:38px;font-size:12px;border-radius:12px}
      .power[hidden]{display:none}
      .power ha-icon{--mdc-icon-size:17px;width:17px;height:17px}
      .power ha-icon,.more ha-icon{display:grid;place-items:center;line-height:1}
      .power span,.more span{line-height:18px}
      .power.lit ha-icon{color:var(--accent)}
      .power.locked{font-weight:500;color:var(--muted)}
      .grid button.selected,.volume button.selected{background:color-mix(in srgb, var(--accent) 12%,var(--surface));color:var(--accent)}
      .grid button{white-space:nowrap;overflow:hidden}
      dialog{max-width:min(310px,88vw);background:var(--surface);color:inherit;border:0;border-radius:22px;padding:20px;box-shadow:0 15px 50px #0003}
      dialog::backdrop{background:#14172a60;backdrop-filter:blur(3px)}
      dialog h3{font-size:17px;margin:0}
      dialog p{line-height:1.55;font-size:13px;margin:9px 0 17px;color:var(--muted)}
      dialog footer{display:flex;gap:8px}
      dialog button{flex:1;min-height:37px;font-size:13px}
      .confirm{background:var(--accent);color:white}
      .danger{background:#b52638;color:white}
      @media(max-width:350px){.power{padding:0 6px}.toolbar{gap:4px}.toolbar .segments button{font-size:12px}}
      `;
      style.textContent += `
      :host{--blue:#0069d9;--accent:var(--blue);--soft:color-mix(in srgb,currentColor 6%,var(--surface));--line:color-mix(in srgb,currentColor 11%,var(--surface));--muted:var(--secondary-text-color,#656671)}
      @media(prefers-color-scheme:dark){:host{--blue:#409cff}}
      .shell{padding:12px 16px 6px;border-radius:20px;min-height:554px}
      .toolbar{gap:10px}.toolbar .segments{flex:1}.segments{background:var(--line);border-radius:11px;padding:3px}
      .segments button{border-radius:9px;min-height:30px;font-weight:500}
      .segments button[aria-selected=true]{color:inherit;font-weight:600;box-shadow:0 1px 4px #0002}
      button.power{background:var(--soft);border-radius:20px;padding:0 13px;min-height:36px;font-weight:550}
      button.power.lit ha-icon{color:var(--blue)}
      home-program{min-height:151px;margin:10px 2px 9px}
      .remote{margin:6px 0 8px}
      .pad{border-radius:28px}
      .pad button.center{font-weight:600;border-radius:20px}
      .grid button{font-weight:500;border-radius:12px;font-size:12px}
      .grid button.selected,.volume button.selected{font-weight:600;box-shadow:none}
      .bottom{display:flex;min-height:30px;align-items:center;margin-top:4px}
      .bottom .status{flex:1;height:24px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
      .more{gap:4px;background:transparent;color:var(--muted);min-height:28px;font-size:12px;padding:0 6px}
      .more ha-icon{--mdc-icon-size:16px;width:16px;height:16px}
      .more[hidden]{display:none}
      .outlet{width:100%;margin-top:15px;padding:0 12px}
      dialog>button:last-child{width:100%}
      .caption,.reading{color:var(--muted);font-size:12px}
      .meter{margin:0 4px 17px}
      .meter-line{display:flex;align-items:center;justify-content:space-between;font-size:13px}
      .meter b,.total,.desk{font-variant-numeric:tabular-nums}.meter b,.desk{font-weight:550}
      .bar{margin-top:8px;background:var(--line);height:6px;overflow:hidden;border-radius:6px}
      .bar i{display:block;background:var(--blue);height:100%;border-radius:6px}
      .desk{border-top:1px solid var(--line);padding:14px 4px;font-size:13px}
      `;
      style.textContent += `
      .meter{margin:0 4px 12px}.bar{margin-top:6px}.desk{padding:10px 4px}
      .daily{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0 8px}
      .daily>div{padding:10px 12px;background:var(--soft);border-radius:14px}
      .daily strong{display:block;font-size:21px;line-height:29px;font-variant-numeric:tabular-nums}
      .daily-note{font-size:11px;line-height:16px;color:var(--muted);margin:0 3px 16px}
      .daily strong{margin-top:3px}.daily>div{min-width:0}.daily>div:last-child strong{color:var(--blue)}
      .meter-line{gap:5px;flex-wrap:wrap}.daily strong{overflow-wrap:anywhere}
      .energy+.bottom{display:none}
      .wave-expanded~.meter{margin-bottom:7px}
      .wave-expanded~.meter .bar{margin-top:4px;height:5px}
      .wave-expanded~.desk{padding-block:7px}
      .wave-expanded~.daily-note{margin-bottom:10px}
      .wave-expanded~.daily>div{padding-block:8px}
      @media(max-width:310px){.daily{grid-template-columns:1fr}}
      `;
      const shell = this.el('div', 'shell');
      const nav = this.el('div', 'segments');
      nav.setAttribute('role', 'tablist');
      this.nav = [];
      for (const [page, label] of [
        ['tv', '电视'],
        ...(this.purifier ? [['purifier', '净化器']] : []),
        ...(this.energy.length ? [['energy', '能源']] : []),
      ]) {
        const b = this.button(label, () => {
          if (page === this.page || this.pending) return;
          this.page = page;
          this.error = '';
          this.renderPage();
        });
        b.setAttribute('role', 'tab');
        this.nav.push([page, b]);
        nav.append(b);
      }
      const toolbar = this.el('div', 'toolbar');
      toolbar.append(nav);
      this.powerButtons = [];
      for (const [kind, enabled] of [['tv', this.config.tv_power]]) {
        if (!enabled) continue;
        const button = this.button(
          kind,
          () => this.ask(kind),
          'power',
          kind === 'tv' ? 'power' : 'power-socket',
        );
        const caption = this.el('span');
        button.append(caption);
        this.powerButtons.push({ kind, button, caption });
        toolbar.append(button);
      }
      shell.append(toolbar);
      this.body = this.el('div');
      shell.append(this.body);
      this.feedback = this.el('div', 'status');
      this.feedback.setAttribute('role', 'status');
      this.feedback.setAttribute('aria-live', 'polite');
      const bottom = this.el('div', 'bottom');
      this.more = this.button('更多', () => this.moreOptions(), 'more');
      const dots = this.el('ha-icon');
      dots.setAttribute('icon', 'mdi:dots-horizontal-circle-outline');
      this.more.replaceChildren(dots, this.el('span', '', '更多'));
      bottom.append(this.feedback, this.more);
      shell.append(bottom);
      this.shadowRoot.append(style, shell);
      this.renderPage();
    }
    renderPage() {
      this.stopDaily();
      this.stopWave();
      this.wave = undefined;
      if (!this.body) return;
      for (const { button } of this.powerButtons) button.hidden = this.page !== 'tv';
      this.more.hidden = this.page !== 'tv' || !this.config.outlet_entity;
      this.body.classList.toggle('energy', this.page === 'energy');
      this.body.replaceChildren();
      this.controls = [];
      this.program = null;
      for (const [p, b] of this.nav) b.setAttribute('aria-selected', String(p === this.page));
      if (this.page === 'tv') {
        this.program = this.el('home-program');
        this.program.setConfig(this.config);
        this.body.append(this.program);
        const remote = this.el('div', 'remote'),
          pad = this.el('div', 'pad'),
          right = this.el('div');
        for (const key of ['BACK', 'UP', 'HOME', 'LEFT', 'ENTER', 'RIGHT', 'INFO', 'DOWN', 'EXIT']) {
          const a = this.actions.find((a) => a.group === 'keys' && a.key === key);
          if (a) pad.append(this.actionButton(a, key === 'ENTER' ? 'center' : '', KEY_ICONS[key]));
          else pad.append(this.el('span'));
        }
        remote.append(pad);
        const vol = this.el('div', 'volume');
        for (const key of ['VOLUMEDOWN', 'MUTE', 'VOLUMEUP']) {
          const a = this.actions.find((a) => a.group === 'keys' && a.key === key);
          if (a) vol.append(this.actionButton(a, '', KEY_ICONS[key]));
        }
        right.append(vol);
        const extras = this.el('div', 'extras');
        for (const a of this.actions.filter(
          (a) =>
            a.group === 'keys' &&
            ![
              'BACK',
              'UP',
              'HOME',
              'LEFT',
              'ENTER',
              'RIGHT',
              'INFO',
              'DOWN',
              'EXIT',
              'VOLUMEDOWN',
              'MUTE',
              'VOLUMEUP',
            ].includes(a.key),
        ))
          extras.append(this.actionButton(a));
        const live = this.actions.find((a) => a.live);
        if (live) extras.append(this.actionButton(live));
        right.append(extras);
        remote.append(right);
        this.body.append(remote);
        const tabs = this.el('div', 'segments');
        tabs.setAttribute('role', 'tablist');
        for (const [section, label] of [
          ['channels', '频道'],
          ['apps', '应用'],
        ]) {
          const b = this.button(label, () => {
            if (this.pending || this.section === section) return;
            this.section = section;
            for (const el of tabs.children) el.setAttribute('aria-selected', String(el === b));
            this.controls = this.controls.filter((c) => !grid.contains(c.b));
            grid.replaceChildren();
            for (const a of this.actions.filter((a) => a.group === this.section && !a.live))
              grid.append(this.actionButton(a));
            this.update();
          });
          b.setAttribute('role', 'tab');
          b.setAttribute('aria-selected', String(section === this.section));
          tabs.append(b);
        }
        this.body.append(tabs);
        const grid = this.el('div', 'grid');
        for (const a of this.actions.filter((a) => a.group === this.section && !a.live))
          grid.append(this.actionButton(a));
        this.body.append(grid);
      } else if (this.page === 'energy') {
        const summary = this.el('div', 'total');
        this.watts = this.el('strong');
        this.report = this.el('div', 'reading');
        this.desk = this.el('div', 'desk');
        this.powerCaption = this.el('div', 'caption');
        summary.append(this.powerCaption, this.watts, this.report);
        this.wave = new PowerWave(summary, () => this.updateMeters());
        this.body.append(summary);
        this.dailyIds = [...new Set(this.energy.map((item) => item.energy_entity).filter(Boolean))];
        this.dailyUsage = undefined;
        if (this.dailyIds.length) {
          const daily = this.el('div', 'daily');
          const usage = this.el('div'), fee = this.el('div');
          this.dailyUsage = this.el('strong', '', '—');
          this.dailyFee = this.el('strong', '', '—');
          usage.append(this.el('div', 'caption', '今日用电量 · kWh'), this.dailyUsage);
          fee.append(this.el('div', 'caption', '今日预估电费'), this.dailyFee);
          daily.append(usage, fee);
          this.dailyNote = this.el('div', 'daily-note');
          this.body.append(daily, this.dailyNote);
        }
        this.meters = this.energy.map((item) => {
          const line = this.el('div', 'meter');
          const label = this.el('div', 'meter-line');
          const val = this.el('b');
          const track = this.el('div', 'bar');
          const fill = this.el('i');
          label.append(this.el('span', '', item.name), val);
          track.append(fill);
          line.append(label, track);
          this.body.append(line);
          return { item, val, fill };
        });
        if (this.energy.some((e) => e.desk)) this.body.append(this.desk);
      } else {
        this.fanState = this.el('div', 'purifier-state');
        this.body.append(this.fanState);
        const metrics = this.el('div', 'metrics');
        this.metrics = [];
        for (const [label, id, unit] of [
          ['PM2.5', 'pm25', 'µg/m³'],
          ['实时功率', 'power', 'W'],
          ['温度', 'temperature', '°C'],
          ['湿度', 'humidity', '%'],
        ]) {
          const box = this.el('div', 'metric');
          box.append(this.el('small', '', label));
          const val = this.el('strong', '', '—');
          box.append(val, this.el('span', '', unit));
          metrics.append(box);
          this.metrics.push([id, val]);
        }
        this.body.append(metrics, this.el('div', 'subtitle', '运行模式'));
        const mode = this.el('div', 'mode');
        for (const [preset, label] of [
          ['auto', '自动模式'],
          ['manual', '手动模式'],
        ]) {
          const b = this.button(label, () =>
            this.send(
              'fan.set_preset_mode',
              { preset_mode: preset },
              { entity_id: this.purifier.entity },
            ),
          );
          this.controls.push({ b, preset });
          mode.append(b);
        }
        this.body.append(mode, this.el('div', 'subtitle', '手动风速'));
        const speeds = this.el('div', 'speeds');
        for (const percentage of [25, 50, 75, 100]) {
          const b = this.button(percentage + '%', () =>
            this.send('fan.set_percentage', { percentage }, { entity_id: this.purifier.entity }),
          );
          this.controls.push({ b, percentage });
          speeds.append(b);
        }
        this.body.append(speeds, this.el('div', 'note', '数值表示设定风速百分比，具体行为由设备决定。'));
      }
      this.update();
    }
    updateMeters() {
      const connected = this._hass.connected !== false && this._hass.connection?.connected !== false;
      const selected = connected && this.wave?.selection;
      if (this.powerCaption) this.powerCaption.textContent = selected
        ? '历史功率 · ' + selected.time : '已监测设备 · 实时功率';
      const values = selected ? selected.values : this.meters.map(({ item }) =>
        connected ? powerWatts(this._hass.states[item.entity]) : null);
      const valid = values.filter((n) => n !== null);
      const total = valid.reduce((a, b) => a + b, 0);
      const gap = selected && valid.length !== values.length;
      this.watts.textContent = valid.length && !gap ? total.toFixed(1) + ' W' : '—';
      this.report.textContent = gap ? '此时读数不完整' :
        valid.length + ' / ' + values.length + (valid.length < values.length ? ' 台 · 仅含在线设备' : ' 台有读数');
      let desk = 0,
        missing = false;
      this.meters.forEach(({ item, val, fill }, i) => {
        const n = values[i],
          share = !gap && total > 0 && n !== null ? (n / total) * 100 : 0;
        val.textContent = n === null ? '暂无读数' : n.toFixed(1) + ' W' + (gap ? '' : '  ·  ' + share.toFixed(0) + '%');
        fill.style.width = share + '%';
        if (item.desk) {
          if (n === null) missing = true;
          else desk += n;
        }
      });
      this.desk.textContent = '电脑桌合计　' + (missing ? '读数不完整' : desk.toFixed(1) + ' W');
    }
    stopWave() {
      clearTimeout(this.waveTimer);
      this.waveTimer = undefined;
      this.waveRequest = (this.waveRequest || 0) + 1;
      this.waveLoading = false;
      this.waveActive = false;
      this.wavePoints = [];
      this.waveTail = [];
      this.waveValues = undefined;
    }
    waveTimeline(points, now) {
      const start = now - 1800000;
      const ordered = [...new Map(points.map(point => [point.at, point])).values()]
        .filter(point => point.at <= now).sort((a, b) => a.at - b.at);
      const prior = ordered.filter(point => point.at <= start).at(-1);
      const visible = ordered.filter(point => point.at > start);
      if (prior) visible.unshift({ ...prior, at: start });
      if (visible.length && visible.at(-1).at < now) visible.push({ ...visible.at(-1), at: now });
      return visible;
    }
    updateWave() {
      if (!this.wave || !this._hass) return;
      const active = this.page === 'energy' && this.isConnected &&
        this._hass.connected !== false && this._hass.connection?.connected !== false &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden');
      if (!active) {
        this.stopWave();
        this.wave.update([], this._hass.config?.time_zone);
        return;
      }
      const now = Date.now();
      const zone = this._hass.config?.time_zone;
      const ids = this.energy.map(item => item.entity);
      const key = ids.join('|') + '|' + zone;
      if (!this.waveActive || this.waveKey !== key) {
        this.stopWave();
        this.waveActive = true;
        this.waveKey = key;
        this.waveNext = now;
      }
      const values = ids.map(id => powerWatts(this._hass.states[id]));
      const point = { at: now, values, watts: values.every(value => value !== null)
        ? values.reduce((sum, value) => sum + value, 0) : null };
      if (this.waveValues && values.some((value, i) => value !== this.waveValues[i])) {
        this.wavePoints.push(point);
        if (this.waveLoading) this.waveTail.push(point);
        this.wavePoints = this.waveTimeline(this.wavePoints, now);
        this.wave.update(this.wavePoints, zone);
      }
      this.waveValues = values;
      if (this.waveLoading) return;
      if (now < this.waveNext) {
        if (this.waveTimer === undefined) {
          this.waveTimer = setTimeout(() => {
            this.waveTimer = undefined;
            this.updateWave();
          }, this.waveNext - now);
        }
        return;
      }
      clearTimeout(this.waveTimer);
      const request = this.waveRequest = (this.waveRequest || 0) + 1;
      this.waveLoading = true;
      this.waveTail = [point];
      this.waveNext = now + 60000;
      const finish = points => {
        if (request !== this.waveRequest) return;
        clearTimeout(this.waveTimer);
        this.waveTimer = undefined;
        this.waveRequest++;
        this.waveLoading = false;
        const recorded = points?.some(point => point.watts !== null);
        this.wavePoints = recorded ? this.waveTimeline([...points, ...this.waveTail], Date.now()) : [];
        this.wave.update(this.wavePoints, zone);
        this.updateWave();
      };
      this.waveTimer = setTimeout(() => finish(null), 15000);
      readPowerHistory(this._hass, ids, now).then(finish, () => finish(null));
    }
    updateDaily() {
      if (!this.dailyUsage || !this._hass) return;
      const active = this.page === 'energy' && this.isConnected &&
        this._hass.connected !== false && this._hass.connection?.connected !== false &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden');
      if (!active) {
        this.stopDaily();
        this.dailyUsage.textContent = this.dailyFee.textContent = '—';
        this.dailyNote.textContent = '今日读数暂不可用';
        return;
      }
      const now = Date.now();
      const zone = this._hass.config?.time_zone;
      if (this.dailyZone !== zone || !this.period || now < this.period.start || now >= this.period.end) {
        this.period = dailyPeriod(now, zone);
        this.dailyZone = zone;
      }
      const period = this.period;
      const ids = this.dailyIds;
      const key = period.start + '|' + ids.join('|');
      if (this.dailyKey !== key) {
        this.stopDaily();
        this.dailyKey = key;
        this.dailyCache = undefined;
      }
      const cache = this.dailyCache;
      const value = cache?.kwh;
      this.dailyUsage.textContent = Number.isFinite(value) ? value.toFixed(3) : '—';
      const tariffState = this._hass.states[this.config.tariff_entity]?.state;
      const tariff = tariffState?.trim() ? Number(tariffState) : NaN;
      this.dailyFee.textContent = Number.isFinite(value) && Number.isFinite(tariff) && tariff > 0
        ? '¥ ' + (value * tariff).toFixed(2) : '—';
      const notes = [];
      if (cache?.error) notes.push('用电统计读取失败，稍后重试');
      else if (!cache) notes.push('正在读取今日用电量…');
      else if (!cache.count) notes.push('今日暂无用电统计');
      else if (cache.count < this.energy.length) notes.push('仅含 ' + cache.count + '/' + this.energy.length + ' 台有记录的设备');
      else if (this.config.partial_date === period.day) notes.push('首日仅计接入后用电');
      else notes.push('仅计已监测设备');
      if (Number.isFinite(tariff) && tariff > 0) notes.push(tariff.toFixed(2) + ' 日元/度');
      else notes.push('暂无电价');
      this.dailyNote.textContent = notes.join(' · ');
      const wait = cache ? Math.max(0, cache.at + (cache.error ? 60000 : 300000) - now) : 0;
      if (this.dailyLoading) return;
      clearTimeout(this.dailyTimer);
      if (wait > 0) {
        this.dailyTimer = setTimeout(() => this.updateDaily(), Math.min(wait, period.end - now));
        return;
      }
      const request = this.dailyRequest = (this.dailyRequest || 0) + 1;
      this.dailyLoading = true;
      this.dailyTimer = setTimeout(() => {
        if (request !== this.dailyRequest) return;
        this.stopDaily();
        this.dailyCache = { kwh: null, count: 0, error: true, at: Date.now() };
        this.updateDaily();
      }, Math.min(15000, period.end - now));
      readDaily(this._hass, ids, period, now).then(result => {
        if (request !== this.dailyRequest) return;
        this.dailyCache = { ...result, at: Date.now() };
      }).catch(() => {
        if (request === this.dailyRequest) this.dailyCache = { kwh: null, count: 0, error: true, at: Date.now() };
      }).finally(() => {
        if (request !== this.dailyRequest) return;
        this.dailyLoading = false;
        this.updateDaily();
      });
    }
    moreOptions() {
      if (this.page !== 'tv' || this.pending || this.shadowRoot.querySelector('dialog')) return;
      const d = this.el('dialog');
      d.setAttribute('aria-label', '更多');
      const close = this.button('完成', () => d.close());
      const a = powerAction(this.config, this._hass, 'outlet');
      const open = this.button(
        '电视插座 · ' + a.label + '　›',
        () => {
          d.close();
          d.remove();
          this.ask('outlet');
        },
        'outlet',
      );
      d.append(
        this.el('h3', '', '更多'),
        open,
        this.el('p', '', '日常开关机请使用电视本机电源。'),
        close,
      );
      d.onclose = () => d.remove();
      this.shadowRoot.append(d);
      d.showModal();
      close.focus();
    }
    ask(kind) {
      if (this.pending || this.page !== 'tv' || this.shadowRoot.querySelector('dialog')) return;
      const action = powerAction(this.config, this._hass, kind);
      const dialog = this.el('dialog');
      dialog.setAttribute('aria-label', action.title || action.label);
      const footer = this.el('footer');
      const cancel = this.button(action.reason ? '知道了' : '取消', () => dialog.close());
      cancel.autofocus = true;
      footer.append(cancel);
      if (!action.reason)
        footer.append(
          this.button(
            action.confirm,
            () => {
              const latest = powerAction(this.config, this._hass, kind);
              dialog.close();
              if (
                !this.isConnected ||
                document.hidden ||
                this.page !== 'tv' ||
                latest.service !== action.service ||
                latest.entity !== action.entity ||
                latest.reason
              ) {
                this.error = '设备状态变了，请重新确认';
                this.update();
                return;
              }
              this.send(action.service, {}, { entity_id: action.entity }, true);
            },
            action.danger ? 'danger' : 'confirm',
          ),
        );
      dialog.append(
        this.el('h3', '', action.title || action.label),
        this.el('p', '', action.reason || action.detail),
        footer,
      );
      this.shadowRoot.append(dialog);
      const cancelOnHide = () => {
        if (document.hidden) dialog.close();
      };
      const expiry = setTimeout(() => dialog.close(), 20000);
      document.addEventListener('visibilitychange', cancelOnHide);
      dialog.onclose = () => {
        clearTimeout(expiry);
        document.removeEventListener('visibilitychange', cancelOnHide);
        dialog.remove();
      };
      dialog.showModal();
      cancel.focus();
    }
    actionButton(a, cls, icon) {
      const b = this.button(
        a.name,
        () => this.send(a.tap.perform_action, a.tap.data, a.tap.target),
        cls,
        icon,
        ['UP', 'DOWN', 'LEFT', 'RIGHT', 'VOLUMEUP', 'VOLUMEDOWN'].includes(a.key),
      );
      this.controls.push({ b, a });
      return b;
    }
    blocked() {
      if (!this._hass || this._hass.connected === false || this._hass.connection?.connected === false)
        return '连接已断开';
      const state = this._hass.states[this.page === 'tv' ? this.tv : this.purifier?.entity];
      if (!state) return '设备状态未知';
      if (['off', 'standby', 'unavailable', 'unknown'].includes(state.state))
        return state.state === 'off' ? '设备已关闭' : '设备暂不可用';
      if (
        this.page === 'purifier' &&
        this.purifier?.fault_entity &&
        this._hass.states[this.purifier.fault_entity]?.state !== 'off'
      )
        return '故障状态异常或未知';
      return '';
    }
    update() {
      if (!this.body || !this._hass) return;
      if (this.page === 'energy') {
        this.feedback.textContent = '';
        this.updateMeters();
        this.updateDaily();
        this.updateWave();
        return;
      }
      if (this.program) this.program.hass = this._hass;
      const blocked = this.blocked(),
        fan = this._hass.states[this.purifier?.entity],
        attrs = fan?.attributes || {},
        tv = this._hass.states[this.tv];
      for (const { button, kind, caption } of this.powerButtons) {
        const action = powerAction(this.config, this._hass, kind);
        caption.textContent = action.label;
        button.title = action.reason || action.title;
        button.setAttribute(
          'aria-label',
          (kind === 'tv' && !action.label.startsWith('电视') ? '电视' : '') + action.label,
        );
        button.classList.toggle('lit', Boolean(action.lit));
        button.classList.toggle('locked', Boolean(action.reason));
        button.disabled = this.pending;
      }
      for (const c of this.controls) {
        let unsupported = false,
          selected = false;
        if (c.preset) {
          unsupported = !attrs.preset_modes?.includes(c.preset);
          selected = fan?.state === 'on' && attrs.preset_mode === c.preset;
        }
        if (c.percentage) {
          unsupported = !(Number(attrs.supported_features) & 1);
          selected = attrs.preset_mode === 'manual' && attrs.percentage === c.percentage;
        }
        if (c.a?.group === 'apps') selected = tv?.attributes.source === c.a.key;
        if (c.a?.group === 'channels' && tv?.attributes.source === this.liveSource) {
          const name = this.config.channels?.find((ch) => ch.id === c.a.key)?.station;
          const norm = (v) =>
            String(v ?? '')
              .normalize('NFKC')
              .replace(/\s/g, '');
          selected =
            norm(tv.attributes.media_channel) === norm(c.a.key) ||
            norm(tv.attributes.media_title) === norm(c.a.key) ||
            Boolean(name && norm(name) === norm(tv.attributes.media_title));
        }
        if (c.a?.key === 'MUTE') selected = tv?.attributes.is_volume_muted === true;
        c.b.disabled = Boolean(blocked || unsupported || ((c.preset || c.percentage) && selected));
        c.b.classList.toggle('selected', selected);
        c.b.setAttribute('aria-disabled', String(this.pending || c.b.disabled));
        if (c.preset || c.percentage) c.b.setAttribute('aria-pressed', String(selected));
      }
      if (this.page === 'purifier') {
        this.fanState.textContent =
          blocked ||
          (attrs.preset_mode === 'auto'
            ? '自动模式'
            : attrs.preset_mode === 'manual'
              ? '手动模式 · ' + (Number.isFinite(attrs.percentage) ? attrs.percentage + '%' : '风速未知')
              : '模式未知');
        for (const [id, e] of this.metrics) {
          const s = this._hass.states[this.purifier[id]];
          e.textContent = s && !['unknown', 'unavailable'].includes(s.state) ? s.state : '—';
        }
      }
      this.feedback.textContent =
        this.error || this.notice || (this.pending && this.slow ? '正在发送…' : blocked || '');
      this.feedback.classList.toggle('error', Boolean(this.error));
    }
    async send(service, data, target, power = false) {
      if (this.pending || (!power && this.blocked()) || !this.isConnected) return;
      this.pending = true;
      this.notice = '';
      this.slow = false;
      const waitNotice = setTimeout(() => {
        this.slow = true;
        this.update();
      }, 350);
      this.error = '';
      this.update();
      try {
        const [domain, name] = service.split('.');
        await this._hass.callService(
          domain,
          name,
          structuredClone(data),
          target ? structuredClone(target) : undefined,
        );
        if (power) {
          this.notice = '已发送，等待设备状态更新';
          clearTimeout(this.noticeTimer);
          this.noticeTimer = setTimeout(() => {
            this.notice = '';
            this.update();
          }, 3000);
        }
      } catch (e) {
        this.error = '发送失败，请检查连接后重试';
      } finally {
        clearTimeout(waitNotice);
        this.slow = false;
        this.pending = false;
        this.update();
      }
    }
  }
  if (!customElements.get('home-remote')) customElements.define('home-remote', HomeRemote);
})();
