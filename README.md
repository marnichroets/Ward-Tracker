
# Ward-Tracker

## Service Delivery

From **My weeks**, councillors can open the **Reporting assistant**. It explains
where to report water and electricity faults. Municipal and water guidance is
available without signing in or creating a record. For reticulation, the
assistant asks the councillor to confirm the responsible authority or official.

Councillors report Eskom faults through Eskom’s WhatsApp chatbot on
**0860 037 566**. For a fault that is still unresolved 72 hours after the
original report, they can sign in and submit an escalation request to Kevin.
The assistant directs immediate electrical hazards to external emergency
reporting. The app records Eskom escalation requests and their status. All
provider contact is carried out by a person.

Kevin opens **Service Delivery** in the leadership navigation to view the
Eskom register, copy a summary, and mark a request as new, actioned or resolved.
Outstanding includes new and actioned requests that are still unresolved.
Weekly reports and Prepare Meeting include only aggregate Eskom request
counts for the selected period. Meter numbers and other request details stay
in authorised views.

### Synthetic preview

Run `python devtools/local_server.py` and open
[localhost:8765](http://127.0.0.1:8765). Preview records are synthetic and reset
when the server restarts.

| Role | Local access |
| --- | --- |
| Councillor | Select **Ayanda Zondi**. Use `local-councillor-service-demo` for Eskom requests. |
| Leadership | PIN `2222`, then `local-kevin-service-demo` in Service Delivery. |
| Coordinator | PIN `1111`, then `local-provisioner-service-demo` to issue councillor codes. |

Use these browser checks against the running synthetic preview.

```powershell
node devtools/screenshot.mjs service-dashboard-desktop service-escalation-tablet service-meeting-desktop service-submit-phone service-assistant-phone
```

### Rollout configuration

For an approved rollout, configure `SERVICE_DELIVERY_LEADER_CODE_SHA256` and
`SERVICE_DELIVERY_PROVISIONER_CODE_SHA256` with the hex SHA-256 digests of two
separately generated high-entropy codes of at least 24 characters. Configure
the leadership setting to enable the Eskom register. Coordinators issue and
rotate individual councillor access codes in **Manage councillor list** using
the provisioning code. Escalation sessions expire after eight hours. Rotating a
councillor code or archiving a councillor ends their existing access.

Eskom requests use the dedicated `eskom_escalation_requests` collection. This
feature requires no data migration.
