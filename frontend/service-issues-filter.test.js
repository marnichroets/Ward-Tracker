const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const window = {};
new Function('window',fs.readFileSync(path.join(__dirname,'service-issues.js'),'utf8'))(window);
const at = hours => new Date(Date.now() - hours * 3600000).toISOString();
const issues = [
  {id:'new-water',area:'New water',service:'water',created_at:at(1)},
  {id:'eligible',area:'Eskom eligible',service:'electricity',supply:'eskom',reported_at:at(73),created_at:at(73)},
  {id:'incomplete',area:'Incomplete overdue',service:'electricity',supply:'eskom',reported_at:at(80),created_at:at(80),eskom_missing:['reference','meter']},
  {id:'unconfirmed',area:'Unconfirmed complete',service:'electricity',supply:'eskom',reported_at:at(80),created_at:at(80),eskom_missing:[]},
  {id:'eskom-recent',area:'Eskom recent',service:'electricity',supply:'eskom',reported_at:at(71),created_at:at(71)},
  {id:'resolved',area:'Resolved water',service:'water',created_at:at(10),resolved_at:at(1)},
];
let html;
const ui = window.createServiceIssues({
  escape: value => String(value ?? ''),
  action: () => '',
  draw: (_ctx,_title,_subtitle,markup) => { html = markup; },
  json: async (_ctx,url) => url === '/issues' ? {issues} : {requests:[
    {id:'linked',issue_id:'eligible',status:'new',created_at:at(1)},
    {id:'legacy',area:'Legacy Eskom',status:'actioned',reported_at:at(90),created_at:at(1)},
  ]},
});
ui.list({token:'leader',leader:true}).then(() => {
  assert.match(html,/<dt>Total escalations<\/dt><dd>2<\/dd>/);
  assert.match(html,/<dt>Unresolved<\/dt><dd>2<\/dd>/);
  assert.match(html,/<dt>Resolved<\/dt><dd>0<\/dd>/);
  assert.match(html,/<dt>Awaiting Kevin<\/dt><dd>1<\/dd>/);
  assert.ok(html.indexOf('Eskom eligible') < html.indexOf('Legacy Eskom'));
  assert.doesNotMatch(html,/New water|Resolved water|Eskom recent|Incomplete overdue|Unconfirmed complete/);
  assert.doesNotMatch(html,/data-value="linked"|eskom-register/);
  console.log('Kevin sees only submitted escalations, linked requests counted once and unconfirmed issues excluded');
}).catch(error => { console.error(error); process.exitCode = 1; });
