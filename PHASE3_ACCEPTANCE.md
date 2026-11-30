# Phase 3 acceptance

Tested from `64dcaca` using the local synthetic preview with 28 councillors, 483 activities and four campaigns before browser writes. Chrome emulated 1440 px desktop, 768 px tablet and 390 px phone viewports. The in-memory store resets on restart.

PASS means the stated behaviour was observed at the level identified in the evidence column. BLOCKED means the requested end-to-end evidence is incomplete. FAIL means the existing browser product did not offer the requested workflow.

| Workflow | Status | Evidence |
|---|---|---|
| Councillor selection and activity submission | PASS | Chrome selected a synthetic councillor by name and saved a planned activity. The confirmation and next-week list reflected the saved date and record. |
| Campaign creation and activity assignment | PASS | Chrome submitted a new campaign with two planned activities, added an activity from the campaign detail and verified it appeared under that campaign. |
| Coordinator activity review | PASS | Read-only activity and campaign views opened. Approval writes are outside the approved coordinator workflow. |
| Official Capture and manual Campaign Manager transfer | PASS | Both panels remain hidden as requested. Commit `8d6085e` and [the Stage 4 handover](STAGE4_REVIEW_HANDOVER.md) record the move to read-only coordinator views and date-based reporting. Legacy backend compatibility tests passed. |
| Weekly reporting and archive behaviour | PASS | Weekly Reports opened on mobile and exports reconciled. Archive retention and rejection of archived campaign edits passed in backend tests. Browser archive mutation was not exercised. |
| Offline submission, reconnect and synchronisation | PASS | Chrome queued one submission offline, reconnected, emptied the queue and displayed server confirmation. Duplicate handling passed in automated tests. |
| Constituency calendar | PASS | Month, week, day, filtering and event details worked in Chrome. A created meeting appeared immediately and moved to the edited date. |
| Bulk water reporting | PASS | Chrome prepared a report, saved it as a draft, confirmed external reporting separately and recorded that no reference was provided. |
| Reticulation and municipal electricity reporting | PASS | Chrome required reticulation authority selection, confirmed external reporting for both supplies and verified no escalation action appeared. |
| Eskom WhatsApp, 72-hour boundary and duplicates | PASS | Chrome verified the approved link, the waiting state at 71 hours, and successful escalation at 73 hours. API tests cover the exact boundary. Concurrent requests tied to two reports with the same reference created one escalation in MongoDB. |
| Immediate electrical safety guidance | PASS | Chrome verified the instruction to keep clear and report immediately from the electricity assistant. Backend tests reject hazards from the standard queue. External contact was excluded. |
| Follow-up and resolution | PASS | Chrome scheduled a water follow-up, then confirmed restoration and removed follow-up controls. |
| Kevin's register and dashboard | PASS | Chrome displayed separate general oversight and escalation queue, opened escalation details, exposed the copyable summary and saved Actioned on tablet. Dashboard opened on desktop and phone. |
| Inventory edit, save and duplicate write prevention | PASS | Chrome double-submitted on mobile, received a save confirmation and observed one write. Reopened the saved inventory after a server fetch and checked its quantity. Version-conflict protection passed in backend tests. |
| Inventory create and persistence after hard reload | PASS | Mobile Chrome created a holder, allocated three items, hard-reloaded and retrieved the saved quantity. |
| Isolated MongoDB persistence and concurrency | PASS | MongoDB 8.0.16 on loopback. Both escalation and inventory survived a daemon restart. Two same-version inventory allocations produced one write and one conflict. Eight requests across two Eskom reports sharing a reference produced one row, four successes for the winning report and four conflicts for the other. |
| Individual PHO login, reporting periods and data provenance | PASS | Chrome signed in on mobile, changed the activity period and verified lifetime Service Delivery and Eskom figures stayed fixed. The account view clearly identified local synthetic records. The separate provincial demo rendered on desktop and phone. |
| PHO read-only permissions, expiry and revocation | PASS | Backend rejected protected actions, expired tokens, disabled accounts and rotated tokens. Session expiry and revocation were verified at the API. |
| Excel, PDF, SmartSheet and meeting pack | PASS | Actual downloads opened and reconciled. PDF samples rendered and were inspected. PowerPoint contents were parsed and compared with the accompanying PDF. |
| Desktop and mobile acceptance | BLOCKED | 30 distinct Chrome scenarios passed with no reported horizontal overflow or console errors. Physical-device and screen-reader checks remain. |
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
- A duplicate Eskom reference linked to a different report now returns a conflict. Repeated requests for the same report return the saved escalation. Electricity guidance now directs immediate hazards to the responsible provider or emergency services without delay.
- Backend regression suite **744 passed, 760 subtests passed**. Two FastAPI startup API deprecation warnings. Frontend **30 test files passed**.

## Reproduce

From the repository root, run `python devtools/local_server.py`. The preview binds to `http://127.0.0.1:8765` with a synthetic store. Test PINs are 1111 for coordinator and 2222 for leadership. The PHO synthetic viewer is `synthetic-viewer` with password `synthetic-preview-only`.

Run `node devtools/screenshot.mjs pho-account-phone service-submit-phone inventory-executive-phone calendar-phone service-escalation-tablet`. Set `WARD_TRACKER_LOCAL_ORIGIN` if the preview uses a different port. The scenario output and PNG evidence identify the observed behaviour. Local evidence is under `devtools/artifacts` and `devtools/screenshots`.

MongoDB evidence is in `devtools/artifacts/phase3-mongo-result.txt`. A test-only wrapper supplied a non-TLS Motor connection to the loopback daemon. Normal app startup expects TLS, so this verifies database behaviour with the real application routes and indexes but does not verify production TLS or replica-set failover.

## Safe GitHub publication

Confirm the Vercel project root, its production branch and the GitHub deployment integrations before updating any remote ref. Vercel supports using `git.deploymentEnabled` in the project's effective `vercel.json` to set the exact review branch to `false`. Confirm there is no enabled overlapping pattern and no other deployment hook for that ref. Then push only `HEAD:refs/heads/codex/pho-phase2`, verify the remote SHA and confirm the deployment list has no new build. A Git dry-run checks the ref update only. It does not run remote hooks.

The connection exposed the matching project but did not return the effective Git deployment settings. No deployment configuration was changed. The branch remains local pending an independently verified deployment exclusion.
