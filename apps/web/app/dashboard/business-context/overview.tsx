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

  const sections = [
    {
      tab: "sources",
      label: "Sources",
      icon: Globe,
      count: data.sources.length,
      detail: "Manage linked pages",
    },
    {
      tab: "review",
      label: "Waiting for review",
      icon: ListChecks,
      count: decisions.length,
      detail: decisions.length ? "Review suggestions" : "All caught up",
    },
    {
      tab: "knowledge",
      label: "Active entries",
      icon: BookOpenCheck,
      count: active.length,
      detail: "Browse knowledge",
    },
  ] as const;
  return (
    <div className="grid min-w-0 gap-8">
      <div className="grid min-w-0 divide-y rounded-xl border @2xl:grid-cols-3 @2xl:divide-x @2xl:divide-y-0">
        {sections.map(({ tab, label, icon: Icon, count, detail }) => (
          <Button
            variant="ghost"
            key={tab}
            onClick={() => showTab(tab)}
            className="group grid h-auto min-w-0 grid-cols-[1fr_auto] justify-items-start gap-x-2 gap-y-1 rounded-lg p-4 text-left whitespace-normal @2xl:p-5"
          >
            <span className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Icon />
              {label}
            </span>
            <ChevronRight className="text-muted-foreground group-hover:text-primary" />
            <span className="col-span-full text-2xl font-semibold tracking-tight tabular-nums">
              {count}
            </span>
            <span className="col-span-full text-xs font-normal text-muted-foreground group-hover:text-primary">
              {detail}
            </span>
          </Button>
        ))}
      </div>
      <section className="grid min-w-0 gap-4 border-b pb-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2>{data.company || "Business profile"}</h2>
            {data.site && (
              <p className="mt-1 text-[13px] text-muted-foreground">
                {data.site}
              </p>
            )}
          </div>
          {data.canManage && (
            <Link
              className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline"
              href={projectHref(base, "/settings")}
            >
              Edit website profile <ArrowRight className="size-3.5" />
            </Link>
          )}
        </div>
        <p className="max-w-[76ch] leading-relaxed">
          {data.description ||
            "Add a business description in General to give your team context."}
        </p>
        <dl className="grid gap-5 @lg:grid-cols-2">
          {profile.map(({ label, values, icon: Icon }) => (
            <div key={label} className="min-w-0">
              <dt className="flex items-center gap-1.5 font-medium">
                <Icon className="size-4 text-muted-foreground" />
                {label}
              </dt>
              <dd className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                {values.length ? values.join(" · ") : "None added yet"}
              </dd>
            </div>
          ))}
        </dl>
      </section>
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
