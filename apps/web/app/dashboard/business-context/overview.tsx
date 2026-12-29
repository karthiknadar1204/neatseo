import { Activity } from "./activity";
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
import { Empty, type ContextView, needsReview, showTab } from "./shared";

export function Overview({ data, base }: ContextView) {
  const decisions = data.facts.filter(needsReview);
  const active = data.facts.filter(
    (f) => !["withdrawn", "superseded", "rejected"].includes(f.status),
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
              <h2 className="text-base">Waiting for review</h2>
            </div>
            <div className="mt-3 text-2xl font-medium tracking-tight tabular-nums">
              {decisions.length === 0
                ? "All caught up"
                : decisions.length +
                  (decisions.length === 1 ? " pending item" : " pending items")}
            </div>
            <p className="mt-1 leading-relaxed text-muted-foreground">
              {decisions.length
                ? "Check each suggestion and decide what to keep."
                : "New suggestions appear here when your sources change."}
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
