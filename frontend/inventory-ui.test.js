const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const inventorySource = fs.readFileSync(path.join(__dirname, 'inventory.js'), 'utf8');

function extractFunctionSource(src, name) {
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  assert.notStrictEqual(start, -1, `could not find ${name} in index.html`);
  const braceStart = src.indexOf('{', start);
  let depth = 0;
  let i = braceStart;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) { i++; break; }
    }
  }
  return src.slice(start, i);
}

async function main() {
  const displayName = new Function(`${extractFunctionSource(html, 'councillorDisplayName')}\nreturn councillorDisplayName;`)();
  const window = { councillorDisplayName: displayName };
  new Function('window', inventorySource)(window);

  const holders = [
    'Marnich Roets',
    'Thulani Dasa',
    'Cecilia Anne Auld (CLLR)',
    'Richard Brennan Pickering (CLLR)',
    'Spokazi Elizabeth Mpayipeli (CLLR)',
    'Malixole',
    'Mavis Krishi',
    'Busisiwe Yonela Mqamelo',
    'Andre Van Rayner',
  ].map((name, index) => ({
    id: String(index),
    name,
    confirmed_at: null,
    history: [],
    items: [],
    request_2027: '',
  }));

  let markup = '';
  const ui = window.createInventory({
    json: async () => ({
      holders,
      summary: { total: 0, damaged: 0, categories: {} },
      categories: [],
    }),
    draw: (_ctx, _title, _subtitle, html) => { markup = html; },
    action: () => '',
    escape: value => String(value ?? ''),
    notify: () => {},
    login: () => {},
    stamp: () => '',
    raw: async () => {},
  });

  await ui.open({ token: 'test-token', leader: true });
  for (const name of [
    'Thulani Dasa (CLLR)',
    'Cecilia Anne Auld (CLLR)',
    'Richard Brennan Pickering (CLLR)',
    'Spokazi Elizabeth Mpayipeli (CLLR)',
    'Mavis Krishi (CLLR)',
    'Busisiwe Yonela Mqamelo (CLLR)',
    'Andre Van Rayner (CLLR)',
  ]) {
    assert.ok(markup.includes(name), `inventory holders should display ${name}`);
  }
  console.log('inventory holder list uses the shared councillor display names');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
