(function (root) {
  'use strict';

  // Independent, public, read-only demonstration. This file never reads tokens,
  // calls the live API, or imports candidate records.
  const source = root.WardTrackerProvinceData ||
    (typeof module !== 'undefined' && module.exports ? require('./provincial-demo.js') : null);
  if (!source) return;

  const geography = source.geography;
  const rows = source.rows;
  const aggregate = source.aggregate;
  const TYPES = ['Meetings', 'Canvassing', 'Presence', 'Oversight'];
  const COLORS = ['#2568ae', '#1f8a70', '#d19a42', '#7b65a5'];
  const fmt = n => Number(n || 0).toLocaleString('en-ZA');
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const sum = list => list.reduce((a, b) => a + b, 0);
  const labelOf = id => geography[Number(id) - 1]?.[0] || '';
  const safeWeeks = n => Number(n) === 8 ? 8 : 4;


  // Fixed fictional demonstration weeks, not a live calendar or actual visits.
  // Index 0 = Mon 12 October 2026; index 7 = Mon 30 November 2026.
  const DEMO_START = Date.UTC(2026, 9, 12);
  const demoDate = (week, day) => new Date(DEMO_START + (week * 7 + day) * 86400000).toISOString().slice(0, 10);
  const niceDate = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-ZA',
    {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'});
  const csvCell = value => {
    const v = String(value == null ? '' : value);
    // Guard against spreadsheet formula injection in downloaded CSV files.
    const safe = /^\s*[=+@-]/.test(v) ? "'" + v : v;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const csv = (headers, lines) => [headers, ...lines].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

  function demoActivities(state) {
    const weeks = safeWeeks(state.weeks), first = 8 - weeks;
    const constituency = String(state.constituency || '');
    const municipality = String(state.municipality || '');
    const selected = rows.filter(r => (!constituency || r.constituency === constituency) &&
      (!municipality || r.town === municipality));
    const output = [];
    selected.forEach(r => r.people.forEach(p => p.activities.forEach((a, index) => {
      if (a.week < first) return;
      const day = a.planned ? 5 + ((p.id + index) % 2) : (p.id + index + a.week) % 5;
      const type = TYPES[a.type] || 'Activity';
      output.push({
        id: r.townId + ':' + p.id + ':' + a.week + ':' + index,
        date: demoDate(a.week, day), week: a.week,
        constituency: r.name, municipality: r.town,
        councillor: 'Demo councillor ' + p.id,
        ward: 'Sample ward ' + (1 + (p.id % r.wards)),
        type, status: a.planned ? 'Planned' : 'Recorded',
        time: (9 + (p.id + index) % 7).toString().padStart(2, '0') + ':00',
        venue: 'Fictional community venue (' + r.town + ')',
        note: 'Demonstration ' + type.toLowerCase() + ' entry'
      });
    })));
    return output.sort((a,b)=>a.date.localeCompare(b.date) || a.constituency.localeCompare(b.constituency) || a.id.localeCompare(b.id));
  }

  function demoReports(state) {
    const d = calculate(state);
    const groups = d.groups.map(g => ({
      constituency: d.constituency ? labelOf(d.constituency) : g.label,
      municipality: d.constituency ? g.label : 'All municipalities',
      completed: g.data.completed, planned: g.data.planned, reporting: g.data.reporting,
      expected: g.data.people, notReporting: g.data.people - g.data.reporting,
      rate: g.data.rate, followups: g.data.followups
    }));
    return {groups, activities: demoActivities(state), aggregate: d.total};
  }

  function calculate(state) {
    const weeks = safeWeeks(state.weeks);
    const constituency = String(state.constituency || '');
    const municipality = String(state.municipality || '');
    const selected = rows.filter(r => (!constituency || r.constituency === constituency) &&
      (!municipality || r.town === municipality));
    const total = aggregate(selected, weeks);
    const municipalityOptions = [...new Set(rows.filter(r => !constituency || r.constituency === constituency)
      .map(r => r.town))].sort((a, b) => a.localeCompare(b));
    const detailLevel = constituency ? 'municipality' : 'constituency';
    const groups = constituency ?
      [...new Set(selected.map(r => r.town))].map(name => ({
        key: name, label: name, data: aggregate(selected.filter(r => r.town === name), weeks)
      })) :
      geography.map(([name], i) => ({
        key: String(i + 1), label: name,
        data: aggregate(rows.filter(r => r.constituency === String(i + 1)), weeks)
      })).filter(g => g.data.people > 0);
    const allGroupTotals = groups.reduce((a, g) => a + g.data.completed, 0);
    if (allGroupTotals !== total.completed) throw new Error('Synthetic provincial totals do not reconcile');
    const sort = state.sort || 'activity';
    const sorted = groups.filter(g => g.label.toLowerCase().includes(String(state.search || '').trim().toLowerCase()))
      .sort((a, b) => sort === 'name' ? a.label.localeCompare(b.label) :
        sort === 'reporting' ? b.data.rate - a.data.rate || a.label.localeCompare(b.label) :
        b.data.completed - a.data.completed || a.label.localeCompare(b.label));
    const allIssues = total.reported;
    const attention = groups.filter(g => g.data.people > g.data.reporting)
      .map(g => ({...g, missing: g.data.people - g.data.reporting}))
      .sort((a, b) => b.missing - a.missing || a.label.localeCompare(b.label))
      .slice(0, 5);
    return {weeks, constituency, municipality, total, groups, visible: sorted, detailLevel,
      municipalityOptions, allIssues, attention,
      heading: municipality ? municipality : constituency ? labelOf(constituency) : 'Eastern Cape',
      context: constituency ? labelOf(constituency) : 'All demonstration constituencies'};
  }

  function kpi(label, value, note, emphasize) {
    return '<article class="php-kpi' + (emphasize ? ' php-kpi-featured' : '') + '">' +
      '<span>' + esc(label) + '</span><strong>' + esc(value) + '</strong><small>' + esc(note) + '</small></article>';
  }

  function chart(trend, weeks) {
    const w = 720, h = 260, left = 45, right = 14, top = 24, bottom = 40;
    const plotW = w - left - right, plotH = h - top - bottom;
    const maximum = Math.max(1, ...trend.map(sum));
    const unit = maximum <= 40 ? 5 : maximum <= 120 ? 10 : maximum <= 400 ? 25 : 100;
    const ceiling = Math.max(4, Math.ceil(maximum / 4 / unit) * unit * 4);
    const y = n => top + plotH * (1 - n / ceiling);
    const slot = plotW / trend.length, bw = Math.min(52, slot * .56);
    let out = '<svg class="php-chart" viewBox="0 0 ' + w + ' ' + h +
      '" role="img" aria-label="Synthetic completed activities, stacked by category across ' +
      weeks + ' demonstration weeks">';
    for (let i = 0; i <= 4; i++) {
      const value = ceiling * i / 4, py = y(value);
      out += '<line x1="' + left + '" y1="' + py + '" x2="' + (w-right) +
        '" y2="' + py + '" stroke="#dfe7f0" stroke-width="1"/>' +
        '<text x="' + (left-11) + '" y="' + (py+4) +
        '" text-anchor="end" class="php-chart-label">' + fmt(value) + '</text>';
    }
    trend.forEach((parts, index) => {
      const cx = left + slot * (index + .5);
      let running = 0;
      parts.forEach((value, category) => {
        if (value > 0) {
          out += '<rect x="' + (cx-bw/2) + '" y="' + y(running + value) + '" width="' + bw +
            '" height="' + (plotH * value / ceiling) + '" rx="2" fill="' + COLORS[category] + '">' +
            '<title>Demo week ' + (9-weeks+index) + ' · ' + TYPES[category] + ': ' + fmt(value) + '</title></rect>';
        }
        running += value;
      });
      out += '<text x="' + cx + '" y="' + (h-12) + '" text-anchor="middle" class="php-chart-label">W' +
        (9-weeks+index) + '</text>';
      out += '<text x="' + cx + '" y="' + Math.max(15, y(running)-9) +
        '" text-anchor="middle" class="php-chart-value">' + fmt(running) + '</text>';
    });
    return out + '</svg>';
  }

  function render(state) {
    const d = calculate(state), a = d.total;
    const completion = a.completed ? a.types.map(n => Math.round(n * 100 / a.completed)) : [0, 0, 0, 0];
    const where = d.constituency ? d.heading : '18 constituent geographic groups';
    const notice = '<div class="php-notice" role="note"><strong>DEMONSTRATION · FICTIONAL DATA</strong>' +
      '<span>All activities, reporting figures, issues and people are invented. Geographic grouping is research-based and not PHO-approved.</span></div>';
    const options = geography.map(([name], i) =>
      '<option value="' + (i+1) + '"' + (d.constituency === String(i+1) ? ' selected' : '') +
      '>' + esc(name) + '</option>').join('');
    const towns = d.municipalityOptions.map(name =>
      '<option value="' + esc(name) + '"' + (d.municipality === name ? ' selected' : '') +
      '>' + esc(name) + '</option>').join('');
    const controls = '<section class="php-controls" aria-label="Demonstration dashboard filters">' +
      '<div class="php-field"><label for="phpPeriod">Reporting period</label><select id="phpPeriod">' +
      '<option value="4"' + (d.weeks === 4 ? ' selected' : '') + '>Last 4 demo weeks</option>' +
      '<option value="8"' + (d.weeks === 8 ? ' selected' : '') + '>Last 8 demo weeks</option></select></div>' +
      '<div class="php-field"><label for="phpConstituency">Constituency</label><select id="phpConstituency">' +
      '<option value="">All 18 constituencies</option>' + options + '</select></div>' +
      '<div class="php-field"><label for="phpMunicipality">Municipality</label><select id="phpMunicipality">' +
      '<option value="">All municipalities</option>' + towns + '</select></div>' +
      '<button type="button" class="php-reset" id="phpReset">Clear filters</button></section>';

    const missingTotal = Math.max(0, a.people - a.reporting);
    const summary = '<section class="php-brief" aria-label="Provincial leadership briefing">' +
      '<div class="php-brief-copy"><span class="php-brief-kicker">Leadership briefing · sample figures</span>' +
      '<h2>' + esc(d.constituency ? d.heading : 'Eastern Cape') + ' reporting at a glance</h2>' +
      '<p>Across <strong>' + esc(where) + '</strong>, <strong>' + fmt(a.reporting) +
      ' of ' + fmt(a.people) + '</strong> fictional councillors recorded activity during the selected period.' +
      ' <strong>' + fmt(missingTotal) + '</strong> have no completed activity in the sample.' +
      ' These are simulated reporting figures, not actual councillor assessments.</p></div>' +
      '<div class="php-brief-rate"><span>Reporting participation</span><strong>' + fmt(a.rate) +
      '%</strong><div class="php-progress" role="img" aria-label="' + fmt(a.rate) +
      ' percent reporting participation"><i style="width:' + a.rate +
      '%"></i></div><small>' + fmt(a.reporting) + ' of ' + fmt(a.people) + ' sample councillors</small></div></section>';

    const headline = '<div class="php-head"><div><div class="php-eyebrow">Provincial Head Office / Eastern Cape</div>' +
      '<h1>' + esc(d.heading) + ' overview</h1><p>Activities, reporting and operational follow-up across constituencies</p></div>' +
      '<div class="php-head-side"><div class="php-mode">SAMPLE DATA</div><span>' +
      fmt(d.constituency ? 1 : geography.length) + ' constituency ' +
      (d.constituency ? 'selected' : 'groups') + ' · ' + fmt(a.towns) + ' municipalities</span></div></div>';

    const cards = '<section class="php-kpis" aria-label="Provincial summary">' +
      kpi('Completed activities', fmt(a.completed), 'In selected demo weeks', true) +
      kpi('Councillors reporting', fmt(a.reporting) + ' / ' + fmt(a.people),
        fmt(a.rate) + '% of sample councillors') +
      kpi('Planned activities', fmt(a.planned), 'Not included in completed') +
      kpi('Unresolved follow-ups', fmt(a.followups), 'Of ' + fmt(a.reported) + ' sample issues') + '</section>';

    const legend = TYPES.map((name, i) =>
      '<span><i style="background:' + COLORS[i] + '"></i>' + esc(name) + '</span>').join('');
    const chartTable = '<details class="php-chart-table"><summary>View weekly figures as a table</summary>' +
      '<div class="php-scroll"><table><thead><tr><th scope="col">Demo week</th>' +
      TYPES.map(t => '<th scope="col">' + esc(t) + '</th>').join('') +
      '<th scope="col">Total</th></tr></thead><tbody>' +
      a.trend.map((values, i) => '<tr><th scope="row">Week ' + (9-d.weeks+i) + '</th>' +
      values.map(n => '<td>' + fmt(n) + '</td>').join('') +
      '<td>' + fmt(sum(values)) + '</td></tr>').join('') + '</tbody></table></div></details>';
    const trendPanel = '<section class="php-panel php-chart-panel"><div class="php-panel-header"><div>' +
      '<h2>Activity trend</h2><p>Completed activity by type, across the selected weeks</p></div>' +
      '<b>' + fmt(a.completed) + ' total</b></div>' +
      '<div class="php-legend">' + legend + '</div>' + chart(a.trend, d.weeks) + chartTable + '</section>';
    const mixPanel = '<section class="php-panel php-mix-panel"><div class="php-panel-header"><div><h2>Activity mix</h2>' +
      '<p>Composition of completed work</p></div></div>' +
      '<div class="php-mix-bar" role="img" aria-label="' +
      esc(TYPES.map((t,i)=>t+': '+fmt(a.types[i])).join(', ')) + '">' +
      a.types.map((n,i)=>'<i style="background:' + COLORS[i] + ';width:' +
        (a.completed ? (n*100/a.completed) : 0) + '%"></i>').join('') + '</div>' +
      TYPES.map((name,i)=>'<div class="php-mix-line"><span><i style="background:' + COLORS[i] +
        '"></i>' + esc(name) + '</span><b>' + fmt(a.types[i]) + '</b><small>' + completion[i] + '%</small></div>').join('') +
      '<div class="php-operations"><h3>Operational summary</h3>' +
      '<div><span>Service issues reported</span><b>' + fmt(a.reported) + '</b></div>' +
      '<div><span>Requiring follow-up</span><b>' + fmt(a.followups) + '</b></div>' +
      '<div><span>Equipment on record</span><b>' + fmt(a.equipment) + '</b></div>' +
      '<p>Equipment is a fictional inventory snapshot, not a period total.</p></div></section>';

    const rowLabel = d.detailLevel === 'constituency' ? 'Constituency' : 'Municipality';
    const renderedRows = d.visible.map(g => {
      const metric = g.data, missing = metric.people - metric.reporting;
      const destination = d.detailLevel === 'constituency' ? 'data-php-constituency="' + esc(g.key) + '"' :
        'data-php-municipality="' + esc(g.key) + '"';
      return '<button type="button" class="php-record" ' + destination + ' aria-label="View ' +
        esc(g.label) + ' details"><span class="php-record-name"><b>' + esc(g.label) +
        '</b><small>' + fmt(metric.vds) + ' mapped VDs</small></span>' +
        '<span class="php-record-activities"><b>' + fmt(metric.completed) + '</b><small>activities</small></span>' +
        '<span class="php-record-progress"><span class="php-progress"><i style="width:' + metric.rate +
        '%"></i></span><b>' + metric.rate + '%</b><small>' + fmt(metric.reporting) +
        ' / ' + fmt(metric.people) + '</small></span>' +
        '<span class="php-record-follow"><b>' + fmt(missing) + '</b><small>not reporting</small></span>' +
        '<span class="php-record-arrow" aria-hidden="true">›</span></button>';
    }).join('');
    const attentionRows = d.attention.map(g => {
      const destination = d.detailLevel === 'constituency' ? 'data-php-constituency="' +
        esc(g.key) + '"' : 'data-php-municipality="' + esc(g.key) + '"';
      return '<button type="button" class="php-attention-row" ' + destination +
        ' aria-label="View ' + esc(g.label) + ' sample reporting details">' +
        '<span class="php-attention-name"><strong>' + esc(g.label) +
        '</strong><small>' + fmt(g.data.reporting) + ' of ' + fmt(g.data.people) +
        ' reporting</small></span><span class="php-attention-track"><span class="php-progress">' +
        '<i style="width:' + g.data.rate + '%"></i></span><b>' + g.data.rate +
        '%</b></span><span class="php-attention-missing">' + fmt(g.missing) +
        ' <small>not reporting</small></span><span aria-hidden="true">›</span></button>';
    }).join('');
    const attentionPanel = '<section class="php-panel php-attention" id="phpAttention">' +
      '<div class="php-panel-header"><div><h2>Reporting attention</h2>' +
      '<p>Up to five ' + (d.detailLevel === 'constituency' ? 'constituencies' : 'municipalities') +
      ' with the largest numbers not reporting in the sample. Select one to investigate.</p></div>' +
      '<span class="php-subcount">' + fmt(missingTotal) + ' not reporting</span></div>' +
      '<div class="php-attention-list">' + (attentionRows ||
      '<p class="php-no-results">All sample councillors recorded at least one completed activity.</p>') +
      '</div><p class="php-list-note">This is a demonstration prioritisation, not a real performance rating or risk designation.</p></section>';
    const table = '<section class="php-panel php-constituencies" id="phpBreakdown">' +
      '<div class="php-panel-header php-breakdown-head"><div><h2>' + esc(rowLabel) +
      ' breakdown</h2><p>Choose a row to drill into its simulated activity data.</p></div>' +
      '<span class="php-subcount">' + d.visible.length + ' shown of ' + d.groups.length + '</span></div>' +
      '<div class="php-breakdown-tools"><label for="phpSearch">Find ' + esc(rowLabel.toLowerCase()) +
      '</label><input type="search" id="phpSearch" value="' + esc(state.search || '') +
      '" placeholder="Search by name" autocomplete="off">' +
      '<label for="phpSort">Sort</label><select id="phpSort"><option value="activity"' +
      (state.sort !== 'reporting' && state.sort !== 'name' ? ' selected' : '') +
      '>Most activities</option><option value="reporting"' + (state.sort === 'reporting' ? ' selected' : '') +
      '>Reporting rate</option><option value="name"' + (state.sort === 'name' ? ' selected' : '') +
      '>Name A–Z</option></select></div>' +
      '<div class="php-record-head"><span>' + esc(rowLabel) + '</span><span>Activities</span>' +
      '<span>Reporting</span><span>Not reporting</span><span></span></div>' +
      '<div class="php-record-list">' + (renderedRows ||
      '<p class="php-no-results">No names match that search. Clear the search to see all ' +
      esc(rowLabel.toLowerCase()) + ' results.</p>') + '</div>' +
      '<p class="php-list-note">Search filters this list only; headline totals reflect the selected constituency and municipality.</p></section>';


    const activityRecords = demoActivities(state);
    const currentWeek = Math.min(7, Math.max(8 - d.weeks, Number.isInteger(Number(state.calendarWeek)) ? Number(state.calendarWeek) : 7));
    const firstDate = demoDate(currentWeek, 0), lastDate = demoDate(currentWeek, 6);
    const weekRecords = activityRecords.filter(r => r.week === currentWeek);
    const chosenDay = state.calendarDay || '';
    const visibleDayRecords = (chosenDay ? weekRecords.filter(r => r.date === chosenDay) : weekRecords).slice(0, 40);
    const weeklyOptions = Array.from({length:d.weeks}, (_,i) => 8-d.weeks+i)
      .map(w => '<option value="' + w + '"' + (w === currentWeek ? ' selected' : '') + '>' +
        esc(niceDate(demoDate(w,0)) + ' – ' + niceDate(demoDate(w,6))) + '</option>').join('');
    const days = Array.from({length:7}, (_,day) => {
      const dayDate = demoDate(currentWeek,day);
      const count = weekRecords.filter(r => r.date === dayDate).length;
      return '<button type="button" class="php-calendar-day' +
        (chosenDay === dayDate ? ' selected' : '') + '" data-php-day="' + dayDate +
        '" aria-pressed="' + (chosenDay === dayDate) + '">' +
        '<strong>' + esc(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][day]) +
        '</strong><span>' + esc(niceDate(dayDate).replace(' 2026','')) +
        '</span><small>' + fmt(count) + ' ' + (count === 1 ? 'activity' : 'activities') +
        '</small></button>';
    }).join('');
    const activityRows = visibleDayRecords.map(r =>
      '<tr><td><strong>' + esc(niceDate(r.date)) + '</strong><small>' + esc(r.time) +
      '</small></td><td><strong>' + esc(r.type) + '</strong><small>' + esc(r.status) +
      '</small></td><td>' + esc(r.constituency) + '<small>' + esc(r.municipality) +
      ' · ' + esc(r.ward) + '</small></td><td>' + esc(r.councillor) +
      '<small>' + esc(r.venue) + '</small></td></tr>').join('');
    const calendarPanel = '<section class="php-panel php-calendar" id="phpCalendar">' +
      '<div class="php-panel-header"><div><h2>Provincial activity calendar</h2>' +
      '<p>Fictional dated entries across the selected constituency and municipality. Select a day to see details.</p></div>' +
      '<div class="php-field"><label for="phpCalendarWeek">Calendar week</label><select id="phpCalendarWeek">' +
      weeklyOptions + '</select></div></div>' +
      '<div class="php-calendar-days">' + days + '</div>' +
      '<div class="php-calendar-subhead"><strong>' + (chosenDay ? esc(niceDate(chosenDay)) :
       esc(niceDate(firstDate) + ' – ' + niceDate(lastDate))) + ' · ' + fmt(chosenDay ?
        weekRecords.filter(r => r.date === chosenDay).length : weekRecords.length) +
      ' sample entries</strong><button type="button" id="phpCalendarAll">Show full week</button></div>' +
      '<div class="php-scroll"><table class="php-detail-table"><thead><tr>' +
      '<th>Date &amp; time</th><th>Activity &amp; status</th><th>Constituency / ward</th><th>Person &amp; venue</th>' +
      '</tr></thead><tbody>' + (activityRows || '<tr><td colspan="4">No sample activities for this day.</td></tr>') +
      '</tbody></table></div>' +
      '<p class="php-list-note">Showing up to 40 entries in this view (' +
      fmt(chosenDay ? weekRecords.filter(r => r.date === chosenDay).length : weekRecords.length) +
      ' match). Download the activity report for the full selected period. Dates and locations are fictional.</p></section>';
    const report = demoReports(state);
    const reportRows = report.groups.map(g =>
      '<tr><td><strong>' + esc(d.constituency ? g.municipality : g.constituency) + '</strong>' +
      (d.constituency ? '<small>' + esc(g.constituency) + '</small>' : '') +
      '</td><td>' + fmt(g.completed) + '</td><td>' + fmt(g.planned) +
      '</td><td>' + fmt(g.reporting) + ' / ' + fmt(g.expected) +
      '</td><td>' + g.rate + '%</td><td>' + fmt(g.notReporting) +
      '</td><td>' + fmt(g.followups) + '</td></tr>').join('');
    const reportsPanel = '<section class="php-panel php-reports" id="phpReports">' +
      '<div class="php-panel-header"><div><h2>Provincial reports</h2><p>Review the selected scope and export sample data for the reporting period.</p></div>' +
      '<div class="php-report-actions"><button type="button" id="phpDownloadSummary">Download summary CSV</button>' +
      '<button type="button" id="phpDownloadActivities">Download activity CSV</button>' +
      '<button type="button" id="phpPrintReport">Print / Save as PDF</button></div></div>' +
      '<div class="php-scroll"><table class="php-detail-table"><thead><tr>' +
      '<th>' + esc(d.detailLevel === 'constituency' ? 'Municipality' : 'Constituency') +
      '</th><th>Recorded</th><th>Planned</th><th>Reporting</th><th>Rate</th>' +
      '<th>Not reporting</th><th>Open follow-ups</th></tr></thead><tbody>' +
      (reportRows || '<tr><td colspan="7">No sample report rows.</td></tr>') +
      '</tbody></table></div><p class="php-list-note">CSV files contain only fictional records and preserve the selected geographic and reporting-period filters. No real councillor or voter data is used.</p></section>';

    const activeView = ['overview','calendar','reports'].includes(state.view) ? state.view : 'overview';
    const navigation = '<nav class="php-jump php-tabs" aria-label="PHO dashboard workspaces">' +
      [['overview','Overview'],['calendar','Activity calendar'],['reports','Reports']].map(([key,label]) =>
        '<button type="button" data-php-view="' + key + '" aria-current="' +
        (key === activeView ? 'page' : 'false') + '" class="' +
        (key === activeView ? 'selected' : '') + '">' + label + '</button>').join('') + '</nav>';
    return '<div class="pho-portfolio">' + notice + headline + controls + navigation +
      '<div id="phpOverview"' + (activeView !== 'overview' ? ' hidden' : '') + '>' +
      summary + cards + '<div class="php-visuals">' + trendPanel + mixPanel +
      '</div>' + attentionPanel + table + '</div>' +
      '<div id="phpCalendarView"' + (activeView !== 'calendar' ? ' hidden' : '') + '>' + calendarPanel + '</div>' +
      '<div id="phpReportsView"' + (activeView !== 'reports' ? ' hidden' : '') + '>' + reportsPanel + '</div>' +
      '<p class="php-source">Demonstration geography: 18 constituency groups, 33 unique municipalities and 4,979 mapped voting districts from the repository’s <b>Eastern Cape 2026 Constituency Mapping RESEARCH</b> worksheet. ' +
      'The mapping has not been PHO-approved or independently audited here. ' +
      'All people, activities, reporting rates and service issues are fictional. No live records, personal details or election results are shown.</p>' +
      '</div>';
  }

  function mount(container) {
    const state = {weeks: 4, constituency: '', municipality: '', sort: 'activity', search: '', calendarWeek: 7, calendarDay: '', view: 'overview'};
    function paint(focusId) {
      container.innerHTML = render(state);
      if (focusId) container.querySelector('#' + focusId)?.focus({preventScroll: true});
    }
    container.addEventListener('change', event => {
      const id = event.target.id;
      if (id === 'phpPeriod') { state.weeks = safeWeeks(event.target.value); state.calendarDay = ''; }
      else if (id === 'phpCalendarWeek') { state.calendarWeek = Number(event.target.value); state.calendarDay = ''; }
      else if (id === 'phpConstituency') {
        state.constituency = event.target.value; state.municipality = ''; state.search = '';
      } else if (id === 'phpMunicipality') {
        state.municipality = event.target.value; state.search = '';
      } else if (id === 'phpSort') state.sort = event.target.value;
      else return;
      paint(id);
    });
    container.addEventListener('input', event => {
      if (event.target.id !== 'phpSearch') return;
      state.search = event.target.value;
      const caret = event.target.selectionStart;
      paint('phpSearch');
      const search = container.querySelector('#phpSearch');
      if (search && caret !== null) search.setSelectionRange(caret, caret);
    });
    container.addEventListener('click', event => {
      const tab = event.target.closest('[data-php-view]');
      if (tab) {
        state.view = tab.dataset.phpView;
        paint();
        return;
      }
      if (event.target.closest('#phpPrintReport')) {
        if (typeof root.print === 'function') root.print();
        return;
      }
      const exportSummary = event.target.closest('#phpDownloadSummary');
      const exportActivities = event.target.closest('#phpDownloadActivities');
      const chosenDay = event.target.closest('[data-php-day]');
      const showWeek = event.target.closest('#phpCalendarAll');
      if (exportSummary || exportActivities) {
        const records = demoReports(state);
        const headers = exportSummary ?
          ['Constituency','Municipality','Recorded activities','Planned activities','Reporting councillors','Expected councillors','Not reporting','Reporting %','Open follow-ups'] :
          ['Date','Time','Constituency','Municipality','Ward','Fictional councillor','Activity','Status','Venue','Description'];
        const data = exportSummary ? records.groups.map(r => [
          r.constituency,r.municipality,r.completed,r.planned,r.reporting,r.expected,r.notReporting,r.rate,r.followups
        ]) : records.activities.map(r => [
          r.date,r.time,r.constituency,r.municipality,r.ward,r.councillor,r.type,r.status,r.venue,r.note
        ]);
        const output = csv(headers,data);
        const blob = new Blob([output], {type:'text/csv;charset=utf-8'});
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url; anchor.download = exportSummary ? 'PHO-DEMO-summary.csv' : 'PHO-DEMO-activities.csv';
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        URL.revokeObjectURL(url);
        return;
      }
      if (chosenDay) {
        state.calendarDay = state.calendarDay === chosenDay.dataset.phpDay ? '' : chosenDay.dataset.phpDay;
        paint('phpCalendarWeek'); return;
      }
      if (showWeek) { state.calendarDay = ''; paint('phpCalendarWeek'); return; }
      const reset = event.target.closest('#phpReset');
      const area = event.target.closest('[data-php-constituency]');
      const town = event.target.closest('[data-php-municipality]');
      if (reset) {
        Object.assign(state, {weeks: 4, constituency: '', municipality: '', sort: 'activity', search: '', calendarWeek: 7, calendarDay: '', view: 'overview'});
        paint('phpConstituency');
      } else if (area) {
        state.constituency = area.dataset.phpConstituency;
        state.municipality = ''; state.search = '';
        paint('phpConstituency');
        if (root.scrollTo) root.scrollTo({top: 0, behavior: 'instant'});
      } else if (town) {
        state.municipality = town.dataset.phpMunicipality;
        state.search = '';
        paint('phpMunicipality');
        if (root.scrollTo) root.scrollTo({top: 0, behavior: 'instant'});
      }
    });
    paint();
  }

  const api = {geography, calculate, render, mount, demoActivities, demoReports, csv, demoDate};
  root.PhoPortfolioDemo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
