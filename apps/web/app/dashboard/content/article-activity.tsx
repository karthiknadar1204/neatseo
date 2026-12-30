import type { ArticleDetail } from "@repo/contracts";
import {
  ArrowRight,
  Check,
  CircleAlert,
  Clock3,
  FileText,
  GitMerge,
  GitPullRequest,
  Globe2,
  History,
  ListCheck,
  Search,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { localDate } from "../providers/format";
import { articleState } from "@repo/contracts";
import { retryTime, stepTitle } from "@repo/contracts";

type Event = {
  title: string;
  icon: LucideIcon;
  at?: string | null;
  note?: string;
  revision?: number;
  tab?: "plan" | "evidence" | "draft" | "review" | "preview" | "performance";
  attention?: boolean;
};

const actions = {
  plan: "View plan",
  evidence: "View evidence",
  draft: "Read draft",
  review: "View checks",
  preview: "View preview",
  performance: "View performance",
};

function milestones(a: ArticleDetail) {
  const { editorial, evidence, live, publication } = a;
  const events: Event[] = [
    {
      title: "Topic selected",
      icon: ListCheck,
      at: a.createdAt,
      note: a.keyword,
    },
  ];
  if (evidence) {
    const reused = Date.parse(evidence.retrievedAt) < Date.parse(a.createdAt);
    events.push({
      title: reused ? "Saved research reused" : "Research completed",
      icon: Search,
      at: reused ? null : evidence.retrievedAt,
      note:
        a.facts +
        (a.facts === 1 ? " fact from " : " facts from ") +
        a.sources +
        (a.sources === 1 ? " source" : " sources"),
      tab: "evidence",
    });
  }
  if (a.plan)
    events.push({
      title: "Article plan prepared",
      icon: ListCheck,
      tab: "plan",
    });
  if (a.draft)
    events.push({
      title: "Article written",
      icon: FileText,
      at: editorial?.revisions[0]?.at,
      tab: "draft",
    });
  const revisions = editorial?.revisions ?? [];
  const decisions = editorial?.decisions ?? [];
  for (const revision of revisions) {
    events.push({
      title: {
        writer: "Original revision",
        repair: "Editorial repair completed",
        edit: "Draft edited",
        restore: "Draft restored",
        verify: "Draft rechecked",
        feedback: "Draft revised from feedback",
      }[revision.origin],
      note: [
        revision.feedback,
        revision.report && "Score " + revision.report.score + "/100",
      ]
        .filter(Boolean)
        .join(" · "),
      icon: revision.origin === "repair" ? Wrench : History,
      at: revision.at,
      revision: revision.revision,
    });
    for (const decision of decisions.filter(
      (d) => d.revision === revision.revision,
    )) {
      events.push({
        title:
          decision.action === "discard"
            ? "Draft discarded"
            : decision.action === "automatic"
              ? "Draft approved automatically"
              : "Draft approved",
        icon: decision.action === "discard" ? History : Check,
        revision: revision.revision,
        at: decision.at,
        tab: "review",
      });
    }
  }
  if (a.implementation) {
    const preview = a.implementation;
    events.push({
      title: "Website preview · " + preview.status,
      note: [preview.route, ...preview.files.map((f) => f.path), preview.reason]
        .filter(Boolean)
        .join(" · "),
      icon: Globe2,
      tab: "preview",
    });
  }
  if (publication?.number)
    events.push({
      title: publication.rollbackOf
        ? "Rollback request opened"
        : "Pull request opened",
      note: "#" + publication.number + " · " + publication.branch,
      at: publication.openedAt,
      icon: GitPullRequest,
      tab: "preview",
    });
  if (publication?.checks.length)
    events.push({
      title: "GitHub checks",
      note: publication.checks.map((c) => c.name + " · " + c.status).join(", "),
      icon: ListCheck,
      at: publication.checkedAt,
      tab: "preview",
    });
  if (publication?.mergedAt || live?.mergedAt)
    events.push({
      title: publication?.rollbackOf
        ? "Rollback merged"
        : "Pull request merged",
      icon: GitMerge,
      at: publication?.mergedAt ?? live?.mergedAt,
      tab: "preview",
    });
  for (const entry of live?.history ?? [])
    events.push({
      title: entry.message,
      at: entry.at,
      icon: Globe2,
      tab: "preview",
    });
  if (live?.verifiedAt && live.status === "live") {
    events.push({
      title:
        live.deployment === "failure"
          ? "Public page verified"
          : "Deployment verified",
      note: live.url,
      icon: Globe2,
      at: live.verifiedAt,
      tab: "performance",
    });
    if (live.indexing.status === "indexed")
      events.push({
        title: "Google indexed the article",
        icon: Search,
        at: live.indexing.checkedAt,
        tab: "performance",
      });
    if (live.indexing.status === "failed")
      events.push({
        title: "Google inspection failed",
        icon: CircleAlert,
        at: live.indexing.checkedAt,
        tab: "preview",
        attention: true,
      });
  }
  const state = articleState(a, false);
  const retry = a.status === "queued" ? retryTime(a) : null;
  if (!a.superseded && retry) {
    events.push({
      title: "Automatic retry scheduled",
      icon: Clock3,
      note: "Next attempt · " + localDate(retry, a.timeZone),
      at: a.updatedAt,
    });
  } else if (!a.superseded && live?.deployment === "failure") {
    events.push({
      title: "Deployment failed",
      icon: CircleAlert,
      attention: true,
      tab: "preview",
      at: live.checkedAt,
    });
  } else if (state.group !== "live" && a.review !== "discarded") {
    const attention =
      state.group === "stopped" ||
      state.group === "waiting" ||
      live?.status === "failed";
    const preview = !!(
      publication ||
      a.implementation ||
      a.review === "approved"
    );
    events.push({
      title:
        a.status === "failed" && a.stage === "verify" && !a.superseded
          ? "Verification interrupted"
          : state.label,
      icon: attention ? CircleAlert : Clock3,
      attention,
      at: a.updatedAt,
      tab: a.superseded
        ? undefined
        : preview
          ? "preview"
          : a.draft
            ? "review"
            : undefined,
    });
  }
  return events.reverse();
}

function openRevision() {
  if (!location.hash.startsWith("#article-revision-")) return;
  const item = document.getElementById(location.hash.slice(1));
  if (item instanceof HTMLDetailsElement) {
    item.open = true;
    item.scrollIntoView({ block: "start" });
  }
}

export function ArticleActivity({
  article,
  open,
  showReceipts,
}: {
  showReceipts: (filter: string) => void;
  article: ArticleDetail;
  open: (tab: string) => void;
}) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    openRevision();
    window.addEventListener("hashchange", openRevision);
    return () => window.removeEventListener("hashchange", openRevision);
  }, [article.id]);
  const term = query.trim().toLowerCase();
  const events = milestones(article).filter(
    (e) =>
      !term ||
      [
        e.title,
        e.note,
        e.revision && "Revision " + e.revision,
        e.tab,
        e.at && localDate(e.at, article.timeZone),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term),
  );
  const receipts = term
    ? article.receipts.filter((r) =>
        [r.provider, r.status, r.step, stepTitle(r.step), r.id, r.preview]
          .join(" ")
          .toLowerCase()
          .includes(term),
      )
    : [];
  return (
    <section className="mb-6 grid min-w-0 gap-4 border-b pb-5">
      <h2 className="font-medium tracking-tight">Article activity</h2>
      <InputGroup>
        <InputGroupAddon>
          <Search aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search article activity"
          placeholder="Search events, revisions or provider receipts"
        />
      </InputGroup>
      {term && (
        <p role="status" className="text-sm text-muted-foreground">
          {events.length + receipts.length === 0
            ? "No matching events or receipts."
            : [
                events.length + (events.length === 1 ? " event" : " events"),
                receipts.length +
                  (receipts.length === 1 ? " receipt" : " receipts"),
              ].join(" · ")}
        </p>
      )}
      {(!term ? article.receipts.length > 0 : receipts.length > 0) && (
        <a
          className="text-sm text-primary hover:underline"
          href="#provider-activity"
          onClick={() => showReceipts(query.trim())}
        >
          View provider activity ·{" "}
          {term
            ? receipts.length + (receipts.length === 1 ? " match" : " matches")
            : article.receipts.length +
              (article.receipts.length === 1 ? " request" : " requests")}
        </a>
      )}
      <ol aria-label="Article activity" className="grid min-w-0">
        {events.map(
          ({ title, icon: Icon, at, note, tab, revision, attention }, i) => (
            <li
              key={i}
              className="group grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] gap-3"
            >
              <div className="flex flex-col items-center gap-1" aria-hidden>
                <Icon
                  className={cn(
                    "size-8 rounded-full p-2",
                    attention
                      ? "bg-chart-4/10 text-chart-4"
                      : i === 0
                        ? "bg-primary/10 text-primary"
                        : "bg-muted text-muted-foreground",
                  )}
                />
                <div className="w-px grow bg-border group-last:hidden" />
              </div>
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 pt-1.5 pb-6 group-last:pb-0">
                <div className="grid min-w-0 gap-1 wrap-anywhere">
                  <span className="text-sm font-medium">{title}</span>
                  {revision !== undefined && (
                    <a
                      className="w-fit text-sm text-primary hover:underline"
                      aria-label={"Revision " + revision + " · " + title}
                      href={"#article-revision-" + revision}
                      onClick={(e) => {
                        if (location.hash === e.currentTarget.hash)
                          openRevision();
                      }}
                    >
                      Revision {revision}
                    </a>
                  )}
                  {note && (
                    <span className="text-[13px] text-muted-foreground">
                      {note}
                    </span>
                  )}
                  {at && (
                    <time
                      dateTime={at}
                      className="text-xs tabular-nums text-muted-foreground"
                    >
                      {localDate(at, article.timeZone)}
                    </time>
                  )}
                </div>
                {tab && (
                  <Button
                    size="xs"
                    variant="link"
                    className="h-auto px-0"
                    onClick={() => open(tab)}
                    aria-label={
                      events.findIndex((e) => e.tab === tab) === i
                        ? undefined
                        : (tab === "preview" && article.live
                            ? "View deployment"
                            : actions[tab]) +
                          " · " +
                          title
                    }
                  >
                    {tab === "preview" && article.live
                      ? "View deployment"
                      : actions[tab]}{" "}
                    <ArrowRight />
                  </Button>
                )}
              </div>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}
