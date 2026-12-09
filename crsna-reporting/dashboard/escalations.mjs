
const storeName = 'incidents';
export const escalationChannel = 'crsna-demo-incidents-v1';
let database;

function normalizeIncident(incident) {
  return incident.status === 'Reported' ? { ...incident, status: 'Recorded' } : incident;
}

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(escalationChannel, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'alertId' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

export async function readEscalations() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result.map(normalizeIncident).sort((a, b) => b.reportedAt - a.reportedAt));
    request.onerror = () => reject(request.error);
  });
}

export async function escalateAlert(alert) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    const store = transaction.objectStore(storeName);
    const request = store.get(alert.id);
    let incident;
    request.onsuccess = () => {
      incident = request.result;
      if (incident) return;
      incident = {
        alertId: alert.id,
        id: 'INC-' + crypto.randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(),
        title: alert.reason,
        nodeId: alert.nodeId,
        priority: alert.priority ? 'High' : 'Review',
        status: 'Recorded',
        reportedAt: Date.now(),
      };
      store.add(incident);
    };
    transaction.oncomplete = () => resolve(normalizeIncident(incident));
    transaction.onabort = () => reject(transaction.error);
  });
}
