ALTER TABLE audit_events
  DROP CONSTRAINT audit_events_workspace_id_project_id_projects_workspace_id_id_f,
  ADD CONSTRAINT audit_events_project_fk
    FOREIGN KEY (workspace_id, project_id)
    REFERENCES projects (workspace_id, id)
    ON DELETE SET NULL (project_id);
--> statement-breakpoint
CREATE POLICY delete_owned_project ON projects FOR DELETE TO neatseo_runtime
USING (
  neatseo.owns(workspace_id)
  AND id::text = current_setting('neatseo.project', true)
);
--> statement-breakpoint
GRANT DELETE ON projects TO neatseo_runtime;
