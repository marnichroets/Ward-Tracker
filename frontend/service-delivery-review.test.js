const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const window = {};
new Function('window', fs.readFileSync(path.join(__dirname,'service-issues.js'),'utf8'))(window);
const html = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');

async function main() {
  assert.match(html,/Record faults and follow-ups/);
  assert.doesNotMatch(html,/openProvincial(?:Demo|Login)|provincial-demo\.js/);
  assert.match(html,/id="phoLoginForm"/);
  const calls = [];
  const form = {dataset:{form:'issue-draft-form'},elements:Object.fromEntries(Object.entries({
    service:'water',supply:'bulk',area:'Hall',description:'No water',ward:'Ward 4',municipality:'Amahlathi',
    authority:'Amathole District Municipality',reported_external:'yes',reported:'2026-11-30T09:00',
    channel:'phone',reference:'',official:'',no_reference:'',
  }).map(([key,value]) => [key,{value,checked:key === 'no_reference'}]))};
  const draft = {id:'abc', version:1, area:'Hall', description:'No water', service:'water'};
  let fail = true;
  const ui = window.createServiceIssues({
    escape: value => String(value ?? ''), action: () => '', draw: () => {}, notify: () => {}, stamp: () => '',
    json: async (_ctx,url,method,body) => {
      calls.push({url,method,body});
      if (url.endsWith('/confirm') && fail) throw new Error('Confirmation failed');
      return draft;
    },
  });
  const ctx = {issueDraft:{request_id:'one'},leader:false};
  await assert.rejects(ui.formAction(ctx,form), /issue was saved/);
  assert.equal(ctx.issueDraft.id,'abc');
  assert.deepEqual(calls.map(call => [call.url,call.method]),[['/issues','POST'],['/issues/abc/confirm','POST']]);
  assert.equal(calls[1].body.reported_at,'2026-11-30T09:00:00+02:00');
  assert.equal(calls[1].body.no_reference,true);
  fail = false;
  await ui.formAction(ctx,form);
  assert.equal(calls[2].url,'/issues/abc');
  assert.equal(calls[2].method,'PUT');
  assert.equal(ctx.issueDraft,null);
  console.log('PHO entry points are absent and confirmation retries reuse the saved issue');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
