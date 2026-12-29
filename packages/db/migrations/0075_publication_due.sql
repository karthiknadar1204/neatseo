CREATE FUNCTION neatseo.publication_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text,"articleId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.workspace_id,a.project_id,w.owner_id,a.id
 FROM public.article_runs a JOIN public.workspaces w ON a.workspace_id=w.id
 WHERE a.status='completed' AND (target IS NULL OR target=a.project_id)
 AND a.context#>>'{publication,due}' IS NOT NULL
 AND (a.context#>>'{publication,due}')::timestamptz <= now()
 ORDER BY a.context#>>'{publication,due}',a.id LIMIT 100
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.publication_due(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION neatseo.publication_due(uuid) TO neatseo_runtime;
