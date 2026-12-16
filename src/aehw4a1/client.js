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
  frameType,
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
  constructor(kind, message, { retry = false } = {}) {
    super(message);
    this.name = 'ModuleError';
    this.kind = kind;
    // A corrupted answer is worth another try; a foreign service is not.
    this.retry = retry;
  }
}

/** A garbled answer (bad checksum): retried like a missing one. */
class GarbledAnswer extends Error {}

/**
 * The first frame of type `type` in `bytes`, skipping the others; null while
 * incomplete. A frame with a wrong checksum is refused.
 */
function findFrame(bytes, accept) {
  let rest = bytes;
  for (;;) {
    const found = readFrame(rest);
    if (!found) {
      return null;
    }
    if (accept(found.frame)) {
      if (!found.checksumOk) {
        throw new GarbledAnswer('wrong checksum');
      }
      return found.frame;
    }
    rest = rest.subarray(found.end);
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
          finish(
            new ModuleError('bad-answer', `${host}: ${err.message}`, {
              retry: err instanceof GarbledAnswer,
            }),
          );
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
            finish(
              new ModuleError('bad-answer', `${host}: ${err.message}`, {
                retry: err instanceof GarbledAnswer,
              }),
            );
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

  /** One request (not queued), retried on a lost connection or a missing or garbled answer. */
  async attempt(host, payload, complete, attempts = this.timings.attempts) {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) {
        await sleep(this.timings.retryDelayMs);
      }
      try {
        return await this.exchange(host, payload, complete, this.timings);
      } catch (err) {
        lastError = err;
        if (err.kind === 'bad-answer' && !err.retry) {
          break;
        }
      }
    }
    throw lastError;
  }

  /** A request, queued behind the others to the same module. */
  request(host, payload, complete, { attempts } = {}) {
    return this.queue(host, () => this.attempt(host, payload, complete, attempts));
  }

  /** The full status of the unit (parseStatus fields). */
  status(host, { attempts } = {}) {
    return this.request(
      host,
      statusRequest(),
      (bytes) => {
        const found = findFrame(bytes, (frame) => isAnswer(frame) && frameType(frame) === '102_0');
        return found ? parseStatus(found) : null;
      },
      { attempts },
    );
  }

  /** Arguments of attempt() for a command. */
  commandRequest(command) {
    const payload =
      typeof command === 'string'
        ? commandFrame(command)
        : targetFrame(command.target, command.fahrenheit);
    // Any frame from the module acknowledges (what a real module answers is
    // not documented); our own frames echoed back would not start `01 40`.
    return [payload, (bytes) => (findFrame(bytes, isAnswer) ? true : null)];
  }

  /** Send a fixed command (`on`, `mode_cool`...) or a setpoint `{ target, fahrenheit }`. */
  command(host, command) {
    const [payload, complete] = this.commandRequest(command);
    return this.request(host, payload, complete);
  }

  /** Several commands in a row, as one queued task: nothing slips in between. */
  commands(host, commands) {
    return this.queue(host, async () => {
      for (const command of commands) {
        const [payload, complete] = this.commandRequest(command);
        await this.attempt(host, payload, complete);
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
