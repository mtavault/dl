import { BlockList, isIPv6 } from 'node:net';
import type { Context } from 'hono';

/** From https://www.cloudflare.com/ips, they rarely change */
const CLOUDFLARE_NETWORKS = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];

const getFamily = (address: string) => (isIPv6(address) ? 'ipv6' : 'ipv4');

const cloudflare = new BlockList();
for (const network of CLOUDFLARE_NETWORKS) {
  const [address, prefix] = network.split('/');
  cloudflare.addSubnet(address, Number(prefix), getFamily(address));
}

/**
 * The address of a visitor. nginx adds who it is connected to at the end of the first header.
 * The server can also be reached without Cloudflare, where everyone could make up the second one.
 */
export function getAddress(c: Context) {
  const sender = c.req.header('X-Forwarded-For')?.split(',').at(-1)?.trim() ?? '';
  const visitor = c.req.header('CF-Connecting-IP');
  const isCloudflare = cloudflare.check(sender, getFamily(sender));

  return toNetwork(isCloudflare && visitor ? visitor : sender);
}

/** IPv6 connections get a whole network of addresses, so the first half stands for all of them. The API does the same. */
export function toNetwork(address: string) {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!isIPv6(plain)) return plain;

  const [start = '', end] = plain.split('::');
  const first = start ? start.split(':') : [];
  const last = end ? end.split(':') : [];
  const zeros = end === undefined ? 0 : Math.max(0, 8 - first.length - last.length);
  const groups = [...first, ...Array<string>(zeros).fill('0'), ...last].slice(0, 4);

  return `${groups.map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`;
}
