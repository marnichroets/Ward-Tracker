const assert = require('assert');
const fs = require('fs');
const html = fs.readFileSync(require('path').join(__dirname, 'index.html'), 'utf8');

// The oversight flow has one visit-ward field, not the roster assignment picker.
const municipalities = ['Amahlathi', 'Raymond Mhlaba'];
for (const name of municipalities) {
  assert.ok(html.includes('<option value="' + name + '">' + name + '</option>'), 'missing municipality: ' + name);
}
assert.ok(html.includes('<option value="other">Other municipality (outside Ntsikana)</option>'));
assert.ok(html.includes('id="fOversightOtherMunicipality"'));
assert.ok(html.includes('id="fOversightWard"'));
assert.ok(html.includes("$('fWardChoiceField').hidden = enabled || isOtherWorkLocation() || personConfirmedWards.length <= 1;"));

function extract(name) {
  const marker = 'function ' + name + '(';
  const start = html.indexOf(marker);
  assert.ok(start >= 0, 'missing function ' + name);
  const brace = html.indexOf('{', start);
  let depth = 0, end = brace;
  for (; end < html.length; end++) {
    if (html[end] === '{') depth++;
    else if (html[end] === '}' && --depth === 0) return html.slice(start, end + 1);
  }
  throw new Error('unterminated function ' + name);
}

const elements = {};
const ids = ['fOversightSection','fOversightLocationFields','fOversightOtherMunicipalityField',
  'fWardChoiceField','fOversightFindingsField','fOversightStatus','fOversightMunicipality','fsecWhat','fEndTime'];
for (const id of ids) elements[id] = {hidden: false, value: '', textContent: '', closest() { return {hidden:false}; }};
const label = {textContent:''};
const factory = new Function('elements', 'label', `
  const $ = id => elements[id];
  const document = { querySelector: () => label };
  let activeCampaign = null;
  let personArea = {municipality:'Raymond Mhlaba'};
  let personConfirmedWards = ['Ward 7', 'Ward 9'];
  function isOtherWorkLocation(){ return false; }
  function updateOtherWorkLocationFields(){}
  let oversightShortcut = true;
  ${extract('isOversightForm')}
  ${extract('updateOversightFields')}
  return { updateOversightFields };
`);
const {updateOversightFields} = factory(elements, label);

elements.fOversightMunicipality.value = 'other';
elements.fOversightStatus.value = 'planned';
elements.fActivity = {value:'Oversight'};
updateOversightFields();
assert.strictEqual(elements.fWardChoiceField.hidden, true, 'oversight must hide assigned-ward dropdown');
assert.strictEqual(elements.fOversightLocationFields.hidden, false);
assert.strictEqual(elements.fOversightOtherMunicipalityField.hidden, false);
elements.fOversightMunicipality.value = 'Raymond Mhlaba';
updateOversightFields();
assert.strictEqual(elements.fOversightOtherMunicipalityField.hidden, true);
elements.fActivity.value = 'Door to Door';
updateOversightFields();
assert.strictEqual(elements.fWardChoiceField.hidden, false, 'normal multi-ward activities retain ward picker');
assert.strictEqual(elements.fOversightLocationFields.hidden, true);
console.log('oversight municipality dropdown and ward visibility tests passed');
