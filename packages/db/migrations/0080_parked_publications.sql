CREATE FUNCTION neatseo.retry_parked_publications() RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH due AS (
    SELECT s.workspace_id,s.project_id
    FROM public.site_profiles s
    JOIN public.workspaces w ON w.id=s.workspace_id
    JOIN LATERAL (
      SELECT a.updated_at
      FROM public.article_runs a
      WHERE a.workspace_id=s.workspace_id AND a.project_id=s.project_id
        AND a.requester_id=w.owner_id AND a.status='completed'
        AND a.created_at > now()-interval '7 days' AND a.updated_at <= now()-interval '1 hour'
        AND a.input#>>'{profile,url}'=s.url AND a.editorial->>'state'='approved'
        AND a.context#>>'{settings,mode}' IN ('immediate','batch')
        AND a.context->'native' IS NULL AND a.context->'publication' IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.article_runs n
          WHERE n.workspace_id=a.workspace_id AND n.project_id=a.project_id
            AND n.idea_id=a.idea_id AND n.status='completed'
            AND (n.created_at,n.id)>(a.created_at,a.id)
        )
      ORDER BY a.updated_at LIMIT 1
    ) waiting ON true
    WHERE s.setup#>>'{repository,ownerId}'=w.owner_id
      AND s.setup->>'githubJob' IS NULL AND s.setup->>'reconnect' IS NULL
      AND s.setup#>>'{repositoryReview,verdict}' IS DISTINCT FROM 'mismatch'
      AND s.content->>'pause' IS NULL AND s.content#>>'{writer,mode}' IS DISTINCT FROM 'agent'
      AND coalesce((s.setup->>'retryPublicationAfter')::timestamptz,'-infinity') <= now()
      AND neatseo.current_proof(s.workspace_id,s.project_id,s.hostname)
    ORDER BY waiting.updated_at,s.project_id LIMIT 5 FOR UPDATE OF s SKIP LOCKED
  ), queued AS (
    UPDATE public.site_profiles s
    SET setup=s.setup || jsonb_build_object('githubJob',gen_random_uuid(),'retryPublicationAfter',now()+interval '1 hour')
    FROM due WHERE s.workspace_id=due.workspace_id AND s.project_id=due.project_id
    RETURNING s.project_id
  )
  SELECT count(*)::int FROM queued
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.retry_parked_publications() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION neatseo.retry_parked_publications() TO neatseo_runtime;
