'use strict';

window.createServiceIssues = function ({escape, action, draw, stamp, json, notify, login, statusForm}) {
  const prefix = '/issues';
  const supplies = {
    water: {bulk:'Bulk water supply', reticulation:'Local water pipes', unknown:'Not sure'},
    electricity: {municipal:'Municipal electricity', eskom:'Eskom', unknown:'Not sure'},
  };
  const channels = {whatsapp:'WhatsApp', phone:'Phone', email:'Email', in_person:'In person', portal:'Reporting portal', other:'Other'};
  const eskomLabels = {reported_at:'Original WhatsApp reporting date and time', reference:'Eskom reference number',
    meter:'Customer meter number', area:'Affected area', ward:'Ward', municipality:'Municipality', description:'Brief fault description'};
  const eskomMissing = row => row.eskom_missing || [];
  const eskomAdvice = {
    reported_at:'Check the original Eskom WhatsApp conversation for the date and time. Update the issue to record it.',
    reference:'Contact Eskom on WhatsApp and obtain the fault reference number.',
    meter:'Ask the affected customer for their electricity meter number, or check their electricity bill or prepaid receipt.',
    area:'Confirm the affected street, village or area with the resident.',
    ward:'Confirm the ward with the constituency office if you are unsure.',
    municipality:'Confirm which municipality the affected area falls within. Ask the constituency office if unsure.',
    description:'Ask the resident what is affected and briefly describe the fault.',
  };
  const dateInput = value => new Date(new Date(value).getTime() + 7200000).toISOString().slice(0, 16);
  const dateValue = value => value ? `${value}:00+02:00` : null;
  const options = (items, value) => Object.entries(items).map(([key, label]) =>
    `<option value="${escape(key)}" ${key === value ? 'selected' : ''}>${escape(label)}</option>`).join('');
  const kind = row => row.service === 'water' ? 'Water' : 'Electricity';
  const hoursSince = (row, now = Date.now()) => row.reported_at ? (now - Date.parse(row.reported_at)) / 3600000 : null;
  const overdue = (row, now) => (row.supply === 'eskom' || row.legacy) && !row.resolved_at && hoursSince(row, now) >= 72;
  const checkDue = (row, now = Date.now()) => overdue(row, now) && !row.hazard && row.channel === 'whatsapp' &&
    (!row.eskom_check_after || Date.parse(row.eskom_check_after) <= now);
  const elapsed = (row) => {
    const hours = hoursSince(row, row.resolved_at ? Date.parse(row.resolved_at) : Date.now());
    if (hours === null) return '';
    const full = Math.max(0, Math.floor(hours));
    return full < 24 ? `${full} h` : `${Math.floor(full / 24)} d ${full % 24} h`;
  };
  const issuePath = id => `${prefix}/${encodeURIComponent(id)}`;
  const back = () => action('issues', '← All issues', 'link');

  function guidance(service, supply) {
    const advice = {
      bulk:'Report bulk water supply faults to Amathole District Municipality.',
      reticulation:'Confirm who manages the local pipes. Report directly to that water authority.',
      municipal:'Report directly to the municipal electricity official.',
      eskom:'Report directly via Eskom WhatsApp. After 72 hours, check whether electricity is back on.',
    };
    const link = supply === 'eskom' ? '<a href="https://wa.me/27860037566" target="_blank" rel="noopener noreferrer">Eskom WhatsApp · 0860 037 566</a>' : '';
    const instruction = advice[supply] || (service === 'water' ? 'Ask your municipality who handles the water fault.' : 'Check the electricity bill or prepaid receipt, or ask the municipality who supplies the area.');
    return instruction ? `<aside class="sd-guidance"><p>${instruction}</p>${link}</aside>` : '';
  }

  function formValue(form, field) {
    return String(form.elements[field]?.value || '').trim();
  }

  function authorityFor(d) {
    const municipality = ['Amahlathi', 'Raymond Mhlaba'].find(name => name.toLowerCase() === (d.municipality || '').trim().toLowerCase());
    return {bulk:'Amathole District Municipality', eskom:'Eskom',
      municipal:municipality ? `${municipality} Local Municipality` : ''}[d.supply] || '';
  }

  function remember(d, form) {
    for (const field of form.elements) {
      if (field.name) d[field.name] = field.type === 'checkbox' ? field.checked : field.value;
    }
  }

  function draftForm(ctx) {
    const d = ctx.issueDraft;
    const choice = (name, label, value) => action(name, label, 'outline', `data-value="${escape(value)}"`);
    const choices = (name, items) => `<div class="sd-guide-choices">${Object.entries(items)
      .map(([value, label]) => choice(name, label, value)).join('')}</div>`;
    const input = (key, label, max, required = false) => `<div class="field"><label for="sd-${key}">${label}</label>
      <input id="sd-${key}" name="${key}" maxlength="${max}" value="${escape(d[key])}" ${required ? 'required' : ''}></div>`;
    const form = content => `<form data-form="issue-draft-form">${content}</form>`;
    const submit = label => `<button class="btn primary" type="submit">${label}</button>`;
    const steps = [
      () => ['Which service is affected?', choices('issue-service', {water:'Water', electricity:'Electricity'})],
      () => [d.service === 'water' ? 'What kind of water fault is it?' : 'Who supplies the electricity?',
        `${d.service === 'electricity' ? '<p class="sd-supplier-hint">Check the electricity bill or prepaid receipt.</p>' : ''}
        ${choices('issue-supply', supplies[d.service])}`],
      () => ['Where is the problem?', form(`${guidance(d.service, d.supply)}
        ${input('area', 'Affected area', 160, d.supply !== 'eskom')}
        <div class="field"><label for="sd-description">Briefly describe the problem</label><textarea id="sd-description"
          name="description" rows="2" maxlength="1200" ${d.supply !== 'eskom' ? 'required' : ''}>${escape(d.description)}</textarea></div>
        <details class="sd-record-location" ${d.ward && d.municipality ? '' : 'open'}>
          <summary>${escape([d.ward, d.municipality].filter(Boolean).join(' · ') || 'Ward and municipality')}</summary>
          <div class="sd-record-fields">${input('ward', 'Ward', 160)}${input('municipality', 'Municipality', 160)}</div>
        </details>${submit('Continue')}`)],
      () => ['Have you already reported it?', `<p>Ward Tracker keeps your record. Contact the responsible authority directly to report the fault.</p>
        ${choices('issue-reported', {yes:'Yes, I reported it', no:'No, save issue'})}`],
      () => ['How did you report it?', d.supply === 'unknown' ?
        `<p>Confirm the supply type before adding reporting details. You can save the issue now and add those details later.</p>
        ${action('issue-save-without-report', 'Save issue without report details', 'primary')}` : form(`
        ${authorityFor(d) ? `<p>Reported to <strong>${escape(authorityFor(d))}</strong></p>` : input('authority', 'Authority you contacted', 160, true)}
        <div class="field"><label for="sd-reported">${d.supply === 'eskom' ? 'Original WhatsApp reporting date and time (SAST)' : 'Date and time reported (SAST)'}</label>
          <input id="sd-reported" name="reported" type="datetime-local" value="${escape(d.reported)}" max="${dateInput(Date.now())}" required></div>
        ${d.supply === 'eskom' ? '<p>Reporting channel · Eskom WhatsApp</p>' :
          `<div class="field"><label for="sd-channel">Reporting channel</label><select id="sd-channel" name="channel">${options(channels, d.channel || 'phone')}</select></div>`}
        ${d.supply === 'eskom' ? `
          ${d.has_reference ? '<p>Eskom reference number recorded.</p>' : input('reference', eskomLabels.reference, 160)}
          ${d.has_meter ? '<p>Customer meter number recorded.</p>' : input('meter', eskomLabels.meter, 120)}
          <p>Enter the original reporting date and time. You can add a missing reference or meter number later.</p>` : `
          ${input('reference', 'Reference number', 160)}
          <label class="sd-check"><input name="no_reference" type="checkbox" ${d.no_reference ? 'checked' : ''}> No reference received</label>
          ${input('official', 'Official contacted (optional)', 160)}`}
        ${submit('Save issue')}
        ${d.supply === 'eskom' ? action('issue-save-without-report', 'Save as unreported draft', 'link') : ''}`)],
    ];
    const [question, body] = steps[d.step]();
    draw(ctx, d.id ? 'Update issue' : 'Record an issue', '',
      `<section class="sd-panel sd-record-form"><h2 id="sd-guide-question" tabindex="-1">${question}</h2>${body}
      ${d.step ? action('issue-back', 'Back', 'link') : ''}</section>`, action('issue-cancel', '← All issues', 'link'));
    ctx.root.querySelector('#sd-guide-question')?.focus();
  }

  async function saveDraft(ctx, reported = false) {
    const d = ctx.issueDraft;
    const fields = Object.fromEntries(['service','supply','area','description','ward','municipality']
      .map(key => [key, String(d[key] || '').trim()]));
    fields.authority = authorityFor(d) || (d.authority || '').trim();
    if (d.hazard && fields.service === 'electricity') fields.hazard = true;
    fields.supplier_confirmed = fields.service === 'electricity' && ['municipal', 'eskom'].includes(fields.supply);
    if (reported) {
      const reportedAt = dateValue(d.reported);
      const instant = Date.parse(reportedAt);
      if (!Number.isFinite(instant)) throw new Error('Enter the original reporting date and time.');
      if (instant > Date.now()) throw new Error('The reporting date and time cannot be in the future.');
      const reference = (d.reference || '').trim();
      if (fields.supply !== 'eskom' && Boolean(reference) === Boolean(d.no_reference)) throw new Error('Enter a reference number or select No reference received.');
      fields.report = {
        reported_at:reportedAt, channel:fields.supply === 'eskom' ? 'whatsapp' : d.channel || 'phone',
        official:d.official || '', reference, no_reference:fields.supply === 'eskom' ? !reference : Boolean(d.no_reference),
        meter:fields.supply === 'eskom' ? d.meter || '' : '',
      };
    }
    const row = d.id
      ? await json(ctx, issuePath(d.id), 'PUT', {...fields, version:d.version})
      : await json(ctx, prefix, 'POST', {...fields, request_id:d.request_id});
    await getIssue(ctx, row.id, 'Issue recorded');
    ctx.issueDraft = null;
  }

  async function list(ctx) {
    if (!ctx.token) return login(ctx);
    ctx.issueDraft = null;
    ctx.issue = null;
    const data = await json(ctx, prefix);
    let rows = data.issues;
    if (ctx.leader) {
      const queue = await json(ctx, '/escalations');
      const linked = new Map(queue.requests.filter(row => row.issue_id).map(row => [row.issue_id, row]));
      // Kevin's action queue contains only submitted, validated escalations.
      // The underlying issue register and aggregate reports remain intact.
      rows = rows.filter(row => linked.has(row.id)).map(row => ({...row, escalation:linked.get(row.id)}));
      const issueIds = new Set(rows.map(row => row.id));
      rows.push(...queue.requests.filter(row => !issueIds.has(row.issue_id)).map(row => ({
        ...row, supply:'eskom', service:'electricity', legacy:true,
        resolved_at:row.status === 'resolved' ? row.created_at : null, escalation:row,
      })));
      const priority = row => row.resolved_at ? 0 : row.escalation?.status === 'new' ? 3 : overdue(row) ? 2 : 1;
      rows.sort((a,b) => priority(b)-priority(a) || Date.parse(b.created_at)-Date.parse(a.created_at));
    } else {
      const now = Date.now();
      rows = [...rows].sort((a,b) => Number(checkDue(b, now)) - Number(checkDue(a, now)));
    }
    ctx.issueRows = rows;
    renderList(ctx);
  }

  function renderList(ctx, restoreFocus = false) {
    const all = ctx.issueRows;
    const filters = {all:'All escalations', unresolved:'Unresolved', resolved:'Resolved', eskom:'Awaiting Kevin'};
    const filter = ctx.issueFilter || 'all';
    const rows = all.filter(row => ({
      all: true, unresolved: !row.resolved_at, resolved: Boolean(row.resolved_at), eskom: !row.resolved_at && row.escalation?.status === 'new',
    })[filter]);
    const metrics = ctx.leader ? [
      ['Total escalations', all.length], ['Unresolved', all.filter(row => !row.resolved_at).length],
      ['Resolved', all.filter(row => row.resolved_at).length], ['Awaiting Kevin', all.filter(row => !row.resolved_at && row.escalation?.status === 'new').length],
    ] : [];
    const state = row => !ctx.leader && checkDue(row) ? 'Check if power is back' : row.resolved_at ? 'Resolved' : row.escalation?.status === 'new' ? 'Escalation requested' :
      row.escalation?.status === 'actioned' ? 'Actioned · unresolved' :
      !ctx.leader && row.reported_at && eskomMissing(row).length ? 'Missing information' :
      row.eskom_report_pending ? 'Incomplete Eskom report' : row.reported_at ? 'Unresolved' : 'Not yet reported';
    draw(ctx, 'Service Delivery', ctx.leader ? 'Only confirmed, complete Eskom escalation requests appear here.' : 'Keep a record of faults and follow-ups.',
      `${metrics.length ? `<dl class="sd-kpis sd-register-metrics">${metrics.map(([label, count]) => `<div><dt>${label}</dt><dd>${count}</dd></div>`).join('')}</dl>` : ''}
      ${!ctx.leader && rows.some(row => checkDue(row)) ? '<p class="sd-guidance">Open an Eskom issue marked “Check if power is back” to record an update.</p>' : ''}
      <section class="sd-panel sd-case-list"><h2>${ctx.leader ? 'Eskom escalation queue' : 'Recorded issues'}</h2>
      ${ctx.leader ? `<div class="field"><label for="sd-issue-filter">Show escalations</label><select id="sd-issue-filter">${options(filters, filter)}</select></div>
      <p role="status">${rows.length} ${rows.length === 1 ? 'escalation' : 'escalations'}</p>` : ''}
      ${rows.length ? `<ul>${rows.map(row => `<li><button type="button" class="sd-row" data-sd="${row.legacy ? 'detail' : 'issue-detail'}" data-value="${escape(row.id)}">
      <span class="sd-service-mark" aria-hidden="true">${kind(row)[0]}</span>
      <span class="sd-row-main"><strong>${escape(row.area || 'Affected area still needed')}</strong><span>${escape([kind(row), row.ward, row.municipality, ctx.leader && row.owner_name].filter(Boolean).join(' · '))}</span></span>
      <span class="sd-badge sd-${row.resolved_at ? 'resolved' : overdue(row) || row.escalation?.status === 'new' ? 'new' : 'actioned'}">${state(row)}</span></button></li>`).join('')}</ul>`
      : `<p>${filter === 'all' ? (ctx.leader ? 'No escalations submitted yet.' : 'No issues recorded yet.') : 'No escalations match this filter.'}</p>`}</section>`, ctx.leader ? '' : action('issue-new', 'Record an issue', 'primary'));
    if (restoreFocus) ctx.root.querySelector('#sd-issue-filter').focus();
  }

  function resolutionForm(row, leader) {
    if (row.resolved_at) return '';
    const service = row.service === 'water' ? 'water' : 'electricity';
    if (leader) return `<section class="sd-panel"><h2>Has the fault been fixed?</h2>
      <div class="sd-guide-choices">${action('issue-resolve-now', 'Yes — Mark resolved', 'primary')}</div></section>`;
    if (!row.reported_at) return `<section class="sd-panel sd-next-step"><h2>Next step: report the fault</h2>
      ${guidance(row.service, row.supply)}
      <p>Contact the responsible authority. Once you have reported the fault, press the button below.</p>
      <div class="sd-guide-choices">${action('issue-edit', 'I have reported it / update details', 'primary')}</div></section>`;
    return `<section class="sd-panel sd-followup-options"><details><summary>Add a follow-up note (optional)</summary><form data-form="issue-followup">
      <div class="field"><label for="sd-note">Follow-up note</label><textarea id="sd-note" name="note" rows="2" maxlength="1200" required></textarea></div>
      <div class="field"><label for="sd-next">Next follow-up (optional, SAST)</label><input id="sd-next" name="next" type="datetime-local" min="${dateInput(Date.now())}"></div>
      <button class="btn outline">Save follow-up</button></form></details></section>`;
  }

  function restorationCheck(row) {
    if (!row.reported_at || row.resolved_at) return '';
    const due = checkDue(row);
    const service = row.service === 'water' ? 'water' : 'electricity';
    const eskom = row.supply === 'eskom';
    const waiting = eskom && !due && !row.escalation;
    return `<section class="sd-panel sd-next-step ${due ? 'sd-restoration-check' : ''}">
      <h2>Is the ${service} back on?</h2><p>${escape(row.area || 'Affected area still needed')}</p>
      <p>Check with the affected resident before answering.</p>
      <div class="sd-guide-choices">
        ${action('issue-resolve-now', 'Yes — Mark resolved', 'primary')}
        ${due && !row.escalation ? action('issue-review', eskomMissing(row).length ? 'No — Complete missing information' : 'No — Request Kevin’s review', 'outline') :
          row.escalation ? '<p>Kevin already has this request.</p>' : action('issue-still-off', 'No — Still off', 'outline')}
        ${action(due ? 'issue-check' : 'issue-snooze', 'Not sure — Check tomorrow', 'outline', 'data-value="later"')}
      </div>
      ${waiting ? '<p>For Eskom, only request escalation after 72 hours from the original WhatsApp report. You can close the issue whenever service returns.</p>' : ''}
    </section>`;
  }

  function eskomReadiness(row, leader, requesting) {
    if (row.supply !== 'eskom' || row.resolved_at) return '';
    if (row.escalation) return leader ? '' : `<section class="sd-panel"><h2>Eskom escalation</h2><p>${row.escalation.status === 'actioned' ? 'Actioned by Kevin.' : row.escalation.status === 'resolved' ? 'Escalation closed.' : 'Awaiting Kevin’s review.'}</p></section>`;
    const missing = eskomMissing(row);
    const eligible = row.reported_at && Date.parse(row.reported_at) + 72 * 3600000;
    if (!missing.length && (row.hazard || row.channel && row.channel !== 'whatsapp')) return '';
    if (!missing.length && (!eligible || Date.now() >= eligible) && !leader) return '';
    const input = key => `<div class="field"><label for="sd-complete-${key}">${eskomLabels[key]}</label>
      ${key === 'description' ? '<textarea id="sd-complete-description" name="description" rows="2" maxlength="1200"></textarea>' :
        `<input id="sd-complete-${key}" name="${key}" maxlength="${key === 'meter' ? 120 : 160}">`}</div>`;
    return `<section class="sd-panel"><h2>${missing.length ? 'Missing information' : 'Eskom escalation'}</h2>
      ${missing.length ? `<p>This issue cannot be escalated until all required information is complete.</p><ul>${missing.map(key => `<li><strong>${eskomLabels[key]}</strong> — ${eskomAdvice[key]}</li>`).join('')}</ul>${missing.includes('reference') ? '<p><a href="https://wa.me/27860037566" target="_blank" rel="noopener noreferrer">Contact Eskom on WhatsApp · 0860 037 566</a></p>' : ''}` : ''}
      ${eligible && Date.now() < eligible ? `<p>Available from ${escape(stamp(eligible))} if still unresolved.</p>` : ''}
      ${leader && !missing.length && eligible && Date.now() >= eligible ? '<p>Ready for escalation</p>' : ''}
      ${!leader && row.reported_at && missing.length ? `
        <form data-form="${requesting ? 'issue-escalate' : 'issue-eskom-details'}">
          ${missing.map(input).join('')}
          <button class="btn primary">${requesting ? 'Save details and request review' : 'Save missing details'}</button>
        </form>` : ''}</section>`;
  }

  function issueDetail(ctx, notice) {
    const row = ctx.issue;
    const badge = row.resolved_at ? 'Resolved' : row.eskom_report_pending ? 'Incomplete Eskom report' : row.reported_at ? 'Unresolved' : 'Not yet reported';
    const facts = [
      ['Councillor', row.owner_name], ['Ward', row.ward], ['Municipality', row.municipality], ['Authority', row.authority],
      ['Reported externally', stamp(row.reported_at)], ['Elapsed time', elapsed(row)], ['Channel', channels[row.channel]],
      ['Official', row.official], [row.supply === 'eskom' ? 'Eskom reference' : 'Reference', row.reference || ctx.detail?.reference || (row.has_reference ? 'Recorded' : row.no_reference ? 'No reference received' : '')],
      ['Meter number', row.meter || ctx.detail?.meter || (row.has_meter ? 'Recorded' : '')], ['Verified by', row.verified_by],
      ['Next follow-up', !row.resolved_at && stamp(row.followup_at)], ['Resolved', stamp(row.resolved_at)],
    ];
    draw(ctx, escape(row.area || 'Affected area still needed'), kind(row),
      `${!ctx.leader ? (row.reported_at ? restorationCheck(row) : resolutionForm(row, false)) : ''}
      ${!ctx.leader && !row.resolved_at ? eskomReadiness(row, false, ctx.showIssueReview) : ''}
      <div class="sd-detail-grid"><div class="sd-stack"><section class="sd-panel">
        <div class="sd-case-heading"><h2>Issue details</h2><span class="sd-badge">${badge}</span></div>
        ${row.description ? `<p class="sd-description">${escape(row.description)}</p>` : ''}
        <dl class="sd-details">${facts.filter(([,value]) => value).map(([label,value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>

      </section>
      ${ctx.leader ? eskomReadiness(row, true, ctx.showIssueReview) : ''}
      ${ctx.leader && ctx.detail ? `<section class="sd-panel"><h2>Eskom escalation</h2>${statusForm(ctx.detail)}
      ${ctx.detail.actioned_at ? `<p>Action recorded ${escape(stamp(ctx.detail.actioned_at))}</p>` : ''}</section>` : ''}
      </div><div class="sd-stack">
      ${row.reported_at && !row.resolved_at ? resolutionForm(row, ctx.leader) : ''}
      ${ctx.leader && row.reported_at && !row.verified_at ? `<details class="sd-panel"><summary>Record independent verification</summary>
        <form data-form="issue-verify"><div class="field"><label for="sd-proof">Confirmation source</label><textarea id="sd-proof" name="source" rows="2" maxlength="1200" required></textarea></div>
        <button class="btn outline">Save verification</button></form></details>` : ''}
      <details class="sd-panel"><summary>History</summary><ol class="sd-history">${[...(row.history || [])].reverse().map(event =>
        `<li><strong>${escape(event.type)}</strong><small>${escape(event.actor)} · ${escape(stamp(event.at))}</small>
        ${event.scheduled_for ? `<p>Scheduled for ${escape(stamp(event.scheduled_for))}</p>` : ''}
        ${event.note ? `<p>${escape(event.note)}</p>` : ''}</li>`).join('')}</ol></details>
      ${!ctx.leader ? `<section class="sd-panel sd-removal"><h2>Recorded by mistake?</h2>${!row.escalation && !row.verified_at && !row.escalation_started ? action('issue-remove','Remove issue','outline') : '<p>Contact the constituency office to correct an escalated or verified issue.</p>'}</section>` : ''}</div></div>`, back());
    if (notice) notify(ctx, notice);
  }

  async function getIssue(ctx, id, notice) {
    ctx.showIssueReview = false;
    ctx.issue = await json(ctx, issuePath(id));
    ctx.detail = ctx.leader && ctx.issue.escalation
      ? await json(ctx, '/escalations/' + encodeURIComponent(ctx.issue.escalation.id)) : null;
    issueDetail(ctx, notice);
  }

  async function formAction(ctx, form) {
    const name = form.dataset.form;
    if (name === 'issue-draft-form') {
      remember(ctx.issueDraft, form);
      if (ctx.issueDraft.step === 4) return saveDraft(ctx, true);
      ctx.issueDraft.step = 3;
      return draftForm(ctx);
    }
    const {id, version} = ctx.issue;
    const value = field => formValue(form, field);
    if (name === 'issue-eskom-details' || name === 'issue-escalate') {
      const details = Object.fromEntries(eskomMissing(ctx.issue).map(key => [key, value(key)]));
      if (!Object.values(details).some(Boolean)) throw new Error('Enter at least one missing detail.');
      const saved = await json(ctx, `${issuePath(id)}/eskom-details`, 'POST', {version, ...details});
      if (name === 'issue-escalate' && ctx.showIssueReview && checkDue(saved) && !eskomMissing(saved).length) {
        await json(ctx, `${issuePath(id)}/escalate`, 'POST', {});
        return getIssue(ctx, id, 'Request recorded for Kevin.');
      }
      return getIssue(ctx, id, 'Details saved.');
    }
    const actions = {
      'issue-followup': ['follow-up', {version, note:value('note'), next_at:dateValue(value('next'))}, 'Follow-up saved.'],
      'issue-resolve': ['resolve', {version, note:value('source')}, 'Resolution saved.'],
      'issue-verify': ['verify', {version, source:value('source')}, 'Verification saved.'],
    };
    const [suffix, body, notice] = actions[name];
    await json(ctx, `${issuePath(id)}/${suffix}`, 'POST', body);
    return getIssue(ctx, id, notice);
  }

  return {open:list, list, getIssue, formAction, filter(ctx, value) {
    ctx.issueFilter = value;
    renderList(ctx, true);
  }, async click(ctx, button) {
    const {sd,value} = button.dataset;
    switch (sd) {
      case 'issues': return list(ctx);
      case 'issue-new':
        ctx.issueDraft = {step:0, municipality:personArea.municipality || '',
          ward:personArea.ward || '', request_id:crypto.randomUUID()};
        return draftForm(ctx);
      case 'issue-edit':
        ctx.issueDraft = {...ctx.issue, step:2};
        return draftForm(ctx);
      case 'issue-service':
        if (ctx.issueDraft.service !== value) {
          ctx.issueDraft.service = value;
          ctx.issueDraft.supply = '';
        }
        ctx.issueDraft.step = 1;
        return draftForm(ctx);
      case 'issue-supply':
        if (ctx.issueDraft.supply !== value) {
          ctx.issueDraft.supply = value;
          for (const field of ['authority','channel','official','reference','no_reference','meter','has_reference','has_meter','eskom_report_pending']) delete ctx.issueDraft[field];
        }
        ctx.issueDraft.step = 2;
        return draftForm(ctx);
      case 'issue-save-without-report': return saveDraft(ctx);
      case 'issue-reported':
        if (value === 'no') return saveDraft(ctx);
        ctx.issueDraft.step = 4;
        return draftForm(ctx);
      case 'issue-back': {
        const form = ctx.root.querySelector('[data-form="issue-draft-form"]');
        if (form) remember(ctx.issueDraft, form);
        ctx.issueDraft.step -= 1;
        return draftForm(ctx);
      }
      case 'issue-cancel': {
        const form = ctx.root.querySelector('[data-form="issue-draft-form"]');
        if ((ctx.issueDraft.area || ctx.issueDraft.description || (form && (formValue(form,'description') || formValue(form,'area')))) && !confirm('Leave this form without saving?')) return;
        return list(ctx);
      }
      case 'issue-detail': return getIssue(ctx, value);
      case 'issue-resolve-now': {
        const {id, version} = ctx.issue;
        if (!confirm('Confirm that the service is restored and close this issue?')) return;
        await json(ctx, `${issuePath(id)}/resolve`, 'POST', {version, note:ctx.leader ? 'Leadership confirmed restoration.' : 'Councillor confirmed restoration.'});
        return getIssue(ctx, id, 'Issue resolved.');
      }
      case 'issue-still-off':
      case 'issue-snooze': {
        const {id, version, supply} = ctx.issue;
        const note = sd === 'issue-still-off' ? 'Councillor confirmed the service is still off.' : 'Councillor will check restoration tomorrow.';
        await json(ctx, `${issuePath(id)}/follow-up`, 'POST', {version, note, next_at:null});
        return getIssue(ctx, id, 'Check again tomorrow.');
      }
      case 'issue-remove': {
        if (ctx.leader || !confirm('Remove this incorrectly recorded issue from your list and reports? This does not cancel a report sent to the authority.')) return;
        const {id, version} = ctx.issue;
        await json(ctx, `${issuePath(id)}/remove`, 'POST', {version});
        await list(ctx);
        notify(ctx, 'Issue removed.');
        return;
      }
      case 'issue-check': {
        const {id, version} = ctx.issue;
        await json(ctx, `${issuePath(id)}/eskom-check`, 'POST', {version, response:value});
        return getIssue(ctx, id, value === 'restored' ? 'Issue resolved.' : 'Check again tomorrow.');
      }
      case 'issue-review': {
        const row = ctx.issue;
        if (!checkDue(row) || row.escalation) throw new Error('Check restoration after the 72-hour waiting period before requesting review.');
        if (!eskomMissing(row).length) {
          await json(ctx, `${issuePath(row.id)}/escalate`, 'POST', {});
          return getIssue(ctx, row.id, 'Request recorded for Kevin.');
        }
        ctx.showIssueReview = true;
        issueDetail(ctx);
        ctx.root.querySelector('[data-form="issue-escalate"] input, [data-form="issue-escalate"] textarea')?.focus();
        return;
      }
    }
  }};
};
