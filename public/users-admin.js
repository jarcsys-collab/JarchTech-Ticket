/* Signed-in mode, real Admin accounts only (never inspection): the Users pages, opened from the header's Users button.
   Three pages share one place in the main area, each with its own address so Back and bookmarks work:
   #users (people, roles, and access), #account-changes (the account history), and #invite (invite several people).
   They are views only: the server checks every request and refuses anyone who is not an Admin. */
(function () {
  const A = window.JarcAccount;
  if (!A || A.me.role !== 'Admin' || A.inspecting) return;
  const { api, message, me } = A;
  const ROLES = ['Requestor', 'Developer', 'Admin'];
  const PAGES = { users: 'Users', 'account-changes': 'Account changes', invite: 'Invite people' };
  const ABOUT = {
    users: 'Find people, then change their role or access one at a time or for several at once.',
    'account-changes': 'Invitations, first sign-ins, and role and access changes, with who made each one.',
    invite: 'Give people a role from their very first sign-in.'
  };
  const MAX_INVITES = 20, HISTORY_LIMIT = 500;
  const pageOf = () => { const h = decodeURIComponent(location.hash.slice(1)); return Object.hasOwn(PAGES, h) ? h : null; };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const timeOf = at => new Date(at).toLocaleString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const dateOf = at => new Date(at).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });

  const frame = document.createElement('section');
  frame.id = 'admin-page';
  frame.className = 'admin-page';
  frame.hidden = true;
  frame.setAttribute('aria-labelledby', 'admin-page-title');
  document.querySelector('main').insertBefore(frame, document.querySelector('#app'));
  let loads = 0; // each page load gets a number, so a slow answer for a page already left is ignored
  const body = () => frame.querySelector('#admin-page-body');

  function route() {
    const p = pageOf();
    const button = document.querySelector('#manage-users');
    if (!p) {
      document.documentElement.classList.remove('admin-page-open');
      frame.hidden = true; frame.innerHTML = '';
      if (button) button.removeAttribute('aria-current');
      return;
    }
    const token = ++loads;
    document.documentElement.classList.add('admin-page-open');
    if (button) button.setAttribute('aria-current', 'page');
    frame.hidden = false;
    frame.innerHTML = `<div class="admin-page-head"><div><div class="eyebrow">ADMIN</div><h1 id="admin-page-title" tabindex="-1">${PAGES[p]}</h1><p>${ABOUT[p]}</p></div>`
      + '<button class="secondary" id="admin-back" type="button">← Back to requests</button></div>'
      + `<nav class="admin-tabs" aria-label="User management">${Object.entries(PAGES).map(([k, v]) => `<a href="#${k}" id="tab-${k}"${k === p ? ' aria-current="page"' : ''}>${v}</a>`).join('')}</nav>`
      + '<div id="admin-page-body"><p class="read-only">Loading…</p></div>';
    frame.querySelector('#admin-back').onclick = leave;
    window.scrollTo(0, 0);
    frame.querySelector('#admin-page-title').focus({ preventScroll: true });
    ({ users: usersPage, 'account-changes': changesPage, invite: invitePage })[p](token);
  }
  function show(p) { if (pageOf() === p) route(); else location.hash = p; }
  function leave() { history.pushState(null, '', location.pathname + location.search); route(); }
  const stale = token => token !== loads;
  function failed(token, err, retry) {
    if (stale(token)) return;
    body().innerHTML = `<div class="banner">${esc(message(err))}</div><div class="actions"><button class="secondary" id="admin-retry" type="button">Try again</button></div>`;
    body().querySelector('#admin-retry').onclick = retry;
  }
  window.addEventListener('hashchange', route);
  // Choosing Tickets or Projects in the sidebar leaves these pages.
  document.querySelector('#nav').addEventListener('click', e => { if (pageOf() && e.target.closest('button')) leave(); });

  /* ---------- Users ---------- */
  const userFilter = { q: '', role: '', access: '', sort: 'name' };
  let people = [], picked = new Set(), userNote = '';
  const accessOf = u => (u.status === 'disabled' ? 'disabled' : u.linked ? 'active' : 'invited');
  const ACCESS_ORDER = { active: 0, invited: 1, disabled: 2 }, ROLE_ORDER = { Admin: 0, Developer: 1, Requestor: 2 };
  const byName = (a, b) => a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' }) || a.email.localeCompare(b.email);
  const SORTS = {
    name: ['Name (A–Z)', byName],
    'name-desc': ['Name (Z–A)', (a, b) => byName(b, a)],
    role: ['Role', (a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || byName(a, b)],
    access: ['Access', (a, b) => ACCESS_ORDER[accessOf(a)] - ACCESS_ORDER[accessOf(b)] || byName(a, b)],
    signin: ['Last sign-in (newest)', (a, b) => (b.lastSignInAt ? Date.parse(b.lastSignInAt) : 0) - (a.lastSignInAt ? Date.parse(a.lastSignInAt) : 0) || byName(a, b)],
    assigned: ['Open assigned work (most)', (a, b) => b.openAssigned - a.openAssigned || byName(a, b)]
  };
  // What a role or access change means, shown before it is applied.
  const ROLE_MEANS = { Admin: 'They will see every request, manage users and roles, assign work, and close requests.', Developer: 'They will see the work assigned to them and their own requests, and can deliver assigned work. They cannot assign work or manage users.', Requestor: 'They will see only their own requests.' };
  const openWork = list => { const n = list.reduce((s, u) => s + (u.openAssigned || 0), 0); return n ? ` ${plural(n, 'open request')} assigned to ${list.length === 1 ? 'them' : 'these people'} will need reassigning.` : ''; };
  function impact(list, field, value) {
    if (field === 'status') return value === 'disabled' ? `They are signed out at once and cannot sign in; an invitation not yet accepted is revoked.${openWork(list)}` : 'They can sign in again with their previous role.';
    return ROLE_MEANS[value] + (value === 'Requestor' ? openWork(list) : '');
  }
  const shownPeople = () => {
    const q = userFilter.q.trim().toLowerCase();
    return people.filter(u => (!q || `${u.displayName} ${u.email}`.toLowerCase().includes(q))
      && (!userFilter.role || u.role === userFilter.role) && (!userFilter.access || accessOf(u) === userFilter.access))
      .sort(SORTS[userFilter.sort][1]);
  };

  async function usersPage(token) {
    let data;
    try { data = await api('GET', '/api/v1/users'); } catch (err) { return failed(token, err, () => usersPage(token)); }
    if (stale(token)) return;
    people = data.users;
    picked = new Set([...picked].filter(id => people.some(u => u.id === id && u.id !== me.id)));
    const usage = data.usage, used = usage ? Math.round(usage.bytes / usage.quotaBytes * 100) : 0;
    const policy = me.accessPolicy === 'tenant-members'
      ? '<b>A colleague must sign in once with their company Microsoft account before their account appears here.</b> They then start as a Requestor, and you can make them a Developer or an Admin below. Guests and other organizations are refused.'
      : 'Only invited people can use JARC Tech Ticketing System. An invitation becomes active when that person first signs in with the same Microsoft work email.';
    const option = (value, label, current) => `<option value="${value}"${value === current ? ' selected' : ''}>${label}</option>`;
    body().innerHTML = `<p>${policy} Roles are set here, never by the sign-in itself. Disabled people cannot sign in.</p>
      <p class="read-only">Requestor: submits and tracks own requests and confirms completion. Developer: plans and delivers the work assigned to them, and sees their own requests. Admin: every request, users and roles, assignment (to a Developer or themselves), and final closure. At least one active Admin always remains, and nobody can change their own role or access. Changes apply at once and are recorded.</p>
      ${usage ? `<p class="read-only${used >= 80 ? ' storage-warning' : ''}" id="attachment-usage">Attachment storage: ${esc(AttachmentRules.formatSize(usage.bytes))} of ${esc(AttachmentRules.formatSize(usage.quotaBytes))} (${plural(usage.files, 'file')}).${used >= 80 ? ' Nearly full: new uploads will be refused at the limit.' : ''}</p>` : ''}
      ${userNote ? `<div class="banner" id="user-result" role="status">${userNote}</div>` : ''}
      <div class="toolbar filters admin-tools">
        <input class="search" id="user-search" type="search" placeholder="Search by name or email" aria-label="Search people by name or email" value="${esc(userFilter.q)}">
        <select id="user-role-filter" aria-label="Filter by role">${option('', 'All roles', userFilter.role)}${ROLES.map(r => option(r, r, userFilter.role)).join('')}</select>
        <select id="user-access-filter" aria-label="Filter by access">${option('', 'All access', userFilter.access)}${option('active', 'Active', userFilter.access)}${option('invited', 'Invited (not signed in yet)', userFilter.access)}${option('disabled', 'Disabled or revoked', userFilter.access)}</select>
        <select id="user-sort" aria-label="Sort people">${Object.entries(SORTS).map(([k, [label]]) => option(k, `Sort: ${label}`, userFilter.sort)).join('')}</select>
      </div>
      <div id="user-bulk" class="bulk-bar" hidden></div>
      <div id="user-confirm" class="banner" role="status" hidden></div>
      <p class="read-only" id="user-count" aria-live="polite"></p>
      <div class="table-wrap"><table class="users-table" id="users-list"><thead><tr><th class="pick"><input type="checkbox" id="user-select-all" aria-label="Select everyone shown"></th><th>Person</th><th>Role</th><th>Access</th></tr></thead><tbody></tbody></table></div>
      <details class="activity-feed" id="email-delivery"><summary>Email delivery</summary><div id="email-delivery-body"><p class="read-only">Loading…</p></div></details>`;
    userNote = '';
    const b = body();
    b.querySelector('#user-search').oninput = e => { userFilter.q = e.target.value; drawPeople(); };
    b.querySelector('#user-role-filter').onchange = e => { userFilter.role = e.target.value; drawPeople(); };
    b.querySelector('#user-access-filter').onchange = e => { userFilter.access = e.target.value; drawPeople(); };
    b.querySelector('#user-sort').onchange = e => { userFilter.sort = e.target.value; drawPeople(); };
    b.querySelector('#user-select-all').onchange = e => {
      for (const u of shownPeople()) if (u.id !== me.id) { if (e.target.checked) picked.add(u.id); else picked.delete(u.id); }
      drawPeople();
    };
    const rows = b.querySelector('#users-list tbody');
    rows.addEventListener('change', e => {
      const box = e.target.closest('[data-pick]');
      if (box) { if (box.checked) picked.add(box.dataset.pick); else picked.delete(box.dataset.pick); return drawPeople(); }
      const select = e.target.closest('select[data-user]');
      if (select) confirmChange([people.find(u => u.id === select.dataset.user)], select.dataset.field, select.value);
    });
    b.querySelector('#email-delivery').addEventListener('toggle', e => { if (e.target.open) loadEmailDelivery(); });
    drawPeople();
  }

  function drawPeople() {
    const b = body();
    if (!b || !b.querySelector('#users-list')) return;
    const list = shownPeople();
    b.querySelector('#users-list tbody').innerHTML = list.length ? list.map(u => {
      const self = u.id === me.id, name = esc(u.displayName);
      const role = self ? esc(u.role) : `<select data-user="${esc(u.id)}" data-field="role" aria-label="Role for ${esc(u.email)}">${ROLES.map(r => `<option ${r === u.role ? 'selected' : ''}>${r}</option>`).join('')}</select>`;
      // Someone who never signed in can only be invited or revoked; the server keeps them "invited" until they sign in.
      const access = self ? 'You' : `<select data-user="${esc(u.id)}" data-field="status" aria-label="Access for ${esc(u.email)}"><option value="active" ${u.status !== 'disabled' ? 'selected' : ''}>${u.linked ? 'Active' : 'Invited (not signed in yet)'}</option><option value="disabled" ${u.status === 'disabled' ? 'selected' : ''}>${u.linked ? 'Disabled' : 'Invitation revoked'}</option></select>`;
      const seen = u.lastSignInAt ? `Last sign-in ${esc(dateOf(u.lastSignInAt))}` : u.linked ? '' : 'Not signed in yet';
      return `<tr class="${self ? 'self' : ''}${picked.has(u.id) ? ' picked' : ''}"><td class="pick">${self ? '' : `<input type="checkbox" data-pick="${esc(u.id)}" aria-label="Select ${name}"${picked.has(u.id) ? ' checked' : ''}>`}</td>`
        + `<td><span class="ticket-name">${name}${self ? ' (you)' : ''}</span>${u.displayName === u.email ? '' : `<span class="ticket-id">${esc(u.email)}</span>`}${seen ? `<span class="ticket-id">${seen}</span>` : ''}${u.openAssigned ? `<span class="ticket-id">${u.openAssigned} open assigned</span>` : ''}</td><td>${role}</td><td>${access}</td></tr>`;
    }).join('') : '<tr><td colspan="4" class="read-only">No one matches these filters.</td></tr>';
    const filtered = userFilter.q.trim() || userFilter.role || userFilter.access;
    b.querySelector('#user-count').textContent = filtered ? `Showing ${list.length} of ${plural(people.length, 'person', 'people')}.` : `${plural(people.length, 'person', 'people')}.`;
    const pickable = list.filter(u => u.id !== me.id), all = b.querySelector('#user-select-all');
    const on = pickable.filter(u => picked.has(u.id)).length;
    all.checked = pickable.length > 0 && on === pickable.length;
    all.indeterminate = on > 0 && on < pickable.length;
    all.disabled = !pickable.length;
    drawBulk();
  }

  function drawBulk() {
    const bar = body().querySelector('#user-bulk');
    const hiddenPicks = [...picked].filter(id => !shownPeople().some(u => u.id === id)).length;
    bar.hidden = !picked.size;
    if (!picked.size) { bar.innerHTML = ''; return; }
    bar.innerHTML = `<b>${plural(picked.size, 'person', 'people')} selected</b>${hiddenPicks ? `<span class="read-only">(${hiddenPicks} not shown by the current filters)</span>` : ''}
      <label>Change role to <select id="bulk-role">${ROLES.map(r => `<option>${r}</option>`).join('')}</select></label><button class="secondary" type="button" id="bulk-role-apply">Apply role</button>
      <button class="secondary" type="button" id="bulk-disable">Turn off access</button><button class="secondary" type="button" id="bulk-enable">Restore access</button>
      <button class="link-button" type="button" id="bulk-clear">Clear selection</button>`;
    const chosen = () => people.filter(u => picked.has(u.id));
    bar.querySelector('#bulk-role-apply').onclick = () => confirmChange(chosen(), 'role', bar.querySelector('#bulk-role').value);
    bar.querySelector('#bulk-disable').onclick = () => confirmChange(chosen(), 'status', 'disabled');
    bar.querySelector('#bulk-enable').onclick = () => confirmChange(chosen(), 'status', 'active');
    bar.querySelector('#bulk-clear').onclick = () => { picked.clear(); drawPeople(); };
  }

  // A role or access change takes effect at once, so it is confirmed first, for one person or several.
  function confirmChange(list, field, value) {
    const box = body().querySelector('#user-confirm');
    const current = u => (field === 'role' ? u.role : u.status === 'disabled' ? 'disabled' : 'active');
    const change = list.filter(u => current(u) !== value), same = list.length - change.length;
    const verb = field === 'role' ? `make ${change.length === 1 ? `${esc(change[0].displayName)} ${value === 'Admin' ? 'an' : 'a'}` : plural(change.length, 'person', 'people')} ${esc(value)}${change.length === 1 ? '' : 's'}`
      : value === 'disabled' ? `turn off access for ${change.length === 1 ? esc(change[0].displayName) : plural(change.length, 'person', 'people')}`
        : `restore access for ${change.length === 1 ? esc(change[0].displayName) : plural(change.length, 'person', 'people')}`;
    const already = same ? ` ${plural(same, 'selected person already has', 'selected people already have')} this ${field === 'role' ? 'role' : 'access'} and ${same === 1 ? 'is' : 'are'} left as they are.` : '';
    box.hidden = false;
    if (!change.length) {
      box.innerHTML = `<p><b>Nothing to change.</b>${already}</p><div class="actions"><button class="secondary" type="button" id="user-confirm-no">OK</button></div>`;
    } else {
      const names = change.length > 1 ? `<p class="read-only">${change.map(u => esc(u.displayName)).join(', ')}</p>` : '';
      box.innerHTML = `<p><b>Confirm: ${verb}?</b> ${esc(impact(change, field, value))}${already}</p>${names}<div class="actions"><button class="primary" type="button" id="user-confirm-yes">Confirm change</button><button class="secondary" type="button" id="user-confirm-no">Cancel</button></div>`;
      box.querySelector('#user-confirm-yes').onclick = async () => {
        box.querySelector('#user-confirm-yes').disabled = true;
        const done = [], refused = [];
        for (const u of change) {
          try { await api('PATCH', `/api/v1/users/${u.id}`, { [field]: value }); done.push(u); }
          catch (err) { refused.push({ name: u.displayName, reason: message(err) }); }
        }
        if (change.length === 1) toast(done.length ? 'User updated' : refused[0].reason);
        else toast(`Updated ${plural(done.length, 'person', 'people')}${refused.length ? `; ${refused.length} not changed` : ''}`);
        if (change.length > 1 || refused.length) userNote = `${done.length ? `Updated ${plural(done.length, 'person', 'people')}.` : ''}${refused.length ? ` Not changed: ${refused.map(r => `${esc(r.name)} (${esc(r.reason)})`).join('; ')}` : ''}`;
        picked.clear();
        usersPage(loads);
      };
      box.querySelector('#user-confirm-yes').focus();
    }
    // Cancel redraws the rows, so a role or access list shows the saved value again.
    box.querySelector('#user-confirm-no').onclick = () => { box.hidden = true; drawPeople(); };
    if (change.length) box.scrollIntoView({ block: 'center' });
    else box.querySelector('#user-confirm-no').focus();
  }

  // Email delivery for Admins: what is queued, accepted by the provider, failed, or suppressed, with a retry for failures.
  const EMAIL_REASONS = { 'account-unavailable': 'account disabled or unavailable', 'preference-off': 'turned off in their settings', 'not-test-recipient': 'not a test recipient', 'outside-company': 'address is outside the company', 'record-unavailable': 'request deleted', archived: 'request archived', 'no-access': 'no longer has access', 'no-longer-involved': 'no longer involved', 'no-longer-needed': 'step already done or changed', superseded: 'replaced by a newer message', expired: 'waited too long' };
  const EMAIL_STATE = { enabled: 'On for everyone involved.', 'test-only': 'On for the test recipients only.', disabled: 'Off. Notifications are in-app only, and nothing is queued.' };
  async function loadEmailDelivery() {
    const host = document.querySelector('#email-delivery-body');
    if (!host) return;
    let data;
    try { data = await api('GET', '/api/v1/work/email'); }
    catch (err) { host.innerHTML = `<p class="read-only">${esc(message(err))}</p>`; return; }
    const c = data.counts;
    const rows = data.items.map(i => `<tr><td>${esc(i.record || 'Test')}<span class="ticket-id">${esc(i.event)}</span></td><td>${esc(i.recipient)}</td><td>${esc(i.status === 'sent' ? data.sentLabel : i.status[0].toUpperCase() + i.status.slice(1))}${i.reason ? `<span class="ticket-id">${esc(EMAIL_REASONS[i.reason] || i.reason)}</span>` : ''}${i.error ? `<span class="ticket-id">${esc(i.error)}</span>` : ''}</td><td>${esc(timeOf(i.sentAt || i.at))}${i.canRetry ? ` <button class="secondary" data-email-retry="${esc(i.id)}"${i.inDoubt ? ' data-email-force="1"' : ''}>${i.inDoubt ? 'Send again (may duplicate)' : 'Retry'}</button>` : ''}</td></tr>`).join('');
    host.innerHTML = `<p><b>${esc(EMAIL_STATE[data.delivery] || '')}</b> Queued ${c.queued} · Sent ${c.sent} · Failed ${c.failed} · Suppressed ${c.suppressed}</p>
      ${data.provider === 'power-automate' ? `<p id="email-flow-seen"${data.lastCollectedAt && Date.now() - new Date(data.lastCollectedAt) < data.stalledAfterMinutes * 60000 ? '' : ' class="banner"'}>${data.lastCollectedAt ? `The flow last collected at ${esc(timeOf(data.lastCollectedAt))}.` : 'The flow has not collected anything yet.'} It should collect every 2 minutes. Messages wait here for 48 hours if it stops.</p>` : ''}
      <p class="read-only">"${esc(data.sentLabel)}" means the mail service took the message. It does not prove it reached the inbox. In-app notifications are not affected by any of this.</p>
      ${data.delivery === 'disabled' ? '' : '<div class="actions"><button class="secondary" id="email-test">Send a test email to myself</button><button class="secondary" id="email-refresh">Refresh</button></div>'}
      ${rows ? `<div class="table-wrap"><table class="users-table"><thead><tr><th>Request</th><th>To</th><th>Status</th><th>When</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="read-only">No email has been queued.</p>'}`;
    const again = host.querySelector('#email-refresh');
    if (again) again.onclick = loadEmailDelivery;
    const test = host.querySelector('#email-test');
    if (test) test.onclick = async () => { test.disabled = true; try { await api('POST', '/api/v1/work/email/test', {}); toast('Test email queued'); } catch (err) { toast(message(err)); } loadEmailDelivery(); };
    host.querySelectorAll('[data-email-retry]').forEach(b => b.onclick = async () => { b.disabled = true; try { await api('POST', `/api/v1/work/email/${b.dataset.emailRetry}/retry`, b.dataset.emailForce ? { force: true } : {}); toast('Queued again'); } catch (err) { toast(message(err)); } loadEmailDelivery(); });
  }

  /* ---------- Account changes ---------- */
  const changeFilter = { q: '', kind: '', from: '', to: '', sort: 'newest' };
  let loaded = [], capped = false;
  const KINDS = { role: 'Role changed', access: 'Access changed', invited: 'Invited', accepted: 'First sign-in (invitation accepted)', joined: 'First sign-in (new Requestor)', setup: 'Made Admin by the owner setup' };
  const kindsOf = e => ({
    'user.updated': [e.changes && e.changes.role ? 'role' : null, e.changes && e.changes.status ? 'access' : null],
    'user.invited': ['invited'], 'user.activated': ['accepted'], 'user.auto-admitted': ['joined'], 'admin.bootstrapped': ['setup']
  }[e.type] || []).filter(Boolean);
  const WHAT = {
    'user.updated': e => {
      const c = e.changes || {}, p = e.previous || {};
      return [c.role ? `role ${p.role || '?'} → ${c.role}` : '', c.status ? `access ${p.status || '?'} → ${c.status}` : ''].filter(Boolean).join(', ');
    },
    'user.invited': e => `invited as ${e.role || 'a member'}`,
    'user.activated': () => 'first sign-in (invitation accepted)',
    'user.auto-admitted': () => 'first sign-in (new Requestor)',
    'admin.bootstrapped': () => 'made Admin by the owner setup command'
  };
  // Dates are whole days in this browser's time zone: From is the start of that day, To the end of it.
  const dayStart = (value, plusDays = 0) => { const [y, m, d] = value.split('-').map(Number); return new Date(y, m - 1, d + plusDays).toISOString(); };

  async function changesPage(token) {
    const option = (value, label, current) => `<option value="${value}"${value === current ? ' selected' : ''}>${label}</option>`;
    body().innerHTML = `<div class="toolbar filters admin-tools">
        <input class="search" id="activity-search" type="search" placeholder="Search by name" aria-label="Search account changes by name" value="${esc(changeFilter.q)}">
        <select id="activity-kind" aria-label="What happened">${option('', 'All changes', changeFilter.kind)}${Object.entries(KINDS).map(([k, v]) => option(k, v, changeFilter.kind)).join('')}</select>
        <label class="date-filter">From <input type="date" id="activity-from" value="${esc(changeFilter.from)}"></label>
        <label class="date-filter">To <input type="date" id="activity-to" value="${esc(changeFilter.to)}"></label>
        <select id="activity-sort" aria-label="Sort account changes">${option('newest', 'Newest first', changeFilter.sort)}${option('oldest', 'Oldest first', changeFilter.sort)}</select>
        <button class="secondary" type="button" id="activity-clear">Clear filters</button>
      </div>
      <p class="read-only" id="activity-count" aria-live="polite">Loading…</p>
      <div id="account-activity" class="activity-list"></div>`;
    const b = body();
    b.querySelector('#activity-search').oninput = e => { changeFilter.q = e.target.value; drawChanges(); };
    b.querySelector('#activity-kind').onchange = e => { changeFilter.kind = e.target.value; drawChanges(); };
    b.querySelector('#activity-sort').onchange = e => { changeFilter.sort = e.target.value; drawChanges(); };
    b.querySelector('#activity-from').onchange = e => { changeFilter.from = e.target.value; fetchChanges(loads); };
    b.querySelector('#activity-to').onchange = e => { changeFilter.to = e.target.value; fetchChanges(loads); };
    b.querySelector('#activity-clear').onclick = () => { Object.assign(changeFilter, { q: '', kind: '', from: '', to: '', sort: 'newest' }); changesPage(loads); };
    fetchChanges(token);
  }

  async function fetchChanges(token) {
    const count = body().querySelector('#activity-count');
    if (changeFilter.from && changeFilter.to && changeFilter.from > changeFilter.to) {
      loaded = []; capped = false; body().querySelector('#account-activity').innerHTML = '';
      count.textContent = 'The From date is after the To date. Change one of them to see account changes.';
      return;
    }
    const params = new URLSearchParams({ limit: String(HISTORY_LIMIT) });
    if (changeFilter.from) params.set('from', dayStart(changeFilter.from));
    if (changeFilter.to) params.set('to', dayStart(changeFilter.to, 1));
    count.textContent = 'Loading…';
    let data;
    try { data = await api('GET', `/api/v1/users/activity?${params}`); } catch (err) { return failed(token, err, () => changesPage(token)); }
    if (stale(token)) return;
    loaded = data.activity; capped = loaded.length >= HISTORY_LIMIT;
    drawChanges();
  }

  function drawChanges() {
    const b = body();
    if (!b || !b.querySelector('#account-activity')) return;
    const q = changeFilter.q.trim().toLowerCase();
    const list = loaded.filter(e => (!q || `${e.subject || ''} ${e.actor || ''}`.toLowerCase().includes(q)) && (!changeFilter.kind || kindsOf(e).includes(changeFilter.kind)));
    if (changeFilter.sort === 'oldest') list.reverse();
    b.querySelector('#account-activity').innerHTML = list.length
      ? list.map(e => `<div class="notice"><span><b>${esc(e.subject || 'An account')}</b>: ${esc((WHAT[e.type] || (() => e.type))(e))}</span><small>${esc(timeOf(e.at))}${e.actor ? ` · by ${esc(e.actor)}` : ''}</small></div>`).join('')
      : '<p class="read-only">No account changes match these filters.</p>';
    const filtered = q || changeFilter.kind || changeFilter.from || changeFilter.to;
    b.querySelector('#activity-count').textContent = `${filtered ? `${plural(list.length, 'change')} match${list.length === 1 ? 'es' : ''}.` : `${plural(list.length, 'change')}.`}${capped ? ` Only the ${HISTORY_LIMIT} most recent${changeFilter.from || changeFilter.to ? ' in this date range' : ''} are loaded; narrow the dates to see older ones.` : ''}`;
  }

  /* ---------- Invite people ---------- */
  function invitePage() {
    body().innerHTML = `<p class="read-only">Sending an invite saves the person's role now, before their first sign-in. No email goes out yet: let them know, and they sign in with this same work email. They appear on the Users page as "Invited (not signed in yet)".</p>
      <div id="invite-result" role="status"></div>
      <form id="invite-form" novalidate>
        <div id="invite-rows"></div>
        <div class="invite-more"><button type="button" class="secondary" id="invite-add">＋ Add another person</button></div>
        <details class="invite-paste" id="invite-paste"><summary>Add several email addresses at once</summary>
          <div class="field-grid"><label class="full">Email addresses<textarea id="invite-paste-text" rows="3" placeholder="Separate them with commas, spaces, or new lines"></textarea></label>
          <label>Role for these people<select id="invite-paste-role">${ROLES.map(r => `<option>${r}</option>`).join('')}</select></label></div>
          <div class="actions"><button type="button" class="secondary" id="invite-paste-add">Add to the list</button></div>
        </details>
        <p class="read-only">* marks a required field. Up to ${MAX_INVITES} people at a time.</p>
        <div class="actions"><button class="primary" id="invite-send" type="submit">Send invite</button></div>
      </form>`;
    const b = body(), rows = b.querySelector('#invite-rows');
    const allRows = () => [...rows.querySelectorAll('.invite-row')];
    const filled = () => allRows().filter(r => r.querySelector('[name=email]').value.trim());
    function relabel() {
      const list = allRows();
      list.forEach((r, i) => {
        r.setAttribute('aria-label', `Person ${i + 1}`);
        const remove = r.querySelector('.invite-remove');
        remove.hidden = list.length === 1;
        remove.setAttribute('aria-label', `Remove person ${i + 1}`);
      });
      b.querySelector('#invite-add').disabled = list.length >= MAX_INVITES;
      const n = filled().length;
      b.querySelector('#invite-send').textContent = n > 1 ? `Send ${n} invites` : 'Send invite';
    }
    function addRow({ email = '', role = 'Requestor' } = {}) {
      if (allRows().length >= MAX_INVITES) return null;
      const row = document.createElement('div');
      row.className = 'invite-row';
      row.setAttribute('role', 'group');
      row.innerHTML = `<label>Work email *<input name="email" type="email" autocomplete="off" maxlength="254" value="${esc(email)}"></label>
        <label>Display name<input name="displayName" maxlength="120"></label>
        <label>Role *<select name="role">${ROLES.map(r => `<option${r === role ? ' selected' : ''}>${r}</option>`).join('')}</select></label>
        <button type="button" class="link-button invite-remove">Remove</button>
        <p class="invite-error" hidden></p>`;
      row.querySelector('.invite-remove').onclick = () => {
        const next = row.nextElementSibling || row.previousElementSibling;
        row.remove(); relabel();
        if (next) next.querySelector('[name=email]').focus();
      };
      rows.appendChild(row);
      relabel();
      return row;
    }
    const error = (row, text) => { const p = row.querySelector('.invite-error'); p.hidden = !text; p.textContent = text || ''; row.classList.toggle('has-error', Boolean(text)); };
    rows.addEventListener('input', e => { const row = e.target.closest('.invite-row'); if (row) error(row, ''); relabel(); });
    b.querySelector('#invite-add').onclick = () => { const row = addRow(); if (row) row.querySelector('[name=email]').focus(); };
    b.querySelector('#invite-paste-add').onclick = () => {
      const text = b.querySelector('#invite-paste-text'), role = b.querySelector('#invite-paste-role').value;
      const listed = new Set(allRows().map(r => r.querySelector('[name=email]').value.trim().toLowerCase()).filter(Boolean));
      const emails = [...new Set(text.value.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean))].filter(x => !listed.has(x.toLowerCase()));
      let added = 0, left = 0;
      for (const email of emails) {
        const empty = allRows().find(r => !r.querySelector('[name=email]').value.trim() && !r.querySelector('[name=displayName]').value.trim());
        if (empty) { empty.querySelector('[name=email]').value = email; empty.querySelector('[name=role]').value = role; added++; }
        else if (addRow({ email, role })) added++;
        else left++;
      }
      relabel();
      text.value = left ? emails.slice(-left).join(', ') : '';
      toast(left ? `Added ${added}; ${left} did not fit (up to ${MAX_INVITES} at a time)` : added ? `Added ${plural(added, 'person', 'people')} to the list` : 'Those addresses are already in the list');
    };
    b.querySelector('#invite-form').onsubmit = async e => {
      e.preventDefault();
      const send = b.querySelector('#invite-send');
      const seen = new Map(), batch = [];
      let problems = 0;
      for (const row of allRows()) {
        const email = row.querySelector('[name=email]').value.trim(), name = row.querySelector('[name=displayName]').value.trim();
        error(row, '');
        if (!email && !name) continue; // an empty extra row is ignored
        if (!email) { error(row, 'Enter a work email.'); problems++; continue; }
        if (!row.querySelector('[name=email]').checkValidity()) { error(row, 'Enter a valid work email address.'); problems++; continue; }
        if (seen.has(email.toLowerCase())) { error(row, 'This email is already in the list above.'); problems++; continue; }
        seen.set(email.toLowerCase(), row);
        batch.push({ row, body: { email, displayName: name, role: row.querySelector('[name=role]').value } });
      }
      if (problems) { toast('Check the highlighted rows'); return b.querySelector('.invite-row.has-error [name=email]').focus(); }
      if (!batch.length) { error(allRows()[0], 'Enter a work email.'); return allRows()[0].querySelector('[name=email]').focus(); }
      send.disabled = true; send.textContent = 'Sending…';
      const invited = [];
      for (const item of batch) {
        try { await api('POST', '/api/v1/users', item.body); invited.push(item); }
        catch (err) { error(item.row, message(err)); }
      }
      invited.forEach(item => item.row.remove());
      if (!allRows().length) addRow();
      send.disabled = false; relabel();
      const failedCount = batch.length - invited.length;
      b.querySelector('#invite-result').innerHTML = `${invited.length ? `<div class="banner success-note"><b>Invited ${plural(invited.length, 'person', 'people')}:</b> ${invited.map(i => `${esc(i.body.email)} (${esc(i.body.role)})`).join(', ')}. No email was sent: let them know they can sign in.</div>` : ''}${failedCount ? `<div class="banner">${plural(failedCount, 'invite was', 'invites were')} not sent. The reason is under ${failedCount === 1 ? 'it' : 'each one'}.</div>` : ''}`;
      toast(invited.length ? `Invited ${invited.length === 1 ? invited[0].body.email : plural(invited.length, 'person', 'people')}` : 'No invites were sent');
      const firstError = b.querySelector('.invite-row.has-error [name=email]');
      if (firstError) firstError.focus();
    };
    addRow();
  }

  window.JarcUsersAdmin = Object.freeze({ show });
  if (pageOf()) route();
})();
