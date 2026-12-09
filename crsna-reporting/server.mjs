import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { fileURLToPath } from 'node:url';
import connect from 'connect';
import sirv from 'sirv';
import { mountReportingApi } from './reporting-api.mjs';
import { readStaffConfig, staffAuth } from './staff-auth.mjs';

const dist = fileURLToPath(new URL('./dist-self-hosted/', import.meta.url));
if (!existsSync(new URL('./dist-self-hosted/index.html', import.meta.url))) {
  throw new Error('Run npm run build:self-hosted before starting the server.');
}

const staff = staffAuth(readStaffConfig());
const middlewares = connect();
const httpServer = createServer(middlewares);
const phoneRequests = new WeakSet();
middlewares.use('/api/staff/session', staff.session);
middlewares.use('/api/staff', staff.requireStaff);
mountReportingApi({ middlewares, httpServer, config: { logger: console } }, {
  ...staff,
  canRegisterVisit: req => phoneRequests.has(req) || staff.canRegisterVisit(req),
});
middlewares.use(sirv(dist));

const port = Number(process.env.CRSNA_PORT ?? 5173);
const phoneHost = process.env.CRSNA_INTAKE_HOST;
if (phoneHost && (!isIPv4(phoneHost) || !/^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(phoneHost))) {
  throw new Error('CRSNA_INTAKE_HOST must be a private IPv4 address on this computer.');
}

httpServer.listen(port, '127.0.0.1', () => {
  console.log(`CRSNa listening at http://127.0.0.1:${port}/`);
});

if (phoneHost) {
  const address = port === 80 ? phoneHost : `${phoneHost}:${port}`;
  const origin = 'http://' + address;
  createServer((req, res) => {
    const path = req.url.split('?')[0];
    const form = (req.method === 'GET' || req.method === 'HEAD')
      && (['/', '/index.html', '/logo.svg'].includes(path) || /^\/assets\/[a-zA-Z0-9_.-]+$/.test(path));
    const intake = req.method === 'POST'
      && (/^\/api\/reports(?:\/email)?$/.test(path) || /^\/api\/node-visits\/CRSNA-[A-Z0-9-]+$/.test(path));
    if (!form && !intake) return res.writeHead(404).end();
    if (req.headers.host !== address || req.headers['sec-fetch-site'] === 'cross-site'
        || (req.headers.origin && req.headers.origin !== origin)) return res.writeHead(403).end();
    phoneRequests.add(req);
    return middlewares(req, res);
  }).listen(port, phoneHost, () => {
    console.log(`Phone reporting form at ${origin}/?node=CRSNA-001`);
  });
}
