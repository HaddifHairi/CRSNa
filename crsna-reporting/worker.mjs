import { assets } from './assets.mjs';
import { maxBody, parseReport, parseReportEmail, reportValues, saveReport, saveReportEmail } from './reports.mjs';

import { isStaff, json, registerVisit, staffApi } from './staff-worker.mjs';

async function submit(request, db, isEmail = false) {
  if (request.method !== 'POST') return json(405);
  if (request.headers.get('Content-Type') !== 'application/json') return json(415);
  const reader = request.body?.getReader();
  if (!reader) return json(400);
  const decoder = new TextDecoder();
  let payload = '';
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > (isEmail ? 1024 : maxBody)) {
      await reader.cancel();
      return json(413);
    }
    payload += decoder.decode(value, { stream: true });
  }
  let report;
  try {
    const data = JSON.parse(payload + decoder.decode());
    report = isEmail ? parseReportEmail(data) : parseReport(data);
  } catch {
    return json(400);
  }
  if (!report) return json(400);
  try {
    if (isEmail) {
      const saved = await db.prepare(saveReportEmail).bind(report.email, report.reference).first();
      return json(saved ? 200 : 409);
    }
    await db.prepare(saveReport).bind(...reportValues(report)).run();
    return json(201, { reference: report.id });
  } catch {
    return json(500);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const protectedRoute = pathname === '/dashboard' || pathname.startsWith('/dashboard/')
      || pathname.startsWith('/api/staff/');
    if (protectedRoute && !isStaff(request, env)) return json(403);
    if (pathname.startsWith('/api/staff/')) {
      try { return await staffApi(request, env.DB, pathname); }
      catch (error) { console.error(error); return json(500); }
    }
    if (pathname.startsWith('/api/node-visits/')) {
      try { return await registerVisit(request, env.DB, pathname.slice('/api/node-visits/'.length)); }
      catch (error) { console.error(error); return json(500); }
    }
    if (pathname === '/api/reports/email') return submit(request, env.DB, true);
    if (pathname === '/api/reports') return submit(request, env.DB);
    if (request.method !== 'GET' && request.method !== 'HEAD') return json(405);
    if (pathname === '/dashboard') {
      return Response.redirect(new URL(pathname + '/', request.url), 308);
    }
    const asset = assets[pathname.endsWith('/') ? pathname + 'index.html' : pathname];
    if (!asset) return new Response(null, { status: 404 });
    const [type, base64] = asset;
    return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(base64), byte => byte.charCodeAt(0)), {
      headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...protectedRoute && { 'Cache-Control': 'no-store' } },
    });
  },
};
