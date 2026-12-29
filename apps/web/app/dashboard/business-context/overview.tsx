import type { BusinessContext } from "@repo/contracts";
import Link from "next/link";
import {
  ArrowRight,
  BookOpenCheck,
  ChevronRight,
  FileText,
  Globe,
  ListChecks,
  Package,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { articleHref, projectHref } from "@/app/routes";
import {
  Empty,
  type ContextView,
  navigate,
  needsReview,
  openProof,
  showTab,
  stamp,
} from "./shared";

export function Overview({ data, base }: ContextView) {
  const decisions = data.facts.filter(needsReview);
  const active = data.facts.filter(
    (f) => f.status !== "withdrawn" && f.status !== "rejected",
  );
  const articles = new Map(
    data.facts.flatMap((f) =>
      f.articles.map((article) => [article.articleId, article] as const),
    ),
  );
  const profile = [
    { label: "Products and services", values: data.products, icon: Package },
    { label: "Audiences", values: data.audiences, icon: Users },
  ];
  return (
    <div className="grid min-w-0 gap-7">
      <div className="grid min-w-0 gap-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(16rem,0.42fr)]">
        <Card className="min-w-0 gap-5 p-5">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2>{data.company || "Business profile"}</h2>
              {data.site && (
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <Globe className="size-3.5 shrink-0" />
                  {data.site}
                </span>
              )}
            </div>
            <p className="mt-2 max-w-prose leading-relaxed text-muted-foreground">
              {data.description ||
                "Add a business description in General to give your team context."}
            </p>
          </div>
          <dl className="grid gap-4 border-t pt-4 @lg:grid-cols-2">
            {profile.map(({ label, values, icon: Icon }) => (
              <div key={label} className="min-w-0">
                <dt className="flex items-center gap-1.5 font-medium">
                  <Icon className="size-4 text-primary" />
                  {label}
                </dt>
                <dd className="mt-2 flex flex-wrap gap-1.5 text-muted-foreground">
                  {values.length
                    ? values.map((value) => (
                        <Badge
                          key={value}
                          variant="secondary"
                          className="h-auto max-w-full shrink py-1 text-left whitespace-normal"
                        >
                          {value}
                        </Badge>
                      ))
                    : "None added yet"}
                </dd>
              </div>
            ))}
          </dl>
          {data.canManage && (
            <Link
              className="mt-auto inline-flex w-fit items-center gap-1 text-[13px] text-primary hover:underline"
              href={projectHref(base, "/settings")}
            >
              Edit website profile <ArrowRight className="size-3.5" />
            </Link>
          )}
        </Card>
        <Card className="min-w-0 justify-between bg-linear-to-br from-primary/5 to-transparent p-5">
          <div>
            <div className="flex items-center gap-2 text-primary">
              <ListChecks className="size-5" />
              <h2 className="text-base">Review</h2>
            </div>
            <div className="mt-3 text-3xl font-medium tracking-tight tabular-nums">
              {decisions.length}
            </div>
            <p className="mt-1 leading-relaxed text-muted-foreground">
              {decisions.length
                ? decisions.length === 1
                  ? "Suggestion awaiting a decision."
                  : "Suggestions awaiting a decision."
                : "No suggestions waiting for a decision."}
            </p>
          </div>
          <div className="grid gap-3">
            <p className="text-xs text-muted-foreground">
              {active.length} active {active.length === 1 ? "entry" : "entries"}{" "}
              · {data.sources.length}{" "}
              {data.sources.length === 1 ? "source" : "sources"}
            </p>
            {decisions.length ? (
              <Button onClick={() => showTab("review")}>
                View suggestions <ArrowRight />
              </Button>
            ) : (
              <Button variant="outline" onClick={() => showTab("sources")}>
                View sources <ArrowRight />
              </Button>
            )}
          </div>
        </Card>
      </div>
      <div className="grid min-w-0 gap-7 @3xl:grid-cols-2">
        <section className="min-w-0">
          <header className="mb-3 flex items-center justify-between gap-3">
            <h2>Recent changes</h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => showTab("activity")}
            >
              All activity <ArrowRight />
            </Button>
          </header>
          <Activity data={data} compact />
        </section>
        <section className="min-w-0">
          <h2 className="mb-3 flex min-h-7 items-center gap-2">
            Affected articles <Badge variant="secondary">{articles.size}</Badge>
          </h2>
          {articles.size ? (
            <div className="divide-y border-y">
              {[...articles.values()].map((article) => (
                <Link
                  key={article.articleId}
                  href={articleHref(base, article.articleId)}
                  prefetch={false}
                  className="flex items-center gap-3 py-3 hover:text-primary"
                >
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">{article.title}</span>
                  <ChevronRight className="size-4 shrink-0" />
                </Link>
              ))}
            </div>
          ) : (
            <Empty title="No linked articles yet">
              <p>
                Articles appear here when their references match evidence in
                this project.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => showTab("knowledge")}
              >
                <BookOpenCheck />
                Browse knowledge
              </Button>
            </Empty>
          )}
        </section>
      </div>
    </div>
  );
}

export function Activity({
  data,
  compact,
}: {
  data: BusinessContext;
  compact?: boolean;
}) {
  const entries = compact ? data.activity.slice(0, 4) : data.activity;
  const ids = new Set(
    data.facts.flatMap((f) => [f.id, ...f.history.map((v) => v.id)]),
  );
  const sources = new Map(data.sources.map((s) => [s.id, s]));
  if (!entries.length)
    return (
      <Empty title="No activity yet">
        <p>Imports and review decisions will appear here.</p>
        <Button size="sm" variant="outline" onClick={() => showTab("sources")}>
          View sources
        </Button>
      </Empty>
    );
  return (
    <div>
      {!compact && (
        <header className="mb-4">
          <h2>Context history</h2>
          <p className="mt-1 text-muted-foreground">
            Follow imports and review decisions. These steps use no AI model
            credits.
          </p>
        </header>
      )}
      <ol className="divide-y border-y">
        {entries.map(({ at, title, detail, sourceId, factId }, i) => {
          const source = sourceId ? sources.get(sourceId) : undefined;
          return (
            <li
              key={[at, title, sourceId, factId, i].join("-")}
              className="flex flex-wrap items-center gap-2 py-3"
            >
              <div className="min-w-0 flex-1 basis-60">
                <p className="font-medium">{title}</p>
                {detail && (
                  <p className="mt-0.5 leading-relaxed text-muted-foreground">
                    {detail}
                  </p>
                )}
                <time
                  className="mt-1 block text-xs text-muted-foreground"
                  dateTime={at}
                >
                  {stamp(at)}
                </time>
              </div>
              {factId && ids.has(factId) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openProof(factId)}
                >
                  Evidence <ChevronRight />
                </Button>
              ) : (
                source && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      navigate({ tab: "sources", location: source.id }, "push")
                    }
                  >
                    Source <ChevronRight />
                  </Button>
                )
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
