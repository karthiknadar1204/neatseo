CREATE TABLE "research_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"site" text NOT NULL,
	"idea_id" uuid,
	"notes" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_note_object" CHECK (jsonb_typeof(notes)='object')
);
--> statement-breakpoint
ALTER TABLE "research_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "research_notes" ADD CONSTRAINT "research_notes_idea_id_content_ideas_id_fk" FOREIGN KEY ("idea_id") REFERENCES "public"."content_ideas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_notes" ADD CONSTRAINT "research_notes_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "research_note_idea" ON "research_notes" USING btree ("workspace_id","project_id","idea_id");--> statement-breakpoint
CREATE INDEX "research_note_recent" ON "research_notes" USING btree ("workspace_id","project_id","created_at") WHERE idea_id is null;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE(notes,updated_at) ON research_notes TO neatseo_runtime;
CREATE POLICY research_note_access ON research_notes TO neatseo_runtime
  USING (
    neatseo.in_project(workspace_id,project_id) AND neatseo.owns(workspace_id)
    AND EXISTS (
      SELECT 1 FROM site_profiles s WHERE s.workspace_id=research_notes.workspace_id
        AND s.project_id=research_notes.project_id AND s.url=research_notes.site
        AND neatseo.host_verified(s.workspace_id,s.project_id,s.hostname)
    )
    AND (idea_id IS NULL OR EXISTS (
      SELECT 1 FROM content_ideas i WHERE i.id=research_notes.idea_id
        AND i.workspace_id=research_notes.workspace_id AND i.project_id=research_notes.project_id
        AND i.site=research_notes.site
    ))
  );
