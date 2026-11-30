'use strict';
window.createServiceWizard = function ({escape, action, draw, stamp, save, openRequests}) {
  const q = (title, choices, help = '') => ({title, choices, help});
  const input = (title, placeholder = '', limit = 120) => ({title, placeholder, limit});
  const questions = {
    service: q('Which service is affected?', {water: 'Water', electricity: 'Electricity'}),
    water: q('Which water supply is affected?', {bulk: 'Bulk water supply', reticulation: 'Local pipes or reticulation', water_unknown: 'I’m not sure'}),
    authority_confirmed: q('Have you confirmed the responsible water authority or official?', {yes: 'Yes, confirmed', no: 'I still need to confirm'},
      'Responsibility for reticulation can vary by area.'),
    authority: input('Who is responsible for this fault?', 'Confirmed water authority or responsible official'),
    hazard: q('Is there an immediate electrical safety hazard?', {yes: 'Yes, there is an immediate hazard', no: 'No immediate hazard'},
      'For example, a fallen or exposed live wire.'),
    supply: q('Who supplies electricity at the fault location?', {eskom: 'Eskom', municipal: 'Municipal electricity', electricity_unknown: 'I’m not sure'}),
    reported: q('Have you reported this fault via Eskom’s WhatsApp chatbot?', {yes: 'Yes, I reported it', no: 'I still need to report it'}),
    unresolved: q('Is the reported fault still unresolved?', {yes: 'Yes, it is still unresolved', no: 'No, the fault is resolved'}),
    reported_at: {...input('When did you first report the fault via Eskom WhatsApp?'), type: 'datetime-local',
      help: 'Enter the original date and time in South African Standard Time.'},
    reference: input('What Eskom reference number did you receive?'),
    meter: input('What is the affected customer’s meter number?'),
    area: input('Which area is affected?', 'Village, township or suburb'),
    ward: input('Which ward is affected?', 'Ward 7'),
    municipality: input('Which municipality is the fault in?', 'Amahlathi or Raymond Mhlaba'),
    description: {...input('Describe the unresolved fault.', 'What happened and where?', 2400), type: 'textarea'},
  };

  const outcomes = {
    bulk: ['Contact Amathole District Municipality', 'Report the bulk water fault directly to Amathole District Municipality’s water services team or the responsible district official.'],
    water_unknown: ['Confirm the water supply first', 'Ask the relevant municipal manager or water services office whether the fault concerns bulk supply or local distribution. Return here once the supply is confirmed.'],
    confirm_water: ['Confirm the responsible authority', 'Ask the relevant municipality or water services provider which authority or official is responsible for the local pipes at this location. Only proceed once responsibility is confirmed.'],
    reticulation: ['Contact the confirmed water authority or official', 'Report the reticulation fault directly to the confirmed organisation or official.'],
    municipal: ['Contact the municipal electricity official', 'Report the fault directly to the relevant municipal manager, electricity official or municipal fault-reporting office.'],
    electricity_unknown: ['Confirm the electricity supplier', 'Check the customer’s electricity account or ask the relevant municipal electricity office who supplies the location. Return here once the supplier is confirmed.'],
    report_eskom: ['Report the fault to Eskom first', 'Use the Eskom WhatsApp chatbot and keep the reference number and the original reporting time.'],
    safety: ['Report the immediate hazard now', 'Keep clear. Contact the responsible electricity provider immediately. Call Eskom for an Eskom hazard or contact the municipal electricity emergency office for a municipal hazard. If the provider is unknown, contact local emergency services.'],
    resolved: ['The fault is resolved', 'An Eskom escalation request is only for a fault that is still unresolved.'],
    waiting: ['The 72-hour window is still running', 'You can request an escalation if the fault is still unresolved at the time shown below.'],
  };

  const eskomLink = `<a href="https://www.eskom.co.za/distribution/alfred-chat-bot/" target="_blank" rel="noopener noreferrer">Eskom WhatsApp instructions ↗</a>`;
  const reviewKeys = ['reported_at', 'reference', 'meter', 'area', 'ward', 'municipality', 'description'];
  const reviewLabels = ['Original WhatsApp report', 'Eskom reference', 'Customer meter number', 'Affected area', 'Ward', 'Municipality', 'Fault description'];
  const threshold = (reported) => new Date(new Date(reported + ':00+02:00').getTime() + 72 * 3600000);
  const awaiting = (reported) => threshold(reported).getTime() > Date.now();
  const current = (draft) => draft.path.at(-1);

  function open(ctx) {
    ctx.draft = {path: ['service'], answers: {}, requestId: crypto.randomUUID(), editing: null};
    show(ctx);
  }

  function next(key, value) {
    switch (key) {
      case 'service': return value === 'water' ? 'water' : 'hazard';
      case 'water': return value === 'reticulation' ? 'authority_confirmed' : value;
      case 'authority_confirmed': return value === 'yes' ? 'authority' : 'confirm_water';
      case 'authority': return 'reticulation';
      case 'hazard': return value === 'yes' ? 'safety' : 'supply';
      case 'supply': return value === 'eskom' ? 'reported' : value;
      case 'reported': return value === 'yes' ? 'unresolved' : 'report_eskom';
      case 'unresolved': return value === 'yes' ? 'reported_at' : 'resolved';
      case 'reported_at': return awaiting(value) ? 'waiting' : 'reference';
      case 'reference': return 'meter';
      case 'meter': return 'area';
      case 'area': return 'ward';
      case 'ward': return 'municipality';
      case 'municipality': return 'description';
      case 'description': return 'review';
    }
  }

  function answer(ctx, value) {
    const d = ctx.draft, key = current(d);
    const val = value.trim();
    if (!val) throw new Error('Enter an answer to continue.');
    if (key === 'reported_at' && (!Number.isFinite(new Date(val + ':00+02:00').getTime()) || new Date(val + ':00+02:00') > new Date()))
      throw new Error('Enter the original Eskom report date and time in the past.');
    if (key === 'meter' && !/^[A-Za-z0-9][A-Za-z0-9 /-]*$/.test(val))
      throw new Error('Enter the meter number using letters, digits, spaces or separators.');
    d.answers[key] = val;
    const following = next(key, val);
    if (d.editing) {
      d.path = d.editing;
      d.editing = null;
      if (following === 'waiting') {
        d.path = [...d.path.slice(0, d.path.indexOf('reported_at') + 1), 'waiting'];
      }
    } else {
      d.path.push(following);
    }
    show(ctx);
  }

  function renderTerminal(ctx, stage) {
    const [title, help] = outcomes[stage];
    const d = ctx.draft.answers;
    const extra = stage === 'waiting'
      ? `<p class="sd-contact"><strong>Eligible from ${escape(stamp(threshold(d.reported_at)))}</strong></p>
        ${action('check-time', 'Check eligibility')}`
      : {
      reticulation: `<strong>${escape(d.authority)}</strong>`,
      report_eskom: `<p class="sd-contact">WhatsApp <strong>0860 037 566</strong></p>${eskomLink}`,
      safety: `<a href="tel:0860037566">Call Eskom on 0860 037 566</a>`,
    }[stage] || '';
    return `<aside class="sd-guidance${stage === 'safety' ? ' sd-danger' : ''}"><h2 tabindex="-1" data-focus>${title}</h2><p>${help}</p>${extra}</aside>
      <div class="sd-actions">${action('back', 'Back')}${action('start', 'Start over', 'link')}</div>`;
  }

  function review(ctx) {
    const d = ctx.draft.answers;
    return `<h2 tabindex="-1" data-focus>Review your Eskom escalation request</h2>
      <p>This sends a request to Kevin. The original fault report and any follow-up with Eskom are handled externally.</p>
      <dl class="sd-review">${reviewKeys.map((key, i) => `<div><dt>${reviewLabels[i]}</dt><dd>${escape(key === 'reported_at' ? stamp(d[key] + ':00+02:00') : d[key])}</dd>
        ${action('review-edit', 'Edit', 'link', `data-value="${key}" aria-label="Edit ${reviewLabels[i]}"`)}</div>`).join('')}</dl>
      <div class="sd-actions">${action('back', 'Back')}${action('send', 'Submit escalation request', 'primary')}</div>`;
  }

  function question(ctx, key) {
    const step = questions[key], val = ctx.draft.answers[key];
    const id = 'sd-current-question';
    const attr = `name="answer" aria-labelledby="${id}" ${step.help ? `aria-describedby="${id}-help"` : ''} required`;
    const control = step.choices
      ? `<div class="sd-choices" role="group" aria-labelledby="${id}">${Object.entries(step.choices).map(([value, label]) =>
        action('choose', escape(label), val === value ? 'primary' : 'outline', `data-value="${escape(value)}"`)).join('')}</div>`
      : `<div class="field">${step.type === 'textarea'
        ? `<textarea ${attr} rows="4" maxlength="${step.limit}">${escape(val)}</textarea>`
        : `<input ${attr} type="${step.type || 'text'}" value="${escape(val)}" autocomplete="off"
          ${step.type ? '' : `maxlength="${step.limit}"`} ${step.placeholder ? `placeholder="${escape(step.placeholder)}…"` : ''}
          ${['meter', 'reference'].includes(key) ? 'spellcheck="false"' : ''}>`}</div>`;
    return `<form data-form="answer"><div class="sd-question"><h2 id="${id}" tabindex="-1" data-focus>${escape(step.title)}</h2>
      ${step.help ? `<p id="${id}-help">${escape(step.help)}</p>` : ''}
      ${key === 'reported' ? `<p>WhatsApp <strong>0860 037 566</strong></p>${eskomLink}` : ''}</div>${control}
      <div class="sd-actions">${ctx.draft.path.length > 1 || ctx.draft.editing ? action('back', 'Back') : ''}
      ${step.choices ? '' : '<button class="btn primary">Continue</button>'}</div></form>`;
  }

  function show(ctx) {
    const d = ctx.draft, key = current(d);
    const previous = d.path.slice(0, -1).filter((item) => ['service', 'water', 'supply'].includes(item));
    const thread = previous.length ? `<div class="sd-thread" aria-label="Answers so far">${previous.map((item) =>
      `<p>${escape(questions[item].choices[d.answers[item]])}</p>`).join('')}</div>` : '';
    const markup = outcomes[key] ? renderTerminal(ctx, key) : key === 'review' ? review(ctx) : question(ctx, key);
    draw(ctx, 'Service Delivery', 'Find where to report a water or electricity fault.',
      `<section class="sd-panel sd-wizard">${thread}${markup}</section>`, action('requests', 'My Eskom requests', 'link'));
  }

  function back(ctx) {
    const d = ctx.draft;
    if (d.editing) {
      d.path = d.editing;
      d.editing = null;
    } else {
      const removed = d.path.pop();
      delete d.answers[removed];
    }
    show(ctx);
  }

  return {
    open, show, answer,
    canLeave(ctx) {
      const key = ctx.draft && current(ctx.draft);
      const sensitive = ctx.draft?.answers.reference || ctx.draft?.answers.meter;
      return !key || !sensitive || confirm('Discard your unsent Eskom escalation request?');
    },
    control(ctx, name, value) {
      const d = ctx.draft;
      switch (name) {
        case 'start': if (this.canLeave(ctx)) open(ctx); return;
        case 'requests': if (this.canLeave(ctx)) { ctx.draft = null; return openRequests(ctx); } return;
        case 'back': return back(ctx);
        case 'choose': return answer(ctx, value);
        case 'check-time':
          if (!awaiting(d.answers.reported_at)) { d.path.pop(); d.path.push('reference'); }
          return show(ctx);
        case 'review-edit':
          d.editing = d.path;
          d.path = [value];
          return show(ctx);
        case 'send': {
          const escalation = Object.fromEntries(reviewKeys.map((key) => [key, d.answers[key]]));
          escalation.reported_at += ':00+02:00';
          return save(ctx, {request_id: d.requestId, escalation: {
            ...escalation, whatsapp_confirmed: true, unresolved: true, immediate_hazard: false,
          }});
        }
      }
    },
  };
};
