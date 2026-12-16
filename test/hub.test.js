// -----------------------------------------------------------------------------
// The integration end to end, against the SDK's fake Gladys and fake modules
// on local TCP sockets: devices, states, commands and their rules, loss and
// return of a unit, the scene trigger, the network search, restarts.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AC_MODES, WIND } from '../src/aehw4a1/protocol.js';
import { AC_FAN_SPEED, AC_MODE, FEATURE_KEYS } from '../src/devices.js';
import { TRIGGER } from '../src/hub.js';
import {
  FakeModule,
  createAll,
  createWorld,
  deviceId,
  featureId,
  modules,
} from './helpers/world.js';

async function createdWorld(t, options) {
  const world = await createWorld(options);
  t.after(() => world.stop());
  await createAll(world);
  return world;
}

const HOST = '192.0.2.10';
const last = (world, key, host = HOST) => world.fake.lastState(featureId(world.gladys, host, key));
const set = (world, key, value, host = HOST) =>
  world.fake.setValue(
    { external_id: deviceId(world.gladys, host) },
    { external_id: featureId(world.gladys, host, key) },
    value,
  );

test('discovery: one device per answering module, the silent address only reported', async (t) => {
  const units = await modules({});
  const world = await createWorld({
    units,
    config: { hosts: '192.0.2.10, 192.0.2.99, nope', language: 'en' },
  });
  t.after(() => world.stop());
  const devices = world.fake.discoveredDevices;
  assert.equal(devices.length, 1);
  assert.equal(devices[0].name, 'Hisense 192.0.2.10');
  assert.equal(devices[0].external_id, deviceId(world.gladys, HOST));
  assert.deepEqual(devices[0].params, [
    { name: 'IP_ADDRESS', value: HOST },
    { name: 'MODULE_VERSION', value: '4.4.6' },
  ]);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  // Nothing published before the user adds the device.
  assert.deepEqual(world.fake.states, []);
});

test('discovery: no module answers, Gladys says so in four languages', async (t) => {
  const world = await createWorld({ units: [], config: { hosts: '192.0.2.50' } });
  t.after(() => world.stop());
  assert.equal(world.fake.connectionStatus.connected, false);
  assert.match(world.fake.connectionStatus.message.fr, /Aucun module AEH-W4A1 ne répond/);
  assert.ok(world.fake.connectionStatus.message.de);
});

test('states: published when the device is added, then only the changes', async (t) => {
  const world = await createdWorld(t);
  assert.equal(last(world, FEATURE_KEYS.POWER), 1);
  assert.equal(last(world, FEATURE_KEYS.MODE), AC_MODE.COOLING);
  assert.equal(last(world, FEATURE_KEYS.TARGET), 24);
  assert.equal(last(world, FEATURE_KEYS.INDOOR), 27);
  assert.equal(last(world, FEATURE_KEYS.FAN), AC_FAN_SPEED.LOW);
  assert.ok(world.fake.widgetRefreshes.includes('overview'));
  const count = world.fake.states.length;
  await world.hub.pollAll();
  assert.equal(world.fake.states.length, count, 'nothing changed, nothing sent');
  world.units[0].state.indoor = 28;
  await world.hub.pollAll();
  assert.equal(world.fake.states.length, count + 1);
  assert.equal(last(world, FEATURE_KEYS.INDOOR), 28);
});

test('states: a unit displaying Fahrenheit is published in Celsius', async (t) => {
  const units = await modules({ fahrenheit: 1, target: 75, indoor: 80 });
  const world = await createdWorld(t, { units });
  assert.equal(last(world, FEATURE_KEYS.TARGET), 24);
  assert.equal(last(world, FEATURE_KEYS.INDOOR), 26.5);
  const ack = await set(world, FEATURE_KEYS.TARGET, 22);
  assert.equal(ack.success, true);
  assert.deepEqual(units[0].commands(), ['temp_72_F']);
});

test('commands: power, swing and energy saving send the pyaehw4a1 frames', async (t) => {
  const world = await createdWorld(t);
  const [unit] = world.units;
  assert.equal((await set(world, FEATURE_KEYS.SWING_VERTICAL, 1)).success, true);
  assert.equal((await set(world, FEATURE_KEYS.SWING_HORIZONTAL, 1)).success, true);
  assert.equal((await set(world, FEATURE_KEYS.ECO, 1)).success, true);
  assert.equal((await set(world, FEATURE_KEYS.POWER, 0)).success, true);
  assert.deepEqual(unit.commands(), ['vert_swing', 'hor_swing', 'energysave_on', 'off']);
  assert.equal(last(world, FEATURE_KEYS.POWER), 0);
  assert.equal(last(world, FEATURE_KEYS.SWING_VERTICAL), 1);
  assert.equal(last(world, FEATURE_KEYS.ECO), 1);
  // Energy saving on a unit that is off turns it on first.
  await set(world, FEATURE_KEYS.ECO, 0);
  await set(world, FEATURE_KEYS.ECO, 1);
  assert.deepEqual(unit.commands().slice(-3), ['energysave_off', 'on', 'energysave_on']);
});

test('commands: a mode keeps the setpoint, and turns a unit that is off on', async (t) => {
  const world = await createdWorld(t);
  const [unit] = world.units;
  // mode_heat carries 23 °C: the 24 °C the unit had is sent again.
  await set(world, FEATURE_KEYS.MODE, AC_MODE.HEATING);
  assert.deepEqual(unit.commands(), ['mode_heat', 'temp_24_C']);
  assert.equal(last(world, FEATURE_KEYS.MODE), AC_MODE.HEATING);
  assert.equal(last(world, FEATURE_KEYS.TARGET), 24);
  await set(world, FEATURE_KEYS.MODE, AC_MODE.DRYING);
  assert.deepEqual(unit.commands().slice(2), ['mode_dry']);
  unit.state.power = 0;
  await world.hub.pollAll();
  // From off, after drying: the last cooling/heating setpoint comes back.
  await set(world, FEATURE_KEYS.MODE, AC_MODE.COOLING);
  assert.deepEqual(unit.commands().slice(3), ['mode_cool', 'on', 'temp_24_C']);
  assert.equal(last(world, FEATURE_KEYS.POWER), 1);
  assert.equal(last(world, FEATURE_KEYS.TARGET), 24);
  await world.hub.idle();
  // Only the remote's "off" fired it, never the commands of Gladys.
  assert.deepEqual(
    world.fake.sceneEvents.map((event) => event.data.change),
    ['turned_off'],
  );
});

test('commands: setpoint and fan speed follow the rules of the module', async (t) => {
  const world = await createdWorld(t, { config: { hosts: HOST, language: 'fr' } });
  const [unit] = world.units;
  assert.equal((await set(world, FEATURE_KEYS.TARGET, 21.6)).success, true);
  assert.equal(last(world, FEATURE_KEYS.TARGET), 22);
  assert.equal((await set(world, FEATURE_KEYS.FAN, AC_FAN_SPEED.TURBO)).success, true);
  assert.equal(last(world, FEATURE_KEYS.FAN), AC_FAN_SPEED.TURBO);
  assert.equal((await set(world, FEATURE_KEYS.FAN, AC_FAN_SPEED.HIGH)).success, true);
  assert.deepEqual(unit.commands(), ['temp_22_C', 'turbo_on', 'turbo_off', 'speed_max']);
  assert.equal(last(world, FEATURE_KEYS.FAN), AC_FAN_SPEED.HIGH);

  // Heating: the unit chooses the fan speed.
  unit.state.mode = AC_MODES.HEAT;
  await world.hub.pollAll();
  let ack = await set(world, FEATURE_KEYS.FAN, AC_FAN_SPEED.LOW);
  assert.equal(ack.success, false);
  assert.match(ack.error, /Froid ou Ventilation/);
  // Fan only: no Auto.
  unit.state.mode = AC_MODES.FAN;
  await world.hub.pollAll();
  ack = await set(world, FEATURE_KEYS.FAN, AC_FAN_SPEED.AUTO);
  assert.equal(ack.success, false);
  // Off: no setpoint.
  unit.state.power = 0;
  await world.hub.pollAll();
  ack = await set(world, FEATURE_KEYS.TARGET, 20);
  assert.equal(ack.success, false);
  assert.match(ack.error, /éteint/);
  assert.equal(unit.commands().length, 4, 'nothing sent for the refused commands');
});

test('reachability: unreachable after two missed reads, back when it answers', async (t) => {
  const world = await createdWorld(t);
  const [unit] = world.units;
  const id = deviceId(world.gladys, HOST);
  await unit.close();
  await world.hub.pollAll();
  assert.notEqual(world.fake.transports.at(-1)?.transport, 'unreachable');
  await world.hub.pollAll();
  assert.deepEqual(world.fake.transports.at(-1), {
    device_external_id: id,
    transport: 'unreachable',
  });
  assert.equal(world.fake.connectionStatus.connected, false);
  const ack = await set(world, FEATURE_KEYS.POWER, 0);
  assert.equal(ack.success, false);
  assert.match(ack.error, /does not answer/);
  await unit.listen();
  await world.hub.pollAll();
  assert.deepEqual(world.fake.transports.at(-1), { device_external_id: id, transport: 'local' });
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('trigger: a change made with the remote fires it, a Gladys command never', async (t) => {
  const world = await createdWorld(t);
  const [unit] = world.units;
  await set(world, FEATURE_KEYS.POWER, 0);
  await world.hub.idle();
  assert.deepEqual(world.fake.sceneEvents, []);
  unit.state.power = 1;
  await world.hub.pollAll();
  unit.state.target = 20;
  await world.hub.pollAll();
  unit.state.wind = WIND.HIGH; // not a change the trigger reports
  await world.hub.pollAll();
  await world.hub.idle();
  const device = deviceId(world.gladys, HOST);
  assert.deepEqual(world.fake.sceneEvents, [
    {
      key: TRIGGER,
      data: {
        device,
        change: 'turned_on',
        power: 'on',
        mode: 'cool',
        target_temperature: 24,
        indoor_temperature: 27,
      },
    },
    {
      key: TRIGGER,
      data: {
        device,
        change: 'settings',
        power: 'on',
        mode: 'cool',
        target_temperature: 20,
        indoor_temperature: 27,
      },
    },
  ]);
});

test('search: finds a module on the network given, keeps it after a restart', async (t) => {
  const units = await modules({}, {});
  const world = await createWorld({ units, config: { hosts: '', language: 'en' } });
  t.after(() => world.stop());
  assert.equal(world.fake.discoveredDevices.length, 0);
  assert.equal(world.fake.connectionStatus.connected, false);
  const ack = await world.fake.action('search', { network: '192.0.2.0/24' });
  assert.equal(ack.success, true, JSON.stringify(ack));
  assert.match(ack.data.message.en, /192\.0\.2\.0\/24 searched: 2 module\(s\) found/);
  assert.match(ack.data.message.fr, /2 climatiseur\(s\), 2 répondent/);
  assert.equal(world.fake.discoveredDevices.length, 2);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });

  // A restart without any address configured: the store remembers them.
  await world.app.stop();
  const again = await createWorld({ units, config: { hosts: '' }, dataDir: world.dataDir });
  t.after(() => again.app.stop());
  assert.equal(again.fake.discoveredDevices.length, 2);
});

test('search: without a network, the /24 of the addresses known is searched', async (t) => {
  const units = await modules({}, {});
  const world = await createWorld({ units, config: { hosts: '192.0.2.10' } });
  t.after(() => world.stop());
  assert.equal(world.fake.discoveredDevices.length, 1);
  const ack = await world.fake.action('search', {});
  assert.equal(ack.success, true);
  assert.equal(world.fake.discoveredDevices.length, 2);
});

test('search: failures are reported in red, in four languages', async (t) => {
  const world = await createWorld({ units: [], config: { hosts: '' } });
  t.after(() => world.stop());
  let ack = await world.fake.action('search', {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /Rien à parcourir/);
  ack = await world.fake.action('search', { network: '10.0.0.0/8' });
  assert.equal(ack.success, false);
  assert.match(ack.error.de, /kein Netzwerk/);
  ack = await world.fake.action('search', { network: '198.51.100.0/28' });
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /searched: 0 module\(s\) found\. No AEH-W4A1 module answers/);
  assert.match(ack.error.es, /Ningún módulo AEH-W4A1 responde/);
});

test('devices already in Gladys are known without any address configured', async (t) => {
  const units = await modules({});
  const first = await createWorld({ units });
  const created = first.fake.discoveredDevices;
  await first.app.stop();
  const world = await createWorld({ units, config: { hosts: '' }, created });
  t.after(() => world.stop());
  await world.hub.pollAll();
  assert.equal(last(world, FEATURE_KEYS.POWER), 1);
  // A module removed from the configuration but added to Gladys stays.
  await world.fake.configUpdated({ hosts: '' });
  assert.equal(world.fake.discoveredDevices.length, 1);
});

test('configuration: a new address is read at once and offered', async (t) => {
  const units = await modules({}, {});
  const world = await createWorld({ units, config: { hosts: '192.0.2.10' } });
  t.after(() => world.stop());
  await world.fake.configUpdated({ hosts: '192.0.2.10, 192.0.2.11' });
  assert.equal(world.fake.discoveredDevices.length, 2);
  await world.fake.configUpdated({ hosts: '192.0.2.11' });
  assert.deepEqual(
    world.fake.discoveredDevices.map((device) => device.name),
    ['Hisense 192.0.2.11'],
  );
});

test('scene actions: turn on with settings, turn every unit off', async (t) => {
  const units = await modules({ power: 0 }, {});
  const world = await createdWorld(t, { units });
  const device = deviceId(world.gladys, HOST);
  let ack = await world.fake.sceneAction('apply_settings', {
    device,
    mode: 'cool',
    target_temperature: 19,
    fan_speed: 'high',
  });
  assert.deepEqual(ack, { success: true, data: { outputs: { indoor_temperature: 27 } } });
  assert.deepEqual(units[0].commands(), ['mode_cool', 'on', 'temp_19_C', 'speed_max']);

  // Heating: the fan speed is left to the unit.
  ack = await world.fake.sceneAction('apply_settings', { device, mode: 'heat', fan_speed: 'low' });
  assert.equal(ack.success, true);
  assert.deepEqual(units[0].commands().slice(4), ['mode_heat', 'temp_19_C']);

  ack = await world.fake.sceneAction('turn_off_all', {});
  assert.deepEqual(ack, { success: true, data: { outputs: { count: 2 } } });
  assert.equal(units[0].state.power, 0);
  assert.equal(units[1].state.power, 0);

  ack = await world.fake.sceneAction('apply_settings', {
    device: 'ext:other:device',
    mode: 'cool',
  });
  assert.equal(ack.success, false);
});

test('polling: the hub reads the units by its own timer, without onPoll', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const world = await createdWorld(t, { timers: true });
  const [unit] = world.units;
  unit.state.indoor = 22;
  t.mock.timers.tick(30_000);
  await world.hub.idle();
  assert.equal(last(world, FEATURE_KEYS.INDOOR), 22);
});

test('polling: the core poll is skipped right after a read of the timer', async (t) => {
  let clock = 1_000_000;
  const world = await createdWorld(t, { now: () => clock });
  const [unit] = world.units;
  const reads = () => unit.received.filter((name) => name === 'status_102_0').length;
  const before = reads();
  await world.fake.poll({ external_id: deviceId(world.gladys, HOST) });
  assert.equal(reads(), before, 'just read: skipped');
  clock += 30_000;
  await world.fake.poll({ external_id: deviceId(world.gladys, HOST) });
  assert.equal(reads(), before + 1);
});

test('a module answering garbage is reported once, without crashing', async (t) => {
  const unit = await new FakeModule(HOST).listen();
  unit.serve = (socket) => {
    socket.on('error', () => {});
    socket.on('data', () =>
      socket.write(Buffer.from('f4f50140090100fe0101010100660001aaaa0000f4fb', 'hex')),
    );
  };
  const world = await createWorld({ units: [unit] });
  t.after(() => world.stop());
  assert.equal(world.fake.discoveredDevices.length, 0);
  assert.equal(world.fake.connectionStatus.connected, false);
});

test('trigger: a unit applying a Gladys command late does not fire it', async (t) => {
  const world = await createdWorld(t);
  const [unit] = world.units;
  unit.lag = true;
  await set(world, FEATURE_KEYS.POWER, 0);
  await set(world, FEATURE_KEYS.MODE, AC_MODE.FAN);
  // The read-backs showed the old state; the polls now see the new one.
  await world.hub.pollAll();
  await world.hub.pollAll();
  await world.hub.idle();
  assert.equal(last(world, FEATURE_KEYS.MODE), AC_MODE.FAN);
  assert.deepEqual(world.fake.sceneEvents, []);
});

test('trigger: a read made before a command still reports a remote change', async (t) => {
  let clock = 1_000_000;
  const world = await createdWorld(t, { now: () => clock });
  const [unit] = world.units;
  unit.state.target = 20; // with the remote, after the last poll
  await world.hub.pollAll(); // reported: settings
  unit.state.power = 0; // with the remote again
  clock += 10_000;
  const ack = await set(world, FEATURE_KEYS.SWING_VERTICAL, 1);
  assert.equal(ack.success, false, 'the unit is off: refused');
  await world.hub.idle();
  assert.deepEqual(
    world.fake.sceneEvents.map((event) => event.data.change),
    ['settings', 'turned_off'],
  );
});

test('turn all off: a unit turned on with the remote since the last poll is turned off', async (t) => {
  const units = await modules({ power: 0 }, { power: 0 });
  const world = await createdWorld(t, { units });
  units[1].state.power = 1;
  const ack = await world.fake.sceneAction('turn_off_all', {});
  assert.deepEqual(ack, { success: true, data: { outputs: { count: 1 } } });
  assert.equal(units[1].state.power, 0);
  assert.deepEqual(units[0].commands(), []);
});

test('turbo works in every mode, the other speeds only in cooling and fan', async (t) => {
  const units = await modules({ mode: AC_MODES.HEAT, wind: WIND.AUTO_HEAT });
  const world = await createdWorld(t, { units });
  assert.equal((await set(world, FEATURE_KEYS.FAN, AC_FAN_SPEED.TURBO)).success, true);
  assert.deepEqual(units[0].commands(), ['turbo_on']);
  assert.equal(last(world, FEATURE_KEYS.FAN), AC_FAN_SPEED.TURBO);
});

test('an address that did not answer at start is tried again by the timer', async (t) => {
  const unit = new FakeModule(HOST);
  const world = await createWorld({ units: [unit] });
  t.after(() => world.stop());
  assert.equal(world.fake.discoveredDevices.length, 0);
  await unit.listen();
  for (let cycle = 0; cycle < 5; cycle += 1) {
    await world.hub.pollAll();
  }
  assert.equal(world.fake.discoveredDevices.length, 1);
});

test('a garbled answer is retried, never published', async (t) => {
  const world = await createdWorld(t);
  const [unit] = world.units;
  unit.state.indoor = 30;
  unit.garble = 1;
  await world.hub.pollAll();
  assert.equal(last(world, FEATURE_KEYS.INDOOR), 30, 'the retry read it');
  unit.state.indoor = 31;
  unit.garble = 5;
  await world.hub.pollAll();
  assert.equal(last(world, FEATURE_KEYS.INDOOR), 30, 'garbled answers are not published');
});

test('search: a network given that holds no module is a failure, even with known units', async (t) => {
  const world = await createWorld();
  t.after(() => world.stop());
  const ack = await world.fake.action('search', { network: '198.51.100.0/30' });
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /198\.51\.100\.0\/30 searched: 0 module\(s\) found/);
});

test('a failed first start is completed at the next connection, timers included', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const units = await modules({});
  const world = await createWorld({ units, connect: false, timers: true, startRetryMs: 20 });
  t.after(() => world.stop());
  const original = world.gladys.publishDiscoveredDevices.bind(world.gladys);
  let fail = true;
  world.gladys.publishDiscoveredDevices = async (devices) => {
    if (fail) {
      throw new Error('Gladys busy');
    }
    return original(devices);
  };
  await world.gladys.connect();
  await world.app.ready;
  assert.equal(world.fake.discoveredDevices.length, 0);
  fail = false;
  // Retried by itself (30 s in production), the WebSocket still up.
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(world.fake.discoveredDevices.length, 1);
  await createAll(world);
  units[0].state.indoor = 21;
  t.mock.timers.tick(30_000);
  await world.hub.idle();
  assert.equal(last(world, FEATURE_KEYS.INDOOR), 21);
});
