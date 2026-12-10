/* The Requestor's own request: edit its details until it is assigned. After that, comments add details and Cancel request
   withdraws it, so the record stays. Only an Admin deletes a request (owner decision, 2026-12-10).
   Works in the local demo, the inspection preview, the beta simulation, and My workspace. In My workspace the server
   checks the account, the state, and the version again.
   Classic script loaded after records.js and before guide.js, which then places these sections. */
function editRequestDialog(t) {
  // A value from an earlier list stays selectable while it is unchanged (the server accepts it the same way).
  const withCurrent = (list, value) => (value && !list.includes(value) ? [value, ...list] : list);
  open(`<div class="tagline">${esc(t.id)} · EDIT REQUEST</div><h2>Edit your request</h2>
    <p>You can change these details until the request is assigned. The change is recorded in the activity, and Admins are notified.</p>
    <form id="edit-request-form"><div class="field-grid">
      <label class="full">Request summary *<input name="title" required maxlength="150"></label>
      ${comboField({ label: 'Department', name: 'department', placeholder: 'Select department', options: withCurrent(WorkflowCore.DEPARTMENTS, t.department), missing: 'Select a department.', unknown: 'Select a department from the list.' })}
      <label>Requested target date *<input name="date" type="date" required></label>
      <label>Request type *<select name="type" required><option value="Ticket">${WorkflowCore.TYPE_LABELS.Ticket}</option><option value="Project">${WorkflowCore.TYPE_LABELS.Project}</option></select></label>
      ${comboField({ label: 'Request category', name: 'category', placeholder: 'Select request category', options: withCurrent(WorkflowCore.CATEGORIES, t.category), missing: 'Select a request category.', unknown: 'Select a request category from the list.' })}
      <label>Subcategory<select name="subcategory"></select></label>
      <label class="full">Request description *<textarea name="description" required></textarea></label>
      ${t.criteria ? '<label class="full">Acceptance criteria<textarea name="criteria"></textarea></label>' : ''}
    </div><div class="actions"><button class="primary">Save changes</button><button type="button" class="secondary" id="edit-request-back">Back to request</button></div></form>`);
  const form = $('#edit-request-form');
  const values = { title: t.title, department: t.department, date: t.date, type: WorkflowCore.typeOf(t), category: t.category, description: t.description, criteria: t.criteria };
  for (const [name, value] of Object.entries(values)) if (form.elements[name]) form.elements[name].value = value || '';
  wireCombos(form);
  // The subcategories of the chosen category; the request's own earlier value stays while its category is unchanged.
  const category = form.elements.category, sub = form.elements.subcategory;
  let shownFor = null;
  function fillSubcategories() {
    const c = category.value;
    if (c === shownFor) return;
    const keep = shownFor === null ? t.subcategory || '' : sub.value;
    shownFor = c;
    const list = [...WorkflowCore.subcategoriesOf(c)];
    if (keep && c === t.category && keep === t.subcategory && !list.includes(keep)) list.unshift(keep);
    sub.innerHTML = list.length ? `<option value="">Select subcategory (optional)</option>${list.map(s => `<option>${esc(s)}</option>`).join('')}` : '<option value="">None for this category</option>';
    sub.disabled = !list.length;
    sub.value = list.includes(keep) ? keep : '';
  }
  category.addEventListener('input', fillSubcategories);
  category.addEventListener('change', fillSubcategories);
  fillSubcategories();
  $('#edit-request-back').onclick = () => detail(t.id);
  form.onsubmit = e => {
    e.preventDefault();
    perform('ticket', t.id, 'edit-request', Object.fromEntries(new FormData(form)), () => { render(); detail(t.id); toast(`${t.id} updated`); });
  };
}

// Ticket details: Edit request for the Requestor, first in Other actions, beside Cancel request.
const detailBeforeRequestEdit = detail;
detail = function (id) {
  detailBeforeRequestEdit(id);
  const t = state.tickets.find(x => x.id === id);
  if (!t || !isOwner(t) || !WorkflowCore.editable(t)) return;
  let more = $('[data-section="more"]');
  if (!more) {
    const details = $('[data-section="details"]');
    if (!details) return;
    details.insertAdjacentHTML('afterend', '<section data-section="more" data-title="Other actions"><div class="actions"></div></section>');
    more = $('[data-section="more"]');
  }
  more.querySelector('.actions').insertAdjacentHTML('afterbegin', '<button class="secondary" id="edit-request">Edit request</button>');
  more.insertAdjacentHTML('beforeend', '<p class="read-only" id="edit-request-note">You can edit this request until it is assigned.</p>');
  $('#edit-request').onclick = () => editRequestDialog(t);
};
