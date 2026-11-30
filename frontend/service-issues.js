'use strict';
window.createServiceIssues = function ({escape, action, draw, stamp, json, notify, login, copy, raw}) {
  const prefix = '/issues';
  const fixed = {bulk: 'Amathole District Municipality', reticulation: 'Amathole District Municipality', eskom: 'Eskom'};
  const supplies = {
    water: {reticulation: 'Water outage, leak or burst pipe', bulk: 'Bulk water supply problem', unknown: 'Not sure yet'},
    electricity: {unknown: 'Not sure — help me identify the supplier', municipal: 'Municipal electricity', eskom: 'Eskom electricity'},
  };
  const publicOffices = {
    'Eskom': {label:'Eskom Contact Centre',telephone:'+27860037566',whatsapp:'+27860037566',url:'https://www.eskom.co.za/distribution/alfred-chat-bot/'},
    'Amathole District Municipality': {label:'Switchboard — ask for Water Services',telephone:'+27437014000',url:'https://www.gov.za/about-government/contact-directory/ec-municipalities/amathole-district-municipality'},
    'Amahlathi Local Municipality': {label:'Engineering office — ask for Electricity',telephone:'+27436835063',backup_telephone:'+27436835000',url:'https://amahlathi.gov.za/ova_sev/engineering/'},
    'Raymond Mhlaba Local Municipality': {label:'Electricity department',telephone:'+27466457426',backup_telephone:'+27466457477',emergency_telephone:'+27466457427',url:'https://www.raymondmhlaba.gov.za/home/contact_us'}
  };
  const channels = {whatsapp: 'WhatsApp', phone: 'Phone', email: 'Email', in_person: 'In person', portal: 'Reporting portal', other: 'Other channel'};
  const dateInput = (value) => value ? new Date(new Date(value).getTime() + 7200000).toISOString().slice(0, 16) : '';
  const dateValue = (local) => local ? `${local}:00+02:00` : null;
  const kind = (item) => item.service === 'water' ? 'Water' : 'Electricity';
  const followupDue = (item, now = new Date()) => Boolean(item.reported_at && !item.resolved_at &&
    new Date(item.followup_at || (new Date(item.reported_at).getTime() + (item.hazard ? 0 : item.supply === 'eskom' ? 72 : 24)*3600000)) <= now);
  const state = (item) => item.resolved_at ? 'Resolved' : !item.reported_at ? 'Not yet reported' :
    followupDue(item) ? 'Follow-up due' : 'Outstanding';
  const stateClass = (item) => item.resolved_at ? 'resolved' : !item.reported_at || followupDue(item) ? 'new' : 'actioned';
  const stateBadge = (item) => `<span class="sd-badge sd-${stateClass(item)}">${state(item)}</span>`;
  const overviewButton = (ctx) => action('issues', ctx.leader ? 'Service overview' : 'My reports', 'link');
  const kpis = [
    ['drafts', 'Awaiting external reporting'], ['reported', 'Externally reported'],
    ['verified', 'Independently verified'], ['resolved', 'Resolved issues'],
    ['due', 'Follow-ups due'],
  ];

  function open(ctx) {
    ctx.issueDraft = null;
    ctx.issue = null;
    ctx.issuePane = 'issues';
    draw(ctx, 'Service Delivery', 'Get help reporting a fault, then track it until it is fixed.',
      `<section class="sd-panel sd-wizard sd-start"><h2 tabindex="-1" data-focus>Which service is affected?</h2>
       <div class="sd-choices">${action('issue-service', '<strong>Water</strong><small>Water outage, burst pipe or supply problem</small><span aria-hidden="true">›</span>', 'outline', 'data-value="water"')}
        ${action('issue-service', '<strong>Electricity</strong><small>Eskom or municipal electricity fault</small><span aria-hidden="true">›</span>', 'outline', 'data-value="electricity"')}</div>
        <p class="sd-safety-note">We'll guide you to the correct authority. The app does not send the report automatically.</p>
        <div class="sd-start-links">${action('issues', 'My reports & follow-ups', 'primary')}${action('issue-contacts', 'Reporting contacts', 'link')}</div></section>`);
  }

  function model(draft, form) {
    const data = new FormData(form);
    const supply = data.get('supply');
    const municipality = data.get('municipality').trim();
    const municipal = (name) => ['Amahlathi', 'Raymond Mhlaba'].find((item) => item.toLowerCase() === String(name||'').trim().toLowerCase());
    let authority = String(data.get('authority') || '').trim();
    if (supply !== draft.supply || supply === 'unknown') authority = '';
    if (supply === 'municipal' && municipality !== draft.municipality &&
        authority === `${municipal(draft.municipality)} Local Municipality`) authority = '';
    if (supply === 'municipal' && municipal(municipality)) authority = `${municipal(municipality)} Local Municipality`;
    return {
      service: draft.service, supply, municipality, ward: data.get('ward').trim(),
      authority: fixed[supply] || authority,
      area: data.get('area').trim(), description: data.get('description').trim(), hazard: draft.service === 'electricity' && Boolean(data.get('hazard')),
    };
  }

  function selected(options, value) {
    return Object.entries(options).map(([key, label]) =>
      `<option value="${escape(key)}" ${key === value ? 'selected' : ''}>${escape(label)}</option>`).join('');
  }

function contactLinks(row) {
  const phone = row.telephone || '', wa = row.whatsapp || '', email = row.email || '';
  const numberOK = value => /^\+27\d{9}$/.test(value);
  return `<div class="sd-contact-actions">${numberOK(phone) ? `<a href="tel:${escape(phone)}">Call ${escape(phone)}</a>` : ''}${numberOK(wa) ? `<a href="https://wa.me/${wa.slice(1)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ''}${email && /^[^\s@]+@[^\s@]+$/.test(email) ? `<a href="mailto:${escape(email)}">Email</a>` : ''}</div>`;
}

function contactCard(row) {
  return `<article class="sd-contact-card"><strong>${escape(row.name || row.position || row.authority)}</strong><p>${escape([row.name && row.position, row.authority, row.municipality, {department:'Department',switchboard:'Switchboard',official:'Official'}[row.channel_type]].filter(Boolean).join(' · '))}</p>${row.instructions ? `<p>${escape(row.instructions)}</p>` : ''}${contactLinks(row)}${row.verified_at ? `<small>Confirmed by leadership · ${escape(stamp(row.verified_at))}</small>` : '<small>Not approved yet</small>'}</article>`;
}

function matchedContacts(ctx, issue) {
  return (ctx.approvedContacts || []).filter(row => row.status === 'approved' && row.authority === issue.authority &&
    (row.department === issue.service || row.department === 'general') && (!row.municipality || row.municipality === issue.municipality));
}

async function openContacts(ctx, notice) {
  ctx.issuePane = 'contacts';
  if (!ctx.token) {
    await directory(ctx);
    return draw(ctx,'Reporting contacts','Official public offices for water and electricity faults.',
      `<section class="sd-panel">${Object.keys(publicOffices).map(name=>publicContact(ctx,name)).join('')}</section>`,action('issue-home','← Service Delivery','link'));
  }
  const result = await json(ctx, '/directory');
  ctx.contactRows = result.contacts;
  ctx.approvedContacts = result.contacts.filter(row => row.status === 'approved');
  const rows = ctx.contactRows.filter(row => ctx.leader ? ['pending','approved'].includes(row.status) : row.status === 'approved');
  draw(ctx, 'Reporting contacts', ctx.leader ? 'Approve contact details before they are shown to councillors.' : 'Find approved office contacts or suggest a correction.',
    `<section class="sd-panel"><div class="sd-case-heading"><h2>Contact directory</h2>${action('issue-contact-new', ctx.leader ? 'Add contact' : 'Suggest contact', 'primary')}</div>
    <p>Report faults directly to the responsible authority.</p>${Object.keys(publicOffices).map(name=>publicContact(ctx,name)).join('')}
    ${rows.length ? rows.map(row => `<div class="sd-contact-entry">${contactCard(row)}
      ${row.status === 'pending' ? `<p>Suggested by ${escape(row.suggested_by)} · Awaiting approval</p>` : ''}
      ${ctx.leader ? action('issue-contact-review', row.status === 'pending' ? 'Review suggestion' : 'Manage contact', 'outline', `data-value="${escape(row.id)}"`) : ''}
      ${row.status === 'approved' ? action('issue-contact-edit', 'Suggest correction', 'link', `data-value="${escape(row.id)}"`) : ''}</div>`).join('') : '<p class="sd-empty">No approved contacts yet. The reporting assistant still shows published authority channels.</p>'}</section>`,
    action('issues', '← Back to service delivery', 'link'));
  if (notice) notify(ctx, notice);
}

function contactForm(ctx, row = {}) {
  const field = (key,label,max=160,type='text') => `<div class="field"><label for="contact-${key}">${label}</label><input id="contact-${key}" name="${key}" type="${type}" maxlength="${max}" value="${escape(row[key] || '')}" ${key==='authority'?'required':''}></div>`;
  draw(ctx, 'Suggest a reporting contact', 'Only approved contacts are visible to councillors.',
    `<section class="sd-panel"><form data-form="issue-contact-suggest">
      <div class="field"><label for="contact-authority">Responsible authority</label><input id="contact-authority" name="authority" required maxlength="160" list="contact-authorities" value="${escape(row.authority || '')}"><datalist id="contact-authorities"><option value="Amathole District Municipality"><option value="Amahlathi Local Municipality"><option value="Raymond Mhlaba Local Municipality"><option value="Eskom"></datalist></div>
      <div class="fieldgrid"><div class="field"><label for="contact-municipality">Area served</label><select id="contact-municipality" name="municipality">${selected({'':'Both municipalities',Amahlathi:'Amahlathi','Raymond Mhlaba':'Raymond Mhlaba'},row.municipality || '')}</select></div>
      <div class="field"><label for="contact-department">Department</label><select id="contact-department" name="department">${selected({water:'Water',electricity:'Electricity',general:'General services'},row.department || 'water')}</select></div></div>
      ${field('name','Official name (optional)')}${field('position','Position or office (optional)')}
      <div class="field"><label for="contact-channel-type">Contact type</label><select name="channel_type" id="contact-channel-type">${selected({department:'Department',switchboard:'Switchboard',official:'Official'},row.channel_type || 'department')}</select></div>
      <p>Provide at least one contact method.</p>${field('telephone','Telephone',32,'tel')}${field('whatsapp','WhatsApp',32,'tel')}${field('email','Email',160,'email')}
      <div class="field"><label for="contact-instructions">Reporting instructions (optional)</label><textarea id="contact-instructions" name="instructions" maxlength="800" rows="2">${escape(row.instructions || '')}</textarea></div>
      <button class="btn primary">Save suggestion for approval</button></form></section>`,action('issue-contacts','← Back to contacts','link'));
}

function reviewContact(ctx, row) {
  if (!row || !ctx.leader) return openContacts(ctx);
  const decisions = row.status === 'pending' ? {approved:'Approve contact',rejected:'Reject suggestion'} : {inactive:'Deactivate contact'};
  draw(ctx, 'Review contact', 'Confirm the source before approving or deactivating.',
    `<section class="sd-panel">${contactCard(row)}<form data-form="issue-contact-review" data-id="${escape(row.id)}" data-version="${row.version}">
    <div class="field"><label for="contact-decision">Decision</label><select name="decision" id="contact-decision">${selected(decisions,Object.keys(decisions)[0])}</select></div>
    <div class="field"><label for="contact-source">Verification source or reason</label><input id="contact-source" name="source" maxlength="160" required placeholder="Official directory or confirmed office"></div>
    <button class="btn primary">Save decision</button></form></section>`,action('issue-contacts','← Back to contacts','link'));
}

  function publicContact(ctx, authority, hazard = false) {
    const office = publicOffices[authority];
    const configured = ctx.contacts && Object.hasOwn(ctx.contacts,authority) ? ctx.contacts[authority] : {};
    const row = {...office,...configured};
    if (!row.label) return '';
    const valid = n => /^\+27\d{9}$/.test(n || '');
    const display = n => n.replace(/^\+27/,'0').replace(/^(\d{3})(\d{3})(\d{4})$/,'$1 $2 $3');
    const call = (number, label) => valid(number) ? `<a href="tel:${escape(number)}">${escape(label)} · ${display(number)}</a>` : '';
    const source = typeof row.url === 'string' && /^https:\/\//.test(row.url) ? `<a class="sd-source-link" href="${escape(row.url)}" target="_blank" rel="noopener noreferrer">Official contact page</a>` : '';
    return `<div class="sd-public-office"><strong>${escape(authority)}</strong><p>${escape(row.label)}</p><div class="sd-contact-actions">
      ${hazard ? call(row.emergency_telephone,'Emergency office') : ''}
      ${valid(row.whatsapp) ? `<a href="https://wa.me/${row.whatsapp.slice(1)}" target="_blank" rel="noopener noreferrer">Open Eskom WhatsApp · ${display(row.whatsapp)}</a>` : ''}
      ${call(row.telephone,'Call')}${call(row.backup_telephone,'Alternative office')}</div>${source}</div>`;
  }

  function routing(ctx, issue) {
    const municipal = ['Amahlathi','Raymond Mhlaba'].find(n=>n.toLowerCase()===String(issue.municipality||'').trim().toLowerCase());
    const local = municipal ? municipal+' Local Municipality' : '';
    const unknown = issue.supply==='unknown' || !issue.authority;
    const safety = issue.hazard ? '<div class="sd-danger-note"><strong>Immediate danger — act now</strong><p>Stay away from damaged electrical equipment. Call the responsible provider immediately; for an immediate threat to life call <a href="tel:112">112</a> from a mobile phone. Do not wait 72 hours.</p></div>' : '';
    if (unknown) {
      const offices = issue.service==='water' ? publicContact(ctx,'Amathole District Municipality') :
        [local ? publicContact(ctx,local,issue.hazard) : publicContact(ctx,'Raymond Mhlaba Local Municipality',issue.hazard)+publicContact(ctx,'Amahlathi Local Municipality',issue.hazard),publicContact(ctx,'Eskom',issue.hazard)].join('');
      return `<aside class="sd-guidance">${safety}<h3>Not sure who supplies this area?</h3><p>${issue.service==='water'?'Call Amathole District Municipality and ask which water service is responsible.':'Check the resident’s electricity bill or meter details. If unsure, call the municipal electricity office and ask whether the address is supplied by the municipality or Eskom.'}</p>${offices}<p>Select the confirmed supplier above before logging the external report.</p></aside>`;
    }
    const guidance = {
      bulk:'Ask for Water Services. Give the affected area, problem and number of households affected if known.',
      reticulation:'Ask for Water Services. Give the location of the leak, burst pipe or outage and ask for a reference.',
      municipal:'Call the municipal electricity office. Provide the address, fault and meter details if available. Ask for a reference.',
      eskom:'Report to Alfred on WhatsApp. Have the customer meter number, address and description ready. Save the reference and a screenshot. After 72 hours, if unresolved, request escalation to Kevin.'
    }[issue.supply] || 'Confirm the responsible office before reporting.';
    const approved = matchedContacts(ctx,issue);
    const publicOffice = publicContact(ctx,issue.authority,issue.hazard);
    return `<aside class="sd-guidance">${safety}<h3>Who to contact</h3><p>${guidance}</p>${publicOffice || (approved.length?'':'<p>No verified number is available for this authority. Call the municipality’s published office to identify the correct supplier.</p>')}${approved.length?`<details><summary>Additional approved office contacts</summary>${approved.map(contactCard).join('')}</details>`:''}</aside>`;
  }

  async function directory(ctx) {
    if (!ctx.contacts) { try { ctx.contacts = await json(ctx, '/contacts'); } catch { ctx.contacts = {}; } }
    if (ctx.token) { try { const result = await json(ctx, '/directory'); ctx.approvedContacts = result.contacts.filter(row => row.status === 'approved'); } catch (err) { if (err.status === 401) throw err; ctx.approvedContacts = []; } }
    else ctx.approvedContacts = [];
  }

  function authorityLocked(d) {
    return Boolean(fixed[d.supply] || (d.supply === 'municipal' && ['Amahlathi','Raymond Mhlaba'].some(v=>v.toLowerCase()===String(d.municipality).toLowerCase())));
  }

  function draftForm(ctx) {
    const d = ctx.issueDraft;
    const known = Boolean(d.municipality);
    const locked = authorityLocked(d);
    draw(ctx, d.id ? 'Edit fault details' : `Report ${kind(d).toLowerCase()} fault`,
      'Step 1 of 2 · Identify and report the problem',
      `<section class="sd-panel sd-wizard sd-quick-report"><form data-form="issue-draft-form">
      <div class="field"><label for="sd-supply">${d.service === 'electricity' ? 'Who supplies the electricity?' : 'What is the water problem?'}</label><select name="supply" id="sd-supply">${selected(supplies[d.service], d.supply)}</select></div>
      <details class="sd-location" ${known ? '' : 'open'}><summary><span class="sd-location-name">${escape([d.municipality, d.ward].filter(Boolean).join(' · ') || 'Municipality and ward')}</span><span class="sd-location-edit">Change</span></summary>
      <div class="field"><label for="sd-municipality">Municipality</label><input name="municipality" id="sd-municipality" maxlength="160" value="${escape(d.municipality)}"></div>
      <div class="field"><label for="sd-ward">Ward (if known)</label><input name="ward" id="sd-ward" maxlength="160" value="${escape(d.ward)}"></div></details>
      <div class="field sd-authority-field" ${locked || d.supply==='unknown' ? 'hidden' : ''}><label for="sd-authority">Responsible authority (if known)</label><input name="authority" id="sd-authority" maxlength="160" value="${escape(d.authority)}" ${locked ? 'readonly' : ''}></div>
      <div class="sd-routing-live">${routing(ctx, d)}</div>
      <div class="sd-approved-link" hidden></div>
      ${d.service === 'electricity' ? `<label class="sd-check"><input name="hazard" type="checkbox" ${d.hazard?'checked':''}>Immediate electrical danger (e.g. exposed live wires)</label><p class="sd-safety-note">Keep clear and report immediately to the responsible provider or emergency services. Do not wait for escalation.</p>` : ''}
      <div class="sd-form-divider"><h2>Where is the problem?</h2></div>
      <div class="field"><label for="sd-area">Affected area</label><input name="area" id="sd-area" maxlength="160" required placeholder="Village, street or location" value="${escape(d.area || '')}"></div>
      <div class="field"><label for="sd-description">What is wrong?</label><textarea name="description" id="sd-description" rows="2" maxlength="1200" required placeholder="Briefly describe the fault">${escape(d.description || '')}</textarea></div>
      <div class="sd-actions sd-report-actions">${action('issue-copy-draft', 'Copy message for authority')}<button class="btn primary">Continue to log report</button></div>
      <p class="sd-safety-note">Saving these details does not contact the authority. You can save a draft and finish it later.</p></form>
      <textarea class="sd-message-copy" aria-label="Prepared reporting message" readonly hidden></textarea></section>`,
      action(d.id ? 'issue-reopen' : 'issue-home', d.id ? 'Cancel edit' : 'Change service', 'link'));
  }

  function reportingMessage(issue) {
    const places = [issue.area, issue.ward, issue.municipality].filter(Boolean).join(' · ');
    return [issue.hazard ? 'Immediate electrical safety hazard' : `${kind(issue)} fault report`,
      issue.authority ? `To: ${issue.authority}` : '', `Affected location: ${places}`,
      `Fault: ${issue.description}`, `Reported by: ${issue.owner_name || personName || 'Constituency councillor'}`,
      'Please confirm receipt and provide a reference number if available.'].filter(Boolean).join('\n');
  }

  async function copyMessage(ctx, issue) {
    await copy(ctx, reportingMessage(issue), 'Reporting message copied.');
  }

  function change(ctx, form, name) {
    if (form.dataset.form !== 'issue-draft-form') return;
    const d = ctx.issueDraft;
    Object.assign(d, model(d, form));
    const locked = authorityLocked(d);
    form.elements.authority.value = d.authority;
    form.elements.authority.readOnly = locked;
    form.querySelector('.sd-authority-field').hidden = locked || d.supply==='unknown';
    form.querySelector('.sd-location-name').textContent = [d.municipality,d.ward].filter(Boolean).join(' · ') || 'Municipality and ward';
    form.querySelector('.sd-approved-link').hidden = true;
    form.querySelector('.sd-routing-live').innerHTML = routing(ctx,d);
  }

  async function saveDraft(ctx, form) {
    const d = ctx.issueDraft;
    if (form) Object.assign(d, model(d, form));
    if (!ctx.token) { login(ctx); return; }
    const fields = Object.fromEntries(['service', 'supply', 'area', 'description', 'municipality', 'ward', 'authority', 'hazard']
      .map((key) => [key, d[key]]));
    const row = d.id
      ? await json(ctx, `${prefix}/${d.id}`, 'PUT', {...fields, version: d.version})
      : await json(ctx, prefix, 'POST', {...fields, request_id: d.request_id});
    ctx.issueDraft = null;
    ctx.issuePane = 'issues';
    ctx.issue = row;
    await directory(ctx);
    issueDetail(ctx, 'Fault details saved. After contacting the authority, complete step 2.');
  }

  function filters(ctx, result) {
    const due = matchingIssues(result.issues,'due').length;
    return ctx.leader ? `<div class="sd-kpis sd-issue-kpis">${kpis.map(([key, label]) =>
      `<button type="button" class="sd-filter" data-sd="issue-filter" data-value="${key}" aria-pressed="${ctx.issueFilter === key}">
        <span>${label}</span><strong>${key === 'due' ? due : result.summary[key]}</strong></button>`).join('')}</div>` : '';
  }

  async function list(ctx) {
    if (!ctx.token) { ctx.issuePane = 'issues'; login(ctx); return; }
    ctx.issueDraft = null;
    ctx.issue = null;
    ctx.issuePane = 'issues';
    ctx.issueData = await json(ctx, prefix);
    if(ctx.leader) {
      ctx.eskomSummary = null;
      ctx.eskomRequests = [];
      if (ctx.issueFilter === undefined) ctx.issueFilter = 'reported';
      try {
        const queue = await json(ctx, '/escalations');
        ctx.eskomSummary = queue.summary;
        ctx.eskomRequests = queue.requests || [];
      } catch { /* Keep oversight available if escalation queue fails. */ }
    }
    listing(ctx);
  }

  function matchingIssues(rows, key, q = {}, now = new Date()) {
    const search = (q.search || '').trim().toLowerCase();
    return rows.filter(row => {
      if (key === 'drafts' && row.reported_at) return false;
      if (key === 'reported' && !row.reported_at) return false;
      if (key === 'verified' && !row.verified_at) return false;
      if (key === 'resolved' && !row.resolved_at) return false;
      if (key === 'due' && !followupDue(row, now)) return false;
      if (key === 'outstanding' && (!row.reported_at || row.resolved_at)) return false;
      if (q.municipality && row.municipality !== q.municipality) return false;
      if (q.service && row.service !== q.service) return false;
      if (q.owner && row.owner_name !== q.owner) return false;
      return !search || [row.area,row.ward,row.authority,row.owner_name,row.municipality].some(v => String(v || '').toLowerCase().includes(search));
    });
  }
  function searchControls(ctx, rows) {
    const q = ctx.issueQuery || {};
    const values = key => Object.fromEntries([...new Set(rows.map(r => r[key]).filter(Boolean))].sort().map(v=>[v,v]));
    return `<details class="sd-panel sd-search-panel" ${Object.values(q).some(Boolean) ? 'open' : ''}><summary>Search and filter issues</summary>
      <form data-form="issue-search" class="sd-search-form">
      <div class="field"><label for="sd-search">Search by area, ward or authority</label><input type="search" name="search" id="sd-search" value="${escape(q.search || '')}" maxlength="160"></div>
      <div class="field"><label for="sd-filter-municipality">Municipality</label><select name="municipality" id="sd-filter-municipality">${selected({'':'All municipalities',...values('municipality')},q.municipality || '')}</select></div>
      <div class="field"><label for="sd-filter-service">Service</label><select name="service" id="sd-filter-service">${selected({'':'All services',water:'Water',electricity:'Electricity'},q.service || '')}</select></div>
      ${ctx.leader ? `<div class="field"><label for="sd-filter-owner">Councillor</label><select name="owner" id="sd-filter-owner">${selected({'':'All councillors',...values('owner_name')},q.owner || '')}</select></div>` : ''}
      <div class="sd-actions"><button class="btn primary">Apply filters</button>${action('issue-clear-search','Clear','link')}</div></form></details>`;
  }
  function leadershipListing(ctx) {
    const result = ctx.issueData;
    const key = ctx.issueFilter || 'reported';
    const reports = matchingIssues(result.issues,key,ctx.issueQuery);
    const queue = (ctx.eskomRequests || []).filter(r => r.status === 'new' || r.status === 'actioned')
      .sort((a,b) => (a.status === 'new' ? 0 : 1) - (b.status === 'new' ? 0 : 1) ||
        String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const reportFilters = [['reported','All reports'],['outstanding','Outstanding'],['resolved','Resolved'],['drafts','Not yet reported']];
    const totals = {reported:result.issues.filter(r=>r.reported_at).length,outstanding:result.issues.filter(r=>r.reported_at&&!r.resolved_at).length,drafts:result.issues.filter(r=>!r.reported_at).length,resolved:result.issues.filter(r=>r.resolved_at).length};
    const eskRows = queue.length ? '<ul>'+queue.map(row=>`<li><button type="button" class="sd-row" data-sd="detail" data-value="${escape(row.id)}">
      <span class="sd-service-mark" aria-hidden="true">E</span><span class="sd-row-main"><strong>${escape(row.area)}</strong>
      <span>${escape([row.ward,row.municipality,row.owner_name].filter(Boolean).join(' · '))}</span>
      <span>${escape(stamp(row.created_at))}</span></span>
      <span class="sd-badge ${row.status==='new'?'sd-new':'sd-actioned'}">${row.status==='new'?'Needs action':'Escalated · open'}</span><span class="sd-chevron" aria-hidden="true">›</span></button></li>`).join('')+'</ul>' :
      '<p class="sd-empty">No outstanding Eskom escalation requests.</p>';
    draw(ctx,'Service Delivery','See what councillors have reported and what needs your attention.',
      `<section class="sd-panel sd-case-list sd-eskom-focus"><div class="sd-case-heading"><h2>Eskom requests needing attention</h2>${action('eskom-register','View all requests','outline')}</div>
      ${ctx.eskomSummary ? `<p><strong>${ctx.eskomSummary.new} awaiting your action</strong> · ${ctx.eskomSummary.actioned} escalated, still open</p>${eskRows}` : '<p>Could not load escalation requests. Open the register to try again.</p>'}</section>
      <section class="sd-panel sd-case-list sd-reports-focus"><h2 tabindex="-1" id="sd-issue-list">Councillor reports</h2>
      <div class="sd-report-tabs" aria-label="Filter reports">${reportFilters.map(([id,label])=>`<button type="button" class="sd-filter" data-sd="issue-filter" data-value="${id}" aria-pressed="${key===id}">${label} <strong>${totals[id]}</strong></button>`).join('')}</div>
      ${searchControls(ctx,result.issues)}
      ${reports.length ? '<ul>'+reports.map(row=>`<li><button type="button" class="sd-row" data-sd="issue-detail" data-value="${escape(row.id)}">
      <span class="sd-service-mark" aria-hidden="true">${kind(row)[0]}</span><span class="sd-row-main"><strong>${escape(row.area)} · ${kind(row)}</strong>
      <span>${escape([row.owner_name,row.ward,row.municipality].filter(Boolean).join(' · '))}</span>
      ${row.reported_at?`<span>Reported ${escape(stamp(row.reported_at))}</span>`:''}</span>
      ${stateBadge(row)}<span class="sd-chevron" aria-hidden="true">›</span></button></li>`).join('')+'</ul>' : '<p class="sd-empty">No reports in this view yet.</p>'}</section>`,
      action('issues','Refresh','outline'));
  }

  function listing(ctx) {
    if (ctx.leader) return leadershipListing(ctx);
    const result = ctx.issueData;
    const key = ctx.issueFilter || 'all';
    const due = matchingIssues(result.issues,'due');
    const records = matchingIssues(result.issues,key,ctx.issueQuery).sort((a,b)=>Number(followupDue(b))-Number(followupDue(a)));
    const tabs = [['all','All'],['due','Follow-up due'],['outstanding','Outstanding'],['resolved','Resolved']];
    const counts = {all:result.issues.length,due:due.length,outstanding:matchingIssues(result.issues,'outstanding').length,resolved:matchingIssues(result.issues,'resolved').length};
    draw(ctx, 'My reports', 'Check whether outstanding faults have been fixed.',
      `<section class="sd-panel sd-case-list"><div class="sd-case-heading"><h2 tabindex="-1" id="sd-issue-list">Your reports</h2>${action('issue-home','New fault','primary')}</div>
        ${due.length ? `<p class="sd-followup-alert"><strong>${due.length} follow-up${due.length===1?'':'s'} due.</strong> Check with the resident or authority.</p>` : ''}
        <div class="sd-report-tabs">${tabs.map(([id,label])=>`<button class="sd-filter" type="button" data-sd="issue-filter" data-value="${id}" aria-pressed="${key===id}">${label} <strong>${counts[id]}</strong></button>`).join('')}</div>
        ${records.length ? '<ul>'+records.map(row=>`<li><button class="sd-row" type="button" data-sd="issue-detail" data-value="${escape(row.id)}"><span class="sd-service-mark" aria-hidden="true">${kind(row)[0]}</span><span class="sd-row-main"><strong>${escape(row.area)} · ${kind(row)}</strong><span>${escape(row.reported_at ? stamp(row.reported_at) : 'Draft · report to authority first')}</span></span>${stateBadge(row)}<span class="sd-chevron" aria-hidden="true">›</span></button></li>`).join('')+'</ul>' : '<p class="sd-empty">No reports in this view.</p>'}</section>`,
      action('issue-home','← Service Delivery','link'));
  }

  function confirmation(row) {
    if(row.supply==='unknown' || !row.authority) return `<section class="sd-panel"><h2>Confirm the supplier first</h2><p>Use the contact guidance above. Once you know who supplies the area, update the fault details before confirming the report.</p>${action('issue-edit','Choose confirmed supplier','primary')}</section>`;
    const eskom = row.supply === 'eskom' && !row.hazard;
    return `<section class="sd-panel sd-report-step"><h2>Step 2 · Log the report</h2>
      <p>Complete this only after you have reported the fault to the authority.</p>
      <form data-form="issue-confirm"><div class="field">
      <label for="sd-reported">When did you report it? (SAST)</label><input id="sd-reported" name="reported" type="datetime-local" value="${escape(dateInput(new Date()))}" max="${escape(dateInput(new Date()))}" required></div>
      ${eskom ? '<input type="hidden" name="channel" value="whatsapp"><p>Reporting method: Eskom WhatsApp</p>' : `<div class="field"><label for="sd-channel">How did you report it?</label><select id="sd-channel" name="channel">${selected(channels,'phone')}</select></div>`}
      <div class="field"><label for="sd-reference">Reference number</label><input id="sd-reference" name="reference" maxlength="160" placeholder="Reference from the authority"></div>
      <label class="sd-check"><input type="checkbox" name="no_reference">No reference received yet</label>
      ${eskom ? '<div class="field"><label for="sd-meter-first">Customer meter number (if available)</label><input id="sd-meter-first" name="meter" maxlength="120" spellcheck="false"></div><p class="sd-safety-note">If still unresolved after 72 hours, the reference and meter number are needed to escalate to Kevin.</p>' : '<details><summary>Official contacted (optional)</summary><div class="field"><input name="official" maxlength="160" aria-label="Official contacted"></div></details>'}
      <button class="btn primary">Save confirmed report</button></form></section>`;
  }

  function nextFollowup(row) {
    return row.followup_at || new Date(new Date(row.reported_at).getTime() + (row.hazard ? 0 : row.supply === 'eskom' ? 72 : 24)*3600000).toISOString();
  }

  function resolutionForm(row, leader = false) {
    return `<section class="sd-panel sd-resolution-panel"><h2>${row.service==='water'?'Has the water fault been fixed?':'Has the electricity fault been fixed?'}</h2>
      <p>${leader?'Only close the report after actual restoration is confirmed.':followupDue(row)?'Follow-up due. Check with the resident or the authority now.':'If the fault is fixed, record the resolution at any time.'}</p>
      <details class="sd-resolution-choice"><summary>Yes, resolved</summary><form data-form="issue-resolve">
      <div class="field"><label for="sd-resolution-source">How was it confirmed?</label><select name="source" id="sd-resolution-source" required><option value="">Choose confirmation</option><option>Resident confirmed restoration</option><option>Councillor verified on site</option><option>Authority confirmed restoration</option><option>Other confirmation</option></select></div>
      <div class="field"><label for="sd-resolution">Details (optional)</label><input id="sd-resolution" name="note" maxlength="900" placeholder="E.g. resident confirmed water is back"></div>
      <button class="btn primary">Confirm resolved</button></form></details>
      ${!leader ? `<form class="sd-quick-followup" data-form="issue-followup"><input type="hidden" name="note" value="Fault still outstanding after follow-up"><button class="btn outline">No, still outstanding</button></form>
      <form class="sd-quick-followup" data-form="issue-followup"><input type="hidden" name="note" value="Restoration not yet confirmed"><button class="btn link">Not yet confirmed</button></form>
      <p class="sd-safety-note">If not resolved, the next follow-up is in 24 hours. Escalation eligibility is unchanged.</p>
      <details><summary>Add a follow-up note or choose another date</summary><form data-form="issue-followup"><div class="field"><label for="sd-note">What happened?</label><textarea id="sd-note" name="note" rows="2" maxlength="1200" required></textarea></div>
      <div class="field"><label for="sd-next">Next follow-up (optional)</label><input id="sd-next" name="next" type="datetime-local" min="${escape(dateInput(new Date()))}"></div><button class="btn outline">Save follow-up</button></form></details>` : ''}
      </section>`;
  }

  function escalation(row) {
    if (row.supply !== 'eskom' || row.hazard || !row.reported_at || row.resolved_at) return '';
    if (row.escalation) return `<section class="sd-panel"><h2>Eskom escalation</h2><p>${row.escalation.status==='actioned'?'Kevin has escalated this fault. It is still outstanding until confirmed fixed.':row.escalation.status==='resolved'?'Escalation closed. Confirm the original fault resolution if necessary.':'Sent to Kevin. Awaiting his action.'}</p></section>`;
    if(row.channel !== 'whatsapp') return '<section class="sd-panel"><h2>Eskom escalation</h2><p>The standard queue requires a confirmed Eskom WhatsApp report. Follow up directly with the provider for other reporting channels.</p></section>';
    const eligible = new Date(new Date(row.reported_at).getTime() + 72 * 3600000);
    return `<section class="sd-panel"><h2>Eskom escalation</h2>
      ${new Date() < eligible
        ? `<p>Wait until <strong>${escape(stamp(eligible))}</strong> (72 hours after reporting). If service is restored sooner, mark it resolved above.</p>`
        : `<p>72 hours have passed. Check that the fault is still outstanding, and include the original WhatsApp screenshot if available. Kevin needs the reference, meter number, location and fault description.</p><form data-form="issue-escalate">
        ${[['reference', 'Eskom reference number'], ['ward', 'Ward'], ['municipality', 'Municipality']].filter(([key]) => !row[key])
          .map(([key, label]) => `<div class="field"><label for="sd-escalate-${key}">${label}</label>
          <input id="sd-escalate-${key}" name="${key}" maxlength="160" required></div>`).join('')}
        <div class="field"><label for="sd-meter">Customer meter number</label><input id="sd-meter" name="meter" required maxlength="120" spellcheck="false" value="${escape(row.meter || '')}"></div>
        <label class="sd-check"><input type="checkbox" required> The fault is still unresolved.</label><button class="btn primary">Send escalation request to Kevin</button></form>`}</section>`;
  }

  function issueDetail(ctx, notice) {
    const row = ctx.issue;
    const who = [kind(row),row.owner_name].filter(Boolean).join(' · ');
    const facts = [
      ['Authority', row.authority || 'Awaiting confirmation'], ['Municipality', row.municipality], ['Ward', row.ward],
      ['External report', stamp(row.reported_at)], ['Channel', channels[row.channel]], ['Official', row.official],
      ['Reference', row.reference || (row.no_reference ? 'No reference provided' : '')], ['Meter number', row.meter],
      ['Verified by', row.verified_by && `${row.verified_by} · ${stamp(row.verified_at)}`],
      ['Next follow-up', row.reported_at && !row.resolved_at ? stamp(nextFollowup(row)) : ''], ['Resolved', stamp(row.resolved_at)],
    ];
    draw(ctx, escape(row.area), escape(who),
      `<div class="sd-detail-grid"><div class="sd-stack"><section class="sd-panel">
      <div class="sd-case-heading"><h2>Issue details</h2>${stateBadge(row)}</div><p class="sd-description">${escape(row.description)}</p>
      <dl class="sd-details">${facts.filter(([, val]) => val).map(([label, val]) => `<div><dt>${escape(label)}</dt><dd>${escape(val)}</dd></div>`).join('')}</dl>
      ${!ctx.leader ? routing(ctx, row) : ''}
      <div class="sd-actions">${!ctx.leader ? action('issue-copy', 'Copy reporting message') : ''}
      ${!ctx.leader && !row.reported_at ? action('issue-edit', 'Edit draft', 'link') : ''}</div>
      <textarea class="sd-message-copy" aria-label="Prepared reporting message" readonly hidden></textarea></section>
      ${!ctx.leader && !row.reported_at ? confirmation(row) : ''}
      ${row.reported_at && !row.resolved_at ? resolutionForm(row,ctx.leader) : ''}
      ${!ctx.leader ? escalation(row) : ''}
      ${ctx.leader && row.reported_at && !row.verified_at ? `<details class="sd-panel"><summary>Optional: verify original report</summary>
       <form data-form="issue-verify"><div class="field"><label for="sd-proof">Independent source or confirmation</label>
        <textarea id="sd-proof" name="source" rows="2" maxlength="1200" required placeholder="For example, confirmation from the authority…"></textarea></div>
        <button class="btn outline">Mark independently verified</button></form></details>` : ''}</div>
      <div class="sd-stack"><section class="sd-panel"><h2>Supporting evidence</h2>
        ${row.has_evidence ? action('issue-evidence-get', 'Download evidence image') : !ctx.leader ?
          `<form data-form="issue-evidence"><div class="field"><label for="sd-photo">Proof of report or fault (optional image, up to 4 MB)</label>
          <input id="sd-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" required></div>
          <button class="btn outline">Attach evidence</button></form>` : '<p>No evidence attached.</p>'}</section>
      <details class="sd-panel"><summary>Report history</summary><ol class="sd-history">${[...(row.history || [])].reverse().map((event) =>
        `<li><strong>${escape(event.type)}</strong><small>${escape(event.actor)} · ${escape(stamp(event.at))}</small>
        ${event.scheduled_for ? `<p>Scheduled for ${escape(stamp(event.scheduled_for))}</p>` : ''}
        ${event.note ? `<p>${escape(event.note)}</p>` : ''}</li>`).join('')}</ol></details></div></div>`,
      action('issues', '← All issues', 'link'));
    if (notice) notify(ctx, notice);
  }

  async function getIssue(ctx, id, notice) {
    if (!ctx.leader) await directory(ctx);
    ctx.issue = await json(ctx, `${prefix}/${encodeURIComponent(id)}`);
    issueDetail(ctx, notice);
  }

  async function formAction(ctx, form) {
    const name = form.dataset.form;
    if (name === 'issue-draft-form') return saveDraft(ctx, form);
    if (name === 'issue-search') {
      ctx.issueQuery = Object.fromEntries(new FormData(form));
      listing(ctx);
      return $('sd-issue-list')?.focus();
    }
    if (name === 'issue-contact-suggest') {
      const data = Object.fromEntries(new FormData(form));
      data.request_id = form.dataset.requestId ||= crypto.randomUUID();
      await json(ctx, '/directory', 'POST', data);
      return openContacts(ctx, 'Suggestion saved for leadership approval.');
    }
    if (name === 'issue-contact-review') {
      const data = Object.fromEntries(new FormData(form));
      data.version = Number(form.dataset.version);
      await json(ctx, '/directory/' + encodeURIComponent(form.dataset.id), 'PATCH', data);
      return openContacts(ctx, 'Contact decision saved.');
    }
    const row = ctx.issue;
    const url = `${prefix}/${row.id}`;
    const data = new FormData(form), version = row.version;
    if(name==='issue-confirm' && Boolean(String(data.get('reference')||'').trim()) === data.has('no_reference')) throw new Error('Enter the reference number, or tick No reference received yet — not both.');
    const actions = {
      'issue-confirm': ['confirm', {version, reported_at: dateValue(data.get('reported')), channel: data.get('channel'),
        official: data.get('official') || '', reference: data.get('reference') || '', no_reference: data.has('no_reference'), meter: data.get('meter') || ''}, 'Report saved. Your follow-up date has been set.'],
      'issue-followup': ['follow-up', {version, note: data.get('note'), next_at: dateValue(data.get('next'))}, 'Follow-up saved.'],
      'issue-resolve': ['resolve', {version, note: [data.get('source'),data.get('note')].filter(Boolean).join(' — ')}, 'Resolution recorded. Any linked escalation has been closed.'],
      'issue-verify': ['verify', {version, source: data.get('source')}, 'Independent verification recorded.'],
      'issue-escalate': ['escalate', {meter: data.get('meter'), reference: data.get('reference') || '',
        ward: data.get('ward') || '', municipality: data.get('municipality') || ''}, 'Escalation request recorded for Kevin.'],
    };
    if (name === 'issue-evidence') {
      const file = form.elements.photo.files[0];
      if (file.size > 4 * 1024 * 1024) throw new Error('Choose an evidence image up to 4 MB.');
      await raw(ctx, `${url}/evidence`, 'PUT', file);
      return getIssue(ctx, row.id, 'Evidence attached.');
    }
    const [suffix, body, notice] = actions[name];
    await json(ctx, `${url}/${suffix}`, 'POST', body);
    return getIssue(ctx, row.id, notice);
  }

  return {
    open, list, openContacts, draftForm, formAction, change, saveDraft, matchingIssues, authorityLocked, model, followupDue, nextFollowup, routing,
    async resumeDraftContacts(ctx) {
      ctx.issuePane = 'issues';
      await directory(ctx);
      return draftForm(ctx);
    },
    async click(ctx, button) {
      const {sd, value} = button.dataset;
      switch (sd) {
        case 'issue-contacts': return openContacts(ctx);
        case 'issue-draft-contacts': {
          const form = button.closest('form');
          Object.assign(ctx.issueDraft, model(ctx.issueDraft, form));
          ctx.issuePane = 'draft-contacts';
          if (!ctx.token) return login(ctx);
          ctx.issuePane = 'issues';
          await directory(ctx);
          return draftForm(ctx);
        }
        case 'issue-clear-search':
          ctx.issueQuery = {};
          ctx.issueFilter = ctx.leader ? 'reported' : null;
          listing(ctx);
          return $('sd-issue-list')?.focus();
        case 'issue-contact-new': return contactForm(ctx);
        case 'issue-contact-edit': return contactForm(ctx, ctx.contactRows.find(row => row.id === value));
        case 'issue-contact-review': return reviewContact(ctx, ctx.contactRows.find(row => row.id === value));
        case 'issue-home':
          if (ctx.issueDraft && (ctx.issueDraft.description || ctx.issueDraft.area || ctx.root.querySelector('[name="description"]')?.value || ctx.root.querySelector('[name="area"]')?.value) && !confirm('Discard the unsaved draft changes?')) return;
          return open(ctx);
        case 'issue-service':
          await directory(ctx);
          ctx.issueDraft = {service: value, supply: value==='water'?'reticulation':'unknown', authority: value==='water'?fixed.reticulation:'', hazard: false, municipality: personArea.municipality || '',
            ward: personArea.ward || '', request_id: crypto.randomUUID()};
          return draftForm(ctx);
        case 'issues': return list(ctx);
        case 'issue-filter':
          ctx.issueFilter = value || (ctx.leader ? 'reported' : null);
          listing(ctx);
          return $('sd-issue-list')?.focus();
        case 'issue-detail': return getIssue(ctx, value);
        case 'issue-reopen': {
          const id = ctx.issueDraft.id;
          const form = ctx.root.querySelector('[data-form="issue-draft-form"]');
          if (form && (form.elements.description.value !== ctx.issue.description || form.elements.area.value !== ctx.issue.area || form.elements.supply.value !== ctx.issue.supply || form.elements.municipality.value !== ctx.issue.municipality || form.elements.ward.value !== ctx.issue.ward || form.elements.authority.value !== ctx.issue.authority) && !confirm('Discard the unsaved draft changes?')) return;
          ctx.issueDraft = null;
          return getIssue(ctx, id);
        }
        case 'issue-edit':
          await directory(ctx);
          ctx.issueDraft = {...ctx.issue};
          return draftForm(ctx);
        case 'issue-copy-draft': {
          const form = button.closest('form');
          if (!form.reportValidity()) return;
          return copyMessage(ctx, model(ctx.issueDraft, form));
        }
        case 'issue-copy': return copyMessage(ctx, ctx.issue);
        case 'issue-evidence-get': {
          const response = await raw(ctx, `${prefix}/${ctx.issue.id}/evidence`);
          const link = document.createElement('a');
          link.href = URL.createObjectURL(await response.blob());
          link.download = 'service-evidence';
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        }
      }
    },
  };
};
