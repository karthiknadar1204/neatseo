CREATE OR REPLACE FUNCTION neatseo.suggestion_context(check_id uuid, lease_id uuid)
RETURNS TABLE (statement text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT f.detail->>'publicText'
 FROM public.checks c
 JOIN public.workspaces w ON w.id=c.workspace_id AND w.owner_id=c.owner_id
 CROSS JOIN LATERAL jsonb_array_elements_text(c.input->'suggestionFacts') WITH ORDINALITY picked(id,idx)
 JOIN public.context_facts f ON f.workspace_id=c.workspace_id AND f.project_id=c.project_id AND f.id=picked.id::uuid
 WHERE c.id=check_id AND c.lease=lease_id AND c.status='submitting' AND c.due_at>now()
 AND c.input->>'purpose'='onboarding' AND c.input#>>'{route,channel}'<>'app'
 AND c.input#>>'{route,supplier}'=f.detail#>>'{route,supplier}' AND c.input->>'model'=f.detail#>>'{route,model}'
 AND f.status IN ('approved','scheduled') AND f.retired_at IS NULL AND f.detail->>'publicText' IS NOT NULL
 AND coalesce((f.detail->>'effectiveFrom')::timestamptz<=now(),true)
 AND coalesce((f.detail->>'effectiveUntil')::timestamptz>now(),true)
 AND NOT EXISTS (
   SELECT FROM public.context_facts newer
   WHERE newer.workspace_id=c.workspace_id AND newer.project_id=c.project_id AND newer.created_at>c.created_at
 )
 AND EXISTS (
   SELECT FROM jsonb_array_elements(f.proofs) p
   JOIN public.context_documents d ON d.id=(p->>'documentId')::uuid AND d.retired_at IS NULL
   JOIN public.context_sources s ON s.id=d.source_id AND s.workspace_id=c.workspace_id
     AND s.project_id=c.project_id AND s.owner_id=c.owner_id
   WHERE (
     (coalesce(f.detail->>'discussion','false') <> 'true'
       AND coalesce((d.passages->((p->>'index')::int))->>'kind','fact') IN ('fact','proof'))
     OR (f.detail->>'discussion'='true' AND f.reviewer_id=c.owner_id AND f.decided_at IS NOT NULL
       AND f.detail->>'reviewedBy'=c.owner_id AND btrim(f.detail->>'publicText')<>''
       AND (d.passages->((p->>'index')::int))->>'kind'='feedback'
       AND (s.provider='notion' OR (s.provider='google-docs' AND s.sync->>'comments'='true'))
       AND s.sync->>'discussions'='true'
       AND s.sync#>>'{ai,supplier}'=f.detail#>>'{route,supplier}'
       AND s.sync#>>'{ai,model}'=f.detail#>>'{route,model}')
   )
   AND (s.provider IN ('owner','website','example') OR (
     s.status IN ('current','syncing','paused') AND s.sealed IS NOT NULL AND s.failures=0
     AND coalesce(s.sync->>'withhold','false')<>'true'
   ))
 )
 ORDER BY picked.idx
$$;
