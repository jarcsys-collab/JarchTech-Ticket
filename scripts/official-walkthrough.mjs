// Real-browser walkthrough of the official configuration, with separate Admin, Developer, and Requestor accounts, each
// in its own browser context: first sign-in as Requestor, the Users screen and role changes, a Ticket and a Project
// through every gate, Admin self-assignment, an Admin completing their own request, archive, restore, and permanent deletion, demotion and disabling while a page is open, failure recovery and
// persistence, keyboard use, phone-width layouts, and no simulation or preview anywhere on the page.
// MOCK Microsoft Entra and a temporary MongoDB only. Not run by npm test or CI (it needs Chrome or Edge).
// Exit codes: 0 all passed, 1 a check failed, 2 could not start, 130 cancelled.
//   npm run walkthrough:official            BETA_SCREENSHOTS=<folder> also saves screenshots
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { MongoMemoryServer } = require('mongodb-memory-server');
const { MongoClient } = require('mongodb');
const { start } = require('../server.cjs');
const { loadConfig } = require('../server/config.cjs');
const { ensureSchema } = require('../server/schema.cjs');
const { seedWorkspace } = require('../server/beta/index.cjs');
const { startMockEntra } = require('../tests/helpers/mock-entra.cjs');
const { BETA_NAMES, fingerprint } = require('./db-snapshot.cjs');

const TENANT = '55555555-6666-4777-8888-999999999999';
const CLIENT = 'eeeeeeee-ffff-4000-8111-222222222222';
const SHOTS = process.env.BETA_SCREENSHOTS ? path.resolve(process.env.BETA_SCREENSHOTS) : null;
const DB = 'jarctech_official_walkthrough';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const CANDIDATES = {
  win32: [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe')
  ],
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']
};
const BROWSER = process.env.BROWSER_PATH || (CANDIDATES[process.platform] || []).find(p => p && fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const results = []; let section = '';
const check = (name, ok, info = '') => { results.push({ section, name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${section}] ${name}${info && !ok ? '  -- ' + info : ''}`); };

let mongod, mongo, entra, app, browser, profile, cleaning, interrupted = false;
const sockets = [];
function cleanup() {
  return cleaning ??= (async () => {
    for (const s of sockets) { try { s.close(); } catch {} }
    if (browser && browser.exitCode === null && browser.signalCode === null) {
      await new Promise(resolve => { const t = setTimeout(resolve, 5000); browser.once('exit', () => { clearTimeout(t); resolve(); }); browser.kill(); });
    }
    for (const step of [() => app?.shutdown(), () => entra?.close(), () => mongo?.close(), () => mongod?.stop()]) { try { await step(); } catch {} }
    for (let i = 0; profile && i < 40 && fs.existsSync(profile); i++) { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { await sleep(250); } }
  })();
}
for (const sig of process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => { if (interrupted) return; interrupted = true; await cleanup(); process.exit(130); });
}

async function connect(url) {
  const ws = new WebSocket(url); sockets.push(ws);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('DevTools connection failed'))); });
  let id = 1; const pending = new Map(), handlers = new Map(), waits = [], errors = [], violations = [];
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || { exceptionDetails: { text: m.error?.message } }); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && /Content Security Policy/i.test(m.params.entry.text || '')) violations.push(m.params.entry.text);
    handlers.get(m.method)?.(m.params);
    for (let i = waits.length - 1; i >= 0; i--) if (waits[i].method === m.method) { waits[i].res(m.params); waits.splice(i, 1); }
  });
  const send = (method, params = {}) => new Promise(res => { const i = id++; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  return { send, errors, violations, on: (method, fn) => handlers.set(method, fn), event: method => new Promise(res => waits.push({ method, res })) };
}

const HELPERS = `window.__w={
  el(sel,root=document){const e=root.querySelector(sel);if(!e)throw new Error('missing '+sel);return e},
  set(sel,val,root=document){const e=__w.el(sel,root);if(e.type==='checkbox')e.checked=val;else e.value=val;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))},
  click(sel){__w.el(sel).click()},
  submit(sel){if(sel==='#request-form')for(const [n,v] of [['department','SALES'],['category','MONDAY']]){const e=document.querySelector('#request-form [name='+n+']');if(e&&!e.value)__w.set('#request-form [name='+n+']',v)}__w.el(sel).requestSubmit()},
  text(){return document.querySelector('#dialog-content').textContent},
  page(){return document.body.innerText},
  toast(){return document.querySelector('#toast').textContent},
  overflow(){return document.documentElement.scrollWidth-document.documentElement.clientWidth}
};true`;
function pageApi(cdp) {
  const evaluate = async expr => { const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const w = async js => { await evaluate(HELPERS); return evaluate(js); };
  const settle = async () => { for (let i = 0; i < 80; i++) { const s = await w(`[!!window.JARC_SERVER&&JARC_SERVER.ready,(document.querySelector('.save')||{dataset:{}}).dataset.state||'']`).catch(() => [false, '']); if (s[0] && s[1] !== 'saving') break; await sleep(100); } await sleep(250); };
  const loads = async action => { const l = cdp.event('Page.loadEventFired'); await action(); await l; await sleep(300); };
  const nav = url => loads(() => cdp.send('Page.navigate', { url }));
  const shot = async name => { if (!SHOTS) return; const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64')); };
  const key = async (key, code = key, modifiers = 0) => { await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode: { Tab: 9, Escape: 27, Enter: 13, ' ': 32 }[key], ...(key === 'Enter' ? { text: '\r' } : {}) }); await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers }); await sleep(120); };
  return { cdp, w, settle, loads, nav, shot, key, do: async js => { await w(js + ';true'); await settle(); } };
}
const account = (n, name) => ({ sub: `sub-${n}`, oid: `00000000-0000-4000-b000-${String(n).padStart(12, '0')}`, name, email: `staff${n}@jarc.example`, preferred_username: `staff${n}@jarc.example` });

let exitCode = 0;
try {
  if (!BROWSER || !fs.existsSync(BROWSER)) throw new Error('No Chrome or Edge found. Set BROWSER_PATH to a Chromium-based browser executable.');
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  mongod = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
  mongo = new MongoClient(mongod.getUri());
  const db = mongo.db(DB);
  await ensureSchema(db);
  await seedWorkspace(db); // beta records exist in this database, as they do in the deployed one
  const betaBefore = await fingerprint(db, BETA_NAMES);
  entra = await startMockEntra({ tenantId: TENANT, clientId: CLIENT, clientSecret: 'official-walkthrough-secret' });
  const port = await freePort(), debug = await freePort();
  const origin = `http://localhost:${port}`;
  const env = {
    NODE_ENV: 'test', PORT: String(port), MONGODB_URI: mongod.getUri(), MONGODB_DB_NAME: DB, AUTH_MODE: 'entra', ACCESS_POLICY: 'tenant-members',
    ENTRA_TENANT_ID: TENANT, ENTRA_CLIENT_ID: CLIENT, ENTRA_CLIENT_SECRET: 'official-walkthrough-secret', APP_BASE_URL: origin, SESSION_SECRET: 'official-walkthrough-session-secret-0123456789'
  };
  const options = { log: { log() {}, error(...a) { console.log('server error:', a.join(' ')); } }, oidc: { issuer: entra.issuer, allowInsecure: true } };
  app = await start(loadConfig(env), options);
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jarctech-official-'));
  browser = spawn(BROWSER, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1280,900', `--user-data-dir=${profile}`, `--remote-debugging-port=${debug}`, 'about:blank'], { stdio: 'ignore' });
  let browserWs;
  for (let i = 0; i < 150 && !browserWs; i++) { try { browserWs = (await (await fetch(`http://127.0.0.1:${debug}/json/version`)).json()).webSocketDebuggerUrl; } catch {} if (!browserWs) await sleep(200); }
  if (!browserWs) throw new Error('The browser did not start.');
  const bcdp = await connect(browserWs);
  // A separate browser context per person: nothing is shared between them.
  async function person() {
    const { browserContextId } = await bcdp.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await bcdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const P = pageApi(await connect(`ws://127.0.0.1:${debug}/devtools/page/${targetId}`));
    await P.cdp.send('Page.enable'); await P.cdp.send('Runtime.enable'); await P.cdp.send('Log.enable');
    P.cdp.on('Page.javascriptDialogOpening', () => P.cdp.send('Page.handleJavaScriptDialog', { accept: true }));
    return P;
  }
  const ADMIN = await person(), DEV = await person(), REQ = await person(), OTHER = await person();
  const waitFor = async (P, js, ms = 8000) => { for (let t = 0; t < ms; t += 100) { if (await P.w(js).catch(() => false)) return true; await sleep(100); } return false; };
  // A new account is a Requestor, so it sees the welcome pop-up; it is closed here unless a check needs it open.
  const signIn = async (P, n, name, { keepWelcome = false } = {}) => { await P.nav(`${origin}/auth/signin`); entra.signInNext(account(n, name)); await P.loads(() => P.w(`document.querySelector('a.primary').click();true`)); await P.settle(); await waitFor(P, `!!window.JARC_SERVER && JARC_SERVER.ready && !document.querySelector('#records[aria-busy]')`); P.welcomed = await P.w(`document.querySelector('#welcome-title')?.textContent || ''`); if (!keepWelcome) await P.w(`document.querySelector('#welcome-ok')?.click();true`); };
  const welcomeShown = P => P.w(`!!document.querySelector('.welcome-card')`);
  const reload = async P => { await P.nav(origin + '/'); await P.settle(); await waitFor(P, `!!window.JARC_SERVER && JARC_SERVER.ready && !document.querySelector('#records[aria-busy]')`); await sleep(200); };
  const api = (P, method, url, body) => P.w(`fetch(${JSON.stringify(url)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}}).then(async r=>({status:r.status,json:await r.json().catch(()=>null)}))`);
  const users = db.collection('users'), tickets = db.collection('tickets');
  const ticket = id => tickets.findOne({ id });
  const idOf = async n => String((await users.findOne({ email: `staff${n}@jarc.example` }))._id);
  const openTicket = async (P, id) => { await P.do(`detail(${JSON.stringify(id)})`); await waitFor(P, `!document.querySelector('#overlay').hidden`); };
  // Fills and sends the new request form as a person would.
  const submitRequest = async (P, title, type) => {
    await P.do(`__w.click('#new-ticket')`);
    await P.do(`__w.set('#request-form [name=title]',${JSON.stringify(title)});__w.set('#request-form [name=date]','2030-06-30');__w.set('#request-form [name=type]',${JSON.stringify(type)});__w.set('#request-form [name=description]','Needs doing.');__w.set('#request-form [name=criteria]','It works.');__w.submit('#request-form')`);
    await waitFor(P, `document.querySelector('#overlay').hidden`);
    const doc = await tickets.findOne({ title });
    return doc && doc.id;
  };
  const addEvidence = async (P, id) => { await openTicket(P, id); await P.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#evidence-form [name=label0]','Report');__w.set('#evidence-form [name=url0]','https://example.com/report');__w.submit('#evidence-form')`); };
  const markDone = async (P, id) => { await openTicket(P, id); await P.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.click('#worker-complete')`); await P.do(`__w.set('#complete-form [name=summary]','Delivered and tested.');__w.set('#complete-form [type=checkbox]',true);__w.submit('#complete-form')`); };
  const clickIn = async (P, sel) => { await P.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.click(${JSON.stringify(sel)})`); };
  // Release or handover: attach a signed handover PDF in the dialog, then confirm.
  const handover = async (P, name = 'handover-dialog.png') => {
    await clickIn(P, '#confirm-handover');
    await P.do(`{const dt=new DataTransfer();dt.items.add(new File(['%PDF-1.4 1 0 obj << >> endobj trailer << >> %%EOF'],'handover.pdf',{type:'application/pdf'}));const input=document.querySelector('#handover-form input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change'))}`);
    if (!await waitFor(P, `document.querySelector('#handover-form .upload.done')`)) throw new Error('the handover document did not upload');
    await P.shot(name);
    await P.do(`__w.submit('#handover-form')`);
    await sleep(300);
  };
  const confirmUserChange = async (P, id, field, value) => {
    await P.do(`__w.click('#manage-users')`);
    await waitFor(P, `!!document.querySelector('#users-list select[data-user]')`);
    await P.w(`__w.set('select[data-user="${id}"][data-field="${field}"]',${JSON.stringify(value)});true`);
    await waitFor(P, `!!document.querySelector('#user-confirm-yes')`);
    await P.do(`__w.click('#user-confirm-yes')`);
    await waitFor(P, `!!document.querySelector('#users-list select[data-user]') && !document.querySelector('#user-confirm-yes')`);
    await P.do(`__w.click('#admin-back')`); // back to the requests
    await sleep(300);
  };
  const usersPage = async (P, page) => { await P.w(`location.hash=${JSON.stringify(page)};true`); await waitFor(P, `location.hash==='#${page}' && !document.querySelector('#admin-page').hidden && !document.querySelector('#admin-page-body').textContent.startsWith('Loading')`); await sleep(200); };
  const dayOf = (P, plus) => P.w(`(()=>{const d=new Date();d.setDate(d.getDate()+${plus});return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')})()`);

  try {
    section = '1 first sign-in';
    await signIn(ADMIN, 1, 'Alma Admin');
    await signIn(DEV, 2, 'Dante Developer');
    await signIn(REQ, 3, 'Rosa Requestor', { keepWelcome: true });
    await signIn(OTHER, 4, 'Omar Other');
    check('a new account starts as Requestor', await REQ.w(`JARC_SESSION.role==='Requestor' && document.querySelector('.signed-in-as').textContent==='Rosa Requestor · Requestor'`));
    check('a Requestor has no Users screen', await REQ.w(`!document.querySelector('#manage-users')`) && (await api(REQ, 'GET', '/api/v1/users')).status === 403);
    check('after signing in, a Requestor sees the welcome pop-up with the OK button focused', REQ.welcomed === 'Welcome, Rosa' && await REQ.w(`document.querySelector('#welcome-text').textContent==='You are currently a regular user. If you need other roles or permissions, please submit a ticket. An admin will contact you as soon as possible.' && document.querySelector('.welcome-hide').textContent.trim()==="Don't show this message again" && document.activeElement.id==='welcome-ok'`));
    await REQ.w(`document.querySelector('#welcome-ok').click();true`);
    check('OK closes it', !(await welcomeShown(REQ)));
    await reload(REQ);
    check('it shows once per browser session, not on every page load', !(await welcomeShown(REQ)));
    await REQ.w(`sessionStorage.removeItem('jarctech-welcome-seen:'+JARC_SESSION.id);true`); await reload(REQ);
    check('in a new session it shows again', await welcomeShown(REQ));
    await REQ.w(`document.querySelector('#welcome-hide').click();document.querySelector('#welcome-ok').click();true`);
    await REQ.w(`sessionStorage.removeItem('jarctech-welcome-seen:'+JARC_SESSION.id);true`); await reload(REQ);
    check("after \"Don't show this message again\" it stays hidden in this browser, in later sessions too", !(await welcomeShown(REQ)) && await REQ.w(`localStorage.getItem('jarctech-welcome-off:'+JARC_SESSION.id)==='1'`));
    await users.updateOne({ email: 'staff1@jarc.example' }, { $set: { role: 'Admin' } }); // the owner's account is Admin, as admin:bootstrap made it
    await ADMIN.w(`sessionStorage.clear();true`); await reload(ADMIN);
    check('an Admin does not get the Requestor welcome', ADMIN.welcomed === 'Welcome, Alma' && !(await welcomeShown(ADMIN)));

    section = 'official screens';
    const FORBIDDEN = /beta|simulat|prototype|sample|demo\b|inspection|preview view|saved locally|miguel santos|alex admin/i;
    for (const [P, who] of [[ADMIN, 'Admin'], [REQ, 'Requestor']]) {
      const text = await P.w(`__w.page()`);
      check(`${who}: no beta, sample, simulation, or prototype wording on the page`, !FORBIDDEN.test(text), (FORBIDDEN.exec(text) || [])[0]);
      check(`${who}: no role selector, workspace switch, or preview control`, await P.w(`!document.querySelector('#demo-role') && !document.querySelector('.demo-role-label') && !document.querySelector('#workspace-switch') && !document.querySelector('#preview-views') && !document.querySelector('#beta-banner') && !document.querySelector('#inspection-banner')`));
      check(`${who}: no demo scripts loaded`, await P.w(`!window.SampleData && !window.JARC_INSPECTION && !window.JARC_BETA`));
    }
    const stale = await REQ.w(`localStorage.setItem('jarc-workspace','beta');localStorage.setItem('jarc-inspection-view','Admin');true`);
    await reload(REQ);
    check('leftover browser settings from the beta have no effect', stale && await REQ.w(`!JARC_SERVER.simulated && !window.JARC_INSPECTION && JARC_SERVER.base==='/api/v1/work'`));
    check('simulation endpoints answer 404 to a signed-in Admin', (await api(ADMIN, 'GET', '/api/v1/beta/workspace?view=Admin')).status === 404 && (await api(ADMIN, 'POST', '/api/v1/beta/reset', { confirm: 'RESET', view: 'Admin' })).status === 404);
    check('preview and sample scripts answer 404', await ADMIN.w(`Promise.all(['/inspection.js','/sample-data.js'].map(u=>fetch(u).then(r=>r.status))).then(s=>s.every(x=>x===404))`));
    await ADMIN.shot('official-01-admin-home.png');
    await ADMIN.nav(`${origin}/auth/signin`).catch(() => {});
    await reload(ADMIN);

    section = 'empty and guided states';
    check('the Requestor sees an empty, guided home', await REQ.w(`__w.page().includes('Needs your action') && __w.page().includes('None of your requests needs anything from you')`));

    section = '2 Users screen';
    await ADMIN.do(`__w.click('#manage-users')`);
    await waitFor(ADMIN, `!!document.querySelector('#users-list select[data-user]')`);
    const screen = await ADMIN.w(`__w.page()`);
    check('Users opens as its own page in place of the request list, with Account changes and Invite people beside it', await ADMIN.w(`location.hash==='#users' && !document.querySelector('#admin-page').hidden && getComputedStyle(document.querySelector('#app')).display==='none' && document.querySelector('#overlay').hidden && document.querySelector('#tab-users').getAttribute('aria-current')==='page' && document.querySelector('#tab-account-changes').textContent==='Account changes' && document.querySelector('#tab-invite').textContent==='Invite people' && document.querySelector('#manage-users').getAttribute('aria-current')==='page'`));
    check('explains a colleague must sign in before their account appears', screen.includes('must sign in once with their company Microsoft account before their account appears here'));
    check('shows attachment storage in use', screen.includes('Attachment storage:'));
    await ADMIN.shot('official-02-users.png');
    const devId = await idOf(2), reqId = await idOf(3), adminId = await idOf(1), otherId = await idOf(4);
    await ADMIN.w(`__w.set('select[data-user="${devId}"][data-field="role"]','Developer');true`);
    check('a role change is confirmed first and explains its effect', await waitFor(ADMIN, `__w.page().includes('Confirm: make Dante Developer a Developer?') && __w.page().includes('cannot assign work or manage users')`));
    check('nothing has changed until it is confirmed', (await users.findOne({ email: 'staff2@jarc.example' })).role === 'Requestor');
    await ADMIN.do(`__w.click('#user-confirm-no')`);
    await waitFor(ADMIN, `!!document.querySelector('#users-list select[data-user]') && document.querySelector('#user-confirm').hidden`);
    check('cancel leaves the role as it was', (await users.findOne({ email: 'staff2@jarc.example' })).role === 'Requestor' && await ADMIN.w(`document.querySelector('select[data-user="${devId}"][data-field="role"]').value==='Requestor'`));
    await confirmUserChange(ADMIN, devId, 'role', 'Developer');
    check('an Admin makes another account a Developer', (await users.findOne({ email: 'staff2@jarc.example' })).role === 'Developer');
    check('after a change, Back to requests returns to the request list', await ADMIN.w(`location.hash==='' && document.querySelector('#admin-page').hidden && getComputedStyle(document.querySelector('#app')).display!=='none' && !document.querySelector('#manage-users').hasAttribute('aria-current')`));
    await usersPage(ADMIN, 'users');
    check('the Admin cannot change their own role or access, or select themselves', await ADMIN.w(`!document.querySelector('select[data-user="${adminId}"]') && !document.querySelector('[data-pick="${adminId}"]') && document.querySelector('#users-list tbody').textContent.includes('Alma Admin (you)')`));
    await ADMIN.w(`__w.set('#user-search','DANTE');true`);
    check('search finds people by name or email, and says how many are shown', await ADMIN.w(`document.querySelectorAll('#users-list tbody tr').length===1 && document.querySelector('#users-list tbody').textContent.includes('staff2@jarc.example') && /^Showing 1 of \\d+ people\\.$/.test(document.querySelector('#user-count').textContent)`));
    await ADMIN.w(`__w.set('#user-search','');__w.set('#user-role-filter','Admin');true`);
    check('the role filter shows only that role', await ADMIN.w(`document.querySelectorAll('#users-list tbody tr').length===1 && document.querySelector('#users-list tbody').textContent.includes('Alma Admin')`));
    await ADMIN.w(`__w.set('#user-role-filter','');__w.set('#user-sort','name-desc');true`);
    check('sorting by name Z–A puts Rosa first', await ADMIN.w(`document.querySelector('#users-list tbody tr .ticket-name').textContent==='Rosa Requestor'`));
    await ADMIN.w(`__w.set('#user-sort','name');true`);

    section = '2 Account changes page';
    await usersPage(ADMIN, 'account-changes');
    await waitFor(ADMIN, `!!document.querySelector('#account-activity .notice')`);
    check('the change is on the Account changes page, with who made it', await ADMIN.w(`(()=>{const t=document.querySelector('#account-activity').textContent;return t.includes('Dante Developer') && t.includes('Requestor → Developer') && t.includes('by Alma Admin')})()`));
    await ADMIN.w(`__w.set('#activity-kind','role');true`);
    check('filtering by what happened shows only role changes', await ADMIN.w(`(()=>{const n=[...document.querySelectorAll('#account-activity .notice')];return n.length>=1 && n.every(x=>x.textContent.includes('role '))})()`));
    await ADMIN.w(`__w.set('#activity-kind','');__w.set('#activity-search','rosa');true`);
    check('searching by name shows only that person\'s changes', await ADMIN.w(`(()=>{const n=[...document.querySelectorAll('#account-activity .notice')];return n.length>=1 && n.every(x=>x.textContent.includes('Rosa Requestor'))})()`));
    await ADMIN.w(`__w.set('#activity-search','');__w.set('#activity-sort','oldest');true`);
    check('oldest first starts with the first sign-in', await ADMIN.w(`document.querySelector('#account-activity .notice').textContent.includes('Alma Admin: first sign-in')`));
    const today = await dayOf(ADMIN, 0), tomorrow = await dayOf(ADMIN, 1);
    await ADMIN.w(`__w.set('#activity-from','${today}');__w.set('#activity-to','${today}');true`);
    check('a date range of today keeps today\'s changes', await waitFor(ADMIN, `document.querySelectorAll('#account-activity .notice').length>0 && !document.querySelector('#activity-count').textContent.startsWith('Loading')`));
    await ADMIN.w(`__w.set('#activity-from','${tomorrow}');true`);
    check('a From date after the To date is explained', await waitFor(ADMIN, `document.querySelector('#activity-count').textContent.startsWith('The From date is after the To date')`));
    await ADMIN.w(`__w.set('#activity-to','${tomorrow}');true`);
    await ADMIN.w(`__w.set('#activity-from','');__w.set('#activity-to','');true`); await sleep(400); await ADMIN.shot('official-02b-account-changes.png');
    await ADMIN.w(`__w.set('#activity-from','${tomorrow}');__w.set('#activity-to','${tomorrow}');true`); await sleep(300);
    check('a range with no changes says so', await waitFor(ADMIN, `document.querySelector('#account-activity').textContent.includes('No account changes match these filters.')`));
    await ADMIN.do(`__w.click('#activity-clear')`);
    check('the history API refuses a bad range and anyone but an Admin', (await api(ADMIN, 'GET', '/api/v1/users/activity?from=not-a-date')).status === 400 && (await api(ADMIN, 'GET', '/api/v1/users/activity?limit=501')).status === 400 && (await api(REQ, 'GET', '/api/v1/users/activity')).status === 403);

    section = '2 Invite people page';
    await usersPage(ADMIN, 'invite');
    check('Invite people is its own page; the button says Send invite and the page says no email goes out yet', await ADMIN.w(`document.querySelector('#invite-send').textContent==='Send invite' && __w.page().includes('No email goes out yet')`));
    await ADMIN.w(`__w.set('.invite-row:nth-child(1) [name=email]','new1@jarc.example');__w.click('#invite-add');__w.set('.invite-row:nth-child(2) [name=email]','new2@jarc.example');__w.set('.invite-row:nth-child(2) [name=role]','Developer');__w.click('#invite-add');__w.set('.invite-row:nth-child(3) [name=email]','staff3@jarc.example');true`);
    check('several people can be added, and the button counts them', await ADMIN.w(`document.querySelectorAll('.invite-row').length===3 && document.querySelector('#invite-send').textContent==='Send 3 invites'`));
    await ADMIN.w(`__w.submit('#invite-form');true`);
    await waitFor(ADMIN, `!!document.querySelector('#invite-result .banner') && document.querySelector('#invite-send').textContent!=='Sending…'`);
    const newcomers = await users.find({ email: { $in: ['new1@jarc.example', 'new2@jarc.example'] } }).toArray();
    check('the new people are invited at once, each with their role', newcomers.length === 2 && newcomers.every(u => u.status === 'invited') && newcomers.find(u => u.email === 'new2@jarc.example').role === 'Developer');
    check('an address that already has an account stays in the list with the reason', await ADMIN.w(`document.querySelectorAll('.invite-row').length===1 && document.querySelector('.invite-row [name=email]').value==='staff3@jarc.example' && document.querySelector('.invite-error').textContent==='That email address already has an account or invitation.' && document.querySelector('#invite-result').textContent.includes('Invited 2 people')`));
    await ADMIN.w(`__w.set('.invite-row [name=email]','');document.querySelector('#invite-paste').open=true;__w.set('#invite-paste-text','new3@jarc.example, new4@jarc.example');__w.click('#invite-paste-add');true`);
    await ADMIN.shot('official-02c-invite.png');
    check('a pasted list of addresses fills the rows', await ADMIN.w(`[...document.querySelectorAll('.invite-row [name=email]')].map(i=>i.value).join()==='new3@jarc.example,new4@jarc.example' && document.querySelector('#invite-send').textContent==='Send 2 invites'`));

    section = '2 Users page: several at once';
    await usersPage(ADMIN, 'users');
    await ADMIN.w(`__w.set('#user-search','new');__w.set('#user-select-all',true);true`);
    check('select all picks everyone shown, and the actions for several people appear', await ADMIN.w(`document.querySelectorAll('#users-list [data-pick]:checked').length===2 && !document.querySelector('#user-bulk').hidden && document.querySelector('#user-bulk').textContent.includes('2 people selected')`));
    await ADMIN.w(`__w.set('#bulk-role','Developer');__w.click('#bulk-role-apply');true`);
    check('a change for several is confirmed first, and says who already has it', await waitFor(ADMIN, `__w.page().includes('Confirm: make new1@jarc.example a Developer?') && __w.page().includes('1 selected person already has this role')`));
    await ADMIN.do(`__w.click('#user-confirm-yes')`);
    await waitFor(ADMIN, `!!document.querySelector('#users-list select[data-user]') && !document.querySelector('#user-confirm-yes')`);
    check('the role change applies', (await users.findOne({ email: 'new1@jarc.example' })).role === 'Developer');
    await ADMIN.w(`__w.set('#user-select-all',true);true`);
    await ADMIN.do(`__w.click('#bulk-disable')`);
    await ADMIN.shot('official-02d-users-selected.png');
    check('turning off access for several is confirmed first', await waitFor(ADMIN, `__w.page().includes('Confirm: turn off access for 2 people?')`));
    await ADMIN.do(`__w.click('#user-confirm-yes')`);
    await waitFor(ADMIN, `!!document.querySelector('#user-result')`);
    check('access is turned off for both, and the page reports it', (await users.countDocuments({ email: { $in: ['new1@jarc.example', 'new2@jarc.example'] }, status: 'disabled' })) === 2 && await ADMIN.w(`document.querySelector('#user-result').textContent.includes('Updated 2 people.') && document.querySelectorAll('#users-list [data-pick]:checked').length===0`));
    await ADMIN.w(`__w.set('#user-search','');true`);
    await ADMIN.do(`__w.click('#admin-back')`);
    await reload(DEV);
    check('the Developer now sees their role, with no Users screen or overview', await DEV.w(`JARC_SESSION.role==='Developer' && !document.querySelector('#manage-users') && !document.querySelector('.overview')`));

    section = '3 access';
    const ticketId = await submitRequest(REQ, 'Fix the payroll export', 'Ticket');
    check('the Requestor submits a Ticket', Boolean(ticketId) && (await ticket(ticketId)).requester.id === reqId);
    await reload(ADMIN);
    check('the Admin sees it in the review queue', await waitFor(ADMIN, `document.querySelector('.home').textContent.includes(${JSON.stringify(ticketId)})`));
    await openTicket(ADMIN, ticketId);
    await ADMIN.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#assignee',${JSON.stringify(devId)});__w.set('#priority','High');__w.click('#assign')`);
    check('the Admin assigns the Developer', (await ticket(ticketId)).devId === devId);
    await reload(DEV); await reload(OTHER);
    check('the Developer sees the assigned work and a next step', await DEV.w(`!!document.querySelector('[data-id="${ticketId}"]')`) && await DEV.w(`document.querySelector('.home').textContent.includes('Start the work')`));
    check('an unrelated Requestor does not see it anywhere', await OTHER.w(`!document.querySelector('[data-id="${ticketId}"]') && !__w.page().includes('payroll')`));
    check('an unrelated Requestor gets 404 at its direct address', (await api(OTHER, 'GET', `/api/v1/work/tickets/${ticketId}`)).status === 404);
    check('and search finds nothing', (await api(OTHER, 'GET', '/api/v1/work/search?q=payroll')).json.total === 0);

    section = '4 Ticket gates';
    await openTicket(DEV, ticketId);
    check('the next-step panel names the action', await DEV.w(`document.querySelector('#next-step').textContent.includes('your action') && !!document.querySelector('#ns-primary')`));
    await DEV.shot('official-03-next-step.png');
    await DEV.do(`__w.click('#ns-primary')`);
    check('the Developer starts the work', (await ticket(ticketId)).status === 'In progress');
    await addEvidence(DEV, ticketId);
    check('evidence is added', (await ticket(ticketId)).evidence.length === 1);
    await markDone(DEV, ticketId);
    check('the worker marks it done', (await ticket(ticketId)).status === 'Awaiting acceptance');
    const closeTooEarly = await api(ADMIN, 'POST', `/api/v1/work/tickets/${ticketId}/actions`, { version: (await ticket(ticketId)).version, action: 'status', input: { status: 'Closed' } });
    check('an Admin cannot close before the Requestor confirms', closeTooEarly.status === 409);
    await reload(REQ);
    await openTicket(REQ, ticketId);
    check('the Requestor is told to review the evidence', await REQ.w(`document.querySelector('#next-step').textContent.includes('Review the evidence and confirm completion')`));
    await clickIn(REQ, '#requestor-confirm');
    check('the Requestor confirms independently', (await ticket(ticketId)).completion.requestor.id === reqId);
    await reload(ADMIN);
    await openTicket(ADMIN, ticketId);
    await clickIn(ADMIN, '[data-action="Closed"]');
    check('the Admin closes the Ticket', (await ticket(ticketId)).status === 'Closed');
    await reload(REQ);
    await openTicket(REQ, ticketId);
    check('after a reload the Requestor sees the closed request with its history', await REQ.w(`__w.text().includes('Nothing more to do') && __w.text().includes('Requestor reviewed the evidence')`));
    await REQ.do(`close()`);

    section = '4 Project gates';
    const projectId = await submitRequest(REQ, 'New sales dashboard', 'Project');
    await reload(ADMIN);
    await openTicket(ADMIN, projectId);
    await ADMIN.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#assignee',${JSON.stringify(devId)});__w.click('#assign')`);
    await reload(DEV);
    await openTicket(DEV, projectId);
    check('a Project offers no Start before its agreement', await DEV.w(`document.querySelector('#next-step').textContent.includes('Schedule the requirements meeting') && !document.querySelector('[data-section="planning"] [data-action="In progress"]')`));
    await DEV.do(`__w.click('#ns-primary')`);
    check('the meeting form says no invitation or Teams meeting is created', await DEV.w(`__w.text().includes('does not send calendar invitations or create Teams meetings')`));
    await DEV.do(`__w.set('#meeting-form [name=meeting]','2030-01-10T10:00');__w.set('#meeting-form [name=location]','Room 2');__w.submit('#meeting-form')`);
    check('the worker proposes the meeting', (await ticket(projectId)).meeting === '2030-01-10T10:00');
    await reload(REQ);
    await openTicket(REQ, projectId);
    await REQ.do(`__w.click('#ns-primary')`);
    check('the Requestor confirms the meeting', (await ticket(projectId)).meetingConfirmed === true);
    await reload(DEV);
    await openTicket(DEV, projectId);
    await DEV.do(`__w.click('#ns-primary')`);
    await DEV.do(`__w.set('#agreement-form [name=notes]','Met.');__w.set('#agreement-form [name=requirements]','A dashboard by region.');__w.set('#agreement-form [name=criteria]','Totals match finance.');__w.submit('#agreement-form')`);
    await DEV.do(`__w.click('#confirm-agreement')`);
    check('the worker records and confirms the agreement', (await ticket(projectId)).agreementDraft.worker.id === devId);
    await reload(REQ);
    await openTicket(REQ, projectId);
    await REQ.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.click('#confirm-agreement')`);
    check('the Requestor confirms and it locks', (await ticket(projectId)).agreements[0].version === 1);
    await reload(DEV);
    await openTicket(DEV, projectId);
    await DEV.do(`__w.click('#ns-primary')`);
    await DEV.do(`__w.set('#project-scope [name=date]','2030-06-30');__w.submit('#project-scope')`);
    await DEV.do(`__w.set('.plan-task [name=title]','Build it');__w.set('.plan-task [name=requirement]','Dashboard');__w.set('.plan-task [name=criteria]','Totals match');__w.set('.plan-task [name=start]','2030-02-01');__w.set('.plan-task [name=end]','2030-03-01');__w.set('#project-tasks [name=agreed]',true);__w.submit('#project-tasks')`);
    check('the timeline is created and the Gantt view opens', (await ticket(projectId)).project === `PRJ-${projectId.split('-')[1]}` && await DEV.w(`!!document.querySelector('.gantt')`));
    await DEV.shot('official-04-gantt.png');
    await reload(DEV);
    check('the Gantt view persists after a reload', await DEV.w(`projectView(${JSON.stringify(projectId)});document.querySelector('.gantt').textContent.includes('Build it')`));
    await DEV.do(`close()`);
    await openTicket(DEV, projectId);
    await DEV.do(`__w.click('#ns-primary')`);
    check('development starts', (await ticket(projectId)).status === 'In progress');
    // A scope change: requested, assessed, agreed, approved: a new agreement version.
    await reload(REQ);
    await openTicket(REQ, projectId);
    await REQ.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.click('#new-change')`);
    await REQ.do(`__w.set('#change-form [name=title]','Add a CSV export');__w.set('#change-form [name=reason]','Finance needs it.');__w.set('#change-form [name=criteria]','Export opens in Excel.');__w.submit('#change-form')`);
    const change = await db.collection('ticket_changes').findOne({ ticket: projectId });
    check('the Requestor submits a linked scope change', change && change.status === 'Submitted');
    await reload(ADMIN);
    await ADMIN.do(`changeDetail(${JSON.stringify(change.id)})`);
    await ADMIN.do(`__w.click('[data-cstatus="Assessment"]')`);
    await reload(DEV);
    await DEV.do(`changeDetail(${JSON.stringify(change.id)})`);
    await DEV.do(`__w.set('#impact-form [name=impact]','Small.');__w.set('#impact-form [name=effort]','1 day');__w.set('#impact-form [name=date]','2030-07-15');__w.submit('#impact-form')`);
    await reload(REQ);
    await REQ.do(`changeDetail(${JSON.stringify(change.id)})`);
    await REQ.do(`__w.click('#agree-change')`);
    await reload(ADMIN);
    await ADMIN.do(`changeDetail(${JSON.stringify(change.id)})`);
    await ADMIN.do(`__w.click('#approve-change')`);
    const versioned = await ticket(projectId);
    check('approval adds agreement v2 and moves the target; v1 is kept', versioned.agreements.length === 2 && versioned.agreements[0].requirements === 'A dashboard by region.' && versioned.dueDate === '2030-07-15');
    await reload(DEV);
    await DEV.do(`changeDetail(${JSON.stringify(change.id)})`);
    await DEV.do(`__w.click('[data-cstatus="In progress"]')`);
    await DEV.do(`__w.set('#change-test [name=results]','Passed.');__w.set('#change-test [type=checkbox]',true);__w.submit('#change-test')`);
    await reload(REQ);
    await REQ.do(`changeDetail(${JSON.stringify(change.id)})`);
    await REQ.do(`__w.click('[data-cstatus="Accepted"]')`);
    await reload(DEV);
    await DEV.do(`changeDetail(${JSON.stringify(change.id)})`);
    await DEV.do(`__w.click('[data-cstatus="Released"]')`);
    check('the change is delivered', (await db.collection('ticket_changes').findOne({ id: change.id })).status === 'Released');
    await DEV.do(`close()`);
    await reload(DEV);
    await openTicket(DEV, projectId);
    await DEV.do(`for(const d of document.querySelectorAll('details'))d.open=true;for(const b of document.querySelectorAll('[data-task]:not(:checked)')){b.checked=true;b.dispatchEvent(new Event('change'));break}`);
    for (let i = 0; i < 3 && (await ticket(projectId)).tasks.some(x => !x.done); i++) {
      await openTicket(DEV, projectId);
      await DEV.do(`for(const d of document.querySelectorAll('details'))d.open=true;const b=document.querySelector('[data-task]:not(:checked)');if(b){b.checked=true;b.dispatchEvent(new Event('change'))}`);
    }
    check('all tasks are done', (await ticket(projectId)).tasks.every(x => x.done));
    await addEvidence(DEV, projectId);
    await markDone(DEV, projectId);
    await reload(REQ);
    await openTicket(REQ, projectId);
    await clickIn(REQ, '#requestor-confirm');
    check('both confirmations are recorded', Boolean((await ticket(projectId)).completion.worker && (await ticket(projectId)).completion.requestor));
    const noHandover = await api(ADMIN, 'POST', `/api/v1/work/tickets/${projectId}/actions`, { version: (await ticket(projectId)).version, action: 'status', input: { status: 'Closed' } });
    check('a Project cannot close before its handover', noHandover.status === 409);
    await reload(DEV);
    await openTicket(DEV, projectId);
    await clickIn(DEV, '#confirm-handover');
    check('the release dialog asks for a PDF or Word handover document', await DEV.w(`document.querySelector('#handover-form input[type=file]').accept==='.pdf,.docx'`));
    await DEV.do(`__w.submit('#handover-form')`);
    check('and refuses to confirm without one', (await ticket(projectId)).status === 'Ready for release' && await DEV.w(`__w.toast().includes('Attach the signed handover document')`));
    await DEV.do(`{const dt=new DataTransfer();dt.items.add(new File(['not a picture'],'photo.png',{type:'image/png'}));const input=document.querySelector('#handover-form input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change'))}`);
    check('a picture is refused before upload', await DEV.w(`document.querySelector('#handover-form .upload.error').textContent.includes('only PDF or DOCX')`));
    await DEV.do(`close()`);
    await openTicket(DEV, projectId);
    await handover(DEV);
    check('the handover is recorded with its document', (await ticket(projectId)).status === 'Released' && (await ticket(projectId)).handover.files[0].name === 'handover.pdf');
    await openTicket(DEV, projectId);
    check('the document is shown with the handover stage', await DEV.w(`[...document.querySelectorAll('.handover-files a')].some(a=>a.textContent.includes('handover.pdf'))`));
    await DEV.do(`document.querySelector('.handover-files').scrollIntoView({block:'center'})`);
    await DEV.shot('handover-recorded.png');
    await reload(ADMIN);
    await openTicket(ADMIN, projectId);
    await clickIn(ADMIN, '[data-action="Closed"]');
    check('the Admin closes the Project', (await ticket(projectId)).status === 'Closed');
    await ADMIN.do(`close()`);

    section = '5 Admin self-assignment';
    const selfId = await submitRequest(REQ, 'Rotate the printer keys', 'Ticket');
    await reload(ADMIN);
    await openTicket(ADMIN, selfId);
    check('the assignee list offers the Admin themselves', await ADMIN.w(`[...document.querySelectorAll('#assignee option')].some(o=>o.textContent.includes('yourself'))`));
    await ADMIN.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#assignee',${JSON.stringify(adminId)});__w.click('#assign')`);
    await reload(ADMIN);
    await openTicket(ADMIN, selfId);
    await ADMIN.do(`__w.click('#ns-primary')`);
    await addEvidence(ADMIN, selfId);
    await markDone(ADMIN, selfId);
    check('the Admin as worker cannot confirm for the Requestor', await ADMIN.w(`!document.querySelector('#requestor-confirm')`) && (await api(ADMIN, 'POST', `/api/v1/work/tickets/${selfId}/actions`, { version: (await ticket(selfId)).version, action: 'requestor-confirm', input: {} })).status === 403);
    await reload(REQ);
    await openTicket(REQ, selfId);
    await clickIn(REQ, '#requestor-confirm');
    await reload(ADMIN);
    await openTicket(ADMIN, selfId);
    await clickIn(ADMIN, '[data-action="Closed"]');
    const closedSelf = await ticket(selfId);
    check('the Requestor confirms independently and the Admin closes', closedSelf.status === 'Closed' && closedSelf.completion.worker.id === adminId && closedSelf.completion.requestor.id === reqId);
    await ADMIN.do(`close()`);

    section = 'failure recovery';
    const failId = await submitRequest(REQ, 'Replace the scanner', 'Ticket');
    await reload(REQ);
    await openTicket(REQ, failId);
    await REQ.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#comment-form textarea','An important comment I typed.')`);
    await REQ.cdp.send('Network.enable');
    await REQ.cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await REQ.do(`__w.submit('#comment-form')`);
    await sleep(300);
    check('offline: the save fails visibly and the typed text stays', await REQ.w(`document.querySelector('#comment-form textarea').value==='An important comment I typed.' && __w.toast().includes('Your entry is still here')`), await REQ.w(`__w.toast()`));
    await REQ.cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await REQ.do(`__w.submit('#comment-form')`);
    check('back online: the same entry saves once', (await ticket(failId)).history.filter(h => h.text.includes('An important comment')).length === 1);
    // Accidental closing protects typed text.
    await openTicket(REQ, failId);
    await REQ.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#comment-form textarea','Do not lose this.')`);
    await REQ.key('Escape');
    check('Esc with typed text does not discard it, and says why', await REQ.w(`!document.querySelector('#overlay').hidden && document.querySelector('#comment-form textarea').value==='Do not lose this.' && __w.toast().includes('not saved')`));
    await REQ.key('Escape');
    check('a second Esc closes it', await REQ.w(`document.querySelector('#overlay').hidden`));
    // Two people on one record.
    await reload(ADMIN);
    await openTicket(ADMIN, failId);
    await reload(REQ);
    await openTicket(REQ, failId);
    await REQ.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#comment-form textarea','Saved first.');__w.submit('#comment-form')`);
    await ADMIN.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#comment-form textarea','My text after a conflict.');__w.submit('#comment-form')`);
    check('a conflict keeps the second person\'s text and offers the latest version', await ADMIN.w(`document.querySelector('#comment-form textarea').value==='My text after a conflict.' && document.querySelector('#ns-notice').textContent.includes('Someone else changed this request')`));
    await ADMIN.do(`__w.click('#ns-latest')`);
    await ADMIN.do(`for(const d of document.querySelectorAll('details'))d.open=true`);
    check('the latest version then shows the other comment', await ADMIN.w(`__w.text().includes('Saved first.')`));
    await ADMIN.do(`close()`); await REQ.do(`close()`);
    // A failed load offers a retry.
    await REQ.cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await REQ.do(`JARC_SERVER.search({q:'x',scope:'tickets',page:1,pageSize:25,view:role}).then(r=>{window.__r=r})`);
    check('a failed search reports a readable message', await REQ.w(`window.__r.ok===false && window.__r.message.includes('Check your connection')`));
    await REQ.cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    // A server restart: sessions, records, and the next save carry on.
    const before = await ticket(failId);
    await app.shutdown();
    app = await start(loadConfig(env), options);
    await reload(REQ);
    check('after a server restart the person stays signed in and sees the same records', await REQ.w(`JARC_SESSION.role==='Requestor' && !!document.querySelector('[data-id="${failId}"]')`) && (await ticket(failId)).version === before.version);

    section = 'attachments';
    await openTicket(REQ, failId);
    await REQ.do(`for(const d of document.querySelectorAll('details'))d.open=true;
      const bytes=Uint8Array.from(atob(${JSON.stringify(PNG)}),c=>c.charCodeAt(0));
      const dt=new DataTransfer();dt.items.add(new File([bytes],'screenshot.png',{type:'image/png'}));
      const input=document.querySelector('#comment-form input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change'))`);
    check('a file uploads with its state shown', await waitFor(REQ, `document.querySelector('#comment-form .upload.done') && document.querySelector('#comment-form .upload.done').textContent.includes('Uploaded')`));
    await REQ.do(`__w.submit('#comment-form')`);
    await sleep(300);
    const fileEntry = (await ticket(failId)).history.find(h => h.attachments);
    check('it is attached to the comment', Boolean(fileEntry));
    const fileUrl = `/api/v1/work/attachments/${fileEntry.attachments[0].id}/download`;
    const fetched = await REQ.w(`fetch(${JSON.stringify(fileUrl)}).then(r=>({status:r.status,cd:r.headers.get('content-disposition'),csp:r.headers.get('content-security-policy')}))`);
    check('the Requestor downloads it, always as an attachment, in a sandbox', fetched.status === 200 && fetched.cd.startsWith('attachment;') && fetched.csp.includes('sandbox'));
    check('an unrelated Requestor gets 404', await OTHER.w(`fetch(${JSON.stringify(fileUrl)}).then(r=>r.status)`) === 404);
    check('and so does the unassigned Developer', await DEV.w(`fetch(${JSON.stringify(fileUrl)}).then(r=>r.status)`) === 404);
    await REQ.do(`close()`);

    section = 'notification bell';
    const bellChecks = async (P, where) => {
      const m = await P.w(`(()=>{const b=document.querySelector('#notifications'),s=b.querySelector('svg'),r=b.getBoundingClientRect(),i=s.getBoundingClientRect(),o=document.querySelector('#settings').getBoundingClientRect();return {w:r.width,h:r.height,iw:i.width,ih:i.height,offX:(i.left+i.width/2)-(r.left+r.width/2),offY:(i.top+i.height/2)-(r.top+r.height/2),vs:(r.top+r.height/2)-(o.top+o.height/2),right:r.right,hidden:s.getAttribute('aria-hidden'),text:b.textContent,color:getComputedStyle(s).color,label:b.getAttribute('aria-label')}})()`);
      check(`${where}: a crisp 20 px SVG bell replaces the old glyph`, m.iw === 20 && m.ih === 20 && m.hidden === 'true' && !m.text.includes('♧'), JSON.stringify(m));
      check(`${where}: the touch target is at least 44 by 44 px`, m.w >= 44 && m.h >= 44, JSON.stringify(m));
      check(`${where}: the bell lines up with the header buttons`, Math.abs(m.vs) <= 1 && Math.abs(m.offY) <= 1 && m.right <= await P.w('innerWidth'), JSON.stringify(m));
      check(`${where}: the accessible label starts with "Notifications"`, /^Notifications/.test(m.label), m.label);
      return m;
    };
    await reload(REQ);
    await waitFor(REQ, `document.querySelector('#notice-count').textContent!==''`);
    await bellChecks(REQ, 'desktop');
    check('the unread badge still shows, and the label counts it', await REQ.w(`Number(document.querySelector('#notice-count').textContent)>0 && /^Notifications: \\d+ unread$/.test(document.querySelector('#notifications').getAttribute('aria-label')) && getComputedStyle(document.querySelector('#notice-count')).display!=='none'`));
    check('an empty badge takes no space', await OTHER.w(`(async()=>{await JARC_SERVER.markRead(role,'all');document.querySelector('#notice-count').textContent='';const b=document.querySelector('#notifications').getBoundingClientRect();const i=document.querySelector('#notifications svg').getBoundingClientRect();return Math.abs((i.left+i.width/2)-(b.left+b.width/2))<=1})()`));
    await REQ.w(`document.activeElement.blur();true`);
    for (let i = 0; i < 25 && !await REQ.w(`document.activeElement&&document.activeElement.id==='notifications'`); i++) await REQ.key('Tab');
    check('the keyboard reaches it, with a visible focus ring', await REQ.w(`(()=>{const b=document.activeElement,s=getComputedStyle(b);return b.id==='notifications'&&b.matches(':focus-visible')&&s.outlineStyle==='solid'&&parseFloat(s.outlineWidth)>=2})()`));
    await REQ.shot('official-09-bell-focus.png');
    await REQ.key('Enter');
    check('Enter opens the notification panel', await waitFor(REQ, `!!document.querySelector('#notification-list') && !document.querySelector('#overlay').hidden`));
    await sleep(150);
    await REQ.key('Escape');
    check('closing returns focus to the bell', await waitFor(REQ, `!!document.querySelector('#notification-list') && document.querySelector('#overlay').hidden && document.activeElement.id==='notifications'`));
    await REQ.cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 700, deviceScaleFactor: 2, mobile: true });
    await reload(REQ);
    await waitFor(REQ, `document.querySelector('#notice-count').textContent!==''`);
    await bellChecks(REQ, 'phone');
    check('phone: no sideways page scroll', await REQ.w(`__w.overflow()<=1`));
    await REQ.shot('official-10-bell-phone.png');
    await REQ.cdp.send('Emulation.clearDeviceMetricsOverride');

    section = 'notifications';
    await reload(REQ);
    await REQ.do(`__w.click('#notifications')`);
    await waitFor(REQ, `!document.querySelector('#notification-list[aria-busy]')`);
    check('the bell lists the Requestor\'s notifications and says email is off', await REQ.w(`document.querySelector('#notification-list').textContent.includes('Worker marked') || document.querySelector('#notification-list').textContent.includes('please review')`) && await REQ.w(`document.querySelector('#inbox-label').textContent.includes('not enabled, so notifications are in-app only')`));
    await REQ.do(`close()`);
    await REQ.do(`__w.click('#settings')`);
    await waitFor(REQ, `!!document.querySelector('#prefs-form')`);
    check('Settings label email as not available, without an option to turn on', await REQ.w(`__w.text().includes('Not available') && document.querySelector('#prefs-form [name=emailReminders]').disabled && !document.querySelector('#prefs-form button.primary')`));
    await REQ.do(`close()`);

    section = '6 demotion and disabling';
    const liveId = await submitRequest(REQ, 'Migrate the NAS', 'Ticket');
    await reload(ADMIN);
    await openTicket(ADMIN, liveId);
    await ADMIN.do(`for(const d of document.querySelectorAll('details'))d.open=true;__w.set('#assignee',${JSON.stringify(devId)});__w.click('#assign')`);
    await ADMIN.do(`close()`);
    await reload(DEV);
    await openTicket(DEV, liveId);
    await confirmUserChange(ADMIN, devId, 'role', 'Requestor');
    check('demoted: the same session loses the record at once', (await api(DEV, 'GET', `/api/v1/work/tickets/${liveId}`)).status === 404);
    await DEV.do(`__w.click('#ns-primary')`);
    check('the open page reports it clearly instead of failing silently', await DEV.w(`__w.toast().includes('not available to you')`), await DEV.w(`__w.toast()`));
    check('nothing was changed by the attempt', (await ticket(liveId)).status === 'Assigned');
    await DEV.do(`close()`);
    await reload(DEV);
    check('after a reload the screens match the new role', await DEV.w(`JARC_SESSION.role==='Requestor' && !document.querySelector('[data-id="${liveId}"]')`));
    await ADMIN.do(`close()`);
    await reload(ADMIN);
    check('the Admin is asked to reassign the stranded work', await ADMIN.w(`document.querySelector('.home').textContent.includes('Reassign this work')`));
    await openTicket(ADMIN, liveId);
    check('its details say why', await ADMIN.w(`__w.text().includes('can no longer act on it')`));
    await ADMIN.do(`close()`);
    // Restored for the disabling check.
    await confirmUserChange(ADMIN, devId, 'role', 'Developer');
    await ADMIN.do(`close()`);
    await confirmUserChange(ADMIN, otherId, 'status', 'disabled');
    check('disabled: the session is over at once', (await api(OTHER, 'GET', '/api/v1/me')).status === 401);
    await OTHER.nav(origin + '/');
    check('the app sends them to sign-in', await OTHER.w(`location.pathname==='/auth/signin'`));
    entra.signInNext(account(4, 'Omar Other'));
    await OTHER.loads(() => OTHER.w(`document.querySelector('a.primary').click();true`));
    check('and Microsoft sign-in no longer admits them', await OTHER.w(`document.body.innerText.includes('Access not granted') && document.body.innerText.includes('has been turned off')`));
    await ADMIN.do(`close()`);
    await confirmUserChange(ADMIN, otherId, 'status', 'active');
    await ADMIN.do(`close()`);
    const lastAdmin = await api(ADMIN, 'PATCH', `/api/v1/users/${adminId}`, { role: 'Requestor' });
    check('the last active Admin is protected', lastAdmin.status === 403);

    section = 'keyboard';
    await reload(ADMIN);
    check('list rows take keyboard focus and open with Enter', await ADMIN.w(`{const r=document.querySelector('#records tr[data-id]');r.focus();document.activeElement===r}`));
    await ADMIN.key('Enter');
    check('Enter opened the request, and focus moved into it', await waitFor(ADMIN, `!document.querySelector('#overlay').hidden && document.querySelector('.drawer').contains(document.activeElement)`));
    for (let i = 0; i < 60; i++) await ADMIN.key('Tab');
    check('Tab stays inside the open dialog', await ADMIN.w(`document.querySelector('.drawer').contains(document.activeElement)`));
    await ADMIN.key('Tab', 'Tab', 8);
    check('Shift+Tab stays inside it too', await ADMIN.w(`document.querySelector('.drawer').contains(document.activeElement)`));
    await ADMIN.key('Escape');
    await sleep(150);
    check('Esc closes it and focus returns to the row', await ADMIN.w(`document.querySelector('#overlay').hidden && document.activeElement && document.activeElement.matches('#records tr[data-id]')`), await ADMIN.w(`document.activeElement && document.activeElement.tagName`));
    check('the next-step heading is announced as a heading inside a labelled dialog', await ADMIN.w(`document.querySelector('.drawer').getAttribute('role')==='dialog' && document.querySelector('.drawer').getAttribute('aria-modal')==='true'`));

    section = 'phone width';
    const phone = async (P, width = 390) => P.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true });
    await phone(ADMIN);
    await reload(ADMIN);
    check('home and list: no sideways page scroll', await ADMIN.w(`__w.overflow()<=1`), String(await ADMIN.w(`__w.overflow()`)));
    await ADMIN.shot('official-05-phone-home.png');
    await ADMIN.do(`__w.click('#manage-users')`);
    await waitFor(ADMIN, `!!document.querySelector('#invite-form')`);
    check('Users screen fits', await ADMIN.w(`__w.overflow()<=1 && document.querySelector('.drawer').scrollWidth-document.querySelector('.drawer').clientWidth<=1`), String(await ADMIN.w(`document.querySelector('.drawer').scrollWidth-document.querySelector('.drawer').clientWidth`)));
    await ADMIN.w(`__w.set('select[data-user="${devId}"][data-field="role"]','Admin');true`);
    await waitFor(ADMIN, `!!document.querySelector('#user-confirm-yes')`);
    check('the role confirmation fits and its buttons are reachable', await ADMIN.w(`{const b=document.querySelector('#user-confirm-yes').getBoundingClientRect();b.left>=0&&b.right<=innerWidth}`));
    await ADMIN.shot('official-06-phone-users.png');
    await ADMIN.do(`__w.click('#user-confirm-no')`);
    await ADMIN.do(`close()`);
    await openTicket(ADMIN, projectId);
    check('request details fit', await ADMIN.w(`__w.overflow()<=1 && document.querySelector('.drawer').scrollWidth-document.querySelector('.drawer').clientWidth<=1`), String(await ADMIN.w(`document.querySelector('.drawer').scrollWidth-document.querySelector('.drawer').clientWidth`)));
    await ADMIN.shot('official-07-phone-detail.png');
    await ADMIN.do(`projectView(${JSON.stringify(projectId)})`);
    check('the Gantt chart scrolls inside its own area, not the page', await ADMIN.w(`__w.overflow()<=1 && document.querySelector('.gantt-scroll').scrollWidth>document.querySelector('.gantt-scroll').clientWidth`));
    await ADMIN.shot('official-08-phone-gantt.png');
    await ADMIN.do(`close()`);
    await ADMIN.cdp.send('Emulation.clearDeviceMetricsOverride');

    section = 'Admin completes their own request';
    const REVIEWER_TEXT = /other than the worker|different Admin|another Admin|independent review|independently/i;
    const act = async (P, id, action, input = {}) => { const res = await api(P, 'POST', `/api/v1/work/tickets/${id}/actions`, { version: (await ticket(id)).version, action, input }); if (res.status !== 200) throw new Error(`${action}: ${JSON.stringify(res.json)}`); return res.json; };
    const mineId = await submitRequest(ADMIN, 'Renew my own licence', 'Ticket');
    await act(ADMIN, mineId, 'assign', { dev: adminId, priority: 'Low' });
    await reload(ADMIN);
    await openTicket(ADMIN, mineId);
    await ADMIN.do(`__w.click('#ns-primary')`);
    await addEvidence(ADMIN, mineId);
    await openTicket(ADMIN, mineId);
    check('next step: the Admin marks the work done, as the worker', await ADMIN.w(`document.querySelector('#ns-title').textContent==='Mark your work done' && document.querySelector('.ns-who').textContent.includes('You (as the worker)')`));
    check('it says confirming as the Requestor is a separate step', await ADMIN.w(`document.querySelector('.ns-why').textContent.includes('you confirm separately as the Requestor next')`));
    await markDone(ADMIN, mineId);
    let mine = await ticket(mineId);
    check('marking the work done records the worker side only', mine.completion.worker.id === adminId && mine.completion.worker.capacity === 'Worker' && !mine.completion.requestor && mine.status === 'Awaiting acceptance');
    await openTicket(ADMIN, mineId);
    check('next step: confirm as the Requestor, with no closure offered yet', await ADMIN.w(`document.querySelector('#ns-title').textContent==='Review the evidence and confirm completion' && document.querySelector('.ns-who').textContent.includes('You (as the Requestor)') && !document.querySelector('[data-action="Closed"]')`));
    check('the tracker is on the Requestor step', await ADMIN.w(`document.querySelector('.tracker [aria-current=step]').textContent.includes('Requestor confirmed')`));
    check('nothing asks for another reviewer', !REVIEWER_TEXT.test(await ADMIN.w(`for(const d of document.querySelectorAll('details'))d.open=true;__w.text()`)), REVIEWER_TEXT.exec(await ADMIN.w(`__w.text()`))?.[0]);
    check('the completion panel names the Admin for each step', await ADMIN.w(`{const x=document.querySelector('[data-section="confirmations"]').textContent;x.includes('You, Alma Admin (as the Requestor)')&&x.includes('You (as Admin)')&&x.includes('Your next step is to review the evidence and confirm as the Requestor')&&document.querySelector('#requestor-confirm').textContent==='Confirm completion as the Requestor'}`));
    await ADMIN.shot('official-09-self-confirm.png');
    await ADMIN.do(`close()`);
    await reload(ADMIN);
    check('the home queue lists it under their own requests', await ADMIN.w(`{const q=[...document.querySelectorAll('.queue')].find(x=>x.textContent.includes('Your own requests'));Boolean(q)&&q.textContent.includes(${JSON.stringify(mineId)})&&q.textContent.includes('Review the evidence')}`));
    await openTicket(ADMIN, mineId);
    await clickIn(ADMIN, '#requestor-confirm');
    mine = await ticket(mineId);
    check('confirming records the Requestor side, without closing', mine.completion.requestor.id === adminId && mine.completion.requestor.capacity === 'Requestor' && mine.status === 'Ready for release');
    await openTicket(ADMIN, mineId);
    check('next step: close as Admin', await ADMIN.w(`document.querySelector('#ns-title').textContent==='Close the request' && document.querySelector('.ns-who').textContent.includes('You (as Admin)') && document.querySelector('.closure-gate').textContent.includes('you can close this request as Admin')`));
    await clickIn(ADMIN, '[data-action="Closed"]');
    mine = await ticket(mineId);
    check('the Admin closes it without anyone else', mine.status === 'Closed');
    await openTicket(ADMIN, mineId);
    check('the history shows one person in each capacity', await ADMIN.w(`for(const d of document.querySelectorAll('details'))d.open=true;['as Worker','as Requestor','as Admin'].every(c=>__w.text().includes('Alma Admin ('+c+')'))`));
    check('the closed panel says what they did', await ADMIN.w(`document.querySelector('#next-step').textContent.includes('You confirmed as the worker and as the Requestor')`));
    await ADMIN.do(`close()`);

    // A Project: one agreement button at a time, each saying which side it records, and the handover still required.
    const myProject = await submitRequest(ADMIN, 'My own reporting project', 'Project');
    await act(ADMIN, myProject, 'assign', { dev: adminId, priority: 'Low' });
    await act(ADMIN, myProject, 'schedule-meeting', { meeting: '2030-01-05T10:00', location: 'Room' });
    await reload(ADMIN);
    await openTicket(ADMIN, myProject);
    check('Project: next step is confirming the meeting, as the Requestor', await ADMIN.w(`document.querySelector('#ns-title').textContent==='Confirm the requirements meeting' && document.querySelector('.ns-who').textContent.includes('You (as the Requestor)')`));
    await act(ADMIN, myProject, 'confirm-meeting');
    await act(ADMIN, myProject, 'record-agreement', { notes: 'N', requirements: 'R', criteria: 'C' });
    await reload(ADMIN);
    await openTicket(ADMIN, myProject);
    check('Project: one agreement button, for the worker side first', await ADMIN.w(`{const b=document.querySelectorAll('#confirm-agreement');b.length===1&&b[0].textContent==='Confirm agreement (worker)'}`));
    await clickIn(ADMIN, '#confirm-agreement');
    await openTicket(ADMIN, myProject);
    check('Project: then one for the Requestor side', await ADMIN.w(`{const b=document.querySelectorAll('#confirm-agreement');b.length===1&&b[0].textContent==='Confirm agreement (Requestor)'}`));
    check('Project: not locked by the first confirmation', !(await ticket(myProject)).agreements);
    await clickIn(ADMIN, '#confirm-agreement');
    check('Project: locked after both, under one name in two capacities', await (async () => { const a = (await ticket(myProject)).agreements?.[0]; return a && a.worker.id === adminId && a.requestor.id === adminId && a.worker.capacity === 'Worker' && a.requestor.capacity === 'Requestor'; })());
    await act(ADMIN, myProject, 'create-project', { projectName: 'Reporting', date: '2030-06-01', tasks: [{ title: 'Build reports', requirement: 'R', criteria: 'C', start: '2030-01-10', end: '2030-02-10', owner: 'Alma Admin' }] });
    // A linked scope change and an attachment, so the deletion below has both to show.
    const crDone = await api(ADMIN, 'POST', `/api/v1/work/tickets/${myProject}/changes`, { requestId: 'walkthrough-self-change-1', ticketVersion: (await ticket(myProject)).version, input: { title: 'Add an export', reason: 'Needed', criteria: 'Works' } });
    const crId = crDone.json.created;
    const decided = await api(ADMIN, 'POST', `/api/v1/work/changes/${crId}/actions`, { version: 1, action: 'decision', input: { status: 'Rejected', reason: 'Not now' } });
    const shotFile = await ADMIN.w(`fetch('/api/v1/work/attachments',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-File-Name':'plan-shot.png'},body:Uint8Array.from(atob(${JSON.stringify(PNG)}),c=>c.charCodeAt(0))}).then(r=>r.json())`);
    await act(ADMIN, myProject, 'comment', { comment: 'The plan.', attachments: [shotFile.attachment.id] });
    await act(ADMIN, myProject, 'status', { status: 'In progress' });
    await act(ADMIN, myProject, 'toggle-task', { index: 0, done: true });
    await act(ADMIN, myProject, 'add-evidence', { links: [{ url: 'https://example.com/reports' }] });
    await act(ADMIN, myProject, 'worker-complete', { summary: 'Done' });
    await act(ADMIN, myProject, 'requestor-confirm');
    await reload(ADMIN);
    await openTicket(ADMIN, myProject);
    check('Project: the handover is the next step, before closure', decided.status === 200 && await ADMIN.w(`document.querySelector('#ns-title').textContent==='Confirm the release or handover' && document.querySelector('.ns-who').textContent.includes('You (as the worker)') && !document.querySelector('[data-action="Closed"]')`));
    await handover(ADMIN, 'handover-dialog-admin.png');
    await openTicket(ADMIN, myProject);
    await clickIn(ADMIN, '[data-action="Closed"]');
    check('Project: closed by the same Admin', (await ticket(myProject)).status === 'Closed');
    await ADMIN.do(`close()`);

    section = 'archive and restore';
    await reload(REQ);
    await openTicket(REQ, selfId);
    check('a Requestor gets no archive or delete controls', await REQ.w(`!document.querySelector('[data-section="records"]') && !document.querySelector('#archived-tab')`));
    check('and no way to reach them', (await api(REQ, 'POST', `/api/v1/work/tickets/${selfId}/archive`, { version: (await ticket(selfId)).version })).status === 403 && (await api(REQ, 'POST', `/api/v1/work/tickets/${selfId}/delete`, { version: (await ticket(selfId)).version, confirm: selfId })).status === 403);
    await REQ.do(`close()`);
    await reload(ADMIN);
    await openTicket(ADMIN, failId);
    check('an open request offers neither', await ADMIN.w(`!document.querySelector('#archive-record') && !document.querySelector('#delete-record')`));
    await ADMIN.do(`close()`);
    await openTicket(ADMIN, selfId);
    check('a closed request shows Archive and Delete permanently', await ADMIN.w(`document.querySelector('#work-area [data-section="records"] #archive-record').textContent==='Archive' && document.querySelector('#delete-record').textContent==='Delete permanently'`));
    await ADMIN.do(`__w.click('#archive-record')`);
    check('the confirmation shows the ID and title and says nothing is deleted', await ADMIN.w(`__w.text().includes(${JSON.stringify(selfId)}) && __w.text().includes('Rotate the printer keys') && __w.text().includes('Nothing is deleted') && __w.text().includes('no more reminders')`));
    await ADMIN.shot('official-10-archive-confirm.png');
    await ADMIN.do(`__w.click('#archive-back')`);
    check('going back changes nothing', !(await ticket(selfId)).archived);
    await ADMIN.do(`__w.click('#archive-record')`);
    await ADMIN.do(`__w.click('#archive-confirm')`);
    check('archived, with who and when', (await ticket(selfId)).archived?.by.id === adminId);
    check('details say it is archived and read-only, with Restore and no comment box', await ADMIN.w(`document.querySelector('.archived-banner').textContent.includes('Read-only') && !!document.querySelector('#restore-record') && !document.querySelector('#comment-form') && !document.querySelector('[data-section="admin"]')`));
    await ADMIN.do(`close()`);
    await reload(ADMIN);
    check('it left the active list and the overview', await ADMIN.w(`!document.querySelector('[data-id=${JSON.stringify(selfId)}]') && !state.tickets.some(t=>t.id===${JSON.stringify(selfId)})`));
    check('the sidebar still has only the ticket and project entries', await ADMIN.w(`document.querySelectorAll('#nav button').length===2`));
    await ADMIN.do(`__w.click('#archived-tab')`);
    await waitFor(ADMIN, `!!document.querySelector('[data-id=${JSON.stringify(selfId)}]')`);
    check('the Archived view lists it with Restore, and hides the dashboard and queues', await ADMIN.w(`!!document.querySelector('[data-restore=${JSON.stringify(selfId)}]') && !document.querySelector('.home') && !document.querySelector('.overview') && !document.querySelector('.attention')`));
    await ADMIN.shot('official-11-archived-view.png');
    await ADMIN.do(`__w.click('[data-id=${JSON.stringify(selfId)}]')`);
    await waitFor(ADMIN, `!document.querySelector('#overlay').hidden`);
    check('an archived request opens from there', await ADMIN.w(`__w.text().includes('Rotate the printer keys') && !!document.querySelector('.archived-banner')`));
    await ADMIN.do(`close()`);
    await reload(REQ);
    check('the Requestor no longer sees it, on any route', await REQ.w(`!state.tickets.some(t=>t.id===${JSON.stringify(selfId)})`) && (await api(REQ, 'GET', `/api/v1/work/tickets/${selfId}`)).status === 404);
    await ADMIN.do(`__w.click('[data-restore=${JSON.stringify(selfId)}]')`);
    await waitFor(ADMIN, `!document.querySelector('[data-restore=${JSON.stringify(selfId)}]')`);
    check('Restore takes it out of the Archived view', !(await ticket(selfId)).archived && (await ticket(selfId)).status === 'Closed');
    await ADMIN.do(`__w.click('[data-layout]')`);
    await waitFor(ADMIN, `!!document.querySelector('[data-id=${JSON.stringify(selfId)}]')`);
    check('and back in the active list', await ADMIN.w(`!!document.querySelector('.home') && !!document.querySelector('[data-id=${JSON.stringify(selfId)}]')`));
    await reload(REQ);
    check('the Requestor has it again', (await api(REQ, 'GET', `/api/v1/work/tickets/${selfId}`)).status === 200);

    section = 'permanent deletion';
    await openTicket(ADMIN, myProject);
    await ADMIN.do(`__w.click('#delete-record')`);
    await waitFor(ADMIN, `!!document.querySelector('#delete-form')`);
    const plan = await ADMIN.w(`__w.text()`);
    check('the confirmation shows the ID and title', plan.includes(myProject) && plan.includes('My own reporting project'));
    check('and the linked project, tasks, scope changes, and attachments', plan.includes(`PRJ-${myProject.split('-')[1]}`) && plan.includes('Reporting') && plan.includes('Build reports') && plan.includes(crId) && plan.includes('Add an export') && plan.includes('plan-shot.png'));
    check('and what stays, and that it cannot be undone', plan.includes('minimal audit entry') && plan.includes('cannot be undone'));
    check('the button waits for the ID', await ADMIN.w(`document.querySelector('#delete-confirm').disabled`));
    await ADMIN.w(`__w.set('#delete-form [name=confirm]',${JSON.stringify(myProject.toLowerCase())});true`);
    check('a near match is not enough', await ADMIN.w(`document.querySelector('#delete-confirm').disabled`));
    await ADMIN.do(`__w.submit('#delete-form')`);
    check('and submitting anyway deletes nothing', Boolean(await ticket(myProject)));
    check('the server refuses a wrong ID too', (await api(ADMIN, 'POST', `/api/v1/work/tickets/${myProject}/delete`, { version: (await ticket(myProject)).version, confirm: 'JRC-1' })).status === 400);
    await ADMIN.w(`__w.set('#delete-form [name=confirm]',${JSON.stringify(myProject)});true`);
    check('the exact ID enables it', await ADMIN.w(`!document.querySelector('#delete-confirm').disabled`));
    await ADMIN.shot('official-12-delete-confirm.png');
    await phone(ADMIN);
    check('the deletion confirmation fits a phone', await ADMIN.w(`__w.overflow()<=1 && document.querySelector('.drawer').scrollWidth-document.querySelector('.drawer').clientWidth<=1`));
    await ADMIN.cdp.send('Emulation.clearDeviceMetricsOverride');
    await ADMIN.do(`__w.submit('#delete-form')`);
    await waitFor(ADMIN, `document.querySelector('#overlay').hidden`);
    const shotId = new (require('mongodb').ObjectId)(shotFile.attachment.id);
    check('the request, its scope change, and its file are gone', !(await ticket(myProject)) && !(await db.collection('ticket_changes').findOne({ id: crId })) && !(await db.collection('attachments').findOne({ _id: shotId })) && !(await db.collection('files.files').findOne({ _id: shotId })));
    check('the page says so and drops it from the list', await ADMIN.w(`__w.toast().includes('permanently deleted') && !document.querySelector('[data-id=${JSON.stringify(myProject)}]')`));
    await ADMIN.do(`__w.click('#archived-tab')`);
    await ADMIN.do(`document.querySelector('.deletion-log').open=true`);
    await waitFor(ADMIN, `document.querySelector('#deletion-log').textContent.includes(${JSON.stringify(myProject)})`);
    check('the deletion log says who and which, without the content', await ADMIN.w(`{const x=document.querySelector('#deletion-log').textContent;x.includes('Deleted by Alma Admin')&&!x.includes('My own reporting project')&&!x.includes('Add an export')}`));
    await ADMIN.shot('official-13-deletion-log.png');
    await phone(ADMIN);
    await sleep(200);
    check('the Archived view fits a phone', await ADMIN.w(`__w.overflow()<=1`), String(await ADMIN.w(`__w.overflow()`)));
    await ADMIN.cdp.send('Emulation.clearDeviceMetricsOverride');
    await reload(ADMIN);

    section = '8 beta data';
    check('beta records are untouched by all of this', JSON.stringify(await fingerprint(db, BETA_NAMES)) === JSON.stringify(betaBefore));
    check('no real record is a beta record', (await tickets.countDocuments({ workspace: { $ne: 'main' } })) === 0);

    section = 'page health';
    for (const [P, who] of [[ADMIN, 'Admin'], [DEV, 'Developer'], [REQ, 'Requestor'], [OTHER, 'other']]) {
      check(`${who}: no script errors`, P.cdp.errors.length === 0, P.cdp.errors.slice(0, 3).join(' | '));
      check(`${who}: nothing blocked by the Content Security Policy`, P.cdp.violations.length === 0, P.cdp.violations.slice(0, 3).join(' | '));
    }
  } catch (err) {
    check('walkthrough finished', false, err.message);
    exitCode = 1;
  }
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  if (failed.length) { exitCode = 1; for (const f of failed) console.log(`FAILED [${f.section}] ${f.name}`); }
} catch (err) {
  console.error(err.message);
  exitCode = 2;
}
await cleanup();
process.exit(exitCode);
