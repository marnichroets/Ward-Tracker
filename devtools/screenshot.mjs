// Screenshot the LOCAL synthetic environment (devtools/local_server.py) at
// desktop and phone widths, using headless Chrome over the DevTools
// protocol — no npm dependencies (Node >= 22 ships a global WebSocket).
//
//   node devtools/screenshot.mjs [scenario-name ...]
//
// Refuses any origin other than 127.0.0.1, so it can never be pointed at
// production. Output: devtools/screenshots/<scenario>.png (git-ignored).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, mkdtempSync, readdirSync, unlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ORIGIN = process.env.WARD_TRACKER_LOCAL_ORIGIN || 'http://127.0.0.1:8765';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(ORIGIN)) throw new Error('screenshots only run against the local 127.0.0.1 server');
const OUT = join(HERE, 'screenshots');
const AXE_SOURCE = process.env.WARD_TRACKER_AXE_PATH && readFileSync(process.env.WARD_TRACKER_AXE_PATH, 'utf8');
const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => p && existsSync(p));

const DESKTOP = { width: 1440, height: 900, mobile: false, scale: 1 };
const LAPTOP = { width: 1024, height: 768, mobile: false, scale: 1 };
const PHONE = { width: 390, height: 844, mobile: true, scale: 2 };
const SMALL_PHONE = { width: 360, height: 740, mobile: true, scale: 2 };
const LARGE_PHONE = { width: 430, height: 932, mobile: true, scale: 2 };
const TABLET = { width: 768, height: 1024, mobile: true, scale: 1 };

const leaderLogin = `
  const r = await fetch('/api/leader/login', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({pin:'2222'})});
  localStorage.setItem('leaderToken', (await r.json()).token);`;
const adminLogin = `
  const r = await fetch('/api/admin/login', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({pin:'1111'})});
  localStorage.setItem('adminToken', (await r.json()).token);`;

// Signs in as the first synthetic roster candidate through the real UI.
const candidateSignIn = `
  const input = document.getElementById('whoName');
  input.value = 'Ayanda Zondi'; input.dispatchEvent(new Event('input', {bubbles:true}));
  await new Promise(r=>setTimeout(r,400));
  const pick = document.querySelector('.name-suggestion'); if(pick) pick.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
  await new Promise(r=>setTimeout(r,200));
  document.getElementById('whoContinue').click();
  await new Promise(r=>setTimeout(r,1500));`;

const serviceHelpers = `
  const pause = () => new Promise(resolve => setTimeout(resolve, 90));
  const waitFor = async (selector) => {
    for (let i = 0; i < 70; i++) {
      const element = document.querySelector(selector);
      if (element) return element;
      await pause();
    }
    throw new Error('Missing UI: ' + selector + ' / ' + document.querySelector(root + ' h1')?.textContent +
      ' / ' + document.querySelector(root + ' .sd-message, .op-notice')?.textContent);
  };
  const click = async (action, value) => {
    const button = await waitFor(root + ' [data-sd="' + action + '"]' + (value ? '[data-value="' + value + '"]' : ''));
    button.click();
    await pause();
  };
  const expect = async (selector, fragment) => {
    const el = await waitFor(root + ' ' + selector);
    if (!el.textContent.toLowerCase().includes(fragment.toLowerCase())) throw new Error('Expected ' + fragment + ' but saw ' + el.textContent);
  };
  const set = (form, name, value) => { form.elements[name].value = value; };
  const localDateTime = (hours) => new Date(Date.now() + hours * 3600000 + 7200000).toISOString().slice(0, 16);`;
const serviceLeader = `const root = '#leaderServiceView';` + serviceHelpers + `
  document.getElementById('leaderNavService').click();
  await waitFor(root + ' .sd-case-list');
  if(document.querySelector(root+' [data-form="login"]'))throw new Error('Unexpected second leadership login');`;
const serviceCouncillor = candidateSignIn + `const root = '#serviceCouncillorMount';` + serviceHelpers + `
  document.getElementById('serviceCouncillorOpen').click();
  await waitFor(root + ' [data-sd="issue-service"]');`;
const operationsLeader = `const root = '#operationsCalendarMount';` + serviceHelpers + `
  document.getElementById('leaderNavCalendar').click();
  await waitFor('#op-content .op-period');`;
const inventoryCoordinator = `const root = '#coordinatorInventoryMount';` + serviceHelpers + `
  (await waitFor('#screenAdmin.active #coordTabReports')).click();
  document.getElementById('coordinatorInventoryOpen').click();`;

function serviceReportingFlow(service, supply, hours) {
  return serviceCouncillor + `
    await click('issue-service', ${JSON.stringify(service)});
    const draft = await waitFor(root + ' [data-form="issue-draft-form"]');
    if ('${service}' === 'electricity') await expect('.sd-guidance', 'report it straight away');
    set(draft, 'supply', ${JSON.stringify(supply)});
    draft.elements.supply.dispatchEvent(new Event('change', {bubbles:true}));
    if ('${service}' === 'electricity') draft.elements.supplier_confirmed.checked = true;
    if ('${supply}' === 'reticulation') {
      const authority = draft.elements.authority;
      if (authority.value) throw new Error('Reticulation authority was preconfirmed');
      authority.selectedIndex = 1;
      authority.dispatchEvent(new Event('change', {bubbles:true}));
    }
    if ('${supply}' === 'eskom' && !document.querySelector(root + ' a[href="https://wa.me/27860037566"]')) {
      throw new Error('Approved Eskom WhatsApp link missing');
    }
    const area = 'Synthetic Chrome ${supply} ${hours} ' + Date.now();
    set(draft, 'area', area);
    set(draft, 'description', 'Synthetic fault affecting the community hall.');
    draft.requestSubmit();
    const confirm = await waitFor(root + ' [data-form="issue-confirm"]');
    await expect('.sd-badge', 'Not yet reported');
    set(confirm, 'reported', localDateTime(${hours}));
    set(confirm, 'reference', 'Chrome-' + Date.now());
    confirm.requestSubmit();
    await waitFor(root + ' [data-form="issue-followup"]');
    const escalation = document.querySelector(root + ' [data-form="issue-escalate"]');
    if ('${supply}' === 'eskom' && ${hours} < -72) {
      if (!escalation) throw new Error('Eligible Eskom escalation is unavailable');
      set(escalation, 'meter', '12345678901');
      escalation.querySelector('[type="checkbox"]').checked = true;
      escalation.requestSubmit();
      for(let i=0; i<50 && !document.querySelector(root).textContent.includes('Awaiting his review'); i++) await pause();
      if (!document.querySelector(root).textContent.includes('Awaiting his review')) throw new Error('Escalation not saved');
      return {confirmed:true, escalation:'submitted'};
    }
    if (escalation) throw new Error('An ineligible report offered escalation');
    if ('${supply}' === 'eskom' && !document.querySelector(root).textContent.includes('Wait until')) throw new Error('Missing escalation threshold');
    return {confirmed:true, escalation:'unavailable'};`;
}

// Each scenario: viewport, optional login, hash route, then optional
// in-page actions; waitFor is a selector that must exist before capture.
export const SCENARIOS = {
  'pho-login-phone': {vp:PHONE, hash:'#pho', waitFor:'#screenProvincialLogin.active'},
  'candidate-keyboard-desktop': {vp:DESKTOP, hash:'', waitFor:'#whoName',
    keyboard: async cdp => {
      await evaluate(cdp, "document.getElementById('whoName').focus()");
      await cdp.send('Input.insertText', {text:'Ayanda Zondi'});
      await wait(700);
      await pressKey(cdp, 'ArrowDown', 40);
      const active = await evaluate(cdp, "return document.activeElement.getAttribute('aria-activedescendant')");
      if (active !== 'roster-suggestion-0') throw new Error('Keyboard highlight is not announced by the combobox');
      await pressKey(cdp, 'Enter', 13);
      const state = await evaluate(cdp, `return {
        expanded: document.activeElement.getAttribute('aria-expanded'),
        active: document.activeElement.getAttribute('aria-activedescendant'),
        ward: document.getElementById('whoWard').value
      };`);
      if (state.expanded !== 'false' || state.active !== null || !state.ward) throw new Error('Keyboard selection did not populate the ward');
      await pressKey(cdp, 'Tab', 9);
      return {keyboardSelection:true, nextFocus:await evaluate(cdp, 'return document.activeElement.id')};
    } },
  'service-reticulation-phone': {vp:PHONE, hash:'', waitFor:'#whoName', actions:serviceReportingFlow('water','reticulation',-1)},
  'service-municipal-desktop': {vp:DESKTOP, hash:'', waitFor:'#whoName', actions:serviceReportingFlow('electricity','municipal',-1)},
  'service-eskom-wait-phone': {vp:PHONE, hash:'', waitFor:'#whoName', actions:serviceReportingFlow('electricity','eskom',-71)},
  'service-eskom-submit-phone': {vp:PHONE, hash:'', waitFor:'#whoName', actions:serviceReportingFlow('electricity','eskom',-73)},
  'inventory-create-reload-phone': {vp:PHONE, login:adminLogin, hash:'#admin', waitFor:'#coordTabReports',
    actions: inventoryCoordinator + `
      const name = 'Synthetic inventory holder ' + Date.now();
      sessionStorage.setItem('acceptanceHolder', name);
      const create = await waitFor(root + ' [data-form="inventory-holder"]');
      set(create, 'name', name);
      create.requestSubmit();
      for(let i=0; i<50 && !document.querySelector(root + ' .sd-message')?.textContent.includes('Inventory saved'); i++) await pause();
      await expect('.sd-message', 'Inventory saved');
      const allocation = await waitFor(root + ' [data-form="inventory-transfer"]');
      set(allocation, 'destination', [...allocation.elements.destination.options].find(option => option.text === name).value);
      set(allocation, 'quantity', '3');
      sessionStorage.setItem('acceptanceCategory', allocation.elements.category.value);
      allocation.requestSubmit();
      for(let i=0; i<50 && !document.querySelector(root).textContent.includes('3 ' + sessionStorage.getItem('acceptanceCategory')); i++) await pause();
      return {created:true};`,
    afterReload: inventoryCoordinator + `
      await waitFor(root + ' details summary');
      const holder = [...document.querySelectorAll(root + ' details summary')].find(node => node.textContent.includes(sessionStorage.getItem('acceptanceHolder')));
      if (!holder) throw new Error('New holder missing after page reload');
      holder.parentElement.open = true;
      if (!holder.parentElement.querySelector('li')?.textContent.startsWith('3 ' + sessionStorage.getItem('acceptanceCategory'))) throw new Error('Allocation missing after page reload');
      return {created:true, reloaded:true, quantity:3};` },
  'campaign-create-assign-desktop': {vp:DESKTOP, hash:'', waitFor:'#whoName',
    actions: candidateSignIn + `const root = '#screenCampaignDetail';` + serviceHelpers + `
      const byId = id => document.getElementById(id);
      (await waitFor('#startCampaignBtn')).click();
      await waitFor('#cWards input');
      const day = offset => localDateTime(offset * 24).slice(0,10);
      const name = 'Synthetic Chrome campaign ' + Date.now();
      for (const [id, value] of Object.entries({cName:name,cObjective:'Check campaign reporting',cProblem:'Synthetic maintenance issue',cSolution:'Synthetic planned action',cStartDate:day(0),cEndDate:day(6),cPurpose:'tackling_problem',cMessage:'Synthetic campaign message for isolated browser acceptance.'})) byId(id).value=value;
      byId('cTheme').selectedIndex=1;
      document.querySelector('#cWards input').checked=true;
      document.querySelector('[name="cCriticism"][value="no"]').click();
      for (const offset of [0, 2]) {
        byId('cPlanDate').value=day(offset);
        byId('cPlanTime').value='10:00';
        byId('cPlanType').selectedIndex=1;
        byId('cPlanArea').value='Synthetic campaign hall';
        byId('cAddPlan').click();
      }
      if (byId('cCompleteness').textContent !== 'Ready to submit') throw new Error(byId('cCompleteness').textContent);
      byId('cSaveBtn').click();
      await waitFor(root+'.active');
      if (!document.querySelector(root).textContent.includes(name)) throw new Error('Created campaign is missing');
      byId('cdAddActivityBtn').click();
      await waitFor('#screenAdd.active');
      byId('fActivity').value='Telecanvassing';
      byId('fStartTime').value='15:30';
      byId('fEndTime').value='16:30';
      byId('fVenue').value='Synthetic assignment hall';
      byId('saveBtn').click();
      for(let i=0; i<60 && !document.querySelector(root+'.active')?.textContent.includes('Synthetic assignment hall'); i++) await pause();
      if (!document.querySelector(root+'.active')?.textContent.includes('Synthetic assignment hall')) throw new Error('Assigned activity missing: '+byId('addStatus').textContent);
      return {campaignCreated:true, activityAssigned:true};` },
  'pho-account-phone': { vp: PHONE, hash: '#pho', waitFor: '#screenProvincialLogin.active',
    actions: `const root = '#screenProvincialDashboard';` + serviceHelpers + `
      document.getElementById('phoUsername').value = 'synthetic-viewer';
      document.getElementById('phoPassword').value = 'synthetic-preview-only';
      document.querySelector('#phoLoginForm button').click();
      const period = await waitFor('#phoPeriod');
      if (document.activeElement.id !== 'phoDashboardTitle') throw new Error('PHO sign-in did not move keyboard focus to the dashboard');
      await expect('.pho-live-toolbar', 'Synthetic constituency records');
      const labels = [...document.querySelectorAll('.pho-live-counts')].map(node => node.textContent);
      period.focus();
      period.value = 'all';
      period.dispatchEvent(new Event('change', {bubbles:true}));
      await waitFor('#phoLiveContent:not([aria-busy]) #phoPeriod');
      if (document.getElementById('phoPeriod').value !== 'all') throw new Error('Period did not update');
      if (document.activeElement.id !== 'phoPeriod') throw new Error('PHO period change lost keyboard focus');
      const unchanged = [...document.querySelectorAll('.pho-live-counts')].every((node, index) => node.textContent === labels[index]);
      if (!unchanged || !document.querySelector(root).textContent.includes('Lifetime totals')) throw new Error('Lifetime totals changed with the activity period');
      return {individualLogin:true, syntheticLabel:true, activityPeriod:'all', lifetimeTotals:true};` },
  'pho-executive-desktop': { vp: DESKTOP, hash: '', waitFor: '#openProvincialDemo:not([hidden])',
    actions: `
      document.getElementById('openProvincialDemo').click();
      const select=document.getElementById('pho-region');
      select.value='1';
      select.dispatchEvent(new Event('change',{bubbles:true}));
      if(document.getElementById('pho-town').options.length!==6) throw new Error('Provincial drill-down failed');
      return {drilldown:true, geography:'Alfred Nzo'};` },
  'pho-executive-phone': { vp: PHONE, hash: '', waitFor: '#openProvincialDemo:not([hidden])',
    actions: `document.getElementById('openProvincialDemo').click();
      if(!document.querySelector('.pho-chart'))throw new Error('Missing provincial chart');
      const select=document.getElementById('pho-period');select.value='8';
      select.dispatchEvent(new Event('change',{bubbles:true}));
      if(document.querySelectorAll('.pho-data tbody tr').length!==8)throw new Error('Period filtering failed');
      return {chart:true,period:8};` },
  'inventory-executive-phone': { vp: PHONE, login: adminLogin, hash: '#admin', waitFor: '#coordTabReports',
    actions: `const root = '#coordinatorInventoryMount';` + serviceHelpers + `
      document.getElementById('coordTabReports').click();
      document.getElementById('coordinatorInventoryOpen').click();
      const edit=await waitFor(root+' [data-sd="inventory-edit"]');
      edit.closest('details').open=true;
      edit.click();
      const form=await waitFor(root+' [data-form="inventory-save"]');
      // The edit click is handled by an async delegated action. Let its busy
      // guard release before submitting the newly rendered form.
      await pause();
      let writes=0;
      const originalFetch=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        if(String(url).includes('/inventory/holders/') && options?.method==='PUT') writes++;
        return originalFetch(url,options);
      };
      const expected=Number(form.querySelector('[name="quantity"]').value)+1;
      form.querySelector('[data-sd=inventory-plus]').click();
      form.requestSubmit();
      form.requestSubmit();
      for(let i=0;i<60&&!document.querySelector(root+' .sd-message')?.textContent.includes('Inventory saved');i++)await pause();
      await expect('.sd-message','Inventory saved');
      if(writes!==1) throw new Error('Expected one inventory write; saw '+writes);
      const refreshed=await waitFor(root+' [data-sd="inventory-edit"]');
      refreshed.closest('details').open=true;
      refreshed.click();
      const savedForm=await waitFor(root+' [data-form="inventory-save"]');
      if(Number(savedForm.querySelector('[name="quantity"]').value)!==expected) throw new Error('Saved quantity was not retained');
      return {saved:true,writes,quantity:expected};` },
  'service-dashboard-desktop': { vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: serviceLeader + `
      const count = document.querySelectorAll(root + ' .sd-row').length;
      if (count < 1) throw new Error('Missing seeded reports');
      await expect('.sd-reports-focus', 'All reports');
      await expect('.sd-eskom-focus', 'awaiting your action');
      if(document.querySelector(root+' [data-sd="inventory"], '+root+' [data-sd="issue-contacts"]')) throw new Error('Unrelated navigation visible');
      if(document.querySelectorAll(root+' [data-sd="eskom-register"]').length!==1)throw new Error('Duplicate escalation shortcuts');
      return {count, separateEscalationQueue: !!document.querySelector(root + ' [data-sd="eskom-register"]')};` },
  'service-escalation-tablet': { vp: TABLET, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: serviceLeader + `
      await click('eskom-register');
      await click('filter', 'new');
      (await waitFor(root + ' .sd-row')).click();
      const summary = await waitFor(root + ' .sd-copy');
      if (!summary.value.includes('DEMO-REF-') || !summary.value.includes('Customer meter number')) throw new Error('Incomplete summary');
      const form = await waitFor(root + ' [data-form="status"]');
      form.elements.status.value = 'actioned';
      const previousConfirm = window.confirm;
      window.confirm = () => true;
      form.requestSubmit();
      window.confirm = previousConfirm;
      for (let i = 0; i < 50 && document.querySelector(root + ' .sd-badge')?.textContent !== 'Escalated · still open'; i++) await pause();
      await expect('.sd-badge', 'Escalated · still open');
      await expect('.sd-details', 'Actioned externally');
      return {summaryReady: true, updatedStatus: 'actioned'};` },
  'service-meeting-desktop': { vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: `const root = '#leaderMeetingView';` + serviceHelpers + `
      document.getElementById('leaderNavMeeting').click();
      await waitFor('#meetingPreview .mp-slide');
      const slides = document.querySelectorAll('#meetingPreview .mp-slide').length;
      if(slides!==8 || document.querySelector('#meetingPreview .sd-meeting-summary')) throw new Error('Prepare Meeting must remain activity-only');
      return {activityOnly:true,slides};` },
  'service-submit-phone': { vp: PHONE, hash: '', waitFor: '#whoName',
    actions: serviceCouncillor + `
      await click('issue-service', 'water');
      const draft = await waitFor(root + ' [data-form="issue-draft-form"]');
      if (!draft.elements.municipality.value) throw new Error('Roster municipality was not prefilled');
      draft.elements.supply.value = 'bulk';
      draft.elements.supply.dispatchEvent(new Event('change', {bubbles:true}));
      const prepared = await waitFor(root + ' [data-form="issue-draft-form"]');
      set(prepared, 'area', 'Synthetic mobile water issue');
      set(prepared, 'description', 'Water supply interruption at the synthetic community hall.');
      await click('issue-copy-draft');
      await expect('.sd-message', 'message');
      if (document.querySelector(root + ' [data-form="issue-confirm"]')) throw new Error('Copy marked an issue reported');
      prepared.requestSubmit();
      const external = await waitFor(root + ' [data-form="issue-confirm"]');
      await expect('.sd-badge', 'Not yet reported');
      set(external, 'reported', localDateTime(-1));
      external.elements.no_reference.checked = true;
      external.requestSubmit();
      await waitFor(root + ' [data-form="issue-followup"]');
      await expect('.sd-badge', 'Outstanding');
      await expect('.sd-details', 'No reference provided');
      const follow = await waitFor(root + ' details [data-form="issue-followup"]');
      follow.closest('details').open = true;
      set(follow, 'note', 'Check with the authority tomorrow.');
      set(follow, 'next', localDateTime(24));
      follow.requestSubmit();
      for (let i = 0; i < 50 && !document.querySelector(root + ' .sd-history')?.textContent.includes('Follow-up scheduled'); i++) await pause();
      await expect('.sd-history', 'Follow-up scheduled');
      const resolution = await waitFor(root + ' [data-form="issue-resolve"]');
      resolution.closest('details').open = true;
      set(resolution, 'source', 'Authority confirmed restoration');
      resolution.requestSubmit();
      for (let i = 0; i < 50 && document.querySelector(root + ' .sd-badge')?.textContent !== 'Resolved'; i++) await pause();
      await expect('.sd-badge', 'Resolved');
      if (document.querySelector(root + ' [data-form="issue-followup"]')) throw new Error('Resolved fault still offers follow-up');
      return {rosterPrefill: true, copyAndDraftDidNotConfirm: true, externalConfirmation: true, noReferenceRecorded: true, followUpScheduled: true, resolved: true};` },
  'calendar-desktop': { vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: operationsLeader + `
      const tiles = document.querySelectorAll('.op-cell').length;
      const count = document.querySelector('.op-period span').textContent;
      if (tiles < 28 || count === '0 events') throw new Error('Calendar did not load operational records');
      return {tiles, count};` },
  'calendar-phone': { vp: PHONE, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: operationsLeader + `
      (await waitFor('[data-cal="mode"][data-value="day"]')).click();
      await waitFor('#op-content .op-agenda');
      (await waitFor('[data-cal="mode"][data-value="week"]')).click();
      await waitFor('#op-content .op-agenda');
      const filter = document.getElementById('op-kind');
      filter.value = 'meeting';
      filter.dispatchEvent(new Event('change', {bubbles:true}));
      const event = await waitFor('#op-content .op-meeting');
      event.click();
      await waitFor('#operationsCalendarDialog[open]');
      if (!document.getElementById('op-dialog-title').textContent.includes('meeting') &&
          !document.getElementById('op-dialog-title').textContent.includes('briefing')) throw new Error('Wrong event details');
      return {dayView: true, weekView: true, filteredMeetings: true, eventDetail: true};` },
  'calendar-meeting-desktop': { vp: DESKTOP, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active #coordinatorActivitySummary',
    actions: `const root = '#operationsCalendarMount';` + serviceHelpers + `
      document.querySelector('[data-coord-tab="reports"]').click();
      document.getElementById('operationsCalendarAdmin').click();
      await waitFor('#op-content .op-period');
      const currentDay = document.getElementById('op-date').value;
      (await waitFor('[data-cal="meeting"]')).click();
      const form = await waitFor('#operationsCalendarDialog form[data-request]');
      set(form, 'title', 'Synthetic browser coordination meeting');
      set(form, 'time', '10:15');
      form.requestSubmit();
      for (let i = 0; i < 50 && !rootElement().textContent.includes('Meeting saved.'); i++) await pause();
      (await waitFor('[data-cal="mode"][data-value="day"]')).click();
      const findMeeting = () => Array.from(document.querySelectorAll('.op-meeting')).find(item => item.textContent.includes('Synthetic browser coordination meeting'));
      function rootElement(){ return document.querySelector(root); }
      for (let i = 0; i < 60 && !findMeeting(); i++) await pause();
      if (!findMeeting()) throw new Error('Created meeting did not appear');
      findMeeting().click();
      (await waitFor('[data-cal="edit-meeting"]')).click();
      const edit = await waitFor('#operationsCalendarDialog form[data-request]');
      const shifted = new Date(currentDay + 'T12:00:00Z');
      shifted.setUTCDate(shifted.getUTCDate() + 1);
      const newDay = shifted.toISOString().slice(0, 10);
      set(edit, 'day', newDay);
      edit.requestSubmit();
      for (let i = 0; i < 60 && (document.getElementById('op-date').value !== newDay || !findMeeting()); i++) await pause();
      if (document.getElementById('op-date').value !== newDay || !findMeeting()) throw new Error('Edited meeting did not move');
      return {meetingCreated: true, rescheduledInCalendar: true};` },
  'service-assistant-phone': { vp: PHONE, hash: '', waitFor: '#whoName',
    actions: serviceCouncillor + `
      await click('issue-service', 'electricity');
      const form = await waitFor(root + ' [data-form="issue-draft-form"]');
      await expect('.sd-guidance','electricity bill');
      if(document.querySelector(root+' .sd-guidance a[href]'))throw new Error('Unexpected contact details for unknown supplier');
      form.elements.area.value='Synthetic test location';
      form.elements.description.value='Synthetic test description';
      form.elements.supply.value = 'municipal';
      form.elements.supply.dispatchEvent(new Event('change', {bubbles:true}));
      if(form!==document.querySelector(root+' [data-form="issue-draft-form"]')||form.elements.area.value!=='Synthetic test location'||form.elements.description.value!=='Synthetic test description')throw new Error('Supply change lost form or typed details');
      await expect('.sd-guidance', 'municipal electricity');
      const municipal = await waitFor(root + ' [name="municipality"]');
      const authority = await waitFor(root + ' [name="authority"]');
      if (!municipal.value || !authority.value.includes(municipal.value)) throw new Error('Municipal routing was not populated');
      if(document.querySelector(root+' [name="hazard"], '+root+' .sd-danger-note'))throw new Error('Ordinary power outage must not show an electrical hazard prompt');
      if(document.querySelector(root+' .sd-guidance a[href]'))throw new Error('Unexpected municipal contact details');
      await expect('.sd-safety-note','app does not send it');
      window.scrollTo(0, 0);
      return {municipalGuidance:true,rosterPrefill:true,normalOutageGuidance:true};` },
  'leader-desktop': { vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi' },
  'leader-laptop': { vp: LAPTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi' },
  'leader-phone': { vp: PHONE, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi' },
  'leader-small-phone': { vp: SMALL_PHONE, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi' },
  'leader-12-weeks-desktop': {
    vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: `document.querySelector('[data-leader-weeks="12"]').click();`, settle: 1500,
  },
  'leader-drill-ward-desktop': {
    vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '[data-drill-kind="ward"]',
    actions: `const row=document.querySelector('#leaderWardCoverage [data-drill-kind="ward"]'); if(!row)throw new Error('Missing ward'); row.closest('details').open=true; row.click();`, settle: 600,
  },
  'leader-reports-desktop': {
    vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: `document.getElementById('leaderNavReports').click();`, settle: 500,
  },
  'leader-reports-phone': {
    vp: PHONE, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: `document.getElementById('leaderNavReports').click();`, settle: 500,
  },
  'leader-meeting-desktop': {
    vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: `document.getElementById('leaderNavMeeting').click();
      for(let i=0;i<50 && !document.querySelector('#meetingPreview .mp-slide');i++) await new Promise(r=>setTimeout(r,200));
      return JSON.stringify({dates: document.getElementById('meetingDates').textContent,
        week: document.getElementById('meetingWeek').selectedOptions[0].textContent,
        slides: document.querySelectorAll('#meetingPreview .mp-slide').length});`, settle: 600,
  },
  'leader-meeting-phone': {
    vp: PHONE, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: `document.getElementById('leaderNavMeeting').click();
      for(let i=0;i<50 && !document.querySelector('#meetingPreview .mp-slide');i++) await new Promise(r=>setTimeout(r,200));`, settle: 600,
  },
  'leader-meeting-in-progress-desktop': {
    vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi', fullPage: false,
    actions: `document.getElementById('leaderNavMeeting').click();
      for(let i=0;i<50 && !document.querySelector('#meetingPreview .mp-slide');i++) await new Promise(r=>setTimeout(r,200));
      const sel = document.getElementById('meetingWeek'); sel.value = CURRENT_WEEK_KEY; sel.dispatchEvent(new Event('change'));
      await new Promise(r=>setTimeout(r,1500));
      return JSON.stringify({dates: document.getElementById('meetingDates').textContent, note: document.getElementById('meetingNote').textContent});`, settle: 600,
  },
  'leader-drill-ward-phone': {
    vp: PHONE, login: leaderLogin, hash: '#leader', waitFor: '[data-drill-kind="ward"]',
    actions: `const row=document.querySelector('#leaderWardCoverage [data-drill-kind="ward"]'); if(!row)throw new Error('Missing ward'); row.closest('details').open=true; row.click();`, settle: 600,
  },
  'leader-tooltip-desktop': {
    vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderTrendWeeks [data-tip]', fullPage: false,
    actions: `const el = [...document.querySelectorAll('#leaderTrendWeeks [data-tip]')].at(-2);
      el.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,400)); const b = el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent('pointerover', {bubbles:true, clientX:b.x+b.width/2, clientY:b.y+4}));`, settle: 400,
  },
  // Candidate (Stage 2C): home with one panel per week; every "Add" opens the
  // form already in that week; saves land on that week's list with a
  // confirmation naming the week and day.
  'candidate-home-large-phone': { vp: LARGE_PHONE, hash: '', waitFor: '#whoName', actions: candidateSignIn + `
    if(document.getElementById('serviceCouncillorCalendar'))throw new Error('Councillor calendar visible');
    if(document.getElementById('myInventory'))throw new Error('Councillor inventory visible');
    for(const id of ['serviceCouncillorOpen']){
      const target=document.getElementById(id);
      if(!target || target.getBoundingClientRect().height<44)throw new Error('Missing accessible workspace destination '+id);
    }
    return {workspace:true};`, settle: 500 },
  'leader-inventory-desktop': { vp: DESKTOP, login: leaderLogin, hash: '#leader', waitFor: '#leaderKpis .leader-kpi',
    actions: `const root = '#leaderServiceView';` + serviceHelpers + `
      document.getElementById('leaderNavInventory').click();
      await waitFor(root+' [data-sd="inventory-pdf"]');
      if(document.querySelector(root+' [data-form="login"]'))throw new Error('Unexpected second leadership login');
      await expect('h1','Constituency inventory');
      if(document.querySelector(root+' [data-sd="inventory-edit"], '+root+' [data-form="inventory-transfer"]'))throw new Error('Leadership inventory editing visible');
      document.getElementById('leaderNavService').click();
      await waitFor(root+' .sd-case-list');
      document.getElementById('leaderNavInventory').click();
      await waitFor(root+' [data-sd="inventory-pdf"]');
      return {directInventory:true,authenticatedNavigation:true};` },
  'candidate-home-phone': { vp: PHONE, hash: '', waitFor: '#whoName', actions: candidateSignIn, settle: 1200 },
  'candidate-home-small-phone': { vp: SMALL_PHONE, hash: '', waitFor: '#whoName', fullPage: false, actions: candidateSignIn, settle: 1200 },
  'candidate-home-desktop': { vp: DESKTOP, hash: '', waitFor: '#whoName', actions: candidateSignIn, settle: 1200 },
  'candidate-list-phone': { vp: PHONE, hash: '', waitFor: '#whoName',
    actions: candidateSignIn + `document.getElementById('reviewThisWeekBtn').click(); await new Promise(r=>setTimeout(r,500));`, settle: 500 },
  'candidate-add-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `document.getElementById('addThisWeekBtn').click(); await new Promise(r=>setTimeout(r,600));
      return JSON.stringify({banner: document.getElementById('addWeekBanner').innerText.replace(/\\s+/g,' '), date: fDate.value,
        chips: [...document.querySelectorAll('#fDateChips [data-quick-value]')].map(b=>b.dataset.quickValue), save: saveBtn.textContent});`, settle: 600 },
  'candidate-add-full-phone': { vp: PHONE, hash: '', waitFor: '#whoName',
    actions: candidateSignIn + `document.getElementById('addThisWeekBtn').click(); await new Promise(r=>setTimeout(r,600));`, settle: 600 },
  'candidate-add-next-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `document.getElementById('addNextWeekBtn').click(); await new Promise(r=>setTimeout(r,600));
      return JSON.stringify({banner: document.getElementById('addWeekBanner').innerText.replace(/\\s+/g,' '), date: fDate.value,
        chips: [...document.querySelectorAll('#fDateChips [data-quick-value]')].map(b=>b.dataset.quickValue), save: saveBtn.textContent});`, settle: 600 },
  'candidate-add-desktop': { vp: DESKTOP, hash: '', waitFor: '#whoName',
    actions: candidateSignIn + `document.getElementById('addNextWeekBtn').click(); await new Promise(r=>setTimeout(r,600));`, settle: 600 },
  'candidate-add-filled-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `document.getElementById('addThisWeekBtn').click(); await new Promise(r=>setTimeout(r,600));
      document.querySelector('#fActivityChips [data-quick-value]').click();
      document.querySelectorAll('#fDateChips [data-quick-value]')[5].click();
      const st = document.getElementById('fStartTime'); st.value = '09:00'; st.dispatchEvent(new Event('change', {bubbles:true}));
      const venueChip = document.querySelector('#fVenueChips [data-quick-value]'); if(venueChip) venueChip.click();
      document.getElementById('fVenue').scrollIntoView({block:'center'});`, settle: 600 },
  // A next-week date picked while adding to THIS week: flagged, and Save is
  // refused until the candidate moves it or keeps this week.
  'candidate-week-change-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `document.getElementById('addThisWeekBtn').click(); await new Promise(r=>setTimeout(r,600));
      [...document.querySelectorAll('#fActivityChips [data-quick-value]')].find(b=>b.dataset.quickValue==='Street Meeting').click();
      const st = document.getElementById('fStartTime'); st.value = '10:00'; st.dispatchEvent(new Event('change', {bubbles:true}));
      fVenue.value = 'Taxi rank, Main Road';
      fDate.value = WeekDates.activityDate(NEXT_WEEK_KEY, 'wed'); fDate.dispatchEvent(new Event('change', {bubbles:true}));
      saveBtn.click(); await new Promise(r=>setTimeout(r,500));
      const blocked = {screen: document.querySelector('.screen.active').id, status: addStatus.textContent, warning: fWeekWarningText.textContent};
      document.getElementById('fWeekWarning').scrollIntoView({block:'center'});
      return JSON.stringify(blocked);`, settle: 500 },
  // End-to-end journey: home → "Plan for next week" → quick picks → Save →
  // lands on NEXT week's list with the confirmation, row present on that date.
  'candidate-save-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `
      const beforeNext = document.getElementById('nextWeekCount').textContent;
      document.getElementById('addNextWeekBtn').click(); await new Promise(r=>setTimeout(r,600));
      [...document.querySelectorAll('#fActivityChips [data-quick-value]')].find(b=>b.dataset.quickValue==='Telecanvassing').click();
      document.querySelectorAll('#fDateChips [data-quick-value]')[1].click();
      const picked = fDate.value;
      const st = document.getElementById('fStartTime'); st.value = '15:30'; st.dispatchEvent(new Event('change', {bubbles:true}));
      fVenue.value = 'Community hall, Ward 1'; fVenue.dispatchEvent(new Event('input', {bubbles:true}));
      document.getElementById('saveBtn').click();
      await new Promise(r=>setTimeout(r,2000));
      const saved = document.querySelector('#actList .actrow.justsaved');
      const out = {screen: document.querySelector('.screen.active').id, list: listWeekName.textContent, picked,
        banner: saveFeedback.innerText.replace(/\\s+/g,' '), savedRow: saved ? saved.innerText.replace(/\\s+/g,' ') : null,
        beforeNext, afterNext: document.getElementById('nextWeekCount').textContent,
        homeNextStatus: document.getElementById('nextWeekStatus').textContent};
      return JSON.stringify(out);`, settle: 400 },
  // Offline: the save is queued on the phone, the confirmation says it is
  // waiting to sync; going back online sends it and says so.
  'candidate-offline-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `
      document.getElementById('addThisWeekBtn').click(); await new Promise(r=>setTimeout(r,600));
      [...document.querySelectorAll('#fActivityChips [data-quick-value]')].find(b=>b.dataset.quickValue==='House Meeting').click();
      document.querySelectorAll('#fDateChips [data-quick-value]')[2].click();
      const st = document.getElementById('fStartTime'); st.value = '18:00'; st.dispatchEvent(new Event('change', {bubbles:true}));
      fVenue.value = 'Church hall, Ward 1';
      Object.defineProperty(navigator, 'onLine', {configurable: true, get: () => false});
      document.getElementById('saveBtn').click();
      await new Promise(r=>setTimeout(r,1500));
      const out = {screen: document.querySelector('.screen.active').id, banner: saveFeedback.innerText.replace(/\\s+/g,' '),
        queued: JSON.parse(localStorage.getItem('pendingEntries') || '[]').length, pendingTags: document.querySelectorAll('.pendingtag').length};
      return JSON.stringify(out);`, settle: 400 },
  'candidate-offline-synced-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `
      document.getElementById('addThisWeekBtn').click(); await new Promise(r=>setTimeout(r,600));
      [...document.querySelectorAll('#fActivityChips [data-quick-value]')].find(b=>b.dataset.quickValue==='Street Meeting').click();
      document.querySelectorAll('#fDateChips [data-quick-value]')[0].click();
      const st = document.getElementById('fStartTime'); st.value = '19:00'; st.dispatchEvent(new Event('change', {bubbles:true}));
      fVenue.value = 'Clinic gate, Ward 1';
      Object.defineProperty(navigator, 'onLine', {configurable: true, get: () => false});
      document.getElementById('saveBtn').click(); await new Promise(r=>setTimeout(r,1200));
      const queuedBefore = JSON.parse(localStorage.getItem('pendingEntries') || '[]').length;
      Object.defineProperty(navigator, 'onLine', {configurable: true, get: () => true});
      window.dispatchEvent(new Event('online')); await new Promise(r=>setTimeout(r,2000));
      let syncError = null; const left = JSON.parse(localStorage.getItem('pendingEntries') || '[]');
      if(left.length){ try{ await api('/api/entries', {method:'POST', body: JSON.stringify(left[0].entry)}); }catch(e){ syncError = {status: e.status, detail: e.detail}; } }
      return JSON.stringify({syncError, queuedBefore, queuedAfter: JSON.parse(localStorage.getItem('pendingEntries') || '[]').length,
        status: listStatus.textContent, pendingTags: document.querySelectorAll('.pendingtag').length});`, settle: 400 },
  // An existing record opens in the week it belongs to and saves as an edit.
  'candidate-edit-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `
      document.getElementById('reviewThisWeekBtn').click(); await new Promise(r=>setTimeout(r,500));
      const row = document.querySelector('#actList .actrow'); const id = row.dataset.key; row.click(); await new Promise(r=>setTimeout(r,500));
      const form = {banner: document.getElementById('addWeekBanner').innerText.replace(/\\s+/g,' '), save: saveBtn.textContent, date: fDate.value};
      fEndTime.value = fEndTime.options[fEndTime.selectedIndex + 1] ? fEndTime.options[fEndTime.selectedIndex + 1].value : fEndTime.value;
      saveBtn.click(); await new Promise(r=>setTimeout(r,1500));
      return JSON.stringify(Object.assign(form, {screen: document.querySelector('.screen.active').id, banner2: saveFeedback.innerText.replace(/\\s+/g,' '),
        highlighted: (document.querySelector('.actrow.justsaved')||{}).dataset ? document.querySelector('.actrow.justsaved').dataset.key === id : false}));`, settle: 400 },
  // Campaigns stay reachable from home; a campaign activity form is headed
  // by the campaign (its own date range), not a week.
  'candidate-campaign-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `document.querySelector('#campaignList [data-open-campaign]').click(); await new Promise(r=>setTimeout(r,1000));
      const detail = document.querySelector('.screen.active').id;
      document.getElementById('cdAddActivityBtn').click(); await new Promise(r=>setTimeout(r,600));
      return JSON.stringify({detail, banner: document.getElementById('addWeekBanner').innerText.replace(/\\s+/g,' '), save: saveBtn.textContent,
        warningHidden: fWeekWarning.hidden, hint: fDateWeekHint.textContent});`, settle: 500 },
  // Validation: the error sits right above Save and the field is brought into view.
  'candidate-validation-phone': { vp: PHONE, hash: '', waitFor: '#whoName', fullPage: false,
    actions: candidateSignIn + `document.getElementById('addThisWeekBtn').click(); await new Promise(r=>setTimeout(r,600));
      [...document.querySelectorAll('#fActivityChips [data-quick-value]')].find(b=>b.dataset.quickValue==='Door to Door').click();
      const st = document.getElementById('fStartTime'); st.value = '09:00'; st.dispatchEvent(new Event('change', {bubbles:true}));
      saveBtn.click(); await new Promise(r=>setTimeout(r,800));
      const s = addStatus.getBoundingClientRect(), b = saveBtn.getBoundingClientRect();
      return JSON.stringify({status: addStatus.textContent, invalid: fVenue.getAttribute('aria-invalid'), statusAboveSave: s.bottom <= b.top});`, settle: 500 },
  'landing-phone': { vp: PHONE, hash: '', waitFor: '#whoName' },
  'landing-desktop': { vp: DESKTOP, hash: '', waitFor: '#whoName' },
  // Regression check for the #admin deep link with a saved session: must land
  // on the coordinator workspace, not fall back to the PIN prompt.
  'coordinator-deeplink': {
    vp: DESKTOP, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active, #screenPin.active', fullPage: false,
    actions: `return document.querySelector('.screen.active').id;`,
  },
  'coordinator-desktop': { vp: DESKTOP, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active #coordinatorActivitySummary' },
  'coordinator-phone': { vp: PHONE, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active #coordinatorActivitySummary', segment: 1700 },
  'coordinator-reports-desktop': { vp: DESKTOP, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active #coordinatorActivitySummary',
    actions: `document.querySelector('[data-coord-tab="reports"]').click();`, settle: 500 },
  'coordinator-reports-phone': { vp: PHONE, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active #coordinatorActivitySummary',
    actions: `document.querySelector('[data-coord-tab="reports"]').click();`, settle: 500 },
  'coordinator-campaigns-desktop': { vp: DESKTOP, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active #coordinatorActivitySummary',
    actions: `document.querySelector('[data-coord-tab="campaigns"]').click(); document.getElementById('campaignCaptureToggle').click();`, settle: 1200 },
  // What "Download PDF" (window.print) produces: the weekly submission report only.
  'coordinator-print': { vp: DESKTOP, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active #reportCard .reporthead', media: 'print' },
  'coordinator-data-desktop': { vp: DESKTOP, login: adminLogin, hash: '#admin', waitFor: '#screenAdmin.active #coordinatorActivitySummary',
    actions: `document.querySelector('[data-coord-tab="data"]').click();`, settle: 500 },
};

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function cdpSession(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      data.error ? reject(new Error(data.error.message)) : resolve(data.result);
    } else if (data.method) listeners.forEach((fn) => fn(data));
  };
  return {
    send(method, params = {}) {
      const msgId = ++id;
      ws.send(JSON.stringify({ id: msgId, method, params }));
      return new Promise((resolve, reject) => pending.set(msgId, { resolve, reject }));
    },
    on(fn) { listeners.push(fn); },
    close() { ws.close(); },
  };
}

async function evaluate(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression: `(async()=>{${expression}})()`, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
}

async function pressKey(cdp, key, windowsVirtualKeyCode) {
  const event = {key, code:key, windowsVirtualKeyCode};
  await cdp.send('Input.dispatchKeyEvent', {type:'rawKeyDown', ...event});
  await cdp.send('Input.dispatchKeyEvent', {type:'keyUp', ...event});
}

async function capture(cdp, name, sc, consoleErrors) {
  const { vp } = sc;
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: vp.scale, mobile: vp.mobile });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: vp.mobile });
  await cdp.send('Page.navigate', { url: ORIGIN + '/' });
  await wait(900);
  await evaluate(cdp, `localStorage.clear(); ${sc.login || ''}`);
  await cdp.send('Page.navigate', { url: ORIGIN + '/' + (sc.hash || '') });
  await wait(600);
  await cdp.send('Page.reload', { ignoreCache: true });
  const deadline = Date.now() + 15000;
  while (!(await evaluate(cdp, `return !!document.querySelector(${JSON.stringify(sc.waitFor)})`))) {
    if (Date.now() > deadline) throw new Error(`${name}: timed out waiting for ${sc.waitFor}`);
    await wait(200);
  }
  await wait(500);
  let actionResult;
  if (sc.keyboard) actionResult = await sc.keyboard(cdp);
  if (sc.actions) { actionResult = await evaluate(cdp, sc.actions); await wait(sc.settle || 500); }
  if (sc.afterReload) {
    await cdp.send('Page.reload', {ignoreCache: true});
    await wait(900);
    actionResult = await evaluate(cdp, sc.afterReload);
  }
  await cdp.send('Emulation.setEmulatedMedia', { media: sc.media || '' });
  const overflow = await evaluate(cdp, 'return document.documentElement.scrollWidth - window.innerWidth');
  const activeScreen = await evaluate(cdp, "return document.querySelector('.screen.active')?.id || null");
  let accessibility;
  if (AXE_SOURCE) {
    await cdp.send('Runtime.evaluate', {expression: AXE_SOURCE});
    accessibility = await evaluate(cdp, `
      const options = {runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}};
      const {violations, incomplete} = await axe.run(document, options);
      return {
        violations: violations.map(rule => ({id:rule.id, impact:rule.impact, nodes:rule.nodes.map(node => ({target:node.target, summary:node.failureSummary}))})),
        manualReview: incomplete.map(rule => ({id:rule.id, nodes:rule.nodes.map(node => ({target:node.target, summary:node.failureSummary}))}))
      };`);
  }
  const files = [];
  // Only this scenario's own previous output, inside devtools/screenshots/.
  for (const f of readdirSync(OUT)) {
    if (f === `${name}.png` || (f.startsWith(`${name}-`) && /^\d+\.png$/.test(f.slice(name.length + 1)))) unlinkSync(join(OUT, f));
  }
  if (sc.fullPage === false) {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(shot.data, 'base64'));
    files.push(`${name}.png`);
  } else {
    // Full page, in readable segments (one PNG per segment) rather than one
    // giant image: SEGMENT css px each, captured beyond the viewport.
    const m = await cdp.send('Page.getLayoutMetrics');
    const total = Math.ceil(m.cssContentSize.height);
    const segment = sc.segment || (vp.mobile ? 1700 : 4600);
    for (let y = 0, part = 1; y < total; y += segment, part++) {
      const clip = { x: 0, y, width: vp.width, height: Math.min(segment, total - y), scale: 1 };
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip });
      const file = total > segment ? `${name}-${part}.png` : `${name}.png`;
      writeFileSync(join(OUT, file), Buffer.from(shot.data, 'base64'));
      files.push(file);
    }
  }
  return { name, files, activeScreen, horizontalOverflowPx: overflow, ...(actionResult !== undefined ? { actionResult } : {}), ...(AXE_SOURCE ? {accessibility} : {}), consoleErrors: consoleErrors.splice(0) };
}

async function main() {
  if (!CHROME) throw new Error('Chrome/Edge not found; set CHROME_PATH');
  mkdirSync(OUT, { recursive: true });
  const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SCENARIOS);
  const profile = mkdtempSync(join(tmpdir(), 'wt-shots-'));
  const port = 0;
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : []), '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdio: ['ignore','ignore','pipe'] });
  let chromeDiagnostic='';
  chrome.stderr.on('data',chunk=>{chromeDiagnostic=(chromeDiagnostic+chunk.toString()).slice(-4000);});
  try {
    let page;
    for (let i = 0; i < 200; i++) {
      try {
        const activePort = Number(readFileSync(join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]);
        const targets = await (await fetch(`http://127.0.0.1:${activePort}/json/list`)).json();
        page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) break;
      } catch { /* starting */ }
      if (chrome.exitCode !== null) throw new Error('Chrome exited before DevTools was available: '+chrome.exitCode+' '+chromeDiagnostic);
      await wait(200);
    }
    if (!page) throw new Error('Chrome DevTools page was not available after 40 seconds: '+chromeDiagnostic);
    const cdp = await cdpSession(page.webSocketDebuggerUrl);
    const consoleErrors = [];
    cdp.on((ev) => {
      if (ev.method === 'Runtime.exceptionThrown') consoleErrors.push(ev.params.exceptionDetails.exception?.description || ev.params.exceptionDetails.text);
      if (ev.method === 'Runtime.consoleAPICalled' && ev.params.type === 'error') consoleErrors.push(ev.params.args.map((a) => a.value ?? a.description).join(' '));
      if (ev.method === 'Log.entryAdded' && ev.params.entry.level === 'error') consoleErrors.push(ev.params.entry.text + ' ' + (ev.params.entry.url || ''));
    });
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Log.enable');
    const results = [];
    for (const name of names) {
      if (!SCENARIOS[name]) throw new Error(`unknown scenario ${name}`);
      try { results.push(await capture(cdp, name, SCENARIOS[name], consoleErrors)); }
      catch (e) { results.push({ name, error: e.message, consoleErrors: consoleErrors.splice(0) }); }
    }
    cdp.close();
    console.log(JSON.stringify(results, null, 1));
  } finally {
    chrome.kill();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
