import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { categories, parseReport, parseReportEmail, publicNode, reportValues, saveReport, saveReportEmail } from '../reports.mjs';
import { getNodeDetails, defaultNodeId, nodeSites } from '../nodes.mjs';
import { change, reportDetail, reportList, reportStatuses, staffOperator } from '../staff.mjs';
import { isLocalRequest } from '../dashboard/api.mjs';
import { check, reportDatabase } from './property-support.mjs';

const nodes = [...nodeSites.map(node => node.id), null];
const uid = number => '00000000-0000-4000-8000-' + number.toString(16).padStart(12, '0');
const report = (id, fields = {}) => ({ id, node: defaultNodeId, category: 'Other', location: 'Campus', description: 'Description', photo: null, ...fields });
const insert = (db, row) => db.prepare(saveReport).run(...reportValues(row));
test('validated reports preserve node and category, trim fields, and reject field overflow', () => {
  check(fc.property(fc.integer({ min: 0, max: 1500 }), fc.constantFrom(...nodes), fc.constantFrom(...categories),
    fc.string({ maxLength: 150 }), fc.string({ maxLength: 1500 }), (number, node, category, location, description) => {
      const input = report(uid(number), { node, category, location: ' ' + location + ' X ', description: ' ' + description + ' Y ' });
      const validated = parseReport(input);
      assert.deepEqual(validated, { ...input, location: input.location.trim(), description: input.description.trim() });
      assert.deepEqual(parseReport(validated), validated);
      assert.equal(parseReport({ ...input, location: 'x'.repeat(201) }), null);
      assert.equal(parseReport({ ...input, description: 'x'.repeat(2001) }), null);
      assert.equal(parseReport({ ...input, photo: 'data:image/png;base64,YQ==' }), null);
    }));
});

test('public node lookup preserves existing IDs without coercing query values', () => {
  check(fc.property(fc.constantFrom(...nodeSites), site => {
    assert.deepEqual(getNodeDetails(site.id), { id: site.id, location: site.location });
    assert.equal(publicNode([site.id]), null);
    assert.equal(publicNode({ toString: () => site.id }), null);
    assert.equal(publicNode(site.id.toLowerCase()), null);
  }));
  assert.equal(new Set(nodeSites.map(node => node.id)).size, nodeSites.length);
});

test('unique reports and optional email are idempotent, with the first accepted values retained', () => {
  const db = reportDatabase();
  try {
    check(fc.property(fc.uniqueArray(fc.integer({ min: 1, max: 5000 }), { minLength: 1, maxLength: 8 }), ids => {
      db.exec('BEGIN');
      try {
        const email = db.prepare(saveReportEmail);
        for (const number of ids) {
          const id = uid(number);
          assert.equal(insert(db, report(id)).changes, 1);
          assert.equal(insert(db, report(id, { description: 'Changed retry' })).changes, 0);
          assert.equal(db.prepare(reportDetail).get(id).description, 'Description');
          assert.equal(email.get('operator@example.test', id).report_id, id);
          assert.equal(email.get('operator@example.test', id).report_id, id);
          assert.equal(email.get('other@example.test', id), undefined);
          assert.equal(db.prepare(reportDetail).get(id).email, 'operator@example.test');
          assert.deepEqual(parseReportEmail({ reference: id, email: ' operator@example.test ' }), {
            reference: id, email: 'operator@example.test',
          });
        }
        assert.equal(email.get('operator@example.test', uid(0)), undefined);
        assert.equal(db.prepare(reportList).all().length, ids.length);
      } finally { db.exec('ROLLBACK'); }
    }));
  } finally { db.close(); }
});

test('workflow decisions preserve allowed statuses and rejected actions leave state intact', () => {
  const actions = ['assign', 'edit', 'start', 'resolve', 'close', 'duplicate', 'reopen', 'note', '__proto__'];
  const allowed = {
    start: ['New'], resolve: ['In progress'], close: ['New', 'In progress'],
    reopen: ['Resolved', 'Closed'], duplicate: ['New', 'In progress'],
  };
  check(fc.property(fc.array(fc.tuple(fc.constantFrom(...actions), fc.boolean()), { maxLength: 30 }), history => {
    const row = { ...report(uid(1)), status: 'New', owner: null, duplicateOf: null };
    for (const [action, withText] of history) {
      const before = structuredClone(row);
      const body = { action, category: 'Safety', text: withText ? uid(2) : '' };
      const target = withText ? { id: uid(2), duplicateOf: null } : null;
      const accepted = Boolean(change(row, body, target));
      assert.ok(reportStatuses.includes(row.status));
      if (!accepted) assert.deepEqual(row, before);
      if (Object.hasOwn(allowed, action)) {
        assert.equal(accepted, allowed[action].includes(before.status) && (action === 'start' || withText));
      }
      if (accepted && action === 'duplicate') assert.equal(row.duplicateOf, uid(2));
      if (accepted && action === 'reopen') assert.equal(row.duplicateOf, null);
      if (accepted && action === 'start') assert.ok(row.owner);
    }
  }));
});

test('cross-site staff mutations are denied and local identity requires the reported host and peer', () => {
  check(fc.property(fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), (loopback, localHost, sameOrigin, crossSite) => {
    const host = localHost ? '127.0.0.1:5173' : 'crsna.example';
    const headers = { host, origin: sameOrigin ? 'http://' + host : 'https://other.example',
      'sec-fetch-site': crossSite ? 'cross-site' : 'same-origin' };
    const socket = { remoteAddress: loopback ? '::ffff:127.0.0.1' : '192.0.2.10' };
    assert.equal(isLocalRequest({ headers, socket }), loopback && localHost && sameOrigin && !crossSite);
  }));
});

test('old staff assignments stay actionable', () => {
  const db = reportDatabase();
  try {
    insert(db, report(uid(42)));
    db.prepare('INSERT INTO report_workflow(report_id,status,owner) VALUES(?,?,?)').run(uid(42), 'New', 'Demo operator');
    assert.equal(db.prepare(reportDetail).get(uid(42)).owner, staffOperator);
  } finally { db.close(); }
});
