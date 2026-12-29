CREATE TABLE "report_daily" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version" text NOT NULL,
	"time_zone" text NOT NULL,
	"day" date NOT NULL,
	"stamp" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"records" jsonb NOT NULL,
	"built_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_daily_workspace_id_project_id_version_time_zone_day_pk" PRIMARY KEY("workspace_id","project_id","version","time_zone","day")
);
--> statement-breakpoint
ALTER TABLE "report_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "report_snapshots" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"fingerprint" text NOT NULL,
	"report" jsonb NOT NULL,
	"current_records" jsonb NOT NULL,
	"previous_records" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_content" UNIQUE("workspace_id","project_id","fingerprint")
);
--> statement-breakpoint
ALTER TABLE "report_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "report_daily" ADD CONSTRAINT "report_daily_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_snapshots" ADD CONSTRAINT "report_snapshots_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_report_lookup" ON "projects" USING btree ("id");--> statement-breakpoint
CREATE INDEX "check_report_period" ON "checks" USING btree ("workspace_id","project_id","created_at");
--> statement-breakpoint
CREATE POLICY report_history ON report_snapshots FOR SELECT TO neatseo_runtime
 USING (neatseo.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY save_report ON report_snapshots FOR INSERT TO neatseo_runtime
 WITH CHECK (neatseo.assigned(workspace_id,project_id));
--> statement-breakpoint
GRANT SELECT,INSERT ON report_snapshots TO neatseo_runtime;
--> statement-breakpoint
CREATE POLICY daily_read ON report_daily FOR SELECT TO neatseo_runtime
 USING (neatseo.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY daily_rebuild ON report_daily TO neatseo_runtime
 USING (neatseo.owns(workspace_id) AND neatseo.in_project(workspace_id,project_id));
--> statement-breakpoint
GRANT SELECT,INSERT,DELETE ON report_daily TO neatseo_runtime;
--> statement-breakpoint
CREATE FUNCTION neatseo.report_workspace(project_key uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.workspace_id FROM public.projects p
 WHERE p.id=project_key AND current_setting('neatseo.workspace',true)='directory'
 AND (neatseo.role_for(p.workspace_id)='owner' OR EXISTS (
   SELECT FROM public.project_access a WHERE a.project_id=p.id AND a.workspace_id=p.workspace_id AND a.user_id=neatseo.actor()
 ))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION neatseo.report_workspace(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION neatseo.report_workspace(uuid) TO neatseo_runtime;
