INSERT INTO price_versions(id,target_id,rates) VALUES
 ('claude-response-v1','claude-response','{"currency":"USD","input":1000000,"output":5000000,"observation":600,"search":10000,"judgment":0,"rendering":0}'),
 ('perplexity-response-v1','perplexity-response','{"currency":"USD","input":1000000,"output":1000000,"observation":600,"search":5000,"judgment":0,"rendering":0}');
--> statement-breakpoint
INSERT INTO provider_capabilities(id,version,permission_at,verified_at,reason,settings,rate)
SELECT target_id,1,now(),NULL,'Verify your DataForSEO connection to check this model.',
  jsonb_build_object(
    'channel','api','supplier','dataforseo','customerOnly',true,'login','api-key','search',true,
    'markets',jsonb_build_array('India','Canada','United States','United Kingdom','Australia'),
    'languages',jsonb_build_array('en'),'assistant',assistant,'model',model,
    'capabilities',jsonb_build_object('text',true,'inlineCitations',true,'sources',true,'queries',queries,'location',true)),
  target_id||'-v1'
FROM (VALUES
  ('claude-response','Claude','claude-haiku-4-5-20251001',true),
  ('perplexity-response','Perplexity','sonar',false)
) AS routes(target_id,assistant,model,queries);
--> statement-breakpoint
DO $migration$
DECLARE
  claim_sql text:=pg_get_functiondef('neatseo.claim_check(uuid)'::regprocedure);
  receipt_sql text:=pg_get_functiondef('neatseo.claim_collection_receipt()'::regprocedure);
  deadline text:=$expr$WHEN c.input#>>'{route,channel}'='app' THEN interval '150 seconds'$expr$;
  collector text:=$expr$x.input#>>'{route,supplier}'='dataforseo' AND x.input#>>'{route,channel}'='app'$expr$;
BEGIN
  IF strpos(claim_sql,deadline)=0 OR strpos(receipt_sql,collector)=0 THEN
    RAISE EXCEPTION 'Expected collection lease or receipt selector is missing';
  END IF;
  EXECUTE replace(claim_sql,deadline,
    $expr$WHEN c.input#>>'{route,supplier}'='dataforseo' OR c.input#>>'{route,channel}'='app' THEN interval '150 seconds'$expr$);
  EXECUTE replace(receipt_sql,collector,
    $expr$x.input#>>'{route,supplier}'='dataforseo' AND x.input#>>'{route,channel}' IN ('app','api')$expr$);
END $migration$;
