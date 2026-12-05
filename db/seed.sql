-- =============================================================================
-- Tupande PIP Manager — seed data (demo personas, PIPs and history)
-- Loaded after schema.sql by `npm run db:build` (src/db/build.ts)
-- =============================================================================


-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
INSERT INTO users (id, name, email, role, region, title, reports_to_id, avatar) VALUES
('usr-hr-01','Wanjiku Mwangi','wanjiku.mwangi@enterprise.org','hr_admin','Headquarters','HR Performance & Operations Lead',NULL,'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150'),
('usr-rm-01','Kennedy Kiprop','kennedy.kiprop@enterprise.org','regional_manager','Western Region (Bungoma & Kakamega)','Regional Operations Manager',NULL,'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150'),
('usr-ac-01','Faith Achieng','faith.achieng@enterprise.org','area_coordinator','Western Region (Kakamega Central)','Area Coordinator','usr-rm-01','https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150'),
('usr-mgr-01','David Omondi','david.omondi@enterprise.org','manager','Western Region','Field Operations Manager','usr-rm-01','https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150'),
('usr-coach-01','Grace Mutua','grace.mutua@enterprise.org','coach','Western Region','Senior Field Capability Coach',NULL,'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=150'),
('usr-stf-01','Arun Kumar','arun.kumar@enterprise.org','staff','Western Region','Field Officer (Enrollment Specialist)','usr-mgr-01','https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=150'),
('usr-stf-02','Sarah Chen','sarah.chen@enterprise.org','staff','Western Region','Credit Recovery Officer','usr-mgr-01','https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=150'),
-- Additional supervisory staff (selectable as delegators / delegates)
('usr-drm-01','Brian Mutisya','brian.mutisya@enterprise.org','regional_manager','Western Region','Deputy Regional Manager','usr-rm-01',NULL),
('usr-rm-02','Anthony Mulei','anthony.mulei@enterprise.org','regional_manager','Eastern Region','Regional Operations Manager',NULL,NULL),
('usr-drm-02','Janet Wafula','janet.wafula@enterprise.org','regional_manager','Eastern Region','Deputy Regional Manager','usr-rm-02',NULL),
('usr-mgr-02','Beatrice Ndinda','beatrice.ndinda@enterprise.org','manager','Eastern Region','Field Operations Manager','usr-rm-02',NULL),
('usr-ac-02','Peter Barasa','peter.barasa@enterprise.org','area_coordinator','Eastern Region','Area Coordinator','usr-rm-02',NULL),
-- Managers in other regions (manager-transfer targets)
('usr-mgr-03','Wilson Koech','wilson.koech@enterprise.org','manager','Rift Valley Region','Field Operations Manager',NULL,NULL),
('usr-mgr-04','Zainab Hussein','zainab.hussein@enterprise.org','manager','Coast Region','Field Operations Manager',NULL,NULL);

-- ---------------------------------------------------------------------------
-- Coaches available for (auto-)assignment.
--   role: capability coaches ('coach') coach TAs/Field Officers; ACs and RMs
--         coach AC-level subjects. RMs (RM + Deputy, two per region) carry a
--         caseload cap of 5 and are never auto-assigned to a TA.
--   Grace is the only Western capability coach; her live caseload
--   (pip-101/102/103) already puts her At Capacity.
-- ---------------------------------------------------------------------------
INSERT INTO coaches (id, name, email, region, role, max_caseload, status, user_id) VALUES
-- Capability coaches (coach TAs)
('usr-coach-01','Grace Mutua','grace.mutua@enterprise.org','Western Region','coach',3,'Available','usr-coach-01'),
('usr-coach-02','Samuel Mworia','samuel.mworia@enterprise.org','Eastern Region','coach',3,'Available',NULL),
('usr-coach-03','Eunice Cherop','eunice.cherop@enterprise.org','Rift Valley Region','coach',3,'Available',NULL),
-- Area Coordinators (coach AC-level subjects)
('usr-ac-01','Faith Achieng','faith.achieng@enterprise.org','Western Region','area_coordinator',3,'Available','usr-ac-01'),
('usr-ac-02','Peter Barasa','peter.barasa@enterprise.org','Eastern Region','area_coordinator',3,'Available',NULL),
-- Regional Managers + Deputies (two per region; cap 5; coach AC-level, never TAs)
('usr-rm-01','Kennedy Kiprop','kennedy.kiprop@enterprise.org','Western Region','regional_manager',5,'Available','usr-rm-01'),
('usr-drm-01','Brian Mutisya','brian.mutisya@enterprise.org','Western Region','regional_manager',5,'Available',NULL),
('usr-rm-02','Anthony Mulei','anthony.mulei@enterprise.org','Eastern Region','regional_manager',5,'Available',NULL),
('usr-drm-02','Janet Wafula','janet.wafula@enterprise.org','Eastern Region','regional_manager',5,'Available',NULL);

-- ---------------------------------------------------------------------------
-- PIP records
-- ---------------------------------------------------------------------------
INSERT INTO pips (id, sfid, staff_id, staff_name, staff_email, region,
  manager_id, manager_name, manager_email,
  regional_manager_id, regional_manager_name, regional_manager_email,
  area_coordinator_id, area_coordinator_name, coach_id, coach_name, coach_email,
  performance_area, pip_status, lifecycle_stage, outcome, cycle_start_date, cycle_end_date,
  is_extended, extension_count, rescinded_reason, rescinded_at, created_at, updated_at) VALUES
('pip-101','SF-88029','usr-stf-01','Arun Kumar','arun.kumar@enterprise.org','Western Region',
  'usr-mgr-01','David Omondi','david.omondi@enterprise.org',
  'usr-rm-01','Kennedy Kiprop','kennedy.kiprop@enterprise.org',
  'usr-ac-01','Faith Achieng','usr-coach-01','Grace Mutua','grace.mutua@enterprise.org',
  'Enrollment','Active','Pull-Up 2',NULL,'2026-08-01','2026-09-30',false,0,NULL,NULL,'2026-08-01T08:00:00Z','2026-09-02T10:15:00Z'),
('pip-102','SF-90112','usr-stf-02','Sarah Chen','sarah.chen@enterprise.org','Western Region',
  'usr-mgr-01','David Omondi','david.omondi@enterprise.org',
  'usr-rm-01','Kennedy Kiprop','kennedy.kiprop@enterprise.org',
  'usr-ac-01','Faith Achieng','usr-coach-01','Grace Mutua','grace.mutua@enterprise.org',
  'Repayment','Active','Pull-Up 1',NULL,'2026-08-20','2026-10-20',false,0,NULL,NULL,'2026-08-20T08:00:00Z','2026-09-08T09:00:00Z'),
('pip-103','SF-77291','usr-stf-03','Marcus Thorne','marcus.thorne@enterprise.org','Western Region',
  'usr-mgr-01','David Omondi','david.omondi@enterprise.org',
  'usr-rm-01','Kennedy Kiprop','kennedy.kiprop@enterprise.org',
  NULL,NULL,'usr-coach-01','Grace Mutua',NULL,
  'Enrollment','Extended','Assessment',NULL,'2026-07-01','2026-09-30',true,1,NULL,NULL,'2026-05-01T08:00:00Z','2026-08-22T10:00:00Z'),
('pip-104','SF-88301','usr-stf-04','Emily Watson','emily.watson@enterprise.org','Western Region',
  'usr-mgr-01','David Omondi','david.omondi@enterprise.org',
  'usr-rm-01','Kennedy Kiprop','kennedy.kiprop@enterprise.org',
  NULL,NULL,NULL,NULL,NULL,
  'Repayment','Rescinded','Assessment',NULL,'2026-08-01','2026-09-30',false,0,
  'Administrative misalignment: Portfolio misallocated during Q2 system migration. Real portfolio met performance threshold.',
  '2026-08-25T11:20:00Z','2026-08-01T08:00:00Z','2026-08-25T11:20:00Z'),
('pip-105','SF-61044','usr-stf-05','Dennis Ochieng','dennis.ochieng@enterprise.org','Eastern Region',
  'usr-mgr-02','Beatrice Ndinda','beatrice.ndinda@enterprise.org',
  'usr-rm-02','Anthony Mulei','anthony.mulei@enterprise.org',
  NULL,NULL,NULL,NULL,NULL,
  'Enrollment','Draft','Pull-Up 1',NULL,'2026-09-15','2026-11-15',false,0,NULL,NULL,'2026-09-05T08:00:00Z','2026-09-05T08:00:00Z');

-- An Area Coordinator placed on a PIP: coach eligibility is AC or RM (not a
-- capability coach). Targets/progress/reviews fall back to defaults in the app.
INSERT INTO pips (id, sfid, staff_id, staff_name, staff_email, region,
  manager_id, manager_name, manager_email,
  regional_manager_id, regional_manager_name, regional_manager_email,
  performance_area, pip_status, lifecycle_stage, cycle_start_date, cycle_end_date, subject_role,
  created_at, updated_at) VALUES
('pip-106','SF-70410','usr-stf-06','George Otieno','george.otieno@enterprise.org','Western Region',
  'usr-mgr-01','David Omondi','david.omondi@enterprise.org',
  'usr-rm-01','Kennedy Kiprop','kennedy.kiprop@enterprise.org',
  'Enrollment','Active','Pull-Up 1','2026-09-01','2026-10-31','area_coordinator',
  '2026-09-01T08:00:00Z','2026-09-01T08:00:00Z');

-- ---------------------------------------------------------------------------
-- PIP targets
-- ---------------------------------------------------------------------------
INSERT INTO pip_targets (pip_id, sop_compliance_required, target_turnaround_days,
  credit_enrollment_target_kes, weekly_conversion_avg_pct, weekly_client_visits_count,
  repayment_recovery_target_kes, weekly_recovery_avg_kes, client_follow_ups_count) VALUES
('pip-101',true,60,450000,24,18,NULL,NULL,NULL),
('pip-102',true,60,NULL,NULL,NULL,850000,105000,35),
('pip-103',true,90,600000,22,20,NULL,NULL,NULL),
('pip-104',true,60,NULL,NULL,NULL,700000,85000,30),
('pip-105',true,60,500000,25,20,NULL,NULL,NULL);

-- ---------------------------------------------------------------------------
-- PIP progress
-- ---------------------------------------------------------------------------
INSERT INTO pip_progress (pip_id, credit_enrollment_current_kes, weekly_conversion_avg_pct,
  weekly_client_visits_count, repayment_recovery_current_kes, weekly_recovery_avg_kes,
  client_follow_ups_count, sop_compliance_passed, sop_notes) VALUES
('pip-101',295000,19.5,16,NULL,NULL,NULL,true,'SOP compliance verified in all group meetings.'),
('pip-102',NULL,NULL,NULL,210000,92000,29,true,'Receipting protocols followed without exceptions.'),
('pip-103',520000,21.2,19,NULL,NULL,NULL,true,NULL),
('pip-104',NULL,NULL,NULL,680000,86000,32,true,NULL),
('pip-105',0,0,0,NULL,NULL,NULL,true,NULL);

-- ---------------------------------------------------------------------------
-- Stage reviews (4 per PIP)
-- ---------------------------------------------------------------------------
INSERT INTO stage_reviews (pip_id, stage, scheduled_date, due_date, completed_date, is_locked,
  manager_rating, manager_quantitative_score, manager_feedback, manager_submitted_at, manager_submitted_by,
  staff_reflection, staff_reflection_submitted_at, coach_feedback) VALUES
-- pip-101
('pip-101','pullUp1','2026-08-15','2026-08-17','2026-08-16',true,3,65,
  'Arun showed initial momentum in farmer mobilization. Group turnout increased by 15%, but conversion turnaround needs tightened follow-up.',
  '2026-08-16T14:32:00Z','David Omondi',
  'I adjusted my mobilization schedule to morning hours when farmers are readily available. Group attendance improved, but loan paperwork is taking longer.',
  '2026-08-15T18:10:00Z',
  'Reviewed farmer pitch scripts with Arun. He is adopting the revised value proposition well.'),
('pip-101','pullUp2','2026-09-01','2026-09-03',NULL,false,NULL,NULL,NULL,NULL,NULL,
  'I have conducted 16 visits this week and partnered with local group leaders. Anticipating higher conversion numbers by Friday.',
  '2026-09-02T10:15:00Z',NULL),
('pip-101','pullUp3','2026-09-15','2026-09-17',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
('pip-101','final','2026-09-30','2026-09-30',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
-- pip-102
('pip-102','pullUp1','2026-09-08','2026-09-12',NULL,false,NULL,NULL,NULL,NULL,NULL,
  'Focusing on high-risk portfolio clusters in Kakamega. Repayment commitments secured for 14 delayed accounts.',
  '2026-09-08T09:00:00Z',NULL),
('pip-102','pullUp2','2026-09-24','2026-09-26',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
('pip-102','pullUp3','2026-10-08','2026-10-10',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
('pip-102','final','2026-10-20','2026-10-20',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
-- pip-103
('pip-103','pullUp1','2026-07-15','2026-07-17',NULL,true,3,NULL,'Re-routing implemented. Marcus is catching up quickly.',NULL,NULL,NULL,NULL,NULL),
('pip-103','pullUp2','2026-08-01','2026-08-03',NULL,true,4,NULL,'Strong recovery. Close to reaching target turnaround.',NULL,NULL,NULL,NULL,NULL),
('pip-103','pullUp3','2026-08-20','2026-08-22',NULL,true,4,NULL,'Conversion rate stabilized at 21.2%.',NULL,NULL,NULL,NULL,NULL),
('pip-103','final','2026-09-30','2026-09-30',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
-- pip-104
('pip-104','pullUp1','2026-08-15','2026-08-17',NULL,true,5,NULL,'Re-audit of portfolio proved false flag.',NULL,NULL,NULL,NULL,NULL),
('pip-104','pullUp2','2026-09-01','2026-09-03',NULL,true,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
('pip-104','pullUp3','2026-09-15','2026-09-17',NULL,true,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
('pip-104','final','2026-09-30','2026-09-30',NULL,true,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
-- pip-105
('pip-105','pullUp1','2026-10-01','2026-10-03',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
('pip-105','pullUp2','2026-10-15','2026-10-17',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
('pip-105','pullUp3','2026-10-30','2026-11-01',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL),
('pip-105','final','2026-11-15','2026-11-15',NULL,false,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);

-- ---------------------------------------------------------------------------
-- Historical cycles
-- ---------------------------------------------------------------------------
INSERT INTO historical_cycles (cycle_id, pip_id, cycle_name, start_date, end_date, final_status,
  summary_notes, duration_days,
  prior_target_turnaround_days, prior_credit_enrollment_target_kes, prior_weekly_conversion_avg_pct,
  prior_weekly_client_visits_count, prior_repayment_recovery_target_kes, prior_weekly_recovery_avg_kes,
  prior_client_follow_ups_count, prior_credit_enrollment_current_kes, prior_repayment_recovery_current_kes,
  prior_sop_compliance_passed) VALUES
('hist-01','pip-103','Q2 Initial Cycle (May - Jun 2026)','2026-05-01','2026-06-30','Extended',
  'Severe rainfall and bridge washouts disrupted Bungoma north routes for 3 weeks. HR approved 30-day extension with carry-forward baseline.',
  60,60,500000,25,20,NULL,NULL,NULL,340000,NULL,true);

-- ---------------------------------------------------------------------------
-- Confidential RM notes
-- ---------------------------------------------------------------------------
INSERT INTO confidential_notes (id, pip_id, regional_manager_id, regional_manager_name,
  qualitative_evaluation, quantitative_score, extenuating_circumstances, recommendation, updated_at) VALUES
('conf-101','pip-101','usr-rm-01','Kennedy Kiprop',
  'Arun displays high discipline and dedication. The conversion lag appears tied to credit scoring latency from central office rather than low field activity.',
  3,'Delayed credit approvals in Kakamega South impacted close rates for 12 farmer groups during early August.','Proceed','2026-08-28T16:00:00Z'),
('conf-102','pip-102','usr-rm-01','Kennedy Kiprop',
  'Sarah is handling a historically distressed portfolio with over 45 days delinquency. Recommend pairing with Senior Coach for high-stakes recovery negotiations.',
  3,'Locality suffered post-harvest crop disease impacting farmer liquidity.','Proceed','2026-09-04T11:30:00Z');

-- ---------------------------------------------------------------------------
-- Delegations
-- ---------------------------------------------------------------------------
INSERT INTO delegations (id, regional_manager_id, regional_manager_name, delegate_id, delegate_name,
  delegate_role, start_date, end_date, reason, is_active) VALUES
('del-01','usr-rm-01','Kennedy Kiprop','usr-ac-01','Faith Achieng','Deputy Regional Manager (DRM)',
  '2026-09-15','2026-10-31','Annual Operational Field Inspection & Leave — Faith Achieng acts with RM authority.',true);

-- ---------------------------------------------------------------------------
-- Coaching sessions
-- ---------------------------------------------------------------------------
INSERT INTO coaching_sessions (id, pip_id, staff_name, coach_id, coach_name, session_date,
  focus_area, strengths_observed, challenges_identified, action_items, created_at) VALUES
('coach-sess-1','pip-101','Arun Kumar','usr-coach-01','Grace Mutua','2026-08-16',
  'Farmer Group Mobilization & Objection Handling',
  'Excellent community rapport, energetic demonstration of crop protection bundles, and fluent local dialect.',
  'Hesitates to ask for enrollment commitment directly at the end of farmer group meetings.',
  'Role-play closing pitch. Complete 4 direct closure calls during tomorrow morning village cluster visits.',
  '2026-08-16T14:30:00.000Z'),
('coach-sess-2','pip-101','Arun Kumar','usr-coach-01','Grace Mutua','2026-08-28',
  'Route Planning & Lead Conversion Velocity',
  'Followed through on action plan; conversion increased to 64% in Kakamega North cluster.',
  'Travel route optimization between isolated farmer households needs tighter scheduling.',
  'Group visits geographically by sub-location to reduce transit time by 45 minutes daily.',
  '2026-08-28T16:00:00.000Z'),
('coach-sess-3','pip-102','Sarah Chen','usr-coach-01','Grace Mutua','2026-08-12',
  'Default Recovery Conversations & Grace Period Negotiations',
  'Empathetic listening with distressed farmers, firm grasp of restructured payment schedule rules.',
  'Need to consistently secure signed promissory agreements rather than verbal promises.',
  'Use standardized Tupande repayment acknowledgment vouchers during all household follow-ups.',
  '2026-08-12T11:20:00.000Z');

-- ---------------------------------------------------------------------------
-- HR governance / audit logs
-- ---------------------------------------------------------------------------
INSERT INTO hr_governance_logs (id, pip_id, staff_name, action_type, action_title,
  performed_by, performed_by_email, timestamp, details, previous_state, new_state) VALUES
('hr-log-1','pip-101','Arun Kumar','activation','PIP Lifecycle Initialized & Activated',
  'Wanjiku Mwangi','wanjiku.mwangi@enterprise.org','2026-08-01T08:30:00.000Z',
  'Validated staff enrollment deficit from bulk intake. Set target to KES 650,000 credit enrollment over 60 days.','Draft','Active'),
('hr-log-2','pip-101','Arun Kumar','coach_assignment','Capability Coach Assigned',
  'Wanjiku Mwangi','wanjiku.mwangi@enterprise.org','2026-08-02T10:15:00.000Z',
  'Assigned Senior Field Capability Coach Grace Mutua to support weekly field mentorship in Western Region.',NULL,'Coach: Grace Mutua'),
('hr-log-3','pip-102','Sarah Chen','activation','Repayment PIP Formal Activation',
  'Wanjiku Mwangi','wanjiku.mwangi@enterprise.org','2026-07-20T09:00:00.000Z',
  'Cycle formalized for credit recovery portfolio. Benchmark set to KES 850,000 target recovery with SOP verification.','Draft','Active'),
('hr-log-4','pip-102','Sarah Chen','audit_review','HR Mid-Cycle Compliance Audit',
  'Wanjiku Mwangi','wanjiku.mwangi@enterprise.org','2026-08-25T14:45:00.000Z',
  'Verified adherence to pull-up milestones. Manager and coach records confirmed on track; no labor relation flags.',NULL,'Compliance Verified');
