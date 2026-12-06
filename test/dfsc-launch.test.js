import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createDfscLaunch } from '../src/webui/dfsc-launch.js';

test('DFSC tickets are authenticated, single use, installation bound and expiring', async () => {
  const key = randomBytes(32), instance = randomUUID(), port = 8871;
  let now = 1000000, installed = true;
  const launch = createDfscLaunch(key, instance, port, async () => installed, () => now);
  const makeRequest = () => {
    const nonce = randomBytes(32).toString('base64url');
    const proof = createHmac('sha256', key).update(JSON.stringify(
      ['local-ticket-v1', 'issue', instance, port, nonce, now],
    )).digest('base64url');
    return { nonce, at: now, proof };
  };
  const request = makeRequest();
  assert.equal(await launch.issue({ ...request, proof: randomBytes(32).toString('base64url') }), null);
  const first = await launch.issue(request);
  assert.equal(await launch.issue(request), null, 'Authenticated issue requests are not replayable');
  const [a, b] = await Promise.all([launch.redeem(first.ticket), launch.redeem(first.ticket)]);
  assert.equal(Number(Boolean(a)) + Number(Boolean(b)), 1);
  const session = (a ?? b).session;
  assert.equal(launch.hasSession(session), true);
  assert.equal(launch.hasSession(first.ticket), false);
  const expired = await launch.issue(makeRequest());
  now += 31000;
  assert.equal(await launch.redeem(expired.ticket), null);
  const stale = await launch.issue(makeRequest());
  installed = false;
  assert.equal(await launch.redeem(stale.ticket), null);
  assert.equal(await launch.issue(makeRequest()), null);
  now += 8 * 60 * 60 * 1000;
  assert.equal(launch.hasSession(session), false);
});
