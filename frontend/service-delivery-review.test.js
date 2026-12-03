const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const window = {};
new Function('window', fs.readFileSync(path.join(__dirname,'service-issues.js'),'utf8'))(window);
const html = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');

async function main() {
  assert.match(html,/Record faults and follow-ups/);
  // PHO stays off the public landing screen. The synthetic dataset is loaded
  // on the dedicated /pho route; it is not a credential or live-data entry point.
  assert.doesNotMatch(html,/id="openProvincial(?:Demo|Login)"/);
  assert.match(html,/src="\.\/provincial-demo\.js"/);
  assert.match(html,/id="phoLoginForm"/);
  const calls = [];
  const form = {dataset:{form:'issue-draft-form'},elements:[
    {name:'reported', value:'2026-11-30T09:00'},
    {name:'no_reference', type:'checkbox', checked:true},
  ]};
  const draft = {id:'abc', version:1, area:'Hall', description:'No water', service:'water'};
  let fail = true;
  const ui = window.createServiceIssues({
    escape: value => String(value ?? ''), action: () => '', draw: () => {}, notify: () => {}, stamp: () => '',
    json: async (_ctx,url,method,body) => {
      calls.push({url,method,body});
      if (method === 'POST' && fail) throw new Error('Save failed');
      return draft;
    },
  });
  const ctx = {issueDraft:{request_id:'one', step:4, service:'water', supply:'bulk', area:'Hall',
    description:'No water', ward:'Ward 4', municipality:'Amahlathi'}, leader:false};
  await assert.rejects(ui.formAction(ctx, form), /Save failed/);
  assert.equal(ctx.issueDraft.request_id, 'one');
  assert.deepEqual(calls.map(call => [call.url,call.method]), [['/issues','POST']]);
  assert.equal(calls[0].body.report.reported_at, '2026-11-30T09:00:00+02:00');
  assert.equal(calls[0].body.report.no_reference, true);
  fail = false;
  await ui.formAction(ctx, form);
  assert.deepEqual(calls[1], calls[0]);
  assert.equal(calls[2].url, '/issues/abc');
  assert.equal(ctx.issueDraft, null);
  console.log('PHO entry points stay private and a failed atomic save keeps its retry key');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
