UPDATE provider_capabilities
SET version=version+1, permission_at=now(),
    settings=settings || '{"customerOnly":true,"login":"unknown","markets":["United States"],"languages":["en"]}'::jsonb ||
      jsonb_build_object('capabilities', (settings->'capabilities') || '{"text":true,"sources":true,"location":true}'::jsonb),
    reason='Connect and verify a DataForSEO account for US English checks.'
WHERE id='google-mode' AND version=1
  AND settings->>'supplier'='dataforseo' AND settings->>'channel'='app'
  AND permission_at IS NULL AND verified_at IS NULL;
