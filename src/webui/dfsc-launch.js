import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { ConfigurationReader } from '../lib/dfsc-config.mjs';

const protocol = 'local-ticket-v1';
const opaque = /^[A-Za-z0-9_-]{43}$/u;
const secret = () => randomBytes(32).toString('base64url');
const ticketLifetime = 30_000;
const requestLifetime = 10_000;
const sessionLifetime = 8 * 60 * 60 * 1000;
const clearExpired = (items, now) => {
  for (const [id, expires] of items) if (expires <= now) items.delete(id);
};

export async function registerDfscLaunch(pluginRoot, port, host) {
  const reader = new ConfigurationReader(pathToFileURL(pluginRoot));
  const identity = await reader.installation();
  const { instance, fingerprint } = identity;
  const stillInstalled = async () => {
    const current = await reader.installation();
    return current.instance === instance && current.fingerprint === fingerprint;
  };
  if (identity.webui?.auth !== protocol || identity.webui.managedEntry !== 'dist/webui-server.mjs'
    || host?.type !== 'dfsc-webui-init' || host.instance !== instance || host.fingerprint !== fingerprint
    || typeof host.key !== 'string' || !opaque.test(host.key)) throw new Error('Invalid DFSC WebUI launch');
  return createDfscLaunch(Buffer.from(host.key, 'base64url'), instance, port, stillInstalled);
}

export function createDfscLaunch(key, instance, port, stillInstalled, now = Date.now) {
  const tickets = new Map(), sessions = new Map(), requests = new Map();
  const proof = (...fields) => createHmac('sha256', key).update(JSON.stringify(fields)).digest('base64url');
  return {
    async issue(input) {
      const { nonce, at, proof: signature } = input ?? {};
      const time = now();
      clearExpired(requests, time);
      if (typeof nonce !== 'string' || !opaque.test(nonce) || !Number.isSafeInteger(at)
        || Math.abs(time - at) >= requestLifetime || typeof signature !== 'string' || !opaque.test(signature)
        || requests.size >= 128 || requests.has(nonce)
        || !timingSafeEqual(Buffer.from(signature), Buffer.from(proof(protocol, 'issue', instance, port, nonce, at))))
        return null;
      requests.set(nonce, at + requestLifetime);
      if (!await stillInstalled()) return null;
      clearExpired(tickets, now());
      if (tickets.size >= 64) return null;
      const ticket = secret();
      tickets.set(ticket, now() + ticketLifetime);
      return { ticket, proof: proof(protocol, 'issued', nonce, ticket) };
    },
    async redeem(ticket) {
      const expires = tickets.get(ticket);
      tickets.delete(ticket);
      if (!expires || expires <= now() || !await stillInstalled()) return null;
      clearExpired(sessions, now());
      if (sessions.size >= 128) sessions.delete(sessions.keys().next().value);
      const session = secret();
      sessions.set(session, now() + sessionLifetime);
      return { session };
    },
    hasSession(session) { return (sessions.get(session) ?? 0) > now(); },
  };
}
