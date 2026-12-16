// -----------------------------------------------------------------------------
// The frames, byte for byte against the ones pyaehw4a1 sends (and Home
// Assistant with it), and the status decoding against its bit offsets.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  AC_MODES,
  COMMANDS,
  WIND,
  commandFrame,
  frame,
  parseStatus,
  parseVersion,
  readFrame,
  statusAnswer,
  statusRequest,
  targetFrame,
  toCelsius,
  toFahrenheit,
} from '../src/aehw4a1/protocol.js';

const { frames } = JSON.parse(
  await readFile(new URL('./fixtures/pyaehw4a1/commands.json', import.meta.url), 'utf8'),
);

test('every command frame is the one pyaehw4a1 sends', () => {
  assert.equal(COMMANDS.length, 19);
  for (const name of COMMANDS) {
    assert.equal(commandFrame(name).toString('hex'), frames[name], name);
  }
  assert.equal(statusRequest().toString('hex'), frames.status_102_0);
  assert.throws(() => commandFrame('temp_to_F'), /Unknown command/);
});

test('every setpoint frame is the one pyaehw4a1 sends, °C and °F', () => {
  for (let value = 16; value <= 32; value += 1) {
    assert.equal(targetFrame(value).toString('hex'), frames[`temp_${value}_C`], `${value} °C`);
  }
  for (let value = 61; value <= 90; value += 1) {
    assert.equal(
      targetFrame(value, true).toString('hex'),
      frames[`temp_${value}_F`],
      `${value} °F`,
    );
  }
  assert.throws(() => targetFrame(33), RangeError);
  assert.throws(() => targetFrame(60, true), RangeError);
});

test('a 0xF4 in the body or checksum is doubled, and read back as one byte', () => {
  // pyaehw4a1's 16 °C frame: checksum 0x01F4, sent as 01 F4 F4.
  const sixteen = Buffer.from(frames.temp_16_C, 'hex');
  assert.deepEqual([...sixteen.subarray(-5)], [0x01, 0xf4, 0xf4, 0xf4, 0xfb]);
  const read = readFrame(sixteen);
  assert.equal(read.checksumOk, true);
  assert.equal(read.frame.length, sixteen.length - 1);
  // A status whose setpoint byte is 0xF4 survives the round trip.
  const bytes = frame(Buffer.from('0140' + 'f4'.repeat(3), 'hex'));
  assert.equal(bytes.toString('hex'), 'f4f50140f4f4f4f4f4f4031df4fb');
  assert.equal(readFrame(bytes).frame.toString('hex'), 'f4f50140f4f4f4031df4fb');
});

test('readFrame waits for the end marker, skips noise, and checks the sum', () => {
  const answer = statusAnswer({ ...base(), target: 22 });
  assert.equal(readFrame(answer.subarray(0, 30)), null);
  assert.equal(readFrame(answer.subarray(0, answer.length - 1)), null);
  assert.equal(readFrame(Buffer.from('nothing')), null);
  const noisy = Buffer.concat([Buffer.from([0x00, 0x13]), answer]);
  assert.equal(readFrame(noisy).frame.length, answer.length);
  const broken = Buffer.from(answer);
  broken[20] ^= 0x01;
  assert.equal(readFrame(broken).checksumOk, false);
});

function base() {
  return {
    power: 1,
    mode: AC_MODES.COOL,
    target: 24,
    indoor: 26,
    wind: WIND.LOW,
    fahrenheit: 0,
    swingVertical: 0,
    swingHorizontal: 0,
    eco: 0,
    turbo: 0,
  };
}

test('the status fields sit at the bit offsets of pyaehw4a1', () => {
  const status = {
    power: 1,
    mode: AC_MODES.DRY,
    target: 23,
    indoor: 25,
    wind: WIND.MEDIUM,
    sleep: 2,
    fahrenheit: 1,
    swingVertical: 1,
    swingHorizontal: 0,
    eco: 1,
    turbo: 1,
  };
  const answer = readFrame(statusAnswer(status)).frame;
  // The 16-byte header of pyaehw4a1's correct_102_0, then the data.
  assert.equal(answer.subarray(0, 16).toString('hex'), 'f4f50140490100fe0101010100660001');
  assert.equal(answer.length, 0x49 + 9);
  const bits = [...answer.subarray(16)].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  const field = (offset, length) => bits.slice(offset - 1, offset - 1 + length);
  // Offsets of responses.py (_Data_102_0), read the way Home Assistant does.
  assert.equal(field(1, 8), '00000110'); // wind_status: medium
  assert.equal(field(9, 7), '0000010'); // sleep_status
  assert.equal(field(17, 4), '0011'); // mode_status: dry
  assert.equal(field(21, 1), '1'); // run_status
  assert.equal(parseInt(field(25, 8), 2), 23); // indoor_temperature_setting
  assert.equal(parseInt(field(33, 8), 2), 25); // indoor_temperature_status
  assert.equal(field(87, 1), '1'); // temperature_Fahrenheit
  assert.equal(field(153, 1), '1'); // up_down
  assert.equal(field(154, 1), '0'); // left_right
  assert.equal(field(158, 1), '1'); // low_electricity
  assert.equal(field(159, 1), '1'); // efficient
  assert.deepEqual(parseStatus(answer), status);
});

test('parseStatus refuses another frame type or a short one', () => {
  assert.throws(() => parseStatus(readFrame(commandFrame('on')).frame), /Not a status/);
  const short = readFrame(frame(Buffer.from('0140090100fe01010101006600010000', 'hex'))).frame;
  assert.throws(() => parseStatus(short), /too short/);
});

test('version and temperature helpers', () => {
  assert.equal(parseVersion('+XMV:4.4.6\r\n'), '4.4.6');
  assert.equal(parseVersion('+XMV:\r\n'), 'unknown');
  assert.equal(parseVersion('ERROR'), null);
  assert.equal(toCelsius(75), 24);
  assert.equal(toCelsius(80), 26.5);
  assert.equal(toFahrenheit(24), 75);
  assert.equal(toFahrenheit(10), 61);
});
