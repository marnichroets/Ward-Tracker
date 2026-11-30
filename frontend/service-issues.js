'use strict';
window.createServiceIssues = function ({escape, action, draw, stamp, json, notify, login, copy, raw, calendar}) {
  const prefix = '/issues';
  const fixed = {bulk: 'Amathole District Municipality', reticulation: 'Amathole District Municipality', eskom: 'Eskom'};
  const supplies = {
    water: {unknown: 'Not sure yet', bulk: 'Bulk water', reticulation: 'Local pipes / reticulation'},
    electricity: {unknown: 'Not sure yet', municipal: 'Municipal electricity', eskom: 'Eskom'},
  };
  const channels = {whatsapp: 'WhatsApp', phone: 'Phone', email: 'Email', in_person: 'In person', portal: 'Reporting portal', other: 'Other channel'};
  const dateInput = (value) => value ? new Date(new Date(value).getTime() + 7200000).toISOString().slice(0, 16) : '';
  const dateValue = (local) => local ? `${local}:00+02:00` : null;
  const kind = (item) => item.service === 'water' ? 'Water' : 'Electricity';
  const state = (item) => item.resolved_at ? 'Resolved' : item.verified_at ? 'Independently verified' :
    item.reported_at ? 'Councillor-confirmed' : 'Awaiting external reporting';
  const stateClass = (item) => item.resolved_at ? 'resolved' : !item.reported_at ? 'new' : 'actioned';
  const stateBadge = (item) => `<span class="sd-badge sd-${stateClass(item)}">${state(item)}</span>`;
  const overviewButton = (ctx) => action('issues', ctx.leader ? 'Service overview' : 'My issues', 'link');
  const kpis = [
    ['drafts', 'Awaiting external reporting'], ['reported', 'Externally reported'],
    ['verified', 'Independently verified'], ['resolved', 'Resolved issues'],
  ];

  function open(ctx) {
    ctx.issueDraft = null;
    ctx.issue = null;
    draw(ctx, 'Reporting Assistant', `Reporting as ${escape(personName || 'councillor')}${personArea.municipality ? ` · ${escape(personArea.municipality)}` : ''}`,
      `<section class="sd-panel sd-wizard"><div class="sd-question"><h2 tabindex="-1" data-focus>Which service is affected?</h2>
       <p>Find the right authority and prepare a message to report the fault yourself.</p></div>
       <div class="sd-choices">${action('issue-service', 'Water', 'outline', 'data-value="water"')}
        ${action('issue-service', 'Electricity', 'outline', 'data-value="electricity"')}</div></section>`,
      `${overviewButton(ctx)}${action('issue-contacts', 'Reporting contacts', 'outline')}${action('issue-calendar', 'Calendar', 'link')}`);
  }

  function model(draft, form) {
    const data = new FormData(form);
    const supply = data.get('supply');
    const municipality = data.get('municipality').trim();
    const municipal = (name) => ['Amahlathi', 'Raymond Mhlaba'].find((item) => item.toLowerCase() === name.toLowerCase());
    let authority = data.get('authority').trim();
    if (supply !== draft.supply) authority = '';
    if (supply === 'municipal' && municipality !== draft.municipality &&
        authority === `${municipal(draft.municipality)} Local Municipality`) authority = '';
    if (supply === 'municipal' && !authority && municipal(municipality)) authority = `${municipal(municipality)} Local Municipality`;
    return {
      service: draft.service, supply, municipality, ward: data.get('ward').trim(),
      authority: fixed[supply] || authority,
      area: data.get('area').trim(), description: data.get('description').trim(), hazard: data.has('hazard'),
    };
  }

  function selected(options, value) {
    return Object.entries(options).map(([key, label]) =>
      `<option value="${escape(key)}" ${key === value ? 'selected' : ''}>${escape(label)}</option>`).join('');
  }


  const contactAuthorities = ['Amathole District Municipality','Amahlathi Local Municipality','Raymond Mhlaba Local Municipality','Eskom'];
  const contactFields = ['authority','municipality','department','official','position','phone','whatsapp','email','instructions'];
  function approvedCard(c) {
    const phone = String(c.phone || '').replace(/[^\d+]/g,'');
    const whatsapp = String(c.whatsapp || '').replace(/\D/g,'').replace(/^0/,'27');
    const email = String(c.email || '');
    return '<div class="sd-contact-card"><strong>'+escape(c.official || c.department)+'</strong><p>'+
      escape([c.position,c.department,c.municipality].filter(Boolean).join(' · '))+'</p>'+
      (c.instructions?'<p>'+escape(c.instructions)+'</p>':'')+
      '<div class="sd-contact-links">'+
      (phone?'<a href="tel:'+escape(phone)+'">Call '+escape(c.phone)+'</a>':'')+
      (whatsapp?'<a href="https://wa.me/'+escape(whatsapp)+'" target="_blank" rel="noopener noreferrer">WhatsApp</a>':'')+
      (email?'<a href="mailto:'+escape(encodeURIComponent(email))+'">Email</a>':'')+'</div>'+
      (c.verified_at?'<small>Confirmed '+escape(stamp(c.verified_at))+'</small>':'')+'</div>';
  }
  async function contactsScreen(ctx, editId) {
    ctx.issuePane='contacts';
    if(!ctx.token){login(ctx);return;}
    ctx.contactData=await json(ctx,'/contact-directory');
    ctx.approvedContacts=ctx.contactData.contacts.filter(c=>!ctx.leader||c.status==='approved');
    const record=ctx.contactData.contacts.find(c=>c.id===editId)||{};
    const visible=ctx.contactData.contacts.filter(c=>!ctx.leader||['approved','pending'].includes(c.status));
    const pending=ctx.leader?visible.filter(c=>c.status==='pending').length:0;
    const field=(name,label,max,type='text')=>'<div class="field"><label for="sd-contact-'+name+'">'+label+'</label><input id="sd-contact-'+name+'" name="'+name+'" type="'+type+'" maxlength="'+max+'" value="'+escape(record[name]||'')+'" '+(name==='department'?'required':'')+'></div>';
    const authorities=Object.fromEntries(contactAuthorities.map(x=>[x,x]));
    const areas={'':'Both / not area-specific','Amahlathi':'Amahlathi','Raymond Mhlaba':'Raymond Mhlaba'};
    const form='<form data-form="issue-contact-form" class="sd-panel"><h2>'+(editId?'Review or edit contact':ctx.leader?'Add approved work contact':'Suggest a work contact or correction')+'</h2>'+
      '<p>Only include work details authorised for internal sharing. Leadership must confirm suggestions.</p>'+
      '<div class="field"><label for="sd-contact-authority">Responsible authority</label><select id="sd-contact-authority" name="authority">'+selected(authorities,record.authority||contactAuthorities[0])+'</select></div>'+
      '<div class="field"><label for="sd-contact-municipality">Area served</label><select id="sd-contact-municipality" name="municipality">'+selected(areas,record.municipality||'')+'</select></div>'+
      field('department','Department or office',100)+field('official','Official name (optional)',120)+field('position','Position (optional)',120)+field('phone','Telephone',32,'tel')+field('whatsapp','WhatsApp',32,'tel')+field('email','Email',160,'email')+
      '<div class="field"><label for="sd-contact-instructions">Reporting instructions (optional)</label><textarea id="sd-contact-instructions" name="instructions" rows="2" maxlength="500">'+escape(record.instructions||'')+'</textarea></div>'+
      (ctx.leader?'<div class="field"><label for="sd-contact-verification">How was this work contact confirmed?</label><input id="sd-contact-verification" name="verification" required maxlength="300" value="'+escape(record.verification||'')+'"></div>':'')+
      '<button class="btn primary">'+(ctx.leader?'Save approved contact':'Submit suggestion')+'</button></form>';
    ctx.contactEdit=editId||null;
    draw(ctx,'Reporting contacts',ctx.leader?pending+' suggestions awaiting review':'Approved work contacts for external reporting.',
      '<section class="sd-panel"><h2>'+(ctx.leader?'Directory & suggestions':'Approved contacts')+'</h2>'+
      (visible.length?visible.map(c=>'<article class="sd-contact-entry"><strong>'+escape(c.authority)+'</strong>'+
        (c.status==='pending'?'<p>Awaiting approval · Suggested by '+escape(c.created_by)+'</p>':'')+
        approvedCard(c)+(ctx.leader?'<div class="sd-actions">'+action('issue-contact-edit',c.status==='pending'?'Review suggestion':'Edit contact','outline','data-value="'+escape(c.id)+'"')+
        action('issue-contact-remove',c.status==='pending'?'Reject':'Deactivate','link','data-value="'+escape(c.id)+'"')+'</div>':'')+'</article>').join(''):
        '<p>No approved directory entries yet. Public office guidance remains available in the assistant.</p>')+'</section>'+form,
      action(ctx.leader?'issues':'issue-home',ctx.leader?'Back to overview':'Back to assistant','link'));
    if(editId)ctx.root.querySelector('[data-form="issue-contact-form"]')?.scrollIntoView({block:'start'});
  }

  function routing(ctx, issue) {
    const registered = ctx.contacts && Object.hasOwn(ctx.contacts, issue.authority) ? ctx.contacts[issue.authority] : null;
    const guidance = {
      bulk: 'Contact Amathole District Municipality and ask for water services.',
      reticulation: 'Contact Amathole District Municipality for public reticulation. Record any confirmed local reporting arrangement when you confirm the report.',
      municipal: 'Contact the relevant municipal electricity manager, official, or faults office.',
      eskom: 'Report to Eskom via Alfred on WhatsApp. Keep the reference that Eskom gives you.',
      unknown: 'Confirm who supplies this location before reporting the fault.',
    }[issue.supply];
    const approved = (ctx.approvedContacts || []).filter(c => c.authority === issue.authority && (!c.municipality || c.municipality === issue.municipality));
    const contact = approved.length ? approved.map(approvedCard).join('') : registered
      ? `<a href="${escape(registered.url)}" target="_blank" rel="noopener noreferrer">${escape(registered.label)}</a>`
      : (issue.supply === 'eskom'
        ? '<a href="https://www.eskom.co.za/distribution/alfred-chat-bot/" target="_blank" rel="noopener noreferrer">Eskom WhatsApp · 0860 037 566</a>'
        : '<p>Use your constituency’s approved contact for this authority.</p>');
    return `<aside class="sd-guidance ${issue.hazard ? 'sd-danger' : ''}">
      ${issue.hazard ? '<strong>Report the hazard immediately</strong><p>Keep clear. Call the responsible electricity provider or local emergency services now.</p>' : `<strong>${escape(issue.authority || 'Confirm the responsible authority')}</strong><p>${guidance}</p>`}
      ${contact}${issue.supply === 'eskom' ? '<div class="sd-contact-links"><a href="https://wa.me/27860037566" target="_blank" rel="noopener noreferrer">Open Eskom WhatsApp</a></div>' : ''}</aside>`;
  }

  async function directory(ctx) {
    if (!ctx.contacts) { try { ctx.contacts = await json(ctx, '/contacts'); } catch { ctx.contacts = {}; } }
    if (ctx.token) { const result = await json(ctx, '/contact-directory'); ctx.approvedContacts = result.contacts.filter(c => !ctx.leader || c.status === 'approved'); }
  }

  function draftForm(ctx) {
    const d = ctx.issueDraft;
    draw(ctx, d.id ? 'Edit draft' : `${kind(d)} reporting assistant`,
      'Prepare your message, then send it to the authority yourself.',
      `<section class="sd-panel sd-wizard"><form data-form="issue-draft-form">
      <div class="fieldgrid">
        <div class="field"><label for="sd-supply">Supply</label><select name="supply" id="sd-supply">${selected(supplies[d.service], d.supply)}</select></div>
        <div class="field"><label for="sd-municipality">Municipality</label><input name="municipality" id="sd-municipality" maxlength="160" value="${escape(d.municipality)}"></div>
      </div>
      <div class="sd-routing-live">${routing(ctx, d)}</div>
      ${d.service === 'electricity' ? '<small class="sd-safety-note">For an electrical hazard, keep clear and contact the supplier’s emergency line or local emergency services immediately.</small>' : ''}
      <div class="field"><label for="sd-area">Affected area</label><input name="area" id="sd-area" placeholder="Village, street or suburb" maxlength="160" required value="${escape(d.area)}"></div>
      <div class="field"><label for="sd-description">Brief fault description</label>
      <textarea name="description" id="sd-description" rows="2" maxlength="1200" placeholder="What is happening?" required>${escape(d.description)}</textarea></div>
      <details class="sd-draft-details" ${d.supply==='unknown'?'open':''}><summary>Ward and responsible authority</summary>
      <div class="field"><label for="sd-ward">Ward <small>(if known)</small></label><input name="ward" id="sd-ward" maxlength="160" value="${escape(d.ward)}"></div>
      <div class="field"><label for="sd-authority">Confirmed authority or responsible official</label><input name="authority" id="sd-authority" maxlength="160" value="${escape(d.authority)}" ${fixed[d.supply] ? 'readonly' : ''}></div></details>
      <div class="sd-actions">${action('issue-copy-draft', 'Copy reporting message')}<button class="btn primary">Save as draft</button></div></form>
      <textarea class="sd-message-copy" aria-label="Prepared reporting message" readonly hidden></textarea></section>`,
      action(d.id ? 'issue-reopen' : 'issue-home', '← Back', 'link'));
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
    if (name === 'municipality' || name === 'authority') {
      form.querySelector('.sd-routing-live').innerHTML = routing(ctx, model(ctx.issueDraft, form));
      return;
    }
    Object.assign(ctx.issueDraft, model(ctx.issueDraft, form));
    draftForm(ctx);
    ctx.root.querySelector(`[name="${name}"]`)?.focus({preventScroll: true});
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
    ctx.issue = row;
    issueDetail(ctx, 'Draft saved. Confirm the report after you contact the authority.');
  }

  function filters(ctx, result) {
    return ctx.leader ? `<div class="sd-kpis">${kpis.map(([key, label]) =>
      `<button type="button" class="sd-filter" data-sd="issue-filter" data-value="${key}" aria-pressed="${ctx.issueFilter === key}">
        <span>${label}</span><strong>${result.summary[key]}</strong></button>`).join('')}</div>` : '';
  }

  async function list(ctx) {
    if (!ctx.token) { ctx.issuePane = 'issues'; login(ctx); return; }
    ctx.issueDraft = null;
    ctx.issue = null;
    ctx.issuePane = 'issues';
    ctx.issueData = await json(ctx, prefix);
    listing(ctx);
  }


  function oversightFilters(ctx, rows) {
    if(!ctx.leader)return '';
    const f=ctx.issueSearch||{};
    const options=key=>Object.fromEntries([['','All'],...Array.from(new Set(rows.map(r=>r[key]).filter(Boolean))).sort().map(v=>[v,v])]);
    const due=rows.filter(r=>r.reported_at&&!r.resolved_at&&r.followup_at&&Date.parse(r.followup_at)<=Date.now()).length;
    const upcoming=rows.filter(r=>r.reported_at&&!r.resolved_at&&r.followup_at&&Date.parse(r.followup_at)>Date.now()).length;
    const interval=7*86400000, now=Date.now();
    const buckets=Array.from({length:4},(_,i)=>{const lo=now-(4-i)*interval,hi=now-(3-i)*interval;
      return ['Reported','Resolved'].map((_,j)=>rows.filter(r=>{const t=Date.parse(r[j?'resolved_at':'reported_at']);return t>=lo&&t<hi}).length)});
    return '<section class="sd-panel sd-oversight"><h2>Follow-up priorities</h2><div class="sd-followup-counts">'+
      action('issue-due','Overdue follow-ups ('+due+')','outline','data-value="overdue"')+
      action('issue-due','Upcoming follow-ups ('+upcoming+')','outline','data-value="upcoming"')+'</div>'+
      '<details class="sd-draft-details"><summary>Reporting trend · last 28 days</summary><table class="sd-trend-table"><thead><tr><th>7-day interval</th><th>Reported</th><th>Resolved</th></tr></thead><tbody>'+
      buckets.map((b,i)=>'<tr><th scope="row">'+(i===3?'Last 7 days':(4-i)+' weeks ago')+'</th><td>'+b[0]+'</td><td>'+b[1]+'</td></tr>').join('')+'</tbody></table></details>'+
      '<details class="sd-draft-details" '+(Object.values(f).some(Boolean)?'open':'')+'><summary>Search and filters</summary>'+
      '<form data-form="issue-search"><div class="field"><label for="sd-query">Area, authority or councillor</label><input id="sd-query" name="query" value="'+escape(f.query||'')+'" placeholder="Search issues"></div>'+
      '<div class="fieldgrid"><div class="field"><label for="sd-filter-municipality">Municipality</label><select id="sd-filter-municipality" name="municipality">'+selected(options('municipality'),f.municipality||'')+'</select></div>'+
      '<div class="field"><label for="sd-filter-owner">Councillor</label><select id="sd-filter-owner" name="owner_name">'+selected(options('owner_name'),f.owner_name||'')+'</select></div>'+
      '<div class="field"><label for="sd-filter-service">Service</label><select id="sd-filter-service" name="service">'+selected({'':'All',water:'Water',electricity:'Electricity'},f.service||'')+'</select></div></div>'+
      '<div class="sd-actions"><button class="btn primary">Apply filters</button>'+action('issue-clear-search','Clear filters','link')+'</div></form></details></section>';
  }

  function listing(ctx) {
    const result = ctx.issueData;
    const key = ctx.issueFilter;
    const records = result.issues.filter((row) => {
      const f=ctx.issueSearch||{};
      if(f.query&&!([row.area,row.authority,row.owner_name,row.municipality].join(' ').toLowerCase().includes(f.query.toLowerCase())))return false;
      if(['municipality','owner_name','service'].some(k=>f[k]&&f[k]!==row[k]))return false;
      if(ctx.issueDue&&(!row.reported_at||row.resolved_at||!row.followup_at))return false;
      if(ctx.issueDue==='overdue'&&Date.parse(row.followup_at)>Date.now())return false;
      if(ctx.issueDue==='upcoming'&&Date.parse(row.followup_at)<=Date.now())return false;
      if (key === 'drafts') return !row.reported_at;
      if (key === 'reported') return row.reported_at;
      if (key === 'verified') return row.verified_at;
      if (key === 'resolved') return row.resolved_at;
      return true;
    });
    draw(ctx, ctx.leader ? 'Service delivery overview' : 'My service delivery issues',
      ctx.leader ? 'Constituency oversight and reporting accountability.' : 'Confirm reports you have made and keep track of follow-ups.',
      `${filters(ctx, result)}${oversightFilters(ctx,result.issues)}<section class="sd-panel sd-case-list">
      <div class="sd-case-heading"><h2 tabindex="-1" id="sd-issue-list">${kpis.find(([id]) => id === key)?.[1] || 'All issues'}</h2>
      ${key ? action('issue-filter', 'Show all', 'link', 'data-value=""') : ''}</div>
      <p>${records.length} ${records.length === 1 ? 'issue' : 'issues'}</p>
      ${records.length ? `<ul>${records.map((row) => `<li><button type="button" class="sd-row" data-sd="issue-detail" data-value="${escape(row.id)}">
      <span class="sd-service-mark" aria-hidden="true">${kind(row)[0]}</span><span class="sd-row-main"><strong>${escape(row.area)}</strong>
      <span>${kind(row)}${row.municipality ? ` · ${escape(row.municipality)}` : ''}${ctx.leader ? ` · ${escape(row.owner_name)}` : ''}</span></span>
      ${stateBadge(row)}<span class="sd-chevron" aria-hidden="true">›</span></button></li>`).join('')}</ul>` : '<p class="sd-empty">No issues match this view.</p>'}</section>`,
      `${ctx.leader ? action('eskom-register', 'Eskom escalation queue', 'primary') : action('issue-home', 'Report a fault', 'primary')}
      ${action('inventory', 'Inventory', 'outline')}${action('issue-contacts', 'Reporting contacts', 'outline')}${action('issue-calendar', 'Calendar', 'outline')}${action('lock', 'Lock workspace', 'link')}`);
  }

  function confirmation(row) {
    return `<section class="sd-panel"><h2>Confirm external reporting</h2>
      <p>Save these details after you have contacted the authority.</p>
      <form data-form="issue-confirm"><div class="field">
      <label for="sd-reported">Date and time reported (SAST)</label><input id="sd-reported" name="reported" type="datetime-local" required></div>
      <div class="field"><label for="sd-channel">Reporting channel</label><select id="sd-channel" name="channel">
      ${selected(channels, row.supply === 'eskom' ? 'whatsapp' : 'phone')}</select></div>
      <div class="field"><label for="sd-official">Official contacted (if known)</label><input id="sd-official" name="official" maxlength="160"></div>
      <div class="field"><label for="sd-reference">Reference number</label><input id="sd-reference" name="reference" maxlength="160"></div>
      <label class="sd-check"><input type="checkbox" name="no_reference">The authority provided no reference number</label>
      <button class="btn primary">Confirm I reported it externally</button></form></section>`;
  }

  function followups(row) {
    return `<details class="sd-panel sd-disclosure"><summary>Record or schedule a follow-up</summary><form data-form="issue-followup">
      <div class="field"><label for="sd-note">Follow-up note</label><textarea id="sd-note" name="note" rows="2" maxlength="1200" required></textarea></div>
      <div class="field"><label for="sd-next">Next follow-up (optional, SAST)</label><input id="sd-next" name="next" type="datetime-local" value="${escape(dateInput(row.followup_at))}"></div>
      <button class="btn outline">Save follow-up</button></form></details>
      <details class="sd-panel sd-disclosure"><summary>Mark issue resolved</summary><form data-form="issue-resolve">
      <div class="field"><label for="sd-resolution">Resolution note</label><textarea id="sd-resolution" name="note" rows="2" maxlength="1200" required></textarea></div>
      <button class="btn outline">Record resolution</button></form></details>`;
  }

  function escalation(row) {
    if (row.supply !== 'eskom' || row.hazard || !row.reported_at || row.resolved_at) return '';
    if (row.escalation) return `<section class="sd-panel"><h2>Eskom escalation</h2><p>Request submitted to Kevin. Status: ${escape(row.escalation.status)}.</p></section>`;
    const eligible = new Date(new Date(row.reported_at).getTime() + 72 * 3600000);
    return `<section class="sd-panel"><h2>Eskom escalation</h2>
      ${new Date() < eligible
        ? `<p>If the fault remains unresolved, you can request escalation from <strong>${escape(stamp(eligible))}</strong>.</p>`
        : `<p>Eligible after 72 hours. Submit only if the fault remains unresolved.</p><form data-form="issue-escalate">
        ${[['reference', 'Eskom reference number'], ['ward', 'Ward'], ['municipality', 'Municipality']].filter(([key]) => !row[key])
          .map(([key, label]) => `<div class="field"><label for="sd-escalate-${key}">${label}</label>
          <input id="sd-escalate-${key}" name="${key}" maxlength="160" required></div>`).join('')}
        <div class="field"><label for="sd-meter">Customer meter number</label><input id="sd-meter" name="meter" required maxlength="120" spellcheck="false"></div>
        <button class="btn primary">Send escalation request to Kevin</button></form>`}</section>`;
  }

  function issueDetail(ctx, notice) {
    const row = ctx.issue;
    const who = `${kind(row)} · ${row.owner_name}`;
    const facts = [
      ['Authority', row.authority || 'Awaiting confirmation'], ['Municipality', row.municipality], ['Ward', row.ward],
      ['External report', stamp(row.reported_at)], ['Channel', channels[row.channel]], ['Official', row.official],
      ['Reference', row.reference || (row.no_reference ? 'No reference provided' : '')],
      ['Verified by', row.verified_by && `${row.verified_by} · ${stamp(row.verified_at)}`],
      ['Next follow-up', stamp(row.followup_at)], ['Resolved', stamp(row.resolved_at)],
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
      ${!ctx.leader && row.reported_at && !row.resolved_at ? followups(row) : ''}
      ${!ctx.leader ? escalation(row) : ''}
      ${ctx.leader && row.reported_at && !row.verified_at ? `<section class="sd-panel"><h2>Record independent verification</h2>
       <form data-form="issue-verify"><div class="field"><label for="sd-proof">Independent source or confirmation</label>
        <textarea id="sd-proof" name="source" rows="2" maxlength="1200" required placeholder="For example, confirmation from the authority…"></textarea></div>
        <button class="btn outline">Mark independently verified</button></form></section>` : ''}</div>
      <div class="sd-stack"><section class="sd-panel"><h2>Supporting evidence</h2>
        ${row.has_evidence ? action('issue-evidence-get', 'Download evidence image') : !ctx.leader ?
          `<form data-form="issue-evidence"><div class="field"><label for="sd-photo">Optional image, up to 4 MB</label>
          <input id="sd-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" required></div>
          <button class="btn outline">Attach image</button></form>` : '<p>No evidence attached.</p>'}</section>
      <section class="sd-panel"><h2>Issue history</h2><ol class="sd-history">${[...(row.history || [])].reverse().map((event) =>
        `<li><strong>${escape(event.type)}</strong><small>${escape(event.actor)} · ${escape(stamp(event.at))}</small>
        ${event.scheduled_for ? `<p>Scheduled for ${escape(stamp(event.scheduled_for))}</p>` : ''}
        ${event.note ? `<p>${escape(event.note)}</p>` : ''}</li>`).join('')}</ol></section></div></div>`,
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
    if (name === 'issue-search') {
      const values=new FormData(form);
      ctx.issueSearch=Object.fromEntries(['query','municipality','owner_name','service'].map(k=>[k,String(values.get(k)||'').trim()]));
      ctx.issueDue=null;listing(ctx);return;
    }
    if (name === 'issue-contact-form') {
      const data = new FormData(form);
      const body = Object.fromEntries(contactFields.map(k => [k, String(data.get(k) || '')]));
      body.verification = String(data.get('verification') || '');
      const record = ctx.contactData.contacts.find(c => c.id === ctx.contactEdit);
      if (record) await json(ctx, '/contact-directory/' + encodeURIComponent(record.id), 'PUT', {...body,version:record.version});
      else await json(ctx, '/contact-directory', 'POST', body);
      await contactsScreen(ctx);
      return notify(ctx, ctx.leader ? 'Approved contact saved.' : 'Suggestion sent for leadership approval.');
    }
    if (name === 'issue-draft-form') return saveDraft(ctx, form);
    const row = ctx.issue;
    const url = `${prefix}/${row.id}`;
    const data = new FormData(form), version = row.version;
    const actions = {
      'issue-confirm': ['confirm', {version, reported_at: dateValue(data.get('reported')), channel: data.get('channel'),
        official: data.get('official'), reference: data.get('reference'), no_reference: data.has('no_reference')}, 'External report confirmed.'],
      'issue-followup': ['follow-up', {version, note: data.get('note'), next_at: dateValue(data.get('next'))}, 'Follow-up saved.'],
      'issue-resolve': ['resolve', {version, note: data.get('note')}, 'Resolution recorded.'],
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
    open, list, draftForm, formAction, change, saveDraft, contactsScreen,
    async click(ctx, button) {
      const {sd, value} = button.dataset;
      switch (sd) {
        case 'issue-home':
          if (ctx.issueDraft?.description && !confirm('Discard the unsaved draft changes?')) return;
          return open(ctx);
        case 'issue-service':
          await directory(ctx);
          ctx.issueDraft = {service: value, supply: 'unknown', authority: '', municipality: personArea.municipality || '',
            ward: personArea.ward || '', request_id: crypto.randomUUID()};
          return draftForm(ctx);
        case 'issues': return list(ctx);
        case 'issue-contacts': return contactsScreen(ctx);
        case 'issue-contact-edit': return contactsScreen(ctx, value);
        case 'issue-contact-remove': {
          const c = ctx.contactData.contacts.find(x => x.id === value);
          if (!c || !confirm(c.status === 'pending' ? 'Reject this suggestion?' : 'Deactivate this contact?')) return;
          await json(ctx, '/contact-directory/' + encodeURIComponent(c.id), 'PATCH', {version:c.version,status:c.status === 'pending' ? 'rejected' : 'inactive'});
          return contactsScreen(ctx);
        }
        case 'issue-clear-search': ctx.issueSearch={};ctx.issueDue=null;ctx.issueFilter=null;return listing(ctx);
        case 'issue-due': ctx.issueDue=value;ctx.issueFilter=null;return listing(ctx);
        case 'issue-filter':
          ctx.issueDue=null;
          ctx.issueFilter = value || null;
          listing(ctx);
          return $('sd-issue-list')?.focus();
        case 'issue-detail': return getIssue(ctx, value);
        case 'issue-reopen': {
          const id = ctx.issueDraft.id;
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
        case 'issue-calendar':
          if (!ctx.token) { ctx.issuePane = 'calendar'; return login(ctx); }
          return calendar(ctx);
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
