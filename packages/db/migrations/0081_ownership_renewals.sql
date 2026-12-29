ALTER FUNCTION neatseo.queue_collector_dns_checks() RENAME TO queue_ownership_checks;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION neatseo.queue_ownership_checks() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  due record;
  queued integer := 0;
BEGIN
  FOR due IN
    SELECT c.workspace_id, c.project_id, c.id, prior.requester_id
    FROM public.verification_challenges c
    CROSS JOIN LATERAL (
      SELECT t.requester_id, t.status, t.created_at, neatseo.summary_allowed(t) AS allowed
      FROM public.tasks t
      WHERE t.workspace_id=c.workspace_id AND t.project_id=c.project_id
        AND t.kind='verification' AND t.challenge_id=c.id
      ORDER BY t.created_at DESC, t.id DESC LIMIT 1
    ) prior
    WHERE c.verified_at<c.expires_at
      AND c.expires_at>now()-interval '7 days' AND c.expires_at<=now()+interval '48 hours'
      AND prior.allowed AND prior.status IN ('completed','review')
      AND prior.created_at<=now()-interval '6 hours'
    ORDER BY c.expires_at,c.id LIMIT 100 FOR UPDATE OF c SKIP LOCKED
  LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(due.workspace_id::text,0)) THEN CONTINUE; END IF;
    IF EXISTS (
      SELECT FROM public.tasks WHERE workspace_id=due.workspace_id AND project_id=due.project_id
        AND challenge_id=due.id AND (status IN ('queued','running') OR created_at>now()-interval '6 hours')
    ) THEN CONTINUE; END IF;
    IF (SELECT count(*) FROM public.tasks WHERE workspace_id=due.workspace_id AND project_id=due.project_id
        AND kind='verification' AND created_at>now()-interval '1 hour')>=20 THEN CONTINUE; END IF;
    INSERT INTO public.tasks(workspace_id,project_id,requester_id,request_key,period,kind,challenge_id)
      VALUES(due.workspace_id,due.project_id,due.requester_id,gen_random_uuid(),'all','verification',due.id);
    queued := queued+1;
  END LOOP;
  RETURN queued;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION neatseo.site_input(target uuid,claim integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE
   WHEN t.kind='page_audit' AND s.reviewed THEN jsonb_build_object('kind',t.kind,'page',a.input)
   WHEN t.kind='site_read' THEN jsonb_build_object('kind',t.kind,'url',s.url)
   WHEN t.kind='verification' AND (c.expires_at>clock_timestamp() OR (
      c.verified_at<c.expires_at AND t.created_at>=c.expires_at
      AND c.expires_at>clock_timestamp()-interval '7 days'
    ))
     THEN jsonb_build_object('kind',t.kind,'hostname',c.hostname,'method',c.method,'value',c.value)
 END
 FROM public.tasks t JOIN public.site_profiles s USING(workspace_id,project_id)
 LEFT JOIN public.verification_challenges c ON c.workspace_id=t.workspace_id AND c.project_id=t.project_id AND c.id=t.challenge_id
 LEFT JOIN public.page_inspections a ON a.task_id=t.id AND a.workspace_id=t.workspace_id AND a.project_id=t.project_id
 WHERE t.id=target AND t.status='running' AND t.attempts=claim AND t.lease_until>now()
   AND neatseo.summary_allowed(t)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION neatseo.finish_site(target uuid,claim integer,payload jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  t public.tasks%ROWTYPE;
  proof text := payload->>'proof';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(workspace_id::text,0)) FROM public.tasks WHERE id=target;
  SELECT * INTO t FROM public.tasks WHERE id=target AND kind<>'summary'
    AND status='running' AND attempts=claim FOR UPDATE;
  IF NOT FOUND OR t.lease_until<=clock_timestamp() THEN RETURN false; END IF;
  IF NOT neatseo.summary_allowed(t) OR payload IS NULL THEN
    PERFORM neatseo.end_attempt(t,'cancelled','access_revoked',NULL);
    RETURN false;
  END IF;
  IF t.kind='site_read' THEN
    IF NOT EXISTS (SELECT FROM public.site_profiles WHERE workspace_id=t.workspace_id AND project_id=t.project_id AND url=payload->>'originalUrl')
      THEN RAISE EXCEPTION 'Invalid read scope'; END IF;
    INSERT INTO public.site_reads(workspace_id,project_id,task_id,data) VALUES(t.workspace_id,t.project_id,t.id,payload);
  ELSE
    IF proof IS NULL OR proof NOT IN ('valid','missing','unavailable') THEN RAISE EXCEPTION 'Invalid proof status'; END IF;
    UPDATE public.verification_challenges c SET
      checked_at=CASE WHEN proof='unavailable' AND c.verified_at IS NOT NULL THEN c.checked_at ELSE clock_timestamp() END,
      verified_at=CASE WHEN proof='valid' THEN clock_timestamp() ELSE verified_at END,
      last_error=CASE
        WHEN proof='unavailable' AND c.last_error='missing' THEN 'missing'
        WHEN proof<>'valid' THEN proof
      END,
      expires_at=CASE WHEN proof='valid' THEN clock_timestamp()+interval '7 days' ELSE expires_at END
      WHERE workspace_id=t.workspace_id AND project_id=t.project_id AND id=t.challenge_id
        AND (c.expires_at>clock_timestamp() OR (
          c.verified_at<c.expires_at AND t.created_at>=c.expires_at
          AND c.expires_at>clock_timestamp()-interval '7 days'
        ));
    IF NOT FOUND THEN
      PERFORM neatseo.end_attempt(t,'cancelled','proof_expired',NULL);
      RETURN false;
    END IF;
  END IF;
  PERFORM neatseo.end_attempt(t,'completed',NULL,'{}'::jsonb);
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION neatseo.current_proof(w uuid,p uuid,h text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS(
    SELECT FROM public.verification_challenges c
    WHERE workspace_id=w AND project_id=p AND hostname=h AND verified_at IS NOT NULL
      AND (last_error IS NULL OR last_error='unavailable') AND expires_at>now()
      AND NOT EXISTS (
        SELECT FROM public.tasks t WHERE t.workspace_id=w AND t.project_id=p
          AND t.challenge_id=c.id AND t.status='review' AND t.finished_at>c.checked_at
      )
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION neatseo.content_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT s.workspace_id,s.project_id,w.owner_id
  FROM public.site_profiles s JOIN public.workspaces w ON w.id=s.workspace_id
  WHERE s.content_at<=now() AND (target IS NULL OR s.project_id=target)
    AND neatseo.current_proof(s.workspace_id,s.project_id,s.hostname)
  ORDER BY s.content_at LIMIT 500
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION neatseo.keyword_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT due.workspace_id,due.project_id,w.owner_id FROM (
    SELECT workspace_id,project_id FROM public.keyword_markets WHERE enabled AND next_at<=now()
    UNION SELECT workspace_id,project_id FROM public.keyword_tasks WHERE next_at<=now()
  ) due JOIN public.workspaces w ON w.id=due.workspace_id
  JOIN public.site_profiles s ON s.workspace_id=due.workspace_id AND s.project_id=due.project_id
  WHERE (target IS NULL OR due.project_id=target)
    AND neatseo.current_proof(s.workspace_id,s.project_id,s.hostname)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION neatseo.research_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT due.workspace_id,due.project_id,w.owner_id FROM (
    SELECT workspace_id,project_id FROM public.keyword_markets WHERE research_at<=now()
    UNION SELECT workspace_id,project_id FROM public.research_runs WHERE next_at<=now()
  ) due JOIN public.workspaces w ON w.id=due.workspace_id
  JOIN public.site_profiles s ON s.workspace_id=due.workspace_id AND s.project_id=due.project_id
  WHERE (target IS NULL OR due.project_id=target)
    AND neatseo.current_proof(s.workspace_id,s.project_id,s.hostname)
$$;
