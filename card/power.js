export function powerAction(config, hass, kind) {
  const tv = hass?.states?.[config.entity]?.state;
  const plug = hass?.states?.[config.outlet_entity]?.state;
  const disconnected = !hass || hass.connected === false || hass.connection?.connected === false;
  const asleep = ['off', 'standby'].includes(tv);
  const active = ['on', 'playing', 'paused', 'buffering', 'idle'].includes(tv);
  const base = kind === 'outlet' ? '电视插座' : '电视电源';
  const denied = (reason) => ({ label: base, reason });
  if (disconnected) return denied('HA 连接已中断');
  if (kind === 'outlet') {
    if (!config.outlet_entity || !['off', 'on'].includes(plug)) return denied('插座状态未知');
    if (plug === 'off')
      return {
        label: '插座已断电',
        title: '恢复电视插座供电？',
        confirm: '确认通电',
        detail: '只恢复插座供电。电视可能根据自身设置自动开机。',
        service: 'switch.turn_on',
        entity: config.outlet_entity,
      };
    if (!asleep)
      return {
        label: '插座通电',
        reason: active ? '请先正常关闭电视，再操作插座' : '电视状态未知，不能断电',
        lit: true,
      };
    return {
      label: '插座通电',
      lit: true,
      title: '切断电视插座电源？',
      confirm: '确认断电',
      detail: '这会直接切断电源。请先确认电视已关机且没有更新或进行屏幕维护。',
      service: 'switch.turn_off',
      entity: config.outlet_entity,
      danger: true,
    };
  }
  if (kind !== 'tv' || !config.tv_power) return denied('未启用电视电源控制');
  if (active)
    return {
      label: '关机',
      lit: true,
      title: '关闭电视？',
      confirm: '确认关机',
      detail: '通过电视本机正常关机，插座继续供电。',
      service: 'media_player.turn_off',
      entity: config.entity,
    };
  if (config.outlet_entity && plug !== 'on')
    return denied(plug === 'off' ? '请先恢复插座供电' : '插座状态未知');
  if (!asleep) return denied('电视状态未知，请等待同步');
  if (
    config.wake_button &&
    (!hass.states[config.wake_button] || hass.states[config.wake_button].state === 'unavailable')
  )
    return denied('唤醒按钮不可用');
  return {
    label: '开机',
    title: '打开电视？',
    confirm: '确认开机',
    detail: '仅发送电视开机指令，插座状态不变。',
    service: config.wake_button ? 'button.press' : 'media_player.turn_on',
    entity: config.wake_button || config.entity,
  };
}
