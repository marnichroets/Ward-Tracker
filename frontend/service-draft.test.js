const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const window = {};
const source = path.join(__dirname, 'service-issues.js');
new Function('window', fs.readFileSync(source, 'utf8'))(window);

const initial = {service:'water', supply:'unknown', municipality:'Amahlathi', ward:'Ward 4', area:'Hall', description:'No water'};
const elements = Object.fromEntries(Object.entries({
  ...initial, authority:'', reported_external:'no', reported:'', channel:'phone', reference:'', meter:'',
  no_reference:'', supplier_confirmed:'', hazard:'',
}).map(([name,value]) => [name,{value,checked:false}]));
const nodes = {};
const form = {elements, querySelector(selector) { return nodes[selector] ||= {}; }};
let markup = '';
const ui = window.createServiceIssues({
  escape: value => String(value ?? '').replaceAll('<','&lt;'),
  action: (name,label) => `<button data-action="${name}">${label}</button>`,
  draw: (_ctx,_title,_subtitle,windowMarkup) => { markup = windowMarkup; },
});
const ctx = {issue:initial, root:{querySelector:() => form}};
ui.click(ctx,{dataset:{sd:'issue-edit'}}).catch(error => { console.error(error); process.exitCode = 1; });
assert.ok(markup.includes('Save issue'));
assert.ok(markup.includes('Reported to the authority?'));
assert.ok(markup.includes('Attach evidence (optional)'));
assert.ok(!markup.includes('issue-copy'));
assert.equal(nodes['.sd-report-fields'].hidden,true);
assert.match(nodes['.sd-routing-live'].innerHTML,/bulk supply or local pipes/);

elements.supply.value = 'bulk';
ui.change(ctx,form,'supply');
assert.equal(elements.authority.value,'Amathole District Municipality');
assert.ok(nodes['.sd-authority-field'].hidden);
elements.supply.value = 'reticulation';
ui.change(ctx,form,'supply');
assert.equal(elements.authority.value,'');
assert.ok(!nodes['.sd-authority-field'].hidden);

elements.service.value = 'electricity';
elements.supply.value = 'municipal';
ui.change(ctx,form,'supply');
assert.equal(elements.authority.value,'Amahlathi Local Municipality');
assert.ok(elements.supplier_confirmed.required);
assert.match(nodes['.sd-routing-live'].innerHTML,/municipal electricity official/);

elements.supply.value = 'eskom';
elements.reported_external.value = 'yes';
ui.change(ctx,form,'supply');
assert.equal(elements.channel.value,'whatsapp');
assert.equal(elements.channel.disabled,true);
assert.ok(!nodes['.sd-report-fields'].hidden);
assert.match(nodes['.sd-routing-live'].innerHTML,/https:\/\/wa.me\/27860037566/);
assert.match(nodes['.sd-routing-live'].innerHTML,/72 hours/);
elements.hazard.checked = true;
ui.change(ctx,form,'hazard');
assert.match(nodes['.sd-routing-live'].innerHTML,/emergency services immediately/);
assert.doesNotMatch(nodes['.sd-routing-live'].innerHTML,/72 hours/);
assert.equal(elements.description.value,'No water');
assert.equal(elements.area.value,'Hall');
console.log('One-form routing, optional evidence and electricity safety passed');
