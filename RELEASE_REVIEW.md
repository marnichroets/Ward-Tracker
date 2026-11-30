# Ward Tracker final review

## Local preview

Open [the local synthetic preview](http://127.0.0.1:8773/). The preview uses an in-memory store and resets when the server restarts. Browser requests are restricted to the local origin.

| Role | Synthetic sign-in |
|---|---|
| Councillor | Select Ayanda Zondi by name |
| Coordinator | PIN `1111` |
| Kevin, constituency leadership | PIN `2222` |
| Provincial Head Office | Username `synthetic-viewer`, password `synthetic-preview-only` |

To restart the preview from the repository root in PowerShell, run `$env:WARD_TRACKER_LOCAL_PORT='8773'; python -u devtools/local_server.py`.

## Production comparison

GitHub `main`, the deployment serving `ward-tracker.vercel.app`, and the successful Railway production API deployment all reported `863d5c51585dc8e780b68012f118ae9ae95a9a2f`. The Vercel deployment ID is `dpl_9t9Z4CJ4z9gHKpy2swrKVZ1d2Y2v`. The Railway deployment ID is `1edfcf86-2b64-4568-932b-d49d196c2169`. The older baseline noted in `CLAUDE.md` has been superseded by this read-only verification.

| Area | Difference from production |
|---|---|
| Councillor and Kevin access | Existing roster selection carries into Service Delivery without a second code. Kevin's existing leadership PIN authorises oversight. Name-only data responses are reduced. |
| Service Delivery | Updated reporting guidance, supplier confirmation, draft and external confirmation handling, escalation deduplication, privacy and leadership follow-up. |
| PHO | Individual sign-in, server-enforced aggregate read-only access, expiry and revocation, constituency period controls and labelled lifetime service figures. An operator-only provisioning script is included. No live user was provisioned. |
| Accessibility | Roster combobox semantics and active-option announcement, named control groups, PHO focus retention, hidden tooltip handling and home-screen text contrast. |
| **Adjacent production changes** | The previously accepted inventory quantity-button fix, Johannesburg time fallback in inventory PDF and coordinator roster title formatting are outside the main Service Delivery and PHO feature set. Flagged for owner review. |
| **Operational difference** | Four Service Delivery index creation calls were removed from application startup. Existing indexes are retained. Check index coverage on any fresh database before release and check PHO rate limiting behind the Railway proxy. The current rate limiter is per process. |
| Non-runtime | Handover and QA documents, synthetic preview and browser harness, export verifier and test changes. Ward coverage and meeting-pack test edits reconcile existing wording and controls. |

No coordinator approval workflow, campaign redesign, calendar rewrite, reporting formula change, or deployment wiring change is part of this branch.

## Release steps requiring approval

1. **Publish for review.** In Vercel, confirm the effective project root and exact review branch exclusion using `git.deploymentEnabled` with `codex/pho-phase2: false`. Confirm no matching enabled glob or additional linked project overrides it. On Railway, confirm the production trigger branch and whether opening a PR creates an environment. Inspect GitHub workflows and webhooks. The current tracked workflows do not deploy on a push to this branch. The platform connectors did not confirm effective trigger exclusions. [Vercel branch exclusions](https://vercel.com/docs/project-configuration/git-configuration) · [Railway GitHub triggers](https://docs.railway.com/deployments/github-autodeploys)
2. **After publication approval**, recheck GitHub `main`, verify the clean branch and record the reviewed SHA. Use an explicit branch refspec, `git push origin HEAD:refs/heads/codex/pho-phase2`. Verify the remote SHA and check that neither platform created a build or deployment. If an exclusion cannot be verified, use the local review bundle and leave remote refs untouched.
3. **Before approving release**, confirm backup and restore readiness, backend indexes, the live branch settings, the matched frontend/API pair and the rollback deployment IDs above. Review the accepted name-only privacy exposure. Confirm that any separately approved hosted test environment points exclusively to an isolated API and synthetic database. Provision any real PHO account only after separate authorisation.
4. **After merge and deployment approval**, recognise that a merge into `main` can start both builds. Verify that the reviewed backend build is ready before exposing the corresponding frontend if deploying in stages. If the platforms deploy automatically, plan the cutover together and monitor both deployments. Verify the deployed SHAs and use read-only production verification. On incompatible frontend/API behaviour, restore the previous matched pair using platform rollback. [Vercel promotion and rollback](https://vercel.com/docs/deployments/promoting-a-deployment) · [Railway rollback](https://docs.railway.com/deployments/deployment-actions)

## Accessibility and device checks

- Chrome checked the roster with actual keyboard input and arrow, Enter and Tab events. It verified PHO focus on entry to the dashboard and retention when changing the reporting period.
- axe-core 4.14.1 checked WCAG A and AA rules across the roles screen, keyboard roster selection, councillor home, reporting assistant, leadership oversight, the escalation detail, PHO login and PHO dashboard. All eight states had zero automated violations. The scanner could not determine contrast on the synthetic banner gradient. Contrast against its two background colours is 9.01:1 and 8.38:1.
- On an iPhone with Safari and VoiceOver and an Android phone with Chrome and TalkBack, check name-result announcements, focus after moving between Service Delivery steps, the status announcement and copy-text action, and PHO sign-in, period filters and sign-out. Check Kevin's summary selection and status update in portrait and landscape. Check large system text and visible focus with a connected keyboard. On Windows, repeat the roster and PHO flows with NVDA. The local preview binds to loopback, so a physical phone needs its own approved isolated preview connection.
- Play through the WhatsApp link to the point where the correct target is shown. Leave external messaging unsent. Use only synthetic data during review.

Final regressions passed with **744 backend tests, 760 subtests and 30 frontend test files**. [Phase 3 acceptance matrix](PHASE3_ACCEPTANCE.md)
