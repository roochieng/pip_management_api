import type { PipRecord, UploadRowValidation } from '../types.ts';

/**
 * Canonical field keys for a staged upload row, and the set of spreadsheet
 * header spellings that map onto each. Matching is case-insensitive and
 * whitespace/punctuation-insensitive so the business "Bulk Upload Example"
 * headers import cleanly even with minor variations.
 */
type UploadField =
  | 'region' | 'area' | 'dukaZone' | 'territory' | 'fullName' | 'sfid'
  | 'emailAddress' | 'role' | 'disciplinary' | 'managerName' | 'cc'
  | 'managerEmail' | 'pipStatus' | 'target' | 'date' | 'turnaround'
  | 'achieved' | 'variance';

const HEADER_ALIASES: Record<UploadField, string[]> = {
  region: ['region'],
  area: ['area'],
  dukaZone: ['dukazone', 'duka zone', 'zone'],
  territory: ['territory'],
  fullName: ['fullname', 'full name', 'name', 'staff name'],
  sfid: ['sfid', 'sf id', 'staff id', 'staffid'],
  emailAddress: ['emailaddress', 'email address', 'email', 'staff email'],
  role: ['role'],
  disciplinary: ['disciplinary', 'disciplinaries', 'disciplinary count'],
  managerName: ['managername', 'manager name'],
  cc: ['cc'],
  managerEmail: ['manager', 'manager email', 'manageremail'],
  pipStatus: ['pipstatus', 'pip status', 'status'],
  target: ['target'],
  date: ['date'],
  turnaround: ['turnaround', 'turn around'],
  achieved: ['achieved', 'achieved a the', 'achieved at the', 'achieved amount'],
  variance: ['variance'],
};

/** Normalise a header cell for tolerant matching. */
function normalizeHeader(h: string): string {
  return (h || '').toString().trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Strips thousands separators / currency symbols and returns a number. */
export function parseAmount(value: string | number | undefined): number {
  if (value === undefined || value === null) return 0;
  const cleaned = value.toString().replace(/[^0-9.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/** True when the string looks like a valid email address. */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((email || '').trim());
}

/**
 * Maps a single raw parsed CSV/XLSX record (header -> value) onto our
 * canonical UploadRowValidation shape. Unrecognised headers are ignored.
 */
export function mapRawRowToUploadRow(
  raw: Record<string, string>,
  index: number
): UploadRowValidation {
  // Build a lookup of normalized header -> value for this raw row.
  const byHeader: Record<string, string> = {};
  Object.keys(raw || {}).forEach(k => {
    byHeader[normalizeHeader(k)] = (raw[k] ?? '').toString().trim();
  });

  const get = (field: UploadField): string => {
    for (const alias of HEADER_ALIASES[field]) {
      if (byHeader[alias] !== undefined) return byHeader[alias];
    }
    return '';
  };

  return {
    id: `row-${Date.now()}-${index}`,
    region: get('region'),
    area: get('area'),
    dukaZone: get('dukaZone'),
    territory: get('territory'),
    fullName: get('fullName'),
    sfid: get('sfid'),
    emailAddress: get('emailAddress'),
    role: get('role') || 'Agent',
    disciplinary: get('disciplinary'),
    managerName: get('managerName'),
    cc: get('cc'),
    managerEmail: get('managerEmail'),
    pipStatus: get('pipStatus'),
    target: get('target'),
    date: get('date'),
    turnaround: get('turnaround'),
    achieved: get('achieved'),
    variance: get('variance'),
    errors: [],
    isDuplicateActivePip: false,
    status: 'valid',
  };
}

/**
 * Validates a staged row against business rules and existing PIP records,
 * returning a new row object with errors / duplicate flag / status populated.
 * Also recomputes Variance = Achieved - Target when both are numeric.
 */
export function validateUploadRow(
  row: UploadRowValidation,
  existingPips: PipRecord[]
): UploadRowValidation {
  const errors: { field: string; message: string }[] = [];

  if (!row.sfid || row.sfid.trim() === '') {
    errors.push({ field: 'sfid', message: 'SFID is mandatory.' });
  }

  if (!row.fullName || row.fullName.trim() === '') {
    errors.push({ field: 'fullName', message: 'Full Name is required.' });
  }

  if (!isValidEmail(row.emailAddress)) {
    errors.push({ field: 'emailAddress', message: 'Valid email required (name@domain).' });
  }

  if (row.managerEmail && !isValidEmail(row.managerEmail)) {
    errors.push({ field: 'managerEmail', message: 'Manager email is malformed.' });
  }

  if (!row.target || parseAmount(row.target) <= 0) {
    errors.push({ field: 'target', message: 'Target must be a positive amount.' });
  }

  // Duplicate active PIP by SFID (ignoring closed/rescinded records).
  // NOTE: a duplicate is NOT a blocking error. On commit the existing active PIP
  // is moved to "Extended" and the new intake is created as a "Draft" ("none")
  // until HR activates it. We only flag it here so the grid can surface it.
  const isDuplicate = !!row.sfid && existingPips.some(
    p => p.sfid.toLowerCase() === row.sfid.trim().toLowerCase()
      && p.pipStatus !== 'Complete' && p.pipStatus !== 'Rescinded'
  );

  // Recompute variance for display consistency when both figures are present.
  let variance = row.variance;
  if (row.target && row.achieved) {
    variance = (parseAmount(row.achieved) - parseAmount(row.target)).toLocaleString();
  }

  return {
    ...row,
    variance,
    errors,
    isDuplicateActivePip: isDuplicate,
    status: errors.length === 0 ? (row.status === 'valid' ? 'valid' : 'rectified') : 'invalid',
  };
}
