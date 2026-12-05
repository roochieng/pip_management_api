/**
 * Collects everything a mutation changed so the response can tell the client
 * exactly which records to update (no full reload needed).
 */
import type { Db } from '../db/connection.ts';
import { insertHrLog, listUploadRows, newId, savePip } from '../repository.ts';
import type {
  CoachingSession, ConfidentialNote, DelegationRule, HrGovernanceLog, PipRecord, UploadRowValidation,
} from '../types.ts';
import type { Actor } from '../auth.ts';

/** Response body of every mutation: changed records plus an optional result. */
export interface Delta<R = unknown> {
  pips?: PipRecord[];
  hrLogs?: HrGovernanceLog[];
  confidentialNotes?: ConfidentialNote[];
  delegations?: DelegationRule[];
  coachingSessions?: CoachingSession[];
  /** When present, the complete current staging batch (replaces the client's copy). */
  uploadRows?: UploadRowValidation[];
  result?: R;
}

export class Changes {
  private pips = new Map<string, PipRecord>();
  private hrLogs: HrGovernanceLog[] = [];
  confidentialNotes: ConfidentialNote[] = [];
  delegations: DelegationRule[] = [];
  coachingSessions: CoachingSession[] = [];
  private uploadsChanged = false;

  constructor(private db: Db) {}

  /** Persist a PIP and record it as changed. */
  async savePip(pip: PipRecord): Promise<void> {
    await savePip(this.db, pip);
    this.pips.set(pip.id, pip);
  }

  /** Append an audit entry, attributed to `actor` (or the system when absent). */
  async log(
    entry: Omit<HrGovernanceLog, 'id' | 'timestamp' | 'performedBy' | 'performedByEmail'>,
    actor?: Actor,
  ): Promise<HrGovernanceLog> {
    const log: HrGovernanceLog = {
      ...entry,
      performedBy: actor ? actor.user.name : 'System (Auto-Assign)',
      performedByEmail: actor ? actor.user.email : 'system@tupande.local',
      id: newId('hr-log'),
      timestamp: new Date().toISOString(),
    };
    await insertHrLog(this.db, log);
    this.hrLogs.unshift(log);
    return log;
  }

  uploadsTouched(): void {
    this.uploadsChanged = true;
  }

  async toDelta<R>(result?: R): Promise<Delta<R>> {
    const d: Delta<R> = {};
    if (this.pips.size) d.pips = [...this.pips.values()];
    if (this.hrLogs.length) d.hrLogs = this.hrLogs;
    if (this.confidentialNotes.length) d.confidentialNotes = this.confidentialNotes;
    if (this.delegations.length) d.delegations = this.delegations;
    if (this.coachingSessions.length) d.coachingSessions = this.coachingSessions;
    if (this.uploadsChanged) d.uploadRows = await listUploadRows(this.db);
    if (result !== undefined) d.result = result;
    return d;
  }
}
