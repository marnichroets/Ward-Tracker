# CLAUDE.md — Ward Tracker

Project memory for Claude Code. Read this before making changes; it encodes
architecture, safety rules, and boundaries this repo has already settled on.
For deep design history/rationale, see `CAMPAIGNS.md`. For the active PHO
upgrade (stages, agreed decisions, security findings), see
`docs/PHO_UPGRADE_PLAN.md` — that work happens only on the
`dev/pho-premium-upgrade` branch.

## Project

**Ward Tracker** — a candidate activity-tracking and coordinator reporting
tool.

- Production frontend: https://ward-tracker.vercel.app
- Production backend: https://ward-tracker-production.up.railway.app
- Current production baseline: **Phase 5** deployed at commit
  `90400fb76051cf2a9323b52697b1fa9abb2b70a1`. Update this line only after a
  new phase's deployment is approved and completed — never speculatively.
  (As of 2026-11-12 `main` is well ahead of this commit; the actually
  deployed commit is awaiting owner confirmation before this line changes.)

## Architecture

- **Backend**: FastAPI (single file, `main.py`), MongoDB via Motor
  (`motor.motor_asyncio`), JWT for the admin/coordinator session token.
  Supporting modules: `week_dates.py` (Monday–Sunday week-key model),
  `smartsheet_reporting.py` (SmartSheet classification/export — see hard
  boundary below, and do not add unrelated logic to it), `official_capture.py`
  (Official Capture Workspace), `activity_validation.py` (small, neutral
  candidate-activity validation helpers shared by `main.py` — created in
  Phase 5.1 specifically so this kind of logic never has to live inside the
  SmartSheet module just because it also touches venue/ward text).
  Further modules added since: `activity_records.py` (shared record rules —
  `is_reportable_activity` excludes only coordinator-confirmed duplicates;
  duplicate-review and campaign-link-provenance constants),
  `activity_config.py` (the authoritative 46-value Campaign Manager activity
  list and confirmed campaign themes), `leadership_reporting.py` (Coordinator
  Leader dashboard data + leadership Excel workbook), `pdf_reports.py`
  (Reports hub PDFs — lays out numbers already computed by
  `leadership_reporting`, never recomputes), `activity_calendar.py`
  (read-only Ntsikana Canvassing Calendar view/export), `meeting_pack.py`
  (Leadership Meeting Pack: one pack from `build_dashboard`, drawn as a 16:9
  PDF with reportlab and an editable PowerPoint with python-pptx — the only
  extra dependency). Optional activity
  photo evidence is stored in MongoDB GridFS (`evidence_photos` bucket).
  `scripts_apply_ward_mapping.py` is a one-time admin script, not app code.
- **Frontend**: a single static file, `frontend/index.html` — vanilla JS,
  no framework, no build step, no bundler. All screens are `<div class="screen">`
  blocks toggled via a `show(id)` helper; state lives in top-level `let`
  globals (`personId`, `personWard`, `activeCampaign`, etc.), not a
  framework store. Frontend tests are plain Node scripts under `frontend/*.test.js`
  (no test runner/framework) that extract real functions/handler bodies out
  of `index.html` via string search and execute them against a tiny DOM/
  network stub — run each with `node frontend/<name>.test.js`.
  Offline support: `frontend/sw.js` caches the app shell (network-first for
  HTML and critical JS); unsent candidate activities live in a
  `localStorage` pending queue (`pendingEntries`) that keeps an item on any
  sync failure and retries on load / reconnect.
- **Deployment**: Vercel (frontend), Railway (backend). No other production
  services exist for this project.

## Roles & access

- **Councillors / candidates** — select an existing roster identity; no
  password, PIN or separate Service Delivery access code. This is an
  explicit owner decision. Anyone with the app link can select another
  councillor's identity, so the impersonation risk is accepted. Do not add
  per-candidate credentials without fresh owner approval. Keep the
  existing roster canonicalization and do not widen unauthenticated routes.
- **Coordinator (admin)** — shared `ADMIN_PIN` → JWT `role=admin`
  (`require_admin`), 30-day expiry.
- **Coordinator Leader (Kevin)** — existing protected leader PIN → JWT
  `role=coordinator_leader` (`require_leader`). The same token provides
  leadership and Service Delivery oversight; no second service code.
- **PHO** — individually provisioned username/password account with
  `role=pho_viewer`; salted scrypt hash, eight-hour session, server-side
  account/token-version checks and read-only aggregate dashboard. Current
  data scope is Ntsikana Constituency only, not province-wide. The account
  provisioning script is `scripts/provision_pho_account.py`; no account is
  provisioned and the feature is not deployed yet.

## Core workflow

Candidate selects their **roster identity** (never free-text)
→ candidate logs an ordinary activity, or starts/joins a **campaign**
→ candidate enters a specific **Location / Venue** (ward is automatic)
→ coordinator reviews in the **Official Capture** workspace
→ coordinator manually transcribes the activity into the official Campaign
  Manager (an external system this app never talks to)
→ coordinator marks it **Captured** in Ward Tracker.

## Campaigns

- A campaign is a container/programme (name + date range), not an activity
  itself — it is never counted as one.
- Ordinary (non-campaign) activities are a fully independent, always-legal
  path; campaigns don't replace them.
- Campaign activities (single or recurring-weekly) are materialized as
  normal `entries` documents with a `campaign_id` — indistinguishable in
  shape from a plain activity anywhere they're displayed or exported.
- Max campaign duration: 42 calendar days inclusive (`MAX_CAMPAIGN_DAYS` in
  `week_dates.py`).
- An archived campaign is frozen from every candidate mutation (new
  activities, edits, campaign edits) but stays fully readable everywhere.
- Historical campaign data is never cascade-deleted.

## Identity

- Roster-only identity. `resolve_and_canonicalize_person` (main.py) is the
  single enforcement point: it looks up the roster by slugified name and
  **overwrites** whatever name/ward/person_id the client sent with the
  roster's canonical values — for every entry create/update, regardless of
  caller. Campaign creation/activities re-resolve the same way via
  `resolve_campaign_person_id`/`require_roster_person`.
- An arbitrary/typed name that isn't an exact roster match is rejected
  (400), never silently accepted as a new identity.
- Do not reintroduce free-text identity for any candidate-facing flow.

## Ward / Location

- **Ward** always comes from the canonical roster record — the backend
  ignores any ward the client supplies and substitutes the roster's own
  value (see Identity above). The frontend shows it as read-only context
  (`fWard`/`fWardField` on screenAdd); it is never a second source of truth
  and never independently editable.
  - **UI label vs. data model**: the roster's legacy `ward` text holds a
    ward ("Ward 13") for some candidates and a municipality name
    ("Amahlathi") for others. Since PHO Stage 2C the candidate screens show
    **Ward** and **Municipality** as two separately labelled read-only
    values, derived for display only by `candidateArea()` in
    `frontend/index.html` from the roster's `municipality` and confirmed
    `actual_ward(s)` fields, falling back to the `ward` text (which replaced
    the 5.1.1 single "Municipality" box that could read "Ward 3"). The
    activity payload still sends the roster `ward` text unchanged and the
    backend still resolves the canonical ward; no field, column, Pydantic or
    function name (`ward`, `RosterIn.ward`, `location_is_ward_only`, etc.)
    changed — display-only, not a schema change.
  - An admin can correct one candidate's roster ward/municipality text via
    `PATCH /api/admin/roster/{roster_id}` (`update_roster_ward` in
    `main.py`) — it updates only that document's `ward` field, never
    name/name_slug/_id, and never touches any already-stored activity
    (each activity keeps its own `ward` text copy from submission time).
    Use this instead of delete+recreate for a roster correction — deleting
    and re-adding risks a window where the candidate is briefly "not on the
    roster" and never preserves the original `_id`.
- Some roster entries intentionally have a **blank ward** (demo accounts) —
  this must never block activity creation. Only the Location/Venue
  requirement below is unconditional.
- **Location / Venue** (the `venue` field) is candidate-typed free text —
  deliberately no GPS, no coordinates, no map dependency. It is **required
  for every new activity** (ordinary, campaign, and recurring campaign) but
  the requirement never applies retroactively:
  - A brand-new activity with a blank venue is rejected, both frontend
    (`isNewEntry` checks in `frontend/index.html`) and backend
    (`entry_doc_from_body`/`campaign_activity_base_doc` in `main.py`, only
    on the `existing_doc is None` / create path).
  - Editing an existing activity — including one with a historical blank
    venue — is never newly blocked by this rule. Historical blank venues
    are never rewritten, backfilled, or migrated.
  - A location that just restates the ward ("Ward 13", "ward 13", "13" for
    a ward literally named "Ward 13"; or an exact municipality name like
    "Amahlathi"/"Raymond Mhlaba") is rejected as not a real place —
    `location_is_ward_only()` in `activity_validation.py` (deliberately kept
    out of `smartsheet_reporting.py` — see the SmartSheet hard boundary
    below), mirrored in JS as `isWardOnlyLocation()`. This is a **conservative, exact,
    case-insensitive match only** — never fuzzy. A location that merely
    *mentions* the ward ("Mlungisi Community Hall, Ward 13") must always be
    allowed.
  - Do not invent a ward-normalization migration or rewrite historical ward
    values — roster wards may be a simple "Ward 13" or a broader
    municipality-style name; both are valid as-is.

## Official Capture

Statuses are exactly `awaiting_capture` / `captured` — no others.

- The workspace always shows candidate, ward, and location/venue as
  **separate** fields — never merge ward and location, never add GPS.
- If a candidate edits meaningful official-relevant data (date, start/end
  time, venue, or the Ward Tracker activity type) on an already-Captured
  activity, it reopens: `capture_status` resets to `awaiting_capture`,
  `captured_at` clears, and if the activity *type* changed,
  `official_activity_type` also clears (the coordinator must reconfirm). A
  notes-only edit, or a PUT that resubmits identical values, never disturbs
  a captured activity. See `_apply_post_capture_edit_reset` in `main.py`.
- An activity cannot be marked Captured while its official type is
  unresolved.

## Official activity type mapping

`official_capture.py` maps Ward Tracker activity text to the official
Campaign Manager's type list: **46** official types total, **17** confident
targets reached via **19** known source-text variants; everything else
needs coordinator confirmation ("Needs Review"). Do not silently expand
this mapping table as a side effect of unrelated work.

## SmartSheet — hard boundary

`smartsheet_reporting.py` and its 3-sheet workbook export
(Canvassing / Public-Street / Presence, plus the Needs Review flow) are a
**separate, frozen format** consumed outside this app. `smartsheet_reporting.py`
must contain SmartSheet classification/export logic **only** — never grow
into a general home for shared candidate-activity logic (venue/ward
validation, general reporting helpers, etc.) just because it happens to
also touch those fields; put genuinely shared, SmartSheet-unrelated logic
in its own small neutral module (e.g. `activity_validation.py`) or privately
in `main.py` instead. Do not:
- edit `smartsheet_reporting.py` casually, change its category mappings,
  headers, or sheet structure, or add unrelated helpers to it,
- let unrelated reporting work (e.g. the general admin workbook) import
  from or write to it,
- break `tests/test_smartsheet_reporting.py` / `tests/test_api_smartsheet.py`'s
  SmartSheet coverage — it must stay green.

The **general admin** workbook (`/api/admin/export.xlsx`, built in
`main.py`) is a completely separate export and is where additive,
non-SmartSheet reporting features (e.g. the Phase 5.1 "Weekly Overview"
trend sheet) belong.

## Data safety

- No destructive migration without explicit approval; no mass rewrite of
  historical activities.
- No production test records, no roster/campaign edits, no captured-status
  changes, and no deletion during verification — real candidates may be
  using production while development happens in parallel.
- Take read-only pre/post snapshots around deploys (see `backups/`).
- Never send POST/PUT/PATCH/DELETE to production while implementing or
  verifying a change — local tests only.

## Do not build without an explicit request

GPS/maps, photos, VRM, AI features, notifications, browser automation,
automatic Campaign Manager submission, a new candidate auth system, complex
analytics/dashboards, or new capture-workflow states beyond
awaiting_capture/captured.

(Optional photo evidence already exists — see Architecture — do not extend
it without a request. Candidate authentication and the PHO leadership
dashboard **have** now been explicitly requested; they follow the staged,
approval-gated plan in `docs/PHO_UPGRADE_PLAN.md`.)

## Testing

- Backend: `python3 -m pytest` — always run the complete suite, not just
  targeted tests. Current baseline (2026-11-13, `dev/pho-premium-upgrade`,
  after PHO Stage 4): **665 passed, 0 failed** (719 subtests); frontend
  19 files. Grows as phases add tests.
- Reporting changes: take `python devtools/golden_reports.py snapshot`
  before and after, then `compare` — any changed/removed value must be
  explained (synthetic data, frozen clock, no production access).
- Meeting Packs: `python devtools/meeting_pack_samples.py OUT_DIR` writes
  sample PDF/PPTX and renders every page/slide (PowerPoint on Windows);
  `python devtools/meeting_pack_verify.py` checks every figure against the
  existing reports and PDF/PowerPoint parity.
- Local development / visual checks: `python devtools/local_server.py`
  runs the real app on 127.0.0.1:8765 against in-memory **synthetic** data
  (never production — see the isolation notes in that file), and
  `node devtools/screenshot.mjs` captures desktop + phone screenshots.
  Never point either at production.
- Test fixtures that use literal calendar dates must pin "today" with
  `tests/frozen_clock.py` (`freeze_sast_today`, started/stopped in
  `setUpModule`/`tearDownModule`) — otherwise date-based rules such as the
  past-campaign creation guard make them fail once the real date moves on.
  Never "fix" such a failure by loosening an assertion or a business rule.
- Frontend: `node frontend/<name>.test.js` for each file under `frontend/*.test.js`
  — there is no single runner/`package.json`, so run every file. Keep the
  SmartSheet, campaign, official capture, roster identity, and Excel/report
  suites green on every change.
- Never rely only on targeted tests before calling a change complete.

## Deployment

- Existing Railway project/service and existing Vercel project only — never
  create replacement production services.
- No production mutation for verification purposes.
