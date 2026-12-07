// The Requestor editing their own request until it is assigned, and deleting it until an Admin has reviewed it,
// enforced on the server. Mock Entra and a temporary MongoDB only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { MongoClient, ObjectId } = require('mongodb');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { start } = require('../server.cjs');
const { loadConfig } = require('../server/config.cjs');
const { ensureSchema } = require('../server/schema.cjs');
const WorkflowCore = require('../public/workflow-core.js');
const { startMockEntra } = require('./helpers/mock-entra.cjs');

const TENANT = '77777777-8888-4999-aaaa-cccccccccccc';
const CLIENT = '11111111-2222-4333-8444-666666666666';
const SECRET = 'request-edit-mock-secret';
const DB = 'jarctech_request_edit_test';
const W = '/api/v1/work';
const FUTURE = '2030-06-01';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const quiet = { log() {}, error() {} };
let mongod, mongo, db, entra, port, origin, app;
let ADMIN, DEV, REQ, OTHER; // cookies
let adminId, devId, reqId;
let rid = 0;

const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
async function call(p, { method = 'GET', cookie, body, headers = {} } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, { method, redirect: 'manual', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch {}
  return { status: res.status, json, setCookies: res.headers.getSetCookie(), location: res.headers.get('location') };
}
const post = (p, cookie, body = {}) => call(p, { method: 'POST', cookie, body, headers: { Origin: origin } });
const person = n => ({ sub: `sub-${n}`, oid: `00000000-0000-4000-b000-${String(n).padStart(12, '0')}`, name: `Person ${n}`, email: `person${n}@jarc.example`, preferred_username: `person${n}@jarc.example` });
async function signIn(n) {
  const login = await call('/auth/login');
  const flow = login.setCookies.find(c => c.startsWith('jt_auth=')).split(';')[0];
  const back = new URL(entra.authorize(login.location, person(n)));
  const res = await call(back.pathname + back.search, { cookie: flow });
  return res.setCookies.find(c => c.startsWith('jt_session=')).split(';')[0];
}
const users = () => db.collection('users');
const idOf = async n => String((await users().findOne({ email: `person${n}@jarc.example` }))._id);
const setUser = (id, fields) => users().updateOne({ _id: new ObjectId(id) }, { $set: fields });

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
  mongo = new MongoClient(mongod.getUri());
  db = mongo.db(DB);
  await ensureSchema(db);
  entra = await startMockEntra({ tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET });
  port = await freePort();
  origin = `http://localhost:${port}`;
  app = await start(loadConfig({
    NODE_ENV: 'test', PORT: String(port), MONGODB_URI: mongod.getUri(), MONGODB_DB_NAME: DB, AUTH_MODE: 'entra', ACCESS_POLICY: 'tenant-members',
    ENTRA_TENANT_ID: TENANT, ENTRA_CLIENT_ID: CLIENT, ENTRA_CLIENT_SECRET: SECRET, APP_BASE_URL: origin, SESSION_SECRET: 'request-edit-session-secret-0123456789abcdefg'
  }), { log: quiet, oidc: { issuer: entra.issuer, allowInsecure: true }, scheduler: false });
  ADMIN = await signIn(1); DEV = await signIn(2); REQ = await signIn(3); OTHER = await signIn(4);
  [adminId, devId, reqId] = await Promise.all([1, 2, 3].map(idOf));
  await setUser(adminId, { role: 'Admin' }); await setUser(devId, { role: 'Developer' });
});
after(async () => { await app?.shutdown(); await entra?.close(); await mongo?.close(); await mongod?.stop(); });

const stored = id => db.collection('tickets').findOne({ workspace: 'main', id });
const details = (cookie, id) => call(`${W}/tickets/${id}`, { cookie });
const REQUEST = { title: 'Original summary', type: 'Ticket', department: 'FINANCE', date: FUTURE, category: 'EXCEL', description: 'Original description', criteria: 'Original criteria' };
const newRequest = async (cookie = REQ, overrides = {}) => {
  const res = await post(`${W}/tickets`, cookie, { requestId: `edit-${++rid}-${Date.now()}`, input: { ...REQUEST, ...overrides } });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return res.json.created;
};
const act = async (cookie, id, action, input = {}) => post(`${W}/tickets/${id}/actions`, cookie, { version: (await stored(id)).version, action, input });
const edit = (cookie, id, changes) => act(cookie, id, 'edit-request', { ...REQUEST, ...changes });
const discard = async (cookie, id, confirm = id) => post(`${W}/tickets/${id}/discard`, cookie, { version: (await stored(id)).version, confirm });
const upload = async cookie => (await (await fetch(`http://127.0.0.1:${port}${W}/attachments`, { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'mistake.png' }, body: PNG })).json()).attachment;
const fileIsGone = async id => {
  const _id = new ObjectId(id);
  return !(await db.collection('attachments').findOne({ _id })) && !(await db.collection('files.files').findOne({ _id }));
};

test('the Requestor edits their own request before it is assigned; the change is recorded and Admins are told', async () => {
  const id = await newRequest();
  const res = await edit(REQ, id, { title: 'Better summary', type: 'Project', date: '2030-07-15', category: 'POWERBI', description: 'Clearer description', criteria: '' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const t = await stored(id);
  assert.deepEqual([t.title, t.type, t.date, t.requestedDate, t.category, t.description, t.criteria, t.department, t.status], ['Better summary', 'Project', '2030-07-15', '2030-07-15', 'POWERBI', 'Clearer description', '', 'FINANCE', 'Submitted']);
  assert.equal(t.name, 'Person 3', 'the requester stays the signed-in account');
  const last = t.history[t.history.length - 1];
  assert.equal(last.text, 'Requestor edited the request: summary, type, requested target date, category, description, acceptance criteria.');
  assert.deepEqual([last.actorId, last.capacity], [reqId, 'Requestor']);
  const note = await db.collection('notifications').findOne({ workspace: 'main', ticket: id, title: 'Request details updated by the Requestor' });
  assert.ok(note, 'Admins are notified');
  assert.equal(note.inbox, 'admins');

  assert.equal((await edit(REQ, id, { title: 'Better summary', type: 'Project', date: '2030-07-15', category: 'POWERBI', description: 'Clearer description', criteria: '' })).json.message, 'Nothing was changed.');
  for (const [bad, message] of [[{ title: '' }, /summary is required/], [{ department: 'Somewhere' }, /department/], [{ category: 'Other' }, /category/], [{ type: 'Task' }, /Ticket or Project/], [{ date: '2030-02-31' }, /target date/], [{ description: ' ' }, /description is required/]]) {
    const r = await edit(REQ, id, bad);
    assert.equal(r.status, 400, JSON.stringify(bad)); assert.match(r.json.message, message);
  }
  assert.equal((await post(`${W}/tickets/${id}/actions`, REQ, { version: 1, action: 'edit-request', input: { ...REQUEST, title: 'Stale' } })).status, 409, 'a stale screen is refused');
});

test('a value from an earlier list is kept while unchanged, but cannot be newly chosen', async () => {
  const id = await newRequest();
  await db.collection('tickets').updateOne({ workspace: 'main', id }, { $set: { department: 'Operations' } });
  assert.equal((await edit(REQ, id, { department: 'Operations', title: 'Kept department' })).status, 200);
  assert.equal((await stored(id)).department, 'Operations');
  const other = await newRequest();
  assert.equal((await edit(REQ, other, { department: 'Operations' })).status, 400);
});

test('only the Requestor edits, and only until the request is assigned', async () => {
  const id = await newRequest();
  assert.equal((await edit(OTHER, id, { title: 'Not mine' })).status, 404, 'another Requestor cannot see it');
  assert.equal((await edit(DEV, id, { title: 'Not mine' })).status, 404, 'an unassigned Developer cannot see it');
  const byAdmin = await edit(ADMIN, id, { title: 'Admin edit' });
  assert.equal(byAdmin.status, 403); assert.match(byAdmin.json.message, /Only the Requestor/);

  // Waiting for information, still unassigned: the Requestor can correct the details.
  assert.equal((await act(ADMIN, id, 'reason', { status: 'Waiting for information', reason: 'Which report?' })).status, 200);
  assert.equal((await edit(REQ, id, { description: 'The monthly sales report' })).status, 200);
  assert.equal((await act(ADMIN, id, 'assign', { dev: devId, priority: 'High' })).status, 200);
  const late = await edit(REQ, id, { description: 'After assignment' });
  assert.equal(late.status, 409); assert.match(late.json.message, /assigned/);

  // An Admin's own request: they edit it as its Requestor.
  const own = await newRequest(ADMIN);
  assert.equal((await edit(ADMIN, own, { title: 'Admin request, edited' })).status, 200);
  assert.equal((await stored(own)).history.at(-1).capacity, 'Requestor');
});

test('the Requestor deletes their own request before review, with an audit entry and its files', async () => {
  const file = await upload(REQ);
  const res = await post(`${W}/tickets`, REQ, { requestId: `edit-${++rid}-${Date.now()}`, input: { ...REQUEST, attachments: [file.id] } });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const id = res.json.created;

  assert.equal((await discard(OTHER, id)).status, 404, 'another Requestor cannot see it');
  const byAdmin = await discard(ADMIN, id);
  assert.equal(byAdmin.status, 403, 'an Admin who is not its Requestor uses Delete permanently instead');
  const wrong = await discard(REQ, id, 'JRC-1');
  assert.equal(wrong.status, 400);
  assert.equal((await post(`${W}/tickets/${id}/discard`, REQ, { version: 0, confirm: id })).status, 409, 'a stale screen is refused');
  assert.ok(await stored(id), 'still there');

  const done = await discard(REQ, id);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.deleted, id);
  assert.equal(await stored(id), null);
  assert.equal((await details(REQ, id)).status, 404);
  assert.equal(await db.collection('notifications').countDocuments({ workspace: 'main', ticket: id }), 0, 'no orphaned notifications');
  assert.ok(await fileIsGone(file.id), 'its attachment is removed');

  const e = await db.collection('events').findOne({ type: 'request.deleted', ticket: id });
  assert.deepEqual([String(e.actorId), e.deletedAs, e.requestStatus], [reqId, 'Requestor', 'Submitted']);
  assert.doesNotMatch(JSON.stringify(e), /Original|mistake\.png/);
  const log = (await call(`${W}/deletions`, { cookie: ADMIN })).json.items;
  assert.deepEqual([log[0].ticket, log[0].as, log[0].by], [id, 'Requestor', 'Person 3']);
  assert.equal((await call(`${W}/deletions`, { cookie: REQ })).status, 403, 'the log stays Admin-only');

  const next = await newRequest();
  assert.ok(Number(next.split('-')[1]) > Number(id.split('-')[1]), 'the ID is never reused');
});

test('once an Admin has reviewed it, the Requestor cancels instead of deleting', async () => {
  const reviewed = await newRequest();
  assert.equal((await act(ADMIN, reviewed, 'status', { status: 'Under review' })).status, 200);
  const res = await discard(REQ, reviewed);
  assert.equal(res.status, 409); assert.match(res.json.message, /Cancel it instead/);
  assert.ok(await stored(reviewed));

  const assigned = await newRequest();
  assert.equal((await act(ADMIN, assigned, 'assign', { dev: devId, priority: 'Low' })).status, 200);
  assert.equal((await discard(REQ, assigned)).status, 409);
  assert.equal((await discard(DEV, assigned)).status, 403, 'the worker cannot delete it');

  const archivedOwn = await newRequest(ADMIN);
  assert.equal((await discard(ADMIN, archivedOwn)).status, 200, 'an Admin deletes their own unreviewed request as its Requestor');
});

test('the rules themselves: editable until assigned, deletable only while Submitted', () => {
  const base = { status: 'Submitted', dev: '', tasks: [] };
  assert.equal(WorkflowCore.editable(base), true);
  assert.equal(WorkflowCore.deletable(base), true);
  for (const status of ['Under review', 'Waiting for information', 'On hold']) {
    assert.equal(WorkflowCore.editable({ ...base, status }), true, status);
    assert.equal(WorkflowCore.deletable({ ...base, status }), false, status);
  }
  assert.equal(WorkflowCore.editable({ ...base, status: 'On hold', dev: 'Someone' }), false, 'held after assignment');
  for (const status of ['Assigned', 'Cancelled', 'Rejected', 'Closed']) assert.equal(WorkflowCore.editable({ ...base, status }), false, status);
  assert.equal(WorkflowCore.editable({ ...base, archived: { at: new Date() } }), false);

  // The local demo applies the same action through the Requestor view.
  const t = { ...base, ...REQUEST, history: [] };
  const notes = WorkflowCore.ticketAction(t, 'edit-request', { ...REQUEST, title: 'Demo edit' }, WorkflowCore.simulatedContext('Requestor'));
  assert.deepEqual(notes, ['Requestor edited the request: summary.']);
  assert.throws(() => WorkflowCore.ticketAction(t, 'edit-request', { ...REQUEST, title: 'x' }, WorkflowCore.simulatedContext('Developer')), /Only the Requestor/);
});
