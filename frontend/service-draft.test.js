const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const window={};
class FakeFormData { constructor(form){this.form=form} get(key){return this.form[key]??''} }
new Function('window','FormData',fs.readFileSync(path.join(__dirname,'service-issues.js'),'utf8'))(window,FakeFormData);
const {model,authorityLocked}=window.createServiceIssues({});
const draft={service:'electricity',supply:'municipal',municipality:'Amahlathi',authority:'Amahlathi Local Municipality',hazard:false};
const fields={supply:'municipal',municipality:'Raymond Mhlaba',authority:draft.authority,ward:'Ward 2',area:'Demo village',description:'Power outage'};
let next=model(draft,fields);
assert.equal(next.authority,'Raymond Mhlaba Local Municipality');
assert.equal(next.area,fields.area);
assert.equal(next.description,fields.description);
assert.ok(authorityLocked(next));
next=model(next,{...fields,supply:'eskom',authority:next.authority});
assert.equal(next.authority,'Eskom');
assert.ok(authorityLocked(next));
next=model(next,{...fields,supply:'unknown',authority:'Eskom'});
assert.equal(next.authority,'');
assert.ok(!authorityLocked(next));
assert.equal(model(draft,{...fields,hazard:'on'}).hazard,true);
assert.equal(model({...draft,hazard:true},fields).hazard,false);
assert.equal(model({...draft,service:'water'},{...fields,hazard:'on'}).hazard,false);
console.log('Service draft routing and field preservation passed');

const {routing}=window.createServiceIssues({escape:v=>String(v??'')});
for(const [issue,expected] of [
 [{service:'electricity',supply:'unknown',municipality:'Raymond Mhlaba'},['electricity bill','select that supplier']],
 [{service:'electricity',supply:'municipal',municipality:'Raymond Mhlaba',authority:'Raymond Mhlaba Local Municipality'},['municipal electricity official','Raymond Mhlaba']],
 [{service:'electricity',supply:'eskom',authority:'Eskom'},['https://wa.me/27860037566','0860 037 566','72 hours']],
 [{service:'water',supply:'bulk',authority:'Amathole District Municipality'},['Amathole District Municipality']],
 [{service:'water',supply:'reticulation'},['Amathole District Municipality','Raymond Mhlaba Local Municipality']],
 [{service:'electricity',supply:'eskom',authority:'Eskom',hazard:true},['Immediate electrical danger','Do not wait 72 hours']]
]){const markup=routing({},issue);for(const value of expected)assert.ok(markup.includes(value),value);assert.ok(!markup.includes('Use your constituency'));assert.ok(!markup.includes('tel:'));assert.ok(!markup.includes('undefined'));if(issue.supply!=='eskom')assert.ok(!markup.includes('href='));}
assert.equal(model({service:'water',supply:'reticulation',municipality:'Raymond Mhlaba'},{...fields,supply:'reticulation',authority:'Raymond Mhlaba Local Municipality'}).authority,'Raymond Mhlaba Local Municipality');
console.log('Kevin-approved guidance, supplier selection, and exclusive WhatsApp channel passed');
