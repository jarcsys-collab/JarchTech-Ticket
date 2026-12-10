/* Signed-in mode only: the server adds this script (and window.JARC_SESSION) when AUTH_MODE=entra.
   Shows who is signed in, Settings (email reminders), a Sign out button, and the Users screen for Admins (the only
   role that manages users and roles). The role shown comes from the server; role and access changes go through the
   users API, which the server checks on every request. If an Admin changes your role while the page is open, the page
   reloads with the new role at the next check, unless you have unsaved text open.
   The Workspace switch, simulation, and preview below exist only in local and test configurations. */
(function () {
  const me = window.JARC_SESSION;
  if (!me) return;
  const ROLES = ['Requestor', 'Developer', 'Admin'];
  const ERRORS = {
    'invalid-query': 'Those filters could not be applied. Check the dates.', 'invalid-email': 'Enter a valid work email address.', 'invalid-role': 'Choose a role.', 'already-exists': 'That email address already has an account or invitation.',
    'cannot-change-self': 'You cannot change your own role or access.', 'last-admin': 'At least one active Admin must remain.', 'changed-meanwhile': 'This person was changed by someone else meanwhile. Review and try again.',
    'invitation-not-accepted': 'This person has not signed in yet, so their invitation is still pending.', 'admin-only': 'Only Admins can manage users and roles.',
    'cross-origin': 'The request was blocked because it did not come from JARC Tech Ticketing System.', 'email-disabled': 'Email delivery is not turned on.', 'in-doubt': 'This message may already have gone out, so retrying could send it twice.', 'not-retryable': 'This message is no longer waiting for a retry. Refresh to see its status.', 'test-too-soon': 'A test message was just queued. Wait a minute before asking for another.', 'not-test-recipient': 'Your account is not on the test recipient list, so no test message was sent.', 'email-preference-off': 'Email is turned off in your Settings, so no test message was sent.', 'rate-limited': 'Too many changes in a short time. Wait a moment and try again.'
  };

  const inspection = window.JARC_INSPECTION || null; // present only when the server enables INSPECTION_MODE
  const inspecting = Boolean(inspection && inspection.active);
  // The beta simulation is active when chosen in the Workspace switch (and local inspection is not active).
  const sharedBeta = Boolean(window.JARC_BETA) && !inspecting;
  const workspace = inspecting ? null : window.JARC_SERVER || null;

  const style = document.createElement('style');
  style.textContent = '.signed-in-as{font-size:11px;color:#6c7e80}.signout-form{margin:0}.users-table{min-width:0}.users-table td,.users-table th{font-size:11px}.users-table select{margin:0;padding:6px 8px;font-size:11px}.users-table .self{color:#8a9a9e}'
    + '.inspection-banner{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;background:#fff3d9;border:1px solid #f0d48a;color:#7a5a12;border-radius:10px;padding:10px 14px;margin:12px 0 0;font-size:12px}.inspection-banner strong{font-size:13px}.inspection-banner span{flex:1;min-width:220px}.inspection-banner .actions{margin:0}.preview-choices{display:grid;gap:10px;margin-top:18px}.preview-choices button{text-align:left}'
    + '.beta-banner{background:#e3f6f5;border-color:#9fd9d6;color:#0b5c60}.save[data-state=saving] i{background:#e0a526}.save[data-state=error]{color:#c0574d}.save[data-state=error] i{background:#d9685d}';
  document.head.appendChild(style);

  // Outside inspection the role comes from the signed-in account, so the demo role selector is hidden.
  // While inspecting, the same selector becomes the clearly labeled "Preview views" switch (local sample data only).
  const demoRole = document.querySelector('.demo-role-label');
  // In the shared beta workspace it becomes the "Simulation view" switch (shared test data; real roles unchanged).
  if (demoRole) {
    demoRole.hidden = !(inspecting || sharedBeta);
    if (inspecting) {
      demoRole.firstChild.textContent = 'Preview views';
      demoRole.querySelector('select').setAttribute('aria-label', 'Preview views (sample data)');
    } else if (sharedBeta) {
      demoRole.firstChild.textContent = 'Simulation view';
      demoRole.querySelector('select').setAttribute('aria-label', 'Simulation view (shared beta test data)');
    }
  }
  const bottom = document.querySelector('.sidebar-bottom');
  if (sharedBeta) {
    bottom.childNodes[1].textContent = ' Shared beta workspace';
    bottom.querySelector('small').textContent = 'Test data saved on the server';
  } else if (workspace) {
    bottom.childNodes[1].textContent = ' My workspace';
    bottom.querySelector('small').textContent = 'Saved on the server · access from your account';
    const save = document.querySelector('.save');
    if (save) save.lastChild.textContent = ' Saved';
  }
  const avatar = document.querySelector('.avatar');
  avatar.textContent = me.displayName.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
  avatar.title = `${me.displayName} (${me.email})`;

  const right = document.querySelector('.header-right');
  const who = document.createElement('span');
  who.className = 'signed-in-as';
  who.textContent = `${me.displayName} · ${me.role}`;
  right.insertBefore(who, avatar);
  if (inspection && !inspecting) {
    const preview = document.createElement('button');
    preview.className = 'secondary';
    preview.id = 'preview-views';
    preview.textContent = 'Preview views';
    preview.onclick = openPreviewChoices;
    right.insertBefore(preview, who);
  }
  // My workspace and the beta simulation are separate: one per page load, switched here.
  if (workspace && me.beta) {
    const label = document.createElement('label');
    label.className = 'workspace-switch';
    label.innerHTML = `Workspace<select id="workspace-switch" aria-label="Workspace"><option value="mine" ${workspace.simulated ? '' : 'selected'}>My workspace</option><option value="beta" ${workspace.simulated ? 'selected' : ''}>Beta simulation</option></select>`;
    right.insertBefore(label, right.firstChild);
    label.querySelector('select').onchange = e => workspace.switchTo(e.target.value);
  }
  if (workspace) {
    const settings = document.createElement('button');
    settings.className = 'secondary';
    settings.id = 'settings';
    settings.textContent = 'Settings';
    settings.onclick = openSettings;
    right.insertBefore(settings, who);
  }
  if (inspecting) showInspectionBanner();
  if (sharedBeta) showBetaBanner();
  // Real user management is never part of inspection or the simulation's views: only real Admin accounts get it,
  // and the server refuses everyone else whatever the page shows.
  if (me.role === 'Admin' && !inspecting) {
    const usersButton = document.createElement('button');
    usersButton.className = 'secondary';
    usersButton.id = 'manage-users';
    usersButton.textContent = 'Users';
    usersButton.onclick = () => { if (window.JarcUsersAdmin) window.JarcUsersAdmin.show('users'); };
    right.insertBefore(usersButton, avatar);
  }
  const signOut = document.createElement('form');
  signOut.method = 'post';
  signOut.action = '/auth/logout';
  signOut.className = 'signout-form';
  signOut.innerHTML = '<button class="secondary" type="submit" id="sign-out">Sign out</button>';
  signOut.addEventListener('submit', () => { if (inspection) inspection.forget(); }); // sample data stays; the next sign-in starts normally
  right.appendChild(signOut);

  function openPreviewChoices() {
    open(`<div class="tagline">BETA INSPECTION</div><h2>Preview views</h2>
      <p>Try the Requestor, Admin, and Developer views on <strong>local sample data</strong> kept only in this browser, separate from your normal records${me.beta ? ' and from the shared beta workspace' : ''}. Your account and real role (${esc(me.role)}) do not change, and nothing is sent to the server. Admin and Developer actions are simulated on the sample data only.</p>
      <div class="preview-choices">${inspection.views.map(v => `<button class="secondary" data-preview="${v}">Preview as ${v}</button>`).join('')}</div>`);
    document.querySelectorAll('[data-preview]').forEach(b => b.onclick = () => inspection.enter(b.dataset.preview));
  }

  function showBetaBanner() {
    const banner = document.createElement('div');
    banner.className = 'inspection-banner beta-banner';
    banner.id = 'beta-banner';
    banner.setAttribute('role', 'status');
    banner.innerHTML = `<strong>Beta simulation — test data</strong><span id="beta-detail"></span><div class="actions"><button class="secondary" id="reset-beta">Reset beta workspace</button></div>`;
    document.querySelector('main').insertBefore(banner, document.querySelector('main').firstChild);
    // The current view comes from the beta client (the selector only shows it once the shared records have loaded).
    const describe = v => `Shared test records saved on the server for everyone in the beta, separate from My workspace. You are simulating the ${v} view${v === 'Developer' ? ', acting as sample developer Miguel Santos: only work assigned to him; plan, add evidence, and mark work done' : v === 'Admin' ? ', acting as test Admin Alex Admin: every record; review, assign (to a sample developer or yourself), approve, and close. Real user management is not available here' : ': your own and the sample requests; confirm meetings, agreements, and completion'}. Each view is a different test identity, so worker and Requestor confirmations stay independent. Your account and real role (${me.role}) do not change, and simulated views give no access to real tickets or accounts. Nothing here is emailed.`;
    $('#beta-detail').textContent = describe(window.JARC_BETA.view);
    $('#demo-role').addEventListener('change', e => { $('#beta-detail').textContent = describe(e.target.value); });
    $('#reset-beta').onclick = () => {
      open(`<div class="tagline">BETA SIMULATION</div><h2>Reset the shared beta workspace</h2>
        <p>This replaces <strong>every shared beta test record</strong> (tickets, projects, tasks, comments, activity, and scope changes) with the original sample records, for everyone in the beta. It cannot be undone.</p>
        <p>Accounts, sign-in sessions, browser-only records, and other databases are not affected.</p>
        <form id="beta-reset-form"><label>Type RESET to confirm *<input name="confirm" autocomplete="off" required></label><div class="actions"><button class="secondary danger">Reset shared beta workspace</button></div></form>`);
      $('#beta-reset-form').onsubmit = async e => {
        e.preventDefault();
        if (new FormData(e.target).get('confirm') !== 'RESET') return toast('Type RESET exactly to confirm.');
        if (await window.JARC_BETA.reset()) { close(); toast('The shared beta workspace was reset to the sample records.'); }
      };
    };
  }

  function showInspectionBanner() {
    const banner = document.createElement('div');
    banner.className = 'inspection-banner';
    banner.id = 'inspection-banner';
    banner.setAttribute('role', 'status');
    const describe = () => `Previewing the ${$('#demo-role').value} view with sample records stored only in this browser. Your account and real role (${me.role}) are unchanged, and nothing here is saved to the server.`;
    banner.innerHTML = `<strong>Inspection mode — sample data</strong><span id="inspection-detail"></span><div class="actions"><button class="secondary" id="reset-sample">Reset sample data</button><button class="primary" id="exit-inspection">Exit inspection</button></div>`;
    document.querySelector('main').insertBefore(banner, document.querySelector('main').firstChild);
    $('#inspection-detail').textContent = describe();
    $('#demo-role').addEventListener('change', e => { inspection.setView(e.target.value); $('#inspection-detail').textContent = describe(); });
    $('#exit-inspection').onclick = () => inspection.exit();
    $('#reset-sample').onclick = () => { if (confirm('Reset all inspection sample data in this browser? Your normal records are not affected.')) inspection.reset(); };
  }

  // Appearance (theme.js) is kept in this browser and applies at once, so it needs no Save and works even when the
  // email preferences cannot load.
  const appearanceSection = () => window.JarcTheme ? window.JarcTheme.section() : '';
  const bindAppearance = () => { if (window.JarcTheme) window.JarcTheme.bind(); };

  // Your own settings. Email asking you to act is on unless you turn it off; reminder email is opt-in. Neither is sent
  // unless the server has email delivery enabled.
  async function openSettings() {
    open(`<div class="tagline">SETTINGS</div><h2>Your settings</h2>${appearanceSection()}<p>Loading…</p>`);
    bindAppearance();
    let prefs;
    try { prefs = await api('GET', '/api/v1/me/preferences'); }
    catch (err) { open(`<div class="tagline">SETTINGS</div><h2>Your settings</h2>${appearanceSection()}<div class="banner">${esc(message(err))}</div>`); return bindAppearance(); }
    const on = prefs.emailDelivery !== 'disabled';
    open(`<div class="tagline">SETTINGS</div><h2>Your settings</h2><p>Signed in as ${esc(me.displayName)} (${esc(me.email)}) · ${esc(me.role)}. Your role is set by an Admin.</p>
      ${appearanceSection()}
      <h3>Reminders</h3><p>Due-date reminders, overdue alerts, pending approvals, and escalations always appear in the app (the bell). Dates use ${esc((me.deadlines || {}).timezone || 'Asia/Manila')} time.</p>
      <h3>Email</h3><form id="prefs-form"><label class="task"><input type="checkbox" name="emailActions" ${prefs.emailActions ? 'checked' : ''} ${on ? '' : 'disabled'}>Email me when a request needs my action or is closed (assignment, meetings, agreements, completed work, corrections, closure)</label>
      <label class="task"><input type="checkbox" name="emailReminders" ${prefs.emailReminders ? 'checked' : ''} ${on ? '' : 'disabled'}>Also email me reminders and escalations</label>
      <p class="read-only">${prefs.emailDelivery === 'enabled' ? 'Email delivery is on for this workspace. Emails link to the request; you act in the app, and replies do not become comments.' : prefs.emailDelivery === 'test-only' ? '<b>Being tested:</b> email only reaches a few test accounts for now. Your choices are saved for when it opens to everyone.' : '<b>Not available:</b> email delivery is not set up for this workspace, so no emails are sent. Notifications appear in the app only.'}</p>
      ${on ? '<div class="actions"><button class="primary">Save settings</button></div>' : ''}</form>`);
    bindAppearance();
    $('#prefs-form').onsubmit = async e => {
      e.preventDefault();
      try { await api('PATCH', '/api/v1/me/preferences', { emailActions: e.target.elements.emailActions.checked, emailReminders: e.target.elements.emailReminders.checked }); toast('Settings saved'); close(); }
      catch (err) { toast(message(err)); }
    };
  }

  // A role or access change by an Admin applies on the server at once. This check brings the screens in line: when you
  // return to the page and once a minute while it is showing. A form with typed text is never discarded; the server
  // refuses anything no longer allowed, and the person sees why.
  const typing = () => { const o = document.querySelector('#overlay'); return Boolean(o && !o.hidden && typeof dialogDirty !== 'undefined' && dialogDirty); };
  async function checkAccount() {
    if (document.visibilityState !== 'visible') return;
    try {
      const res = await fetch('/api/v1/me', { credentials: 'same-origin' });
      if (res.status === 401) {
        if (typing()) return toast('Your session has ended. Copy any text you want to keep, then sign in again.');
        location.href = '/auth/signin';
        return;
      }
      const data = await res.json();
      if (data.user && data.user.role !== me.role) {
        if (typing()) return toast(`Your role is now ${data.user.role}. The page will update once you finish here.`);
        toast(`Your role is now ${data.user.role}. Reloading…`);
        setTimeout(() => location.reload(), 800);
      }
    } catch {}
  }
  document.addEventListener('visibilitychange', checkAccount);
  setInterval(checkAccount, 60000);

  async function api(method, url, body) {
    const res = await fetch(url, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 401) { location.href = '/auth/signin'; throw new Error('sign-in-required'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'request-failed');
    return data;
  }
  const message = err => ERRORS[err.message] || 'The change could not be saved. Please try again.';
  // Shared with users-admin.js (the Admin's Users pages), which loads next.
  window.JarcAccount = Object.freeze({ me, api, message, inspecting });

  // A Requestor sees a short welcome after signing in, saying what their role allows and how to ask for more. It shows
  // once per browser session until they choose "Don't show this message again", which this browser keeps for their
  // account. It only informs: roles are changed by an Admin, on the server.
  function welcome() {
    if (me.role !== 'Requestor' || inspecting) return;
    const hidden = `jarctech-welcome-off:${me.id}`, seen = `jarctech-welcome-seen:${me.id}`;
    try {
      if (localStorage.getItem(hidden) || sessionStorage.getItem(seen)) return;
      sessionStorage.setItem(seen, '1');
    } catch { return; }
    const opener = document.activeElement;
    const box = document.createElement('div');
    box.className = 'welcome-backdrop';
    box.innerHTML = `<div class="welcome-card" role="dialog" aria-modal="true" aria-labelledby="welcome-title" aria-describedby="welcome-text">
      <h2 id="welcome-title">Welcome, ${esc(me.displayName.split(/\s+/)[0] || me.displayName)}</h2>
      <p id="welcome-text">You are currently a regular user. If you need other roles or permissions, please submit a ticket. An admin will contact you as soon as possible.</p>
      <label class="welcome-hide"><input type="checkbox" id="welcome-hide"> Don't show this message again</label>
      <div class="welcome-actions"><button type="button" class="primary" id="welcome-ok">OK</button></div></div>`;
    document.body.appendChild(box);
    const card = box.querySelector('.welcome-card'), check = box.querySelector('#welcome-hide'), ok = box.querySelector('#welcome-ok');
    const done = () => {
      try { if (check.checked) localStorage.setItem(hidden, '1'); } catch { /* private browsing: it shows again next session */ }
      box.remove();
      if (opener && opener.isConnected && opener !== document.body && opener.focus) opener.focus();
    };
    ok.onclick = done;
    card.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); done(); }
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? check : ok).focus(); }
    });
    ok.focus();
  }
  welcome();
})();
