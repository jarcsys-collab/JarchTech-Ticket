// Microsoft Entra sign-in routes, server-side sessions, the signed-in API, and the gate in front of the app.
// Any sign-in problem ends on an error or access-denied page; there is no fallback to demo mode.
const crypto = require('node:crypto');
const { HttpError, contentSecurityPolicy, cookie, parseCookies, readJson, redirect, sameOrigin, sendHtml, sendJson } = require('../http.cjs');
const { clientAddress, createLimits } = require('../limits.cjs');
const { redact } = require('../redact.cjs');
const { createOidc } = require('./oidc.cjs');
const { pages } = require('./pages.cjs');
const { ABSOLUTE_MS, StoreError, createStore } = require('./store.cjs');
const { seal, unseal } = require('./tokens.cjs');
const { createBeta } = require('../beta/index.cjs');
const { createWork } = require('../work/index.cjs');
const { createEmail } = require('../workspace/email.cjs');
const { safeReturnPath } = require('./return-path.cjs');

const FLOW_MS = 10 * 60 * 1000;
const FLOW_PURPOSE = 'jarctech-auth-flow';
const PUBLIC_ASSETS = new Set(['/style.css']); // used by the sign-in pages before anyone is signed in
const USER_PATH = /^\/api\/v1\/users\/([0-9a-f]{24})$/;

// settings: due-date settings (config.reminders); email: config.email. emailFetch and emailInstant are for the server's
// start-up: a test stand-in for the provider, and whether a queued message is sent straight away or on the next run.
function createAuth(auth, { database, log = console, oidc: oidcOptions, now, settings, email = { enabled: false }, emailFetch, emailInstant = false, limits: limitSettings = {}, deployed = false } = {}) {
  const store = createStore(database.db(), { now });
  const limits = createLimits({ enabled: limitSettings.rate === true });
  const attachmentQuotaBytes = limitSettings.attachmentQuotaBytes;
  const limited = (req, res, hit) => { sendJson(req, res, 429, { error: 'rate-limited', message: hit.message }, { 'Retry-After': String(hit.retryAfter), ...(req.complete ? {} : { Connection: 'close' }) }); return true; };
  const recordEvent = (type, details) => store.record(type, details);
  // Email is for My workspace only. It checks access with the same rule as the app, just before each message goes.
  const mailer = createEmail({ config: email, db: database.db(), fetch: emailFetch, now: now || (() => new Date()), log, settings, canSee: (user, t) => work.policy.canSee(user, t), instant: emailInstant });
  // My workspace: real tickets with access from the signed-in account's role and ownership.
  const work = createWork({ db: database.db(), log, now: now || (() => new Date()), recordEvent, settings, attachmentQuotaBytes, email: mailer });
  // Shared beta simulation workspace, only when BETA_SIMULATION=enabled. Reset events go to the audit log.
  const beta = auth.beta ? createBeta({ db: database.db(), log, now: now || (() => new Date()), recordEvent, settings, attachmentQuotaBytes }) : null;
  const oidc = createOidc(auth, oidcOptions);
  const secure = auth.secureCookies;
  const SESSION = secure ? '__Host-jt_session' : 'jt_session';
  const FLOW = secure ? '__Host-jt_auth' : 'jt_auth';
  const clear = name => cookie(name, '', { secure, maxAge: 0 });
  const describe = err => redact(database.redact(`${err.name}: ${err.message}`), [auth.clientSecret, auth.sessionSecret]);
  const tokenOf = req => parseCookies(req)[SESSION];

  async function currentUser(req) {
    const found = await store.getSession(tokenOf(req));
    return found ? found.user : null;
  }

  // Sign-in writes users, sessions, and events. Until `npm run db:setup` has created those collections with their
  // validators and indexes, refuse instead of letting MongoDB create them implicitly. Read-only check.
  let schemaReady = false;
  async function requireSchema(req, res) {
    if (schemaReady) return true;
    const missing = await database.missingSchema();
    if (!missing.length) { schemaReady = true; return true; }
    log.error(`Sign-in refused: sign-in collections or indexes are missing (${missing.join(', ')}). Run npm run db:setup.`);
    sendHtml(req, res, 503, pages.notSetUp());
    return false;
  }

  // A request link from an email, if this address carries one. Anything else is ignored, not followed.
  const returnFrom = req => safeReturnPath(new URL(req.url, auth.baseUrl).searchParams.get('returnTo'));

  async function login(req, res) {
    if (!await requireSchema(req, res)) return;
    const returnTo = returnFrom(req);
    try {
      const { url, flow } = await oidc.begin();
      // The return address travels inside the sealed sign-in cookie with state, nonce, and the PKCE verifier.
      const value = seal({ ...flow, returnTo, exp: Date.now() + FLOW_MS }, auth.sessionSecret, FLOW_PURPOSE);
      return redirect(res, url, 302, { 'Set-Cookie': cookie(FLOW, value, { secure, maxAge: FLOW_MS / 1000 }) });
    } catch (err) {
      log.error(`Sign-in unavailable: ${describe(err)}`);
      return sendHtml(req, res, 503, pages.unavailable(returnTo));
    }
  }

  async function callback(req, res) {
    if (!await requireSchema(req, res)) return;
    const clearFlow = { 'Set-Cookie': clear(FLOW) };
    const url = new URL(req.url, auth.baseUrl);
    const flow = unseal(parseCookies(req)[FLOW], auth.sessionSecret, FLOW_PURPOSE);
    const returnTo = flow && safeReturnPath(flow.returnTo);
    const error = url.searchParams.get('error');
    if (error) {
      const code = error.replace(/[^a-z_]/gi, '').slice(0, 60);
      log.error(`Microsoft sign-in returned an error: ${code}`);
      return sendHtml(req, res, 400, pages.failed(`Microsoft sign-in did not complete (${code}). Please try again.`, returnTo), clearFlow);
    }
    if (!flow || !(flow.exp > Date.now())) {
      return sendHtml(req, res, 400, pages.failed('The sign-in attempt expired or was started in another browser. Please try again.', returnTo), clearFlow);
    }
    let claims;
    try { claims = await oidc.finish(url, flow); }
    catch (err) {
      log.error(`Sign-in rejected: ${describe(err)}`);
      return sendHtml(req, res, 401, pages.failed('The sign-in response could not be verified. Please try again.', returnTo), clearFlow);
    }
    const result = await store.admit(claims, auth.tenantId, { accessPolicy: auth.accessPolicy });
    if (result.denied) {
      log.log(`Sign-in denied (${result.denied}).`);
      return sendHtml(req, res, 403, pages.denied(result.denied, returnTo), clearFlow);
    }
    await store.deleteSession(tokenOf(req)); // never keep using a session from before this sign-in
    const token = await store.createSession(result.user._id);
    return redirect(res, returnTo || '/', 302, { 'Set-Cookie': [clear(FLOW), cookie(SESSION, token, { secure, maxAge: ABSOLUTE_MS / 1000 })] });
  }

  async function logout(req, res) {
    if (!sameOrigin(req, auth.baseUrl)) return sendHtml(req, res, 403, pages.failed('Sign-out must be started from JARC Tech Ticketing System.'));
    await store.deleteSession(tokenOf(req));
    return redirect(res, (await oidc.signOutUrl()) || '/auth/signed-out', 303, { 'Set-Cookie': clear(SESSION) });
  }

  async function api(req, res, pathname) {
    const user = await currentUser(req);
    if (!user) return sendJson(req, res, 401, { error: 'sign-in-required' });
    const write = !['GET', 'HEAD'].includes(req.method);
    if (write && !sameOrigin(req, auth.baseUrl)) return sendJson(req, res, 403, { error: 'cross-origin' });
    const upload = req.method === 'POST' && /\/attachments$/.test(pathname);
    const hit = limits.take(upload ? 'upload' : write ? 'write' : 'read', String(user._id));
    if (hit) return limited(req, res, hit);
    // The beta workspace: any signed-in member, simulated view per request, beta collections only.
    if (pathname === '/api/v1/beta' || pathname.startsWith('/api/v1/beta/')) {
      if (!beta) return sendJson(req, res, 404, { error: 'not-found' });
      return beta.handle(req, res, pathname, user);
    }
    if (pathname === '/api/v1/work' || pathname.startsWith('/api/v1/work/')) return work.handle(req, res, pathname, user);
    if (pathname === '/api/v1/me') {
      if (write) return sendJson(req, res, 405, { error: 'method-not-allowed' }, { Allow: 'GET, HEAD' });
      return sendJson(req, res, 200, { mode: 'entra', user: store.publicUser(user) });
    }
    // The signed-in person's own settings. Email reminders are opt-in and only sent when email delivery is enabled.
    if (pathname === '/api/v1/me/preferences') {
      if (req.method === 'PATCH') {
        const body = await readJson(req);
        const changes = {};
        for (const key of ['emailReminders', 'emailActions']) if (body && key in body) changes[key] = body[key];
        if (!Object.keys(changes).length || !Object.values(changes).every(v => typeof v === 'boolean')) return sendJson(req, res, 400, { error: 'invalid-preferences' });
        await store.setPreferences(user, changes);
        Object.assign(user, changes);
      } else if (write) return sendJson(req, res, 405, { error: 'method-not-allowed' }, { Allow: 'GET, HEAD, PATCH' });
      return sendJson(req, res, 200, { emailReminders: user.emailReminders === true, emailActions: user.emailActions !== false, emailDelivery: mailer.mode });
    }
    const userMatch = USER_PATH.exec(pathname);
    if (pathname !== '/api/v1/users' && pathname !== '/api/v1/users/activity' && !userMatch) return sendJson(req, res, 404, { error: 'not-found' });
    // User and role management belongs to Admins only. Developers and Requestors are refused.
    if (user.role !== 'Admin') return sendJson(req, res, 403, { error: 'admin-only' });
    if (pathname === '/api/v1/users/activity') {
      if (write) return sendJson(req, res, 405, { error: 'method-not-allowed' });
      // Optional: limit (1 to 500, default 25) and a time range as ISO dates (from inclusive, to exclusive).
      const params = new URL(req.url, 'http://local').searchParams;
      const limit = params.has('limit') ? Number(params.get('limit')) : 25;
      const time = name => { if (!params.get(name)) return null; const d = new Date(params.get(name)); return Number.isNaN(d.getTime()) ? undefined : d; };
      const from = time('from'), to = time('to');
      if (!Number.isInteger(limit) || limit < 1 || limit > 500 || from === undefined || to === undefined) return sendJson(req, res, 400, { error: 'invalid-query' });
      return sendJson(req, res, 200, { activity: await store.auditLog(limit, { from, to }), limit });
    }
    if (pathname === '/api/v1/users' && !write) return sendJson(req, res, 200, { users: await store.listUsers(), usage: await work.usage() });
    if (pathname === '/api/v1/users' && req.method === 'POST') {
      const body = await readJson(req);
      return sendJson(req, res, 201, { user: await store.inviteUser({ email: body?.email, role: body?.role, displayName: body?.displayName }, user) });
    }
    if (userMatch && req.method === 'PATCH') {
      const body = await readJson(req);
      const changes = {};
      for (const key of ['role', 'status']) if (body && key in body) changes[key] = body[key];
      return sendJson(req, res, 200, { user: await store.updateUser(userMatch[1], changes, user) });
    }
    return sendJson(req, res, 405, { error: 'method-not-allowed' });
  }

  // The Power Automate flow's only way in. A dedicated secret, not a session: it can collect queued messages and report on
  // them, and reaches nothing else. It cannot create a message, choose a recipient, or read a request. Off, it does not exist.
  async function emailFlow(req, res, pathname) {
    if (!mailer.collects) return sendJson(req, res, 404, { error: 'not-found' });
    const hit = limits.take('emailflow', clientAddress(req, { trustProxy: deployed }));
    if (hit) return limited(req, res, hit);
    const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization || ''));
    if (!mailer.authorizes(bearer && bearer[1])) {
      log.error('Email flow: a request with a wrong or missing secret was refused.');
      return sendJson(req, res, 401, { error: 'unauthorized' }, req.complete ? {} : { Connection: 'close' });
    }
    if (req.method !== 'POST') return sendJson(req, res, 405, { error: 'method-not-allowed' });
    if (pathname === '/api/v1/email-flow/check') return sendJson(req, res, 200, { ok: true });
    if (pathname === '/api/v1/email-flow/collect') return sendJson(req, res, 200, await mailer.collect());
    if (pathname === '/api/v1/email-flow/report') return sendJson(req, res, 200, await mailer.report(await readJson(req)));
    return sendJson(req, res, 404, { error: 'not-found' });
  }

  // Handles /auth/* and /api/v1/*. Returns false for other paths.
  async function handle(req, res, pathname) {
    try {
      if (pathname === '/auth/login' || pathname === '/auth/callback') {
        const hit = limits.take('signin', clientAddress(req, { trustProxy: deployed }));
        if (hit) { sendHtml(req, res, 429, pages.tooMany(pathname === '/auth/login' ? returnFrom(req) : null), { 'Retry-After': String(hit.retryAfter) }); return true; }
      }
      if (pathname === '/auth/login' && req.method === 'GET') { await login(req, res); return true; }
      if (pathname === '/auth/callback' && req.method === 'GET') { await callback(req, res); return true; }
      if (pathname === '/auth/logout' && req.method === 'POST') { await logout(req, res); return true; }
      if (pathname === '/auth/signin' && req.method === 'GET') {
        const returnTo = returnFrom(req);
        if (await currentUser(req)) redirect(res, returnTo || '/'); else sendHtml(req, res, 200, pages.signIn(auth.accessPolicy, returnTo));
        return true;
      }
      if (pathname === '/auth/signed-out' && req.method === 'GET') { sendHtml(req, res, 200, pages.signedOut()); return true; }
      if (pathname.startsWith('/auth/')) { sendHtml(req, res, 404, pages.failed('This sign-in address does not exist.')); return true; }
      if (pathname.startsWith('/api/v1/email-flow/')) { await emailFlow(req, res, pathname); return true; }
      if (pathname.startsWith('/api/')) { await api(req, res, pathname); return true; }
      return false;
    } catch (err) {
      if (err instanceof HttpError || err instanceof StoreError) { sendJson(req, res, err.status, { error: err.code }, req.complete ? {} : { Connection: 'close' }); return true; }
      log.error(`Request failed: ${describe(err)}`);
      // A sign-in page is a browser navigation, so it gets a page rather than JSON (database unreachable, for example).
      if (!res.headersSent) { if (pathname.startsWith('/auth/')) sendHtml(req, res, 503, pages.unavailable()); else sendJson(req, res, 500, { error: 'server-error' }); }
      return true;
    }
  }

  // Every app file except the sign-in pages' stylesheet requires an active session.
  // Returns the signed-in user, or null after sending the sign-in redirect or a 401.
  async function gate(req, res, pathname) {
    if (PUBLIC_ASSETS.has(pathname)) return { public: true };
    const user = await currentUser(req);
    // Sample data and the preview exist only in local and test configurations; the official deployment does not serve them.
    if (user && ((pathname === '/inspection.js' && !auth.inspection) || (pathname === '/sample-data.js' && !auth.inspection))) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('Not found'); return null; }
    if (user) return { user, page: { accessPolicy: auth.accessPolicy, inspection: auth.inspection === true, beta: auth.beta === true, deadlines: { timezone: (settings && settings.timezone) || 'Asia/Manila', dueSoonDays: settings ? settings.dueSoonDays : 2 }, email: mailer.mode === 'disabled' ? false : mailer.mode } };
    // A signed-out person following a request link comes back to that request after signing in.
    const back = pathname === '/' ? safeReturnPath(req.url) : null;
    if (pathname === '/' || pathname.endsWith('.html')) redirect(res, back ? `/auth/signin?returnTo=${encodeURIComponent(back)}` : '/auth/signin');
    else { res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('Sign in required'); }
    return null;
  }

  return { handle, gate, store, mailer, cookieName: SESSION, beta: Boolean(beta), engines: { work, beta }, secure, formOrigins: [oidc.origin] };
}

// Adds the signed-in user's display details to index.html. Values are JSON with < escaped, so they cannot end the script.
// accessPolicy is display-only here (it explains who can sign in on the Users screen); the server enforces it.
// With inspection enabled, inspection.js loads before the app so it can switch the app to isolated sample storage.
// workspace-store.js (My workspace, or the beta simulation when chosen) loads before the app, and
// auth-client.js (account header, settings) and users-admin.js (the Admin's Users pages) load after the app, and
// workspace-features.js (notifications, attachments, deadlines) after everything else.
// In the official configuration (no beta simulation, no inspection) the page has no role selector, no sample data, and
// none of the browser-only prototype's labels. nonce: allows the one inline script below under the page's CSP.
function injectSession(html, user, { accessPolicy = 'invite-only', inspection = false, beta = false, deadlines = { timezone: 'Asia/Manila', dueSoonDays: 2 }, email = false, nonce = '' } = {}) {
  const data = JSON.stringify({ id: String(user._id), displayName: user.displayName || user.email, email: user.email, role: user.role, accessPolicy, inspection, beta, deadlines, emailDelivery: email === true ? 'enabled' : email || 'disabled' }).replace(/</g, '\\u003c');
  const before = `<script${nonce ? ` nonce="${nonce}"` : ''}>window.JARC_SESSION=Object.freeze(${data});</script>${inspection ? '<script src="inspection.js"></script>' : ''}<script src="workspace-store.js"></script>`;
  const page = html
    .replace('<span class="live-dot"></span> Local prototype<small>Changes saved in this browser</small>', '<span class="live-dot"></span> My workspace<small>Saved on the server · access from your account</small>')
    .replace('<span class="save"><i></i> Saved locally</span>', '<span class="save"><i></i> Saved</span>')
    .replace('<span class="avatar">AV</span>', '<span class="avatar"></span>');
  const shaped = inspection ? page : page.replace('<script src="sample-data.js"></script>', '');
  const official = inspection || beta ? shaped : shaped.replace(/<label class="demo-role-label">.*?<\/label>/, '');
  return official
    .replace('<script src="timeline-core.js"></script>', `${before}<script src="timeline-core.js"></script>`)
    .replace('</body>', '<script src="auth-client.js"></script><script src="users-admin.js"></script><script src="workspace-features.js"></script></body>');
}

const sessionNonce = () => crypto.randomBytes(16).toString('base64');

module.exports = { contentSecurityPolicy, createAuth, injectSession, sessionNonce };
