import { applyWorkflow, change, staffOperator, reportActivity, reportDetail, reportList, workflowColumns } from '../staff.mjs';

export function isLocalRequest(req) {
  const host = req.headers.host ?? '';
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
    && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    && req.headers['sec-fetch-site'] !== 'cross-site'
    && (!req.headers.origin || ['http://' + host, 'https://' + host].includes(req.headers.origin));
}

export function mountStaffApi(server, db, canAccessStaff = isLocalRequest) {
  const scans = db.prepare('SELECT node_id AS id, scan_count AS count FROM node_scans');
  server.middlewares.use('/api/staff/node-scans', (req, res) => {
    if (!canAccessStaff(req)) { res.writeHead(403).end(); return; }
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(Object.fromEntries(scans.all().map(({ id, count }) => [id, count]))));
  });
  const list = db.prepare(reportList);
  const detail = db.prepare(reportDetail);
  const activity = db.prepare(reportActivity);
  const update = db.prepare(`INSERT INTO ${workflowColumns} VALUES (?,?,?,?,?,?) ${applyWorkflow}`);
  const log = db.prepare('INSERT INTO report_activity(report_id,actor,summary,created_at) VALUES (?,?,?,?)');
  const find = id => {
    const report = detail.get(id);
    return report && { ...report, activity: activity.all(id) };
  };

  server.middlewares.use('/api/staff/reports', async (req, res) => {
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    if (!canAccessStaff(req)) return reply(403, {});
    const path = req.url?.split('?')[0];
    if (req.method === 'GET' && path === '/') return reply(200, list.all());
    const id = path?.match(/^\/([a-f0-9-]{36})$/)?.[1];
    if (!id) return reply(404, {});
    if (req.method === 'GET') {
      const report = find(id);
      return reply(report ? 200 : 404, report ?? {});
    }
    if (req.method !== 'POST') return reply(405, {});
    if (req.headers['content-type'] !== 'application/json') return reply(415, {});
    const chunks = [];
    let size = 0;
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 16000) return reply(413, {});
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString()); }
      catch { return reply(400, {}); }
      db.exec('BEGIN IMMEDIATE');
      try {
        const report = detail.get(id);
        const target = body?.action === 'duplicate' && typeof body.text === 'string' ? detail.get(body.text.trim()) : null;
        const summary = report && change(report, body, target);
        if (!summary) {
          db.exec('ROLLBACK');
          return reply(report ? 409 : 404, {});
        }
        if (body.action !== 'note') update.run(id, report.status, report.owner, report.category, report.location, report.duplicateOf);
        log.run(id, staffOperator, summary, new Date().toISOString());
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      reply(200, find(id));
    } catch {
      reply(500, {});
    }
  });
}
