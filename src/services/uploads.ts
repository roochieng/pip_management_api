/**
 * HR bulk upload: stage spreadsheet rows, validate them, let HR fix them
 * inline, then commit valid rows into Draft PIPs (one active PIP per SFID).
 */
import { loadSampleUploads, transaction, type Db } from '../db/connection.ts';
import type { Actor } from '../auth.ts';
import { addDaysToDate, archiveCycle, CYCLE_DAYS, freshReviews, isActivePipStatus, todayISO } from '../domain.ts';
import { badRequest, notFound } from '../errors.ts';
import { clearUploadRows, deleteUploadRows, getUser, listPips, listUploadRows, newId, saveUploadRow } from '../repository.ts';
import type { PipRecord, UploadRowValidation } from '../types.ts';
import { Changes, type Delta } from './changes.ts';
import { runPipMutation } from './pips.ts';
import { mapRawRowToUploadRow, parseAmount, validateUploadRow } from './upload.ts';

/** Fields HR may correct inline in the upload fixer. */
export const EDITABLE_UPLOAD_FIELDS = [
  'region', 'area', 'dukaZone', 'territory', 'fullName', 'sfid', 'emailAddress', 'role',
  'disciplinary', 'managerName', 'cc', 'managerEmail', 'pipStatus', 'target', 'date',
  'turnaround', 'achieved', 'variance',
] as const;
type EditableField = (typeof EDITABLE_UPLOAD_FIELDS)[number];

const MAX_ROWS = 5000;

function summary(rows: UploadRowValidation[]) {
  return {
    total: rows.length,
    valid: rows.filter(r => r.status !== 'invalid').length,
    invalid: rows.filter(r => r.status === 'invalid').length,
  };
}

/** Replace the staging batch with freshly parsed spreadsheet rows. */
export function ingestUploadRows(rawRows: unknown): Delta<{ total: number; valid: number; invalid: number }> {
  if (!Array.isArray(rawRows)) throw badRequest('rows must be an array of objects (header -> value).');
  if (rawRows.length > MAX_ROWS) throw badRequest(`At most ${MAX_ROWS} rows per upload.`);
  return transaction(db => {
    const changes = new Changes(db);
    const pips = listPips(db);
    const batch = Date.now();
    const rows = rawRows
      .map((raw, i) => ({ ...mapRawRowToUploadRow((raw ?? {}) as Record<string, string>, i), id: `row-${batch}-${i}` }))
      .filter(r => r.sfid.trim() || r.fullName.trim())
      .map(r => validateUploadRow(r, pips));
    clearUploadRows(db);
    rows.forEach(r => saveUploadRow(db, r));
    changes.uploadsTouched();
    return changes.toDelta(summary(rows));
  });
}

/** Inline fix of one staged cell, then re-validate the row. */
export function rectifyUploadRow(rowId: string, field: string, value: unknown): Delta {
  if (!(EDITABLE_UPLOAD_FIELDS as readonly string[]).includes(field)) throw badRequest(`${field} is not an editable upload field.`);
  if (typeof value !== 'string') throw badRequest('value must be a string.');
  return transaction(db => {
    const changes = new Changes(db);
    const row = listUploadRows(db).find(r => r.id === rowId);
    if (!row) throw notFound(`Upload row ${rowId} not found.`);
    const edited: UploadRowValidation = { ...row, [field as EditableField]: value, status: 'rectified' };
    saveUploadRow(db, validateUploadRow(edited, listPips(db)));
    changes.uploadsTouched();
    return changes.toDelta();
  });
}

/** Load the sample staging batch (demo / training). */
export function loadSampleUploadBatch(): Delta {
  return transaction(db => {
    const changes = new Changes(db);
    loadSampleUploads(db);
    changes.uploadsTouched();
    return changes.toDelta();
  });
}

/** Cycle figures, targets and progress derived from an upload row. */
function fromRow(row: UploadRowValidation) {
  const startDate = row.date && !Number.isNaN(Date.parse(row.date)) ? row.date : todayISO();
  const turnaround = Number(row.turnaround);
  const turnaroundDays = turnaround > 0 && turnaround <= 365 ? turnaround : CYCLE_DAYS;
  const targetAmount = parseAmount(row.target);
  const achievedAmount = parseAmount(row.achieved);
  return {
    startDate,
    endDate: addDaysToDate(startDate, CYCLE_DAYS),
    targetAmount,
    achievedAmount,
    targets: {
      sopComplianceRequired: true,
      targetTurnaroundDays: turnaroundDays,
      creditEnrollmentTargetKes: targetAmount || 500000,
      weeklyConversionAvgPct: 25,
      weeklyClientVisitsCount: 20,
    },
    progress: {
      creditEnrollmentCurrentKes: achievedAmount,
      weeklyConversionAvgPct: 0,
      weeklyClientVisitsCount: 0,
      sopCompliancePassed: true,
    },
  };
}

/**
 * Resolve the sheet's manager to a manager user: by email first, then by name.
 * Unmatched managers keep the sheet's name/email with no linked user (HR can
 * realign them from Staff Alignment).
 */
function managerFor(db: Db, email: string, name: string) {
  const byEmail = email
    ? db.prepare("SELECT id FROM users WHERE role = 'manager' AND lower(email) = lower(?)").get(email.trim())
    : undefined;
  const byName = !byEmail && name
    ? db.prepare("SELECT id FROM users WHERE role = 'manager' AND lower(name) = lower(?)").get(name.trim())
    : undefined;
  const row = (byEmail ?? byName) as { id: string } | undefined;
  return row ? getUser(db, row.id) : undefined;
}

/**
 * Commit selected valid rows. A row whose SFID already has a non-terminal PIP
 * is MERGED into that record (current cycle archived as Extended, a fresh Draft
 * cycle replaces it). New SFIDs become new Draft PIPs.
 */
export function commitUploadRows(actor: Actor, rowIds: unknown): Delta<{ added: number; merged: number }> {
  if (!Array.isArray(rowIds) || !rowIds.every(id => typeof id === 'string')) throw badRequest('rowIds must be an array of strings.');
  return runPipMutation((db, changes) => {
    const selected = new Set(rowIds as string[]);
    const rows = listUploadRows(db).filter(r => selected.has(r.id) && r.errors.length === 0);
    if (rows.length === 0) return { added: 0, merged: 0 };

    const activeBySfid = new Map<string, PipRecord>();
    listPips(db).forEach(p => { if (isActivePipStatus(p.pipStatus)) activeBySfid.set(p.sfid.toLowerCase(), p); });

    const at = new Date().toISOString();
    let added = 0;
    let merged = 0;
    // Later rows for the same SFID win, matching the spreadsheet order.
    const mergeTargets = new Map<string, { pip: PipRecord; row: UploadRowValidation }>();

    for (const row of rows) {
      const existing = activeBySfid.get(row.sfid.trim().toLowerCase());
      if (existing) {
        mergeTargets.set(existing.id, { pip: existing, row });
        continue;
      }
      const b = fromRow(row);
      const mgr = managerFor(db, row.managerEmail, row.managerName);
      const rm = mgr?.reportsToId ? getUser(db, mgr.reportsToId) : undefined;
      const pip: PipRecord = {
        id: newId('pip'),
        sfid: row.sfid.trim(),
        staffId: newId('usr'),
        staffName: row.fullName,
        staffEmail: row.emailAddress,
        region: row.region || mgr?.region || '',
        area: row.area || undefined,
        dukaZone: row.dukaZone || undefined,
        territory: row.territory || undefined,
        role: row.role || 'Agent',
        subjectRole: 'staff',
        disciplinaryCount: row.disciplinary ? Number(row.disciplinary) || 0 : 0,
        ccEmail: row.cc || undefined,
        managerId: mgr?.id ?? '',
        managerName: mgr?.name ?? row.managerName,
        managerEmail: mgr?.email ?? row.managerEmail,
        regionalManagerId: rm?.id ?? '',
        regionalManagerName: rm?.name ?? '',
        regionalManagerEmail: rm?.email ?? '',
        performanceArea: 'Enrollment',
        pipStatus: 'Draft',
        lifecycleStage: 'Pull-Up 1',
        cycleStartDate: b.startDate,
        cycleEndDate: b.endDate,
        targetAmountKes: b.targetAmount,
        achievedAmountKes: b.achievedAmount,
        varianceKes: b.achievedAmount - b.targetAmount,
        targets: b.targets,
        currentProgress: b.progress,
        reviews: freshReviews(b.startDate),
        createdAt: at,
        updatedAt: at,
      };
      changes.savePip(pip);
      activeBySfid.set(pip.sfid.toLowerCase(), pip);
      added++;
    }

    for (const { pip: p, row } of mergeTargets.values()) {
      const b = fromRow(row);
      changes.savePip({
        ...p,
        staffName: row.fullName || p.staffName,
        staffEmail: row.emailAddress || p.staffEmail,
        region: row.region || p.region,
        area: row.area || p.area,
        dukaZone: row.dukaZone || p.dukaZone,
        territory: row.territory || p.territory,
        disciplinaryCount: row.disciplinary ? Number(row.disciplinary) || 0 : p.disciplinaryCount,
        pipStatus: 'Draft',
        lifecycleStage: 'Pull-Up 1',
        outcome: undefined,
        isExtended: true,
        extensionCount: (p.extensionCount || 0) + 1,
        targetAmountKes: b.targetAmount,
        achievedAmountKes: b.achievedAmount,
        varianceKes: b.achievedAmount - b.targetAmount,
        targets: b.targets,
        currentProgress: b.progress,
        cycleStartDate: b.startDate,
        cycleEndDate: b.endDate,
        reviews: freshReviews(b.startDate),
        historicalCycles: [
          archiveCycle(p, 'Extended', `Superseded by a new upload for SFID ${p.sfid}.`, CYCLE_DAYS, newId('cycle')),
          ...(p.historicalCycles || []),
        ],
        updatedAt: at,
      });
      changes.log({
        pipId: p.id,
        staffName: p.staffName,
        actionType: 'extension',
        actionTitle: 'New Upload Merged into Existing PIP',
        details: `New intake for SFID ${p.sfid} merged into the existing record: prior cycle archived as Extended; a fresh Draft cycle awaits HR activation.`,
        previousState: p.pipStatus,
        newState: `Draft (was ${p.pipStatus})`,
      }, actor);
      merged++;
    }

    deleteUploadRows(db, rows.map(r => r.id));
    changes.uploadsTouched();
    return { added: added + merged, merged };
  });
}
