/**
 * Pure domain rules shared by the services (no I/O).
 */
import type {
  CoachProfile, CoachRole, CoachStatus, HistoricalCycle, LifecycleStage,
  PipRecord, PipStatus, PullUpStage, StageReview, UserRole,
} from './types.ts';

/** Length of a PIP cycle: three weekly pull-ups and a final assessment. */
export const CYCLE_DAYS = 28;

/** Today's date as YYYY-MM-DD. */
export function todayISO(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function isISODate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}

/** Add `days` to a YYYY-MM-DD date and return YYYY-MM-DD (DST-safe). */
export function addDaysToDate(baseDate: string, days: number): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return todayISO(dt);
}

export const PULL_UP_STAGES: PullUpStage[] = ['pullUp1', 'pullUp2', 'pullUp3', 'final'];

export function isPullUpStage(s: unknown): s is PullUpStage {
  return typeof s === 'string' && (PULL_UP_STAGES as string[]).includes(s);
}

/** Lifecycle stage reached once a given review has been submitted. */
export const NEXT_LIFECYCLE_STAGE: Record<PullUpStage, LifecycleStage> = {
  pullUp1: 'Pull-Up 2',
  pullUp2: 'Pull-Up 3',
  pullUp3: 'Assessment',
  final: 'Assessment',
};

export const stageLabel = (stage: PullUpStage) =>
  stage === 'final' ? 'Final Assessment' : stage.replace('pullUp', 'Pull-Up ');

/** A PIP holds the single active slot for its SFID unless it is terminal. */
export function isActivePipStatus(s: PipStatus | string): boolean {
  return s !== 'Rescinded' && s !== 'Complete';
}

/** The 4-week schedule for a cycle starting on `startDate`. */
export function cycleSchedule(startDate: string) {
  return {
    startDate,
    pullUp1: addDaysToDate(startDate, 7),
    pullUp2: addDaysToDate(startDate, 14),
    pullUp3: addDaysToDate(startDate, 21),
    endDate: addDaysToDate(startDate, CYCLE_DAYS),
  };
}

/** A fresh, unlocked set of four stage reviews for a new cycle. */
export function freshReviews(startDate: string): PipRecord['reviews'] {
  const s = cycleSchedule(startDate);
  const mk = (stage: PullUpStage, date: string): StageReview => ({ stage, scheduledDate: date, dueDate: date, isLocked: false });
  return {
    pullUp1: mk('pullUp1', s.pullUp1),
    pullUp2: mk('pullUp2', s.pullUp2),
    pullUp3: mk('pullUp3', s.pullUp3),
    final: mk('final', s.endDate),
  };
}

/** Snapshot the current cycle of a PIP as a historical cycle entry. */
export function archiveCycle(pip: PipRecord, finalStatus: PipStatus, notes: string, durationDays: number, cycleId: string): HistoricalCycle {
  return {
    cycleId,
    cycleName: `Cycle ${pip.cycleStartDate} → ${pip.cycleEndDate}`,
    startDate: pip.cycleStartDate,
    endDate: pip.cycleEndDate,
    finalStatus,
    priorTargets: { ...pip.targets },
    priorProgress: { ...pip.currentProgress },
    summaryNotes: notes,
    durationDays,
  };
}

// ---------------------------------------------------------------------------
// Coach capacity & eligibility
// ---------------------------------------------------------------------------

/** Region-tolerant comparison ("Western Region" ≈ "Western"). */
export const normalizeRegion = (r?: string) =>
  (r || '').toLowerCase().replace(/region/g, '').trim().replace(/\s+/g, ' ');

/** Live count of active assignees per coach (Complete/Rescinded excluded). */
export function caseloads(pips: PipRecord[]): Record<string, number> {
  const load: Record<string, number> = {};
  for (const p of pips) {
    if (p.coachId && isActivePipStatus(p.pipStatus)) load[p.coachId] = (load[p.coachId] || 0) + 1;
  }
  return load;
}

/** Effective status: manual 'Unavailable' wins; otherwise derived from caseload. */
export function coachStatus(coach: CoachProfile, load: number): CoachStatus {
  if (coach.status === 'Unavailable') return 'Unavailable';
  return load >= coach.maxCaseload ? 'At Capacity' : 'Available';
}

/**
 * Which coach roles may coach a PIP subject of a given org role.
 * - AC (or manager) on PIP  -> Area Coordinator or Regional Manager.
 * - TA / Field Officer (staff, default) -> capability coach only (never RM).
 */
export function eligibleCoachRoles(subjectRole?: UserRole): CoachRole[] {
  if (subjectRole === 'area_coordinator' || subjectRole === 'manager') return ['area_coordinator', 'regional_manager'];
  return ['coach'];
}

/** Prefer the least-senior eligible role first (RMs are the escalation pool). */
const ROLE_RANK: Record<CoachRole, number> = { coach: 0, area_coordinator: 1, regional_manager: 2 };

/**
 * Coaches that may be auto-assigned to a PIP: same region, role-appropriate,
 * with spare capacity. Sorted by role seniority, then most spare capacity.
 */
export function rankCoachesForPip(pip: PipRecord, coaches: CoachProfile[], load: Record<string, number>): CoachProfile[] {
  const roles = eligibleCoachRoles(pip.subjectRole);
  return coaches
    .filter(c =>
      coachStatus(c, load[c.id] || 0) === 'Available' &&
      roles.includes(c.role) &&
      normalizeRegion(c.region) === normalizeRegion(pip.region))
    .sort((a, b) =>
      ROLE_RANK[a.role] - ROLE_RANK[b.role] ||
      (b.maxCaseload - (load[b.id] || 0)) - (a.maxCaseload - (load[a.id] || 0)));
}
