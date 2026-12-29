CREATE FUNCTION neatseo.claim_collection_receipt() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.checks; k public.provider_connections; stamp timestamptz; q jsonb; token uuid:=gen_random_uuid();
BEGIN
 SELECT x.* INTO c FROM public.check_attempts a JOIN public.checks x ON x.id=a.check_id
 WHERE a.submitted_at>now()-interval '24 hours' AND a.receipt_id IS NULL AND a.raw IS NULL
   AND x.status='unresolved' AND x.error='SUBMISSION_UNCERTAIN' AND x.due_at<=now()
   AND x.input#>>'{route,supplier}'='dataforseo' AND x.input#>>'{route,channel}'='app'
   AND x.input->>'funding'='customer' AND x.input->>'attemptId'=a.attempt_id::text
 ORDER BY x.due_at,x.id LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.checks SET due_at=now()+CASE WHEN finished_at>now()-interval '30 minutes'
   THEN interval '5 minutes' ELSE interval '1 hour' END WHERE id=c.id;
 SELECT submitted_at INTO STRICT stamp FROM public.check_attempts WHERE check_id=c.id;
 SELECT data INTO STRICT q FROM public.spend_quotes WHERE id=c.quote_id AND workspace_id=c.workspace_id AND project_id=c.project_id;
 PERFORM set_config('neatseo.workspace',c.workspace_id::text,true),set_config('neatseo.project',c.project_id::text,true),set_config('neatseo.actor',c.owner_id,true);
 IF neatseo.owns(c.workspace_id) IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT * INTO k FROM public.provider_connections
 WHERE workspace_id=c.workspace_id AND project_id=c.project_id AND supplier='dataforseo'
   AND id=coalesce(q#>>ARRAY['targetConnections',c.input#>>'{route,id}','id'],q#>>'{plan,connectionId}')::uuid
   AND version=coalesce(q#>>ARRAY['targetConnections',c.input#>>'{route,id}','version'],q->>'connectionVersion')::int
   AND status='verified' AND verified_models ? (c.input->>'model')
   AND neatseo.connection_granted(c.workspace_id,c.project_id,owner_id);
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.checks SET lease=token WHERE id=c.id;
 RETURN jsonb_build_object('id',c.id,'lease',token,'input',c.input,'submittedAt',stamp,
   'credential',jsonb_build_object('id',k.id,'workspaceId',k.workspace_id,'projectId',k.project_id,
     'ownerId',k.owner_id,'version',k.version,'supplier',k.supplier,'sealed',k.sealed));
END $$;
--> statement-breakpoint
CREATE FUNCTION neatseo.restore_collection_receipt(check_key uuid, token uuid, receipt text, body text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE payload json:=body::json;
BEGIN
 IF receipt IS NULL OR payload#>>'{tasks,0,id}' IS DISTINCT FROM receipt
   OR payload#>>'{recovery,id}' IS DISTINCT FROM receipt THEN RETURN false; END IF;
 UPDATE public.checks c SET status='submitting',finished_at=NULL,outcome='pending',error=NULL
 FROM public.check_attempts a
 WHERE c.id=check_key AND c.lease=token AND c.due_at>now() AND c.status='unresolved'
   AND c.error='SUBMISSION_UNCERTAIN' AND c.input#>>'{route,supplier}'='dataforseo'
   AND a.check_id=c.id AND a.receipt_id IS NULL AND a.raw IS NULL
   AND a.attempt_id::text=payload#>>'{tasks,0,data,tag}' AND a.attempt_id::text=payload#>>'{recovery,metadata,tag}';
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT neatseo.record_response(check_key,token,'final',receipt,body,NULL) THEN RETURN false; END IF;
 UPDATE public.check_attempts SET recovered=true WHERE check_id=check_key;
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.claim_collection_receipt(),neatseo.restore_collection_receipt(uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION neatseo.claim_collection_receipt(),neatseo.restore_collection_receipt(uuid,uuid,text,text) TO neatseo_worker;
