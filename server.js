// server.js
// Zero-dependency Node.js server. Run with: node server.js
require('./lib/env')();
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const db = require('./lib/db');
const auth = require('./lib/auth');
const stripe = require('./lib/stripe');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me';

// ---------- helpers ----------

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) req.destroy(); // 1MB cap
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function getSessionFromReq(req) {
  const cookies = auth.parseCookies(req.headers.cookie);
  return auth.getSession(cookies[auth.SESSION_COOKIE]);
}

function requireAccountType(session, type) {
  return session && session.accountType === type;
}

const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  filePath = path.join(PUBLIC_DIR, filePath);

  // prevent path traversal outside /public
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end('<h1>404 — not found</h1>');
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

// ---------- request handler ----------

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const { pathname } = parsed;

  try {
    // ===== AUTH: organizations =====
    if (pathname === '/api/organizations/signup' && req.method === 'POST') {
      const { orgName, contactName, email, password } = await readJsonBody(req);
      if (!orgName || !contactName || !email || !password) {
        return sendJson(res, 400, { error: 'orgName, contactName, email, and password are required.' });
      }
      if (db.find('organizations', (o) => o.email === email)) {
        return sendJson(res, 409, { error: 'An organization with that email already exists.' });
      }
      const org = db.insert('organizations', {
        orgName,
        contactName,
        email,
        passwordHash: auth.hashPassword(password),
        subscribed: false,
        subscriptionType: null,
      });
      const session = auth.createSession('organization', org.id);
      res.setHeader('Set-Cookie', auth.sessionCookieHeader(session.token));
      return sendJson(res, 201, { id: org.id, orgName: org.orgName, subscribed: org.subscribed });
    }

    if (pathname === '/api/organizations/login' && req.method === 'POST') {
      const { email, password } = await readJsonBody(req);
      const org = db.find('organizations', (o) => o.email === email);
      if (!org || !auth.verifyPassword(password, org.passwordHash)) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }
      const session = auth.createSession('organization', org.id);
      res.setHeader('Set-Cookie', auth.sessionCookieHeader(session.token));
      return sendJson(res, 200, { id: org.id, orgName: org.orgName, subscribed: org.subscribed });
    }

    // ===== AUTH: talent =====
    if (pathname === '/api/talent/signup' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const { fullName, email, password } = body;
      if (!fullName || !email || !password) {
        return sendJson(res, 400, { error: 'fullName, email, and password are required.' });
      }
      if (db.find('talent', (t) => t.email === email)) {
        return sendJson(res, 409, { error: 'A talent profile with that email already exists.' });
      }
      const talent = db.insert('talent', {
        fullName,
        email,
        passwordHash: auth.hashPassword(password),
        subscribed: false,
        subscriptionType: null,
        profile: null, // filled in later via /api/talent/profile
      });
      const session = auth.createSession('talent', talent.id);
      res.setHeader('Set-Cookie', auth.sessionCookieHeader(session.token));
      return sendJson(res, 201, { id: talent.id, fullName: talent.fullName, subscribed: talent.subscribed });
    }

    if (pathname === '/api/talent/login' && req.method === 'POST') {
      const { email, password } = await readJsonBody(req);
      const talent = db.find('talent', (t) => t.email === email);
      if (!talent || !auth.verifyPassword(password, talent.passwordHash)) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }
      const session = auth.createSession('talent', talent.id);
      res.setHeader('Set-Cookie', auth.sessionCookieHeader(session.token));
      return sendJson(res, 200, { id: talent.id, fullName: talent.fullName, subscribed: talent.subscribed });
    }

    if (pathname === '/api/logout' && req.method === 'POST') {
      res.setHeader('Set-Cookie', auth.clearCookieHeader());
      return sendJson(res, 200, { ok: true });
    }

    // ===== who am I =====
    if (pathname === '/api/me' && req.method === 'GET') {
      const session = getSessionFromReq(req);
      if (!session) return sendJson(res, 200, { loggedIn: false });
      const collection = session.accountType === 'organization' ? 'organizations' : 'talent';
      const record = db.find(collection, (r) => r.id === session.accountId);
      if (!record) return sendJson(res, 200, { loggedIn: false });
      const { passwordHash, ...safe } = record;
      return sendJson(res, 200, { loggedIn: true, accountType: session.accountType, account: safe });
    }

    // ===== role requests (organizations only, requires subscription) =====
    if (pathname === '/api/roles' && req.method === 'POST') {
      const session = getSessionFromReq(req);
      if (!requireAccountType(session, 'organization')) {
        return sendJson(res, 401, { error: 'Log in as an organization to request talent.' });
      }
      const org = db.find('organizations', (o) => o.id === session.accountId);
      if (!org.subscribed) {
        return sendJson(res, 402, { error: 'An active organization subscription is required to submit a role.' });
      }
      const body = await readJsonBody(req);
      const required = ['roleTitle', 'engagement', 'brief'];
      for (const field of required) {
        if (!body[field]) return sendJson(res, 400, { error: `${field} is required.` });
      }
      const role = db.insert('roles', {
        orgId: org.id,
        orgName: org.orgName,
        roleTitle: body.roleTitle,
        engagement: body.engagement,
        duration: body.duration || null,
        budget: body.budget || null,
        location: body.location || null,
        brief: body.brief,
        status: 'open',
      });
      return sendJson(res, 201, role);
    }

    if (pathname === '/api/roles/mine' && req.method === 'GET') {
      const session = getSessionFromReq(req);
      if (!requireAccountType(session, 'organization')) return sendJson(res, 401, { error: 'Not logged in.' });
      const roles = db.findAll('roles', (r) => r.orgId === session.accountId);
      return sendJson(res, 200, roles);
    }

    // ===== talent profile (requires subscription to be visible/matched) =====
    if (pathname === '/api/talent/profile' && req.method === 'POST') {
      const session = getSessionFromReq(req);
      if (!requireAccountType(session, 'talent')) {
        return sendJson(res, 401, { error: 'Log in as talent to submit a profile.' });
      }
      const talent = db.find('talent', (t) => t.id === session.accountId);
      if (!talent.subscribed) {
        return sendJson(res, 402, { error: 'An active talent subscription is required to submit a profile.' });
      }
      const body = await readJsonBody(req);
      const required = ['title', 'experience', 'availability', 'bio'];
      for (const field of required) {
        if (body[field] === undefined || body[field] === '') {
          return sendJson(res, 400, { error: `${field} is required.` });
        }
      }
      const updated = db.update('talent', talent.id, {
        profile: {
          title: body.title,
          experience: body.experience,
          availability: body.availability, // array
          rate: body.rate || null,
          location: body.location || null,
          portfolio: body.portfolio || null,
          bio: body.bio,
          submittedAt: new Date().toISOString(),
        },
      });
      const { passwordHash, ...safe } = updated;
      return sendJson(res, 200, safe);
    }

    // ===== Stripe checkout =====
    if (pathname === '/api/checkout/create-session' && req.method === 'POST') {
      const session = getSessionFromReq(req);
      if (!session) return sendJson(res, 401, { error: 'Log in first.' });
      const { plan } = await readJsonBody(req); // 'annual' | 'oneoff'

      const priceEnvKey =
        session.accountType === 'organization'
          ? plan === 'annual'
            ? 'STRIPE_PRICE_ORG_ANNUAL'
            : 'STRIPE_PRICE_ORG_ONEOFF'
          : plan === 'annual'
          ? 'STRIPE_PRICE_TALENT_ANNUAL'
          : 'STRIPE_PRICE_TALENT_ONEOFF';

      const priceId = process.env[priceEnvKey];
      if (!priceId) {
        return sendJson(res, 500, {
          error: `${priceEnvKey} is not set in .env. Create this Price in your Stripe Dashboard first.`,
        });
      }

      const origin = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
      try {
        const checkoutSession = await stripe.createCheckoutSession({
          priceId,
          mode: plan === 'annual' ? 'subscription' : 'payment',
          accountType: session.accountType,
          accountId: session.accountId,
          successUrl: `${origin}/subscribe-success.html`,
          cancelUrl: `${origin}/subscribe.html`,
        });
        return sendJson(res, 200, { url: checkoutSession.url });
      } catch (err) {
        return sendJson(res, 502, { error: `Stripe error: ${err.message}` });
      }
    }

    // ===== Stripe webhook =====
    if (pathname === '/api/webhooks/stripe' && req.method === 'POST') {
      const rawBody = await readRawBody(req);
      const signature = req.headers['stripe-signature'];
      const valid = stripe.verifyWebhookSignature(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
      if (!valid) {
        return sendJson(res, 400, { error: 'Invalid webhook signature.' });
      }
      const event = JSON.parse(rawBody);
      if (event.type === 'checkout.session.completed' || event.type === 'invoice.paid') {
        const metadata = event.data.object.metadata || {};
        const { accountType, accountId } = metadata;
        if (accountType === 'organization') {
          db.update('organizations', accountId, { subscribed: true, subscriptionType: 'active' });
        } else if (accountType === 'talent') {
          db.update('talent', accountId, { subscribed: true, subscriptionType: 'active' });
        }
      }
      return sendJson(res, 200, { received: true });
    }

    // ===== admin =====
    if (pathname === '/api/admin/login' && req.method === 'POST') {
      const { password } = await readJsonBody(req);
      if (password !== ADMIN_PASSWORD) return sendJson(res, 401, { error: 'Wrong password.' });
      // simple admin session reusing the same session store
      const session = auth.createSession('admin', 'admin');
      res.setHeader('Set-Cookie', auth.sessionCookieHeader(session.token));
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/data' && req.method === 'GET') {
      const session = getSessionFromReq(req);
      if (!requireAccountType(session, 'admin')) return sendJson(res, 401, { error: 'Admin login required.' });
      const orgs = db.readAll('organizations').map(({ passwordHash, ...o }) => o);
      const talent = db.readAll('talent').map(({ passwordHash, ...t }) => t);
      const roles = db.readAll('roles');
      return sendJson(res, 200, { organizations: orgs, talent, roles });
    }

    // ===== static files (the front-end) =====
    if (req.method === 'GET') {
      return serveStatic(req, res, pathname);
    }

    sendJson(res, 404, { error: 'Not found.' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: 'Server error.' });
  }
});

server.listen(PORT, () => {
  console.log(`Rostered server running at http://localhost:${PORT}`);
});
