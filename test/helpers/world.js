// -----------------------------------------------------------------------------
// A complete test world: the SDK's fake Gladys, fake modules on real local
// TCP sockets, and a temporary /data, with the integration wired on top
// through registerHandlers. No timer runs unless asked: the tests read the
// units with `world.hub.pollAll()`.
// -----------------------------------------------------------------------------

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../../src/app.js';
import { DEVICE_TYPE, platformId } from '../../src/devices.js';
import { Store } from '../../src/store.js';
import { FakeModule, createNetwork } from './fakeModule.js';

// The integration logs every change; keep the test output readable.
process.env.LOG_LEVEL ??= 'silent';

// Fast timings: a module that does not answer fails in well under a second.
export const FAST_CLIENT = {
  connectTimeoutMs: 500,
  answerTimeoutMs: 200,
  attempts: 2,
  retryDelayMs: 5,
  probeTimeoutMs: 1000,
};

/** Fake modules listening, at 192.0.2.10, .11... with the given states. */
export async function modules(...states) {
  return Promise.all(
    states.map((state, index) => new FakeModule(`192.0.2.${10 + index}`, state).listen()),
  );
}

/**
 * @param {object} [options]
 * @param {FakeModule[]} [options.units] the fake modules of the network
 * @param {object} [options.config] raw integration config (default: their addresses, English)
 * @param {Array} [options.created] devices already created in Gladys
 */
export async function createWorld({
  units,
  config,
  created = [],
  connect = true,
  dataDir = mkdtempSync(join(tmpdir(), 'gladys-hisense-')),
  timings = {},
  timers = false,
  now,
  startRetryMs,
} = {}) {
  const fakes = units ?? (await modules({}));
  const network = createNetwork(fakes);
  const gladys = createFakeGladys({
    config: config ?? { hosts: fakes.map((unit) => unit.host).join(', '), language: 'en' },
    devices: created,
  });
  const app = registerHandlers(gladys, {
    store: new Store(dataDir),
    connect: network.connect,
    clientTimings: FAST_CLIENT,
    timers,
    timings,
    now,
    startRetryMs,
  });
  const stop = async () => {
    await app.stop();
    await Promise.all(fakes.map((unit) => unit.close()));
  };
  if (connect) {
    await gladys.connect();
    await app.ready;
  }
  return { gladys, fake: gladys.fake, network, app, hub: app.hub, dataDir, units: fakes, stop };
}

export const deviceId = (gladys, host) => gladys.externalIds(DEVICE_TYPE, platformId(host)).device;
export const featureId = (gladys, host, key) =>
  gladys.externalIds(DEVICE_TYPE, platformId(host)).feature(key);

/** Add every discovered device in Gladys, as the user would. */
export async function createAll(world) {
  for (const device of world.fake.discoveredDevices) {
    await world.fake.deviceCreated(device);
  }
  await world.hub.idle();
}

export { FakeModule };
