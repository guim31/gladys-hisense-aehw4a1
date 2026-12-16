// -----------------------------------------------------------------------------
// TCP exchanges with AEH-W4A1 modules: one short connection per request, as
// pyaehw4a1 does (the module serves one client at a time and closes idle
// connections). Requests to the same module are queued, never concurrent.
//
// Unlike pyaehw4a1, which reads once and takes the first 100 bytes, an answer
// is read until its end marker: TCP may cut a frame in two.
// -----------------------------------------------------------------------------

import { connect as netConnect } from 'node:net';
import {
  PORT,
  commandFrame,
  isAnswer,
  parseStatus,
  parseVersion,
  readFrame,
  statusRequest,
  targetFrame,
} from './protocol.js';

export const CLIENT_TIMINGS = {
  connectTimeoutMs: 2000,
  answerTimeoutMs: 3000,
  // Attempts of one request (pyaehw4a1 tries up to five times).
  attempts: 3,
  retryDelayMs: 300,
  // A probe of the network search: one attempt, shorter.
  probeTimeoutMs: 1500,
};

const MAX_ANSWER = 4096;

/** A failed exchange: `kind` is unreachable, timeout or bad-answer. */
export class ModuleError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'ModuleError';
    this.kind = kind;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Aehw4a1Client {
  /**
   * @param {object} [options]
   * @param {(host: string, port: number) => import('node:net').Socket} [options.connect]
   *   test seam: opens the TCP connection
   * @param {object} [options.timings] CLIENT_TIMINGS overrides
   */
  constructor({ connect, timings } = {}) {
    this.connect = connect ?? ((host, port) => netConnect({ host, port }));
    this.timings = { ...CLIENT_TIMINGS, ...timings };
    /** @type {Map<string, Promise>} the last request queued per module */
    this.queues = new Map();
  }

  /** Run `task` after the requests already queued for `host`. */
  queue(host, task) {
    const previous = this.queues.get(host) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task);
    this.queues.set(host, next);
    next
      .catch(() => {})
      .finally(() => {
        if (this.queues.get(host) === next) {
          this.queues.delete(host);
        }
      });
    return next;
  }

  /**
   * One connection: send `payload`, resolve with what `complete` extracts
   * from the bytes received.
   */
  exchange(host, payload, complete, { connectTimeoutMs, answerTimeoutMs }) {
    return new Promise((resolve, reject) => {
      let received = Buffer.alloc(0);
      let connected = false;
      let settled = false;
      const socket = this.connect(host, PORT);
      const finish = (err, value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (err) {
          reject(err);
        } else {
          resolve(value);
        }
      };
      let timer = setTimeout(
        () => finish(new ModuleError('unreachable', `no TCP connection to ${host}:${PORT}`)),
        connectTimeoutMs,
      );
      socket.on('connect', () => {
        connected = true;
        clearTimeout(timer);
        timer = setTimeout(
          () => finish(new ModuleError('timeout', `no answer from ${host}`)),
          answerTimeoutMs,
        );
        socket.write(payload);
      });
      socket.on('data', (chunk) => {
        received = Buffer.concat([received, chunk]);
        let value;
        try {
          value = complete(received);
        } catch (err) {
          finish(new ModuleError('bad-answer', `${host}: ${err.message}`));
          return;
        }
        if (value !== null) {
          finish(null, value);
        } else if (received.length > MAX_ANSWER) {
          finish(new ModuleError('bad-answer', `${host}: answer too long`));
        }
      });
      socket.on('error', (err) => {
        finish(
          new ModuleError(
            connected ? 'timeout' : 'unreachable',
            `${host}: ${err.code ?? err.message}`,
          ),
        );
      });
      socket.on('close', () => {
        if (connected && received.length > 0) {
          // What came before the module hung up may still be a whole answer.
          try {
            const value = complete(received, true);
            if (value !== null) {
              finish(null, value);
              return;
            }
          } catch (err) {
            finish(new ModuleError('bad-answer', `${host}: ${err.message}`));
            return;
          }
        }
        finish(
          new ModuleError(
            connected ? 'timeout' : 'unreachable',
            `${host} closed the connection without answering`,
          ),
        );
      });
    });
  }

  /** A request, retried on a lost connection or a missing answer. */
  async request(host, payload, complete, { attempts = this.timings.attempts } = {}) {
    return this.queue(host, async () => {
      let lastError;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (attempt > 0) {
          await sleep(this.timings.retryDelayMs);
        }
        try {
          return await this.exchange(host, payload, complete, this.timings);
        } catch (err) {
          lastError = err;
          if (err.kind === 'bad-answer') {
            break;
          }
        }
      }
      throw lastError;
    });
  }

  /** The full status of the unit (parseStatus fields). */
  status(host) {
    return this.request(host, statusRequest(), (bytes) => {
      const found = readFrame(bytes);
      return found ? parseStatus(found.frame) : null;
    });
  }

  /** Send a fixed command (`on`, `mode_cool`...) or a setpoint `{ target, fahrenheit }`. */
  command(host, command) {
    const payload =
      typeof command === 'string'
        ? commandFrame(command)
        : targetFrame(command.target, command.fahrenheit);
    return this.request(host, payload, (bytes) => {
      const found = readFrame(bytes);
      if (!found) {
        return null;
      }
      if (!isAnswer(found.frame)) {
        throw new Error('unexpected frame in answer to a command');
      }
      return true;
    });
  }

  /**
   * The `AT+XMV` probe: the module's version string, or a ModuleError. One
   * attempt, short timeouts: the network search probes hundreds of addresses.
   */
  probe(host) {
    const timeout = this.timings.probeTimeoutMs;
    return this.queue(host, () =>
      this.exchange(
        host,
        Buffer.from('AT+XMV', 'ascii'),
        (bytes, final = false) => {
          const text = bytes.toString('latin1');
          if (!final && !text.includes('\n') && bytes.length < 64) {
            return null;
          }
          const version = parseVersion(text);
          if (version === null) {
            throw new Error('not an AEH-W4A1 module');
          }
          return version;
        },
        { connectTimeoutMs: timeout, answerTimeoutMs: timeout },
      ),
    );
  }
}
