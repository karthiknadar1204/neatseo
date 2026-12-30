CREATE FUNCTION neatseo.guard_article_template() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.stage <> 'research' OR OLD.status <> 'running'
    OR OLD.input ? 'format' OR NOT OLD.context ? 'formatOptions'
    OR NEW.context ? 'formatOptions' OR NEW.input->>'format' IS NULL
    OR NEW.input->'template' IS DISTINCT FROM OLD.context->'formatOptions'->(NEW.input->>'format')
    OR (NEW.input->'disabledBlocks' @> (OLD.input->'disabledBlocks')) IS NOT TRUE
    OR (NEW.input->'disabledBlocks' @> coalesce(NEW.input#>'{template,prohibitedBlocks}', '[]'::jsonb)) IS NOT TRUE
    OR (NEW.input #- '{writing,examples}') - ARRAY['format','template','disabledBlocks']
       IS DISTINCT FROM (OLD.input #- '{writing,examples}') - 'disabledBlocks'
  THEN
    RAISE EXCEPTION 'Article inputs can only change when choosing the initial template' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER pin_article_template BEFORE UPDATE OF input ON article_runs
FOR EACH ROW WHEN (current_user = 'neatseo_runtime')
EXECUTE FUNCTION neatseo.guard_article_template();
--> statement-breakpoint
GRANT UPDATE(input) ON article_runs TO neatseo_runtime;
