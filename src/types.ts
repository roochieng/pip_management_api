export type UserRole = 
  | 'hr_admin' 
  | 'regional_manager' 
  | 'area_coordinator' 
  | 'manager' 
  | 'coach' 
  | 'staff';

export type PerformanceArea = 'Enrollment' | 'Repayment';

/**
 * Overall PIP status (one dimension of two).
 * - Draft     : created, not yet activated.
 * - Active    : in an active first cycle.
 * - Extended  : active, but a carry-forward of a previous cycle (extensionCount > 0).
 * - Complete  : the final assessment has been submitted (see `outcome` for pass/fail).
 * - Rescinded : voided and locked (immutable).
 */
export type PipStatus =
  | 'Draft'
  | 'Active'
  | 'Extended'
  | 'Complete'
  | 'Rescinded';

/** Lifecycle stage (the second status dimension) within an active cycle. */
export type LifecycleStage =
  | 'Pull-Up 1'
  | 'Pull-Up 2'
  | 'Pull-Up 3'
  | 'Assessment';

/** Outcome recorded once a PIP reaches Complete. */
export type PipOutcome = 'Met' | 'Not Met';

export type PullUpStage = 'pullUp1' | 'pullUp2' | 'pullUp3' | 'final';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar?: string;
  region: string;
  title: string;
  reportsToId?: string;
}

/**
 * Effective status of a coach.
 * - 'Available'   : has spare capacity and is active.
 * - 'At Capacity' : holds the maximum number of concurrent assignees (derived
 *                   from the live caseload; a coach may take at most 3).
 * - 'Unavailable' : manually taken out of rotation (e.g. leave).
 */
export type CoachStatus = 'Available' | 'At Capacity' | 'Unavailable';

/**
 * The organisational level at which someone can act as a coach. Auto-assignment
 * matches this against the PIP subject's own role:
 * - 'coach'            : capability coach — coaches TAs / Field Officers.
 * - 'area_coordinator' : coaches AC-level (and above field) PIP subjects.
 * - 'regional_manager' : RM / Deputy RM — coaches AC-level subjects; never
 *                        auto-assigned to a TA. Higher caseload cap (5).
 */
export type CoachRole = 'coach' | 'area_coordinator' | 'regional_manager';

export interface CoachProfile {
  id: string;
  name: string;
  email: string;
  region: string;
  role: CoachRole;      // the level this coach can coach at
  maxCaseload: number;  // hard cap on concurrent assignees (coach 3, RM 5)
  status: CoachStatus;  // stored availability; 'At Capacity' is derived from caseload
  userId?: string;      // linked users row, when the coach is also a persona
}

export interface DynamicTargets {
  // Common
  sopComplianceRequired: boolean;
  targetTurnaroundDays: number;
  
  // Enrollment specific
  creditEnrollmentTargetKes?: number;
  weeklyConversionAvgPct?: number;
  weeklyClientVisitsCount?: number;

  // Repayment specific
  repaymentRecoveryTargetKes?: number;
  weeklyRecoveryAvgKes?: number;
  clientFollowUpsCount?: number;
}

export interface DynamicProgress {
  // Enrollment progress
  creditEnrollmentCurrentKes?: number;
  weeklyConversionAvgPct?: number;
  weeklyClientVisitsCount?: number;

  // Repayment progress
  repaymentRecoveryCurrentKes?: number;
  weeklyRecoveryAvgKes?: number;
  clientFollowUpsCount?: number;

  // Common
  sopCompliancePassed?: boolean;
  sopNotes?: string;
}

export interface StageReview {
  stage: PullUpStage;
  scheduledDate: string;
  dueDate: string;
  completedDate?: string;
  isLocked: boolean;
  
  // Direct Manager Inputs
  managerRating?: number; // 1 to 5
  managerQuantitativeScore?: number;
  managerFeedback?: string;
  managerSubmittedAt?: string;
  managerSubmittedBy?: string;
  
  // Staff Member Inputs
  staffReflection?: string;
  staffReflectionSubmittedAt?: string;
  
  // Support check & Coach
  coachFeedback?: string;
  coachNotes?: string;

  // Area Coordinator Review & Oversight
  areaCoordinatorNotes?: string;
  areaCoordinatorSubmittedAt?: string;
  areaCoordinatorSubmittedBy?: string;
  areaCoordinatorLocked?: boolean; // once the AC review is submitted it is immutable

  // Regional Manager Review & Oversight (parallel to the AC review)
  regionalManagerNotes?: string;
  regionalManagerSubmittedAt?: string;
  regionalManagerSubmittedBy?: string;
  regionalManagerLocked?: boolean; // once the RM review is submitted it is immutable
}

export interface CoachingSession {
  id: string;
  pipId: string;
  staffName: string;
  coachId: string;
  coachName: string;
  sessionDate: string;
  focusArea: string;
  actionItems: string;
  strengthsObserved: string;
  challengesIdentified?: string;
  createdAt: string;
}

export interface HrGovernanceLog {
  id: string;
  pipId: string;
  staffName: string;
  actionType: 'activation' | 'manager_transfer' | 'coach_assignment' | 'extension' | 'rescission' | 'audit_review';
  actionTitle: string;
  performedBy: string;
  performedByEmail: string;
  timestamp: string;
  details: string;
  previousState?: string;
  newState?: string;
}

export interface ConfidentialNote {
  id: string;
  pipId: string;
  regionalManagerId: string;
  regionalManagerName: string;
  qualitativeEvaluation: string;
  quantitativeScore?: number; // 1-5
  extenuatingCircumstances: string;
  recommendation: 'Proceed' | 'Extend' | 'Escalate' | 'Rescind' | 'Pass Early';
  updatedAt: string;
}

export interface HistoricalCycle {
  cycleId: string;
  cycleName: string;
  startDate: string;
  endDate: string;
  finalStatus: PipStatus;
  priorTargets: DynamicTargets;
  priorProgress: DynamicProgress;
  summaryNotes: string;
  durationDays: number;
}

export interface PipRecord {
  id: string;
  sfid: string; // Unique Staff ID e.g. "SF-10492"
  staffId: string;
  staffName: string;
  staffEmail: string;
  region: string;

  // Business hierarchy fields carried from the bulk-upload spreadsheet
  area?: string;              // AREA (e.g. LWA01)
  dukaZone?: string;          // DUKA ZONE
  territory?: string;         // TERRITORY (e.g. Amukura T3)
  role?: string;              // Business role/title (e.g. Agent)
  subjectRole?: UserRole;     // Org level of the person on PIP (drives coach eligibility); defaults to 'staff'
  disciplinaryCount?: number; // Disciplinary count / level
  ccEmail?: string;           // CC email

  // Simplified performance figures from the bulk-upload spreadsheet
  targetAmountKes?: number;   // Target
  achievedAmountKes?: number; // Achieved
  varianceKes?: number;       // Variance (achieved - target)

  // Alignment & Hierarchy
  managerId: string;
  managerName: string;
  managerEmail: string;
  
  regionalManagerId: string;
  regionalManagerName: string;
  regionalManagerEmail: string;
  
  areaCoordinatorId?: string;
  areaCoordinatorName?: string;
  
  coachId?: string;
  coachName?: string;
  coachEmail?: string;
  
  performanceArea: PerformanceArea;
  // Two independent status dimensions:
  pipStatus: PipStatus;            // Draft | Active | Extended | Complete | Rescinded
  lifecycleStage: LifecycleStage;  // Pull-Up 1 | Pull-Up 2 | Pull-Up 3 | Assessment
  outcome?: PipOutcome;            // set when pipStatus === 'Complete'

  // Dates
  cycleStartDate: string;
  cycleEndDate: string;
  
  targets: DynamicTargets;
  currentProgress: DynamicProgress;
  
  reviews: {
    pullUp1: StageReview;
    pullUp2: StageReview;
    pullUp3: StageReview;
    final: StageReview;
  };
  
  // History & Extensions
  isExtended?: boolean;
  extensionCount?: number;
  historicalCycles?: HistoricalCycle[];
  rescindedReason?: string;
  rescindedAt?: string;
  
  createdAt: string;
  updatedAt: string;
}

export interface DelegationRule {
  id: string;
  regionalManagerId: string;
  regionalManagerName: string;
  delegateId: string;
  delegateName: string;
  delegateRole: string; // e.g. Deputy Regional Manager (DRM)
  startDate: string;
  endDate: string;
  reason: string;
  isActive: boolean;
}

/**
 * A single staged row from the business "Bulk Upload Example" spreadsheet.
 * Field names mirror the 18 sheet columns (in order):
 * REGION, AREA, DUKA ZONE, TERRITORY, Full Name, SFID, Email Address, Role,
 * Disciplinary, Manager Name, CC, Manager, PIP Status, Target, Date,
 * Turnaround, Achieved, Variance.
 */
export interface UploadRowValidation {
  id: string;
  region: string;        // REGION
  area: string;          // AREA (e.g. LWA01)
  dukaZone: string;      // DUKA ZONE
  territory: string;     // TERRITORY (e.g. Amukura T3)
  fullName: string;      // Full Name
  sfid: string;          // SFID
  emailAddress: string;  // Email Address
  role: string;          // Role (e.g. Agent)
  disciplinary: string;  // Disciplinary (count / level)
  managerName: string;   // Manager Name
  cc: string;            // CC (email copied on correspondence)
  managerEmail: string;  // Manager (email)
  pipStatus: string;     // PIP Status (Active / None / ...)
  target: string;        // Target (KES)
  date: string;          // Date (cycle start)
  turnaround: string;    // Turnaround (days or KES per business template)
  achieved: string;      // Achieved
  variance: string;      // Variance (Achieved - Target)
  errors: {
    field: string;
    message: string;
  }[];
  isDuplicateActivePip: boolean;
  status: 'valid' | 'invalid' | 'rectified';
}
