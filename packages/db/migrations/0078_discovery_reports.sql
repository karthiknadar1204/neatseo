ALTER TABLE "keyword_markets" ADD COLUMN "discovery" jsonb;
--> statement-breakpoint
CREATE FUNCTION neatseo.discovery_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text,country text,language text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT m.workspace_id,m.project_id,w.owner_id,m.country,m.language
 FROM public.keyword_markets m JOIN public.workspaces w ON w.id=m.workspace_id
 WHERE (target IS NULL OR m.project_id=target)
 AND (m.discovery#>>'{pending,due}')::timestamptz<=now()
$$;
REVOKE ALL ON FUNCTION neatseo.discovery_due(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION neatseo.discovery_due(uuid) TO neatseo_runtime;
--> statement-breakpoint
CREATE TRIGGER queue_article_report AFTER INSERT OR UPDATE OF status, editorial, context ON article_runs
 FOR EACH ROW WHEN (NEW.status IN ('completed','paused','parked','failed','uncertain','cancelled'))
 EXECUTE FUNCTION neatseo.schedule_report();
CREATE TRIGGER queue_research_report AFTER INSERT OR UPDATE OF status ON research_runs
 FOR EACH ROW WHEN (NEW.status NOT IN ('running','queued'))
 EXECUTE FUNCTION neatseo.schedule_report();
