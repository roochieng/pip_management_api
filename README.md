# PIP Management API

Backend for the **Tupande PIP Manager**. It owns the PIP database, the business rules (4‑week cycles, immutable reviews, coach assignment, one active PIP per SFID, upload validation and merges), permissions, and the HR audit log.

The React frontend lives in [**pip_manager**](https://github.com/roochieng/pip_manager) and talks to this API over HTTP.

---

## Table of contents

- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Architecture](#architecture)
- [Identity and permissions](#identity-and-permissions)
- [Endpoints](#endpoints)
- [Database](#database)
- [Business rules](#business-rules)
- [Testing](#testing)
- [Production notes](#production-notes)

---

## Tech stack

| Concern | Choice |
|---|---|
| Runtime | Node.js 22.13+ (TypeScript run with `tsx`, no build step) |
| HTTP | Express 4 + `cors` |
| Database | PostgreSQL (13+, tested shape for 18) through `pg`; embedded PGlite fallback for zero‑install local runs |
| Tests | `node:test` end‑to‑end against an in‑memory Postgres (or `TEST_DATABASE_URL`) |

---

## Quick start

```bash
npm install
cp .env.example .env
```

Point the API at a PostgreSQL database by setting `DATABASE_URL` in `.env`. Either:

- **An existing Postgres** (e.g. a local install): create an empty database, then
  `DATABASE_URL=postgres://<user>:<password>@localhost:5432/pip_manager`
- **Docker:** `docker compose up -d` starts Postgres 18 with
  `DATABASE_URL=postgres://pip:pip@localhost:5432/pip_manager`

Then:

```bash
npm run db:build   # create tables + load seed data (optional: done automatically when the DB is empty)
npm run dev        # http://localhost:4000, restarts on file changes
```

If `DATABASE_URL` is left empty, the API runs on **embedded Postgres (PGlite)** stored in `db/pglite-data/`, so it works with nothing installed. Same SQL, same schema; use it for quick local runs only.

Check it is up:

```bash
curl http://localhost:4000/health
curl -H "X-Actor-Id: usr-hr-01" http://localhost:4000/api/pips
```

Then start the frontend (`npm run dev` in `pip_manager`). Its dev server proxies `/api` to this API.

---

## Configuration

Copy `.env.example` to `.env`:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | Port to listen on |
| `DATABASE_URL` | _(empty)_ | PostgreSQL connection string. Empty → embedded PGlite |
| `DB_POOL_SIZE` | `10` | Max pool connections (Postgres only) |
| `PGLITE_DIR` | `db/pglite-data` | Embedded PGlite data directory, or `memory://` |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma‑separated browser origins allowed to call the API |
| `ALLOW_RESET` | `true` | Enables `POST /api/admin/reset` (rebuild from seed). Set `false` outside demos. |

---

## Scripts

| Script | Description |
|---|---|
| `npm run dev` | Start with file watching |
| `npm start` | Start |
| `npm run db:build` | Drop and rebuild the `public` schema from schema + seed + sample uploads (**wipes data**) |
| `npm run db:build -- --no-seed` | Rebuild schema only |
| `npm test` | End‑to‑end API tests |
| `npm run lint` | `tsc --noEmit` type check |

---

## Architecture

```
src/
  server.ts            Entry point: opens the DB, fills coach gaps, listens
  app.ts               Express app (CORS, JSON, routes, error handler)
  routes.ts            REST endpoints and permission checks
  auth.ts              Caller identity (X-Actor-Id) and RBAC rules
  domain.ts            Pure rules: cycle schedule, coach eligibility/capacity
  repository.ts        Postgres rows <-> domain types (reads and writes)
  services/
    pips.ts            Reviews, activation, extension, rescission, coach assignment
    uploads.ts         Bulk upload: ingest, rectify, commit (merge by SFID)
    upload.ts          CSV header mapping and row validation
    governance.ts      Confidential notes, delegations, coaching sessions, audit entries
    changes.ts         Collects what a write changed into the response delta
  db/
    connection.ts      Connection, build-from-SQL, transactions
    build.ts           `npm run db:build`
  types.ts             Domain types (shared contract with the frontend)
db/
  schema.sql           Tables, foreign keys, CHECK constraints, indexes
  seed.sql             Demo personas, coaches, PIPs, reviews, history, logs
  sample_uploads.sql   Sample bulk-upload staging batch
test/api.test.ts       End-to-end tests
```

Every write runs in one transaction: load → apply rule → save → audit log → re‑run coach auto‑assignment → return a **delta**:

```json
{
  "pips": [ /* changed PIP records */ ],
  "hrLogs": [ /* new audit entries */ ],
  "confidentialNotes": [], "delegations": [], "coachingSessions": [],
  "uploadRows": [ /* full staging batch, when it changed */ ],
  "result": { /* operation-specific, e.g. { "activated": 3 } */ }
}
```

The frontend merges the delta into its state, so it never re‑implements a rule.

---

## Identity and permissions

Until SSO is connected, the caller sends the id of the persona it acts as in the **`X-Actor-Id`** header (e.g. `usr-hr-01`). Requests to `/api/*` without a known user get `401`. Swapping the header for a verified token only changes `resolveActor` in [`src/auth.ts`](src/auth.ts).

Permissions are enforced on the server:

| Action | Allowed roles |
|---|---|
| Upload, activate, extend, rescind, assign coaches, transfer staff, audit entries | `hr_admin` |
| Manager assessment | `manager`, `hr_admin` |
| Staff reflection | `staff` (own PIP only), `hr_admin` |
| Area Coordinator review | `area_coordinator`, `coach` (when the coach is also the AC), `hr_admin` |
| Regional Manager review | `regional_manager`, active RM delegate, `hr_admin` |
| Read/write confidential RM notes | `regional_manager`, active RM delegate, `hr_admin` |
| Create/toggle delegations | `regional_manager`, active RM delegate, `hr_admin` |
| Log coaching sessions | `coach`, `area_coordinator`, `regional_manager`, `hr_admin` |

`GET /api/bootstrap` leaves out confidential notes and the upload staging area for callers who may not see them.

---

## Endpoints

All `/api/*` routes need `X-Actor-Id`. Errors return `{ "error": "message" }` with `400` (bad input), `401`, `403`, `404` or `409` (rule conflict, e.g. a locked review).

**Reads**

| Method & path | Returns |
|---|---|
| `GET /health` | `{ status: "ok" }` (no actor needed) |
| `GET /api/me` | The resolved caller and any active RM delegation |
| `GET /api/bootstrap` | Everything the SPA needs: users, coaches, PIPs, notes*, delegations, coaching sessions, audit log, upload rows* |
| `GET /api/users` · `/api/coaches` · `/api/pips` · `/api/pips/:id` | Collections / one PIP |
| `GET /api/delegations` · `/api/coaching-sessions` · `/api/hr-logs` | Collections |
| `GET /api/confidential-notes` · `/api/uploads` | Restricted collections |

**Reviews** (`:stage` = `pullUp1` · `pullUp2` · `pullUp3` · `final`)

| Method & path | Body |
|---|---|
| `POST /api/pips/:id/reviews/:stage/manager` | `{ rating: 1-5, feedback, quantitativeScore?, currentProgressUpdates? }` |
| `POST /api/pips/:id/reviews/:stage/reflection` | `{ reflection }` |
| `POST /api/pips/:id/reviews/:stage/ac` | `{ notes }` |
| `POST /api/pips/:id/reviews/:stage/rm` | `{ notes }` |
| `PUT /api/pips/:id/confidential-note` | `{ qualitativeEvaluation, quantitativeScore?, extenuatingCircumstances, recommendation }` |

**HR lifecycle**

| Method & path | Body |
|---|---|
| `POST /api/pips/:id/activate` | `{ startDate? }` (YYYY‑MM‑DD, default today) |
| `POST /api/pips/bulk-activate` | `{ pipIds: [], startDate? }` |
| `POST /api/pips/:id/extend` | `{ carryForwardNotes, startDate? }` |
| `POST /api/pips/:id/rescind` | `{ reason }` |
| `POST /api/pips/:id/coach` | `{ coachId, override? }` |
| `POST /api/coaches/auto-assign` | — |
| `POST /api/pips/:id/transfer` | `{ managerId, region? }` |
| `POST /api/hr-logs` | `{ actionType, actionTitle, details, pipId?, … }` |

**Bulk upload**

| Method & path | Body |
|---|---|
| `POST /api/uploads` | `{ rows: [{ "Full Name": "...", "SFID": "...", ... }] }`: replaces the staging batch |
| `PATCH /api/uploads/:rowId` | `{ field, value }`: fix one cell, re‑validate |
| `POST /api/uploads/commit` | `{ rowIds: [] }`: create Draft PIPs / merge into existing SFIDs |
| `POST /api/uploads/sample` | — (load the sample batch) |

**Delegations & coaching**

| Method & path | Body |
|---|---|
| `POST /api/delegations` | `{ regionalManagerId, delegateId, delegateRole, startDate, endDate, reason }` |
| `POST /api/delegations/:id/toggle` | — |
| `POST /api/coaching-sessions` | `{ pipId, sessionDate, focusArea, actionItems, strengthsObserved, challengesIdentified? }` |

**Admin**

| Method & path | Notes |
|---|---|
| `POST /api/admin/reset` | Rebuild from seed. Only when `ALLOW_RESET=true`. |

---

## Database

Normalised PostgreSQL schema ([`db/schema.sql`](db/schema.sql)): `users`, `coaches`, `pips`, `pip_targets` (1:1), `pip_progress` (1:1), `stage_reviews` (4 per PIP), `historical_cycles`, `coaching_sessions`, `hr_governance_logs`, `confidential_notes`, `delegations`, `upload_rows`, `upload_row_errors`.

Types: `BOOLEAN` flags, `NUMERIC(14,2)` money (KES), `DATE` for cycle and review dates, `TIMESTAMPTZ` for event times, identity columns for log tables. A partial unique index (`uq_pips_active_sfid`) enforces **one active PIP per SFID** in the database itself, not only in code. Every write runs in a transaction that takes a Postgres advisory lock, so concurrent API instances apply mutations one at a time (coach caseload caps stay correct).

Connection handling lives in [`src/db/connection.ts`](src/db/connection.ts): the API connects on start, and builds the schema and seed data if the database has no tables.

To change demo data, edit `db/seed.sql` and run `npm run db:build` (or call `POST /api/admin/reset`).

---

## Business rules

- **Two status dimensions:** PIP status (`Draft · Active · Extended · Complete · Rescinded`) and lifecycle stage (`Pull-Up 1 · Pull-Up 2 · Pull-Up 3 · Assessment`). The final assessment sets `Complete` and `outcome` (`Met` when rating ≥ 3).
- **4‑week cycle:** activation sets pull‑ups at +7, +14 and +21 days and the final assessment at +28. Only Draft PIPs can be activated.
- **Immutable reviews:** manager, AC and RM reviews lock on submit; a second submission returns `409`. Rescinding locks every stage.
- **One active PIP per SFID:** extension archives the current cycle into `historical_cycles` and restarts in place. An upload row whose SFID already has an active PIP merges the same way and returns the PIP to Draft.
- **Uploads:** SFID, full name, valid email and a positive target are required; the manager is matched to a manager user by email, then by name.
- **Coach assignment:** same region, role‑eligible (TAs get capability coaches; AC‑level subjects get ACs or RMs), under the caseload cap (coach 3, RM 5), least‑senior role first. It runs after every PIP change and at startup; HR can override the cap.

---

## Testing

```bash
npm test
```

The tests build an in‑memory Postgres (PGlite) from the seed data. To run them against a real server, point `TEST_DATABASE_URL` at a **disposable** database (it is wiped). They drive the full workflow over HTTP: upload → rectify → commit → activate → manager review → AC review → extend → rescind, plus permission checks, delegations, transfers and reset.

---

## Production notes

- **Authentication:** replace `X-Actor-Id` with SSO (e.g. Google Workspace) before go‑live.
- **SuccessFactors check:** per the demo, uploads should check SFID, name and email against SuccessFactors at go‑live. That would slot into `services/uploads.ts` validation.
- **Scorecard intake:** the PIP list is expected to come from the Asili Monthly Scorecard flow (Dataiku → AppSheet). An import endpoint fed from that final list can reuse `ingestUploadRows`.
- **Database:** use a managed PostgreSQL (e.g. Cloud SQL) via `DATABASE_URL`, with backups. PGlite is a dev dependency only; production installs (`npm ci --omit=dev`) must set `DATABASE_URL`. Set `ALLOW_RESET=false`.
- **Notifications and reminders** (review reminders, HR final push) are in the PDD but not built yet.
