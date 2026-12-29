CREATE FUNCTION neatseo.visibility_discovery_due(target uuid, replay uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text,"scheduleId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT DISTINCT ON (s.workspace_id,s.project_id) s.workspace_id,s.project_id,s.owner_id,s.id
 FROM public.schedules s
 JOIN public.workspaces w ON w.id=s.workspace_id AND w.owner_id=s.owner_id
 JOIN public.site_profiles p USING(workspace_id,project_id)
 JOIN public.project_service_grants g USING(workspace_id,project_id)
 JOIN public.spend_quotes q ON q.id=s.quote_id AND q.creator_id=s.owner_id
 WHERE s.status='active' AND s.timing->>'discoverQuestions'='true'
   AND (target IS NULL OR s.id=target)
   AND s.approved_at<=now()-interval '168 hours'
   AND g.created_at<=s.approved_at AND s.hostname=p.hostname
   AND p.content->>'pause' IS NULL
   AND coalesce((p.content->>'resumedAt')::timestamptz,s.approved_at)<=now()-interval '168 hours'
   AND neatseo.current_proof(s.workspace_id,s.project_id,s.hostname)
   AND (target IS NULL OR neatseo.schedule_problem(s,q.data,s.approved_at) IS NULL)
   AND NOT EXISTS (
     SELECT FROM public.model_executions r
     WHERE r.workspace_id=s.workspace_id AND r.project_id=s.project_id AND r.role='extractor'
       AND r.created_at>now()-interval '168 hours' AND r.request_key IS DISTINCT FROM replay
       AND r.task#>>'{state,feature}'='visibility-discovery'
       AND r.task#>>'{state,purpose}'='refresh'
   )
 ORDER BY s.workspace_id,s.project_id,s.approved_at,s.id LIMIT 500
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.visibility_discovery_due(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION neatseo.visibility_discovery_due(uuid,uuid) TO neatseo_runtime;
