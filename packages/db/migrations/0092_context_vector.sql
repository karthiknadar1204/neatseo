CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
ALTER TABLE "context_facts" ADD COLUMN "embedding" vector(384);--> statement-breakpoint
ALTER TABLE "context_facts" ADD COLUMN "embedding_key" text;
