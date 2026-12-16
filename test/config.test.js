import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, parseHosts } from '../src/config.js';
import { expandNetwork, networksOf } from '../src/discovery.js';

test('config: addresses parsed, normalized, deduplicated; defaults', () => {
  assert.deepEqual(parseHosts('192.168.001.010; 192.168.1.10\n10.0.0.300, nope'), {
    hosts: ['192.168.1.10'],
    invalid: ['10.0.0.300', 'nope'],
  });
  assert.deepEqual(normalizeConfig({}), {
    hosts: [],
    invalidHosts: [],
    pollSeconds: 30,
    language: 'fr',
  });
  assert.equal(normalizeConfig({ poll_interval: '7' }).pollSeconds, 30);
  assert.equal(normalizeConfig({ poll_interval: '10', language: 'xx' }).language, 'fr');
});

test('discovery: networks from /22 to /30, or the /24 of an address', () => {
  const net = expandNetwork(' 192.0.2.77/24 ');
  assert.equal(net.network, '192.0.2.0/24');
  assert.equal(net.hosts.length, 254);
  assert.equal(net.hosts[0], '192.0.2.1');
  assert.equal(net.hosts.at(-1), '192.0.2.254');
  assert.equal(expandNetwork('198.51.100.9').network, '198.51.100.0/24');
  assert.equal(expandNetwork('10.1.2.3/22').hosts.length, 1022);
  assert.deepEqual(expandNetwork('192.0.2.9/30').hosts, ['192.0.2.9', '192.0.2.10']);
  for (const bad of ['10.0.0.0/8', '10.0.0.0/31', '10.0.0.0/x', 'nope', '1.2.3.4/24/2', '']) {
    assert.equal(expandNetwork(bad), null, bad);
  }
  assert.deepEqual(networksOf(['192.0.2.10', '192.0.2.11', '198.51.100.4']), [
    '192.0.2.0/24',
    '198.51.100.0/24',
  ]);
});
