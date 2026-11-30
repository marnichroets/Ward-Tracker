const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const window = {};
new Function('window',fs.readFileSync(path.join(__dirname,'service-issues.js'),'utf8'))(window);
const at = hours => new Date(Date.now() - hours * 3600000).toISOString();
const issues = [
  {id:'new-water',area:'New water',service:'water',created_at:at(1)},
  {id:'eligible',area:'Eskom eligible',service:'electricity',supply:'eskom',reported_at:at(73),created_at:at(73)},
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
  assert.match(html,/<dt>Total issues<\/dt><dd>5<\/dd>/);
  assert.match(html,/<dt>Unresolved<\/dt><dd>4<\/dd>/);
  assert.match(html,/<dt>Resolved<\/dt><dd>1<\/dd>/);
  assert.match(html,/<dt>Eskom unresolved 72\+ hours<\/dt><dd>2<\/dd>/);
  assert.ok(html.indexOf('Eskom eligible') < html.indexOf('Legacy Eskom'));
  assert.ok(html.indexOf('Legacy Eskom') < html.indexOf('New water'));
  assert.doesNotMatch(html,/data-value="linked"|eskom-register/);
  console.log('Kevin sees one issue list, linked requests counted once and urgent Eskom first');
}).catch(error => { console.error(error); process.exitCode = 1; });
