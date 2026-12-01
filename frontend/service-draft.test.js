const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const window = {};
new Function('window', 'personArea', readFileSync(join(__dirname, 'service-issues.js'), 'utf8'))(
  window, {ward:'Ward 4', municipality:'Amahlathi'},
);

async function testGuidedRecord() {
  let markup;
  let form;
  let saved;
  const ui = window.createServiceIssues({
    escape: value => String(value ?? '').replaceAll('<', '&lt;'),
    action: (_name, label) => `<button>${label}</button>`,
    draw: (_ctx, _title, _subtitle, body) => { markup = body; },
    stamp: () => '',
    notify: (_ctx, notice) => assert.equal(notice, 'Issue recorded'),
    json: async (_ctx, path, method, body) => {
      if (method === 'POST') {
        assert.equal(path, '/issues');
        saved = {...body, id:'record'};
      }
      return saved;
    },
  });
  const ctx = {root:{querySelector: selector => selector === '#sd-guide-question' ? null : form}};
  const click = (sd, value) => ui.click(ctx, {dataset:{sd,value}});
  await click('issue-new');
  assert.match(markup, /Which service is affected\?/);
  assert.match(markup, />Water<.*>Electricity</);
  assert.doesNotMatch(markup, /<input/);
  await click('issue-service','electricity');
  assert.match(markup,/Check the electricity bill or prepaid receipt/);
  await click('issue-supply','eskom');
  assert.match(markup,/https:\/\/wa.me\/27860037566/);
  assert.match(markup,/Amahlathi/);
  assert.doesNotMatch(markup,/type="file"|name="hazard"|name="reference"/);
  form = {dataset:{form:'issue-draft-form'},elements:[
    {name:'description',value:'No electricity'}, {name:'area',value:'Synthetic hall'},
  ]};
  await click('issue-back');
  await click('issue-supply','eskom');
  assert.match(markup,/value="Synthetic hall"/);
  assert.match(markup,/>No electricity<\/textarea>/);
  await ui.formAction(ctx, form);
  assert.match(markup,/Have you already reported it\?/);
  await click('issue-reported','yes');
  assert.match(markup,/Eskom WhatsApp/);
  assert.doesNotMatch(markup,/name="channel"|name="official"/);
  assert.match(markup, /id="sd-reported"[^>]+required/);
  form.elements = [{name:'reported',value:''}];
  await assert.rejects(ui.formAction(ctx, form), /Enter the original reporting date and time/);
  form.elements[0].value = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 16);
  await assert.rejects(ui.formAction(ctx, form), /cannot be in the future/);
  assert.equal(saved, undefined);
  form.elements = [{name:'reported',value:new Date(Date.now() - 3600000).toISOString().slice(0, 16)}, {name:'reference',value:'FICT-82'}];
  await ui.formAction(ctx, form);
  assert.equal(saved.report.channel, 'whatsapp');
  assert.equal(saved.report.reference, 'FICT-82');
  assert.equal(saved.area, 'Synthetic hall');
  assert.equal(saved.ward, 'Ward 4');
  assert.equal(saved.authority, 'Eskom');
  assert.equal(saved.supplier_confirmed, true);
  assert.equal(ctx.issueDraft, null);
  console.log('Guided recording, backward navigation and atomic save passed');
}
testGuidedRecord().catch(error => { console.error(error); process.exitCode = 1; });
