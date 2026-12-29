GRANT USAGE ON SCHEMA public, neatseo TO neatseo_worker;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION neatseo.actor(), neatseo.in_workspace(uuid) TO neatseo_worker;
--> statement-breakpoint
ALTER POLICY member_projects ON projects TO neatseo_runtime;
--> statement-breakpoint
ALTER POLICY scheduled_project ON projects TO neatseo_worker;
--> statement-breakpoint
ALTER POLICY owner_schedule ON project_service_grants TO neatseo_runtime;
--> statement-breakpoint
ALTER POLICY member_schedule ON project_service_grants TO neatseo_runtime;
--> statement-breakpoint
ALTER POLICY scheduled_grant ON project_service_grants TO neatseo_worker;
--> statement-breakpoint
REVOKE SELECT ON project_service_grants FROM neatseo_runtime;
--> statement-breakpoint
GRANT SELECT (workspace_id, project_id) ON project_service_grants TO neatseo_runtime;
--> statement-breakpoint
GRANT SELECT (id, workspace_id, name) ON projects TO neatseo_worker;
--> statement-breakpoint
GRANT SELECT (workspace_id, project_id) ON project_service_grants TO neatseo_worker;
--> statement-breakpoint
GRANT SELECT, UPDATE (observed_at) ON api_builds TO neatseo_worker;
--> statement-breakpoint
REVOKE UPDATE (observed_at) ON api_builds FROM neatseo_runtime;
