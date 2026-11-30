async function main() {
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const htmlSource = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const issueSource = fs.readFileSync(path.join(__dirname, 'service-issues.js'), 'utf8');
const window = {};
class FakeFormData {
  constructor(form) { this.form = form; }
  get(key) { return this.form[key] ?? ''; }
  has(key) { return Object.prototype.hasOwnProperty.call(this.form, key); }
}
new Function('window', 'FormData', issueSource)(window, FakeFormData);

const escape = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const action = (name, label) => `<button data-action="${name}">${label}</button>`;
const stamp = value => value ? new Date(value).toISOString() : '';
const makeUi = options => window.createServiceIssues({
  escape,
  action,
  stamp,
  draw: options.draw || (() => {}),
  json: options.json || (async () => ({})),
  notify: options.notify || (() => {}),
  login: () => {},
  copy: async () => {},
  raw: async () => {},
});

// The home screen must describe what the councillor can actually do.
assert.ok(htmlSource.includes('<small>Report faults and track follow-ups</small>'));
assert.ok(!htmlSource.includes('Find contacts, prepare and track reports'));

// Saving step 1 records the fault in Ward Tracker; it does not submit it externally.
{
  let rendered = '';
  const ui = makeUi({ draw: (_ctx, _title, _subtitle, markup) => { rendered = markup; } });
  ui.draftForm({ issueDraft: {
    service: 'water', supply: 'unknown', authority: '', municipality: 'Raymond Mhlaba',
    ward: 'Ward 4', area: 'Village A', description: 'No water',
  } });
  assert.ok(rendered.includes('Save fault details'));
  assert.ok(!rendered.includes('Continue to log report'));
}

// Changing the supplier updates the copy action immediately without losing typed details.
{
  const draft = {
    service: 'water', supply: 'unknown', authority: '', municipality: 'Raymond Mhlaba',
    ward: 'Ward 4', area: 'Village A', description: 'No water',
  };
  const nodes = {
    '.sd-supplier-confirmation': { hidden: true },
    '.sd-authority-field': { hidden: true },
    '.sd-location-name': { textContent: '' },
    '.sd-approved-link': { hidden: false },
    '.sd-routing-live': { innerHTML: '' },
    '.sd-report-actions': { innerHTML: '' },
    '.sd-copy-help': { textContent: '' },
  };
  const form = {
    dataset: { form: 'issue-draft-form' },
    supply: 'bulk', municipality: 'Raymond Mhlaba', ward: 'Ward 4', authority: '',
    area: 'Village A', description: 'No water',
    elements: { authority: { value: '', readOnly: false }, supplier_confirmed: { checked: false, required: false } },
    querySelector(selector) { return nodes[selector]; },
  };
  const ui = makeUi({});
  ui.change({ issueDraft: draft }, form, 'supply');
  assert.ok(nodes['.sd-report-actions'].innerHTML.includes('data-action="issue-copy-draft"'));
  assert.ok(nodes['.sd-report-actions'].innerHTML.includes('Copy report text'));
  assert.ok(nodes['.sd-copy-help'].textContent.includes('Paste it into your own message'));
  assert.equal(draft.area, 'Village A');
  assert.equal(draft.description, 'No water');
  assert.equal(draft.authority, 'Amathole District Municipality');
}

// Leadership has a dedicated due filter/count; the oldest overdue report appears first.
{
  const now = Date.now();
  const ago = hours => new Date(now - hours * 60 * 60 * 1000).toISOString();
  const ahead = hours => new Date(now + hours * 60 * 60 * 1000).toISOString();
  const issues = [
    { id: 'due-oldest', area: 'Oldest due report', service: 'water', supply: 'bulk', authority: 'Amathole District Municipality', owner_name: 'Councillor A', municipality: 'Raymond Mhlaba', ward: 'Ward 1', reported_at: ago(96), followup_at: ago(72), history: [] },
    { id: 'due-newer', area: 'Newer due report', service: 'electricity', supply: 'municipal', authority: 'Raymond Mhlaba Local Municipality', owner_name: 'Councillor B', municipality: 'Raymond Mhlaba', ward: 'Ward 2', reported_at: ago(48), followup_at: ago(2), history: [] },
    { id: 'not-due', area: 'Future follow-up', service: 'water', supply: 'bulk', authority: 'Amathole District Municipality', owner_name: 'Councillor C', municipality: 'Amahlathi', ward: 'Ward 3', reported_at: ago(24), followup_at: ahead(24), history: [] },
    { id: 'resolved', area: 'Resolved overdue report', service: 'water', supply: 'bulk', authority: 'Amathole District Municipality', owner_name: 'Councillor D', municipality: 'Amahlathi', ward: 'Ward 4', reported_at: ago(96), followup_at: ago(72), resolved_at: ago(1), history: [] },
    { id: 'draft', area: 'Unreported draft', service: 'water', supply: 'unknown', authority: '', owner_name: 'Councillor E', municipality: 'Amahlathi', ward: 'Ward 5', history: [] },
  ];
  let rendered = '';
  const ui = makeUi({
    draw: (_ctx, _title, _subtitle, markup) => { rendered = markup; },
    json: async (_ctx, endpoint) => endpoint === '/issues'
      ? { issues, summary: {} }
      : { summary: { new: 0, actioned: 0 }, requests: [] },
  });
  const ctx = { token: 'leader-test-token', leader: true, issueFilter: 'due', issueQuery: {} };
  await ui.list(ctx);
  assert.ok(rendered.includes('data-value="due" aria-pressed="true">Follow-up due <strong>2</strong>'));
  const oldest = rendered.indexOf('Oldest due report · Water');
  const newer = rendered.indexOf('Newer due report · Electricity');
  assert.ok(oldest >= 0 && newer > oldest, 'oldest overdue report must appear before newer overdue report');
  assert.ok(!rendered.includes('Future follow-up · Water'));
  assert.ok(!rendered.includes('Resolved overdue report · Water'));
  assert.ok(!rendered.includes('Unreported draft · Water'));
}

// Escalation copy and confirmation must describe the actual queue behaviour.
{
  const ago = hours => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const issue = {
    id: 'eskom-issue', service: 'electricity', supply: 'eskom', authority: 'Eskom',
    area: 'Village B', description: 'Power outage', municipality: 'Raymond Mhlaba',
    ward: 'Ward 6', owner_name: 'Councillor A', reported_at: ago(96),
    followup_at: ago(24), channel: 'whatsapp', reference: 'ESK-123',
    meter: '123456789', hazard: false, history: [], has_evidence: true, version: 1,
  };
  let rendered = '';
  const notices = [];
  const calls = [];
  const ui = makeUi({
    draw: (_ctx, _title, _subtitle, markup) => { rendered = markup; },
    notify: (_ctx, message) => notices.push(message),
    json: async (_ctx, endpoint, method, body) => {
      calls.push({ endpoint, method, body });
      if (endpoint === '/issues/eskom-issue') return issue;
      if (endpoint === '/issues/eskom-issue/escalate') return { id: 'queue-item', status: 'new' };
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    },
  });
  const ctx = { token: 'councillor-test-token', leader: false };
  await ui.click(ctx, { dataset: { sd: 'issue-detail', value: issue.id } });
  assert.ok(rendered.includes('Submit to Kevin’s escalation queue'));
  assert.ok(rendered.includes('This adds the request to Kevin’s Ward Tracker queue for review.'));
  assert.ok(rendered.includes('Kevin must open Ward Tracker to see it; no WhatsApp or email notification is sent.'));
  assert.ok(!rendered.includes('Send escalation request to Kevin'));

  issue.escalation = { status: 'new' };
  await ui.click(ctx, { dataset: { sd: 'issue-detail', value: issue.id } });
  assert.ok(rendered.includes('Added to Kevin’s Ward Tracker queue. Awaiting his review.'));
  assert.ok(!rendered.includes('Sent to Kevin. Awaiting his action.'));
  issue.escalation = null;

  const form = {
    dataset: { form: 'issue-escalate' },
    meter: issue.meter,
    reference: issue.reference,
    ward: issue.ward,
    municipality: issue.municipality,
  };
  await ui.formAction(ctx, form);
  assert.ok(calls.some(call => call.endpoint === '/issues/eskom-issue/escalate' && call.method === 'POST'));
  assert.ok(notices.includes('Escalation request added to Kevin’s Ward Tracker queue.'));
}

console.log('Service Delivery wording, overdue leadership filter, prioritisation and escalation queue clarity passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
