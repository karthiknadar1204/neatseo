ALTER TABLE "analytics_daily" ADD COLUMN "medium" text;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION neatseo.complete_google(target uuid,token uuid,batch jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  c public.sync_cursors;
  l public.property_links;
  next_pos integer := (batch->>'next')::integer;
  next_report text;
  is_limited boolean;
  limited_through date;
  today date;
  d record;
BEGIN
  PERFORM FROM public.google_grants g JOIN public.property_links p ON p.grant_id=g.id
    WHERE p.id=target AND p.unlinked_at IS NULL FOR SHARE OF g;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO l FROM public.property_links WHERE id=target AND unlinked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO c FROM public.sync_cursors WHERE link_id=target AND lease=token AND next_at>now() FOR UPDATE;
  IF NOT FOUND OR neatseo.google_link_error(target) IS NOT NULL THEN RETURN false; END IF;
  IF next_pos<=c.next_offset OR jsonb_typeof(batch->'rows') IS DISTINCT FROM 'array'
    OR EXISTS (SELECT FROM jsonb_to_recordset(batch->'rows') AS r(date date)
               WHERE r.date IS NULL OR r.date NOT BETWEEN c.date_from AND c.date_to)
  THEN RAISE EXCEPTION 'Invalid Google report page'; END IF;
  IF l.service='search' THEN
    INSERT INTO public.search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,clicks,impressions,position,provisional)
      SELECT l.workspace_id,l.project_id,target,r.date,c.report,r.key,r.source,coalesce(r.country,''),coalesce(r.device,''),
        encode(sha256(convert_to(jsonb_build_array(r.key,r.source,r.country,r.device)::text,'UTF8')),'hex'),
        r.clicks,r.impressions,r.position,coalesce(r.provisional,false)
      FROM jsonb_to_recordset(batch->'rows') AS r(date date,key text,source text,country text,device text,
        clicks bigint,impressions bigint,"position" double precision,provisional boolean)
      ON CONFLICT(link_id,published,date,report,dimension) DO UPDATE SET
        clicks=excluded.clicks, impressions=excluded.impressions,position=excluded.position, provisional=excluded.provisional;
    IF c.report='totals' AND c.next_offset=0 AND batch ? 'hours' THEN
      FOR d IN
        SELECT left(h."at",10)::date AS dt,count(*) AS n
        FROM jsonb_to_recordset(batch->'hours') AS h("at" text)
        GROUP BY 1
      LOOP
        IF d.dt<(now() AT TIME ZONE 'UTC')::date-3 AND d.n<(
          SELECT count(*) FROM public.search_daily
          WHERE link_id=target AND published AND report='hours' AND date=d.dt
        ) THEN CONTINUE; END IF;
        DELETE FROM public.search_daily WHERE link_id=target AND published AND report='hours' AND date=d.dt;
        INSERT INTO public.search_daily(workspace_id,project_id,link_id,published,date,report,key,source,dimension,clicks,impressions,provisional)
          SELECT l.workspace_id,l.project_id,target,true,d.dt,'hours',h."at",'',h."at",h.clicks,h.impressions,h.provisional
          FROM jsonb_to_recordset(batch->'hours') AS h("at" text,clicks bigint,impressions bigint,provisional boolean)
          WHERE left(h."at",10)::date=d.dt;
      END LOOP;
    END IF;
  ELSE
    INSERT INTO public.analytics_daily(workspace_id,project_id,link_id,date,report,key,source,medium,dimension,sessions,key_events,signups,purchases)
      SELECT l.workspace_id,l.project_id,target,r.date,c.report,r.key,r.source,r.medium,
        encode(sha256(convert_to(jsonb_build_array(r.key,r.source,r.medium)::text,'UTF8')),'hex'),
        r.sessions,r."keyEvents",r.signups,r.purchases
      FROM jsonb_to_recordset(batch->'rows') AS r(date date,key text,source text,medium text,sessions bigint,"keyEvents" double precision,signups double precision,purchases double precision)
      ON CONFLICT(link_id,published,date,report,dimension) DO UPDATE SET
        sessions=excluded.sessions,key_events=excluded.key_events,signups=excluded.signups,purchases=excluded.purchases;
  END IF;
  IF c.report='pairs' THEN
    c.pairs_limited := c.pairs_limited OR (batch->>'limited')::boolean;
  ELSE
    c.limited := c.limited OR (batch->>'limited')::boolean;
  END IF;
  next_report := CASE WHEN next_pos IS NOT NULL THEN c.report
    WHEN c.report='totals' THEN 'pages' WHEN c.report='pages' THEN 'queries'
    WHEN c.report='queries' THEN 'pairs' WHEN c.report='sessions' THEN 'events' END;
  IF next_report IS NOT NULL THEN
    UPDATE public.sync_cursors SET status='queued',lease=NULL,next_at=now(),attempts=0,
      report=next_report,next_offset=coalesce(next_pos,0),limited=c.limited,pairs_limited=c.pairs_limited WHERE link_id=target;
    RETURN true;
  END IF;
  IF l.service='search' THEN
    SELECT coalesce(bool_or(report<>'pairs'),false),max(date) FILTER (WHERE report='pairs')
      INTO is_limited,limited_through
      FROM (SELECT date,report FROM public.search_daily WHERE link_id=target AND NOT published
            GROUP BY date,report HAVING count(*)>=50000) capped;
    c.limited := c.limited OR is_limited;
    IF c.pairs_limited THEN limited_through := c.date_to; END IF;
    IF l.pairs_limited_through NOT BETWEEN c.date_from AND c.date_to THEN
      limited_through := greatest(limited_through,l.pairs_limited_through);
    END IF;
    DELETE FROM public.search_daily WHERE link_id=target AND published AND report<>'hours' AND date BETWEEN c.date_from AND c.date_to;
    UPDATE public.search_daily SET published=true WHERE link_id=target AND NOT published;
  ELSE
    DELETE FROM public.analytics_daily WHERE link_id=target AND published AND date BETWEEN c.date_from AND c.date_to;
    UPDATE public.analytics_daily SET published=true WHERE link_id=target AND NOT published;
  END IF;
  UPDATE public.property_links SET date_from=least(date_from,c.date_from),date_to=greatest(date_to,c.date_to),
    pairs_from=CASE WHEN service='search' THEN least(pairs_from,c.date_from) END,
    pairs_to=CASE WHEN service='search' THEN greatest(pairs_to,c.date_to) END,
    pairs_limited_through=limited_through,
    synced_at=now(),limited=c.limited OR (limited AND (date_from<c.date_from OR date_to>c.date_to))
    WHERE id=target RETURNING * INTO l;
  today := (now() AT TIME ZONE (l.property->>'timeZone'))::date;
  UPDATE public.sync_cursors SET lease=NULL,attempts=0,date_from=NULL,date_to=NULL,report=NULL,next_offset=0,
    limited=false,pairs_limited=false,status='ready',next_at=CASE
      WHEN l.service='search' AND (l.pairs_to<today OR l.pairs_from>today-479) THEN now()
      WHEN l.service='search' THEN now()+interval '3 hours'
      WHEN l.date_to<today-1 THEN now()
      ELSE now()+interval '1 day' END WHERE link_id=target;
  RETURN true;
END $$;
