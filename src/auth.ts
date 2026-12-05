/**
 * Caller identity and role-based access control.
 *
 * Until SSO is wired in, the frontend sends the id of the persona it is acting
 * as in the `X-Actor-Id` header. The API resolves that user from the database
 * and enforces every permission server-side, so the browser is never the only
 * gatekeeper. Replacing the header with a verified token (e.g. Google
 * Workspace / SuccessFactors SSO) only changes `resolveActor`.
 */
import type { NextFunction, Request, Response } from 'express';
import { getDb } from './db/connection.ts';
import { todayISO } from './domain.ts';
import { forbidden, unauthorized } from './errors.ts';
import { getUser, listDelegations } from './repository.ts';
import type { DelegationRule, UserProfile, UserRole } from './types.ts';

export interface Actor {
  user: UserProfile;
  /** An active, in-window delegation naming this user as the delegate. */
  delegation?: DelegationRule;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: Actor;
    }
  }
}

export function activeDelegationFor(userId: string, delegations: DelegationRule[], today = todayISO()): DelegationRule | undefined {
  return delegations.find(d => d.isActive && d.delegateId === userId && d.startDate <= today && today <= d.endDate);
}

export async function resolveActor(userId: string | undefined): Promise<Actor | undefined> {
  if (!userId) return undefined;
  const db = await getDb();
  const user = await getUser(db, userId);
  if (!user) return undefined;
  return { user, delegation: activeDelegationFor(user.id, await listDelegations(db)) };
}

/** Express middleware: attach req.actor or reject with 401. */
export function requireActor(req: Request, _res: Response, next: NextFunction): void {
  resolveActor(req.header('x-actor-id') || undefined)
    .then(actor => {
      if (!actor) return next(unauthorized('Missing or unknown X-Actor-Id header.'));
      req.actor = actor;
      next();
    })
    .catch(next);
}

export function actorOf(req: Request): Actor {
  if (!req.actor) throw unauthorized('No actor on request.');
  return req.actor;
}

// ---------------------------------------------------------------------------
// Permissions (mirror the UI flags; the API is the source of truth)
// ---------------------------------------------------------------------------
const is = (a: Actor, ...roles: UserRole[]) => roles.includes(a.user.role);

/** An active RM delegate holds that RM's full authority for the window. */
export const actsAsRm = (a: Actor) => is(a, 'regional_manager') || !!a.delegation;

export const can = {
  /** Confidential RM channel: strictly HR and RMs (and active RM delegates). */
  viewConfidential: (a: Actor) => is(a, 'hr_admin') || actsAsRm(a),
  /** HR governance: uploads, activation, extension, rescission, coach + manager assignment. */
  manageLifecycle: (a: Actor) => is(a, 'hr_admin'),
  submitManagerReview: (a: Actor) => is(a, 'manager', 'hr_admin'),
  submitStaffReflection: (a: Actor) => is(a, 'staff', 'hr_admin'),
  /** Coaches may hold AC authority when the coach is also the AC. */
  submitAcReview: (a: Actor) => is(a, 'area_coordinator', 'coach', 'hr_admin'),
  submitRmReview: (a: Actor) => is(a, 'hr_admin') || actsAsRm(a),
  logCoachingSession: (a: Actor) => is(a, 'coach', 'area_coordinator', 'regional_manager', 'hr_admin'),
  manageDelegations: (a: Actor) => is(a, 'hr_admin') || actsAsRm(a),
};

export function assertCan(allowed: boolean, action: string): void {
  if (!allowed) throw forbidden(`Your role is not allowed to ${action}.`);
}
