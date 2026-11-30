# Phase 3 acceptance

Tested from `64dcaca` using the local synthetic preview with 28 councillors, 483 activities and four campaigns before browser writes. Chrome emulated 1440 px desktop, 768 px tablet and 390 px phone viewports. The in-memory store resets on restart.

PASS means the stated behaviour was observed at the level identified in the evidence column. BLOCKED means the requested end-to-end evidence is incomplete. FAIL means the existing browser product did not offer the requested workflow.

| Workflow | Status | Evidence |
|---|---|---|
| Councillor selection and activity submission | PASS | Chrome selected a synthetic councillor by name and saved a planned activity. The confirmation and next-week list reflected the saved date and record. |
| Campaign creation and activity assignment | BLOCKED | Chrome opened the assigned campaign activity form and coordinator campaign listing. Create and assign mutations have automated coverage. The full browser write path was not exercised. |
| Activity review and approval | BLOCKED | Coordinator activity list opened on desktop and phone. A review and approval mutation was not demonstrated in Chrome. |
| Official Capture and manual Campaign Manager transfer | FAIL | The coordinator interface deliberately hides both panels. Existing frontend tests enforce that prior decision. Backend capture coverage passed. |
| Weekly reporting and archive behaviour | PASS | Weekly Reports opened on mobile and exports reconciled. Archive retention and rejection of archived campaign edits passed in backend tests. Browser archive mutation was not exercised. |
| Offline submission, reconnect and synchronisation | PASS | Chrome queued one submission offline, reconnected, emptied the queue and displayed server confirmation. Duplicate handling passed in automated tests. |
| Constituency calendar | PASS | Month, week, day, filtering and event details worked in Chrome. A created meeting appeared immediately and moved to the edited date. |
| Bulk water reporting | PASS | Chrome prepared a report, saved it as a draft, confirmed external reporting separately and recorded that no reference was provided. |
| Reticulation and municipal electricity guidance | PASS | Reticulation confirmation validation passed in API tests. Chrome checked municipal routing, supplier selection and preservation of previously entered detail. Full reticulation submission and municipal electricity submission were not independently exercised in Chrome. |
| Eskom WhatsApp, 72-hour boundary and duplicates | PASS | Approved link and supplier guidance passed in frontend tests. The before/exactly-at/after boundary and duplicate references with different request IDs passed in backend tests. A councillor submission from the browser on both sides of the boundary was not exercised. External WhatsApp communication was excluded. |
| Follow-up and resolution | PASS | Chrome scheduled a water follow-up, then confirmed restoration and removed follow-up controls. |
| Kevin's register and dashboard | PASS | Chrome displayed separate general oversight and escalation queue, opened escalation details, exposed the copyable summary and saved Actioned on tablet. Dashboard opened on desktop and phone. |
| Inventory edit, save and duplicate write prevention | PASS | Chrome double-submitted on mobile, received a save confirmation and observed one write. Reopened the saved inventory after a server fetch and checked its quantity. Version-conflict protection passed in backend tests. |
| Inventory create and persistence after hard reload | BLOCKED | Mobile scenario edited an existing item. The separate create and hard-reload sequence was not demonstrated. |
| Individual PHO login, reporting periods and data provenance | PASS | Chrome signed in on mobile, changed the activity period and verified lifetime Service Delivery and Eskom figures stayed fixed. The account view clearly identified local synthetic records. The separate provincial demo rendered on desktop and phone. |
| PHO read-only permissions, expiry and revocation | PASS | Backend rejected protected actions, expired tokens, disabled accounts and rotated tokens. Session expiry and revocation were verified at the API. |
| Excel, PDF, SmartSheet and meeting pack | PASS | Actual downloads opened and reconciled. PDF samples rendered and were inspected. PowerPoint contents were parsed and compared with the accompanying PDF. |
| Desktop and mobile acceptance | BLOCKED | 24 distinct Chrome scenarios produced screenshots with no reported horizontal overflow or console errors. The workflow gaps above, screen-reader and physical-device checks remain. |
| Councillor privacy | PASS | Phase 2 redaction regressions passed. Name-only users require their area label to identify an issue and draft text to finish a report. Both are still visible to someone who selects the same name. No additional redaction was applied. |
| GitHub publication | BLOCKED | Vercel lists a project for this repository. The connector did not expose branch deployment settings. A branch push can trigger a preview deployment, so the branch was held locally. |

## Export results

- Leadership Excel for 30 November through 6 December showed **57** activities across **57** detail rows. The Activity Timing sheet and weekly PDF both reported **7 completed and 50 planned**.
- SmartSheet exports for 23–29 November reconciled with the summary endpoint. CSV had **44** rows. XLSX contained **28 canvassing, 4 public-street and 12 presence** rows in separate sheets.
- Meeting PDF and PowerPoint had **eight** pages or slides. The pack for 23–29 November reported **44 completed activities, 28 canvassing activities, 19 of 28 councillors reporting, and 20 of 35 active wards**. The activity-only content preserves the decision in `HANDOVER.md`.
- The export verifier passed **184 checks across seven period scenarios**, including current, future and empty periods. It compares dashboard totals, Excel cells, weekly PDF tables, PowerPoint text and PDF slides.

## Fixes and regressions

- The synthetic preview now seeds an individual PHO viewer in memory and identifies its PHO dashboard data as synthetic. It uses the real password verification and PHO endpoint.
- The meeting-pack verifier now checks the current “Councillors Reporting” PDF heading. All numerical assertions were retained.
- The Chrome runner now exercises the individual PHO login and water restoration end to end.
- Backend regression suite **743 passed, 760 subtests passed**. Two FastAPI startup API deprecation warnings. Frontend **30 test files passed**.

## Reproduce

From the repository root, run `python devtools/local_server.py`. The preview binds to `http://127.0.0.1:8765` with a synthetic store. Test PINs are 1111 for coordinator and 2222 for leadership. The PHO synthetic viewer is `synthetic-viewer` with password `synthetic-preview-only`.

Run `node devtools/screenshot.mjs pho-account-phone service-submit-phone inventory-executive-phone calendar-phone service-escalation-tablet`. Set `WARD_TRACKER_LOCAL_ORIGIN` if the preview uses a different port. The scenario output and PNG evidence identify the observed behaviour. Local evidence is under `devtools/artifacts` and `devtools/screenshots`.

The next acceptance step is to resolve the conflict between the required Official Capture workflow and the intentionally hidden interface, then finish browser write-path coverage for campaign creation, approval and new inventory. Data persistence across a server restart and real database concurrency require a separate isolated MongoDB instance.
