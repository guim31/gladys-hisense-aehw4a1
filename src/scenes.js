// -----------------------------------------------------------------------------
// Scene action handlers (manifest `scene_actions`, Gladys 5.1+).
//
// Power, mode, setpoint and fan speed are already Gladys scene actions on the
// device features, one command each, and the module refuses a setpoint or a
// fan speed while the unit is off. `apply_settings` turns the unit on and
// sets them in the right order, the way the remote does. `turn_off_all`
// reaches every unit added to Gladys, including the ones added after the
// scene was written.
//
// The trigger (`changed_outside_gladys`) is fired by the hub (src/hub.js),
// never as a consequence of these actions: a scene bound to it would loop.
// -----------------------------------------------------------------------------

import { AC_FAN_SPEED, AC_MODE, indoorCelsius } from './devices.js';

// Option values of the manifest fields (permanent: stored in the scenes).
export const MODE_OPTIONS = {
  cool: AC_MODE.COOLING,
  heat: AC_MODE.HEATING,
  dry: AC_MODE.DRYING,
  fan: AC_MODE.FAN,
};
export const FAN_OPTIONS = {
  auto: AC_FAN_SPEED.AUTO,
  quiet: AC_FAN_SPEED.QUIET,
  low: AC_FAN_SPEED.LOW,
  medium: AC_FAN_SPEED.MID,
  high: AC_FAN_SPEED.HIGH,
  turbo: AC_FAN_SPEED.TURBO,
};

function option(table, value, name) {
  if (!Object.hasOwn(table, value)) {
    throw new Error(`Unknown ${name} "${value}"`);
  }
  return table[value];
}

export const SCENE_ACTIONS = {
  async apply_settings(hub, { fields }) {
    const given = (value) => value !== undefined && value !== null && value !== '';
    const record = await hub.applySettings(fields.device, {
      mode: option(MODE_OPTIONS, fields.mode, 'mode'),
      target: fields.target_temperature,
      fan: given(fields.fan_speed) ? option(FAN_OPTIONS, fields.fan_speed, 'fan speed') : null,
    });
    const indoor = record.status ? indoorCelsius(record.status) : null;
    return indoor === null ? {} : { indoor_temperature: indoor };
  },

  async turn_off_all(hub) {
    return { count: await hub.turnOffAll() };
  },
};
