const assert = require('node:assert/strict');
const {createPhoDashboard} = require('./provincial-dashboard.js');

const escape = (value) => String(value == null ? '' : value).replace(/[&<>\"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;'
}[char]));
const render = createPhoDashboard(escape).render;
const html = render({
  scope: {constituency: 'Ntsikana', notice: 'Live Ntsikana Constituency records only. These are not provincial totals.'},
  period: {label: 'Last 4 weeks'},
  kpis: {total_activities: 18, total_canvassing: 7, active_campaigns: 2, councillors_reporting: 5, councillors_expected: 8, wards_active: 6, wards_total: 9},
  capture_summary: {captured: 12, awaiting_due: 4, awaiting_upcoming: 2, captured_percent_of_due: 75},
  operational_trend: [{week_key: '2026-11-02', label: '02 Nov – 08 Nov', total_activities: 6, total_canvassing: 2, candidates_reporting: 4, candidates_expected: 8}],
  activity_mix: [{activity: 'Canvassing', activities: 7, percent: 39}],
  municipality_summary: [{municipality: 'Amahlathi', activities: 10, canvassing: 4, wards_active: 3, wards_total: 4, councillors_reporting: 3, councillors_expected: 4}],
  service_issues: {captured: 9, reported: 7, verified: 4, outstanding: 3, resolved: 2},
  eskom_escalations: {total: 2, new: 1, actioned: 1, outstanding: 2, resolved: 0},
  candidate_activity: {logged: [{name: 'Private Candidate Name'}]},
  weekly_activity: [{name: 'Private Candidate Name', venue: 'Private Resident Address'}],
  private_test_values: {meter: 'METER-PRIVATE-123', reference: 'ESKOM-PRIVATE-456'}
});

assert.match(html, /Ntsikana Constituency records only/);
assert.match(html, /not provincial totals/i);
assert.match(html, /Activities/);
assert.match(html, /Councillors reporting/);
assert.match(html, /Amahlathi/);
assert.match(html, /Eskom escalations/);
assert.doesNotMatch(html, /Private Candidate Name|Private Resident Address|METER-PRIVATE-123|ESKOM-PRIVATE-456/);
assert.doesNotMatch(html, /data-form=|name='password'|Resolve issue|Escalate issue/);
console.log('PHO dashboard rendering and privacy checks passed');
