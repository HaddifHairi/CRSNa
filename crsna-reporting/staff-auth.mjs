import { createRemoteJWKSet, jwtVerify } from 'jose';
import { isLocalRequest } from './dashboard/api.mjs';

const cookieName = '__Host-crsna-staff';
const certificateKeys = createRemoteJWKSet(new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
));

export function readStaffConfig(env = process.env) {
  const { CRSNA_STAFF_ORIGIN: origin, CRSNA_STAFF_EMAILS: emails, CRSNA_FIREBASE_WEB_CONFIG: json } = env;
  if (!origin && !emails && !json) return null;

  if (!origin || !emails || !json) {
    throw new Error('Set the staff HTTPS origin, staff email allowlist, and Firebase web app configuration together.');
  }
  const publicUrl = new URL(origin);
  const allowlist = new Set((emails ?? '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean));
  const { apiKey, authDomain, projectId, appId } = JSON.parse(json);
  if (publicUrl.protocol !== 'https:' || publicUrl.origin !== origin || !allowlist.size
      || ![apiKey, authDomain, projectId, appId].every(value => typeof value === 'string' && value)
      || !/^[a-z0-9][a-z0-9-]*$/.test(projectId)
      || !/^[a-z0-9.-]+$/i.test(authDomain)) {
    throw new Error('Set a valid HTTPS staff origin, staff email allowlist, and Firebase web app configuration.');
  }
  return { origin, allowlist, firebase: { apiKey, authDomain, projectId, appId } };
}

export function staffAuth(config, keys = certificateKeys) {
  const authorized = new WeakSet();
  const isSameOrigin = req => req.headers.origin === config?.origin;
  const localStaff = req => !req.headers.forwarded && !req.headers['x-forwarded-for']
    && !req.headers['x-forwarded-host'] && !req.headers['cf-connecting-ip'] && isLocalRequest(req);
  const canAccessStaff = req => config ? authorized.has(req) : localStaff(req);

  function reply(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  }

  function sessionCookie(res, token, seconds) {
    res.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`);
  }

  async function verify(token) {
    if (!token || token.length > 3900 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
    try {
      const project = config.firebase.projectId;
      const { payload } = await jwtVerify(token, keys, {
        algorithms: ['RS256'], issuer: `https://securetoken.google.com/${project}`, audience: project,
        requiredClaims: ['sub', 'iat', 'exp', 'auth_time'], maxTokenAge: '1h', clockTolerance: 5,
      });
      const remaining = payload.exp - Math.floor(Date.now() / 1000);
      const email = typeof payload.email === 'string' && payload.email.toLowerCase();
      return payload.aud === project && payload.sub.length > 0 && payload.sub.length <= 128
        && Number.isInteger(payload.auth_time) && payload.auth_time <= Date.now() / 1000 + 5
        && payload.firebase?.sign_in_provider === 'google.com' && payload.email_verified === true
        && config.allowlist.has(email) && remaining > 0 ? remaining : null;
    } catch {
      return null;
    }
  }

  async function session(req, res) {
    if (req.method === 'GET') {
      if (!config && !canAccessStaff(req)) return reply(res, 403, {});
      return reply(res, 200, config ? { firebase: config.firebase } : {});
    }
    if (!config || !isSameOrigin(req)) return reply(res, 403, {});
    if (req.method === 'DELETE') {
      sessionCookie(res, '', 0);
      return reply(res, 200, {});
    }
    if (req.method !== 'POST') return reply(res, 405, {});
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const remaining = await verify(token);
    if (!remaining) return reply(res, 403, {});
    sessionCookie(res, token, remaining);
    return reply(res, 200, {});
  }

  async function requireStaff(req, res, next) {
    if (!config) return next();
    if (req.headers['sec-fetch-site'] === 'cross-site'
        || (req.headers.origin && !isSameOrigin(req))
        || (!['GET', 'HEAD'].includes(req.method) && !isSameOrigin(req))) return reply(res, 403, {});

    const cookie = req.headers.cookie?.split(';').map(entry => entry.trim())
      .find(entry => entry.startsWith(cookieName + '='));
    const remaining = await verify(cookie?.slice(cookieName.length + 1));
    if (!remaining) return reply(res, 401, {});
    authorized.add(req);
    const timeout = setTimeout(() => res.end(), remaining * 1000);
    res.once('close', () => clearTimeout(timeout));
    return next();
  }

  return { session, requireStaff, canAccessStaff, canRegisterVisit: config ? isSameOrigin : localStaff };
}
