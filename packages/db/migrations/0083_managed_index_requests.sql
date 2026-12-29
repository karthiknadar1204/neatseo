DROP FUNCTION neatseo.note_index_request(uuid,text);
--> statement-breakpoint
CREATE FUNCTION neatseo.note_index_requests(target uuid, pages text[]) RETURNS text[]
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH logged AS (
    SELECT l.id, p->>'url' AS url
    FROM public.property_links l
    JOIN public.site_profiles s USING(workspace_id,project_id)
    JOIN public.site_inventories i USING(workspace_id,project_id)
    CROSS JOIN LATERAL jsonb_array_elements(i.snapshot->'pages') p
    WHERE l.id=target AND s.url=i.url AND s.exclusions=i.exclusions AND i.snapshot->>'source' IS DISTINCT FROM 'repo'
      AND p->>'purpose'='article' AND (p->>'exact')::boolean
    UNION
    SELECT l.id, a.context#>>'{publication,live,url}'
    FROM public.property_links l
    JOIN public.site_profiles s USING(workspace_id,project_id)
    JOIN public.article_runs a USING(workspace_id,project_id)
    WHERE l.id=target AND a.input#>>'{profile,url}'=s.url
      AND a.context#>>'{publication,live,status}'='live'
      AND a.context#>>'{publication,view,status}'='merged'
      AND a.context#>>'{publication,live,verifiedAt}' IS NOT NULL
  ), matched AS (
    SELECT id, array_agg(url) AS urls, jsonb_object_agg(url,now()) AS stamps
    FROM logged WHERE url=ANY(pages) GROUP BY id
  )
  UPDATE public.property_links l SET indexing=jsonb_set(coalesce(l.indexing,'{}'),'{requested}',
    m.stamps || coalesce(l.indexing->'requested','{}'))
  FROM public.site_profiles s, matched m
  WHERE l.id=m.id AND l.service='search' AND l.unlinked_at IS NULL
    AND neatseo.manages_site(l.workspace_id,l.project_id) AND neatseo.google_link_error(target) IS NULL
    AND s.workspace_id=l.workspace_id AND s.project_id=l.project_id AND neatseo.current_proof(s.workspace_id,s.project_id,s.hostname)
  RETURNING m.urls
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.note_index_requests(uuid,text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION neatseo.note_index_requests(uuid,text[]) TO neatseo_runtime;
