import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { before, test } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { readStaffConfig, staffAuth } from '../staff-auth.mjs';

const config = readStaffConfig({
  CRSNA_STAFF_ORIGIN: 'https://fleet.example.org',
  CRSNA_STAFF_EMAILS: 'operator@example.org',
  CRSNA_FIREBASE_WEB_CONFIG: JSON.stringify({
    projectId: 'crsna-test', authDomain: 'crsna-test.firebaseapp.com', apiKey: 'fixture', appId: 'fixture',
  }),
});

let pair, staff;
before(async () => {
  pair = await generateKeyPair('RS256');
  const key = { ...await exportJWK(pair.publicKey), kid: 'fixture' };
  staff = staffAuth(config, createLocalJWKSet({ keys: [key] }));
});

function token(claims = {}) {
  return new SignJWT({
    sub: 'operator-id', email: 'operator@example.org', email_verified: true,
    auth_time: Math.floor(Date.now() / 1000) - 1, firebase: { sign_in_provider: 'google.com' },
    iss: 'https://securetoken.google.com/crsna-test', aud: 'crsna-test',
    exp: Math.floor(Date.now() / 1000) + 60, ...claims,
  }).setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).setIssuedAt().sign(pair.privateKey);
}

class Response extends EventEmitter {
  headers = {};
  setHeader(name, value) { this.headers[name] = value; }
  writeHead(status) { this.status = status; }
  end() { this.emit('close'); }
}

test('the staff API accepts an allowlisted session on same-origin reads and rejects other origins', async () => {
  const start = new Response();
  await staff.session({ method: 'POST', headers: {
    origin: config.origin, authorization: 'Bearer ' + await token(),
  } }, start);
  assert.equal(start.status, 200);
  assert.match(start.headers['Set-Cookie'], /__Host-crsna-staff=.+; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict/);

  const cookie = start.headers['Set-Cookie'].split(';')[0];
  const replay = { method: 'GET', headers: { cookie, host: 'fleet.example.org' } };
  const audio = new Response();
  await staff.requireStaff(replay, audio, () => {
    assert.equal(staff.canAccessStaff(replay), true);
    audio.writeHead(200);
    audio.end();
  });
  assert.equal(audio.status, 200);

  const crossSite = new Response();
  await staff.requireStaff({ method: 'POST', headers: { cookie, origin: 'https://other.example.org' } },
    crossSite, () => assert.fail('Cross-origin write reached the staff API'));
  assert.equal(crossSite.status, 403);
});

test('staff session rejects missing tokens and tokens from the wrong identity or project', async () => {
  for (const claims of [
    { email: 'outsider@example.org' }, { email_verified: false }, { aud: 'other-project' },
    { exp: Math.floor(Date.now() / 1000) - 30 }, { firebase: { sign_in_provider: 'password' } },
  ]) {
    const result = new Response();
    await staff.session({ method: 'POST', headers: {
      origin: config.origin, authorization: 'Bearer ' + await token(claims),
    } }, result);
    assert.equal(result.status, 403);
    assert.equal(result.headers['Set-Cookie'], undefined);
  }
  const anonymous = new Response();
  await staff.requireStaff({ method: 'GET', headers: {} }, anonymous, () => assert.fail('Anonymous access'));
  assert.equal(anonymous.status, 401);
});

test('without Firebase the self-hosted staff API requires a direct loopback request', () => {
  const local = staffAuth(readStaffConfig({}));
  const req = { headers: { host: 'localhost:5173' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(local.canAccessStaff(req), true);
  assert.equal(local.canAccessStaff({ ...req, headers: { ...req.headers, 'x-forwarded-for': '192.0.2.1' } }), false);
  assert.throws(() => readStaffConfig({ CRSNA_STAFF_ORIGIN: 'https://fleet.example.org' }), /Set the staff HTTPS origin/);
});
