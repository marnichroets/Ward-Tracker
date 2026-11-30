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
assert.equal(model(draft,fields).hazard,false);
assert.equal(model({...draft,hazard:true},fields).hazard,false);
assert.equal(model({...draft,service:'water'},{...fields,hazard:'on'}).hazard,false);
console.log('Service draft routing and field preservation passed');
const renderedElectricity = [];
const electricityUi = window.createServiceIssues({escape:v=>String(v??''),action:(name,label)=>`<button data-action="${name}">${label}</button>`,draw:(ctx,title,subtitle,html)=>renderedElectricity.push({title,subtitle,html})});
electricityUi.open({});
const electricityStartMarkup = renderedElectricity.at(-1).html;
assert.ok(electricityStartMarkup.includes('Power outage or electricity supply problem'));
electricityUi.draftForm({issueDraft:{service:'electricity',supply:'unknown',authority:'',hazard:false,municipality:'Raymond Mhlaba',area:'Village',description:'Power is off'}});
const electricityMarkup = renderedElectricity.at(-1).html;
assert.ok(!electricityMarkup.includes('Immediate electrical danger'));
assert.ok(!electricityMarkup.includes('exposed live wires'));
assert.ok(!electricityMarkup.includes('Keep clear and report immediately'));
assert.ok(!electricityMarkup.includes('name="hazard"'));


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

const rendered=[];
const ui=window.createServiceIssues({escape:v=>String(v??'').replaceAll('<','&lt;'),action:(name,label)=>`<button data-action="${name}">${label}</button>`,draw:(ctx,title,subtitle,html)=>rendered.push({title,html})});
for(const [draft,showsCopy] of [
 [{service:'water',supply:'unknown',authority:'',municipality:'Raymond Mhlaba',area:'Village',description:'No water'},false],
 [{service:'water',supply:'bulk',authority:'Amathole District Municipality',municipality:'Raymond Mhlaba',area:'Village',description:'No water'},true],
 [{service:'water',supply:'reticulation',authority:'',municipality:'Raymond Mhlaba',area:'Village',description:'Burst pipe'},false],
 [{service:'water',supply:'reticulation',authority:'Raymond Mhlaba Local Municipality',municipality:'Raymond Mhlaba',area:'Village',description:'Burst pipe'},true]
]){ui.draftForm({issueDraft:draft});const html=rendered.at(-1).html;assert.equal(html.includes('data-action="issue-copy-draft"'),showsCopy);assert.ok(!html.includes('Copy message for authority'));if(showsCopy){assert.ok(html.includes('Copy report text'));assert.ok(html.includes('Paste it into your own message'));assert.ok(html.includes('app does not send it'));}else assert.ok(html.includes('Choose the correct supply and responsible authority'));}
console.log('Copy-report action is explained and only appears after supplier/authority selection');
