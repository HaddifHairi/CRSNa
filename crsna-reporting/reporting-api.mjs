import { mountTelemetryApi } from './dashboard/telemetry-api.mjs';
import { mountStaffApi, isLocalRequest } from './dashboard/api.mjs';
import { getNodeDetails } from './nodes.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { maxBody, parseReport, parseReportEmail, reportValues, saveReport, saveReportEmail } from './reports.mjs';

export function mountReportingApi(server, { canAccessStaff = isLocalRequest, canRegisterVisit = isLocalRequest } = {}) {
  mkdirSync('.data', { recursive: true });
  const db = new DatabaseSync(process.env.CRSNA_REPORTS_DB || '.data/reports.sqlite');
  db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;');
  const migrations = new URL('./drizzle/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  const insert = db.prepare(saveReport);
  const insertEmail = db.prepare(saveReportEmail);
  mountStaffApi(server, db, canAccessStaff);
  mountTelemetryApi(server, canAccessStaff);
  const registerScan = db.prepare(`INSERT INTO node_scans (node_id, scan_count) VALUES (?, 1)
    ON CONFLICT(node_id) DO UPDATE SET scan_count = scan_count + 1`);
  server.middlewares.use('/api/node-visits', (req, res) => {
    if (!canRegisterVisit(req)) { res.writeHead(403).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const id = req.url?.match(/^\/([^/?]+)$/)?.[1];
    if (!id || !getNodeDetails(id).location) { res.writeHead(404).end(); return; }
    registerScan.run(id);
    res.writeHead(204).end();
  });
  server.httpServer?.once('close', () => db.close());
  server.middlewares.use('/api/reports', async (req, res) => {
    function reply(status, body) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    }
    const path = req.url?.split('?')[0];
    const isEmail = path === '/email';
    if (path !== '/' && !isEmail) return reply(404, {});
    if (req.method !== 'POST') return reply(405, {});
    if (req.headers['content-type'] !== 'application/json') return reply(415, {});
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > (isEmail ? 1024 : maxBody)) return reply(413, {});
      chunks.push(chunk);
    }
    let report;
    try {
      const data = JSON.parse(Buffer.concat(chunks).toString());
      report = isEmail ? parseReportEmail(data) : parseReport(data);
    } catch {
      return reply(400, {});
    }
    if (!report) return reply(400, {});
    try {
      if (isEmail) return reply(insertEmail.get(report.email, report.reference) ? 200 : 409, {});
      insert.run(...reportValues(report));
      reply(201, { reference: report.id });
    } catch {
      reply(500, {});
    }
  });
}
