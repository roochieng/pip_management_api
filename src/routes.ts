/**
 * REST routes. Reads return domain objects; every write returns a Delta
 * (the records it changed) so the client can patch its state in place.
 */
import { Router, type Request } from 'express';
import { actorOf, assertCan, can, requireActor } from './auth.ts';
import { buildDatabase, closeDb, getDb } from './db/connection.ts';
import { config } from './config.ts';
import { isISODate, isPullUpStage } from './domain.ts';
import { badRequest, forbidden, notFound } from './errors.ts';
import * as repo from './repository.ts';
import * as pips from './services/pips.ts';
import * as uploads from './services/uploads.ts';
import * as gov from './services/governance.ts';
import type { PullUpStage } from './types.ts';

export const router = Router();

router.get('/health', (_req, res) => {
  getDb().prepare('SELECT 1').get();
  res.json({ status: 'ok' });
});

// Everything below needs a known caller.
router.use('/api', requireActor);

const stageParam = (req: Request): PullUpStage => {
  if (!isPullUpStage(req.params.stage)) throw badRequest('stage must be one of pullUp1, pullUp2, pullUp3, final.');
  return req.params.stage;
};

const optionalDate = (v: unknown): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (!isISODate(v)) throw badRequest('startDate must be YYYY-MM-DD.');
  return v;
};

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Who the API thinks the caller is, plus any active RM delegation. */
router.get('/api/me', (req, res) => {
  const actor = actorOf(req);
  res.json({ user: actor.user, delegation: actor.delegation ?? null });
});

/**
 * Everything the SPA needs on load. Confidential RM notes are only included
 * for HR, RMs and active RM delegates.
 */
router.get('/api/bootstrap', (req, res) => {
  const actor = actorOf(req);
  const db = getDb();
  const users: Record<string, ReturnType<typeof repo.listUsers>[number]> = {};
  repo.listUsers(db).forEach(u => { users[u.id] = u; });
  res.json({
    users,
    coaches: repo.listCoaches(db),
    pips: repo.listPips(db),
    confidentialNotes: can.viewConfidential(actor) ? repo.listConfidentialNotes(db) : {},
    delegations: repo.listDelegations(db),
    coachingSessions: repo.listCoachingSessions(db),
    hrLogs: repo.listHrLogs(db),
    uploadRows: can.manageLifecycle(actor) ? repo.listUploadRows(db) : [],
  });
});

router.get('/api/users', (_req, res) => res.json(repo.listUsers(getDb())));
router.get('/api/coaches', (_req, res) => res.json(repo.listCoaches(getDb())));
router.get('/api/pips', (_req, res) => res.json(repo.listPips(getDb())));
router.get('/api/pips/:id', (req, res) => {
  const pip = repo.getPip(getDb(), req.params.id);
  if (!pip) throw notFound(`PIP ${req.params.id} not found.`);
  res.json(pip);
});
router.get('/api/delegations', (_req, res) => res.json(repo.listDelegations(getDb())));
router.get('/api/coaching-sessions', (_req, res) => res.json(repo.listCoachingSessions(getDb())));
router.get('/api/hr-logs', (_req, res) => res.json(repo.listHrLogs(getDb())));
router.get('/api/confidential-notes', (req, res) => {
  assertCan(can.viewConfidential(actorOf(req)), 'view confidential notes');
  res.json(repo.listConfidentialNotes(getDb()));
});
router.get('/api/uploads', (req, res) => {
  assertCan(can.manageLifecycle(actorOf(req)), 'view the upload staging area');
  res.json(repo.listUploadRows(getDb()));
});

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------
router.post('/api/pips/:id/reviews/:stage/manager', (req, res) => {
  const actor = actorOf(req);
  assertCan(can.submitManagerReview(actor), 'submit manager assessments');
  res.json(pips.submitManagerReview(actor, req.params.id, stageParam(req), req.body ?? {}));
});

router.post('/api/pips/:id/reviews/:stage/reflection', (req, res) => {
  const actor = actorOf(req);
  assertCan(can.submitStaffReflection(actor), 'submit staff reflections');
  res.json(pips.submitStaffReflection(actor, req.params.id, stageParam(req), req.body?.reflection));
});

router.post('/api/pips/:id/reviews/:stage/ac', (req, res) => {
  const actor = actorOf(req);
  assertCan(can.submitAcReview(actor), 'submit Area Coordinator reviews');
  res.json(pips.submitAcReview(actor, req.params.id, stageParam(req), req.body?.notes));
});

router.post('/api/pips/:id/reviews/:stage/rm', (req, res) => {
  const actor = actorOf(req);
  assertCan(can.submitRmReview(actor), 'submit Regional Manager reviews');
  res.json(pips.submitRmReview(actor, req.params.id, stageParam(req), req.body?.notes));
});

router.put('/api/pips/:id/confidential-note', (req, res) => {
  const actor = actorOf(req);
  assertCan(can.viewConfidential(actor), 'write confidential notes');
  res.json(gov.upsertConfidentialNote(actor, req.params.id, req.body ?? {}));
});

// ---------------------------------------------------------------------------
// HR lifecycle & alignment
// ---------------------------------------------------------------------------
const hrOnly = (req: Request, action: string) => {
  const actor = actorOf(req);
  assertCan(can.manageLifecycle(actor), action);
  return actor;
};

router.post('/api/pips/bulk-activate', (req, res) => {
  const actor = hrOnly(req, 'activate PIPs');
  const ids = req.body?.pipIds;
  if (!Array.isArray(ids) || !ids.every(i => typeof i === 'string')) throw badRequest('pipIds must be an array of strings.');
  res.json(pips.bulkActivatePips(actor, ids, optionalDate(req.body?.startDate)));
});

router.post('/api/pips/:id/activate', (req, res) => {
  const actor = hrOnly(req, 'activate PIPs');
  res.json(pips.activatePip(actor, req.params.id, optionalDate(req.body?.startDate)));
});

router.post('/api/pips/:id/rescind', (req, res) => {
  const actor = hrOnly(req, 'rescind PIPs');
  res.json(pips.rescindPip(actor, req.params.id, req.body?.reason));
});

router.post('/api/pips/:id/extend', (req, res) => {
  const actor = hrOnly(req, 'extend PIPs');
  res.json(pips.extendPip(actor, req.params.id, req.body?.carryForwardNotes, optionalDate(req.body?.startDate)));
});

router.post('/api/pips/:id/coach', (req, res) => {
  const actor = hrOnly(req, 'assign coaches');
  const coachId = req.body?.coachId;
  if (typeof coachId !== 'string' || !coachId) throw badRequest('coachId is required.');
  res.json(pips.assignCoach(actor, req.params.id, coachId, req.body?.override === true));
});

router.post('/api/coaches/auto-assign', (req, res) => {
  hrOnly(req, 'run coach auto-assignment');
  res.json(pips.autoAssignCoaches());
});

router.post('/api/pips/:id/transfer', (req, res) => {
  const actor = hrOnly(req, 'transfer staff between managers');
  const managerId = req.body?.managerId;
  if (typeof managerId !== 'string' || !managerId) throw badRequest('managerId is required.');
  const region = typeof req.body?.region === 'string' && req.body.region ? req.body.region : undefined;
  res.json(pips.transferStaffManager(actor, req.params.id, managerId, region));
});

router.post('/api/hr-logs', (req, res) => {
  const actor = hrOnly(req, 'write audit entries');
  res.json(gov.addHrLog(actor, req.body ?? {}));
});

// ---------------------------------------------------------------------------
// Bulk upload
// ---------------------------------------------------------------------------
router.post('/api/uploads', (req, res) => {
  hrOnly(req, 'upload PIP lists');
  res.json(uploads.ingestUploadRows(req.body?.rows));
});

router.patch('/api/uploads/:rowId', (req, res) => {
  hrOnly(req, 'edit upload rows');
  res.json(uploads.rectifyUploadRow(req.params.rowId, req.body?.field, req.body?.value));
});

router.post('/api/uploads/commit', (req, res) => {
  const actor = hrOnly(req, 'commit uploads');
  res.json(uploads.commitUploadRows(actor, req.body?.rowIds));
});

router.post('/api/uploads/sample', (req, res) => {
  hrOnly(req, 'load the sample upload batch');
  res.json(uploads.loadSampleUploadBatch());
});

// ---------------------------------------------------------------------------
// Delegations & coaching
// ---------------------------------------------------------------------------
router.post('/api/delegations', (req, res) => {
  assertCan(can.manageDelegations(actorOf(req)), 'create delegations');
  res.json(gov.createDelegation(req.body ?? {}));
});

router.post('/api/delegations/:id/toggle', (req, res) => {
  assertCan(can.manageDelegations(actorOf(req)), 'change delegations');
  res.json(gov.toggleDelegation(req.params.id));
});

router.post('/api/coaching-sessions', (req, res) => {
  const actor = actorOf(req);
  assertCan(can.logCoachingSession(actor), 'log coaching sessions');
  res.json(gov.addCoachingSession(actor, req.body ?? {}));
});

// ---------------------------------------------------------------------------
// Admin (local development / demos only)
// ---------------------------------------------------------------------------
router.post('/api/admin/reset', (_req, res) => {
  if (!config.allowReset) throw forbidden('Reset is disabled on this server (ALLOW_RESET=false).');
  closeDb();
  buildDatabase(config.dbPath);
  pips.autoAssignCoaches();
  res.json({ status: 'reset' });
});
