import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import fc from 'fast-check';
import { readSnapshot } from '../dashboard/telemetry-api.mjs';
import { defaultNodeId, nodeSites } from '../nodes.mjs';
import worker from '../dist/server/index.js';
import { check, d1Adapter, reportDatabase } from './property-support.mjs';

const url = 'https://crsna.example';
const identity = { 'oai-authenticated-user-id': 'user', 'oai-authenticated-user-email': 'staff@example.test' };
const request = (path, method = 'GET', auth = false, body) => new Request(url + path, {
  method, headers: { ...(auth ? identity : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body && JSON.stringify(body),
});

test('the packaged Worker serves both screens concurrently and keeps staff routes gated', async () => {
  const env = { CRSNA_STAFF_EMAIL: 'staff@example.test' };
  await check(fc.asyncProperty(fc.constantFrom('/', '/dashboard/'), fc.boolean(), fc.constantFrom('GET','HEAD'),
    async (path, auth, method) => {
      const response = await worker.fetch(request(path, method, auth), env);
      assert.equal(response.status, path === '/' || auth ? 200 : 403);
      if (response.status !== 200) return;
      assert.match(response.headers.get('Content-Type'), /^text\/html/);
      const html = await response.text();
      if (method === 'HEAD') assert.equal(html, '');
      else assert.match(html, /<meta name="viewport"/);
    }), { numRuns: 35 });
  const pages = await Promise.all(['/', '/dashboard/'].map(path => worker.fetch(request(path, 'GET', true), env)));
  assert.deepEqual(pages.map(page=>page.status), [200,200]);
  assert.equal((await worker.fetch(request('/simulator/', 'GET', true), env)).status, 404);
  assert.equal((await worker.fetch(request('/api/staff/reports'), env)).status, 403);
  assert.equal((await worker.fetch(request('/dashboard', 'GET', true), env)).status, 308);
});

test('report submissions and follow-up email share production data with the authenticated dashboard', async () => {
  const db = reportDatabase();
  try {
    const env = { DB: d1Adapter(db), CRSNA_STAFF_EMAIL: 'staff@example.test' };
    await check(fc.asyncProperty(fc.uuid({ version: 4 }), fc.constantFrom(...nodeSites), fc.string({ maxLength: 50 }),
      async (id, node, description) => {
        const report = { id, node: node.id, category: 'Safety', location: node.location, description: 'Observed ' + description };
        const created = await worker.fetch(request('/api/reports', 'POST', false, report), env);
        assert.equal(created.status, 201);
        assert.deepEqual(await created.json(), { reference: id });
        const followup = await worker.fetch(request('/api/reports/email', 'POST', false, { reference: id, email: 'caller@example.test' }), env);
        assert.equal(followup.status, 200);
        const fetched = await worker.fetch(request('/api/staff/reports/' + id, 'GET', true), env);
        const saved = await fetched.json();
        assert.equal(saved.node, node.id);
        assert.equal(saved.location, node.location);
        assert.equal(saved.description, report.description.trim());
        assert.equal(saved.email, 'caller@example.test');
      }), { numRuns: 25 });
  } finally { db.close(); }
});

test('telemetry orders events per node, caps history and expires heartbeat at exactly 90 seconds', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../../backend/schema.sql', import.meta.url), 'utf8'));
    const beat = db.prepare('INSERT INTO heartbeats VALUES (?,?,?)');
    const insert = db.prepare('INSERT INTO acoustic_events VALUES (?,?,?,?)');
    check(fc.property(fc.integer({ min: 100000, max: 5000000 }),
      fc.array(fc.integer({ min: 1000,max: 100000 }), { maxLength: 25 }), (time, times) => {
        db.exec('DELETE FROM heartbeats; DELETE FROM acoustic_events');
        beat.run(defaultNodeId, time, JSON.stringify({ audio_session: 42, health: { frames: 31 } }));
        const other = nodeSites[1].id;
        insert.run(other, 'other', time, '{"event_type":"impact_sound","confidence":0.7,"signal":{"rms":0.5}}');
        insert.run(defaultNodeId, 'bench', time, '{"event_type":"test_tone"}');
        const entries = times.map((t,i)=>({ id: String(i).padStart(2,'0'), time: t }));
        for (const entry of entries) {
          insert.run(defaultNodeId, entry.id, entry.time, '{"event_type":"acoustic_incident","priority":false}');
        }
        const before = readSnapshot(db, time + 89999);
        const elapsed = readSnapshot(db, time + 90000);
        assert.equal(before.data[defaultNodeId].status,'Online');
        assert.equal(before.data[defaultNodeId].microphoneOn, true);
        assert.equal(before.data[defaultNodeId].lastSeen, new Date(time).toISOString());
        assert.equal('heartbeat' in before.data[defaultNodeId], false);
        assert.equal(before.nextExpiry,time+90000);
        assert.equal(elapsed.data[defaultNodeId].status,'Offline');
        assert.equal(elapsed.data[defaultNodeId].microphoneOn, null);
        assert.equal(elapsed.data[other].status,'Never seen');
        assert.equal(elapsed.nextExpiry,Infinity);
        assert.deepEqual(before.data[defaultNodeId].events.map(item=>item.event_id), entries
          .sort((a,b)=>b.time-a.time || b.id.localeCompare(a.id)).slice(0,12).map(entry=>entry.id));
        const [alert] = before.data[other].events;
        assert.equal(alert.event_id, 'other');
        assert.equal(alert.priority, true);
        assert.equal('confidence' in alert || 'signal' in alert, false);
      }));
  } finally { db.close(); }
});
