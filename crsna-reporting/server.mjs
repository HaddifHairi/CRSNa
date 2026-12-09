import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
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
middlewares.use('/api/staff/session', staff.session);
middlewares.use('/api/staff', staff.requireStaff);
mountReportingApi({ middlewares, httpServer, config: { logger: console } }, staff);
middlewares.use(sirv(dist));

const port = Number(process.env.CRSNA_PORT ?? 5173);
httpServer.listen(port, '127.0.0.1', () => {
  console.log(`CRSNa listening at http://127.0.0.1:${port}/`);
});
