(function () {
  'use strict';
  const root = $('operationsCalendarMount');
  const escape = escapeHtml;
  const labels = {
    activity: 'Councillor activity', meeting: 'Meeting', report: 'External report',
    followup: 'Scheduled follow-up', escalation: 'Eskom escalation', actioned: 'External escalation action', resolution: 'Resolution',
  };
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const short = new Intl.DateTimeFormat('en-ZA', {timeZone: 'UTC', day: 'numeric', month: 'short'});
  const long = new Intl.DateTimeFormat('en-ZA', {timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'});
  const month = new Intl.DateTimeFormat('en-ZA', {timeZone: 'UTC', month: 'long', year: 'numeric'});
  const date = (ymd) => new Date(`${ymd}T12:00:00Z`);
  const ymd = (value) => value.toISOString().slice(0, 10);
  const today = () => WeekDates.ymdFromDate(WeekDates.sastCalendarDate());
  const shift = (value, count) => { const d = date(value); d.setUTCDate(d.getUTCDate() + count); return ymd(d); };
  const button = (key, title, attrs = '', style = 'outline') => `<button type="button" class="btn ${style}" data-cal="${key}" ${attrs}>${title}</button>`;
  const labelStatus = (value) => value ? value[0].toUpperCase() + value.slice(1) : '';
  let view;

  function bounds(state) {
    const selected = date(state.day);
    if (state.mode === 'day') return [state.day, state.day];
    if (state.mode === 'week') {
      const monday = shift(state.day, -(selected.getUTCDay() + 6) % 7);
      return [monday, shift(monday, 6)];
    }
    const first = ymd(new Date(Date.UTC(selected.getUTCFullYear(), selected.getUTCMonth(), 1, 12)));
    const last = ymd(new Date(Date.UTC(selected.getUTCFullYear(), selected.getUTCMonth() + 1, 0, 12)));
    return [first, last];
  }

  const days = (start, end) => {
    const range = [];
    for (let day = start; day <= end; day = shift(day, 1)) range.push(day);
    return range;
  };
  const active = (state) => view === state && $('screenOperationsCalendar').classList.contains('active');
  function notice(state, text) {
    if (active(state)) root.querySelector('.op-notice').textContent = text;
  }
  const options = (values, selected) => values.map(([key, name]) =>
    `<option value="${escape(key)}" ${key === selected ? 'selected' : ''}>${escape(name)}</option>`).join('');

  function shell(state) {
    root.innerHTML = `<header class="op-header"><div>
      ${button('back', '← Back', '', 'link')}<h1>Constituency calendar</h1>
      <p>Activities, meetings and service delivery milestones.</p></div>
      ${state.scope === 'admin' ? button('meeting', '+ Add meeting', '', 'primary') : ''}</header>
      <div class="op-controls">
        <div class="op-modes" role="group" aria-label="Calendar view">${['day', 'week', 'month'].map((mode) =>
          button('mode', labelStatus(mode), `data-value="${mode}" aria-pressed="${state.mode === mode}"`)).join('')}</div>
        <div class="op-navigation"><div class="op-period-nav" role="group" aria-label="Navigate calendar">
          ${button('prev', '← Previous ' + state.mode, 'aria-label="Previous ' + state.mode + '"')}${button('today', 'Today')}
          ${button('next', 'Next ' + state.mode + ' →', 'aria-label="Next ' + state.mode + '"')}</div><div class="field"><label for="op-date">Date</label>
          <input type="date" id="op-date" value="${escape(state.day)}"></div>${button('refresh', 'Refresh', '', 'link')}</div>
      </div>
      <div class="op-filters"><div class="field"><label for="op-kind">Event type</label>
      <select id="op-kind">${options([['', 'All events'], ...Object.entries(labels)], state.kind)}</select></div>
      <div class="field"><label for="op-town">Municipality</label>
      <select id="op-town">${options([['', 'All municipalities'], ['Amahlathi', 'Amahlathi'], ['Raymond Mhlaba', 'Raymond Mhlaba']], state.town)}</select></div>
      <div class="field"><label for="op-status">Status</label>
      <select id="op-status">${options([['', 'All statuses'], ...[
        'planned', 'completed', 'scheduled', 'councillor confirmed', 'independently verified', 'new', 'actioned', 'resolved',
      ].map((key) => [key, labelStatus(key)])], state.status)}</select></div>
      <div class="field"><label for="op-person">Councillor</label><select id="op-person"><option value="">All councillors</option></select></div></div>
      <p class="op-notice" role="status" aria-live="polite"></p>
      <p id="op-refresh-time"></p>
      <div id="op-content"></div>`;
  }

  function eventsFor(state) {
    return state.events.filter((event) => (!state.kind || event.kind === state.kind) &&
      (!state.town || event.municipality === state.town) && (!state.status || event.status === state.status) &&
      (!state.person || event.councillor === state.person));
  }

  function eventButton(event, compact = false) {
    return `<button type="button" class="op-event op-${escape(event.kind)}${compact ? ' compact' : ''}" data-cal="event" data-value="${escape(event.id)}">
      <span class="op-event-type">${escape(event.time || labels[event.kind])}</span>
      <strong>${escape(event.title)}</strong>${compact ? '' : `<span>${escape([labels[event.kind], event.municipality, labelStatus(event.status)].filter(Boolean).join(' · '))}</span>`}</button>`;
  }

  function agenda(byDay, dates, empty) {
    if (!dates.some((day) => byDay.get(day)?.length)) return `<p class="op-empty">${empty}</p>`;
    return `<div class="op-agenda">${dates.map((day) => byDay.get(day)?.length ? `<section><h3>${escape(long.format(date(day)))}</h3>
      <div class="op-event-list">${byDay.get(day).map((event) => eventButton(event)).join('')}</div></section>` : '').join('')}</div>`;
  }

  function monthGrid(state, byDay, start, end) {
    const offset = (date(start).getUTCDay() + 6) % 7;
    const cells = days(start, end).map((day) => {
      const events = byDay.get(day) || [];
      return `<div class="op-cell ${day === state.day ? 'op-selected' : ''}"><button type="button" class="op-day" data-cal="select-day"
        aria-pressed="${day === state.day}" data-value="${day}" aria-label="${escape(long.format(date(day)))}, ${events.length} events">
        <span>${date(day).getUTCDate()}</span>${events.length ? `<small>${events.length}</small>` : ''}</button>
        <div class="op-cell-events">${events.slice(0, 2).map((event) => eventButton(event, true)).join('')}
        ${events.length > 2 ? button('select-day', `+${events.length - 2} more`, `data-value="${day}"`, 'link') : ''}</div></div>`;
    });
    const blanks = '<div class="op-cell op-blank" aria-hidden="true"></div>';
    const trailing = (7 - (offset + cells.length) % 7) % 7;
    return `<div class="op-grid">${dayNames.map((name) => `<div class="op-weekday">${name}</div>`).join('')}
      ${blanks.repeat(offset)}${cells.join('')}${blanks.repeat(trailing)}</div>
      <div class="op-selected-agenda">${agenda(byDay, [state.day], 'No events on the selected day.')}</div>`;
  }

  function render(state) {
    if (!active(state)) return;
    const [start, end] = bounds(state), events = eventsFor(state);
    const groups = new Map();
    for (const event of events) {
      if (!groups.has(event.day)) groups.set(event.day, []);
      groups.get(event.day).push(event);
    }
    const title = state.mode === 'month' ? month.format(date(start)) : state.mode === 'day' ? long.format(date(start)) :
      `${short.format(date(start))} – ${short.format(date(end))} ${date(end).getUTCFullYear()}`;
    $('op-content').innerHTML = `<div class="op-period"><h2>${escape(title)}</h2>
      <span>${events.length} ${events.length === 1 ? 'event' : 'events'}</span></div>
      ${state.mode === 'month' ? monthGrid(state, groups, start, end) : agenda(groups, days(start, end), 'No events in this period.')}`;
  }

  async function load(state, focus, quiet = false) {
    if (!quiet) {
      shell(state);
      if (focus) root.querySelector(focus)?.focus({preventScroll: true});
      notice(state, 'Loading calendar…');
    }
    const request = ++state.request;
    const [start, end] = bounds(state);
    try {
      const data = await api(`${state.endpoint}?start=${start}&end=${end}`, {headers: state.headers(), cache: 'no-store'});
      if (!active(state) || state.request !== request) return;
      state.events = data.events;
      const councillors = [...new Set(state.events.map(event => event.councillor).filter(Boolean))].sort();
      if (state.person && !councillors.includes(state.person)) councillors.push(state.person);
      $('op-person').innerHTML = options([['', 'All councillors'], ...councillors.map(name => [name, name])], state.person);
      $('op-refresh-time').textContent = 'Last refreshed ' + new Intl.DateTimeFormat('en-ZA', {
        timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit', second: '2-digit',
      }).format(new Date()) + ' SAST';
      notice(state, '');
      render(state);
    } catch {
      if (!quiet && active(state) && state.request === request) notice(state, 'Could not load the calendar. Try Refresh or choose another date.');
    }
  }

  function open(scope, headers, back, initialDay) {
    if (!['leader','admin'].includes(scope)) return;
    const endpoint = `/api/${scope}/operations-calendar`;
    view = {scope, headers, back, day: initialDay || today(), endpoint, mode: 'month',
      kind: '', town: '', status: '', person: '', events: [], request: 0};
    show('screenOperationsCalendar');
    window.scrollTo(0, 0);
    load(view);
  }

  const dialog = $('operationsCalendarDialog');
  dialog.addEventListener('close', () => { dialog.replaceChildren(); });
  const close = '<button type="submit" class="btn outline" formmethod="dialog" formnovalidate>Close</button>';
  function showEvent(state, event) {
    dialog.innerHTML = `<div class="op-dialog-heading"><div><p>${escape(labels[event.kind])}</p><h2 id="op-dialog-title">${escape(event.title)}</h2></div></div>
      <dl class="sd-details">${[
        ['Date', long.format(date(event.day))], ['Time (SAST)', event.time], ['Status', labelStatus(event.status)],
        ['Municipality', event.municipality], ['Ward', event.ward], ['Venue', event.venue], ['Councillor', event.councillor],
      ].filter(([, value]) => value).map(([key, value]) => `<div><dt>${key}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
      <div class="sd-actions">${event.meeting_id ? button('edit-meeting', 'Edit meeting', `data-value="${escape(event.id)}"`) : ''}
      <form method="dialog"><button class="btn outline">Close</button></form></div>`;
    if (!dialog.open) dialog.showModal();
  }

  function meetingForm(state, meeting) {
    const data = meeting || {day: state.day, title: '', time: '', venue: '', municipality: '', status: 'planned'};
    const requestId = crypto.randomUUID();
    dialog.innerHTML = `<form data-meeting="${escape(meeting?.meeting_id)}" data-version="${escape(meeting?.version)}" data-request="${requestId}">
      <h2 id="op-dialog-title">${meeting ? 'Edit meeting' : 'Schedule a meeting'}</h2>
      <div class="field"><label for="op-title">Meeting title</label><input id="op-title" name="title" required maxlength="160" value="${escape(data.title)}"></div>
      <div class="op-filters"><div class="field"><label for="op-meeting-day">Date</label><input id="op-meeting-day" name="day" type="date" required value="${escape(data.day)}"></div>
      <div class="field"><label for="op-meeting-time">Time (SAST)</label><input id="op-meeting-time" name="time" type="time" value="${escape(data.time)}"></div></div>
      <div class="field"><label for="op-venue">Venue</label><input id="op-venue" name="venue" maxlength="160" value="${escape(data.venue)}"></div>
      <div class="op-filters"><div class="field"><label for="op-municipality">Municipality</label>
      <select id="op-municipality" name="municipality">${options([['', 'Constituency-wide'], ['Amahlathi', 'Amahlathi'], ['Raymond Mhlaba', 'Raymond Mhlaba']], data.municipality)}</select></div>
      ${meeting ? `<div class="field"><label for="op-meeting-status">Status</label><select id="op-meeting-status" name="status">
      ${options([['planned', 'Planned'], ['completed', 'Completed'], ['cancelled', 'Cancelled']], data.status)}</select></div>` : ''}</div>
      <p class="op-meeting-error" role="status"></p><div class="sd-actions"><button class="btn primary">Save meeting</button>${close}</div></form>`;
    if (!dialog.open) dialog.showModal();
  }

  dialog.addEventListener('click', (event) => {
    const control = event.target.closest('[data-cal="edit-meeting"]');
    if (control) meetingForm(view, view.events.find((item) => item.id === control.dataset.value));
  });
  dialog.addEventListener('submit', async (event) => {
    const form = event.target, state = view;
    if (!form.dataset.request || event.submitter?.formMethod === 'dialog') return;
    event.preventDefault();
    if (event.submitter) event.submitter.disabled = true;
    const data = Object.fromEntries(new FormData(form)), id = form.dataset.meeting;
    const suffix = id ? `/${encodeURIComponent(id)}` : '';
    const body = id ? {...data, version: Number(form.dataset.version)} : {...data, request_id: form.dataset.request};
    try {
      await api(`/api/admin/operations-calendar/meetings${suffix}`, {
        headers: state.headers(), method: id ? 'PUT' : 'POST', body: JSON.stringify(body),
      });
      state.day = body.day;
      dialog.close();
      await load(state);
      notice(state, 'Meeting saved.');
    } catch (err) {
      form.querySelector('.op-meeting-error').textContent = friendlyErrorMessage(err, 'Could not save the meeting.');
    } finally {
      if (event.submitter) event.submitter.disabled = false;
    }
  });

  root.addEventListener('click', (event) => {
    const control = event.target.closest('[data-cal]');
    if (!control || !view) return;
    const {cal, value} = control.dataset;
    const state = view;
    if (cal === 'event') return showEvent(state, state.events.find((item) => item.id === value));
    if (cal === 'meeting') return meetingForm(state);
    if (cal === 'back') { view = null; return state.back(); }
    if (cal === 'select-day') {
      state.day = value;
      $('op-date').value = value;
      render(state);
      root.querySelector(`[data-cal="select-day"][data-value="${value}"]`)?.focus({preventScroll: true});
      return;
    }
    if (cal === 'mode') state.mode = value;
    if (cal === 'today') state.day = today();
    if (cal === 'next' || cal === 'prev') {
      const dir = cal === 'next' ? 1 : -1;
      const day = date(state.day);
      state.day = state.mode === 'month' ? ymd(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + dir, 1, 12)))
        : shift(state.day, dir * (state.mode === 'week' ? 7 : 1));
    }
    load(state, `[data-cal="${cal}"]${value ? `[data-value="${value}"]` : ''}`);
  });

  root.addEventListener('change', (event) => {
    if (!view) return;
    const id = event.target.id;
    if (id === 'op-date' && event.target.value) {
      view.day = event.target.value;
      load(view, '#op-date');
    }
    if (['op-kind', 'op-town', 'op-status', 'op-person'].includes(id)) {
      view[id.slice(3)] = event.target.value;
      render(view);
    }
  });
  $('leaderNavCalendar').onclick = () => open('leader', leaderHeaders, () => {
    show('screenLeadership');
    leaderDetailBack();
    setLeaderNavCurrent(document.querySelector('[data-leader-jump="leaderDashboardView"]'));
  });
  $('operationsCalendarAdmin').onclick = () => open('admin', adminHeaders, () => show('screenAdmin'));
  document.addEventListener('visibilitychange', () => {
    if (view && !document.hidden && active(view) && !dialog.open) load(view, '', true);
  });
  setInterval(() => {
    if (view && !document.hidden && active(view) && !dialog.open && !$('op-content').contains(document.activeElement))
      load(view, '', true);
  }, 30000);

  window.WardOperationsCalendar = {open};
})();
