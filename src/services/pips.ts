/**
 * PIP lifecycle and review workflow. Every exported function runs in one
 * transaction, persists its changes, writes the audit log, re-runs automatic
 * coach assignment, and returns a Delta for the client.
 */
import { transaction, type Db } from '../db/connection.ts';
import type { Actor } from '../auth.ts';
import {
  archiveCycle, caseloads, cycleSchedule, freshReviews, isActivePipStatus,
  NEXT_LIFECYCLE_STAGE, rankCoachesForPip, stageLabel, todayISO, CYCLE_DAYS,
} from '../domain.ts';
import { badRequest, conflict, forbidden, notFound } from '../errors.ts';
import { getPip, getUser, listCoaches, listPips, newId } from '../repository.ts';
import type { DynamicProgress, PipRecord, PullUpStage, StageReview } from '../types.ts';
import { Changes, type Delta } from './changes.ts';

const now = () => new Date().toISOString();

async function loadPip(db: Db, id: string): Promise<PipRecord> {
  const pip = await getPip(db, id);
  if (!pip) throw notFound(`PIP ${id} not found.`);
  return pip;
}

function assertNotRescinded(pip: PipRecord): void {
  if (pip.pipStatus === 'Rescinded') throw conflict('This PIP has been rescinded and is locked.');
}

function withReview(pip: PipRecord, stage: PullUpStage, patch: Partial<StageReview>): PipRecord['reviews'] {
  return { ...pip.reviews, [stage]: { ...pip.reviews[stage], ...patch } };
}

/** Run a PIP mutation in a transaction, then fill any coach gaps it opened. */
function mutate<R>(fn: (db: Db, changes: Changes) => Promise<R>): Promise<Delta<R>> {
  return transaction(async db => {
    const changes = new Changes(db);
    const result = await fn(db, changes);
    await runAutoAssign(db, changes);
    return changes.toDelta(result);
  });
}

// ---------------------------------------------------------------------------
// Coach assignment
// ---------------------------------------------------------------------------

/**
 * Single pass over uncoached, non-terminal PIPs: assign the best-fit eligible
 * coach (region + role + spare capacity), balancing caseloads. PIPs with no
 * eligible coach stay uncoached and are flagged to HR by the client.
 */
async function runAutoAssign(db: Db, changes: Changes): Promise<number> {
  const pips = (await listPips(db));
  const coaches = (await listCoaches(db));
  const load = caseloads(pips);
  let assigned = 0;

  for (const pip of pips) {
    if (pip.coachId || !isActivePipStatus(pip.pipStatus)) continue;
    const coach = rankCoachesForPip(pip, coaches, load)[0];
    if (!coach) continue;
    load[coach.id] = (load[coach.id] || 0) + 1;
    await changes.savePip({ ...pip, coachId: coach.id, coachName: coach.name, coachEmail: coach.email, updatedAt: now() });
    await changes.log({
      pipId: pip.id,
      staffName: pip.staffName,
      actionType: 'coach_assignment',
      actionTitle: 'Automatic Coach Assignment',
      details: `Auto-assigned ${coach.name} (${coach.role.replace('_', ' ')}) by region + role eligibility.`,
      previousState: 'Unassigned',
      newState: coach.name,
    });
    assigned++;
  }
  return assigned;
}

export async function autoAssignCoaches(): Promise<Delta<{ assigned: number }>> {
  return transaction(async db => {
    const changes = new Changes(db);
    const assigned = await runAutoAssign(db, changes);
    return changes.toDelta({ assigned });
  });
}

/** HR assignment. Enforces the caseload cap unless `override` is set. */
export async function assignCoach(actor: Actor, pipId: string, coachId: string, override = false): Promise<Delta> {
  return mutate(async (db, changes) => {
    const pip = await loadPip(db, pipId);
    assertNotRescinded(pip);
    const coach = (await listCoaches(db)).find(c => c.id === coachId);
    if (!coach) throw notFound(`Coach ${coachId} not found.`);
    const load = caseloads((await listPips(db)))[coach.id] || 0;
    if (!override && pip.coachId !== coach.id && load >= coach.maxCaseload) {
      throw conflict(`${coach.name} is at capacity (${coach.maxCaseload}). Use HR override to assign anyway.`);
    }
    await changes.savePip({ ...pip, coachId: coach.id, coachName: coach.name, coachEmail: coach.email, updatedAt: now() });
    await changes.log({
      pipId,
      staffName: pip.staffName,
      actionType: 'coach_assignment',
      actionTitle: override ? 'Manual Coach Assignment (HR Override)' : 'Capability Coach Assigned',
      details: `Assigned ${coach.name} (${coach.role.replace('_', ' ')})${override ? ' via HR override' : ''} for weekly development and mentoring support.`,
      previousState: pip.coachName || 'Unassigned',
      newState: coach.name,
    }, actor);
  });
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------
export interface ManagerReviewInput {
  rating: number;
  feedback: string;
  quantitativeScore?: number;
  currentProgressUpdates?: Partial<DynamicProgress>;
}

/** Manager assessment: locks the stage immediately and advances the lifecycle. */
export async function submitManagerReview(actor: Actor, pipId: string, stage: PullUpStage, input: ManagerReviewInput): Promise<Delta> {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw badRequest('rating must be an integer from 1 to 5.');
  if (typeof input.feedback !== 'string' || !input.feedback.trim()) throw badRequest('feedback is required.');

  return mutate(async (db, changes) => {
    const pip = await loadPip(db, pipId);
    assertNotRescinded(pip);
    if (pip.pipStatus === 'Draft') throw conflict('Activate this PIP before submitting reviews.');
    if (pip.reviews[stage].isLocked) throw conflict(`The ${stageLabel(stage)} assessment is already submitted and locked.`);

    const submittedAt = now();
    const isFinal = stage === 'final';
    await changes.savePip({
      ...pip,
      pipStatus: isFinal ? 'Complete' : pip.pipStatus,
      lifecycleStage: NEXT_LIFECYCLE_STAGE[stage],
      outcome: isFinal ? (input.rating >= 3 ? 'Met' : 'Not Met') : pip.outcome,
      reviews: withReview(pip, stage, {
        isLocked: true,
        managerRating: input.rating,
        managerQuantitativeScore: input.quantitativeScore,
        managerFeedback: input.feedback,
        managerSubmittedAt: submittedAt,
        managerSubmittedBy: actor.user.name,
        completedDate: submittedAt.split('T')[0],
      }),
      currentProgress: input.currentProgressUpdates
        ? { ...pip.currentProgress, ...input.currentProgressUpdates }
        : pip.currentProgress,
      updatedAt: submittedAt,
    });
  });
}

export async function submitStaffReflection(actor: Actor, pipId: string, stage: PullUpStage, reflection: string): Promise<Delta> {
  if (typeof reflection !== 'string' || !reflection.trim()) throw badRequest('reflection is required.');
  return mutate(async (db, changes) => {
    const pip = await loadPip(db, pipId);
    assertNotRescinded(pip);
    if (actor.user.role === 'staff' && pip.staffId && pip.staffId !== actor.user.id) {
      throw forbidden('Staff can only reflect on their own PIP.');
    }
    const at = now();
    await changes.savePip({ ...pip, reviews: withReview(pip, stage, { staffReflection: reflection, staffReflectionSubmittedAt: at }), updatedAt: at });
  });
}

/** AC (or RM) oversight review: immutable once submitted, and audited. */
async function submitOversightReview(actor: Actor, pipId: string, stage: PullUpStage, notes: string, who: 'ac' | 'rm'): Promise<Delta> {
  if (typeof notes !== 'string' || !notes.trim()) throw badRequest('notes are required.');
  return mutate(async (db, changes) => {
    const pip = await loadPip(db, pipId);
    assertNotRescinded(pip);
    const review = pip.reviews[stage];
    const label = who === 'ac' ? 'Area Coordinator' : 'Regional Manager';
    if (who === 'ac' ? review.areaCoordinatorLocked : review.regionalManagerLocked) {
      throw conflict(`The ${label} review for ${stageLabel(stage)} is locked and cannot be modified.`);
    }
    const at = now();
    const patch: Partial<StageReview> = who === 'ac'
      ? { areaCoordinatorNotes: notes, areaCoordinatorSubmittedAt: at, areaCoordinatorSubmittedBy: actor.user.name, areaCoordinatorLocked: true }
      : { regionalManagerNotes: notes, regionalManagerSubmittedAt: at, regionalManagerSubmittedBy: actor.user.name, regionalManagerLocked: true };
    await changes.savePip({ ...pip, reviews: withReview(pip, stage, patch), updatedAt: at });
    await changes.log({
      pipId,
      staffName: pip.staffName,
      actionType: 'audit_review',
      actionTitle: `${label} Review Locked — ${stageLabel(stage)}`,
      details: `${who.toUpperCase()} oversight review submitted and locked for ${stageLabel(stage)}. Record is now immutable.`,
      previousState: 'Draft',
      newState: 'Locked',
    }, actor);
  });
}

export const submitAcReview = (actor: Actor, pipId: string, stage: PullUpStage, notes: string) =>
  submitOversightReview(actor, pipId, stage, notes, 'ac');
export const submitRmReview = (actor: Actor, pipId: string, stage: PullUpStage, notes: string) =>
  submitOversightReview(actor, pipId, stage, notes, 'rm');

// ---------------------------------------------------------------------------
// Alignment
// ---------------------------------------------------------------------------
export async function transferStaffManager(actor: Actor, pipId: string, newManagerId: string, newRegion?: string): Promise<Delta> {
  return mutate(async (db, changes) => {
    const pip = await loadPip(db, pipId);
    assertNotRescinded(pip);
    const mgr = (await getUser(db, newManagerId));
    if (!mgr || mgr.role !== 'manager') throw badRequest(`${newManagerId} is not a manager.`);
    const region = newRegion || mgr.region || pip.region;
    await changes.savePip({ ...pip, managerId: mgr.id, managerName: mgr.name, managerEmail: mgr.email, region, updatedAt: now() });
    await changes.log({
      pipId,
      staffName: pip.staffName,
      actionType: 'manager_transfer',
      actionTitle: 'Supervisory Realignment & Transfer',
      details: `Reassigned from ${pip.managerName} to ${mgr.name} (${region}).`,
      previousState: pip.managerName,
      newState: mgr.name,
    }, actor);
  });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

/** Start a Draft PIP's fixed 4-week cycle on `startDate` (default today). */
function activated(pip: PipRecord, startDate: string): PipRecord {
  const s = cycleSchedule(startDate);
  return {
    ...pip,
    // A carried-forward PIP (has prior cycles) activates as 'Extended'.
    pipStatus: (pip.extensionCount || 0) > 0 ? 'Extended' : 'Active',
    lifecycleStage: 'Pull-Up 1',
    cycleStartDate: s.startDate,
    cycleEndDate: s.endDate,
    reviews: {
      pullUp1: { ...pip.reviews.pullUp1, scheduledDate: s.pullUp1, dueDate: s.pullUp1 },
      pullUp2: { ...pip.reviews.pullUp2, scheduledDate: s.pullUp2, dueDate: s.pullUp2 },
      pullUp3: { ...pip.reviews.pullUp3, scheduledDate: s.pullUp3, dueDate: s.pullUp3 },
      final: { ...pip.reviews.final, scheduledDate: s.endDate, dueDate: s.endDate },
    },
    updatedAt: now(),
  };
}

export async function activatePip(actor: Actor, pipId: string, startDate = todayISO()): Promise<Delta> {
  return mutate(async (db, changes) => {
    const pip = await loadPip(db, pipId);
    if (pip.pipStatus !== 'Draft') throw conflict(`Only Draft PIPs can be activated (this one is ${pip.pipStatus}).`);
    const next = activated(pip, startDate);
    const s = cycleSchedule(startDate);
    await changes.savePip(next);
    await changes.log({
      pipId,
      staffName: pip.staffName,
      actionType: 'activation',
      actionTitle: 'Formal PIP Activation',
      details: `Activated a 4-week cycle (${s.startDate} → ${s.endDate}). Pull-ups: ${s.pullUp1}, ${s.pullUp2}, ${s.pullUp3}; final assessment ${s.endDate}.`,
      previousState: 'Draft',
      newState: 'Active / Pull-Up 1 Due',
    }, actor);
  });
}

/** Activate every selected Draft PIP on a shared start date. Non-drafts are skipped. */
export async function bulkActivatePips(actor: Actor, pipIds: string[], startDate = todayISO()): Promise<Delta<{ activated: number }>> {
  return mutate(async (db, changes) => {
    const s = cycleSchedule(startDate);
    const targets = (await listPips(db, [...new Set(pipIds)])).filter(p => p.pipStatus === 'Draft');
    for (const pip of targets) {
      await changes.savePip(activated(pip, startDate));
      await changes.log({
        pipId: pip.id,
        staffName: pip.staffName,
        actionType: 'activation',
        actionTitle: 'Bulk PIP Activation',
        details: `Bulk-activated a 4-week cycle (${s.startDate} → ${s.endDate}). Pull-ups: ${s.pullUp1}, ${s.pullUp2}, ${s.pullUp3}; final ${s.endDate}.`,
        previousState: 'Draft',
        newState: 'Active / Pull-Up 1 Due',
      }, actor);
    }
    return { activated: targets.length };
  });
}

/** Rescind: void the PIP and lock every stage review (immutable archive). */
export async function rescindPip(actor: Actor, pipId: string, reason: string): Promise<Delta> {
  if (typeof reason !== 'string' || !reason.trim()) throw badRequest('reason is required.');
  return mutate(async (db, changes) => {
    const pip = await loadPip(db, pipId);
    assertNotRescinded(pip);
    const lock = (r: StageReview): StageReview => ({ ...r, isLocked: true, areaCoordinatorLocked: true });
    const at = now();
    await changes.savePip({
      ...pip,
      pipStatus: 'Rescinded',
      rescindedReason: reason,
      rescindedAt: at,
      reviews: { pullUp1: lock(pip.reviews.pullUp1), pullUp2: lock(pip.reviews.pullUp2), pullUp3: lock(pip.reviews.pullUp3), final: lock(pip.reviews.final) },
      updatedAt: at,
    });
    await changes.log({
      pipId,
      staffName: pip.staffName,
      actionType: 'rescission',
      actionTitle: 'Plan Rescinded & Locked by HR Governance',
      details: `Rescinded justification: ${reason}. Record locked (immutable).`,
      previousState: pip.pipStatus,
      newState: 'Rescinded',
    }, actor);
  });
}

/**
 * Carry-forward extension: archive the current cycle into the same record's
 * history and start a fresh 4-week cycle in place (never a second SFID row).
 */
export async function extendPip(actor: Actor, pipId: string, notes: string, startDate = todayISO()): Promise<Delta> {
  if (typeof notes !== 'string' || !notes.trim()) throw badRequest('carryForwardNotes are required.');
  return mutate(async (db, changes) => {
    const pip = await loadPip(db, pipId);
    assertNotRescinded(pip);
    const s = cycleSchedule(startDate);
    await changes.savePip({
      ...pip,
      pipStatus: 'Extended',
      lifecycleStage: 'Pull-Up 1',
      outcome: undefined,
      isExtended: true,
      extensionCount: (pip.extensionCount || 0) + 1,
      cycleStartDate: s.startDate,
      cycleEndDate: s.endDate,
      reviews: freshReviews(startDate),
      historicalCycles: [archiveCycle(pip, 'Extended', notes, CYCLE_DAYS, newId('cycle')), ...(pip.historicalCycles || [])],
      updatedAt: now(),
    });
    await changes.log({
      pipId,
      staffName: pip.staffName,
      actionType: 'extension',
      actionTitle: 'Cycle Extended (Merged Carry-Forward)',
      details: `Prior cycle merged into history (Extended). New 4-week cycle ${s.startDate} → ${s.endDate}. Justification: ${notes}`,
      previousState: pip.pipStatus,
      newState: 'Extended',
    }, actor);
  });
}

export { mutate as runPipMutation };
