// -----------------------------------------------------------------------------
// The local protocol of the AEH-W4A1 Wi-Fi module (Hisense air conditioners
// and their OEM brands), as the pyaehw4a1 library speaks it (Apache-2.0,
// https://github.com/bannhead/pyaehw4a1, used by Home Assistant's
// `hisense_aehw4a1` integration).
//
// TCP port 8888, one short connection per exchange:
// - `AT+XMV` (plain ASCII) answers a line `+XMV:<version>`: the probe;
// - binary frames `F4 F5 <body> <checksum> F4 FB`. The body starts with
//   `00 40` (to the module) or `01 40` (from it), then a length byte, a fixed
//   addressing part, the command type and subtype (bytes 13 and 14 of the
//   frame) and the payload. The checksum is the 16-bit sum of the body. A
//   0xF4 inside the body or the checksum is doubled, so it cannot be taken
//   for the end marker: pyaehw4a1's "16 °C" frame shows it (checksum 0x01F4
//   sent as `01 F4 F4`).
//
// The status (type 102, subtype 0) is a bit field; the offsets below are
// those of pyaehw4a1's responses.py (bit 1 = most significant bit of the
// first data byte). The commands (type 101) set one group of settings each:
// every field there carries a "change" flag in its lowest bit, which is why
// a value v is sent as 2v + 1 and a zero byte leaves the setting alone.
// -----------------------------------------------------------------------------

export const PORT = 8888;

const START = [0xf4, 0xf5];
const END = [0xf4, 0xfb];
const ESCAPE = 0xf4;

// Setpoint range of the units, in °C and in °F (the remote's).
export const TARGET_MIN = 16;
export const TARGET_MAX = 32;
export const TARGET_MIN_F = 61;
export const TARGET_MAX_F = 90;

// Bytes 0-15 of a status answer, before its data (pyaehw4a1 correct_102_0).
export const STATUS_HEADER = Buffer.from('f4f50140490100fe0101010100660001', 'hex');
// First data byte of a status answer.
export const STATUS_DATA_OFFSET = 16;

// Bodies of the frames pyaehw4a1 sends (commands.py), without the start,
// checksum and end bytes. Frames are built from them by `frame()`;
// test/protocol.test.js checks the result against the library's bytes.
const READ_STATUS = '00400c00000101fe01000066000000';
const COMMAND_PREFIX = '00402900000101fe0100006500';
const COMMAND_BODIES = {
  on: '0000000c000000000400000000000000000000000000000000000000000000',
  off: '00000104000000000401000000000100000155000100000000000000000000',
  mode_cool: '00010150350000000400000000000000100104001000000000000000000000',
  mode_heat: '000101302f0000000400000000000000100104001000000000000000000000',
  mode_fan: '00070110330000000400000000000000100104001000000000000000000000',
  mode_dry: '00010170330000000400000000000000100104001000000000000000000000',
  speed_mute: '00030100000000000400000000000000000004003000000000000000000000',
  speed_low: '00050100000000000400000000000000000004001000000000000000000000',
  speed_med: '00070100000000000400000000000000000004001000000000000000000000',
  speed_max: '00090100000000000400000000000000000004001000000000000000000000',
  speed_auto: '00010100000000000400000000000000000004001000000000000000000000',
  turbo_on: '0001010000000000040000000000000000005c001000000000000000000000',
  turbo_off: '00010100000000000400000000000000000054001000000000000000000000',
  energysave_on: '00000000000000000400000000000000000034000000000000000000000000',
  energysave_off: '00000000000000000400000000000000000014000000000000000000000000',
  vert_dir: '00000000000000000400000000000000014000000000000000000000000000',
  vert_swing: '0000000000000000040000000000000001c000000000000000000000000000',
  hor_dir: '00000000000000000400000000000000001000000000140000000000000000',
  hor_swing: '00000000000000000400000000000000003000000000140000000000000000',
};
// Index, in a command body, of the setpoint byte (frame byte 19).
const TARGET_BYTE = 19 - 2;

export const COMMANDS = Object.keys(COMMAND_BODIES);

const sum16 = (bytes) => bytes.reduce((total, byte) => (total + byte) & 0xffff, 0);

/** Double every 0xF4 of the body and checksum. */
function escape(bytes) {
  const out = [];
  for (const byte of bytes) {
    out.push(byte);
    if (byte === ESCAPE) {
      out.push(ESCAPE);
    }
  }
  return out;
}

/** A complete frame from its body (Buffer or hex). */
export function frame(body) {
  const bytes = [...(typeof body === 'string' ? Buffer.from(body, 'hex') : body)];
  const checksum = sum16(bytes);
  return Buffer.from([...START, ...escape([...bytes, checksum >> 8, checksum & 0xff]), ...END]);
}

/** The frame asking for the full status (pyaehw4a1 status_102_0). */
export const statusRequest = () => frame(READ_STATUS);

/** One of the fixed commands (`on`, `mode_cool`, `speed_low`...). */
export function commandFrame(name) {
  const body = COMMAND_BODIES[name];
  if (!body) {
    throw new Error(`Unknown command ${name}`);
  }
  return frame(COMMAND_PREFIX + body);
}

/**
 * The setpoint command, in the unit the unit displays (pyaehw4a1 temp_<n>_C
 * and temp_<n>_F differ only by this byte).
 */
export function targetFrame(value, fahrenheit = false) {
  const [min, max] = fahrenheit ? [TARGET_MIN_F, TARGET_MAX_F] : [TARGET_MIN, TARGET_MAX];
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`Setpoint ${value} outside ${min}-${max}`);
  }
  const body = Buffer.from(COMMAND_PREFIX + '0'.repeat(62), 'hex');
  body[TARGET_BYTE] = value * 2 + 1;
  body[23 - 2] = 0x04; // the constant byte every pyaehw4a1 setpoint frame carries
  return frame(body);
}

/**
 * Look for one complete frame in what the module sent so far.
 * @param {Buffer} buffer
 * @returns {{ frame: Buffer, checksumOk: boolean, end: number } | null} the frame without
 *   its escapes (start and end included), or null when it is not complete yet
 */
export function readFrame(buffer) {
  const start = buffer.indexOf(Buffer.from(START));
  if (start < 0) {
    return null;
  }
  // `end`: index in `buffer` just after the frame (where the next one may start).
  const bytes = [...START];
  for (let i = start + 2; i < buffer.length; i += 1) {
    const byte = buffer[i];
    if (byte !== ESCAPE) {
      bytes.push(byte);
      continue;
    }
    const next = buffer[i + 1];
    if (next === undefined) {
      return null;
    }
    if (next === END[1]) {
      bytes.push(...END);
      const body = bytes.slice(2, -4);
      const checksum = (bytes[bytes.length - 4] << 8) | bytes[bytes.length - 3];
      return { frame: Buffer.from(bytes), checksumOk: sum16(body) === checksum, end: i + 2 };
    }
    // A doubled 0xF4 is one data byte (any other follower is kept as is).
    bytes.push(byte);
    if (next === ESCAPE) {
      i += 1;
    }
  }
  return null;
}

/** "102_0": the type and subtype of a frame from the module. */
export const frameType = (bytes) => `${bytes[13]}_${bytes[14]}`;

/** Whether the frame comes from a module (`F4 F5 01 40`). */
export const isAnswer = (bytes) => bytes.length >= 16 && bytes[2] === 0x01 && bytes[3] === 0x40;

// Field values of the status, as pyaehw4a1 and Home Assistant read them.
export const AC_MODES = { FAN: 0, HEAT: 1, COOL: 2, DRY: 3 };
// `wind_status`: 0 or 1 auto (0 is what heating reports), 2 mute, 4 low,
// 6 medium, 8 high.
export const WIND = { AUTO: 1, AUTO_HEAT: 0, MUTE: 2, LOW: 4, MEDIUM: 6, HIGH: 8 };

const bit = (byte, mask) => ((byte & mask) !== 0 ? 1 : 0);

/**
 * Decode a status answer (type 102, subtype 0).
 * @param {Buffer} bytes a frame from readFrame()
 * @returns {object} the fields the integration uses, temperatures as sent
 *   (°F when `fahrenheit`)
 */
export function parseStatus(bytes) {
  if (!isAnswer(bytes) || frameType(bytes) !== '102_0') {
    throw new Error(`Not a status answer (type ${frameType(bytes)})`);
  }
  const data = bytes.subarray(STATUS_DATA_OFFSET, bytes.length - 4);
  if (data.length < 22) {
    throw new Error(`Status answer too short (${data.length} data bytes)`);
  }
  return {
    wind: data[0], // bits 1-8
    sleep: data[1] >> 1, // bits 9-15
    mode: data[2] >> 4, // bits 17-20
    power: bit(data[2], 0x08), // bit 21
    target: data[3], // bits 25-32
    indoor: data[4], // bits 33-40
    fahrenheit: bit(data[10], 0x02), // bit 87
    swingVertical: bit(data[19], 0x80), // bit 153 (up_down)
    swingHorizontal: bit(data[19], 0x40), // bit 154 (left_right)
    eco: bit(data[19], 0x04), // bit 158 (low_electricity)
    turbo: bit(data[19], 0x02), // bit 159 (efficient)
  };
}

/**
 * Build a status answer: what the fake module of the tests sends, from the
 * same bit offsets.
 * @param {object} status parseStatus() fields
 */
export function statusAnswer(status) {
  const data = Buffer.alloc(62);
  data[0] = status.wind;
  data[1] = (status.sleep ?? 0) << 1;
  data[2] = (status.mode << 4) | (status.power ? 0x08 : 0);
  data[3] = status.target;
  data[4] = status.indoor;
  data[10] = status.fahrenheit ? 0x02 : 0;
  data[19] =
    (status.swingVertical ? 0x80 : 0) |
    (status.swingHorizontal ? 0x40 : 0) |
    (status.eco ? 0x04 : 0) |
    (status.turbo ? 0x02 : 0);
  // Pipe and outdoor temperatures, so the fixtures look like a unit's.
  data[5] = status.pipe ?? 30;
  data[28] = status.outdoor ?? 12;
  const header = Buffer.from(STATUS_HEADER);
  header[4] = header.length - 5 + data.length; // length byte: up to the checksum
  return frame(Buffer.concat([header.subarray(2), data]));
}

/** `+XMV:<version>` from the AT probe, or null. */
export function parseVersion(text) {
  const match = /\+XMV:\s*([^\r\n]*)/.exec(text);
  return match ? match[1].trim().slice(0, 40) || 'unknown' : null;
}

/** °F to °C, to the half degree. */
export const toCelsius = (fahrenheit) => Math.round(((fahrenheit - 32) * 10) / 9) / 2;
/** °C to the nearest whole °F within the remote's range. */
export const toFahrenheit = (celsius) =>
  Math.min(TARGET_MAX_F, Math.max(TARGET_MIN_F, Math.round((celsius * 9) / 5 + 32)));
