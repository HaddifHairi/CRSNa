import { getNodeDetails } from './nodes.mjs';
import { applyWorkflow, change, staffOperator, reportActivity, reportDetail, reportList, workflowColumns } from './staff.mjs';

const revisionMatches = 'COALESCE((SELECT MAX(id) FROM report_activity WHERE report_id=?),0)=?';

export function json(status, body = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function isStaff(request, env) {
  const email = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  return Boolean(request.headers.get('oai-authenticated-user-id') && email
    && email === env.CRSNA_STAFF_EMAIL?.trim().toLowerCase());
}

export function isSameSite(request) {
  const origin = request.headers.get('Origin');
  return request.headers.get('Sec-Fetch-Site') !== 'cross-site'
    && (!origin || origin === new URL(request.url).origin);
}

async function find(db, id) {
  const report = await db.prepare(reportDetail).bind(id).first();
  if (!report) return null;
  return { ...report, activity: (await db.prepare(reportActivity).bind(id).all()).results };
}

export async function staffApi(request, db, path) {
  if (request.method !== 'GET' && !isSameSite(request)) return json(403);
  if (path === '/api/staff/node-scans') {
    if (request.method !== 'GET') return json(405);
    const { results } = await db.prepare('SELECT node_id AS id, scan_count AS count FROM node_scans').all();
    return json(200, Object.fromEntries(results.map(({ id, count }) => [id, count])));
  }
  if (path === '/api/staff/reports') {
    if (request.method !== 'GET') return json(405);
    return json(200, (await db.prepare(reportList).all()).results);
  }
  const id = path.match(/^\/api\/staff\/reports\/([a-f0-9-]{36})$/)?.[1];
  if (!id) return json(404);
  if (request.method === 'GET') {
    const report = await find(db, id);
    return report ? json(200, report) : json(404);
  }
  if (request.method !== 'POST') return json(405);
  if (request.headers.get('Content-Type') !== 'application/json') return json(415);
  const reader = request.body?.getReader();
  if (!reader) return json(400);
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 16000) {
      await reader.cancel();
      return json(413);
    }
    text += decoder.decode(value, { stream: true });
  }
  let body;
  try { body = JSON.parse(text + decoder.decode()); }
  catch { return json(400); }

  // Read the report and its revision from one D1 snapshot.
  const [details, activity] = await db.batch([db.prepare(reportDetail).bind(id), db.prepare(reportActivity).bind(id)]);
  const report = details.results[0];
  if (!report) return json(404);
  const revision = activity.results[0]?.id ?? 0;
  const target = body?.action === 'duplicate' && typeof body.text === 'string'
    ? await db.prepare(reportDetail).bind(body.text.trim()).first() : null;
  const summary = change(report, body, target);
  if (!summary) return json(409);
  let guard = revisionMatches;
  const guardValues = [id, revision];
  if (body.action === 'duplicate') {
    // The target can change after our first read, even when the source revision stays unchanged.
    guard += ' AND NOT EXISTS (SELECT 1 FROM report_workflow WHERE report_id=? AND duplicate_of IS NOT NULL)';
    guardValues.push(target.id);
  }
  const statements = [];
  if (body.action !== 'note') {
    statements.push(db.prepare(`INSERT INTO ${workflowColumns}
      SELECT ?,?,?,?,?,? WHERE ${guard} ${applyWorkflow}`)
      .bind(id, report.status, report.owner, report.category, report.location, report.duplicateOf, ...guardValues));
  }
  statements.push(db.prepare(`INSERT INTO report_activity(report_id,actor,summary,created_at)
    SELECT ?,?,?,? WHERE ${guard}`).bind(id, staffOperator, summary, new Date().toISOString(), ...guardValues));
  const results = await db.batch(statements);
  if (!results.at(-1).meta.changes) return json(409);
  return json(200, await find(db, id));
}

export async function registerVisit(request, db, id) {
  if (request.method !== 'POST') return json(405);
  if (!isSameSite(request)) return json(403);
  if (!getNodeDetails(id).location) return json(404);
  await db.prepare(`INSERT INTO node_scans (node_id, scan_count) VALUES (?, 1)
    ON CONFLICT(node_id) DO UPDATE SET scan_count = scan_count + 1`).bind(id).run();
  return new Response(null, { status: 204 });
}
