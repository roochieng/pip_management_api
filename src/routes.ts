/**
 * REST routes. Reads return domain objects; every write returns a Delta
 * (the records it changed) so the client can patch its state in place.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { actorOf, assertCan, can, requireActor } from './auth.ts';
import { getDb, rebuildDatabase } from './db/connection.ts';
import { config } from './config.ts';
import { isISODate, isPullUpStage } from './domain.ts';
import { badRequest, forbidden, notFound } from './errors.ts';
import * as repo from './repository.ts';
import * as pips from './services/pips.ts';
import * as uploads from './services/uploads.ts';
import * as gov from './services/governance.ts';
import type { PullUpStage, UserProfile } from './types.ts';

export const router = Router();

/**
 * Express 4 does not catch rejected promises: wrap every async handler so
 * errors (validation, 403, 404, database) reach the error middleware.
 */
type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;
const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve()
    .then(() => fn(req, res))
    .catch(next);
};

/** Send whatever the handler resolves to as JSON. */
const json = (fn: (req: Request) => Promise<unknown> | unknown) =>
  h(async (req, res) => { res.json(await fn(req)); });

router.get('/health', h(async (_req, res) => {
  await (await getDb()).query('SELECT 1');
  res.json({ status: 'ok' });
}));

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
router.get('/api/me', json(req => {
  const actor = actorOf(req);
  return { user: actor.user, delegation: actor.delegation ?? null };
}));

/**
 * Everything the SPA needs on load. Confidential RM notes are only included
 * for HR, RMs and active RM delegates.
 */
router.get('/api/bootstrap', json(async req => {
  const actor = actorOf(req);
  const db = await getDb();
  const [userList, coaches, pipList, notes, delegations, coachingSessions, hrLogs, uploadRows] = await Promise.all([
    repo.listUsers(db),
    repo.listCoaches(db),
    repo.listPips(db),
    can.viewConfidential(actor) ? repo.listConfidentialNotes(db) : Promise.resolve({}),
    repo.listDelegations(db),
    repo.listCoachingSessions(db),
    repo.listHrLogs(db),
    can.manageLifecycle(actor) ? repo.listUploadRows(db) : Promise.resolve([]),
  ]);
  const users: Record<string, UserProfile> = {};
  userList.forEach(u => { users[u.id] = u; });
  return { users, coaches, pips: pipList, confidentialNotes: notes, delegations, coachingSessions, hrLogs, uploadRows };
}));

router.get('/api/users', json(async () => repo.listUsers(await getDb())));
router.get('/api/coaches', json(async () => repo.listCoaches(await getDb())));
router.get('/api/pips', json(async () => repo.listPips(await getDb())));
router.get('/api/pips/:id', json(async req => {
  const pip = await repo.getPip(await getDb(), req.params.id);
  if (!pip) throw notFound(`PIP ${req.params.id} not found.`);
  return pip;
}));
router.get('/api/delegations', json(async () => repo.listDelegations(await getDb())));
router.get('/api/coaching-sessions', json(async () => repo.listCoachingSessions(await getDb())));
router.get('/api/hr-logs', json(async () => repo.listHrLogs(await getDb())));
router.get('/api/confidential-notes', json(async req => {
  assertCan(can.viewConfidential(actorOf(req)), 'view confidential notes');
  return repo.listConfidentialNotes(await getDb());
}));
router.get('/api/uploads', json(async req => {
  assertCan(can.manageLifecycle(actorOf(req)), 'view the upload staging area');
  return repo.listUploadRows(await getDb());
}));

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------
router.post('/api/pips/:id/reviews/:stage/manager', json(req => {
  const actor = actorOf(req);
  assertCan(can.submitManagerReview(actor), 'submit manager assessments');
  return pips.submitManagerReview(actor, req.params.id, stageParam(req), req.body ?? {});
}));

router.post('/api/pips/:id/reviews/:stage/reflection', json(req => {
  const actor = actorOf(req);
  assertCan(can.submitStaffReflection(actor), 'submit staff reflections');
  return pips.submitStaffReflection(actor, req.params.id, stageParam(req), req.body?.reflection);
}));

router.post('/api/pips/:id/reviews/:stage/ac', json(req => {
  const actor = actorOf(req);
  assertCan(can.submitAcReview(actor), 'submit Area Coordinator reviews');
  return pips.submitAcReview(actor, req.params.id, stageParam(req), req.body?.notes);
}));

router.post('/api/pips/:id/reviews/:stage/rm', json(req => {
  const actor = actorOf(req);
  assertCan(can.submitRmReview(actor), 'submit Regional Manager reviews');
  return pips.submitRmReview(actor, req.params.id, stageParam(req), req.body?.notes);
}));

router.put('/api/pips/:id/confidential-note', json(req => {
  const actor = actorOf(req);
  assertCan(can.viewConfidential(actor), 'write confidential notes');
  return gov.upsertConfidentialNote(actor, req.params.id, req.body ?? {});
}));

// ---------------------------------------------------------------------------
// HR lifecycle & alignment
// ---------------------------------------------------------------------------
const hrOnly = (req: Request, action: string) => {
  const actor = actorOf(req);
  assertCan(can.manageLifecycle(actor), action);
  return actor;
};

router.post('/api/pips/bulk-activate', json(req => {
  const actor = hrOnly(req, 'activate PIPs');
  const ids = req.body?.pipIds;
  if (!Array.isArray(ids) || !ids.every(i => typeof i === 'string')) throw badRequest('pipIds must be an array of strings.');
  return pips.bulkActivatePips(actor, ids, optionalDate(req.body?.startDate));
}));

router.post('/api/pips/:id/activate', json(req => {
  const actor = hrOnly(req, 'activate PIPs');
  return pips.activatePip(actor, req.params.id, optionalDate(req.body?.startDate));
}));

router.post('/api/pips/:id/rescind', json(req => {
  const actor = hrOnly(req, 'rescind PIPs');
  return pips.rescindPip(actor, req.params.id, req.body?.reason);
}));

router.post('/api/pips/:id/extend', json(req => {
  const actor = hrOnly(req, 'extend PIPs');
  return pips.extendPip(actor, req.params.id, req.body?.carryForwardNotes, optionalDate(req.body?.startDate));
}));

router.post('/api/pips/:id/coach', json(req => {
  const actor = hrOnly(req, 'assign coaches');
  const coachId = req.body?.coachId;
  if (typeof coachId !== 'string' || !coachId) throw badRequest('coachId is required.');
  return pips.assignCoach(actor, req.params.id, coachId, req.body?.override === true);
}));

router.post('/api/coaches/auto-assign', json(req => {
  hrOnly(req, 'run coach auto-assignment');
  return pips.autoAssignCoaches();
}));

router.post('/api/pips/:id/transfer', json(req => {
  const actor = hrOnly(req, 'transfer staff between managers');
  const managerId = req.body?.managerId;
  if (typeof managerId !== 'string' || !managerId) throw badRequest('managerId is required.');
  const region = typeof req.body?.region === 'string' && req.body.region ? req.body.region : undefined;
  return pips.transferStaffManager(actor, req.params.id, managerId, region);
}));

router.post('/api/hr-logs', json(req => {
  const actor = hrOnly(req, 'write audit entries');
  return gov.addHrLog(actor, req.body ?? {});
}));

// ---------------------------------------------------------------------------
// Bulk upload
// ---------------------------------------------------------------------------
router.post('/api/uploads', json(req => {
  hrOnly(req, 'upload PIP lists');
  return uploads.ingestUploadRows(req.body?.rows);
}));

router.patch('/api/uploads/:rowId', json(req => {
  hrOnly(req, 'edit upload rows');
  return uploads.rectifyUploadRow(req.params.rowId, req.body?.field, req.body?.value);
}));

router.post('/api/uploads/commit', json(req => {
  const actor = hrOnly(req, 'commit uploads');
  return uploads.commitUploadRows(actor, req.body?.rowIds);
}));

router.post('/api/uploads/sample', json(req => {
  hrOnly(req, 'load the sample upload batch');
  return uploads.loadSampleUploadBatch();
}));

// ---------------------------------------------------------------------------
// Delegations & coaching
// ---------------------------------------------------------------------------
router.post('/api/delegations', json(req => {
  assertCan(can.manageDelegations(actorOf(req)), 'create delegations');
  return gov.createDelegation(req.body ?? {});
}));

router.post('/api/delegations/:id/toggle', json(req => {
  assertCan(can.manageDelegations(actorOf(req)), 'change delegations');
  return gov.toggleDelegation(req.params.id);
}));

router.post('/api/coaching-sessions', json(req => {
  const actor = actorOf(req);
  assertCan(can.logCoachingSession(actor), 'log coaching sessions');
  return gov.addCoachingSession(actor, req.body ?? {});
}));

// ---------------------------------------------------------------------------
// Admin (local development / demos only)
// ---------------------------------------------------------------------------
router.post('/api/admin/reset', json(async () => {
  if (!config.allowReset) throw forbidden('Reset is disabled on this server (ALLOW_RESET=false).');
  await rebuildDatabase({ seed: true });
  await pips.autoAssignCoaches();
  return { status: 'reset' };
}));
