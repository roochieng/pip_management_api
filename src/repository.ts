/**
 * Data access: maps normalised SQLite rows <-> the domain types in types.ts.
 *
 * Readers rebuild the nested domain objects (a PipRecord carries its targets,
 * progress, four stage reviews and historical cycles). Writers persist them
 * back. Business rules live in services/, not here.
 */
import type { Db } from './db/connection.ts';
import type {
  PipRecord, UserProfile, UserRole, StageReview, PullUpStage, DynamicTargets,
  DynamicProgress, HistoricalCycle, ConfidentialNote, DelegationRule,
  CoachingSession, HrGovernanceLog, UploadRowValidation, CoachProfile,
  CoachStatus, CoachRole,
} from './types.ts';

type Row = Record<string, any>;
type SqlValue = string | number | bigint | null;

export const STAGES: PullUpStage[] = ['pullUp1', 'pullUp2', 'pullUp3', 'final'];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const opt = <T>(v: T | null | undefined): T | undefined => (v === null || v === undefined ? undefined : v);
const bool = (v: unknown): boolean => v === 1 || v === true || v === 1n;
const optBool = (v: unknown): boolean | undefined => (v === null || v === undefined ? undefined : bool(v));

/** Convert a JS value to something node:sqlite can bind. */
function sql(v: unknown): SqlValue {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint') return v;
  return JSON.stringify(v);
}

function all(db: Db, query: string, ...params: SqlValue[]): Row[] {
  return db.prepare(query).all(...params) as Row[];
}

/** INSERT ... ON CONFLICT(conflict) DO UPDATE for a flat column map. */
function upsert(db: Db, table: string, row: Record<string, unknown>, conflict: string[]): void {
  const cols = Object.keys(row);
  const updates = cols.filter(c => !conflict.includes(c)).map(c => `${c} = excluded.${c}`);
  const text =
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ` +
    `ON CONFLICT(${conflict.join(', ')}) ` +
    (updates.length ? `DO UPDATE SET ${updates.join(', ')}` : 'DO NOTHING');
  db.prepare(text).run(...cols.map(c => sql(row[c])));
}

function insert(db: Db, table: string, row: Record<string, unknown>): void {
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map(c => sql(row[c])));
}

/** Unique id with a readable prefix (e.g. `hr-log-…`). */
export function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------------------
// Row -> domain mappers
// ---------------------------------------------------------------------------
function mapUser(r: Row): UserProfile {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    role: r.role as UserRole,
    avatar: opt(r.avatar),
    region: r.region ?? '',
    title: r.title ?? '',
    reportsToId: opt(r.reports_to_id),
  };
}

function mapCoach(r: Row): CoachProfile {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    region: r.region,
    role: (r.role ?? 'coach') as CoachRole,
    maxCaseload: r.max_caseload ?? 3,
    status: (r.status ?? 'Available') as CoachStatus,
    userId: opt(r.user_id),
  };
}

function mapTargets(r: Row | undefined): DynamicTargets {
  return {
    sopComplianceRequired: r ? bool(r.sop_compliance_required) : true,
    targetTurnaroundDays: r?.target_turnaround_days ?? 60,
    creditEnrollmentTargetKes: opt(r?.credit_enrollment_target_kes),
    weeklyConversionAvgPct: opt(r?.weekly_conversion_avg_pct),
    weeklyClientVisitsCount: opt(r?.weekly_client_visits_count),
    repaymentRecoveryTargetKes: opt(r?.repayment_recovery_target_kes),
    weeklyRecoveryAvgKes: opt(r?.weekly_recovery_avg_kes),
    clientFollowUpsCount: opt(r?.client_follow_ups_count),
  };
}

function mapProgress(r: Row | undefined): DynamicProgress {
  return {
    creditEnrollmentCurrentKes: opt(r?.credit_enrollment_current_kes),
    weeklyConversionAvgPct: opt(r?.weekly_conversion_avg_pct),
    weeklyClientVisitsCount: opt(r?.weekly_client_visits_count),
    repaymentRecoveryCurrentKes: opt(r?.repayment_recovery_current_kes),
    weeklyRecoveryAvgKes: opt(r?.weekly_recovery_avg_kes),
    clientFollowUpsCount: opt(r?.client_follow_ups_count),
    sopCompliancePassed: optBool(r?.sop_compliance_passed),
    sopNotes: opt(r?.sop_notes),
  };
}

function mapReview(r: Row | undefined, stage: PullUpStage): StageReview {
  if (!r) return { stage, scheduledDate: '', dueDate: '', isLocked: false };
  return {
    stage,
    scheduledDate: r.scheduled_date ?? '',
    dueDate: r.due_date ?? '',
    completedDate: opt(r.completed_date),
    isLocked: bool(r.is_locked),
    managerRating: opt(r.manager_rating),
    managerQuantitativeScore: opt(r.manager_quantitative_score),
    managerFeedback: opt(r.manager_feedback),
    managerSubmittedAt: opt(r.manager_submitted_at),
    managerSubmittedBy: opt(r.manager_submitted_by),
    staffReflection: opt(r.staff_reflection),
    staffReflectionSubmittedAt: opt(r.staff_reflection_submitted_at),
    coachFeedback: opt(r.coach_feedback),
    coachNotes: opt(r.coach_notes),
    areaCoordinatorNotes: opt(r.area_coordinator_notes),
    areaCoordinatorSubmittedAt: opt(r.area_coordinator_submitted_at),
    areaCoordinatorSubmittedBy: opt(r.area_coordinator_submitted_by),
    areaCoordinatorLocked: bool(r.area_coordinator_locked),
    regionalManagerNotes: opt(r.regional_manager_notes),
    regionalManagerSubmittedAt: opt(r.regional_manager_submitted_at),
    regionalManagerSubmittedBy: opt(r.regional_manager_submitted_by),
    regionalManagerLocked: bool(r.regional_manager_locked),
  };
}

function mapHistoricalCycle(r: Row): HistoricalCycle {
  return {
    cycleId: r.cycle_id,
    cycleName: r.cycle_name ?? '',
    startDate: r.start_date ?? '',
    endDate: r.end_date ?? '',
    finalStatus: r.final_status,
    summaryNotes: r.summary_notes ?? '',
    durationDays: r.duration_days ?? 0,
    priorTargets: {
      sopComplianceRequired: true,
      targetTurnaroundDays: r.prior_target_turnaround_days ?? 60,
      creditEnrollmentTargetKes: opt(r.prior_credit_enrollment_target_kes),
      weeklyConversionAvgPct: opt(r.prior_weekly_conversion_avg_pct),
      weeklyClientVisitsCount: opt(r.prior_weekly_client_visits_count),
      repaymentRecoveryTargetKes: opt(r.prior_repayment_recovery_target_kes),
      weeklyRecoveryAvgKes: opt(r.prior_weekly_recovery_avg_kes),
      clientFollowUpsCount: opt(r.prior_client_follow_ups_count),
    },
    priorProgress: {
      creditEnrollmentCurrentKes: opt(r.prior_credit_enrollment_current_kes),
      repaymentRecoveryCurrentKes: opt(r.prior_repayment_recovery_current_kes),
      sopCompliancePassed: optBool(r.prior_sop_compliance_passed),
    },
  };
}

function mapPip(
  r: Row,
  targets?: Row,
  progress?: Row,
  reviews: Record<string, Row> = {},
  history?: HistoricalCycle[],
): PipRecord {
  return {
    id: r.id,
    sfid: r.sfid,
    staffId: r.staff_id ?? '',
    staffName: r.staff_name,
    staffEmail: r.staff_email ?? '',
    region: r.region ?? '',
    area: opt(r.area),
    dukaZone: opt(r.duka_zone),
    territory: opt(r.territory),
    role: opt(r.role),
    subjectRole: (opt(r.subject_role) as UserRole) ?? 'staff',
    disciplinaryCount: opt(r.disciplinary_count),
    ccEmail: opt(r.cc_email),
    targetAmountKes: opt(r.target_amount_kes),
    achievedAmountKes: opt(r.achieved_amount_kes),
    varianceKes: opt(r.variance_kes),
    managerId: r.manager_id ?? '',
    managerName: r.manager_name ?? '',
    managerEmail: r.manager_email ?? '',
    regionalManagerId: r.regional_manager_id ?? '',
    regionalManagerName: r.regional_manager_name ?? '',
    regionalManagerEmail: r.regional_manager_email ?? '',
    areaCoordinatorId: opt(r.area_coordinator_id),
    areaCoordinatorName: opt(r.area_coordinator_name),
    coachId: opt(r.coach_id),
    coachName: opt(r.coach_name),
    coachEmail: opt(r.coach_email),
    performanceArea: r.performance_area,
    pipStatus: r.pip_status,
    lifecycleStage: r.lifecycle_stage ?? 'Pull-Up 1',
    outcome: opt(r.outcome),
    cycleStartDate: r.cycle_start_date ?? '',
    cycleEndDate: r.cycle_end_date ?? '',
    targets: mapTargets(targets),
    currentProgress: mapProgress(progress),
    reviews: {
      pullUp1: mapReview(reviews.pullUp1, 'pullUp1'),
      pullUp2: mapReview(reviews.pullUp2, 'pullUp2'),
      pullUp3: mapReview(reviews.pullUp3, 'pullUp3'),
      final: mapReview(reviews.final, 'final'),
    },
    isExtended: bool(r.is_extended),
    extensionCount: opt(r.extension_count),
    historicalCycles: history,
    rescindedReason: opt(r.rescinded_reason),
    rescindedAt: opt(r.rescinded_at),
    createdAt: r.created_at ?? '',
    updatedAt: r.updated_at ?? '',
  };
}

function mapConfidentialNote(r: Row): ConfidentialNote {
  return {
    id: r.id,
    pipId: r.pip_id,
    regionalManagerId: r.regional_manager_id ?? '',
    regionalManagerName: r.regional_manager_name ?? '',
    qualitativeEvaluation: r.qualitative_evaluation ?? '',
    quantitativeScore: opt(r.quantitative_score),
    extenuatingCircumstances: r.extenuating_circumstances ?? '',
    recommendation: r.recommendation,
    updatedAt: r.updated_at ?? '',
  };
}

function mapDelegation(r: Row): DelegationRule {
  return {
    id: r.id,
    regionalManagerId: r.regional_manager_id ?? '',
    regionalManagerName: r.regional_manager_name ?? '',
    delegateId: r.delegate_id ?? '',
    delegateName: r.delegate_name ?? '',
    delegateRole: r.delegate_role ?? '',
    startDate: r.start_date ?? '',
    endDate: r.end_date ?? '',
    reason: r.reason ?? '',
    isActive: bool(r.is_active),
  };
}

function mapCoachingSession(r: Row): CoachingSession {
  return {
    id: r.id,
    pipId: r.pip_id,
    staffName: r.staff_name ?? '',
    coachId: r.coach_id ?? '',
    coachName: r.coach_name ?? '',
    sessionDate: r.session_date ?? '',
    focusArea: r.focus_area ?? '',
    actionItems: r.action_items ?? '',
    strengthsObserved: r.strengths_observed ?? '',
    challengesIdentified: opt(r.challenges_identified),
    createdAt: r.created_at ?? '',
  };
}

function mapHrLog(r: Row): HrGovernanceLog {
  return {
    id: r.id,
    pipId: r.pip_id ?? '',
    staffName: r.staff_name ?? '',
    actionType: r.action_type,
    actionTitle: r.action_title ?? '',
    performedBy: r.performed_by ?? '',
    performedByEmail: r.performed_by_email ?? '',
    timestamp: r.timestamp ?? '',
    details: r.details ?? '',
    previousState: opt(r.previous_state),
    newState: opt(r.new_state),
  };
}

function mapUploadRow(r: Row, errors: { field: string; message: string }[]): UploadRowValidation {
  return {
    id: r.id,
    region: r.region ?? '',
    area: r.area ?? '',
    dukaZone: r.duka_zone ?? '',
    territory: r.territory ?? '',
    fullName: r.full_name ?? '',
    sfid: r.sfid ?? '',
    emailAddress: r.email_address ?? '',
    role: r.role ?? '',
    disciplinary: r.disciplinary ?? '',
    managerName: r.manager_name ?? '',
    cc: r.cc ?? '',
    managerEmail: r.manager_email ?? '',
    pipStatus: r.pip_status ?? '',
    target: r.target ?? '',
    date: r.date ?? '',
    turnaround: r.turnaround ?? '',
    achieved: r.achieved ?? '',
    variance: r.variance ?? '',
    errors,
    isDuplicateActivePip: bool(r.is_duplicate_active_pip),
    status: r.status,
  };
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------
export function listUsers(db: Db): UserProfile[] {
  return all(db, 'SELECT * FROM users ORDER BY id').map(mapUser);
}

export function getUser(db: Db, id: string): UserProfile | undefined {
  const r = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined;
  return r ? mapUser(r) : undefined;
}

export function listCoaches(db: Db): CoachProfile[] {
  return all(db, 'SELECT * FROM coaches ORDER BY id').map(mapCoach);
}

/** Load PIPs with all child rows. Pass ids to restrict the set. */
export function listPips(db: Db, ids?: string[]): PipRecord[] {
  if (ids && ids.length === 0) return [];
  const marks = ids ? ids.map(() => '?').join(',') : '';
  const childFilter = ids ? ` WHERE pip_id IN (${marks})` : '';
  const pipFilter = ids ? ` WHERE id IN (${marks})` : '';
  const params = ids ?? [];

  const targets: Record<string, Row> = {};
  all(db, `SELECT * FROM pip_targets${childFilter}`, ...params).forEach(r => { targets[r.pip_id] = r; });
  const progress: Record<string, Row> = {};
  all(db, `SELECT * FROM pip_progress${childFilter}`, ...params).forEach(r => { progress[r.pip_id] = r; });
  const reviews: Record<string, Record<string, Row>> = {};
  all(db, `SELECT * FROM stage_reviews${childFilter}`, ...params)
    .forEach(r => { (reviews[r.pip_id] ||= {})[r.stage] = r; });
  const history: Record<string, HistoricalCycle[]> = {};
  all(db, `SELECT * FROM historical_cycles${childFilter} ORDER BY start_date DESC`, ...params)
    .forEach(r => { (history[r.pip_id] ||= []).push(mapHistoricalCycle(r)); });

  return all(db, `SELECT * FROM pips${pipFilter} ORDER BY created_at DESC, id`, ...params)
    .map(r => mapPip(r, targets[r.id], progress[r.id], reviews[r.id], history[r.id]));
}

export function getPip(db: Db, id: string): PipRecord | undefined {
  return listPips(db, [id])[0];
}

export function listConfidentialNotes(db: Db): Record<string, ConfidentialNote> {
  const out: Record<string, ConfidentialNote> = {};
  all(db, 'SELECT * FROM confidential_notes').forEach(r => { out[r.pip_id] = mapConfidentialNote(r); });
  return out;
}

export function getConfidentialNote(db: Db, pipId: string): ConfidentialNote | undefined {
  const r = db.prepare('SELECT * FROM confidential_notes WHERE pip_id = ?').get(pipId) as Row | undefined;
  return r ? mapConfidentialNote(r) : undefined;
}

export function listDelegations(db: Db): DelegationRule[] {
  return all(db, 'SELECT * FROM delegations ORDER BY start_date DESC, id DESC').map(mapDelegation);
}

export function getDelegation(db: Db, id: string): DelegationRule | undefined {
  const r = db.prepare('SELECT * FROM delegations WHERE id = ?').get(id) as Row | undefined;
  return r ? mapDelegation(r) : undefined;
}

export function listCoachingSessions(db: Db): CoachingSession[] {
  return all(db, 'SELECT * FROM coaching_sessions ORDER BY created_at DESC, id DESC').map(mapCoachingSession);
}

export function listHrLogs(db: Db): HrGovernanceLog[] {
  return all(db, 'SELECT * FROM hr_governance_logs ORDER BY timestamp DESC, id DESC').map(mapHrLog);
}

export function listUploadRows(db: Db): UploadRowValidation[] {
  const errors: Record<string, { field: string; message: string }[]> = {};
  all(db, 'SELECT * FROM upload_row_errors ORDER BY id').forEach(r => {
    (errors[r.row_id] ||= []).push({ field: r.field, message: r.message });
  });
  return all(db, 'SELECT * FROM upload_rows ORDER BY rowid').map(r => mapUploadRow(r, errors[r.id] || []));
}

// ---------------------------------------------------------------------------
// Writers
// ---------------------------------------------------------------------------

/** Persist a whole PipRecord (row + targets + progress + reviews + history). */
export function savePip(db: Db, p: PipRecord): void {
  upsert(db, 'pips', {
    id: p.id,
    sfid: p.sfid,
    staff_id: p.staffId,
    staff_name: p.staffName,
    staff_email: p.staffEmail,
    region: p.region,
    area: p.area,
    duka_zone: p.dukaZone,
    territory: p.territory,
    role: p.role,
    subject_role: p.subjectRole ?? 'staff',
    disciplinary_count: p.disciplinaryCount ?? 0,
    cc_email: p.ccEmail,
    target_amount_kes: p.targetAmountKes,
    achieved_amount_kes: p.achievedAmountKes,
    variance_kes: p.varianceKes,
    manager_id: p.managerId,
    manager_name: p.managerName,
    manager_email: p.managerEmail,
    regional_manager_id: p.regionalManagerId,
    regional_manager_name: p.regionalManagerName,
    regional_manager_email: p.regionalManagerEmail,
    area_coordinator_id: p.areaCoordinatorId,
    area_coordinator_name: p.areaCoordinatorName,
    coach_id: p.coachId,
    coach_name: p.coachName,
    coach_email: p.coachEmail,
    performance_area: p.performanceArea,
    pip_status: p.pipStatus,
    lifecycle_stage: p.lifecycleStage,
    outcome: p.outcome,
    cycle_start_date: p.cycleStartDate,
    cycle_end_date: p.cycleEndDate,
    is_extended: !!p.isExtended,
    extension_count: p.extensionCount ?? 0,
    rescinded_reason: p.rescindedReason,
    rescinded_at: p.rescindedAt,
    created_at: p.createdAt,
    updated_at: p.updatedAt,
  }, ['id']);

  const t = p.targets;
  upsert(db, 'pip_targets', {
    pip_id: p.id,
    sop_compliance_required: t.sopComplianceRequired,
    target_turnaround_days: t.targetTurnaroundDays,
    credit_enrollment_target_kes: t.creditEnrollmentTargetKes,
    weekly_conversion_avg_pct: t.weeklyConversionAvgPct,
    weekly_client_visits_count: t.weeklyClientVisitsCount,
    repayment_recovery_target_kes: t.repaymentRecoveryTargetKes,
    weekly_recovery_avg_kes: t.weeklyRecoveryAvgKes,
    client_follow_ups_count: t.clientFollowUpsCount,
  }, ['pip_id']);

  const g = p.currentProgress;
  upsert(db, 'pip_progress', {
    pip_id: p.id,
    credit_enrollment_current_kes: g.creditEnrollmentCurrentKes,
    weekly_conversion_avg_pct: g.weeklyConversionAvgPct,
    weekly_client_visits_count: g.weeklyClientVisitsCount,
    repayment_recovery_current_kes: g.repaymentRecoveryCurrentKes,
    weekly_recovery_avg_kes: g.weeklyRecoveryAvgKes,
    client_follow_ups_count: g.clientFollowUpsCount,
    sop_compliance_passed: g.sopCompliancePassed,
    sop_notes: g.sopNotes,
  }, ['pip_id']);

  for (const stage of STAGES) {
    const r = p.reviews[stage];
    upsert(db, 'stage_reviews', {
      pip_id: p.id,
      stage,
      scheduled_date: r.scheduledDate,
      due_date: r.dueDate,
      completed_date: r.completedDate,
      is_locked: r.isLocked,
      manager_rating: r.managerRating,
      manager_quantitative_score: r.managerQuantitativeScore,
      manager_feedback: r.managerFeedback,
      manager_submitted_at: r.managerSubmittedAt,
      manager_submitted_by: r.managerSubmittedBy,
      staff_reflection: r.staffReflection,
      staff_reflection_submitted_at: r.staffReflectionSubmittedAt,
      coach_feedback: r.coachFeedback,
      coach_notes: r.coachNotes,
      area_coordinator_notes: r.areaCoordinatorNotes,
      area_coordinator_submitted_at: r.areaCoordinatorSubmittedAt,
      area_coordinator_submitted_by: r.areaCoordinatorSubmittedBy,
      area_coordinator_locked: !!r.areaCoordinatorLocked,
      regional_manager_notes: r.regionalManagerNotes,
      regional_manager_submitted_at: r.regionalManagerSubmittedAt,
      regional_manager_submitted_by: r.regionalManagerSubmittedBy,
      regional_manager_locked: !!r.regionalManagerLocked,
    }, ['pip_id', 'stage']);
  }

  // Archived cycles are immutable snapshots: insert new ones, never rewrite.
  for (const c of p.historicalCycles || []) {
    upsert(db, 'historical_cycles', {
      cycle_id: c.cycleId,
      pip_id: p.id,
      cycle_name: c.cycleName,
      start_date: c.startDate,
      end_date: c.endDate,
      final_status: c.finalStatus,
      summary_notes: c.summaryNotes,
      duration_days: c.durationDays,
      prior_target_turnaround_days: c.priorTargets.targetTurnaroundDays,
      prior_credit_enrollment_target_kes: c.priorTargets.creditEnrollmentTargetKes,
      prior_weekly_conversion_avg_pct: c.priorTargets.weeklyConversionAvgPct,
      prior_weekly_client_visits_count: c.priorTargets.weeklyClientVisitsCount,
      prior_repayment_recovery_target_kes: c.priorTargets.repaymentRecoveryTargetKes,
      prior_weekly_recovery_avg_kes: c.priorTargets.weeklyRecoveryAvgKes,
      prior_client_follow_ups_count: c.priorTargets.clientFollowUpsCount,
      prior_credit_enrollment_current_kes: c.priorProgress.creditEnrollmentCurrentKes,
      prior_repayment_recovery_current_kes: c.priorProgress.repaymentRecoveryCurrentKes,
      prior_sop_compliance_passed: c.priorProgress.sopCompliancePassed,
    }, ['cycle_id']);
  }
}

export function insertHrLog(db: Db, log: HrGovernanceLog): void {
  insert(db, 'hr_governance_logs', {
    id: log.id,
    pip_id: log.pipId || null,
    staff_name: log.staffName,
    action_type: log.actionType,
    action_title: log.actionTitle,
    performed_by: log.performedBy,
    performed_by_email: log.performedByEmail,
    timestamp: log.timestamp,
    details: log.details,
    previous_state: log.previousState,
    new_state: log.newState,
  });
}

export function saveConfidentialNote(db: Db, n: ConfidentialNote): void {
  upsert(db, 'confidential_notes', {
    id: n.id,
    pip_id: n.pipId,
    regional_manager_id: n.regionalManagerId,
    regional_manager_name: n.regionalManagerName,
    qualitative_evaluation: n.qualitativeEvaluation,
    quantitative_score: n.quantitativeScore,
    extenuating_circumstances: n.extenuatingCircumstances,
    recommendation: n.recommendation,
    updated_at: n.updatedAt,
  }, ['pip_id']);
}

export function saveDelegation(db: Db, d: DelegationRule): void {
  upsert(db, 'delegations', {
    id: d.id,
    regional_manager_id: d.regionalManagerId,
    regional_manager_name: d.regionalManagerName,
    delegate_id: d.delegateId,
    delegate_name: d.delegateName,
    delegate_role: d.delegateRole,
    start_date: d.startDate,
    end_date: d.endDate,
    reason: d.reason,
    is_active: d.isActive,
  }, ['id']);
}

export function insertCoachingSession(db: Db, s: CoachingSession): void {
  insert(db, 'coaching_sessions', {
    id: s.id,
    pip_id: s.pipId,
    staff_name: s.staffName,
    coach_id: s.coachId,
    coach_name: s.coachName,
    session_date: s.sessionDate,
    focus_area: s.focusArea,
    action_items: s.actionItems,
    strengths_observed: s.strengthsObserved,
    challenges_identified: s.challengesIdentified,
    created_at: s.createdAt,
  });
}

/** Insert or update one staging row and replace its validation errors. */
export function saveUploadRow(db: Db, r: UploadRowValidation): void {
  upsert(db, 'upload_rows', {
    id: r.id,
    region: r.region,
    area: r.area,
    duka_zone: r.dukaZone,
    territory: r.territory,
    full_name: r.fullName,
    sfid: r.sfid,
    email_address: r.emailAddress,
    role: r.role,
    disciplinary: r.disciplinary,
    manager_name: r.managerName,
    cc: r.cc,
    manager_email: r.managerEmail,
    pip_status: r.pipStatus,
    target: r.target,
    date: r.date,
    turnaround: r.turnaround,
    achieved: r.achieved,
    variance: r.variance,
    is_duplicate_active_pip: r.isDuplicateActivePip,
    status: r.status,
  }, ['id']);
  db.prepare('DELETE FROM upload_row_errors WHERE row_id = ?').run(r.id);
  for (const e of r.errors) insert(db, 'upload_row_errors', { row_id: r.id, field: e.field, message: e.message });
}

export function clearUploadRows(db: Db): void {
  db.exec('DELETE FROM upload_row_errors; DELETE FROM upload_rows;');
}

export function deleteUploadRows(db: Db, ids: string[]): void {
  const stmt = db.prepare('DELETE FROM upload_rows WHERE id = ?');
  for (const id of ids) stmt.run(id);
}
