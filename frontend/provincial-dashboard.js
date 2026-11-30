(function (root) {
  'use strict';

  function createPhoDashboard(escapeHtml) {
    const esc = (value) => escapeHtml ? escapeHtml(value) : String(value == null ? '' : value);
    const fmt = (value) => Number(value || 0).toLocaleString('en-ZA');
    const metric = (label, value, note) => `<article class='pho-live-metric'><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note || '')}</small></article>`;

    function render(data) {
      const k = data.kpis || {};
      const cap = data.capture_summary || {};
      const participation = `${fmt(k.councillors_reporting)} / ${fmt(k.councillors_expected)}`;
      const wards = `${fmt(k.wards_active)} / ${fmt(k.wards_total)}`;
      const captureRate = cap.captured_percent_of_due == null ? '—' : `${fmt(cap.captured_percent_of_due)}%`;
      const metrics = [
        metric('Activities', fmt(k.total_activities), data.period && data.period.label || 'Selected period'),
        metric('Councillors reporting', participation, 'Reporting in the selected period'),
        metric('Active wards', wards, 'Wards with recorded activity'),
        metric('Official capture rate', captureRate, `${fmt(cap.captured)} captured · ${fmt(cap.awaiting_due)} awaiting capture`)
      ].join('');

      const trend = Array.isArray(data.operational_trend) ? data.operational_trend : [];
      const maxActivities = Math.max(1, ...trend.map((row) => Number(row.total_activities || 0)));
      const trendHtml = trend.length ? trend.map((row) => {
        const value = Number(row.total_activities || 0);
        const width = Math.round(value / maxActivities * 100);
        return `<div class='pho-live-trend-row'><span>${esc(row.label || row.week_key || '')}</span><div class='pho-live-track'><i style='width:${width}%'></i></div><strong>${fmt(value)}</strong><small>${fmt(row.total_canvassing)} canvassing</small></div>`;
      }).join('') : `<p class='pho-live-empty'>No activity has been recorded in this period.</p>`;

      const municipalities = Array.isArray(data.municipality_summary) ? data.municipality_summary : [];
      const municipalityHtml = municipalities.length ? municipalities.map((row) =>
        `<article class='pho-live-municipality'><h3>${esc(row.municipality || 'Municipality not recorded')}</h3><div><span>Activities</span><strong>${fmt(row.activities)}</strong></div><div><span>Canvassing</span><strong>${fmt(row.canvassing)}</strong></div><div><span>Active wards</span><strong>${fmt(row.wards_active)} / ${fmt(row.wards_total)}</strong></div><div><span>Councillors reporting</span><strong>${fmt(row.councillors_reporting)} / ${fmt(row.councillors_expected)}</strong></div></article>`
      ).join('') : `<p class='pho-live-empty'>No municipality breakdown is available yet.</p>`;

      const mix = Array.isArray(data.activity_mix) ? data.activity_mix : [];
      const mixMax = Math.max(1, ...mix.map((row) => Number(row.activities || 0)));
      const mixHtml = mix.length ? mix.map((row) => {
        const width = Math.round(Number(row.activities || 0) / mixMax * 100);
        return `<div class='pho-live-mix-row'><div><span>${esc(row.activity || 'Unspecified')}</span><strong>${fmt(row.activities)} · ${fmt(row.percent)}%</strong></div><div class='pho-live-track'><i style='width:${width}%'></i></div></div>`;
      }).join('') : `<p class='pho-live-empty'>No activity breakdown is available for this period.</p>`;

      const issues = data.service_issues || {};
      const eskom = data.eskom_escalations || {};
      const issueHtml = [
        ['Faults captured', issues.captured], ['Reported externally', issues.reported],
        ['Independently verified', issues.verified], ['Outstanding', issues.outstanding],
        ['Resolved', issues.resolved]
      ].map(([label, value]) => `<div><span>${esc(label)}</span><strong>${fmt(value)}</strong></div>`).join('');
      const eskomHtml = [
        ['Total requests', eskom.total], ['Awaiting action', eskom.new],
        ['Actioned · still open', eskom.actioned], ['Outstanding', eskom.outstanding],
        ['Resolved', eskom.resolved]
      ].map(([label, value]) => `<div><span>${esc(label)}</span><strong>${fmt(value)}</strong></div>`).join('');

      return `<div class='pho-live-toolbar'><div><span class='pho-live-eyebrow'>Read-only constituency overview</span><p>${esc(data.scope && data.scope.notice || 'Constituency data only. Not provincial totals.')}</p></div><div class='pho-live-controls'><label for='phoPeriod'>Reporting period</label><select id='phoPeriod'><option value='this_week'>This week</option><option value='last_week'>Last week</option><option value='last_4_weeks'>Last 4 weeks</option><option value='last_6_weeks'>Last 6 weeks</option><option value='all'>All recorded data</option></select><button type='button' class='btn outline' id='phoRefresh'>Refresh</button></div></div>` +
        `<section class='pho-live-metrics'>${metrics}</section>` +
        `<section class='pho-live-grid'><article class='pho-live-panel pho-live-trend'><header><div><h2>Activity trend</h2><p>Recorded activities by week</p></div></header>${trendHtml}</article>` +
        `<article class='pho-live-panel'><header><div><h2>Activity mix</h2><p>Types of activity in the selected period</p></div></header>${mixHtml}</article></section>` +
        `<section class='pho-live-panel'><header><div><h2>Municipality overview</h2><p>Aggregate reporting only</p></div></header><div class='pho-live-municipalities'>${municipalityHtml}</div></section>` +
        `<section class='pho-live-grid'><article class='pho-live-panel'><header><div><h2>Service Delivery</h2><p>Lifetime totals across all recorded faults. Period filter applies to activities only.</p></div></header><div class='pho-live-counts'>${issueHtml}</div></article>` +
        `<article class='pho-live-panel'><header><div><h2>Eskom escalations</h2><p>Lifetime totals across all recorded escalation requests.</p></div></header><div class='pho-live-counts'>${eskomHtml}</div></article></section>` +
        `<p class='pho-live-footer'>No individual councillor records, resident details, meter numbers or report references are displayed. Updated <time id='phoUpdated'></time>.</p>`;
    }

    return {render};
  }

  root.createPhoDashboard = createPhoDashboard;
  if (typeof module !== 'undefined' && module.exports) module.exports = {createPhoDashboard};
  if (!root.document) return;

  const tokenKey = 'phoViewerToken';
  let token = root.localStorage.getItem(tokenKey) || '';
  const dashboard = createPhoDashboard(root.escapeHtml);
  const loginForm = root.document.getElementById('phoLoginForm');

  function showLogin(message) {
    root.show('screenProvincialLogin');
    const status = root.document.getElementById('phoLoginStatus');
    status.textContent = message || '';
    status.className = message ? 'status show err' : 'status';
    loginForm.elements.username.focus();
  }

  function showDashboard() {
    root.show('screenProvincialDashboard');
    root.document.getElementById('phoDashboardTitle').focus();
    return loadDashboard('last_4_weeks');
  }

  async function loadDashboard(preset) {
    if (!token) return showLogin('Please sign in with your PHO account.');
    const mount = root.document.getElementById('phoLiveContent');
    const focusedControl = mount.contains(root.document.activeElement) ? root.document.activeElement.id : '';
    mount.setAttribute('aria-busy', 'true');
    if (!mount.firstElementChild) mount.innerHTML = `<p class='pho-live-loading' role='status'>Loading constituency records…</p>`;
    try {
      const data = await root.api('/api/pho/dashboard?preset=' + encodeURIComponent(preset || 'last_4_weeks'), {
        headers: {Authorization: 'Bearer ' + token}
      });
      if (root.WARD_TRACKER_CONFIG?.environment === 'local-synthetic') {
        data.scope = {...data.scope, notice: 'Synthetic constituency records for local testing.'};
      }
      const restoreFocus = focusedControl && root.document.activeElement.id === focusedControl;
      mount.innerHTML = dashboard.render(data);
      const period = root.document.getElementById('phoPeriod');
      period.value = preset || 'last_4_weeks';
      period.addEventListener('change', () => loadDashboard(period.value));
      root.document.getElementById('phoRefresh').addEventListener('click', () => loadDashboard(period.value));
      root.document.getElementById('phoUpdated').textContent = new Date().toLocaleString('en-ZA', {hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short'});
      if (restoreFocus) root.document.getElementById(focusedControl)?.focus();
    } catch (error) {
      if (error.status === 401) {
        token = '';
        root.localStorage.removeItem(tokenKey);
        return showLogin('Your PHO session has ended. Please sign in again.');
      }
      mount.innerHTML = `<p class='pho-live-error' role='alert' tabindex='-1'>Could not load the dashboard. Check your connection and try again.</p>`;
      if (focusedControl) mount.firstElementChild.focus();
    } finally {
      mount.removeAttribute('aria-busy');
    }
  }

  root.document.getElementById('openProvincialLogin').addEventListener('click', () => {
    if (token) showDashboard();
    else showLogin('');
  });
  function returnToRoles() {
    root.show('screenWho');
    root.document.getElementById('openProvincialLogin').focus();
  }
  root.document.getElementById('phoLoginBack').addEventListener('click', returnToRoles);
  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = loginForm.querySelector('button[type=submit]');
    const status = root.document.getElementById('phoLoginStatus');
    button.disabled = true;
    button.textContent = 'Signing in…';
    status.textContent = '';
    try {
      const result = await root.api('/api/pho/login', {
        method: 'POST',
        body: JSON.stringify({username: loginForm.elements.username.value, password: loginForm.elements.password.value})
      });
      token = result.token;
      root.localStorage.setItem(tokenKey, token);
      loginForm.elements.password.value = '';
      await showDashboard();
    } catch (error) {
      status.textContent = error.status === 401 ? 'Username or password is incorrect.' : 'Could not sign in. Try again.';
      status.className = 'status show err';
    } finally {
      button.disabled = false;
      button.textContent = 'Sign in';
    }
  });
  root.document.getElementById('phoLogout').addEventListener('click', () => {
    token = '';
    root.localStorage.removeItem(tokenKey);
    root.document.getElementById('phoLiveContent').innerHTML = '';
    returnToRoles();
  });
  if (root.location.hash.replace('#', '').toLowerCase() === 'pho') {
    if (token) showDashboard();
    else showLogin('');
  }
})(typeof window !== 'undefined' ? window : globalThis);
