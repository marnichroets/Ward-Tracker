# Ward Tracker executive demo handover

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
- The inherited baseline at `936c70b` had 723 backend passes with five failures and 21 frontend test files passing with three failures. The failures checked superseded candidate wording in report outputs and views. Assertions were updated to follow the existing councillor terminology without weakening numeric or safety checks. Two previously failing frontend files then passed. The dashboard test exposed further stale assertions. Run the full suites and check the most recent output before treating them as green.
- Inventory and PHO browser flows, persistence and transfer behaviour still require end-to-end verification. The provincial workspace intentionally has no production role or endpoint.
- The historical inventory workbook was not supplied in this task. No quantities from it were imported. The IEC briefing and later results references differ on voting district counts, so the demo does not present an unverified map or district count.

## Remaining requirements

- Editable contact directory, suggested corrections and approval, channel types and last verification.
- Search, filters, reporting/resolution trends and follow-up prioritisation in service oversight.
- Calendar councillor filter, refresh timestamp, wider mobile review and refined calendar layout.
- Inventory PDF, optional Prepare Meeting inventory section, broader report/export visual QA, and synthetic inventory fixtures.
- Approved provincial geography, more detailed synthetic drill-down and executive visualisations.
- Full 360/390/430/tablet/desktop screenshot pass and sample Excel, PDF and PowerPoint exports from the revised demo.

## Run the demo

From the repository, install the existing requirements, run `python devtools/local_server.py`, and open `http://127.0.0.1:8765`. Restart to reset synthetic data. Choose Ayanda Zondi and use `local-councillor-service-demo` for My Inventory or Service Delivery. Leadership uses PIN `2222` and the code `local-kevin-service-demo`. Coordinator PIN is `1111`. Provincial Head Office appears on the synthetic demo landing screen.

## Next implementation step

Add automated inventory tests for permission boundaries, zero confirmation, stale-version retries, transfer conservation and Excel reconciliation. Exercise the three role flows in Chrome, then build the approval-backed contact directory.
