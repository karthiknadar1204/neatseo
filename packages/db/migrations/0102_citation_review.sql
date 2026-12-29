ALTER TABLE analysis_versions ADD COLUMN citation_review jsonb DEFAULT '{"stage":"scanned"}';
ALTER TABLE analysis_versions ALTER COLUMN citation_review DROP DEFAULT;
GRANT UPDATE(citation_review) ON analysis_versions TO neatseo_runtime;
--> statement-breakpoint
CREATE FUNCTION neatseo.citation_due(target uuid)
RETURNS TABLE ("workspaceId" uuid, "projectId" uuid, "actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT v.workspace_id,v.project_id,w.owner_id
 FROM public.analysis_versions v
 JOIN public.workspaces w ON w.id=v.workspace_id
 JOIN public.site_profiles p USING(workspace_id,project_id)
 WHERE (target IS NULL OR v.project_id=target)
   AND v.status='ready'
   AND ((v.citation_review IS NULL AND v.created_at>now()-interval '90 days')
        OR (v.citation_review->>'stage'='analyzing'
            AND (v.citation_review->>'due')::timestamptz<=now()))
   AND neatseo.current_proof(v.workspace_id,v.project_id,p.hostname)
 GROUP BY v.workspace_id,v.project_id,w.owner_id
 ORDER BY min(coalesce((v.citation_review->>'due')::timestamptz,v.created_at))
 LIMIT 100
$$;
REVOKE ALL ON FUNCTION neatseo.citation_due(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION neatseo.citation_due(uuid) TO neatseo_runtime;
