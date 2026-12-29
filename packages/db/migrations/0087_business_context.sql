CREATE TABLE "context_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"author" text,
	"modified_at" timestamp with time zone,
	"imported_at" timestamp with time zone NOT NULL,
	"retired_at" timestamp with time zone,
	"passages" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "context_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "context_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"key" text NOT NULL,
	"previous" uuid,
	"status" text NOT NULL,
	"proofs" jsonb NOT NULL,
	"uses" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"retired_at" timestamp with time zone,
	"reviewer_id" text,
	"reviewer" text,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "context_facts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "context_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"owner_id" text NOT NULL,
	"account_id" text NOT NULL,
	"account" text,
	"external_id" text NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"sealed" text,
	"status" text NOT NULL,
	"attempted_at" timestamp with time zone,
	"succeeded_at" timestamp with time zone,
	"next_at" timestamp with time zone,
	"error" text,
	"cursor" text,
	"generation" integer NOT NULL,
	"failures" integer NOT NULL,
	CONSTRAINT "context_scope_id" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "context_location" UNIQUE("workspace_id","project_id","provider","account_id","external_id"),
	CONSTRAINT "context_provider" CHECK ("context_sources"."provider" in ('owner','website','example','slack','notion','google-docs')),
	CONSTRAINT "context_status" CHECK ("context_sources"."status" in ('syncing','current','paused','partial','retry','reconnect'))
);
--> statement-breakpoint
ALTER TABLE "context_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "context_documents" ADD CONSTRAINT "context_document_source_fk" FOREIGN KEY ("workspace_id","project_id","source_id") REFERENCES "public"."context_sources"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_facts" ADD CONSTRAINT "context_fact_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_sources" ADD CONSTRAINT "context_source_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "context_current_document" ON "context_documents" USING btree ("source_id") WHERE "context_documents"."retired_at" is null;--> statement-breakpoint
CREATE INDEX "context_document_versions" ON "context_documents" USING btree ("workspace_id","project_id","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "context_current_fact" ON "context_facts" USING btree ("workspace_id","project_id","key") WHERE "context_facts"."retired_at" is null;--> statement-breakpoint
CREATE INDEX "context_fact_versions" ON "context_facts" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "context_due" ON "context_sources" USING btree ("next_at") WHERE "context_sources"."next_at" is not null;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON context_sources, context_documents, context_facts TO neatseo_runtime;
CREATE POLICY context_sources_owner ON context_sources TO neatseo_runtime
 USING (neatseo.owns(workspace_id) AND project_id::text=current_setting('neatseo.project', true) AND owner_id=current_setting('neatseo.actor', true));
CREATE POLICY context_documents_owner ON context_documents TO neatseo_runtime
 USING (neatseo.owns(workspace_id) AND project_id::text=current_setting('neatseo.project', true));
CREATE POLICY context_facts_owner ON context_facts TO neatseo_runtime
 USING (neatseo.owns(workspace_id) AND project_id::text=current_setting('neatseo.project', true));
--> statement-breakpoint
CREATE FUNCTION neatseo.context_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text,"sourceId" uuid,generation integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s.workspace_id,s.project_id,s.owner_id,s.id,s.generation
 FROM public.context_sources s JOIN public.workspaces w ON w.id=s.workspace_id AND w.owner_id=s.owner_id
 WHERE (target IS NULL OR s.id=target) AND s.sealed IS NOT NULL AND s.next_at<=now()
 AND s.status NOT IN ('paused','reconnect') ORDER BY s.next_at LIMIT 500
$$;
REVOKE ALL ON FUNCTION neatseo.context_due(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION neatseo.context_due(uuid) TO neatseo_runtime;
