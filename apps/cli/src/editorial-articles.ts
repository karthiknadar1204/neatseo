import {
  articleSubmission,
  articleStop,
  pendingUpdateChecks,
  articleOutline,
  editorialCommand,
  outlineChange,
  pageFormats,
  type DirectedBrief,
  type ArticleDetail,
  type ContentItem,
  type ContentDashboard,
  type ArticleSummary,
  type EditorialRevision,
} from "@repo/contracts";
import { resolveTemplate, type Registry } from "./editorial-templates";
import { CliError } from "./session";
import {
  type Fields,
  type Client,
  diff,
  render,
  parseObject,
  readText,
  requireValue,
  version,
  integer,
  watch,
  pagination,
  select,
} from "./editorial-common";

type Queue = {
  rows: ContentItem[];
  total: number;
  nextId: string | null;
  schedule: ContentDashboard["schedule"];
};
type Note = {
  id: string;
  notes: DirectedBrief;
  suggestion_id: string | null;
  updated_at: string;
  found: boolean;
};
async function approved(api: Client, topic: string | undefined, idea: unknown) {
  const matches: ContentItem[] = [];
  let page: Queue;
  let offset = 0;
  do {
    page = await api.get<Queue>("get_content", {
      status: "approved",
      offset,
      limit: 100,
    });
    for (const i of page.rows)
      if (
        idea ? i.id === idea : i.keyword.toLowerCase() === topic?.toLowerCase()
      )
        matches.push(i);
    offset += page.rows.length;
  } while (page.rows.length && offset < page.total);
  if (matches.length > 1)
    throw new CliError("Several ideas match this topic. Specify --idea.");
  const item = matches[0];
  if (item && topic && item.keyword.toLowerCase() !== topic.toLowerCase())
    throw new CliError(
      "The selected idea does not match the requested keyword.",
    );
  return { item, nextId: page.nextId, schedule: page.schedule };
}
async function create(api: Client, v: Fields) {
  select(v, [
    "confirm",
    "dryRun",
    "topic",
    "title",
    "brief",
    "audience",
    "idea",
    "template",
    "language",
    "mode",
    "outlineOnly",
    "draftOnly",
    "stopAfter",
    "writeNow",
    "target",
    "request",
    "version",
    "expected",
  ]);
  const note = v.brief
    ? await api.get<Note>("get_research_notes", { id: v.brief })
    : undefined;
  if (note && (!note.found || note.notes.kind !== "neatseo.brief.v1"))
    throw new CliError("Choose a saved research brief.");
  const b = note?.notes;
  if (v.expected && !note) throw new CliError("--expected requires --brief.");
  if (v.outlineOnly && v.stopAfter && v.stopAfter!=="outline")
    throw new CliError("Choose --outline-only or one later stopping point.");
  const requestedStop=v.outlineOnly?"outline":v.stopAfter??(v.draftOnly?"draft":b?.stopAfter);
  const parsedStop=articleStop.safeParse(requestedStop??"draft");
  if(!parsedStop.success)
    throw new CliError("The brief is saved. Use --outline-only or --stop-after outline|draft|review|preview|pr|live to continue.");
  const stop=parsedStop.data;
  const release=["preview","pr","live"].includes(stop);
  if(release && (v.draftOnly || v.writeNow)) throw new CliError("Use the ordinary queue to continue beyond review. Write now is draft-only.");
  if (b && pendingUpdateChecks(b).length) throw new CliError("Complete the update checks in the brief first: "+pendingUpdateChecks(b).join(", "));
  const pin=note?{id:note.id,version:version(note.updated_at,v.expected,"expected",api.confirmed)}:undefined;
  if (b?.recommendation === "repair" && !b.target)
    throw new CliError("A repair brief requires the exact page URL.");
  if (
    b?.recommendation &&
    !["create", "improve", "repair"].includes(b.recommendation)
  )
    throw new CliError(
      "Research does not recommend writing this page. Review and revise the brief.",
    );
  if (
    (b && v.topic && b.keyword !== v.topic) ||
    (b?.target && v.target && v.target !== b.target) ||
    (note?.suggestion_id && v.idea && note.suggestion_id !== v.idea)
  )
    throw new CliError(
      "The requested topic, target or idea conflicts with the brief.",
    );
  const idea = v.idea ?? note?.suggestion_id;
  const topic =
    idea && !v.topic && !b
      ? undefined
      : requireValue(v.topic ?? b?.keyword, "--topic, --idea or --brief");
  const { item, nextId, schedule } = await approved(api, topic, idea);
  const immediate = v.writeNow === true;
  if (
    immediate &&
    (!item || item.improvement || item.destination || v.target || b?.target)
  )
    throw new CliError(
      "Use --write-now only for the next approved new article.",
    );
  if (!item) {
    if (idea)
      throw new CliError(
        "This idea is not in the approved queue. Inspect its status before creating another article.",
      );
    const id = v.request ?? crypto.randomUUID();
    return api.mutate(
      "propose_suggestion",
      { id, primary_keyword: topic, title: v.title ?? b?.title ?? topic },
      "Propose this topic for review. It must be approved before writing.",
      { approvalRequired: true, brief: v.brief },
    );
  }
  const target =
    v.target ?? b?.target ?? item.improvement?.url ?? item.destination ?? null;
  if (
    (item.improvement?.url && item.improvement.url !== target) ||
    (item.destination && item.destination !== target)
  )
    throw new CliError("The idea requires its approved destination.");
  if (!target && item.id !== nextId)
    return {
      held: true,
      idea: item.id,
      nextId,
      schedule,
      reason:
        "The selected topic is not next. Review the queue order. No other topic has started.",
    };
  if (
    schedule.paused ||
    (immediate ? !schedule.canWriteNow : schedule.startHold) ||
    schedule.busy ||
    schedule.blockers.length ||
    item.blocked
  )
    return {
      held: true,
      idea: item.id,
      schedule,
      reason:
        item.blocked ??
        schedule.startHold ??
        schedule.blockers[0] ??
        schedule.reason ??
        "A topic check is already in progress.",
    };
  const language = v.language ?? b?.language;
  const name = v.template ?? b?.template;
  let format: ContentItem["format"];
  let named;
  let selectedTemplate;
  if (name && name !== "auto") {
    const data = await api.get<Registry>("get_templates");
    const chosen = resolveTemplate(
      data,
      requireValue(name, "--template"),
      requireValue(language ?? data.language, "language"),
      v.version === undefined ? undefined : integer(v.version, "version"),
      true,
    );
    format = chosen.format;
    selectedTemplate = chosen;
    if (!pageFormats.some((f) => f === name))
      named = { name, version: chosen.version };
  }
  const direction = {
    ...named,
    automatic: name === "auto" || undefined,
    formatVersion: named ? undefined : selectedTemplate?.version,
    language,
    audience: v.audience ?? b?.audience,
    mode: v.mode,
    brief:pin,
    stopAfter: b||v.stopAfter?stop:undefined,
    outlineOnly: stop==="outline",
    draftOnly: !release,
  };
  const change = target
    ? { action: "start", ideaId: item.id, target, format, direction }
    : {
        action: immediate ? "write-now" : "check",
        ideaId: item.id,
        format,
        direction,
      };
  if (release) {
    const {publishing}=await api.get<{publishing:{mode:string}|null}>("get_publication");
    if (!publishing || (stop==="live" && publishing.mode!=="merge") || (stop==="pr" && publishing.mode==="manual"))
      throw new CliError("The current GitHub policy does not allow that automatic step. Choose a shorter workflow or review the publication policy.");
  }
  return api.mutate(
    target ? "change_writing" : "change_content",
    { change, confirm: true },
    release ? "Use provider credits and continue through " + stop + " only under current project approvals and GitHub permissions." : immediate
      ? "Spend provider credits to write the next approved draft now outside the schedule. Stop before publication."
      : "Start research and writing using the approved provider settings. Stop for review before publication.",
    {
      idea: item.id,
      topic: item.keyword,
      target,
      schedule,
      brief: v.brief,
      stopAfter:stop,
      briefVersion:pin?.version,
      briefSnapshot:b,
      ...(pin && {next:"Confirm the reviewed brief with --expected "+pin.version+" --confirm."}),
      selection: selectedTemplate
        ? {
            template: selectedTemplate,
            name,
            reason: "Selected for this article",
          }
        : { mode: name === "auto" ? "automatic" : "project" },
    },
  );
}
function articleText(item: EditorialRevision) {
  return [item.title, item.description, item.markdown, render(item.faq)].join(
    "\n\n",
  );
}
async function submit(api: Client, file: unknown, v: Fields) {
  if (file && v.file) throw new CliError("Choose one article file.");
  const raw = await readText(file ?? v.file);
  const { confirm, dryRun, file: _file, ...options } = v;
  const input = raw.trimStart().startsWith("{")
    ? parseObject(raw)
    : { markdown: raw };
  const metadata = new Map(
    Object.keys(articleSubmission.shape).map((key) => [
      key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      key,
    ]),
  );
  metadata.set("pageFormat", "format");
  for (const [key, value] of Object.entries(options)) {
    const field = metadata.get(key) ?? key;
    if (Object.hasOwn(input, field))
      throw new CliError("Supply " + field + " only once.");
    input[field] = value;
  }
  const result = articleSubmission.safeParse(input);
  if (!result.success)
    throw new CliError(
      "Invalid article. Supply complete metadata including " +
        result.error.issues.map((i) => i.path.join(".")).join(", ") +
        ".",
    );
  return api.get("submit_article", { ...result.data, confirm: api.confirmed });
}
export async function articles(
  api: Client,
  [action, arg, idArg]: string[],
  v: Fields,
) {
  if (action === "list")
    return api.get<{ rows: ArticleSummary[] }>("get_articles", pagination(v));
  if (action === "create") return create(api, v);
  if (action === "submit") return submit(api, arg, v);
  select(v, [
    "id",
    "confirm",
    "dryRun",
    "watch",
    "timeout",
    "updatedAt",
    "revision",
    "feedback",
    "file",
    "markdown",
    "outlineMarkdown",
    "title",
    "description",
    "faq",
    "from",
    "to",
    "sections",
    "mode",
    "format",
  ]);
  const outline =
    action === "outline" && ["edit", "approve", "diff"].includes(arg ?? "");
  const id = requireValue((outline ? idArg : arg) ?? v.id, "the article ID");
  const read = () => api.get<ArticleDetail>("get_article", { id });
  if (action === "watch")
    return watch(
      read,
      (a) => !["queued", "running", "waiting"].includes(a.status) || !!a.taskId,
      true,
      v.timeout,
    );
  if (action === "show") return read();
  if (
    action === "brief" ||
    action === "evidence" ||
    (action === "outline" && !outline) ||
    action === "export"
  ) {
    const a = await read();
    if (action === "brief")
      return {
        id,
        keyword: a.keyword,
        target: a.target,
        brief: a.pinnedBrief,
        evidencePolicy: a.evidencePolicy,
        focus: a.focus,
        template: a.template,
        writing: a.writing,
        mode: a.mode,
        plan: a.plan,
      };
    if (action === "evidence")
      return {
        id,
        policy: a.evidencePolicy,
        evidence: a.evidence,
        sections: a.plan?.sections.map(({ heading, factIds }) => ({
          heading,
          factIds,
        })),
        reason: a.reason,
        unread: a.unread,
        receipts: a.receipts,
      };
    if (action === "outline" && v.outlineMarkdown) {
      if (!a.plan) throw new CliError("This article has no outline yet.");
      return (
        a.plan.sections
          .map(
            (s) =>
              "## " +
              s.heading +
              "\n\n" +
              JSON.stringify(
                {
                  outcome: s.outcome,
                  format: s.format,
                  factIds: s.factIds,
                  compactItems: s.compactItems,
                },
                null,
                2,
              ),
          )
          .join("\n\n") + "\n"
      );
    }
    if (action === "outline")
      return {
        id,
        updatedAt: a.updatedAt,
        plan: a.plan,
        review: a.outlineReview,
        template: a.template,
        step: a.step,
      };
    if (!a.draft) throw new CliError("The article has no draft to export.");
    return a.draft.markdown;
  }
  const a = await api.get<ArticleDetail>("get_review", { id });
  const history = a.editorial?.revisions ?? [];
  const current = history.at(-1);
  const report = current?.report;
  if (action === "review") return a;
  if (action === "history")
    return { id, updatedAt: a.updatedAt, ...a.editorial };
  if (action === "issues")
    return {
      id,
      updatedAt: a.updatedAt,
      state: a.review,
      revision: a.revision,
      step: a.step,
      workflow: a.workflow,
      decisions: a.editorial?.decisions,
      attempts: history.map((r) => ({
        revision: r.revision,
        origin: r.origin,
        at: r.at,
        score: r.report?.score,
        issues: r.report?.issues.length,
        fixes: r.report?.fixes,
      })),
      reason: a.reason,
      nextAt: a.nextAt,
      canRecover: a.canRecover,
      score: a.score,
      weights: a.reviewWeights,
      issues: report?.issues,
      claims: report?.claims,
      fixes: report?.fixes,
      checks: report?.scores,
      support: current?.support,
      sources: a.evidence?.sources,
    };
  if (action === "diff") {
    const find = (n: number) => history.find((r) => r.revision === n);
    const after = v.to ? find(integer(v.to, "to")) : current;
    const before = v.from ? find(integer(v.from, "from")) : history.at(-2);
    if (!after || !before)
      throw new CliError(
        "Choose two existing revisions using --from and --to.",
      );
    return {
      from: before.revision,
      to: after.revision,
      patch: diff(articleText(before), articleText(after)),
    };
  }
  if (outline && arg === "diff") {
    const plans = [...(a.outlineReview?.history ?? []), a.plan];
    const from = v.from ? integer(v.from, "from") : plans.length - 1;
    const to = v.to ? integer(v.to, "to") : plans.length;
    if (!plans[from - 1] || !plans[to - 1])
      throw new CliError("Select two existing outline versions.");
    return {
      from,
      to,
      patch: diff(render(plans[from - 1]), render(plans[to - 1])),
    };
  }
  const updatedAt = version(
    a.updatedAt,
    v.updatedAt,
    "updated-at",
    api.confirmed,
  );
  if (outline || action === "generate") {
    if (
      !a.outlineReview ||
      a.outlineReview.releasedAt ||
      !a.plan ||
      a.status !== "paused"
    )
      throw new CliError("No directed outline is waiting for review.");
    if (action === "generate" && !a.outlineReview.approvedAt)
      throw new CliError("Approve this outline before generating the draft.");
    const raw = v.file ? (await readText(v.file)).trim() : undefined;
    const sections = raw?.startsWith("## ")
      ? raw
          .split(/^## /mu)
          .slice(1)
          .map((section) => {
            const [heading, ...lines] = section.split(/\r?\n/u);
            return {
              ...parseObject(lines.join("\n")),
              heading: heading?.trim(),
            };
          })
      : raw
        ? parseObject(raw).sections
        : v.sections;
    if (
      arg === "edit" &&
      !articleOutline.shape.sections.safeParse(sections).success
    )
      throw new CliError(
        "Supply sections and their fact IDs using --json or --file.",
      );
    const change =
      action === "generate"
        ? { action: "generate", mode: v.mode }
        : arg === "edit"
          ? { action: "edit-outline", sections }
          : { action: "approve-outline" };
    if (!outlineChange.safeParse(change).success)
      throw new CliError("Choose --mode immediate, batch or agent.");
    return api.mutate(
      "change_outline",
      { id, updatedAt, change, confirm: true },
      action === "generate"
        ? "Write and verify the draft using project credits."
        : "Update this outline without starting generation.",
      {
        plan: a.plan,
        ...(arg === "edit" && {
          patch: diff(render(a.plan.sections), render(sections)),
        }),
      },
    );
  }
  if (action === "recover" && !a.canRecover)
    throw new CliError(
      "This revision cannot be recovered automatically. Inspect articles issues.",
    );
  let change: Fields = {
    id,
    updatedAt,
    action: action === "recover" ? "verify" : action,
  };
  if (action === "edit") {
    if (!current) throw new CliError("This draft has no editable revision.");
    const markdown = v.file
      ? await readText(v.file)
      : requireValue(v.markdown, "--file");
    change = {
      ...change,
      title: v.title ?? current.title,
      description: v.description ?? current.description,
      faq: v.faq ?? current.faq,
      markdown,
    };
  } else if (action === "revise" || action === "reject") {
    change = {
      ...change,
      action: action === "revise" ? "rewrite" : "reject",
      feedback: v.file
        ? await readText(v.file)
        : requireValue(v.feedback, "--feedback"),
    };
  } else if (action === "restore")
    change.revision = integer(v.revision, "revision");
  const validated = editorialCommand.safeParse(change);
  if (!validated.success)
    throw new CliError(
      "Check the draft change. " +
        validated.error.issues
          .map((issue) => issue.path.join(".") + " " + issue.message)
          .join(", "),
    );
  const impact =
    action === "approve"
      ? a.draftOnly
        ? "Approve this draft for a preview. Publication requires a separate decision."
        : "Approve this revision for implementation under the project's publishing policy."
      : action === "reject"
        ? "Request changes and keep the draft."
        : action === "discard"
          ? "Discard this draft."
          : "Update or verify the draft. Model-assisted actions can use project credits.";
  return api.mutate("review_article", { change: validated.data }, impact, {
    revision: a.revision,
    currentState: a.review,
    ...(action === "edit" &&
      current && { patch: diff(current.markdown, String(change.markdown)) }),
  });
}
