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
 [{service:'electricity',supply:'unknown',municipality:'Raymond Mhlaba'},['tel:+27466457426','https://wa.me/27860037566']],
 [{service:'electricity',supply:'unknown',municipality:'Amahlathi'},['tel:+27436835063','https://wa.me/27860037566']],
 [{service:'electricity',supply:'unknown'},['tel:+27466457426','tel:+27436835063','https://wa.me/27860037566']],
 [{service:'electricity',supply:'municipal',authority:'Raymond Mhlaba Local Municipality'},['tel:+27466457426']],
 [{service:'electricity',supply:'municipal',authority:'Amahlathi Local Municipality'},['tel:+27436835063']],
 [{service:'electricity',supply:'eskom',authority:'Eskom'},['https://wa.me/27860037566','tel:+27860037566','72 hours']],
 [{service:'water',supply:'bulk',authority:'Amathole District Municipality'},['tel:+27437014000']],
 [{service:'water',supply:'reticulation',authority:'Amathole District Municipality'},['tel:+27437014000']],
 [{service:'electricity',supply:'eskom',authority:'Eskom',hazard:true},['tel:112','tel:+27860037566','Do not wait']]
]){const markup=routing({},issue);for(const expectedText of expected)assert.ok(markup.includes(expectedText),expectedText);assert.ok(!markup.includes('Use your constituency'));assert.ok(!markup.includes('undefined'));}
console.log('Official contacts, unidentified supplier, water routing and hazard instructions passed');
