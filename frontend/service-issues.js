'use strict';

window.createServiceIssues = function ({escape, action, draw, stamp, json, notify, login, raw, statusForm}) {
  const prefix = '/issues';
  const supplies = {
    water: {unknown:'Not sure', bulk:'Bulk supply', reticulation:'Local pipes / reticulation'},
    electricity: {unknown:'Not sure', municipal:'Municipal electricity', eskom:'Eskom'},
  };
  const channels = {whatsapp:'WhatsApp', phone:'Phone', email:'Email', in_person:'In person', portal:'Reporting portal', other:'Other'};
  const dateInput = value => new Date(new Date(value).getTime() + 7200000).toISOString().slice(0, 16);
  const dateValue = value => value ? `${value}:00+02:00` : null;
  const options = (items, value) => Object.entries(items).map(([key, label]) =>
    `<option value="${escape(key)}" ${key === value ? 'selected' : ''}>${escape(label)}</option>`).join('');
  const kind = row => row.service === 'water' ? 'Water' : 'Electricity';
  const hoursSince = (row, now = Date.now()) => row.reported_at ? (now - Date.parse(row.reported_at)) / 3600000 : null;
  const overdue = (row, now) => (row.supply === 'eskom' || row.legacy) && !row.resolved_at && !row.hazard && hoursSince(row, now) >= 72;
  const elapsed = (row) => {
    const hours = hoursSince(row, row.resolved_at ? Date.parse(row.resolved_at) : Date.now());
    if (hours === null) return '';
    const full = Math.max(0, Math.floor(hours));
    return full < 24 ? `${full} h` : `${Math.floor(full / 24)} d ${full % 24} h`;
  };
  const issuePath = id => `${prefix}/${encodeURIComponent(id)}`;
  const back = () => action('issues', '← All issues', 'link');

  function guidance(service, supply, hazard) {
    const electricity = service === 'electricity';
    const advice = {
      bulk:'Report bulk water supply faults to Amathole District Municipality.',
      reticulation:'Confirm who manages the local pipes. Report directly to that water authority.',
      municipal:'Report directly to the municipal electricity official.',
      eskom:'Report via Eskom WhatsApp.' +
        (hazard ? '' : ' Kevin can review an unresolved request 72 hours after reporting.'),
    };
    const safe = electricity ? '<p>For immediate electrical danger, keep clear and contact the provider or emergency services immediately.</p>' : '';
    const link = supply === 'eskom' ? '<a href="https://wa.me/27860037566" target="_blank" rel="noopener noreferrer">Eskom WhatsApp · 0860 037 566</a>' : '';
    return `<aside class="sd-guidance">${hazard ? safe : ''}<p>${advice[supply] || (electricity ? 'Check the electricity bill or prepaid receipt to identify the supplier.' : 'Check whether the fault affects bulk supply or local pipes.')}</p>${link}${hazard ? '' : safe}</aside>`;
  }

  function formValue(form, field) {
    return String(form.elements[field]?.value || '').trim();
  }

  function change(ctx, form, field) {
    const e = form.elements;
    if (field === 'service') e.supply.innerHTML = options(supplies[e.service.value], 'unknown');
    if (field === 'service' || field === 'supply') {
      e.authority.value = '';
      e.supplier_confirmed.checked = false;
    }
    const electricity = e.service.value === 'electricity';
    const supply = e.supply.value;
    const municipal = ['Amahlathi', 'Raymond Mhlaba'].find(name => name.toLowerCase() === e.municipality.value.trim().toLowerCase());
    const authority = supply === 'bulk' ? 'Amathole District Municipality' : supply === 'eskom' ? 'Eskom' :
      supply === 'municipal' && municipal ? `${municipal} Local Municipality` : '';
    e.authority.readOnly = Boolean(authority);
    if (authority) e.authority.value = authority;
    else if (field === 'municipality' && supply === 'municipal') e.authority.value = '';
    if (!electricity) e.hazard.checked = false;
    const reported = e.reported_external.value === 'yes';
    const confirmedSupplier = electricity && supply !== 'unknown';
    const whatsapp = supply === 'eskom' && !e.hazard.checked;
    form.querySelector('.sd-authority-field').hidden = Boolean(authority) || supply === 'unknown';
    form.querySelector('.sd-supplier-confirmation').hidden = !confirmedSupplier;
    e.supplier_confirmed.required = confirmedSupplier;
    form.querySelector('.sd-hazard-field').hidden = !electricity;
    form.querySelector('.sd-report-fields').hidden = !reported;
    form.querySelector('.sd-meter-field').hidden = supply !== 'eskom';
    form.querySelector('.sd-routing-live').innerHTML = guidance(e.service.value, supply, e.hazard.checked);
    form.querySelector('.sd-record-location summary').textContent =
      [e.ward.value.trim(), e.municipality.value.trim()].filter(Boolean).join(' · ') || 'Ward and municipality';
    e.reported.required = reported;
    e.channel.value = whatsapp ? 'whatsapp' : (e.channel.value || 'phone');
    e.channel.disabled = whatsapp;
    form.querySelector('.sd-fixed-channel').hidden = !whatsapp;
    form.querySelector('.sd-channel-field').hidden = whatsapp;
  }

  function draftForm(ctx) {
    const d = ctx.issueDraft;
    const input = (key, label, max, required = false) => `<div class="field"><label for="sd-${key}">${label}</label><input id="sd-${key}" name="${key}" maxlength="${max}" value="${escape(d[key])}" ${required ? 'required' : ''}></div>`;
    draw(ctx, d.id ? 'Update issue' : 'Record an issue', 'Contact the responsible authority directly. Ward Tracker keeps your record.',
      `<form class="sd-record-form sd-panel" data-form="issue-draft-form">
        <div class="field"><label for="sd-description">What is wrong?</label><textarea id="sd-description" name="description" rows="2" maxlength="1200" required>${escape(d.description)}</textarea></div>
        ${input('area', 'Affected area', 160, true)}
        <details class="sd-record-location" ${d.ward && d.municipality ? '' : 'open'}><summary>Ward and municipality</summary>
          <div class="sd-record-fields">${input('ward', 'Ward', 160)}${input('municipality', 'Municipality', 160)}</div>
        </details>
        <div class="sd-record-fields">
          <div class="field"><label for="sd-service">Service</label><select name="service" id="sd-service">${options({water:'Water', electricity:'Electricity'}, d.service)}</select></div>
          <div class="field"><label for="sd-supply">Supply</label><select name="supply" id="sd-supply">${options(supplies[d.service], d.supply)}</select></div>
        </div>
        <div class="sd-authority-field" hidden>${input('authority', 'Confirmed responsible authority', 160)}</div>
        <label class="sd-check sd-supplier-confirmation" hidden><input type="checkbox" name="supplier_confirmed" ${d.supplier_confirmed ? 'checked' : ''}> I confirmed the supplier on the electricity bill or prepaid receipt.</label>
        <label class="sd-check sd-hazard-field" hidden><input type="checkbox" name="hazard" ${d.hazard ? 'checked' : ''}> Immediate electrical danger</label>
        <div class="sd-routing-live"></div>
        <div class="field"><label for="sd-reported-external">Reported to the authority?</label><select name="reported_external" id="sd-reported-external">${options({no:'Not yet', yes:'Yes'}, d.reported_external || 'no')}</select></div>
        <div class="sd-report-fields" hidden>
          <div class="sd-record-fields"><div class="field"><label for="sd-reported">Date and time reported (SAST)</label><input id="sd-reported" name="reported" type="datetime-local" value="${escape(d.reported || dateInput(Date.now()))}" max="${dateInput(Date.now())}"></div>
          <div class="field sd-channel-field"><label for="sd-channel">Reporting channel</label><select id="sd-channel" name="channel">${options(channels, d.channel || 'phone')}</select></div>
          <p class="sd-fixed-channel" hidden>Reporting channel · Eskom WhatsApp</p></div>
          <div class="sd-record-fields">${input('official', 'Official contacted (optional)', 160)}${input('reference', 'Reference number', 160)}</div>
          <label class="sd-check"><input name="no_reference" type="checkbox" ${d.no_reference ? 'checked' : ''}> No reference received</label>
          <div class="sd-meter-field" hidden>${input('meter', 'Customer meter number (if known)', 120)}</div>
        </div>
        ${d.has_evidence ? '<p>Evidence attached.</p>' : '<details><summary>Attach evidence (optional)</summary><div class="field"><label for="sd-photo">Photo or screenshot, up to 4 MB</label><input name="photo" id="sd-photo" type="file" accept="image/jpeg,image/png,image/webp"></div></details>'}
        <button class="btn primary">Save issue</button>
      </form>`, action('issue-cancel', '← All issues', 'link'));
    const form = ctx.root.querySelector('[data-form="issue-draft-form"]');
    if (form) change(ctx, form);
  }

  async function saveDraft(ctx, form) {
    const d = ctx.issueDraft;
    const e = form.elements;
    const fields = Object.fromEntries(['service','supply','area','description','ward','municipality','authority'].map(key => [key, formValue(form, key)]));
    fields.hazard = fields.service === 'electricity' && e.hazard.checked;
    fields.supplier_confirmed = fields.service === 'electricity' && e.supplier_confirmed.checked;
    const reference = formValue(form, 'reference');
    const reported = e.reported_external.value === 'yes';
    if (reported && (fields.supply === 'unknown' || !fields.authority)) throw new Error('Confirm the responsible authority before recording external reporting.');
    if (reported && Boolean(reference) === e.no_reference.checked) throw new Error('Enter a reference number or select No reference received.');
    const photo = e.photo?.files[0];
    if (photo && photo.size > 4 * 1024 * 1024) throw new Error('Choose an evidence image up to 4 MB.');
    const row = d.id
      ? await json(ctx, issuePath(d.id), 'PUT', {...fields, version:d.version})
      : await json(ctx, prefix, 'POST', {...fields, request_id:d.request_id});
    Object.assign(d, row);
    try {
      if (photo && !d.has_evidence) {
        const response = await raw(ctx, `${issuePath(d.id)}/evidence`, 'PUT', photo);
        Object.assign(d, await response.json());
      }
      if (reported) {
        await json(ctx, `${issuePath(d.id)}/confirm`, 'POST', {
          version:d.version, reported_at:dateValue(e.reported.value), channel:e.channel.value,
          official:formValue(form, 'official'), reference, no_reference:e.no_reference.checked,
          meter:fields.supply === 'eskom' ? formValue(form, 'meter') : '',
        });
      }
    } catch (error) {
      if (error.status === 401) throw error;
      const message = error.message || 'Try again.';
      throw new Error(`The issue was saved. Evidence or reporting details could not be saved. ${message}`);
    }
    ctx.issueDraft = null;
    return getIssue(ctx, d.id, 'Issue saved.');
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
      rows = rows.map(row => ({...row, escalation:linked.get(row.id)}));
      const issueIds = new Set(rows.map(row => row.id));
      rows.push(...queue.requests.filter(row => !issueIds.has(row.issue_id)).map(row => ({
        ...row, supply:'eskom', service:'electricity', legacy:true,
        resolved_at:row.status === 'resolved' ? row.created_at : null, escalation:row,
      })));
      const priority = row => row.resolved_at ? 0 : row.escalation?.status === 'new' ? 3 : overdue(row) ? 2 : 1;
      rows.sort((a,b) => priority(b)-priority(a) || Date.parse(b.created_at)-Date.parse(a.created_at));
    }
    const metrics = ctx.leader ? [
      ['Total issues', rows.length], ['Unresolved', rows.filter(row => !row.resolved_at).length],
      ['Resolved', rows.filter(row => row.resolved_at).length], ['Eskom unresolved 72+ hours', rows.filter(row => overdue(row)).length],
    ] : [];
    const state = row => row.resolved_at ? 'Resolved' : row.escalation?.status === 'new' ? 'Escalation requested' :
      row.escalation?.status === 'actioned' ? 'Actioned · unresolved' : ctx.leader && overdue(row) ? 'Eskom · 72+ hours' :
      row.reported_at ? 'Unresolved' : 'Not yet reported';
    draw(ctx, 'Service Delivery', ctx.leader ? '' : 'Keep a record of faults and follow-ups.',
      `${metrics.length ? `<dl class="sd-kpis sd-register-metrics">${metrics.map(([label, count]) => `<div><dt>${label}</dt><dd>${count}</dd></div>`).join('')}</dl>` : ''}
      <section class="sd-panel sd-case-list"><h2>${ctx.leader ? 'All issues' : 'Recorded issues'}</h2>
      ${rows.length ? `<ul>${rows.map(row => `<li><button type="button" class="sd-row" data-sd="${row.legacy ? 'detail' : 'issue-detail'}" data-value="${escape(row.id)}">
      <span class="sd-service-mark" aria-hidden="true">${kind(row)[0]}</span>
      <span class="sd-row-main"><strong>${escape(row.area)}</strong><span>${escape([kind(row), row.ward, row.municipality, ctx.leader && row.owner_name].filter(Boolean).join(' · '))}</span></span>
      <span class="sd-badge sd-${row.resolved_at ? 'resolved' : overdue(row) || row.escalation?.status === 'new' ? 'new' : 'actioned'}">${state(row)}</span></button></li>`).join('')}</ul>`
      : '<p>No issues recorded yet.</p>'}</section>`, ctx.leader ? '' : action('issue-new', 'Record an issue', 'primary'));
  }

  function resolutionForm(row, leader) {
    return `<section class="sd-panel"><h2>Update issue</h2>
      ${!leader ? `<details><summary>Add follow-up</summary><form data-form="issue-followup">
        <div class="field"><label for="sd-note">Follow-up note</label><textarea id="sd-note" name="note" rows="2" maxlength="1200" required></textarea></div>
        <div class="field"><label for="sd-next">Next follow-up (optional, SAST)</label><input id="sd-next" name="next" type="datetime-local" min="${dateInput(Date.now())}"></div>
        <button class="btn outline">Save follow-up</button></form></details>` : ''}
      <details><summary>Mark resolved</summary><form data-form="issue-resolve">
        <div class="field"><label for="sd-resolution-source">How was restoration confirmed?</label><input id="sd-resolution-source" name="source" maxlength="900" required></div>
        <button class="btn outline">Save resolution</button></form></details></section>`;
  }

  function escalation(row) {
    if (row.supply !== 'eskom' || row.hazard || !row.reported_at || row.resolved_at || row.channel !== 'whatsapp') return '';
    if (row.escalation) return `<section class="sd-panel"><h2>Eskom escalation</h2><p>${row.escalation.status === 'actioned' ? 'Actioned by Kevin.' : row.escalation.status === 'resolved' ? 'Escalation closed.' : 'Awaiting Kevin’s review.'}</p></section>`;
    const eligible = Date.parse(row.reported_at) + 72 * 3600000;
    return `<section class="sd-panel"><h2>Eskom escalation</h2>
      ${Date.now() < eligible ? `<p>Available from ${escape(stamp(eligible))} if still unresolved.</p>` :
        `<form data-form="issue-escalate">
        ${[['reference','Eskom reference'],['meter','Customer meter number'],['ward','Ward'],['municipality','Municipality']]
          .filter(([name]) => !row[name] && !row[`has_${name}`]).map(([name,label]) =>
            `<div class="field"><label for="sd-escalate-${name}">${label}</label><input name="${name}" id="sd-escalate-${name}" maxlength="${name === 'meter' ? 120 : 160}" required></div>`).join('')}
        <label class="sd-check"><input type="checkbox" required> Fault is still unresolved</label>
        <button class="btn primary">Request Kevin’s review</button></form>`}</section>`;
  }

  function issueDetail(ctx, notice) {
    const row = ctx.issue;
    const badge = row.resolved_at ? 'Resolved' : row.reported_at ? 'Unresolved' : 'Not yet reported';
    const facts = [
      ['Councillor', row.owner_name], ['Ward', row.ward], ['Municipality', row.municipality], ['Authority', row.authority],
      ['Reported externally', stamp(row.reported_at)], ['Elapsed time', elapsed(row)], ['Channel', channels[row.channel]],
      ['Official', row.official], [row.supply === 'eskom' ? 'Eskom reference' : 'Reference', row.reference || ctx.detail?.reference || (row.has_reference ? 'Recorded' : row.no_reference ? 'No reference received' : '')],
      ['Meter number', row.meter || ctx.detail?.meter || (row.has_meter ? 'Recorded' : '')], ['Verified by', row.verified_by],
      ['Next follow-up', !row.resolved_at && stamp(row.followup_at)], ['Resolved', stamp(row.resolved_at)],
    ];
    draw(ctx, escape(row.area), kind(row),
      `<div class="sd-detail-grid"><div class="sd-stack"><section class="sd-panel">
        <div class="sd-case-heading"><h2>Issue details</h2><span class="sd-badge">${badge}</span></div>
        ${row.description ? `<p class="sd-description">${escape(row.description)}</p>` : ''}
        <dl class="sd-details">${facts.filter(([,value]) => value).map(([label,value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
        ${!ctx.leader && !row.reported_at ? action('issue-edit','Update issue','outline') : ''}
      </section>
      ${!ctx.leader ? escalation(row) : ''}
      ${ctx.leader && ctx.detail ? `<section class="sd-panel"><h2>Eskom escalation</h2>${statusForm(ctx.detail)}
      ${ctx.detail.actioned_at ? `<p>Action recorded ${escape(stamp(ctx.detail.actioned_at))}</p>` : ''}</section>` : ''}
      </div><div class="sd-stack">
      ${row.reported_at && !row.resolved_at ? resolutionForm(row, ctx.leader) : ''}
      ${row.has_evidence ? `<section class="sd-panel"><h2>Evidence</h2>${ctx.leader ? action('issue-evidence-get','Download supporting image') : '<p>Image attached.</p>'}</section>` : ''}
      ${ctx.leader && row.reported_at && !row.verified_at ? `<details class="sd-panel"><summary>Record independent verification</summary>
        <form data-form="issue-verify"><div class="field"><label for="sd-proof">Confirmation source</label><textarea id="sd-proof" name="source" rows="2" maxlength="1200" required></textarea></div>
        <button class="btn outline">Save verification</button></form></details>` : ''}
      <details class="sd-panel"><summary>History</summary><ol class="sd-history">${[...(row.history || [])].reverse().map(event =>
        `<li><strong>${escape(event.type)}</strong><small>${escape(event.actor)} · ${escape(stamp(event.at))}</small>
        ${event.scheduled_for ? `<p>Scheduled for ${escape(stamp(event.scheduled_for))}</p>` : ''}
        ${event.note ? `<p>${escape(event.note)}</p>` : ''}</li>`).join('')}</ol></details></div></div>`, back());
    if (notice) notify(ctx, notice);
  }

  async function getIssue(ctx, id, notice) {
    ctx.issue = await json(ctx, issuePath(id));
    ctx.detail = ctx.leader && ctx.issue.escalation
      ? await json(ctx, '/escalations/' + encodeURIComponent(ctx.issue.escalation.id)) : null;
    issueDetail(ctx, notice);
  }

  async function formAction(ctx, form) {
    const name = form.dataset.form;
    if (name === 'issue-draft-form') return saveDraft(ctx, form);
    const {id, version} = ctx.issue;
    const value = field => formValue(form, field);
    const actions = {
      'issue-followup': ['follow-up', {version, note:value('note'), next_at:dateValue(value('next'))}, 'Follow-up saved.'],
      'issue-resolve': ['resolve', {version, note:value('source')}, 'Resolution saved.'],
      'issue-verify': ['verify', {version, source:value('source')}, 'Verification saved.'],
      'issue-escalate': ['escalate', {meter:value('meter'), reference:value('reference'), ward:value('ward'), municipality:value('municipality')}, 'Request recorded for Kevin.'],
    };
    const [suffix, body, notice] = actions[name];
    await json(ctx, `${issuePath(id)}/${suffix}`, 'POST', body);
    return getIssue(ctx, id, notice);
  }

  return {open:list, list, getIssue, formAction, change, async click(ctx, button) {
    const {sd,value} = button.dataset;
    switch (sd) {
      case 'issues': return list(ctx);
      case 'issue-new':
        ctx.issueDraft = {service:'water', supply:'unknown', municipality:personArea.municipality || '',
          ward:personArea.ward || '', request_id:crypto.randomUUID()};
        return draftForm(ctx);
      case 'issue-edit':
        ctx.issueDraft = {...ctx.issue};
        return draftForm(ctx);
      case 'issue-cancel': {
        const form = ctx.root.querySelector('[data-form="issue-draft-form"]');
        if (form && (formValue(form,'description') || formValue(form,'area')) && !confirm('Leave this form without saving?')) return;
        return list(ctx);
      }
      case 'issue-detail': return getIssue(ctx, value);
      case 'issue-evidence-get': {
        const response = await raw(ctx, `${issuePath(ctx.issue.id)}/evidence`);
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = (response.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'service-evidence';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
  }};
};
