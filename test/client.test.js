// -----------------------------------------------------------------------------
// The TCP client against fake modules on real local sockets: answers cut in
// two, silence, refused connections, the AT probe, one request at a time.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { Aehw4a1Client } from '../src/aehw4a1/client.js';
import { AC_MODES, WIND } from '../src/aehw4a1/protocol.js';
import { FakeModule, createNetwork } from './helpers/fakeModule.js';
import { FAST_CLIENT } from './helpers/world.js';

async function setup(t, state = {}) {
  const unit = await new FakeModule('192.0.2.10', state).listen();
  t.after(() => unit.close());
  const client = new Aehw4a1Client({
    connect: createNetwork([unit]).connect,
    timings: FAST_CLIENT,
  });
  return { unit, client };
}

test('client: reads the status, even cut in two TCP segments', async (t) => {
  const { unit, client } = await setup(t, { mode: AC_MODES.HEAT, target: 21, wind: WIND.AUTO });
  unit.split = true;
  const status = await client.status('192.0.2.10');
  assert.equal(status.mode, AC_MODES.HEAT);
  assert.equal(status.target, 21);
  assert.equal(status.power, 1);
  assert.deepEqual(unit.received, ['status_102_0']);
});

test('client: sends the commands and setpoints of pyaehw4a1', async (t) => {
  const { unit, client } = await setup(t);
  assert.equal(await client.command('192.0.2.10', 'off'), true);
  assert.equal(await client.command('192.0.2.10', { target: 16, fahrenheit: false }), true);
  assert.equal(await client.command('192.0.2.10', { target: 75, fahrenheit: true }), true);
  assert.deepEqual(unit.commands(), ['off', 'temp_16_C', 'temp_75_F']);
  assert.equal(unit.state.power, 0);
});

test('client: the AT+XMV probe gives the version, and refuses another service', async (t) => {
  const { client } = await setup(t);
  assert.equal(await client.probe('192.0.2.10'), '4.4.6');

  const other = createServer((socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  t.after(() => other.close());
  const { connect } = await import('node:net');
  const probe = new Aehw4a1Client({
    connect: () => connect({ host: '127.0.0.1', port: other.address().port }),
    timings: FAST_CLIENT,
  });
  await assert.rejects(probe.probe('192.0.2.99'), { kind: 'bad-answer' });
});

test('client: a silent module times out, a missing one is unreachable', async (t) => {
  const { unit, client } = await setup(t);
  unit.silent = true;
  await assert.rejects(client.status('192.0.2.10'), { kind: 'timeout' });
  await assert.rejects(client.status('192.0.2.77'), { kind: 'unreachable' });
  await unit.close();
  await assert.rejects(client.command('192.0.2.10', 'on'), { kind: 'unreachable' });
});

test('client: requests to one module never overlap', async (t) => {
  const { unit, client } = await setup(t);
  let open = 0;
  let most = 0;
  const exchange = client.exchange.bind(client);
  client.exchange = async (...args) => {
    open += 1;
    most = Math.max(most, open);
    try {
      return await exchange(...args);
    } finally {
      open -= 1;
    }
  };
  await Promise.all([
    client.status('192.0.2.10'),
    client.command('192.0.2.10', 'on'),
    client.status('192.0.2.10'),
  ]);
  assert.equal(most, 1);
  assert.deepEqual(unit.received, ['status_102_0', 'on', 'status_102_0']);
});
