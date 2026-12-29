UPDATE schedules SET status='paused', reason='MONITORING_RETIRED', next_due_at=NULL
WHERE status='active';
--> statement-breakpoint
UPDATE assessment_approvals SET stopped_at=now()
WHERE mode='future' AND stopped_at IS NULL;
--> statement-breakpoint
UPDATE assessment_jobs j SET finished_at=now(), error='MONITORING_RETIRED'
FROM assessment_approvals a
WHERE (j.workspace_id,j.project_id,j.approval_id)=(a.workspace_id,a.project_id,a.id)
  AND a.mode='future' AND j.finished_at IS NULL;
--> statement-breakpoint
DO $$
DECLARE pending uuid;
BEGIN
  FOR pending IN
    SELECT c.id FROM checks c
    WHERE c.status='queued' AND (
      EXISTS (
        SELECT FROM schedule_occurrences o JOIN checks root ON root.id=o.check_id
        WHERE root.hold_id=c.hold_id
      ) OR EXISTS (
        SELECT FROM assessment_jobs j JOIN assessment_approvals a
          ON (j.workspace_id,j.project_id,j.approval_id)=(a.workspace_id,a.project_id,a.id)
        JOIN analysis_versions v
          ON v.answer_id=j.answer_id AND v.revision=j.revision AND v.assessment_key=j.id
        WHERE a.mode='future' AND v.assessment_id=c.id
      )
    ) ORDER BY c.hold_id,c.id FOR UPDATE OF c
  LOOP
    PERFORM neatseo.end_check(pending,'canceled','MONITORING_RETIRED',0);
  END LOOP;
END $$;
