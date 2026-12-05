-- Sample bulk-upload staging batch (loaded by the build and by POST /api/uploads/sample)

-- ---------------------------------------------------------------------------
-- Bulk-upload staging rows (18 business columns)
-- ---------------------------------------------------------------------------
INSERT INTO upload_rows (id, region, area, duka_zone, territory, full_name, sfid, email_address,
  role, disciplinary, manager_name, cc, manager_email, pip_status, target, date, turnaround,
  achieved, variance, is_duplicate_active_pip, status) VALUES
('row-1','Western','LWA01','Amukura Zone','Amukura T3','Gladys Chebet','SF-92014','gladys.chebet@oneacrefund.org',
  'Agent','1','David Omondi','kennedy.kiprop@oneacrefund.org','david.omondi@oneacrefund.org','Active',
  '1,234,567','2026-09-01','60','1,194,701','-39,866',false,'valid'),
('row-2','Western','LWA02','Amukura Zone','Amukura T1','Arun Kumar','SF-88029','arun.kumar@oneacrefund.org',
  'Agent','2','David Omondi','kennedy.kiprop@oneacrefund.org','david.omondi@oneacrefund.org','Active',
  '1,234,567','2026-09-01','60','1,123,411','-111,156',true,'valid'),
('row-3','Nyanza','NZA03','Kandiege Zone','Kandiege T3','Peter Kamau','','peter.kamau_oneacrefund.org',
  'Agent','1','Beatrice Ndinda','anthony.mulei@oneacrefund.org','beatrice.ndinda@oneacrefund.org','Active',
  '1,234,567','2026-09-01','60','1,172,300','-62,267',false,'invalid'),
('row-4','Rift Valley','RVA07','Kapsabet Zone','Kapsabet T2','Mercy Jebet','SF-64019','mercy.jebet@oneacrefund.org',
  'Agent','0','Wilson Koech','hellen.chemutai@oneacrefund.org','wilson.koech@oneacrefund.org','None',
  '1,234,567','2026-09-01','60','1,254,566','19,999',false,'valid');

INSERT INTO upload_row_errors (row_id, field, message) VALUES
('row-3','sfid','SFID is mandatory.'),
('row-3','emailAddress','Invalid email format (missing @).');
