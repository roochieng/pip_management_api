/**
 * End-to-end tests against a throwaway database built from the seed data.
 * Run with `npm test`.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// In-memory embedded Postgres by default. Set TEST_DATABASE_URL to run the
// suite against a real (disposable!) PostgreSQL database: it is wiped and reseeded.
// DATABASE_URL is pinned here so a developer's .env never points tests at real data.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || '';
process.env.PGLITE_DIR = 'memory://';
process.env.ALLOW_RESET = 'true';

const HR = 'usr-hr-01';
const MANAGER = 'usr-mgr-01';
const STAFF = 'usr-stf-01';
const AC = 'usr-ac-01';
const COACH = 'usr-coach-01';

let server: Server;
let base = '';

async function call(method: string, url: string, actor?: string, body?: unknown) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(actor ? { 'X-Actor-Id': actor } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json as any };
}

before(async () => {
  const { rebuildDatabase } = await import('../src/db/connection.ts');
  await rebuildDatabase({ seed: true });
  const { createApp } = await import('../src/app.ts');
  server = createApp().listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  const { closeDb } = await import('../src/db/connection.ts');
  await new Promise(r => server.close(r));
  await closeDb();
});

describe('access', () => {
  it('reports health without an actor', async () => {
    const r = await call('GET', '/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'ok');
  });

  it('rejects API calls without a known actor', async () => {
    assert.equal((await call('GET', '/api/pips')).status, 401);
    assert.equal((await call('GET', '/api/pips', 'nobody')).status, 401);
  });

  it('bootstraps the full dataset for HR', async () => {
    const r = await call('GET', '/api/bootstrap', HR);
    assert.equal(r.status, 200);
    assert.ok(r.body.pips.length >= 6);
    assert.ok(Object.keys(r.body.users).includes(HR));
    assert.ok(Object.keys(r.body.confidentialNotes).length > 0);
    assert.ok(r.body.uploadRows.length > 0);
  });

  it('hides confidential notes and upload staging from managers', async () => {
    const r = await call('GET', '/api/bootstrap', MANAGER);
    assert.deepEqual(r.body.confidentialNotes, {});
    assert.deepEqual(r.body.uploadRows, []);
    assert.equal((await call('GET', '/api/confidential-notes', MANAGER)).status, 403);
  });

  it('blocks lifecycle actions for non-HR roles', async () => {
    assert.equal((await call('POST', '/api/pips/pip-101/rescind', MANAGER, { reason: 'x' })).status, 403);
  });
});

describe('upload → activate → review workflow', () => {
  let pipId = '';

  it('ingests, validates and rectifies rows', async () => {
    const ingest = await call('POST', '/api/uploads', HR, {
      rows: [
        { 'Full Name': 'Test Person', SFID: 'SF-TEST-1', 'Email Address': 'test.person@example.org', Target: '100,000', Achieved: '40,000', 'Manager Name': 'David Omondi', REGION: 'Western Region' },
        { 'Full Name': 'Broken Row', SFID: 'SF-TEST-2', 'Email Address': 'not-an-email', Target: '5000' },
        {},
      ],
    });
    assert.equal(ingest.status, 200);
    assert.deepEqual(ingest.body.result, { total: 2, valid: 1, invalid: 1 });
    const broken = ingest.body.uploadRows.find((r: any) => r.sfid === 'SF-TEST-2');
    assert.equal(broken.status, 'invalid');

    const fixed = await call('PATCH', `/api/uploads/${broken.id}`, HR, { field: 'emailAddress', value: 'broken.row@example.org' });
    assert.equal(fixed.status, 200);
    assert.equal(fixed.body.uploadRows.find((r: any) => r.id === broken.id).status, 'rectified');

    assert.equal((await call('PATCH', `/api/uploads/${broken.id}`, HR, { field: 'id', value: 'x' })).status, 400);
  });

  it('commits valid rows into Draft PIPs linked to the matching manager', async () => {
    const staged = (await call('GET', '/api/uploads', HR)).body;
    const row = staged.find((r: any) => r.sfid === 'SF-TEST-1');
    const commit = await call('POST', '/api/uploads/commit', HR, { rowIds: [row.id] });
    assert.equal(commit.status, 200);
    assert.equal(commit.body.result.added, 1);
    const pip = commit.body.pips.find((p: any) => p.sfid === 'SF-TEST-1');
    assert.equal(pip.pipStatus, 'Draft');
    assert.equal(pip.managerId, MANAGER);
    assert.equal(pip.regionalManagerId, 'usr-rm-01');
    assert.ok(!commit.body.uploadRows.some((r: any) => r.id === row.id));
    pipId = pip.id;
  });

  it('activates a Draft PIP on a 4-week schedule and logs it', async () => {
    const r = await call('POST', `/api/pips/${pipId}/activate`, HR, { startDate: '2026-12-07' });
    assert.equal(r.status, 200);
    const pip = r.body.pips.find((p: any) => p.id === pipId);
    assert.equal(pip.pipStatus, 'Active');
    assert.equal(pip.cycleEndDate, '2027-01-04');
    assert.equal(pip.reviews.pullUp1.dueDate, '2026-12-14');
    assert.ok(r.body.hrLogs.some((l: any) => l.actionType === 'activation' && l.performedBy === 'Wanjiku Mwangi'));
    assert.equal((await call('POST', `/api/pips/${pipId}/activate`, HR, {})).status, 409);
  });

  it('locks a manager assessment and advances the lifecycle', async () => {
    const r = await call('POST', `/api/pips/${pipId}/reviews/pullUp1/manager`, MANAGER, { rating: 3, feedback: 'Steady progress.' });
    assert.equal(r.status, 200);
    const pip = r.body.pips.find((p: any) => p.id === pipId);
    assert.equal(pip.reviews.pullUp1.isLocked, true);
    assert.equal(pip.lifecycleStage, 'Pull-Up 2');
    const again = await call('POST', `/api/pips/${pipId}/reviews/pullUp1/manager`, MANAGER, { rating: 4, feedback: 'Overwrite' });
    assert.equal(again.status, 409);
    assert.equal((await call('POST', `/api/pips/${pipId}/reviews/pullUp9/manager`, MANAGER, { rating: 3, feedback: 'x' })).status, 400);
  });

  it('locks the AC review once submitted', async () => {
    const r = await call('POST', `/api/pips/${pipId}/reviews/pullUp1/ac`, AC, { notes: 'Reviewed.' });
    assert.equal(r.status, 200);
    assert.equal(r.body.pips[0].reviews.pullUp1.areaCoordinatorLocked, true);
    assert.equal((await call('POST', `/api/pips/${pipId}/reviews/pullUp1/ac`, AC, { notes: 'Again' })).status, 409);
  });

  it('persists changes across reads', async () => {
    const pip = (await call('GET', `/api/pips/${pipId}`, COACH)).body;
    assert.equal(pip.reviews.pullUp1.managerFeedback, 'Steady progress.');
    assert.equal(pip.reviews.pullUp1.areaCoordinatorNotes, 'Reviewed.');
  });

  it('extends a PIP in place and archives the prior cycle', async () => {
    const r = await call('POST', `/api/pips/${pipId}/extend`, HR, { carryForwardNotes: 'Needs another cycle.', startDate: '2027-01-05' });
    assert.equal(r.status, 200);
    const pip = r.body.pips.find((p: any) => p.id === pipId);
    assert.equal(pip.pipStatus, 'Extended');
    assert.equal(pip.extensionCount, 1);
    assert.equal(pip.historicalCycles.length, 1);
    assert.equal(pip.reviews.pullUp1.isLocked, false);
  });

  it('rescinds and locks the record', async () => {
    const r = await call('POST', `/api/pips/${pipId}/rescind`, HR, { reason: 'Data error.' });
    assert.equal(r.status, 200);
    const pip = r.body.pips.find((p: any) => p.id === pipId);
    assert.equal(pip.pipStatus, 'Rescinded');
    assert.ok(['pullUp1', 'pullUp2', 'pullUp3', 'final'].every(s => pip.reviews[s].isLocked));
    assert.equal((await call('POST', `/api/pips/${pipId}/reviews/pullUp2/manager`, MANAGER, { rating: 3, feedback: 'x' })).status, 409);
  });
});

describe('other governance', () => {
  it('only lets staff reflect on their own PIP', async () => {
    assert.equal((await call('POST', '/api/pips/pip-101/reviews/pullUp1/reflection', STAFF, { reflection: 'Mine.' })).status, 200);
    assert.equal((await call('POST', '/api/pips/pip-102/reviews/pullUp1/reflection', STAFF, { reflection: 'Not mine.' })).status, 403);
  });

  it('writes confidential notes for RMs only', async () => {
    const body = { qualitativeEvaluation: 'Ok', extenuatingCircumstances: '', recommendation: 'Extend', quantitativeScore: 3 };
    assert.equal((await call('PUT', '/api/pips/pip-101/confidential-note', MANAGER, body)).status, 403);
    const r = await call('PUT', '/api/pips/pip-101/confidential-note', 'usr-rm-01', body);
    assert.equal(r.status, 200);
    assert.equal(r.body.confidentialNotes[0].recommendation, 'Extend');
  });

  it('creates and toggles delegations', async () => {
    const r = await call('POST', '/api/delegations', 'usr-rm-01', {
      regionalManagerId: 'usr-rm-01', delegateId: 'usr-drm-01', delegateRole: 'Deputy RM',
      startDate: '2026-12-01', endDate: '2026-12-31', reason: 'Leave',
    });
    assert.equal(r.status, 200);
    const id = r.body.delegations[0].id;
    const t = await call('POST', `/api/delegations/${id}/toggle`, 'usr-rm-01');
    assert.equal(t.body.delegations[0].isActive, false);
  });

  it('transfers staff to a real manager only', async () => {
    assert.equal((await call('POST', '/api/pips/pip-102/transfer', HR, { managerId: STAFF })).status, 400);
    const r = await call('POST', '/api/pips/pip-102/transfer', HR, { managerId: 'usr-mgr-02' });
    assert.equal(r.status, 200);
    assert.equal(r.body.pips.find((p: any) => p.id === 'pip-102').managerName, 'Beatrice Ndinda');
  });

  it('resets to the seed data', async () => {
    assert.equal((await call('POST', '/api/admin/reset', HR)).status, 200);
    const pip = (await call('GET', '/api/pips/pip-102', HR)).body;
    assert.equal(pip.managerId, MANAGER);
  });
});
