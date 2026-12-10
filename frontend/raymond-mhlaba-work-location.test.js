const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync(require('path').join(__dirname,'index.html'),'utf8');

for (const id of ['fOtherWorkLocation','fWorkLocationMode','fOtherWorkFields',
  'fWorkMunicipality','fWorkCustomMunicipalityField','fWorkCustomMunicipality','fWorkWard']) {
  assert.ok(html.includes('id="'+id+'"'), 'missing location input '+id);
}
assert.ok(html.includes('<option value="other">Outside my assigned area (any municipality / ward)</option>'));
assert.ok(html.includes('work_municipality: externalWork ? workMunicipality : null'));
assert.ok(html.includes("work_ward: externalWork ? 'Ward ' + Number(workWard) : null"));

function extract(name){
  const start = html.indexOf('function '+name+'(');
  assert.ok(start >= 0, 'missing '+name);
  let index = html.indexOf('{',start), depth=0;
  for (let i=index;i<html.length;i++){
    if(html[i]==='{') depth++;
    if(html[i]==='}' && --depth===0)return html.slice(start,i+1);
  }
  throw Error('unclosed '+name);
}

function run(municipality, activity, mode, municipalityChoice){
  const elements = Object.fromEntries([
    'fActivity','fWorkLocationMode','fOtherWorkLocation','fOtherWorkFields',
    'fWorkMunicipality','fWorkCustomMunicipalityField','fWardChoiceField',
  ].map(id=>[id,{hidden:false,value:''}]));
  elements.fActivity.value=activity;
  elements.fWorkLocationMode.value=mode;
  elements.fWorkMunicipality.value=municipalityChoice;
  const source = [
    'const $ = id => elements[id];',
    'let activeCampaign = null;',
    'let personConfirmedWards = ["Ward 1","Ward 3"];',
    'let personArea = {municipality: municipality};',
    extract('isOversightForm'),
    extract('canUseOtherWorkLocation'),
    extract('isOtherWorkLocation'),
    extract('updateOtherWorkLocationFields'),
    'updateOtherWorkLocationFields();',
    'return elements;',
  ].join('\n');
  return new Function('elements','municipality',source)(elements,municipality);
}

let el=run('Raymond Mhlaba','Door to Door','other','other');
assert.equal(el.fOtherWorkLocation.hidden,false);
assert.equal(el.fOtherWorkFields.hidden,false);
assert.equal(el.fWorkCustomMunicipalityField.hidden,false);
assert.equal(el.fWardChoiceField.hidden,true);
el=run('Raymond Mhlaba','Door to Door','assigned','');
assert.equal(el.fOtherWorkFields.hidden,true);
assert.equal(el.fWardChoiceField.hidden,false);
el=run('Amahlathi','Door to Door','other','Raymond Mhlaba');
assert.equal(el.fOtherWorkLocation.hidden,true);
assert.equal(el.fOtherWorkFields.hidden,true);
el=run('Raymond Mhlaba','Oversight','other','Amahlathi');
assert.equal(el.fOtherWorkLocation.hidden,true);
assert.equal(el.fOtherWorkFields.hidden,true);

console.log('Raymond Mhlaba external activity location visibility tests passed');
