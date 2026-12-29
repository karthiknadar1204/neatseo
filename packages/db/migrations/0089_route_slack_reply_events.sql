CREATE OR REPLACE FUNCTION neatseo.context_targets(kind text, locations text[])
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text,"sourceId" uuid,generation integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s.workspace_id,s.project_id,s.owner_id,s.id,s.generation
 FROM public.context_sources s JOIN public.workspaces w ON w.id=s.workspace_id AND w.owner_id=s.owner_id
 WHERE kind IN ('notion','slack') AND s.provider=kind AND s.sealed IS NOT NULL
 AND s.status NOT IN ('paused','reconnect')
 AND (s.external_id=ANY(locations) OR ((s.sync->'eventIds') ?| locations))
$$;
