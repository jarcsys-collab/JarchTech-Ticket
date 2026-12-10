/* The new request form as a whole page in the main area (address #new-request), opened by ＋ New request.
   Layout, wording, subcategories, and their instructions as the owner set them (owner chat, 2026-12-10).
   The requestor name always comes from the signed-in account or the demo identity, and cannot be changed here.
   Signed-in mode adds attachments through window.requestFormExtras (workspace-features.js, loaded later).
   Classic script loaded after request-edit.js. The server checks every field again. */
(function () {
  const PAGE = 'new-request';
  const ONEDRIVE_POLICY = 'https://medicaltti-my.sharepoint.com/:b:/g/personal/rosalyn_deleon_jarcgroup_ph/cQoY-UBWFWdcS5R61NBLWPeaEgUD-0YP0CkiYgMEvVpw9xfcFQ';
  const warn = text => `<p class="note-warn">${text}</p>`;
  const steps = items => `<ol>${items.map(i => `<li>${i}</li>`).join('')}</ol>`;
  const APPROVAL = '<p>Hardware and software installation requests will go through approval.</p>';
  const MONDAY_DETAIL = '<p>Explain your request in detail, numbered or bulleted if the request is extensive or may take time to accomplish. For new projects, please attach process flow and your vision or draft for the board in Excel format. New projects will not proceed without process flows and Excel format.</p>';
  // Instructions shown under the category and subcategory (authored here, not user input).
  const CATEGORY_NOTES = {
    MONDAY: '<p><b>For Monday requests:</b></p>' + steps(['<b class="note-warn-inline">Include board links. Include usernames and/or emails of accounts.</b>', '<b class="note-warn-inline">Include board links and/or screenshots if applicable.</b>', 'Explain in detail your request.'])
  };
  const NOTES = {
    'NETWORK, HARDWARE, & SOFTWARE SUPPORT': {
      'EMAIL TRACE': '<p>For email trace requests, please include the following:</p>' + steps(['Recipient email', 'Sender email', 'Date sent or received'])
        + '<p>Please note that emails older than seven days may take time to retrieve, and even older emails may not be retrievable at all.</p><p>Report any unreceived emails immediately, ideally within seven days.</p>',
      'HARDWARE / SOFTWARE ISSUE': APPROVAL,
      'HARDWARE INSTALLATION': APPROVAL,
      'PASSWORD RESET': '<p>For Monday.com passwords, please go to the jarcgroup.monday.com login page and click <b>FORGOT PASSWORD</b>.</p><p>For other platforms, please indicate the platform (ex. BC or Office) and provide your email address or username. You are not allowed to request the password reset of the account of another employee.</p><p>Platforms not included in the password reset services: Adobe, Figma, PowerBI accounts, department Gmail accounts.</p>',
      'SOFTWARE REQUEST / INSTALLATION': APPROVAL,
      'PRINTER OR SCANNER CONNECTION / ISSUE': '<p><b>Printer and/or scanner re/connection requests</b></p>' + warn('If requesting for scanner re/connection, include the IP address of your computer.')
        + '<p>To find your IP address:</p>' + steps(['Go to Start, search for <b>Command Prompt</b>.', 'Run Command Prompt.', 'Type in the following command: IPCONFIG and press Enter.', 'The IP address is tagged as IPv4 and starts with 172. Include the IP address in your request.']),
      'USER ACCESS / REMOVAL': '<p>User access to platforms, emails and files of other users will go through approval.</p>',
      'LAPTOP RESET': `<p>Please ensure that all files are backed up to OneDrive before requesting a laptop reset. To see the related policy regarding mandatory use of OneDrive, <a href="${ONEDRIVE_POLICY}" target="_blank" rel="noopener noreferrer">click here</a>.</p>`
        + warn('By submitting this ticket you understand and agree that JARC Tech shall not be liable for any files lost during the laptop reset.')
    },
    MONDAY: {
      'USER ACCESS / REMOVAL': warn('Include the board link. State the purpose of your access request. Include the user of the account.'),
      'AUTOMATION MODIFICATION': MONDAY_DETAIL,
      'BOARD MODIFICATION / CHANGE REQUEST': MONDAY_DETAIL,
      EXTRACTION: warn('Include the board link. State the purpose of your extraction request.') + '<p>Reminders:</p>' + steps([
        '<b class="note-warn-inline">Please provide the link to your board.</b>',
        'For large boards, <b class="note-warn-inline">please filter first the range of data you wish to have exported</b>. We cannot filter your board for you. This is to ensure the correct extraction is provided to you.',
        'Some extractions may go through approval and may be denied.',
        'If requesting for a file for someone else, <b class="note-warn-inline">indicate the persons and emails to send the file to</b>.']),
      'NEW BOARD / PROJECT': MONDAY_DETAIL
    }
  };

  const frame = document.createElement('section');
  frame.id = 'request-page';
  frame.className = 'request-page';
  frame.hidden = true;
  frame.setAttribute('aria-labelledby', 'request-page-title');
  document.querySelector('main').insertBefore(frame, document.querySelector('#app'));
  let leaveArmedUntil = 0;
  const isOpen = () => !frame.hidden;
  const wanted = () => decodeURIComponent(location.hash.slice(1)) === PAGE;

  function route() {
    if (wanted() && !$('#new-ticket').disabled) { if (!isOpen()) draw(); return; }
    if (wanted()) history.replaceState(null, '', location.pathname + location.search); // recovery mode: no new requests
    hide();
  }
  function hide() {
    document.documentElement.classList.remove('request-page-open');
    frame.hidden = true; frame.innerHTML = ''; leaveArmedUntil = 0;
  }
  // Draws at once (pushState fires no hashchange), so the form is ready as soon as the button is chosen.
  function show() {
    if ($('#new-ticket').disabled) return;
    if (!wanted()) history.pushState(null, '', '#' + PAGE);
    if (!isOpen()) draw();
  }
  function leave() { history.pushState(null, '', location.pathname + location.search); hide(); }
  // Typed text is not thrown away on the first Back.
  function typed() {
    const form = frame.querySelector('#request-form');
    if (!form) return false;
    const filled = ['title', 'date', 'description'].some(n => form.elements[n] && form.elements[n].value.trim());
    return filled || (extras && extras.ids().length > 0);
  }
  function back() {
    if (typed() && Date.now() > leaveArmedUntil) {
      leaveArmedUntil = Date.now() + 6000;
      return toast('You have text that is not saved. Choose Back again within a few seconds to discard it.');
    }
    leave(); render();
  }

  let extras = null, guidedReady = false;
  // The same required markers and error list as forms in the dialog (guide.js, loaded after this file).
  function guided() {
    if (typeof enhanceForms !== 'function') return;
    if (!guidedReady) { installGuidedForms(frame); guidedReady = true; }
    enhanceForms(frame);
  }
  function draw() {
    document.documentElement.classList.add('request-page-open');
    frame.hidden = false;
    const labels = WorkflowCore.TYPE_LABELS;
    frame.innerHTML = `<div class="admin-page-head"><div><div class="eyebrow">JARC TECHNOLOGIES HELPDESK</div><h1 id="request-page-title" tabindex="-1">How can we help?</h1>
        <p>You may describe your request in English, Tagalog, Bisaya, or Ilocano.</p></div>
        <button class="secondary" id="request-back" type="button">← Back to requests</button></div>
      <form id="request-form" class="request-page-form"><div class="field-grid">
        <label class="full">Request summary *<input name="title" required maxlength="150" placeholder="A short, clear title for your request"></label>
        <label>Requested target date *<input name="date" type="date" required></label>
        <label class="row-start">Requestor name<input name="name" value="${esc(requestorName)}" readonly aria-describedby="requestor-name-hint"><small class="read-only" id="requestor-name-hint">From your account. It cannot be changed here.</small></label>
        ${comboField({ label: 'Department', name: 'department', placeholder: 'Select department', options: WorkflowCore.DEPARTMENTS, missing: 'Select a department.', unknown: 'Select a department from the list.' })}
        <p class="full request-type-help">A <b>${labels.Ticket}</b> Ticket is simple work with no mandatory meeting or project plan. A <b>Project</b> starts with a requirements meeting and an agreement you confirm, then a dated timeline. Your target date is a requested date; a Project's agreed delivery date is set in its timeline.</p>
        <label class="row-start">Request type *<select name="type" required><option value="" disabled selected hidden>Choose ${labels.Ticket} or ${labels.Project}</option><option value="Ticket">${labels.Ticket}</option><option value="Project">${labels.Project}</option></select></label>
        <div class="row-start">${comboField({ label: 'Request category', name: 'category', placeholder: 'Select request category', options: WorkflowCore.CATEGORIES, missing: 'Select a request category.', unknown: 'Select a request category from the list.' })}</div>
        <label>Subcategory<select name="subcategory" disabled><option value="">Choose a category first</option></select></label>
        <div class="full subcategory-notes" id="subcategory-notes" aria-live="polite" hidden></div>
        <label class="full">Request description *<textarea name="description" required placeholder="What do you need, and why? Include the expected outcome."></textarea></label>
      </div>
      <div class="actions"><button class="primary">Submit request →</button></div></form>`;
    const form = frame.querySelector('#request-form');
    wireCombos(form);
    guided();
    const category = form.elements.category, sub = form.elements.subcategory, notes = frame.querySelector('#subcategory-notes');
    function showNotes() {
      const c = category.value, html = (CATEGORY_NOTES[c] || '') + ((NOTES[c] || {})[sub.value] || '');
      notes.innerHTML = html ? `<h3>${esc(c)} requests</h3>${html}` : '';
      notes.hidden = !html;
    }
    let shownFor = null;
    function fillSubcategories() {
      const c = WorkflowCore.CATEGORIES.includes(category.value) ? category.value : '';
      if (c === shownFor) return showNotes();
      shownFor = c;
      const list = WorkflowCore.subcategoriesOf(c);
      sub.innerHTML = !c ? '<option value="">Choose a category first</option>'
        : list.length ? `<option value="">Select subcategory (optional)</option>${list.map(s => `<option>${esc(s)}</option>`).join('')}` : '<option value="">None for this category</option>';
      sub.disabled = !list.length;
      showNotes();
    }
    category.addEventListener('input', fillSubcategories);
    category.addEventListener('change', fillSubcategories);
    sub.addEventListener('change', showNotes);
    extras = typeof window.requestFormExtras === 'function' ? window.requestFormExtras(form, form.querySelector('.actions')) : null;
    frame.querySelector('#request-back').onclick = back;
    form.onsubmit = e => {
      e.preventDefault();
      if (extras && extras.busy()) return toast('Wait for the uploads to finish, or remove them.');
      const input = Object.fromEntries(new FormData(form));
      if (extras) input.attachments = extras.ids();
      createRecord('ticket', null, input, id => { leave(); view = 'Tickets'; render(); toast(`${id} created successfully`); });
    };
    window.scrollTo(0, 0);
    frame.querySelector('#request-page-title').focus({ preventScroll: true });
  }

  window.addEventListener('hashchange', route);
  // Choosing Tickets or Projects in the sidebar, or another demo role, leaves the page.
  document.querySelector('#nav').addEventListener('click', e => { if (isOpen() && e.target.closest('button')) leave(); });
  const demoRole = document.querySelector('#demo-role');
  if (demoRole) demoRole.addEventListener('change', () => { if (isOpen()) leave(); });
  $('#new-ticket').onclick = show;
  window.RequestPage = Object.freeze({ show, isOpen });
  // A direct link opens the page once every script (guide.js included) has loaded.
  if (wanted()) document.addEventListener('DOMContentLoaded', route);
})();
