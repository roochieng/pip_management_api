-- =============================================================================
-- Tupande PIP Manager — SQLite schema
-- Normalised relational model mirroring src/types.ts.
-- Regenerate the database with:  npm run db:build
-- =============================================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Users (all personas: hr_admin, regional_manager, area_coordinator,
--        manager, coach, staff)
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL CHECK (role IN (
                  'hr_admin','regional_manager','area_coordinator',
                  'manager','coach','staff')),
  avatar        TEXT,
  region        TEXT,
  title         TEXT,
  reports_to_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Coaches (capability coaches available for assignment)
--   * max_caseload: hard cap on concurrent assignees (business rule: 3)
--   * status: stored availability; the effective 'At Capacity' state is derived
--     at runtime from the live caseload (count of active assigned PIPs).
--   * region: a coach may only be assigned to PIPs in the same region.
-- ---------------------------------------------------------------------------
CREATE TABLE coaches (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL UNIQUE,
  region       TEXT NOT NULL,
  role         TEXT NOT NULL DEFAULT 'coach'
                 CHECK (role IN ('coach','area_coordinator','regional_manager')),
  max_caseload INTEGER NOT NULL DEFAULT 3,  -- capability coach 3, RM 5
  status       TEXT NOT NULL DEFAULT 'Available'
                 CHECK (status IN ('Available','At Capacity','Unavailable')),
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX idx_coaches_region ON coaches(region);

-- ---------------------------------------------------------------------------
-- PIP records (core + hierarchy + business fields + lifecycle)
-- ---------------------------------------------------------------------------
CREATE TABLE pips (
  id                       TEXT PRIMARY KEY,
  sfid                     TEXT NOT NULL,
  staff_id                 TEXT,
  staff_name               TEXT NOT NULL,
  staff_email              TEXT,
  region                   TEXT,

  -- Business hierarchy (from bulk-upload spreadsheet)
  area                     TEXT,
  duka_zone                TEXT,
  territory                TEXT,
  role                     TEXT,
  subject_role             TEXT NOT NULL DEFAULT 'staff',  -- org level of the PIP subject (coach eligibility)
  disciplinary_count       INTEGER DEFAULT 0,
  cc_email                 TEXT,

  -- Simplified performance figures (from bulk-upload spreadsheet)
  target_amount_kes        REAL,
  achieved_amount_kes      REAL,
  variance_kes             REAL,

  -- Alignment & hierarchy
  manager_id               TEXT,
  manager_name             TEXT,
  manager_email            TEXT,
  regional_manager_id      TEXT,
  regional_manager_name    TEXT,
  regional_manager_email   TEXT,
  area_coordinator_id      TEXT,
  area_coordinator_name    TEXT,
  coach_id                 TEXT,
  coach_name               TEXT,
  coach_email              TEXT,

  performance_area         TEXT NOT NULL CHECK (performance_area IN ('Enrollment','Repayment')),
  -- Two status dimensions:
  pip_status               TEXT NOT NULL
                             CHECK (pip_status IN ('Draft','Active','Extended','Complete','Rescinded')),
  lifecycle_stage          TEXT NOT NULL DEFAULT 'Pull-Up 1'
                             CHECK (lifecycle_stage IN ('Pull-Up 1','Pull-Up 2','Pull-Up 3','Assessment')),
  outcome                  TEXT CHECK (outcome IN ('Met','Not Met')),

  cycle_start_date         TEXT,
  cycle_end_date           TEXT,

  -- Extension / history flags
  is_extended              INTEGER NOT NULL DEFAULT 0,
  extension_count          INTEGER NOT NULL DEFAULT 0,
  rescinded_reason         TEXT,
  rescinded_at             TEXT,

  created_at               TEXT,
  updated_at               TEXT
);

CREATE INDEX idx_pips_sfid    ON pips(sfid);
CREATE INDEX idx_pips_status  ON pips(pip_status);
CREATE INDEX idx_pips_manager ON pips(manager_id);
CREATE INDEX idx_pips_rm      ON pips(regional_manager_id);
CREATE INDEX idx_pips_ac      ON pips(area_coordinator_id);
CREATE INDEX idx_pips_coach   ON pips(coach_id);
CREATE INDEX idx_pips_staff   ON pips(staff_id);

-- ---------------------------------------------------------------------------
-- Dynamic targets (1:1 with a PIP)  — DynamicTargets
-- ---------------------------------------------------------------------------
CREATE TABLE pip_targets (
  pip_id                       TEXT PRIMARY KEY REFERENCES pips(id) ON DELETE CASCADE,
  sop_compliance_required      INTEGER NOT NULL DEFAULT 1,
  target_turnaround_days       INTEGER NOT NULL DEFAULT 60,
  -- Enrollment-specific
  credit_enrollment_target_kes REAL,
  weekly_conversion_avg_pct    REAL,
  weekly_client_visits_count   INTEGER,
  -- Repayment-specific
  repayment_recovery_target_kes REAL,
  weekly_recovery_avg_kes      REAL,
  client_follow_ups_count      INTEGER
);

-- ---------------------------------------------------------------------------
-- Dynamic progress (1:1 with a PIP)  — DynamicProgress
-- ---------------------------------------------------------------------------
CREATE TABLE pip_progress (
  pip_id                          TEXT PRIMARY KEY REFERENCES pips(id) ON DELETE CASCADE,
  -- Enrollment progress
  credit_enrollment_current_kes   REAL,
  weekly_conversion_avg_pct       REAL,
  weekly_client_visits_count      INTEGER,
  -- Repayment progress
  repayment_recovery_current_kes  REAL,
  weekly_recovery_avg_kes         REAL,
  client_follow_ups_count         INTEGER,
  -- Common
  sop_compliance_passed           INTEGER,
  sop_notes                       TEXT
);

-- ---------------------------------------------------------------------------
-- Stage reviews (4 rows per PIP: pullUp1, pullUp2, pullUp3, final)
-- ---------------------------------------------------------------------------
CREATE TABLE stage_reviews (
  id                            INTEGER PRIMARY KEY AUTOINCREMENT,
  pip_id                        TEXT NOT NULL REFERENCES pips(id) ON DELETE CASCADE,
  stage                         TEXT NOT NULL CHECK (stage IN ('pullUp1','pullUp2','pullUp3','final')),
  scheduled_date                TEXT,
  due_date                      TEXT,
  completed_date                TEXT,
  is_locked                     INTEGER NOT NULL DEFAULT 0,

  -- Direct manager inputs
  manager_rating                INTEGER,
  manager_quantitative_score    REAL,
  manager_feedback              TEXT,
  manager_submitted_at          TEXT,
  manager_submitted_by          TEXT,

  -- Staff inputs
  staff_reflection              TEXT,
  staff_reflection_submitted_at TEXT,

  -- Coach
  coach_feedback                TEXT,
  coach_notes                   TEXT,

  -- Area coordinator oversight
  area_coordinator_notes        TEXT,
  area_coordinator_submitted_at TEXT,
  area_coordinator_submitted_by TEXT,
  area_coordinator_locked       INTEGER NOT NULL DEFAULT 0,  -- 1 once submitted (immutable)

  -- Regional Manager oversight review
  regional_manager_notes        TEXT,
  regional_manager_submitted_at TEXT,
  regional_manager_submitted_by TEXT,
  regional_manager_locked       INTEGER NOT NULL DEFAULT 0,

  UNIQUE (pip_id, stage)
);

CREATE INDEX idx_stage_reviews_pip ON stage_reviews(pip_id);

-- ---------------------------------------------------------------------------
-- Historical cycles (prior carry-forward cycles for a PIP)  — HistoricalCycle
-- ---------------------------------------------------------------------------
CREATE TABLE historical_cycles (
  cycle_id       TEXT PRIMARY KEY,
  pip_id         TEXT NOT NULL REFERENCES pips(id) ON DELETE CASCADE,
  cycle_name     TEXT,
  start_date     TEXT,
  end_date       TEXT,
  final_status   TEXT,
  summary_notes  TEXT,
  duration_days  INTEGER,
  -- Snapshot of prior targets
  prior_target_turnaround_days        INTEGER,
  prior_credit_enrollment_target_kes  REAL,
  prior_weekly_conversion_avg_pct     REAL,
  prior_weekly_client_visits_count    INTEGER,
  prior_repayment_recovery_target_kes REAL,
  prior_weekly_recovery_avg_kes       REAL,
  prior_client_follow_ups_count       INTEGER,
  -- Snapshot of prior progress
  prior_credit_enrollment_current_kes REAL,
  prior_repayment_recovery_current_kes REAL,
  prior_sop_compliance_passed         INTEGER
);

CREATE INDEX idx_historical_cycles_pip ON historical_cycles(pip_id);

-- ---------------------------------------------------------------------------
-- Coaching sessions  — CoachingSession
-- ---------------------------------------------------------------------------
CREATE TABLE coaching_sessions (
  id                     TEXT PRIMARY KEY,
  pip_id                 TEXT NOT NULL REFERENCES pips(id) ON DELETE CASCADE,
  staff_name             TEXT,
  coach_id               TEXT,
  coach_name             TEXT,
  session_date           TEXT,
  focus_area             TEXT,
  action_items           TEXT,
  strengths_observed     TEXT,
  challenges_identified  TEXT,
  created_at             TEXT
);

CREATE INDEX idx_coaching_sessions_pip ON coaching_sessions(pip_id);

-- ---------------------------------------------------------------------------
-- HR governance / audit logs (append-only)  — HrGovernanceLog
-- ---------------------------------------------------------------------------
CREATE TABLE hr_governance_logs (
  id                 TEXT PRIMARY KEY,
  pip_id             TEXT REFERENCES pips(id) ON DELETE SET NULL,
  staff_name         TEXT,
  action_type        TEXT NOT NULL CHECK (action_type IN (
                       'activation','manager_transfer','coach_assignment',
                       'extension','rescission','audit_review')),
  action_title       TEXT,
  performed_by       TEXT,
  performed_by_email TEXT,
  timestamp          TEXT,
  details            TEXT,
  previous_state     TEXT,
  new_state          TEXT
);

CREATE INDEX idx_hr_logs_pip ON hr_governance_logs(pip_id);

-- ---------------------------------------------------------------------------
-- Confidential RM notes (1:1 with a PIP, strictly HR + RM)  — ConfidentialNote
-- ---------------------------------------------------------------------------
CREATE TABLE confidential_notes (
  id                        TEXT PRIMARY KEY,
  pip_id                    TEXT NOT NULL UNIQUE REFERENCES pips(id) ON DELETE CASCADE,
  regional_manager_id       TEXT,
  regional_manager_name     TEXT,
  qualitative_evaluation    TEXT,
  quantitative_score        INTEGER,
  extenuating_circumstances TEXT,
  recommendation            TEXT CHECK (recommendation IN (
                              'Proceed','Extend','Escalate','Rescind','Pass Early')),
  updated_at                TEXT
);

-- ---------------------------------------------------------------------------
-- Delegation rules  — DelegationRule
-- ---------------------------------------------------------------------------
CREATE TABLE delegations (
  id                      TEXT PRIMARY KEY,
  regional_manager_id     TEXT,
  regional_manager_name   TEXT,
  delegate_id             TEXT,
  delegate_name           TEXT,
  delegate_role           TEXT,
  start_date              TEXT,
  end_date                TEXT,
  reason                  TEXT,
  is_active               INTEGER NOT NULL DEFAULT 1
);

-- ---------------------------------------------------------------------------
-- Bulk-upload staging rows (18 business columns)  — UploadRowValidation
-- ---------------------------------------------------------------------------
CREATE TABLE upload_rows (
  id                     TEXT PRIMARY KEY,
  region                 TEXT,  -- REGION
  area                   TEXT,  -- AREA
  duka_zone              TEXT,  -- DUKA ZONE
  territory              TEXT,  -- TERRITORY
  full_name              TEXT,  -- Full Name
  sfid                   TEXT,  -- SFID
  email_address          TEXT,  -- Email Address
  role                   TEXT,  -- Role
  disciplinary           TEXT,  -- Disciplinary
  manager_name           TEXT,  -- Manager Name
  cc                     TEXT,  -- CC
  manager_email          TEXT,  -- Manager
  pip_status             TEXT,  -- PIP Status
  target                 TEXT,  -- Target
  date                   TEXT,  -- Date
  turnaround             TEXT,  -- Turnaround
  achieved               TEXT,  -- Achieved
  variance               TEXT,  -- Variance
  is_duplicate_active_pip INTEGER NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','invalid','rectified'))
);

-- Validation errors for staged upload rows (0..n per row)
CREATE TABLE upload_row_errors (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  row_id   TEXT NOT NULL REFERENCES upload_rows(id) ON DELETE CASCADE,
  field    TEXT,
  message  TEXT
);

CREATE INDEX idx_upload_row_errors_row ON upload_row_errors(row_id);
