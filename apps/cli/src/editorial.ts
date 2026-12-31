import { CliError } from "./session";
import { type Call, type Fields, client, fields } from "./editorial-common";
import { templates } from "./editorial-templates";
import { articles } from "./editorial-articles";
import { publish, pages } from "./editorial-publish";

export const editorialCommands: Record<string, string> = {};
function define(group: string, actions: string, operation: string) {
  for (const action of actions.split(" "))
    editorialCommands[group + " " + action] = operation;
}
define("templates", "list show versions export validate diff", "get_templates");
define("templates", "presets", "List editorial presets and required evidence.");
define("templates", "preview", "preview_template");
define(
  "templates",
  "create import edit approve restore default",
  "manage_template",
);
define("templates", "lock", "change_template");
define("articles", "create", "change_content");
define("articles", "list", "get_articles");
define("articles", "brief outline evidence watch show export", "get_article");
define("articles", "submit", "submit_article");
define("articles", "generate", "change_outline");
define("articles", "review history issues diff", "get_review");
define(
  "articles",
  "revise edit verify approve restore reject discard recover",
  "review_article",
);
define("articles outline", "edit approve", "change_outline");
define("articles outline", "diff", "get_review");
define("publish", "status checks", "get_publication");
define("publish", "capture", "get_article_capture");
define("publish", "screenshot", "get_article_live_screenshot");
define(
  "publish",
  "preview build request pr merge verify rollback refresh retry close stop-auto-merge",
  "change_publication",
);
define("pages", "list show", "get_live_pages");
define("pages", "history diff", "get_page_history");
define("pages", "adopt verify revise approve discard edit restore", "change_live_page");
define("pages", "affected", "get_context_fact");

export async function editorial(
  path: string[],
  flags: Map<string, string | undefined>,
  input: Fields,
  call: Call,
): Promise<unknown> {
  const [group, action, arg] = path;
  const nested =
    group === "articles" &&
    action === "outline" &&
    arg &&
    ["approve", "edit", "diff"].includes(arg);
  const key = path.slice(0, nested ? 3 : 2).join(" ");
  if (
    !group ||
    !action ||
    !Object.hasOwn(editorialCommands, key) ||
    path.length > (nested ? 4 : 3)
  )
    throw new CliError(
      "Choose a supported command from neatseo help " + group + ".",
    );
  const values = fields(flags, input);
  if (values.dryRun && values.confirm)
    throw new CliError("Choose either --dry-run or --confirm.");
  const api = client(call, values);
  if (group === "templates") return templates(api, path.slice(1), values);
  if (group === "articles") return articles(api, path.slice(1), values);
  if (group === "publish") return publish(api, action, arg, values);
  return pages(api, action, arg, values);
}
