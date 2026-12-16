// -----------------------------------------------------------------------------
// What the container writes at the default level (info): the life of the
// units and of Gladys, never one line per reading, a repeated failure once.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEATURE_KEYS } from '../src/devices.js';
import { createAll, createWorld, deviceId, featureId } from './helpers/world.js';

/** Everything written on stdout and stderr while `fn` runs, at `level`. */
async function capture(t, fn, level = 'info') {
  const lines = [];
  const previous = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = level;
  const write = (chunk) => {
    lines.push(...String(chunk).split('\n').filter(Boolean));
    return true;
  };
  const stdout = t.mock.method(process.stdout, 'write', write);
  const stderr = t.mock.method(process.stderr, 'write', write);
  try {
    await fn();
  } finally {
    stdout.mock.restore();
    stderr.mock.restore();
    process.env.LOG_LEVEL = previous;
  }
  return lines;
}

async function createdWorld(t, options) {
  const world = await createWorld(options);
  t.after(() => world.stop());
  await createAll(world);
  return world;
}

const HOST = '192.0.2.10';

test('logs: normal readings, with changes, write nothing at the info level', async (t) => {
  const world = await createdWorld(t);
  const [unit] = world.units;
  const lines = await capture(t, async () => {
    for (const indoor of [25, 26, 26]) {
      unit.state.indoor = indoor;
      await world.hub.pollAll();
    }
    await world.hub.idle();
  });
  assert.equal(world.fake.lastState(featureId(world.gladys, HOST, FEATURE_KEYS.INDOOR)), 26);
  assert.deepEqual(lines, []);
});

test('logs: one line per command of the user, nothing else', async (t) => {
  const world = await createdWorld(t);
  const lines = await capture(t, async () => {
    await world.fake.setValue(
      { external_id: deviceId(world.gladys, HOST) },
      { external_id: featureId(world.gladys, HOST, FEATURE_KEYS.TARGET) },
      23,
    );
  });
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /Hisense 192\.0\.2\.10: target-temperature set to 23/);
});

test('logs: a lost unit is said once when lost and once when back', async (t) => {
  const world = await createdWorld(t);
  const [unit] = world.units;
  const lines = await capture(t, async () => {
    await unit.close();
    for (let i = 0; i < 5; i += 1) {
      await world.hub.pollAll();
    }
    await unit.listen();
    await world.hub.pollAll();
    await world.hub.pollAll();
  });
  assert.equal(lines.length, 2, lines.join('\n'));
  assert.match(lines[0], /no longer answers at 192\.0\.2\.10/);
  assert.match(lines[1], /answers again at 192\.0\.2\.10/);
});

test('logs: an address that never answers is said once', async (t) => {
  const lines = await capture(t, async () => {
    const world = await createWorld({ units: [], config: { hosts: '192.0.2.99' } });
    for (let i = 0; i < 3; i += 1) {
      await world.hub.refreshMany([...world.hub.records.values()]);
    }
    await world.stop();
  });
  const about = lines.filter((line) => line.includes('192.0.2.99'));
  assert.equal(about.length, 1, lines.join('\n'));
  assert.match(about[0], /WARN.*No AEH-W4A1 module answers at 192\.0\.2\.99/);
});
