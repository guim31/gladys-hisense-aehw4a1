// -----------------------------------------------------------------------------
// From an AEH-W4A1 module to a Gladys device, and back: discovery payload,
// state values, and the commands each Gladys value sends.
//
// One Gladys device per module, keyed on its IP address: the protocol gives
// no MAC address nor serial number (Home Assistant keys it the same way). A
// DHCP reservation in the router keeps the address.
//
// The modes and fan speeds follow Home Assistant's mapping of pyaehw4a1's
// fields; turbo (`efficient`) is the Gladys "turbo" fan speed, the module's
// "mute" speed the Gladys "quiet" one.
//
// Feature keys are part of the external ids: permanent.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as CATEGORIES,
  DEVICE_FEATURE_TYPES as TYPES,
  DEVICE_FEATURE_UNITS as UNITS,
  DEVICE_POLL_FREQUENCIES,
} from '@gladysassistant/integration-sdk';
import {
  AC_MODES,
  TARGET_MAX,
  TARGET_MIN,
  WIND,
  toCelsius,
  toFahrenheit,
} from './aehw4a1/protocol.js';

export const DEVICE_TYPE = 'aehw4a1';

export const FEATURE_KEYS = {
  POWER: 'power',
  MODE: 'mode',
  TARGET: 'target-temperature',
  INDOOR: 'indoor-temperature',
  FAN: 'fan-speed',
  SWING_VERTICAL: 'swing-vertical',
  SWING_HORIZONTAL: 'swing-horizontal',
  ECO: 'eco',
};

// Gladys values (server/utils/constants.js of the core: AC_MODE,
// AC_FAN_SPEED, AC_SWING_*), mirrored here: the SDK does not export them.
export const AC_MODE = { AUTO: 0, COOLING: 1, HEATING: 2, DRYING: 3, FAN: 4 };
export const AC_FAN_SPEED = { AUTO: 0, LOW: 1, MID: 3, HIGH: 5, QUIET: 6, TURBO: 7 };
const SWING = { OFF: 0, SWING: 1 };

const GLADYS_MODE_OF_AC = {
  [AC_MODES.FAN]: AC_MODE.FAN,
  [AC_MODES.HEAT]: AC_MODE.HEATING,
  [AC_MODES.COOL]: AC_MODE.COOLING,
  [AC_MODES.DRY]: AC_MODE.DRYING,
};
export const MODE_COMMANDS = {
  [AC_MODE.COOLING]: 'mode_cool',
  [AC_MODE.HEATING]: 'mode_heat',
  [AC_MODE.DRYING]: 'mode_dry',
  [AC_MODE.FAN]: 'mode_fan',
};
const GLADYS_FAN_OF_WIND = {
  [WIND.AUTO]: AC_FAN_SPEED.AUTO,
  [WIND.AUTO_HEAT]: AC_FAN_SPEED.AUTO,
  [WIND.MUTE]: AC_FAN_SPEED.QUIET,
  [WIND.LOW]: AC_FAN_SPEED.LOW,
  [WIND.MEDIUM]: AC_FAN_SPEED.MID,
  [WIND.HIGH]: AC_FAN_SPEED.HIGH,
};
export const FAN_COMMANDS = {
  [AC_FAN_SPEED.AUTO]: 'speed_auto',
  [AC_FAN_SPEED.LOW]: 'speed_low',
  [AC_FAN_SPEED.MID]: 'speed_med',
  [AC_FAN_SPEED.HIGH]: 'speed_max',
  [AC_FAN_SPEED.QUIET]: 'speed_mute',
};

// What each mode command sets in the status: the mode, and the default
// setpoint its frame carries (byte 19 of pyaehw4a1's frames).
export const MODE_EFFECTS = {
  mode_cool: { mode: AC_MODES.COOL, target: 26, modeDefault: true },
  mode_heat: { mode: AC_MODES.HEAT, target: 23, modeDefault: true },
  mode_dry: { mode: AC_MODES.DRY, target: 25, modeDefault: true },
  mode_fan: { mode: AC_MODES.FAN, target: 25, modeDefault: true },
};

// Mode names, as words for the scene trigger variables.
export const MODE_WORDS = {
  [AC_MODE.COOLING]: 'cool',
  [AC_MODE.HEATING]: 'heat',
  [AC_MODE.DRYING]: 'dry',
  [AC_MODE.FAN]: 'fan',
};

// Feature and option names: frozen when the user creates the device, written
// in the language chosen in the configuration at that moment.
export const NAMES = {
  en: {
    power: 'Air conditioner',
    mode: 'Mode',
    'target-temperature': 'Target temperature',
    'indoor-temperature': 'Indoor temperature',
    'fan-speed': 'Fan speed',
    'swing-vertical': 'Vertical swing',
    'swing-horizontal': 'Horizontal swing',
    eco: 'Energy saving',
    modeCool: 'Cooling',
    modeHeat: 'Heating',
    modeDry: 'Drying',
    modeFan: 'Fan',
    fanAuto: 'Auto',
    fanLow: 'Low',
    fanMid: 'Medium',
    fanHigh: 'High',
    fanQuiet: 'Quiet',
    fanTurbo: 'Turbo',
    swingOff: 'Fixed',
    swingOn: 'Swing',
  },
  fr: {
    power: 'Climatiseur',
    mode: 'Mode',
    'target-temperature': 'Température de consigne',
    'indoor-temperature': 'Température intérieure',
    'fan-speed': 'Vitesse de ventilation',
    'swing-vertical': 'Balayage vertical',
    'swing-horizontal': 'Balayage horizontal',
    eco: "Économie d'énergie",
    modeCool: 'Froid',
    modeHeat: 'Chaud',
    modeDry: 'Déshumidification',
    modeFan: 'Ventilation',
    fanAuto: 'Auto',
    fanLow: 'Basse',
    fanMid: 'Moyenne',
    fanHigh: 'Haute',
    fanQuiet: 'Silencieux',
    fanTurbo: 'Turbo',
    swingOff: 'Fixe',
    swingOn: 'Balayage',
  },
  de: {
    power: 'Klimagerät',
    mode: 'Modus',
    'target-temperature': 'Solltemperatur',
    'indoor-temperature': 'Innentemperatur',
    'fan-speed': 'Lüftergeschwindigkeit',
    'swing-vertical': 'Vertikale Lamellen',
    'swing-horizontal': 'Horizontale Lamellen',
    eco: 'Energiesparen',
    modeCool: 'Kühlen',
    modeHeat: 'Heizen',
    modeDry: 'Entfeuchten',
    modeFan: 'Lüften',
    fanAuto: 'Auto',
    fanLow: 'Niedrig',
    fanMid: 'Mittel',
    fanHigh: 'Hoch',
    fanQuiet: 'Leise',
    fanTurbo: 'Turbo',
    swingOff: 'Fest',
    swingOn: 'Schwenken',
  },
  es: {
    power: 'Aire acondicionado',
    mode: 'Modo',
    'target-temperature': 'Temperatura objetivo',
    'indoor-temperature': 'Temperatura interior',
    'fan-speed': 'Velocidad del ventilador',
    'swing-vertical': 'Oscilación vertical',
    'swing-horizontal': 'Oscilación horizontal',
    eco: 'Ahorro de energía',
    modeCool: 'Frío',
    modeHeat: 'Calor',
    modeDry: 'Deshumidificación',
    modeFan: 'Ventilación',
    fanAuto: 'Auto',
    fanLow: 'Baja',
    fanMid: 'Media',
    fanHigh: 'Alta',
    fanQuiet: 'Silencioso',
    fanTurbo: 'Turbo',
    swingOff: 'Fija',
    swingOn: 'Oscilación',
  },
};

export const namesFor = (language) => NAMES[language] ?? NAMES.en;

/** Address → platform id: "192.0.2.10" → "192-0-2-10". */
export const platformId = (host) => host.replaceAll('.', '-');

/** External ids of the Gladys device of a module. */
export const deviceIds = (gladys, host) => gladys.externalIds(DEVICE_TYPE, platformId(host));

/** Default name: "Hisense 192.0.2.10" (renamed by the user in Gladys). */
export const deviceName = (host) => `Hisense ${host}`;

const options = (labels) =>
  labels.map(([value, label], index) => ({ value, label, sort_order: index }));

export function modeOptions(language) {
  const n = namesFor(language);
  return options([
    [AC_MODE.COOLING, n.modeCool],
    [AC_MODE.HEATING, n.modeHeat],
    [AC_MODE.DRYING, n.modeDry],
    [AC_MODE.FAN, n.modeFan],
  ]);
}

export function fanOptions(language) {
  const n = namesFor(language);
  return options([
    [AC_FAN_SPEED.AUTO, n.fanAuto],
    [AC_FAN_SPEED.QUIET, n.fanQuiet],
    [AC_FAN_SPEED.LOW, n.fanLow],
    [AC_FAN_SPEED.MID, n.fanMid],
    [AC_FAN_SPEED.HIGH, n.fanHigh],
    [AC_FAN_SPEED.TURBO, n.fanTurbo],
  ]);
}

export function swingOptions(language) {
  const n = namesFor(language);
  return options([
    [SWING.OFF, n.swingOff],
    [SWING.SWING, n.swingOn],
  ]);
}

/** Feature specs of a module, in publication order. */
export function featureSpecs(language) {
  const names = namesFor(language);
  const AC = TYPES.AIR_CONDITIONING;
  const specs = [
    {
      key: FEATURE_KEYS.POWER,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.BINARY,
      min: 0,
      max: 1,
      history: true,
    },
    {
      key: FEATURE_KEYS.MODE,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.MODE,
      min: 0,
      max: 4,
      history: true,
      supported_options: modeOptions(language),
    },
    {
      key: FEATURE_KEYS.TARGET,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.TARGET_TEMPERATURE,
      unit: UNITS.CELSIUS,
      min: TARGET_MIN,
      max: TARGET_MAX,
      history: true,
    },
    {
      key: FEATURE_KEYS.INDOOR,
      category: CATEGORIES.TEMPERATURE_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.CELSIUS,
      min: -10,
      max: 50,
      read_only: true,
      history: true,
    },
    {
      key: FEATURE_KEYS.FAN,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.FAN_SPEED,
      min: 0,
      max: 7,
      history: false,
      supported_options: fanOptions(language),
    },
    {
      key: FEATURE_KEYS.SWING_VERTICAL,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.SWING_VERTICAL,
      min: 0,
      max: 1,
      history: false,
      supported_options: swingOptions(language),
    },
    {
      key: FEATURE_KEYS.SWING_HORIZONTAL,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.SWING_HORIZONTAL,
      min: 0,
      max: 1,
      history: false,
      supported_options: swingOptions(language),
    },
    {
      key: FEATURE_KEYS.ECO,
      category: CATEGORIES.SWITCH,
      type: TYPES.SWITCH.BINARY,
      min: 0,
      max: 1,
      history: false,
    },
  ];
  return specs.map((spec) => ({ ...spec, name: names[spec.key] }));
}

/** Discovery payload of one module. */
export function buildDevice(gladys, record, language) {
  const ids = deviceIds(gladys, record.host);
  return {
    name: deviceName(record.host),
    external_id: ids.device,
    model: 'AEH-W4A1',
    // The container reads every unit itself (src/hub.js); the core's poll
    // is a fallback, once a minute, skipped while the timer runs.
    should_poll: true,
    poll_frequency: DEVICE_POLL_FREQUENCIES.EVERY_MINUTES,
    params: [
      { name: 'IP_ADDRESS', value: record.host },
      ...(record.version ? [{ name: 'MODULE_VERSION', value: record.version }] : []),
    ],
    features: featureSpecs(language).map((spec) => {
      const feature = {
        name: spec.name,
        external_id: ids.feature(spec.key),
        category: spec.category,
        type: spec.type,
        min: spec.min,
        max: spec.max,
        read_only: spec.read_only === true,
        has_feedback: true,
        keep_history: spec.history,
      };
      if (spec.unit) {
        feature.unit = spec.unit;
      }
      if (spec.supported_options) {
        feature.supported_options = spec.supported_options;
      }
      return feature;
    }),
  };
}

/** Gladys mode of a status, or null (an unknown code). */
export const gladysMode = (status) => GLADYS_MODE_OF_AC[status?.mode] ?? null;

/** Gladys fan speed of a status: turbo wins over the speed it overrides. */
export function gladysFanSpeed(status) {
  if (status.turbo) {
    return AC_FAN_SPEED.TURBO;
  }
  return GLADYS_FAN_OF_WIND[status.wind] ?? null;
}

/** A temperature of the status in °C, or null when outside `min`..`max`. */
function celsius(status, raw, min, max) {
  const value = status.fahrenheit ? toCelsius(raw) : raw;
  return value >= min && value <= max ? value : null;
}

/** The setpoint in °C, or null (outside the remote's range: not set). */
export const targetCelsius = (status) => celsius(status, status.target, TARGET_MIN, TARGET_MAX);

/** The room temperature in °C, or null (no plausible value). */
export const indoorCelsius = (status) =>
  status.indoor === 0 ? null : celsius(status, status.indoor, -10, 50);

/**
 * Feature values of a module, by feature key: only what its last status told.
 * @param {object} status parseStatus() fields
 */
export function deviceValues(status) {
  const values = {
    [FEATURE_KEYS.POWER]: status.power,
    [FEATURE_KEYS.SWING_VERTICAL]: status.swingVertical,
    [FEATURE_KEYS.SWING_HORIZONTAL]: status.swingHorizontal,
    [FEATURE_KEYS.ECO]: status.eco,
  };
  const mode = gladysMode(status);
  if (mode !== null) {
    values[FEATURE_KEYS.MODE] = mode;
  }
  const target = targetCelsius(status);
  if (target !== null) {
    values[FEATURE_KEYS.TARGET] = target;
  }
  const indoor = indoorCelsius(status);
  if (indoor !== null) {
    values[FEATURE_KEYS.INDOOR] = indoor;
  }
  const fan = gladysFanSpeed(status);
  if (fan !== null) {
    values[FEATURE_KEYS.FAN] = fan;
  }
  return values;
}

/** The setpoint command for `value` °C, in the unit the unit displays. */
export function targetCommand(status, value) {
  const clamped = Math.min(TARGET_MAX, Math.max(TARGET_MIN, Math.round(value)));
  return status?.fahrenheit
    ? { target: toFahrenheit(value), fahrenheit: true }
    : { target: clamped, fahrenheit: false };
}
