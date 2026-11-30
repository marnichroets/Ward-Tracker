# Ward Tracker executive demo handover

## Simplified Service Delivery review

The current previews are [Ward Tracker](http://127.0.0.1:8779/) and [PHO](http://127.0.0.1:8779/pho). The main login has no PHO entry. The dedicated route uses the existing secure sign-in and read-only dashboard. Councillors use one list and one form. Kevin's list prioritises Eskom requests and unresolved Eskom issues aged 72 hours or more and has a single status filter. Service Delivery uploads are disabled, and historical files remain stored.

Restart locally with `$env:WARD_TRACKER_LOCAL_PORT='8779'; python -u devtools/local_server.py`. The synthetic coordinator PIN is 1111, Kevin's PIN is 2222, and the synthetic PHO sign-in is `synthetic-viewer` / `synthetic-preview-only`. No production records or deployed configuration were changed.

## Current development handover

Phase 3 continues on `codex/pho-phase2` from `64dcaca`. The workflow matrix, test totals, evidence locations, run instructions and remaining work are in [Phase 3 acceptance](PHASE3_ACCEPTANCE.md). GitHub publication is pending verification that this branch can be published without a Vercel deployment. The entries below describe earlier branches and decisions.

## Historical development

Development branch: `codex/service-delivery`. Starting point: `936c70b`.
There has been no merge or deployment. Development uses synthetic records.

## Completed in code

- Added an owner-scoped equipment register. Councillors can enter or adjust quantities, capture condition and descriptions, request equipment for 2027, and timestamp a confirmation, including a zero inventory. It keeps recent change history.
- Leadership can view equipment totals and holders, add non-roster holders, request reconfirmation, allocate or transfer equipment and download an Excel workbook. Transfers update both holders in a single version-checked document.
- Added a local-demo-only PHO entry point and aggregate drill-down over fictional operations records. Its 18 constituency groupings and 33 municipality labels are demo slots, not an approved constituency map. No voting district data is loaded.
- Removed the electrical hazard checkbox from the assistant and retained emergency instructions. Public reticulation defaults to Amathole District Municipality. A confirmed local operational channel can be recorded in the reporting details.
- Preserved existing calendar, activity, campaigns, and meeting export code. Applied small mobile spacing improvements to service and calendar views.

## Verification and known issues

- JavaScript syntax checks passed for the new inventory and PHO scripts. Python compiled the inventory module and updated router.
- The inherited baseline at `936c70b` had 723 backend passes with five failures and 21 frontend test files passing with three failures. The failures checked superseded candidate wording in report outputs and views. Assertions were updated to follow the existing councillor terminology without weakening numeric or safety checks. All 24 frontend test files then passed. The first full backend run passed 728 tests and exposed one new stale-transfer response failure. The version check was moved before stock validation, and all nine focused accountability and inventory tests passed on rerun. The final full backend run passed 729 tests and 760 subtests. Output is written locally to devtools/artifacts/executive-final-pytest.txt.
- Inventory API tests cover permissions, zero confirmation, transfer conservation, stale retries and Excel reconciliation. The PHO desktop drill-down and councillor phone inventory confirmation passed in Chrome with zero reported overflow and no console errors. Persistence on real MongoDB and the complete browser regression matrix still require verification. The provincial workspace intentionally has no production role or endpoint.
- The historical inventory workbook was not supplied in this task. No quantities from it were imported. The IEC briefing and later results references differ on voting district counts, so the demo does not present an unverified map or district count.

## Remaining requirements

- Editable contact directory, suggested corrections and approval, channel types and last verification.
- Search, filters, reporting/resolution trends and follow-up prioritisation in service oversight.
- Wider mobile review and refined calendar layout. A councillor filter and last successful refresh timestamp are implemented.
- Inventory PDF, optional Prepare Meeting inventory section, broader report/export visual QA, and synthetic inventory fixtures.
- Approved provincial geography, more detailed synthetic drill-down and executive visualisations.
- Full 360/390/430/tablet/desktop screenshot pass and full visual inspection of the exports.

## Run the demo

An updated local preview was started and health-checked on port 8766. From the repository, install the existing requirements, run `python devtools/local_server.py`, and open `http://127.0.0.1:8765`. Restart to reset synthetic data. Choose Ayanda Zondi and use `local-councillor-service-demo` for My Inventory or Service Delivery. Leadership uses PIN `2222` and the code `local-kevin-service-demo`. Coordinator PIN is `1111`. Provincial Head Office appears on the synthetic demo landing screen.

## Local QA artifacts

- Synthetic exports in devtools/artifacts: executive-inventory.xlsx, executive-meeting.pdf and executive-meeting.pptx. The workbook opens with three separate sheets. The meeting files contain eight slides/pages and the PPTX has two editable charts.
- Screenshot scenarios are named pho-executive-desktop and inventory-executive-phone. Run them with WARD_TRACKER_LOCAL_ORIGIN set to http://127.0.0.1:8766 when using the live preview.
- Regenerate exports after signing in. Leadership uses /api/leader/meeting-pack.pdf and /api/leader/meeting-pack.pptx. The service leadership token authorises /api/service-delivery/inventory.xlsx.

## Next implementation step

Exercise the three role flows in Chrome, add synthetic inventory fixtures, and build the approval-backed contact directory. Then deliver and inspect the actual Excel, PDF and PowerPoint samples.

## ChatGPT takeover, stage 1

New isolated branch `dev/executive-takeover` starts at `3777566`. Added authenticated contact suggestions, leadership approval/deactivation, verified timestamp, and matching office contact actions in the reporting assistant. Public built-in channels remain unchanged. Contact corrections are new suggestions; leadership deactivates superseded entries. No real contact details seeded. Added targeted privacy/validation tests. Tests and browser review must be run against this new commit; prior Codex results are not evidence for new changes. Remaining: full mobile and export QA, inventory PDF/meeting integration, PHO mapping, service overview filters, further workflow polish.

### Stage 2: Inventory PDF

Added leadership-only PDF inventory export from the same records as Excel, plus phone quantity-control refinements. The standalone renderer produced a one-page synthetic A4 sample that was visually inspected and text-checked. Endpoint tests added; full integration QA pending. Optional meeting inventory slide remains open.

### Scope decision — 30 November 2026

Owner explicitly requires Prepare Meeting to remain strictly focused on activities, participation, activity performance and upcoming activities. No automatic inventory or service-delivery/Eskom sections. Inventory has its own Excel/PDF reports; service delivery remains visible in its own oversight screens and existing separate report outputs. Preserve user-selected PDF attachments and slide ordering. Removed service aggregate injection from the meeting API and its two presentation renderers, updated the regression assertions to reflect the new scope, and registered the two new browser scenarios in the strict screen checker. No production change.

### Stage 3: Reporting usability and regression corrections

Contact information appears before fault details; known ward/municipality collapse into a changeable location summary; direct Eskom WhatsApp link and brief safety notice; approved-contact sign-in can resume the unsaved draft. No automatic external reporting. Added combined status, service, municipality, councillor and search filters, plus due follow-up indicator. Corrected legacy meeting assertion and Chrome startup to use a dynamic DevTools port. Added browser scenarios for reporting assistant and leadership overview. Tests must pass before rollout; PHO redesign and full visual review remain open.

### Stage 4: Provincial executive demo

Reopened Eastern_Cape_DA_2026_Constituency_Mapping_RESEARCH.xlsx. Its VD Allocation sheet contains 4,979 unique VDs, 33 unique municipalities and 18 constituency groups; original IEC audit and PHO approval are outstanding. Embedded only aggregate geographic counts, no election results or real staff/activity data. Replaced placeholder meters with a native SVG stacked trend, category mix, consistent KPI calculations, period and geographic filters and drill-down. Added reconciliation tests and phone browser scenario. Applied Apple-design guidance (direct response, visual hierarchy, reduced motion); no new library or paid API. This remains an isolated synthetic demonstration and is not an approved provincial deployment. Full visual and integration QA remains required.

Synthetic participation now deliberately varies between groups and periods so the comparison demonstrates useful reporting follow-up. Phone chart has its own compact SVG dimensions. Neither change uses real performance records.

### Stage 5: Workspace navigation and shared visual polish

Separated councillor Service Delivery, Calendar and My Inventory into independent full-width touch destinations. Added a direct leadership Inventory tab with the existing authenticated service workspace; no new access rights. Applied restrained typography, 44px minimum control heights and consistent form label treatment, retained DA logo and existing activity flow. Added 430px phone home and leadership inventory navigation browser scenarios. All changes remain on the isolated development branch; no deployment. Full QA still required.

### Stage 6: Simplicity and reliability review

Refined the reporting entry and draft layout, removed redundant calendar shortcut and generic back action from the assistant, clarified role-specific sign-in and cancellation, and kept form elements in place during routing changes. Added preservation checks and improved Chrome runner diagnostics. PHO comparison uses neutral alphabetical order and clearly simulated weeks. No new feature or hosting deployment. Final screenshot inspection and a complete browser pass are still required before release.

### Stage 7: Portable preview packaging

Added a Windows x64 packaging workflow for the existing synthetic local server, official Python embed runtime and pinned application requirements. The workflow verifies the portable runtime responds on loopback with synthetic configuration before publishing its artifact. No production deployment, remote database or hosting service is used. This is a portable alternative to online hosting, which remains blocked by unverified billing allowances. Package build and runtime verification pending CI completion.

### Temporary browser acceptance

Bounded test-only session on public repository's standard GitHub-hosted runner using Cloudflare Quick Tunnel (free temporary development preview). No production secrets are passed to the synthetic server, no real records, no persistent hosting. The session ends after twelve minutes. Do not enter real personal information or send external fault reports in the demo. Added browser activation guard to draft unload warning to avoid calling a browser confirmation when user interaction has not occurred; real user draft protection remains.

### Leadership single sign-in and calendar visibility

The existing verified leadership JWT now authorizes the service and inventory API directly. No separate leadership prompt or workspace lock is shown. Existing service tokens remain compatible; individual councillor codes and role-based checks remain in place. Constituency calendar access is restricted on the server as well as in the interface. Added tests for direct leadership access, invalid tokens, and councillor calendar denial. No existing data or PIN changes.
