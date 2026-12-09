import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { nodeSites } from '../nodes.mjs';
import { isLocalRequest } from './api.mjs';

const defaultDb = fileURLToPath(new URL('../../backend/.data/telemetry.sqlite', import.meta.url));
const heartbeatExpiryMs = 90_000;
const changeCheckMs = 200;
const keepaliveMs = 15_000;
const eventColumns = `e.node_id, e.event_id, e.received_at_ms, e.payload, EXISTS (
  SELECT 1 FROM acoustic_clips c WHERE c.node_id = e.node_id AND c.event_id = e.event_id
) AS has_audio`;
const alertFilter = "json_extract(e.payload, '$.event_type') IN ('distress_like_sound', 'impact_sound', 'traffic_sound', 'acoustic_incident')";

function staffAlert({ node_id, event_id, received_at_ms, payload, has_audio }) {
  const { event_type, reason, label, timestamp, priority, confidence, duration_ms,
    cues, supports, waveform, recording_pending } = JSON.parse(payload);
  return {
    node_id, event_id, event_type, reason, label, timestamp, receivedAt: new Date(received_at_ms).toISOString(),
    priority: priority ?? confidence >= 0.65, hasAudio: Boolean(has_audio), duration_ms, supports,
    waveform, recording_pending, cues: cues?.map(({ id, kind, name, label, start, end }) => ({
      id, kind, name, label, start, end,
    })),
  };
}

function sendWav(req, res, pcm) {
  const clip = Buffer.from(pcm);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.write('WAVEfmt ', 8);
  header.write('data', 36);
  header.writeUInt32LE(36 + clip.length, 4);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.writeUInt32LE(clip.length, 40);
  const wav = Buffer.concat([header, clip]);
  const headers = { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  let start = 0;
  let end = wav.length - 1;
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) {
      return res.writeHead(416, { ...headers, 'Content-Range': `bytes */${wav.length}` }).end();
    }
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else {
      start = Math.max(0, wav.length - Number(match[2]));
    }
    if (start >= wav.length || end < start) {
      return res.writeHead(416, { ...headers, 'Content-Range': `bytes */${wav.length}` }).end();
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${wav.length}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(range ? 206 : 200, headers);
  res.end(req.method === 'HEAD' ? undefined : wav.subarray(start, end + 1));
}

export function readSnapshot(db, now) {
  const heartbeat = db.prepare('SELECT received_at_ms, payload FROM heartbeats WHERE node_id = ?');
  const events = db.prepare(`SELECT ${eventColumns} FROM acoustic_events e WHERE e.node_id = ? AND ${alertFilter}
    ORDER BY e.received_at_ms DESC, e.event_id DESC LIMIT 12`);

  let nextExpiry = Infinity;
  const data = Object.fromEntries(nodeSites.map(({ id }) => {
    const last = heartbeat.get(id);
    const online = last && now < last.received_at_ms + heartbeatExpiryMs;
    if (online) nextExpiry = Math.min(nextExpiry, last.received_at_ms + heartbeatExpiryMs);
    const session = online ? JSON.parse(last.payload).audio_session : null;
    return [id, {
      status: !last ? 'Never seen' : online ? 'Online' : 'Offline',
      lastSeen: last ? new Date(last.received_at_ms).toISOString() : null,
      microphoneOn: session == null ? null : Boolean(session),
      events: events.all(id).map(staffAlert),
    }];
  }));
  return { data, nextExpiry };
}

export function mountTelemetryApi(server, canAccessStaff = isLocalRequest) {
  const path = process.env.CRSNA_TELEMETRY_DB || defaultDb;
  const clients = new Set();
  let interval;
  let reader;
  let revision;
  let nextExpiry;
  let snapshot;
  let lastBroadcast;

  function closeReader() {
    reader?.close();
    reader = undefined;
    revision = undefined;
    nextExpiry = undefined;
  }

  function write(client, message) {
    if (client.writableNeedDrain) {
      client.destroy();
    } else {
      client.write(message);
    }
  }

  function broadcast(message, now) {
    for (const client of clients) write(client, message);
    lastBroadcast = now;
  }

  function refreshStream() {
    const now = Date.now();
    try {
      let payload = '{}';
      if (existsSync(path)) {
        reader ??= new DatabaseSync(path, { readOnly: true });
        // The ingester owns the writer connection, so its commits change data_version.
        const version = reader.prepare('PRAGMA data_version').get().data_version;
        if (version === revision && now < nextExpiry) {
          if (now - lastBroadcast >= keepaliveMs) broadcast(': keepalive\n\n', now);
          return;
        }
        const result = readSnapshot(reader, now);
        revision = version;
        nextExpiry = result.nextExpiry;
        payload = JSON.stringify(result.data);
      } else {
        closeReader();
      }
      const update = `data: ${payload}\n\n`;
      if (update !== snapshot) {
        snapshot = update;
        broadcast(update, now);
      } else if (now - lastBroadcast >= keepaliveMs) {
        broadcast(': keepalive\n\n', now);
      }
    } catch (error) {
      closeReader();
      const unavailable = 'event: unavailable\ndata: {}\n\n';
      if (snapshot !== unavailable) {
        server.config.logger.error(`Telemetry database read failed: ${error.message}`);
        snapshot = unavailable;
        broadcast(unavailable, now);
      } else if (now - lastBroadcast >= keepaliveMs) {
        broadcast(': keepalive\n\n', now);
      }
    }
  }

  function stopStream() {
    clearInterval(interval);
    interval = undefined;
    closeReader();
    snapshot = undefined;
  }

  server.middlewares.use('/api/staff/telemetry', (req, res) => {
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    if (!canAccessStaff(req)) return reply(403, {});
    const url = new URL(req.url || '/', 'http://localhost');
    const route = url.pathname;
    const clip = /^\/audio\/(CRSNA-[A-Z0-9-]{1,32})\/([a-zA-Z0-9_-]{1,80})$/.exec(route);
    if (req.method !== 'GET' && !(clip && req.method === 'HEAD')) return reply(405, {});
    if (route === '/stream') {
      refreshStream();
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
      });
      res.write('retry: 1000\n' + snapshot);
      clients.add(res);
      interval ??= setInterval(refreshStream, changeCheckMs);
      res.on('close', () => {
        clients.delete(res);
        if (!clients.size) stopStream();
      });
      return;
    }
    if (route !== '/' && route !== '/alerts' && !clip) return reply(404, {});
    if (!existsSync(path)) return clip ? reply(404, {}) : reply(200, route === '/alerts' ? [] : {});
    let db;
    try {
      db = new DatabaseSync(path, { readOnly: true });
      if (clip) {
        const row = db.prepare('SELECT pcm FROM acoustic_clips WHERE node_id = ? AND event_id = ?').get(clip[1], clip[2]);
        return row ? sendWav(req, res, row.pcm) : reply(404, {});
      }
      if (route === '/alerts') {
        const node = url.searchParams.get('node');
        if (node && !nodeSites.some(site => site.id === node)) return reply(404, {});
        const rows = db.prepare(`SELECT ${eventColumns} FROM acoustic_events e
          WHERE (? IS NULL OR e.node_id = ?) AND ${alertFilter}
          ORDER BY e.received_at_ms DESC, e.event_id DESC LIMIT 100`).all(node, node);
        return reply(200, rows.map(staffAlert));
      }
      return reply(200, readSnapshot(db, Date.now()).data);
    } catch (error) {
      server.config.logger.error(`Telemetry database read failed: ${error.message}`);
      return reply(503, {});
    } finally {
      db?.close();
    }
  });
}
