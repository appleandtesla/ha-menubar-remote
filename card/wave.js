export class PowerWave {
  constructor(summary, onSelect) {
    this.summary = summary;
    this.onSelect = onSelect;
    this.points = [];
    this.active = null;
    this.expanded = false;
    summary.classList.add('power-wave');
    const make = (tag, className, text) => {
      const node = document.createElement(tag);
      node.className = className;
      if (text) node.textContent = text;
      return node;
    };
    const style = make('style', 'wave-style');
    style.textContent = `
      .total.power-wave{position:relative;display:grid;grid-template-columns:minmax(0,1fr) min(36%,109px);column-gap:8px;align-items:center;padding:11px 12px 11px 15px;margin:12px 0;border-radius:19px;background:var(--soft);min-width:0;box-sizing:border-box}
      .power-wave>.caption,.power-wave>strong,.power-wave>.reading,.power-wave>.wave-hint{grid-column:1;min-width:0}
      .total.power-wave>strong{display:block;font-size:29px;line-height:39px;letter-spacing:-1px;white-space:nowrap}
      .power-wave>.caption{align-self:end;font-size:12px;line-height:16px}
      .power-wave>.reading{font-size:11px;line-height:16px}
      .power-wave>.wave-hint{font-size:11px;line-height:16px;color:var(--muted)}
      .power-wave>.wave-chart{grid-column:2;grid-row:1/5;position:relative;display:block;align-self:stretch;width:100%;min-width:0;min-height:90px;padding:0;border:0;border-radius:17px;color:#b0c8bb;background-color:#101513;background-image:linear-gradient(180deg,#ffffff0d,transparent 72%),linear-gradient(90deg,#275a453c 1px,transparent 1px),linear-gradient(0deg,#275a453c 1px,transparent 1px);background-size:auto,20px 20px,20px 20px;box-shadow:inset 0 1px 1px #ffffff25,inset 0 -1px 3px #0007;overflow:hidden;cursor:pointer;touch-action:pan-y}
      .wave-chart:focus-visible{outline:2px solid #4cde91;outline-offset:3px}
      .wave-chart svg{display:block;width:100%;height:100%;position:absolute;inset:0}
      .wave-chart .wave-trace{fill:none;stroke:#4cde91;stroke-width:2;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke;filter:drop-shadow(0 0 3px #40eb8b42)}
      .wave-chart .wave-end{fill:#f5fff8;filter:drop-shadow(0 0 4px #8df4bb)}
      .wave-chart .wave-message{position:absolute;inset:0;display:grid;place-items:center;font-size:10px;pointer-events:none}
      .power-wave>.wave-ticks{display:none}
      .power-wave.wave-inspecting>.caption{color:var(--blue)}
      .total.power-wave.wave-expanded{grid-template-columns:minmax(0,1fr) auto;row-gap:0;padding:9px 12px;margin:10px 0}
      .power-wave.wave-expanded>.wave-chart{grid-column:1/-1;grid-row:3;height:112px;margin-top:5px;border-radius:14px;cursor:zoom-out}
      .power-wave.wave-expanded>.caption{grid-row:1}
      .total.power-wave.wave-expanded>strong{grid-row:2;line-height:33px;font-size:26px}
      .power-wave.wave-expanded>.reading,.power-wave.wave-expanded>.wave-hint{grid-column:2;text-align:right;font-size:11px}
      .power-wave.wave-expanded>.reading{grid-row:2}
      .power-wave.wave-expanded>.wave-hint{grid-row:1}
      .power-wave.wave-expanded>.wave-ticks{display:flex;justify-content:space-between;grid-column:1/-1;font-size:11px;line-height:19px;color:var(--muted)}
      .total.power-wave>.wave-chart:hover{filter:none;box-shadow:inset 0 0 0 1px #4cde9160}
      .total.power-wave>.wave-chart:active{background-color:#101513;filter:brightness(1.12)}
      .power-wave:not(.wave-expanded)>.wave-chart{cursor:zoom-in}
      .power-wave:not(.wave-expanded) svg circle{transform-box:fill-box;transform-origin:center;transform:scaleX(2.1)}
      @media(max-width:350px){.total.power-wave>strong{font-size:25px}.power-wave>.caption{font-size:10px}.power-wave.wave-expanded>.wave-hint{font-size:9px}}
    `;
    this.button = make('button', 'wave-chart');
    this.button.type = 'button';
    this.button.setAttribute('aria-expanded', 'false');
    this.button.setAttribute('aria-label', '展开最近 30 分钟功率曲线，左右方向键查看历史');
    this.button.innerHTML = '<svg viewBox="0 0 320 120" preserveAspectRatio="none" aria-hidden="true"><path class="wave-trace"/><circle class="wave-end" r="3" visibility="hidden"/><g class="wave-inspect" display="none"><path stroke="#e8fff880" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/><circle r="3.5" fill="#f5fff8" stroke="#167948" stroke-width="1.5"/></g></svg><span class="wave-message">正在加载</span>';
    this.trace = this.button.querySelector('.wave-trace');
    this.end = this.button.querySelector('.wave-end');
    this.marker = this.button.querySelector('.wave-inspect');
    this.message = this.button.querySelector('.wave-message');
    this.hint = make('div', 'wave-hint', '最近 30 分钟 · 展开');
    this.ticks = make('div', 'wave-ticks');
    summary.append(style, this.hint, this.button, this.ticks);
    this.button.addEventListener('click', () => this.setExpanded(!this.expanded));
    this.button.addEventListener('pointermove', event => {
      if (!this.points.length) return;
      const rect = this.button.getBoundingClientRect();
      const fraction = Math.max(0, Math.min(1, ((event.clientX - rect.left) / rect.width * 320 - 10) / 300));
      this.inspect(this.start + fraction * (this.finish - this.start));
    });
    this.button.addEventListener('pointerleave', () => this.inspect(null));
    this.button.addEventListener('blur', () => this.inspect(null));
    this.button.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.setExpanded(false);
      } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) && this.points.length) {
        event.preventDefault();
        let index = this.active === null ? this.points.length - 1 : this.indexAt(this.active);
        if (event.key === 'Home') index = 0;
        else if (event.key === 'End') index = this.points.length - 1;
        else index = Math.max(0, Math.min(this.points.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1)));
        this.inspect(this.points[index].at);
      }
    });
  }

  setExpanded(expanded) {
    this.expanded = expanded;
    this.hint.textContent = expanded ? '最近 30 分钟 · 收起' : '最近 30 分钟 · 展开';
    this.summary.classList.toggle('wave-expanded', expanded);
    this.button.setAttribute('aria-expanded', String(expanded));
    this.inspect(null);
  }

  clock(at, seconds = false) {
    const key = seconds ? 'detailClock' : 'tickClock';
    if (this[key]) return this[key].format(at);
    const options = { hour: '2-digit', minute: '2-digit', hour12: false };
    if (seconds) options.second = '2-digit';
    if (this.zone) options.timeZone = this.zone;
    try { this[key] = new Intl.DateTimeFormat('zh-CN', options); }
    catch { delete options.timeZone; this[key] = new Intl.DateTimeFormat('zh-CN', options); }
    return this[key].format(at);
  }

  indexAt(at) {
    let low = 0, high = this.points.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (this.points[mid].at <= at) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  inspect(at) {
    this.active = at;
    const visible = at !== null && this.points.length > 0;
    this.summary.classList.toggle('wave-inspecting', visible);
    this.marker.setAttribute('display', visible ? 'inline' : 'none');
    if (!visible) {
      if (this.selection) {
        this.selection = null;
        this.onSelect();
      }
      this.button.setAttribute('aria-label', `${this.expanded ? '收起' : '展开'}最近 30 分钟功率曲线，左右方向键查看历史`);
      return;
    }
    const point = at >= this.points[0].at ? this.points[this.indexAt(at)] : null;
    const valid = Number.isFinite(point?.watts);
    const time = this.clock(at, true);
    const values = point?.values ?? this.points[0].values.map(() => null);
    if (time !== this.selection?.time || values !== this.selection.values) {
      this.selection = { time, values };
      this.onSelect();
      this.button.setAttribute('aria-label', `历史功率 · ${time}，${valid ? point.watts.toFixed(1) + ' 瓦' : '读数不完整'}，左右方向键查看，Escape 收起`);
    }
    const x = this.x(at);
    this.marker.querySelector('path').setAttribute('d', `M${x} 5V115`);
    const circle = this.marker.querySelector('circle');
    circle.setAttribute('visibility', valid ? 'visible' : 'hidden');
    circle.setAttribute('cx', x);
    circle.setAttribute('cy', valid ? this.y(point.watts) : 110);
  }

  update(points, zone) {
    this.points = points;
    if (this.zone !== zone) {
      this.zone = zone;
      this.detailClock = this.tickClock = null;
    }
    this.finish = points.length ? points[points.length - 1].at : 0;
    this.start = this.finish - 1800000;
    const values = points.map(point => point.watts).filter(Number.isFinite);
    const min = values.reduce((a, b) => Math.min(a, b), values[0] ?? 0);
    const max = values.reduce((a, b) => Math.max(a, b), min);
    const pad = Math.max(3, (max - min) * 0.12);
    const floor = Math.max(0, min - pad);
    this.x = at => 10 + Math.max(0, Math.min(1, (at - this.start) / 1800000)) * 300;
    this.y = watts => 110 - (watts - floor) / (max + pad - floor) * 100;
    let path = '', previous = null;
    for (const point of points) {
      const valid = Number.isFinite(point.watts);
      const x = this.x(point.at);
      if (previous && Number.isFinite(previous.watts)) path += `H${x}`;
      if (valid) path += `${previous && Number.isFinite(previous.watts) ? 'V' : 'M' + x + ' '}${this.y(point.watts)}`;
      previous = point;
    }
    this.trace.setAttribute('d', path);
    const last = points[points.length - 1];
    const endpoint = last && Number.isFinite(last.watts);
    this.end.setAttribute('visibility', endpoint ? 'visible' : 'hidden');
    if (endpoint) {
      this.end.setAttribute('cx', this.x(last.at));
      this.end.setAttribute('cy', this.y(last.watts));
    }
    this.message.textContent = values.length ? '' : '暂无完整读数';
    this.ticks.replaceChildren();
    if (points.length) for (const at of [this.start, this.start + 900000, this.finish]) {
      const tick = document.createElement('span');
      tick.textContent = this.clock(at);
      this.ticks.append(tick);
    }
    this.inspect(this.active === null || !points.length ? null : Math.max(this.start, Math.min(this.finish, this.active)));
  }
}
