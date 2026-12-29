UPDATE context_sources
SET status = 'paused', next_at = NULL, generation = generation + 1,
    sync = coalesce(sync, '{}'::jsonb) || '{"withhold":true}'::jsonb
WHERE provider = 'slack';
--> statement-breakpoint
ALTER TABLE "context_sources" DROP CONSTRAINT "context_provider";--> statement-breakpoint
ALTER TABLE "context_sources" ADD CONSTRAINT "context_provider" CHECK ("context_sources"."provider" in ('owner','website','example','notion','google-docs') or ("context_sources"."provider" = 'slack' and "context_sources"."status" = 'paused' and "context_sources"."next_at" is null and ("context_sources"."sync"->>'withhold') is not distinct from 'true'));
