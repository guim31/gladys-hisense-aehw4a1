// -----------------------------------------------------------------------------
// The network search ("Search on the network" action): the modules announce
// nothing, so, like pyaehw4a1's discovery, every address of a network is
// asked `AT+XMV` on TCP port 8888. The container sits on a Docker bridge and
// does not know the home network: the user gives it (192.168.1.0/24), or the
// search takes the /24 of the addresses already known. Gladys' mediated
// discovery has no TCP scan, and the modules answer no broadcast.
// -----------------------------------------------------------------------------

import { normalizeIpv4 } from './config.js';

// /22 at most: 1022 addresses, about 30 s at the concurrency below.
export const MIN_PREFIX = 22;
export const SCAN_CONCURRENCY = 64;

const toNumber = (ip) => ip.split('.').reduce((total, part) => total * 256 + Number(part), 0);
const toIp = (number) =>
  [24, 16, 8, 0].map((shift) => Math.floor(number / 2 ** shift) % 256).join('.');

/**
 * The addresses of a network written `a.b.c.d/nn` (or a single address,
 * taken as its /24). Network and broadcast addresses are left out.
 * @returns {{ network: string, hosts: string[] } | null} null when invalid or
 *   larger than a /22
 */
export function expandNetwork(text) {
  const [address, prefixText, ...rest] = String(text ?? '')
    .trim()
    .split('/');
  const ip = normalizeIpv4(address);
  const prefix = prefixText === undefined ? 24 : Number(prefixText);
  if (
    ip === null ||
    rest.length > 0 ||
    !Number.isInteger(prefix) ||
    prefix < MIN_PREFIX ||
    prefix > 30 ||
    (prefixText !== undefined && !/^\d+$/.test(prefixText))
  ) {
    return null;
  }
  const size = 2 ** (32 - prefix);
  const base = Math.floor(toNumber(ip) / size) * size;
  const hosts = [];
  for (let offset = 1; offset < size - 1; offset += 1) {
    hosts.push(toIp(base + offset));
  }
  return { network: `${toIp(base)}/${prefix}`, hosts };
}

/** The /24 networks of the given addresses, without duplicates. */
export function networksOf(hosts) {
  return [...new Set(hosts.map((host) => `${host.split('.').slice(0, 3).join('.')}.0/24`))];
}

/**
 * Run `fn` on every item, `limit` at a time. Never rejects: resolves with
 * `{ value }` or `{ error }` per item, in order.
 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      try {
        results[index] = { value: await fn(items[index], index) };
      } catch (error) {
        results[index] = { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
