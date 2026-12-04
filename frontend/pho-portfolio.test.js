const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const synthetic = require('./provincial-demo.js');
const portfolio = require('./pho-portfolio.js');

const total = list => list.reduce((sum, value) => sum + value, 0);
const base = {weeks: 4, constituency: '', municipality: '', search: '', sort: 'activity'};
const all = portfolio.calculate(base);
assert.equal(synthetic.geography.length, 18, 'sample must include the original 18 constituency groups');
assert.equal(new Set(synthetic.rows.map(r => r.town)).size, 33, 'sample must include 33 municipalities');
assert.equal(all.total.vds, 4979, 'sample voting-district figures must reconcile');
assert.equal(all.groups.length, 18);
assert.equal(all.visible.length, 18);
assert.equal(total(all.groups.map(g => g.data.completed)), all.total.completed);
assert.equal(total(all.total.types), all.total.completed);
assert.equal(total(all.total.trend.map(total)), all.total.completed);
assert.ok(all.total.people > all.total.reporting);
assert.ok(all.total.followups <= all.total.reported);

const sampleActivities = portfolio.demoActivities(base);
assert.equal(sampleActivities.length, all.total.completed + all.total.planned,
  'calendar and activity exports reconcile with province totals');
assert.ok(sampleActivities.length > 0 && sampleActivities.every(x => /^2026-/.test(x.date)));
assert.ok(sampleActivities.every(x => x.councillor.startsWith('Demo councillor ')));
assert.ok(sampleActivities.every(x => x.venue.startsWith('Fictional community venue')));
assert.equal(sampleActivities.filter(x => x.status === 'Planned').length, all.total.planned);
assert.equal(portfolio.demoActivities({...base, constituency: String(
  synthetic.geography.findIndex(([name]) => name === 'Ntsikana') + 1)}).length,
  synthetic.aggregate(synthetic.rows.filter(x => x.name === 'Ntsikana'),4).completed +
  synthetic.aggregate(synthetic.rows.filter(x => x.name === 'Ntsikana'),4).planned);
assert.equal(portfolio.demoReports(base).groups.length,18);
assert.ok(portfolio.csv(['Value'], [['=2+2'], ['hello, "world"']]).includes("'=2+2"));
assert.ok(portfolio.csv(['Value'], [['hello, "world"']]).includes('"hello, ""world"""'));

assert.ok(all.attention.length > 0 && all.attention.length <= 5, 'attention list stays selective');
assert.ok(all.attention.every(g => g.missing === g.data.people - g.data.reporting && g.missing > 0));
assert.ok(all.attention.every(g => all.groups.some(group => group.key === g.key)), 'attention entries must use real synthetic groups');
assert.deepEqual(all.attention.map(g => g.missing),
  [...all.attention.map(g => g.missing)].sort((a,b)=>b-a), 'attention entries ranked by absolute missing participation');


const eight = portfolio.calculate({...base, weeks: 8});
assert.ok(eight.total.completed >= all.total.completed);
assert.equal(eight.total.trend.length, 8);
assert.equal(total(eight.groups.map(g => g.data.completed)), eight.total.completed);
assert.equal(total(eight.total.trend.map(total)), eight.total.completed);
assert.equal(eight.total.vds, all.total.vds, 'fixed geographic mapping must not change with period');

const ntsikana = synthetic.geography.findIndex(([name]) => name === 'Ntsikana') + 1;
assert.ok(ntsikana > 0);
const n = portfolio.calculate({...base, constituency: String(ntsikana)});
assert.equal(n.total.vds, 246, 'Ntsikana mapped VDs must match source');
assert.equal(n.detailLevel, 'municipality');
assert.equal(n.groups.length, 2);
assert.ok(n.attention.every(g => ['Amahlathi','Raymond Mhlaba'].includes(g.label)),
  'drill-down attention reflects selected constituency only');

assert.deepEqual(n.groups.map(g => g.label).sort(), ['Amahlathi', 'Raymond Mhlaba']);
assert.equal(total(n.groups.map(g => g.data.completed)), n.total.completed);
assert.equal(n.total.completed, synthetic.aggregate(synthetic.rows.filter(r => r.name === 'Ntsikana'), 4).completed);

const raymond = portfolio.calculate({...base, constituency: String(ntsikana), municipality: 'Raymond Mhlaba'});
assert.equal(raymond.groups.length, 1);
assert.equal(raymond.groups[0].label, 'Raymond Mhlaba');
assert.equal(raymond.total.vds, 154);
assert.equal(total(raymond.total.types), raymond.total.completed);

const search = portfolio.calculate({...base, search: 'ntsi'});
assert.deepEqual(search.visible.map(g => g.label), ['Ntsikana']);
assert.equal(search.total.completed, all.total.completed, 'search is list-only and must not silently change KPIs');
assert.equal(portfolio.calculate({...base, search:'unmatchable-constituency'}).visible.length, 0);

for (const s of [base, {...base, weeks:8}, {...base, constituency:String(ntsikana)},
    {...base, constituency:String(ntsikana), municipality:'Amahlathi'}]) {
  const markup = portfolio.render(s);
  assert.match(markup, /DEMONSTRATION.*FICTIONAL DATA/i);
  assert.match(markup, /not PHO-approved/i);
  assert.match(markup, /Completed activities/i);
  assert.match(markup, /Activity trend/i);
  assert.match(markup, /Constituency|Municipality/);
  assert.match(markup, /phpPeriod/);
  assert.match(markup, /phpConstituency/);
  assert.match(markup, /phpMunicipality/);
  assert.match(markup, /phpReset/);
  assert.match(markup, /phpSearch/);
  assert.match(markup, /phpSort/);

  for (const id of ['phpCalendar','phpReports','phpCalendarWeek','phpDownloadSummary','phpDownloadActivities']) {
    assert.ok(markup.includes(id), 'missing calendar/report control ' + id);
  }
  assert.match(markup, /Provincial activity calendar/);
  assert.match(markup, /Provincial reports/);
  assert.match(markup, /Fictional dated entries/);

  assert.match(markup, /Provincial leadership briefing|Leadership briefing/i);
  assert.match(markup, /Reporting attention/);
  assert.match(markup, /Reporting participation/);
  assert.match(markup, /id="phpAttention"/);
  assert.match(markup, /id="phpOverview"/);
  assert.match(markup, /data-php-view="overview"/);
  assert.match(markup, /data-php-view="calendar"/);
  assert.match(markup, /data-php-view="reports"/);
  assert.match(markup, /This is a demonstration prioritisation/);
  assert.equal((markup.match(/class="php-kpi(?: php-kpi-featured)?"/g)||[]).length, 4,
    'headline shows only four core constituency-leader-style KPIs');

  assert.doesNotMatch(markup, /Private Candidate Name|Private Resident Address|Bearer |\/api\/pho\//);
}
for (const view of ['overview','calendar','reports']) {
  const markup = portfolio.render({...base, view});
  assert.match(markup, new RegExp('data-php-view="' + view + '" aria-current="page"'));
  if (view === 'calendar') assert.match(markup, /id="phpCalendarView">/);
  if (view === 'reports') assert.match(markup, /id="phpReportsView">/);
  if (view === 'overview') assert.match(markup, /id="phpOverview">/);
}
assert.equal(portfolio.demoActivities({...base, weeks:8}).length,
  portfolio.calculate({...base, weeks:8}).total.completed +
  portfolio.calculate({...base, weeks:8}).total.planned,
  'eight-week calendar and detailed records reconcile with aggregate');

const escaped = portfolio.render({...base, search:'"><script>alert(1)</script>'});
assert.doesNotMatch(escaped, /<script>alert\(1\)<\/script>/, 'search input must be HTML-escaped');
assert.match(escaped, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

const html = fs.readFileSync(path.join(__dirname,'index.html'), 'utf8');
const setup = fs.readFileSync(path.join(__dirname,'provincial-dashboard.js'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname,'sw.js'), 'utf8');
assert.ok(html.indexOf('src="./provincial-demo.js"') < html.indexOf('src="./pho-portfolio.js"'));
assert.ok(html.indexOf('src="./pho-portfolio.js"') < html.indexOf('src="./provincial-dashboard.js"'));
assert.match(html, /href="\.\/pho-portfolio\.css"/);
assert.match(setup, /root\.PhoPortfolioDemo\.mount/);
assert.match(setup, /mode'\) !== 'secure'/);
assert.match(setup, /\/api\/pho\/login/);
assert.match(setup, /\/api\/pho\/dashboard/);
assert.match(sw, /pho-portfolio\.js/);
assert.match(sw, /pho-portfolio\.css/);
console.log('PHO multi-constituency synthetic dashboard reconciliation, privacy, routing and asset tests passed');
