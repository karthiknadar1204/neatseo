ALTER TABLE "schedules" ADD COLUMN "monthly_limit_micros" bigint;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedule_monthly_limit" CHECK ("schedules"."monthly_limit_micros" is null or "schedules"."monthly_limit_micros" >= "schedules"."cap_micros");
--> statement-breakpoint
CREATE FUNCTION neatseo.schedule_commitment(schedule_key uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(sum(coalesce(c.cost_micros, CASE
   WHEN c.finished_at IS NULL OR c.status='unresolved' OR a.receipt_id IS NOT NULL
     THEN (c.input->>'maximumMicros')::bigint ELSE 0 END)),0)::bigint
 FROM public.schedule_occurrences o
 JOIN public.checks root ON root.id=o.check_id
 JOIN public.spend_holds h ON h.id=root.hold_id
 JOIN public.checks c ON c.hold_id=h.id
 JOIN public.check_attempts a ON a.check_id=c.id
 WHERE o.schedule_id=schedule_key
   AND h.period=to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.schedule_commitment(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION neatseo.schedule_commitment(uuid) TO neatseo_runtime;
--> statement-breakpoint
CREATE FUNCTION neatseo.visibility_window_problem(s public.schedules, intended timestamptz, started timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF s.monthly_limit_micros IS NULL OR s.missed<>'skip' OR s.reason='MONITORING_RETIRED'
   THEN RETURN 'MONITORING_RETIRED'; END IF;
 IF s.status='canceled' OR (s.status='paused' AND s.reason IS NULL) OR started<s.approved_at
   THEN RETURN 'SCHEDULE_PAUSED'; END IF;
 IF EXISTS (
   SELECT FROM public.site_profiles p WHERE p.workspace_id=s.workspace_id AND p.project_id=s.project_id
   AND (p.content->>'pause' IS NOT NULL OR (p.content->>'resumedAt')::timestamptz>intended)
 ) THEN RETURN 'GLOBAL_PAUSE'; END IF;
 IF to_char(coalesce(started,intended) AT TIME ZONE 'UTC','YYYY-MM')
      <>to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM') THEN RETURN 'WINDOW_MISSED'; END IF;
 IF neatseo.schedule_commitment(s.id)>s.monthly_limit_micros-
      (CASE WHEN started IS NULL THEN s.cap_micros ELSE 0 END)
   THEN RETURN 'MONTHLY_LIMIT_REACHED'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION neatseo.visibility_window_problem(public.schedules,timestamptz,timestamptz) FROM PUBLIC;
--> statement-breakpoint
DO $migration$
DECLARE
  purchase text:=pg_get_functiondef('neatseo.take_window(uuid,timestamptz,timestamptz)'::regprocedure);
  submit text:=pg_get_functiondef('neatseo.claim_check(uuid)'::regprocedure);
  finish text:=pg_get_functiondef('neatseo.end_check(uuid,text,text,bigint)'::regprocedure);
  at_purchase text:='reason_code:=neatseo.schedule_problem(s,q.data,s.approved_at);';
  at_submit text:='why:=neatseo.schedule_problem(schedule_row,q,schedule_row.approved_at);';
  skipped text:=$$'SCHEDULE_PAUSED','ACCOUNT_PAUSED'$$;
BEGIN
 IF strpos(purchase,at_purchase)=0 OR strpos(submit,at_submit)=0 OR strpos(finish,skipped)=0 THEN
   RAISE EXCEPTION 'Unexpected scheduled check function definition';
 END IF;
 EXECUTE replace(purchase,at_purchase,$$
   reason_code:=coalesce(neatseo.schedule_problem(s,q.data,s.approved_at),neatseo.visibility_window_problem(s,intended,NULL));
   IF reason_code IN ('GLOBAL_PAUSE','MONTHLY_LIMIT_REACHED','WINDOW_MISSED') THEN
     INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,status,reason)
       VALUES(w,p,s.id,intended,'blocked',reason_code);
     RETURN true;
   END IF;$$);
 EXECUTE replace(submit,at_submit,$$
        SELECT neatseo.visibility_window_problem(schedule_row,o.due_at,o.started_at)
        INTO STRICT why FROM public.schedule_occurrences o JOIN public.checks root ON root.id=o.check_id
        WHERE o.schedule_id=schedule_row.id AND root.hold_id=h.id;
        IF why IS NOT NULL THEN
          UPDATE public.schedule_occurrences o SET reason=why FROM public.checks root
            WHERE o.schedule_id=schedule_row.id AND o.check_id=root.id AND root.hold_id=h.id;
          PERFORM neatseo.end_check(c.id,'failed',why,0);
          RETURN NULL;
        END IF;
        why:=neatseo.schedule_problem(schedule_row,q,schedule_row.approved_at);$$);
 EXECUTE replace(finish,skipped,skipped || $$,'GLOBAL_PAUSE','MONTHLY_LIMIT_REACHED','WINDOW_MISSED','MONITORING_RETIRED'$$);
END $migration$;
