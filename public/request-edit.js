/* The Requestor's own request: edit its details until it is assigned, and delete it until an Admin has reviewed it
   (still Submitted). After that, comments add details and Cancel request withdraws it, so the record stays.
   Works in the local demo, the inspection preview, and My workspace. The beta simulation can edit but not delete: its
   shared records have no deletion. In My workspace the server checks the account, the state, and the version again.
   Classic script loaded after records.js and before guide.js, which then places these sections. */
const canDeleteOwn = t => WorkflowCore.deletable(t) && (!shared || accounts);

function editRequestDialog(t) {
  // A value from an earlier list stays selectable while it is unchanged (the server accepts it the same way).
  const withCurrent = (list, value) => (value && !list.includes(value) ? [value, ...list] : list);
  open(`<div class="tagline">${esc(t.id)} · EDIT REQUEST</div><h2>Edit your request</h2>
    <p>You can change these details until the request is assigned. The change is recorded in the activity, and Admins are notified.</p>
    <form id="edit-request-form"><div class="field-grid">
      <label class="full">Request summary *<input name="title" required maxlength="150"></label>
      ${comboField({ label: 'Department', name: 'department', placeholder: 'Select department', options: withCurrent(WorkflowCore.DEPARTMENTS, t.department), missing: 'Select a department.', unknown: 'Select a department from the list.' })}
      <label>Requested target date *<input name="date" type="date" required></label>
      <label>Request type *<select name="type" required><option value="Ticket">Ticket: simple work</option><option value="Project">Project: requirements meeting and plan</option></select></label>
      ${comboField({ label: 'Request category', name: 'category', placeholder: 'Select request category', options: withCurrent(WorkflowCore.CATEGORIES, t.category), missing: 'Select a request category.', unknown: 'Select a request category from the list.' })}
      <label class="full">Request description *<textarea name="description" required></textarea></label>
      <label class="full">Acceptance criteria<textarea name="criteria"></textarea></label>
    </div><div class="actions"><button class="primary">Save changes</button><button type="button" class="secondary" id="edit-request-back">Back to request</button></div></form>`);
  const form = $('#edit-request-form');
  const values = { title: t.title, department: t.department, date: t.date, type: WorkflowCore.typeOf(t), category: t.category, description: t.description, criteria: t.criteria };
  for (const [name, value] of Object.entries(values)) form.elements[name].value = value || '';
  wireCombos(form);
  $('#edit-request-back').onclick = () => detail(t.id);
  form.onsubmit = e => {
    e.preventDefault();
    perform('ticket', t.id, 'edit-request', Object.fromEntries(new FormData(form)), () => { render(); detail(t.id); toast(`${t.id} updated`); });
  };
}

function deleteOwnDialog(t) {
  open(`<div class="tagline">${esc(t.id)} · DELETE REQUEST</div><h2>Delete this request?</h2>
    <p class="record-name"><b>${esc(t.id)}</b> · ${esc(t.title)}</p>
    <ul class="record-effects">
      <li>No Admin has reviewed it yet, so you can delete it, for example if it was a mistake or a duplicate.</li>
      <li>The request, its activity, and its attached files are removed.${accounts ? ' A minimal audit entry stays for Admins: its ID, who deleted it, and when.' : ''}</li>
      <li><b>This cannot be undone.</b> To keep a record of it instead, use <b>Cancel request</b>.</li>
    </ul>
    <div class="actions"><button class="primary danger-solid" id="delete-own-confirm">Delete ${esc(t.id)}</button><button type="button" class="secondary" id="delete-own-back">Back to request</button></div>`);
  $('#delete-own-back').onclick = () => detail(t.id);
  $('#delete-own-confirm').onclick = () => {
    const done = notices => {
      state.tickets = state.tickets.filter(x => x.id !== t.id);
      state.notices = notices || state.notices.filter(n => !String(n.text).startsWith(`${t.id} ·`));
      close(); render();
      toast(`${t.id} was deleted`);
    };
    if (shared) return server.discard(t).then(r => { if (r) done(r.notices); });
    if (!WorkflowCore.deletable(t)) return toast(`${t.id} has already been reviewed, so it can no longer be deleted. Cancel it instead.`);
    done();
    save();
  };
}

// Ticket details: Edit request and Delete request for the Requestor, at the end of the request details.
const detailBeforeRequestEdit = detail;
detail = function (id) {
  detailBeforeRequestEdit(id);
  const t = state.tickets.find(x => x.id === id);
  const section = $('[data-section="details"]');
  if (!t || !section || !isOwner(t) || !WorkflowCore.editable(t)) return;
  section.insertAdjacentHTML('beforeend', `<div class="actions request-edit-actions"><button class="secondary" id="edit-request">Edit request</button>${canDeleteOwn(t) ? '<button class="secondary danger" id="delete-own">Delete request</button>' : ''}</div><p class="read-only">${canDeleteOwn(t) ? 'You can edit this request until it is assigned, and delete it until an Admin reviews it.' : 'You can edit this request until it is assigned.'}</p>`);
  $('#edit-request').onclick = () => editRequestDialog(t);
  if ($('#delete-own')) $('#delete-own').onclick = () => deleteOwnDialog(t);
};
