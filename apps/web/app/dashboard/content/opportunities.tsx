import type {
  ArticleDashboard,
  ArticleSummary,
  ContentDashboard,
  ContentItem,
  PageFormat,
} from "@repo/contracts";
import { ListTree, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { articleHref, projectHref } from "@/app/routes";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Choice } from "../search/keywords/market";
import { amount } from "../search/performance";
import type { Controls } from "./controls";
import { statuses } from "./idea";
import { Reference } from "./reference";
import { formatNames } from "./templates/labels";

const filters = [
  { value: "all", label: "All page types" },
  { value: "comparison", label: "Comparisons" },
  { value: "audience", label: "Audience pages" },
  { value: "guide", label: "Guides" },
  { value: "landing", label: "Landing pages" },
] satisfies { value: PageFormat | "all"; label: string }[];

function evidence(item: ContentItem, article?: ArticleSummary) {
  if (item.blocked) return item.blocked;
  if (article?.sources)
    return `${article.sources} sources · ${article.facts} facts collected`;
  if (item.format === "comparison")
    return "Verify both options against at least two independent sources.";
  if (item.format === "audience")
    return "Show proof for this audience’s task and a useful next step.";
  if (item.format === "landing")
    return "Verify the offer and the next step visitors can take.";
  return "Check supporting sources before drafting.";
}

type Props = Pick<Controls, "submit" | "pending"> & {
  data: ContentDashboard;
  writing: ArticleDashboard | null;
  base: string;
  inspect: (item: ContentItem) => void;
};

export function Opportunities({
  data,
  writing,
  base,
  inspect,
  pending,
  submit,
}: Props) {
  const [filter, choose] = useState<PageFormat | "all">("all");
  const articles = new Map<string, ArticleSummary>();
  for (const article of writing?.articles ?? []) {
    if (
      !article.superseded &&
      article.status !== "cancelled" &&
      !articles.has(article.ideaId)
    )
      articles.set(article.ideaId, article);
  }
  const topics = data.items.filter(
    (item) =>
      item.status === "pending" ||
      (item.status === "approved" && !item.blocked) ||
      ((item.status === "scheduled" || item.status === "review") &&
        articles.get(item.id)?.title),
  );
  const rows = topics.filter(
    (item) => filter === "all" || item.format === filter,
  );
  return (
    <section aria-label="Page opportunities" className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">
          Opportunities · {rows.length}
        </h2>
        <Choice<PageFormat | "all">
          title="Filter by page type"
          value={filter}
          options={filters}
          choose={choose}
        />
      </div>
      {rows.length ? (
        <Card className="min-w-0 gap-0 py-0">
          <ul aria-label="Opportunities" className="min-w-0 divide-y">
            {rows.map((item) => {
              const article = articles.get(item.id);
              const destination =
                item.improvement?.url ?? item.destination ?? article?.target;
              const reason =
                item.rationale ||
                item.improvement?.reason ||
                item.selectionReason;
              return (
                <li
                  key={item.id}
                  className="grid min-w-0 items-center gap-4 p-4 text-sm sm:p-5 lg:grid-cols-[minmax(0,1fr)_auto]"
                >
                  <div className="grid min-w-0 gap-2 wrap-anywhere">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">
                        {item.format
                          ? formatNames[item.format]
                          : "Choose with AI"}
                      </Badge>
                      <Badge variant="secondary">
                        {item.needsDecision
                          ? "Needs approval"
                          : item.status === "approved"
                            ? "In queue"
                            : statuses[item.status]}
                      </Badge>
                      {destination ? (
                        <span className="min-w-0 text-xs">
                          Update ·{" "}
                          <Reference url={destination}>{destination}</Reference>
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          New page
                        </span>
                      )}
                    </div>
                    <div className="grid gap-1">
                      <h3 className="font-medium">{item.title}</h3>
                      <p className="max-w-prose text-muted-foreground">
                        {reason || "Reader search · " + item.keyword}
                      </p>
                      {item.priorityReason && (
                        <p className="text-primary">{item.priorityReason}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                      <span>
                        {item.volume === null
                          ? "Search demand unknown"
                          : amount(item.volume) + " searches / mo"}
                      </span>
                      <span>
                        {item.difficulty === null
                          ? "Difficulty unknown"
                          : "Difficulty " + amount(item.difficulty)}
                      </span>
                    </div>
                    <p className="text-[13px]">
                      <span className="font-medium">Evidence · </span>
                      {evidence(item, article)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 lg:flex-col">
                    {data.canManage && item.status === "pending" && (
                      <Button
                        size="sm"
                        disabled={pending || !!item.blocked}
                        onClick={() =>
                          submit({ action: "approve", id: item.id })
                        }
                      >
                        <Plus />
                        {destination ? "Approve page update" : "Add to queue"}
                      </Button>
                    )}
                    {article?.title && (
                      <Link
                        prefetch={false}
                        className={buttonVariants({
                          size: "sm",
                          variant: "outline",
                        })}
                        href={articleHref(base, article.id, "plan")}
                      >
                        <ListTree /> Open outline
                      </Link>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => inspect(item)}
                    >
                      View details
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <Card className="items-center gap-2 px-5 py-9 text-center">
          <h3>
            {topics.length ? "No topics of this type" : "No opportunities yet"}
          </h3>
          {topics.length ? (
            <Button variant="outline" size="sm" onClick={() => choose("all")}>
              Show all types
            </Button>
          ) : (
            <Link
              prefetch={false}
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={projectHref(base, "/queue", { section: "research" })}
            >
              Open research
            </Link>
          )}
        </Card>
      )}
    </section>
  );
}
