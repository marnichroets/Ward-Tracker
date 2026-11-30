
# Ward Tracker

## Service Delivery

Open **Reporting Assistant** from **My weeks**. Choose water or electricity,
review the prefilled municipality and councillor, and describe the fault.
Copy the prepared message or open the authority's contact details to report the
fault yourself. Save the issue as a draft if you still need to report it.

After contacting the authority, sign in and confirm the original reporting
time, channel, and reference. Select **The authority provided no reference
number** when applicable. Optional evidence accepts one JPEG, PNG or WebP
image up to 4 MB. Follow-up notes, scheduling, and resolution stay with the
issue. The original confirmed report stays in the record, and corrections
can be documented through follow-up notes.

Kevin uses the existing leadership sign-in to open **Service Delivery** and **Inventory** without a second access code. To record
independent verification, enter the provider acknowledgement or other
independent source you checked. Use **Eskom escalation queue** for requests
that need intervention. A standard request needs a confirmed, unresolved
Eskom WhatsApp report at least 72 hours old, with an Eskom reference, meter
number, area, ward, municipality, and fault description. Record the external
action in the queue after contacting Eskom. Immediate hazards go directly to
external emergency reporting.

## Constituency calendar

Open **Calendar** in the leadership workspace or **Open constituency calendar**
in coordinator Reports. The constituency calendar is restricted to leadership and coordinators. Use Day, Week, or Month and filter by event type,
municipality, or status. Select an event for its details. Coordinators can
schedule, reschedule, mark complete, or cancel meetings in the calendar.
Activity and service events are derived from their underlying records.
Calendar service events contain operational dates, categories, and status.
The existing canvassing calendar and its Excel download are available in
coordinator Reports.

PHO Overview, the leadership weekly PDF, the leadership and coordinator
workbooks, and Prepare Meeting use aggregate service counts. A confirmed
report is counted by its SAST reporting date, resolutions by their SAST
resolution date, and drafts by when they were captured. The Eskom figures
count requests submitted in the reporting period using their current status.

## Synthetic preview

Run `python devtools/local_server.py` and open
[localhost:8765](http://127.0.0.1:8765). Preview records reset when the server
restarts.

| Role | Local access |
| --- | --- |
| Councillor | Choose **Ayanda Zondi** and use `local-councillor-service-demo` to save or view issues. |
| Leadership / PHO | PIN `2222`; Service Delivery and Inventory open directly. |
| Coordinator | PIN `1111`, then `local-provisioner-service-demo` when issuing an access code. |

```powershell
node devtools/screenshot.mjs service-dashboard-desktop service-escalation-tablet service-meeting-desktop calendar-desktop calendar-phone service-submit-phone service-assistant-phone
```

## Rollout configuration

Configure `SERVICE_DELIVERY_LEADER_CODE_SHA256` and
`SERVICE_DELIVERY_PROVISIONER_CODE_SHA256` with the hex SHA-256 digests of two
separately generated high-entropy codes of at least 24 characters. The
leadership setting enables the issue service. Coordinators issue or rotate
individual councillor codes in **Manage councillor list**. Sessions expire
after eight hours, or earlier if a councillor's code is rotated or their
roster access is archived.

The assistant includes publicly listed provider and municipal office channels.
Constituency-approved directory entries can be configured with
`SERVICE_DELIVERY_CONTACTS_JSON`, an object keyed by the exact authority name,
with a `label` and an `https:`, `tel:`, or `mailto:` URL for each entry. Reticulation
authority stays subject to local confirmation. Provider contact and independent
verification are human steps.

Service issues, escalation requests, and constituency meetings are stored in
separate collections. Existing Eskom requests can remain unlinked to an issue.
Calendar events and reports are generated when requested.
