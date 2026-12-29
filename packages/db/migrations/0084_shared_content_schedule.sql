CREATE FUNCTION neatseo.shared_content_schedule(w uuid, p uuid)
RETURNS TABLE (url text, hostname text, market text, language text, "timeZone" text,
  "contentAt" timestamptz, review boolean, content jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT s.url, s.hostname, coalesce(k.country,s.market), coalesce(k.language,s.language),
    s.time_zone, s.content_at, s.setup#>>'{editorial,review}'='true',
    CASE WHEN s.content->>'site'=s.url THEN
      jsonb_build_object(
        'enabled',s.content->'enabled','enabledAt',s.content->'enabledAt',
        'improvements',s.content->'improvements','quietDays',s.content->'quietDays',
        'pause',s.content->'pause','resumedAt',s.content->'resumedAt',
        'earliest',s.content->'earliest','message',s.content->'message',
        'check',s.content->'check')
    END
  FROM public.site_profiles s
  LEFT JOIN public.keyword_markets k ON k.workspace_id=w AND k.project_id=p AND k.research IS NOT NULL
  WHERE s.workspace_id=w AND s.project_id=p AND NOT s.reviewed
    AND neatseo.host_verified(w,p,s.hostname)
    AND (s.content->>'site'=s.url OR k.research IS NOT NULL OR EXISTS (
      SELECT FROM public.content_ideas i WHERE i.workspace_id=w AND i.project_id=p AND i.site=s.url))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.shared_content_schedule(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION neatseo.shared_content_schedule(uuid,uuid) TO neatseo_runtime;
