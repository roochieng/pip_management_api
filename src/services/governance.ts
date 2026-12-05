/**
 * Confidential RM notes, delegations, coaching sessions and manual audit
 * entries.
 */
import { transaction } from '../db/connection.ts';
import type { Actor } from '../auth.ts';
import { isISODate } from '../domain.ts';
import { badRequest, notFound } from '../errors.ts';
import {
  getConfidentialNote, getDelegation, getPip, getUser, insertCoachingSession, newId,
  saveConfidentialNote, saveDelegation,
} from '../repository.ts';
import type { CoachingSession, ConfidentialNote, DelegationRule, HrGovernanceLog } from '../types.ts';
import { Changes, type Delta } from './changes.ts';

const RECOMMENDATIONS: ConfidentialNote['recommendation'][] = ['Proceed', 'Extend', 'Escalate', 'Rescind', 'Pass Early'];
const LOG_TYPES: HrGovernanceLog['actionType'][] = ['activation', 'manager_transfer', 'coach_assignment', 'extension', 'rescission', 'audit_review'];

const str = (v: unknown, field: string, required = true): string => {
  if (v === undefined || v === null || v === '') {
    if (required) throw badRequest(`${field} is required.`);
    return '';
  }
  if (typeof v !== 'string') throw badRequest(`${field} must be a string.`);
  return v;
};

export interface ConfidentialNoteInput {
  qualitativeEvaluation: string;
  quantitativeScore?: number;
  extenuatingCircumstances: string;
  recommendation: ConfidentialNote['recommendation'];
}

export function upsertConfidentialNote(actor: Actor, pipId: string, input: ConfidentialNoteInput): Delta {
  if (!RECOMMENDATIONS.includes(input.recommendation)) throw badRequest(`recommendation must be one of ${RECOMMENDATIONS.join(', ')}.`);
  if (input.quantitativeScore !== undefined && input.quantitativeScore !== null
    && (!Number.isInteger(input.quantitativeScore) || input.quantitativeScore < 1 || input.quantitativeScore > 5)) {
    throw badRequest('quantitativeScore must be an integer from 1 to 5.');
  }
  return transaction(db => {
    if (!getPip(db, pipId)) throw notFound(`PIP ${pipId} not found.`);
    const changes = new Changes(db);
    const note: ConfidentialNote = {
      id: getConfidentialNote(db, pipId)?.id ?? newId('conf'),
      pipId,
      regionalManagerId: actor.user.id,
      regionalManagerName: actor.user.name,
      qualitativeEvaluation: str(input.qualitativeEvaluation, 'qualitativeEvaluation', false),
      quantitativeScore: input.quantitativeScore ?? undefined,
      extenuatingCircumstances: str(input.extenuatingCircumstances, 'extenuatingCircumstances', false),
      recommendation: input.recommendation,
      updatedAt: new Date().toISOString(),
    };
    saveConfidentialNote(db, note);
    changes.confidentialNotes.push(note);
    return changes.toDelta();
  });
}

export interface DelegationInput {
  regionalManagerId: string;
  delegateId: string;
  delegateRole: string;
  startDate: string;
  endDate: string;
  reason: string;
}

export function createDelegation(input: DelegationInput): Delta {
  if (!isISODate(input.startDate) || !isISODate(input.endDate)) throw badRequest('startDate and endDate must be YYYY-MM-DD.');
  if (input.endDate < input.startDate) throw badRequest('endDate must be on or after startDate.');
  return transaction(db => {
    const rm = getUser(db, str(input.regionalManagerId, 'regionalManagerId'));
    if (!rm || rm.role !== 'regional_manager') throw badRequest('regionalManagerId must be a regional manager.');
    const delegate = getUser(db, str(input.delegateId, 'delegateId'));
    if (!delegate) throw badRequest('delegateId is not a known user.');
    if (delegate.id === rm.id) throw badRequest('A regional manager cannot delegate to themselves.');
    const changes = new Changes(db);
    const rule: DelegationRule = {
      id: newId('del'),
      regionalManagerId: rm.id,
      regionalManagerName: rm.name,
      delegateId: delegate.id,
      delegateName: delegate.name,
      delegateRole: str(input.delegateRole, 'delegateRole'),
      startDate: input.startDate,
      endDate: input.endDate,
      reason: str(input.reason, 'reason', false),
      isActive: true,
    };
    saveDelegation(db, rule);
    changes.delegations.push(rule);
    return changes.toDelta();
  });
}

export function toggleDelegation(id: string): Delta {
  return transaction(db => {
    const d = getDelegation(db, id);
    if (!d) throw notFound(`Delegation ${id} not found.`);
    const changes = new Changes(db);
    const next = { ...d, isActive: !d.isActive };
    saveDelegation(db, next);
    changes.delegations.push(next);
    return changes.toDelta();
  });
}

export function addCoachingSession(actor: Actor, input: Partial<CoachingSession>): Delta {
  return transaction(db => {
    const pip = getPip(db, str(input.pipId, 'pipId'));
    if (!pip) throw notFound(`PIP ${input.pipId} not found.`);
    const changes = new Changes(db);
    const session: CoachingSession = {
      id: newId('coach-sess'),
      pipId: pip.id,
      staffName: pip.staffName,
      coachId: input.coachId || pip.coachId || actor.user.id,
      coachName: input.coachName || pip.coachName || actor.user.name,
      sessionDate: str(input.sessionDate, 'sessionDate'),
      focusArea: str(input.focusArea, 'focusArea'),
      actionItems: str(input.actionItems, 'actionItems', false),
      strengthsObserved: str(input.strengthsObserved, 'strengthsObserved', false),
      challengesIdentified: str(input.challengesIdentified, 'challengesIdentified', false) || undefined,
      createdAt: new Date().toISOString(),
    };
    insertCoachingSession(db, session);
    changes.coachingSessions.push(session);
    return changes.toDelta();
  });
}

/** Manual HR audit entry (e.g. a compliance review). */
export function addHrLog(actor: Actor, input: Partial<HrGovernanceLog>): Delta {
  if (!input.actionType || !LOG_TYPES.includes(input.actionType)) throw badRequest(`actionType must be one of ${LOG_TYPES.join(', ')}.`);
  return transaction(db => {
    const pip = input.pipId ? getPip(db, input.pipId) : undefined;
    if (input.pipId && !pip) throw notFound(`PIP ${input.pipId} not found.`);
    const changes = new Changes(db);
    changes.log({
      pipId: pip?.id ?? '',
      staffName: pip?.staffName ?? str(input.staffName, 'staffName', false),
      actionType: input.actionType!,
      actionTitle: str(input.actionTitle, 'actionTitle'),
      details: str(input.details, 'details', false),
      previousState: input.previousState,
      newState: input.newState,
    }, actor);
    return changes.toDelta();
  });
}
