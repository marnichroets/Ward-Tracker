(function () {
  'use strict';

  const path = '/api/service-delivery';
  const endpoint = '/escalations';
  const leader = $('leaderServiceView');
  const councillor = $('serviceCouncillorMount');
  const escape = escapeHtml;
  const labels = {new: 'New', actioned: 'Actioned', resolved: 'Resolved'};
  const sdf = new Intl.DateTimeFormat('en-ZA', {timeZone: 'Africa/Johannesburg', dateStyle: 'medium', timeStyle: 'short'});
  const stamp = (value) => value ? `${sdf.format(new Date(value))} SAST` : '';
  const action = (name, text, style = 'outline', attrs = '') =>
    `<button type="button" class="btn ${style}" data-sd="${name}" ${attrs}>${text}</button>`;
  const badge = (status) => `<span class="sd-badge sd-${escape(status)}">${escape(labels[status])}</span>`;
  const contexts = new Map();

  function reset(root) {
    const ctx = {root, leader: root === leader, token: '', issuePane: 'issues', filter: null};
    root.replaceChildren();
    contexts.set(root, ctx);
    return ctx;
  }
  reset(leader);
  reset(councillor);

  function draw(ctx, title, subtitle, content, controls = '') {
    if (contexts.get(ctx.root) !== ctx) return;
    ctx.root.innerHTML = `<header class="sd-heading"><div><h1 tabindex="-1">${title}</h1>${subtitle ? `<p>${subtitle}</p>` : ''}</div>
      ${controls ? `<div class="sd-actions">${controls}</div>` : ''}</header>
      <p class="sd-message" aria-live="polite" role="status"></p>${content}`;
    (ctx.root.querySelector('[data-focus]') || ctx.root.querySelector('h1')).focus({preventScroll: true});
  }

  function notify(ctx, text, error = false) {
    const el = ctx.root.querySelector('.sd-message');
    if (!el || contexts.get(ctx.root) !== ctx) return;
    el.textContent = text;
    el.classList.toggle('sd-error', error);
    if (error) { el.tabIndex = -1; el.focus(); }
  }

  const headers = (ctx) => ({Authorization: 'Bearer ' + ctx.token});
  const json = (ctx, route, method = 'GET', body) => api(path + route, {
    method, headers: headers(ctx), ...(body ? {body: JSON.stringify(body)} : {}),
  });

  async function run(ctx, button, work) {
    if (ctx.busy) return;
    ctx.busy = true;
    if (button) button.disabled = true;
    try { await work(); }
    catch (err) {
      if (contexts.get(ctx.root) !== ctx) return;
      if (err.status === 401 && ctx.token) {
        ctx.token = '';
        signIn(ctx, 'Your Eskom escalation session ended. Sign in again.');
      } else {
        notify(ctx, friendlyErrorMessage(err, !err.status && err.message ? err.message : 'The request could not be completed. Try again.'), true);
      }
    } finally {
      ctx.busy = false;
      if (button) button.disabled = false;
    }
  }

  function signIn(ctx, notice) {
    const id = `${ctx.root.id}-code`;
    const title = ctx.issuePane === 'inventory' ? 'Inventory' : ctx.issuePane === 'calendar' ? 'Calendar' : ctx.issuePane === 'contacts' || ctx.issuePane === 'draft-contacts' ? 'Reporting contacts' : 'Service delivery';
    draw(ctx, title, '',
      `<form class="sd-panel sd-login" data-form="login"><h2>Enter your access code</h2>
       <p>${ctx.leader ? 'Use your leadership access code.' : 'Use the private code issued by your coordinator.'}</p>
       <div class="field"><label for="${id}">Service access code</label><input id="${id}" name="code" type="password"
       required minlength="24" maxlength="128" autocomplete="off"></div><button class="btn primary">Sign in</button></form>`,
      ctx.leader || !ctx.issueDraft ? '' : action('draft-return', 'Return to draft', 'link'));
    if (notice) notify(ctx, notice, true);
  }

  async function logIn(ctx, form) {
    const {token} = await api(path + (ctx.leader ? '/leader/login' : '/login'), {
      method: 'POST', headers: ctx.leader ? leaderHeaders() : {},
      body: JSON.stringify({code: form.elements.code.value, ...(ctx.leader ? {} : {person_id: personId})}),
    });
    ctx.token = token;
    if (ctx.issuePane === 'draft-contacts') return issues.resumeDraftContacts(ctx);
    if (ctx.issueDraft) return issues.saveDraft(ctx);
    if (ctx.issuePane === 'contacts') return issues.openContacts(ctx);
    if (ctx.issuePane === 'calendar') return openCalendar(ctx);
    if (ctx.issuePane === 'eskom') return list(ctx);
    if (ctx.issuePane === 'inventory') return inventory.open(ctx);
    return issues.list(ctx);
  }

  const metrics = [
    ['new', 'New escalation requests'], ['actioned', 'Escalations actioned'],
    ['outstanding', 'Outstanding escalations'], ['resolved', 'Resolved escalations'],
  ];

  function dashboard(ctx) {
    return `<div class="sd-kpis">${metrics.map(([key, title]) =>
      `<button type="button" class="sd-filter" data-sd="filter" data-value="${key}" aria-pressed="${ctx.filter === key}">
       <span>${title}</span><strong>${ctx.data.summary[key]}</strong></button>`).join('')}</div>
       <p class="sd-register-hint">Outstanding includes new requests and actioned escalations that remain unresolved.</p>`;
  }

  function listing(ctx) {
    const id = `${ctx.root.id}-requests`;
    const title = metrics.find(([key]) => key === ctx.filter)?.[1] || (ctx.leader ? 'All escalation requests' : 'Submitted requests');
    const rows = ctx.data.requests.filter((row) =>
      !ctx.filter || (ctx.filter === 'outstanding' ? row.status !== 'resolved' : row.status === ctx.filter));
    draw(ctx, ctx.leader ? 'Eskom escalation register' : 'My Eskom requests',
      ctx.leader ? 'Review and action councillor escalation requests.' : `Requests submitted by ${escape(ctx.data.name)}.`,
      `${ctx.leader ? dashboard(ctx) : ''}
       <section class="sd-panel sd-case-list" aria-labelledby="${id}">
        <div class="sd-case-heading"><h2 id="${id}" tabindex="-1">${title}</h2>${ctx.filter ? action('clear', 'Show all', 'link') : ''}</div>
        <p>${rows.length} ${rows.length === 1 ? 'request' : 'requests'}</p>
        ${rows.length ? `<ul>${rows.map((row) => `<li><button type="button" class="sd-row" data-sd="detail" data-value="${escape(row.id)}">
          <span class="sd-service-mark" aria-hidden="true">E</span>
          <span class="sd-row-main"><strong>${escape(row.area)}</strong><span>${escape(row.ward)} · ${escape(row.municipality)} · ${escape(stamp(row.created_at))}</span></span>
          ${badge(row.status)}<span class="sd-chevron" aria-hidden="true">›</span></button></li>`).join('')}</ul>`
          : '<p class="sd-empty">No escalation requests to show.</p>'}</section>`,
      `${action('issues', ctx.leader ? 'Service overview' : 'My issues', 'outline')}${action('list', 'Refresh', 'link')}${action('lock', ctx.leader ? 'Lock register' : 'Sign out of requests', 'link')}`);
  }

  async function list(ctx) {
    ctx.issuePane = 'eskom';
    ctx.data = await json(ctx, endpoint);
    ctx.detail = null;
    listing(ctx);
  }

  function requests(ctx) {
    return ctx.token ? list(ctx) : signIn(ctx);
  }

  function facts(row) {
    return [
      ['Eskom reference', row.reference], ['Customer meter number', row.meter],
      ['Original WhatsApp report', stamp(row.reported_at)], ['72-hour threshold', stamp(row.eligible_at)],
      ['Affected area', row.area], ['Ward', row.ward], ['Municipality', row.municipality],
      ['Requested by', row.owner_name], ['Submitted to Kevin', stamp(row.created_at)], ['Register status', labels[row.status]],
      ...(row.actioned_at ? [['Actioned externally', stamp(row.actioned_at)]] : []),
    ];
  }

  function summary(row) {
    return [
      'Eskom fault escalation request · Ntsikana Constituency', `Ward Tracker request ${row.id}`,
      ...facts(row).map(([label, value]) => `${label}: ${value}`), `Fault description: ${row.description}`,
    ].join('\n');
  }

  function detail(ctx, notice) {
    const row = ctx.detail;
    const statusId = `${ctx.root.id}-status`;
    draw(ctx, escape(row.area), `${escape(row.ward)} · ${escape(row.municipality)}`,
      `<div class="sd-detail-grid"><section class="sd-panel"><div class="sd-case-heading">
       <h2>Escalation details</h2>${badge(row.status)}</div><p class="sd-description">${escape(row.description)}</p>
       <dl class="sd-details">${facts(row).map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
       ${row.updated_at ? `<p>Last updated by ${escape(row.updated_by)} · ${escape(stamp(row.updated_at))}</p>` : ''}
       ${ctx.leader ? `<form class="sd-inline-form" data-form="status"><div class="field">
         <label for="${statusId}">Escalation status</label><select id="${statusId}" name="status">
         ${Object.entries(labels).map(([key, label]) => `<option value="${key}" ${key === row.status ? 'selected' : ''}>${label}</option>`).join('')}
         </select></div><button class="btn outline">Save status</button></form>` : ''}
       </section>
       ${ctx.leader ? `<section class="sd-panel sd-copy-card"><h2>Copy escalation summary</h2>
         <p>Use this summary when you contact Eskom. Update the register after you take action.</p>
         <textarea class="sd-copy" readonly aria-label="Complete Eskom escalation summary">${escape(summary(row))}</textarea>
         ${action('copy', 'Copy summary', 'primary')}</section>` : ''}</div>`,
      action('list', ctx.leader ? '← Back to register' : '← My Eskom requests', 'link'));
    if (notice) notify(ctx, notice);
  }

  async function copyText(ctx, text, announcement) {
    try { await navigator.clipboard.writeText(text); notify(ctx, announcement); }
    catch {
      const target = ctx.root.querySelector('.sd-copy, .sd-message-copy');
      target.hidden = false;
      target.value = text;
      target.focus();
      target.select();
      notify(ctx, 'Message selected. Use your device’s copy command.');
    }
  }

  async function raw(ctx, endpoint, method = 'GET', body) {
    const response = await fetch(API_BASE + path + endpoint, {method, body, headers: headers(ctx), cache: 'no-store'});
    if (response.ok) return response;
    const result = await response.json().catch(() => ({}));
    throw Object.assign(new Error('The evidence request failed.'), {status: response.status, detail: result.detail});
  }

  function openCalendar(ctx) {
    const scope = ctx.leader ? 'leader' : 'councillor';
    window.WardOperationsCalendar.open(scope, ctx.leader ? leaderHeaders : () => headers(ctx), () => {
      if (ctx.leader) {
        show('screenLeadership');
        leaderDetailBack();
        setLeaderNavCurrent(document.querySelector('[data-leader-jump="leaderDashboardView"]'));
      } else {
        show('screenServiceDelivery');
        issues.list(ctx).catch((error) => notify(ctx, friendlyErrorMessage(error, 'Could not load issues.'), true));
      }
    });
  }

  const issues = window.createServiceIssues({escape, action, draw, stamp, json, notify, login: signIn,
    copy: copyText, raw, calendar: openCalendar});
  const inventory = window.createInventory({escape, action, draw, stamp, json, notify, login: signIn, raw});

  async function click(ctx, button) {
    const {sd, value} = button.dataset;
    if (sd.startsWith('inventory')) return inventory.click(ctx, button);
    if (sd === 'issues' || sd.startsWith('issue-')) return issues.click(ctx, button);
    switch (sd) {
      case 'eskom-register': return requests(ctx);
      case 'draft-return': return issues.draftForm(ctx);
      case 'list': await list(ctx); window.scrollTo(0, 0); return;
      case 'lock': {
        const unlocked = reset(ctx.root);
        return unlocked.leader ? signIn(unlocked) : issues.open(unlocked);
      }
      case 'filter': case 'clear': {
        ctx.filter = sd === 'clear' ? null : value;
        listing(ctx);
        $(`${ctx.root.id}-requests`).focus();
        return;
      }
      case 'detail':
        ctx.detail = await json(ctx, `${endpoint}/${encodeURIComponent(value)}`);
        detail(ctx);
        window.scrollTo(0, 0);
        return;
      case 'copy': return copyText(ctx, summary(ctx.detail), 'Escalation summary copied.');
    }
  }

  async function submit(ctx, form) {
    if (form.dataset.form === 'login') return logIn(ctx, form);
    if (form.dataset.form?.startsWith('inventory-')) return inventory.submit(ctx, form);
    if (form.dataset.form?.startsWith('issue-')) return issues.formAction(ctx, form);
    if (form.elements.status.value === 'actioned' && ctx.detail.status !== 'actioned' &&
        !confirm('Confirm you have actioned this escalation externally.')) return;
    const {id, version} = ctx.detail;
    ctx.detail = await json(ctx, `${endpoint}/${id}/status`, 'PATCH', {status: form.elements.status.value, version});
    return detail(ctx, 'Escalation status updated.');
  }

  for (const root of [leader, councillor]) {
    root.addEventListener('click', (event) => {
      const button = event.target.closest('[data-sd]');
      const ctx = contexts.get(root);
      if (button) run(ctx, button, () => click(ctx, button));
    });
    root.addEventListener('submit', (event) => {
      event.preventDefault();
      const ctx = contexts.get(root);
      run(ctx, event.submitter, () => submit(ctx, event.target));
    });
    root.addEventListener('change', (event) => {
      if (['supply', 'ward', 'municipality', 'authority'].includes(event.target.name) && event.target.form?.dataset.form === 'issue-draft-form') {
        issues.change(contexts.get(root), event.target.form, event.target.name);
      }
    });
  }

  $('serviceCouncillorOpen').onclick = () => {
    show('screenServiceDelivery');
    issues.open(reset(councillor));
  };
  $('myInventory').onclick = () => {
    show('screenServiceDelivery');
    inventory.open(reset(councillor));
  };
  $('serviceCouncillorCalendar').onclick = () => {
    show('screenServiceDelivery');
    const ctx = reset(councillor);
    ctx.issuePane = 'calendar';
    signIn(ctx);
  };
  $('serviceCouncillorBack').onclick = () => {
    const ctx = contexts.get(councillor);
    const unsaved = ctx.issueDraft && (ctx.issueDraft.description || ctx.issueDraft.area || $('sd-description')?.value || $('sd-area')?.value);
    if (ctx.busy || (unsaved && !confirm('Discard the unsaved draft changes?'))) return;
    reset(councillor);
    show('screenWeek');
    $('serviceCouncillorOpen').focus();
  };

  function openLeaderWorkspace(pane, nav) {
    const existing = contexts.get(leader);
    if (!leader.hidden && existing?.busy) return;
    setLeaderNavCurrent(nav);
    if (leader.hidden) {
      for (const id of ['leaderDashboardView', 'leaderReportsView', 'leaderMeetingView', 'leaderWardDetailView', 'leaderCampaignDetailView']) $(id).hidden = true;
      showLeaderChrome(false);
      leader.hidden = false;
      const ctx = reset(leader);
      ctx.issuePane = pane;
      return signIn(ctx);
    }
    existing.issuePane = pane;
    if (!existing.token) return signIn(existing);
    return run(existing, nav, () => pane === 'inventory' ? inventory.open(existing) : issues.list(existing));
  }
  $('leaderNavService').onclick = () => openLeaderWorkspace('issues', $('leaderNavService'));
  $('leaderNavInventory').onclick = () => openLeaderWorkspace('inventory', $('leaderNavInventory'));
  $('leaderLogout').addEventListener('click', () => { leader.hidden = true; reset(leader); });
  new MutationObserver(() => { if (leader.hidden) reset(leader); }).observe(leader, {attributes: true, attributeFilter: ['hidden']});
  new MutationObserver(() => {
    if (!$('screenLeadership').classList.contains('active') && !leader.hidden) leader.hidden = true;
  }).observe($('screenLeadership'), {attributes: true, attributeFilter: ['class']});
  window.addEventListener('beforeunload', (event) => {
    const ctx = contexts.get(councillor);
    if (navigator.userActivation?.hasBeenActive !== false && ctx.issueDraft && (ctx.issueDraft.description || ctx.issueDraft.area || $('sd-description')?.value || $('sd-area')?.value)) {
      event.preventDefault(); event.returnValue = true;
    }
  });

  const dialog = document.createElement('dialog');
  dialog.className = 'sd-panel sd-code-dialog';
  dialog.setAttribute('aria-labelledby', 'sd-code-title');
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.replaceChildren());
  $('rosterList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-sd-credential]');
    if (!button) return;
    dialog.innerHTML = `<form data-roster-id="${escape(button.dataset.sdCredential)}">
      <h2 id="sd-code-title">Issue an Eskom escalation access code</h2>
      <p>Issuing a new code ends this councillor’s existing escalation sessions and replaces the previous code.</p>
      <div class="field"><label for="sd-provisioning-code">Provisioning access code</label>
      <input id="sd-provisioning-code" name="code" type="password" required minlength="24" maxlength="128" autocomplete="off"></div>
      <p role="status" aria-live="polite"></p><div class="sd-actions"><button class="btn primary">Issue code</button>
      <button class="btn link" formmethod="dialog" formnovalidate>Cancel</button></div></form>`;
    dialog.showModal();
  });
  dialog.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!form.dataset.rosterId || event.submitter?.formMethod === 'dialog') return;
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const {code} = await api(path + '/credentials/' + encodeURIComponent(form.dataset.rosterId), {
        method: 'POST', headers: adminHeaders(), body: JSON.stringify({code: form.elements.code.value}),
      });
      if (!adminToken || !form.isConnected) return;
      dialog.innerHTML = `<h2 id="sd-code-title">Councillor escalation access code</h2><p>Share this code privately. It is shown once.</p>
        <div class="field"><input aria-label="Eskom escalation access code" readonly value="${escape(code)}"></div>
        <form method="dialog"><button class="btn primary">Done</button></form>`;
      dialog.querySelector('input').select();
    } catch (err) {
      form.querySelector('[role="status"]').textContent = friendlyErrorMessage(err, 'The escalation access code could not be issued.');
    } finally { button.disabled = false; }
  });
})();
