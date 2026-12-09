import { getNodeDetails } from './nodes.mjs';
import { parseReport } from './reports.mjs';
import { change, staffOperator } from './staff.mjs';

const json = (status, body = {}) => Response.json(body, { status });
let opening;

function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('crsna-pages-reports', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('reports', { keyPath: 'id' });
      request.result.createObjectStore('scans');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { opening = undefined; throw error; });
  return opening;
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(name, mode, run) {
  const db = await database();
  const tx = db.transaction(name, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new Error('Report transaction aborted'));
  });
  const [value] = await Promise.all([run(tx.objectStore(name)), done]);
  return value;
}

export async function browserApi(path, options = {}) {
  if (options.signal?.aborted) throw options.signal.reason;
  const method = options.method ?? 'GET';
  try {
    if (path === '/api/reports' && method === 'POST') {
      const report = parseReport(JSON.parse(options.body));
      if (!report) return json(400);
      await transact('reports', 'readwrite', async store => {
        if (await result(store.getKey(report.id))) return;
        await result(store.add({ ...report, submittedAt: new Date().toISOString(),
          status: 'New', owner: null, duplicateOf: null, activity: [] }));
      });
      return json(201, { reference: report.id });
    }

    if (path.startsWith('/api/node-visits/') && method === 'POST') {
      const { id, location } = getNodeDetails(path.slice('/api/node-visits/'.length));
      if (!location) return json(404);
      await transact('scans', 'readwrite', async store => {
        const count = await result(store.get(id)) ?? 0;
        await result(store.put(count + 1, id));
      });
      return new Response(null, { status: 204 });
    }

    if (path === '/api/staff/node-scans' && method === 'GET') {
      const scans = await transact('scans', 'readonly', async store => {
        const [ids, values] = await Promise.all([result(store.getAllKeys()), result(store.getAll())]);
        return Object.fromEntries(ids.map((id, index) => [id, values[index]]));
      });
      return json(200, scans);
    }

    if (path === '/api/staff/reports' && method === 'GET') {
      const reports = await transact('reports', 'readonly', store => result(store.getAll()));
      reports.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || a.id.localeCompare(b.id));
      return json(200, reports.map(({ activity, photo, ...report }) => report));
    }

    const id = path.match(/^\/api\/staff\/reports\/([a-f0-9-]{36})$/)?.[1];
    if (id && method === 'GET') {
      const report = await transact('reports', 'readonly', store => result(store.get(id)));
      return report ? json(200, report) : json(404);
    }
    if (id && method === 'POST') {
      const body = JSON.parse(options.body);
      return await transact('reports', 'readwrite', async store => {
        const report = await result(store.get(id));
        if (!report) return json(404);
        const target = body?.action === 'duplicate' && typeof body.text === 'string'
          ? await result(store.get(body.text.trim())) : null;
        const summary = change(report, body, target);
        if (!summary) return json(409);
        report.activity.unshift({ id: crypto.randomUUID(), actor: staffOperator, summary, createdAt: new Date().toISOString() });
        await result(store.put(report));
        return json(200, report);
      });
    }
    return json(404);
  } catch {
    return json(500);
  }
}
