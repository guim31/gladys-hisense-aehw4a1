// -----------------------------------------------------------------------------
// A fake AEH-W4A1 module: a real TCP server on 127.0.0.1 that speaks the
// frames of pyaehw4a1. It recognizes the library's own command bytes
// (test/fixtures/pyaehw4a1/commands.json), applies them to its state the way
// the fields of the frames say (a mode command also sets that mode's default
// setpoint, a setpoint frame only the setpoint), and answers every frame
// with its status (type 102, subtype 0), built from the bit offsets of
// pyaehw4a1's responses.py.
//
// Developed without the hardware: what a real module answers to a command is
// not documented; the client only requires a frame from the module.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { AC_MODES, WIND, readFrame, statusAnswer } from '../../src/aehw4a1/protocol.js';

const { frames } = JSON.parse(
  readFileSync(new URL('../fixtures/pyaehw4a1/commands.json', import.meta.url), 'utf8'),
);
// Keyed by the frame read back (escapes removed), as the fake receives it.
const BY_HEX = new Map(
  Object.entries(frames).map(([name, hex]) => [
    readFrame(Buffer.from(hex, 'hex')).frame.toString('hex'),
    name,
  ]),
);

// What each pyaehw4a1 command does (its fields read the same way).
const EFFECTS = {
  on: { power: 1 },
  off: { power: 0 },
  mode_cool: { mode: AC_MODES.COOL, target: 26 },
  mode_heat: { mode: AC_MODES.HEAT, target: 23 },
  mode_fan: { mode: AC_MODES.FAN, target: 25, wind: WIND.MEDIUM },
  mode_dry: { mode: AC_MODES.DRY, target: 25 },
  speed_mute: { wind: WIND.MUTE },
  speed_low: { wind: WIND.LOW },
  speed_med: { wind: WIND.MEDIUM },
  speed_max: { wind: WIND.HIGH },
  speed_auto: { wind: WIND.AUTO },
  turbo_on: { turbo: 1, wind: WIND.AUTO },
  turbo_off: { turbo: 0, wind: WIND.AUTO },
  energysave_on: { eco: 1 },
  energysave_off: { eco: 0 },
  vert_dir: { swingVertical: 0 },
  vert_swing: { swingVertical: 1 },
  hor_dir: { swingHorizontal: 0 },
  hor_swing: { swingHorizontal: 1 },
  status_102_0: {},
};

export const DEFAULT_STATE = {
  power: 1,
  mode: AC_MODES.COOL,
  target: 24,
  indoor: 27,
  wind: WIND.LOW,
  sleep: 0,
  fahrenheit: 0,
  swingVertical: 0,
  swingHorizontal: 0,
  eco: 0,
  turbo: 0,
};

export class FakeModule {
  /**
   * @param {string} host the address the integration knows it by
   * @param {object} [state] DEFAULT_STATE overrides
   */
  constructor(host, state = {}) {
    this.host = host;
    this.state = { ...DEFAULT_STATE, ...state };
    this.version = '4.4.6';
    this.received = [];
    // `silent`: accepts the connection, never answers. `split`: sends each
    // answer in two TCP segments.
    this.silent = false;
    this.split = false;
    // `lag`: answers a command with the status from before it, and applies it
    // right after (a unit slower than its Wi-Fi module).
    this.lag = false;
    // `garble`: corrupts the checksum of the next N answers.
    this.garble = 0;
    this.server = null;
    this.port = null;
    this.sockets = new Set();
  }

  async listen() {
    this.server = createServer((socket) => this.serve(socket));
    await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.port = this.server.address().port;
    return this;
  }

  /** Power cut: the port refuses connections until `listen()` again. */
  async close() {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
  }

  /** The commands received, by pyaehw4a1 name. */
  commands() {
    return this.received.filter((name) => name !== 'status_102_0' && name !== 'AT+XMV');
  }

  serve(socket) {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (this.silent) {
        return;
      }
      if (buffer.toString('latin1').startsWith('AT+XMV')) {
        this.received.push('AT+XMV');
        buffer = Buffer.alloc(0);
        socket.end(`+XMV:${this.version}\r\n`);
        return;
      }
      const found = readFrame(buffer);
      if (!found) {
        return;
      }
      buffer = Buffer.alloc(0);
      const name = BY_HEX.get(found.frame.toString('hex'));
      if (!name || !found.checksumOk) {
        // An unknown frame: a real module ignores it.
        this.received.push(`unknown:${found.frame.toString('hex')}`);
        return;
      }
      this.received.push(name);
      const before = statusAnswer(this.state);
      const temp = /^temp_(\d+)_([CF])$/.exec(name);
      if (temp) {
        this.state.target = Number(temp[1]);
      } else {
        Object.assign(this.state, EFFECTS[name]);
      }
      let answer = this.lag && name !== 'status_102_0' ? before : statusAnswer(this.state);
      if (this.garble > 0) {
        this.garble -= 1;
        answer = Buffer.from(answer);
        answer[answer.length - 4] ^= 0x01;
      }
      this.answer(socket, answer);
    });
  }

  answer(socket, bytes) {
    if (!this.split) {
      socket.write(bytes);
      return;
    }
    socket.write(bytes.subarray(0, 20));
    setTimeout(() => socket.write(bytes.subarray(20)), 5);
  }
}

/**
 * The fake network: `connect(host, port)` reaches the fake module listening
 * for that address, and a refused port for any other address.
 */
export function createNetwork(modules) {
  return {
    modules,
    connect(host) {
      const module = modules.find((candidate) => candidate.host === host);
      const port = module?.server ? module.port : 1;
      return connect({ host: '127.0.0.1', port });
    },
  };
}
