import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { browserApi as request } from '../browser-api.mjs';

const create = description => ({
  id: randomUUID(), node: 'CRSNA-001', category: 'Safety', location: 'Ganesha', description,
});
const post = (path, value) => request(path, { method: 'POST', body: JSON.stringify(value) });
const detail = id => '/api/staff/reports/' + id;

test('Pages persists local reports, preserves the first submission, and atomically triages duplicates', async () => {
  const first = create('First local report');
  const second = create('Second local report');
  for (const item of [first, second, { ...first, description: 'Retried submission' }]) {
    assert.deepEqual(await (await post('/api/reports', item)).json(), { reference: item.id });
  }
  const list = await (await request('/api/staff/reports')).json();
  assert.equal(list.find(item => item.id === first.id).description, first.description);
  assert.ok(list.some(item => item.id === second.id));

  const attempts = await Promise.all([
    post(detail(first.id), { action: 'duplicate', text: second.id }),
    post(detail(second.id), { action: 'duplicate', text: first.id }),
  ]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 409]);
  const outcome = await (await attempts.find(response => response.ok).json());
  assert.equal(outcome.status, 'Closed');
  assert.equal(outcome.activity.length, 1);
  assert.equal((await (await request(detail(outcome.duplicateOf))).json()).duplicateOf, null);
  assert.equal((await post('/api/reports/email', { reference: first.id, email: 'sample@example.com' })).status, 404);
});

test('Pages only counts visits for known nodes and concurrent scan updates accumulate', async () => {
  const path = '/api/node-visits/';
  assert.equal((await post(path + 'CRSNA-UNKNOWN')).status, 404);
  const scans = await Promise.all(Array.from({ length: 7 }, () => post(path + 'CRSNA-001')));
  assert.ok(scans.every(response => response.status === 204));
  assert.deepEqual(await (await request('/api/staff/node-scans')).json(), { 'CRSNA-001': 7 });
});
