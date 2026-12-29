CREATE FUNCTION neatseo.record_first_visibility_window() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE first_check uuid; started timestamptz:=clock_timestamp();
BEGIN
 SELECT c.id INTO STRICT first_check FROM public.checks c
 JOIN public.spend_holds h ON h.id=c.hold_id
 WHERE (c.workspace_id,c.project_id,c.owner_id,c.quote_id,c.request_key)
      =(NEW.workspace_id,NEW.project_id,NEW.owner_id,NEW.quote_id,NEW.request_key)
   AND c.ordinal=0 AND c.status='queued' AND h.status='reserved'
   AND h.amount_micros=NEW.cap_micros AND h.expires_at>started;
 INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,started_at,status,check_id)
 VALUES(NEW.workspace_id,NEW.project_id,NEW.id,started,started,'started',first_check);
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.record_first_visibility_window() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER record_first_visibility_window AFTER INSERT ON schedules
 FOR EACH ROW WHEN (NEW.timing->>'startNow'='true')
 EXECUTE FUNCTION neatseo.record_first_visibility_window();
