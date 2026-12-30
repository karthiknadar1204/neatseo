"use client";

import {
  starterTemplate,
  templateConflicts,
  templateCopy,
  templateLanguage,
  type PageTemplates,
} from "@repo/contracts";
import {
  ArrowRight,
  BookOpenText,
  Columns2,
  LayoutPanelTop,
  LockKeyhole,
  Sparkles,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { projectHref } from "@/app/routes";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { Placeholder } from "../../placeholders";
import { ArticleNav } from "../article-nav";
import { Choice } from "../../search/keywords/market";
import { TemplateEditor } from "./editor";
import { TopicPreview } from "./topic-preview";
import {
  formatNames,
  languages,
  localeOptions,
  selectTemplateLanguage,
  templateHref,
  versionName,
  selectedExample,
} from "./labels";

const icons = {
  guide: { Icon: BookOpenText, color: "bg-primary/10 text-primary" },
  comparison: { Icon: Columns2, color: "bg-chart-2/10 text-chart-2" },
  audience: { Icon: Users, color: "bg-chart-3/10 text-chart-3" },
  landing: { Icon: LayoutPanelTop, color: "bg-chart-4/10 text-chart-4" },
};

function Gallery({
  data,
  base,
  language,
  path,
}: {
  data: PageTemplates;
  base: string;
  language: string;
  path: string;
}) {
  return (
    <div className="@container grid min-w-0 gap-6">
      <header className="grid gap-2">
        <h1>Articles</h1>
        <p className="text-sm text-muted-foreground">
          Neatseo matches the page type and language to each new draft. Approve
          a template to set its voice and structure.
        </p>
      </header>
      <ArticleNav base={base} />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2>Page templates</h2>
        <Choice
          title="Template language"
          value={language}
          options={localeOptions}
          choose={selectTemplateLanguage}
        />
        {!data.canEdit && (
          <p className="text-sm text-muted-foreground">
            Only the owner can approve changes.
          </p>
        )}
      </div>
      {data.canEdit && (
        <Accordion>
          <AccordionItem className="rounded-lg border bg-muted/40">
            <AccordionTrigger className="items-center gap-2 px-4 py-3">
              <Sparkles className="size-4 text-primary" /> Try a topic
            </AccordionTrigger>
            <AccordionContent keepMounted className="h-auto px-4 pb-4">
              <TopicPreview
                key={path + ":" + language}
                path={path}
                base={base}
                language={language}
              />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      <div className="grid min-w-0 gap-5 @3xl:grid-cols-2">
        {data.templates.map(({ template, articles, conflicts }) => {
          const { format, purpose } = template;
          const { sample, sections } = templateCopy(template);
          const { Icon, color } = icons[format];
          const example = selectedExample(template, data.examples);
          const excerpt = example ? example.excerpt : sample;
          return (
            <Link
              key={format}
              href={templateHref(base, format, language)}
              prefetch={false}
              aria-label={formatNames[format]}
              className="group/template min-w-0 rounded-xl focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4"
            >
              <Card className="h-full gap-4 shadow-none transition-[box-shadow] group-hover/template:ring-primary/50 sm:[--card-spacing:--spacing(5)]">
                <CardHeader className="flex flex-wrap items-center gap-3">
                  <span className={"rounded-xl p-3 " + color}>
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div className="mr-auto grid gap-0.5">
                    <h3 className="text-lg leading-tight font-semibold tracking-tight">
                      {formatNames[format]}
                    </h3>
                    <span className="text-xs text-muted-foreground">
                      {sections.length
                        ? sections.length +
                          (sections.length === 1 ? " section" : " sections")
                        : "Outline follows topic"}
                    </span>
                  </div>
                  <Badge variant="secondary">
                    {template.locked && <LockKeyhole aria-label="Locked" />}
                    {versionName(template)}
                  </Badge>
                </CardHeader>
                <CardContent className="grid grow grid-rows-[auto_1fr] gap-4 leading-relaxed wrap-anywhere">
                  <p dir="auto" className="line-clamp-2">
                    {purpose}
                  </p>
                  <div className="grid min-w-0 content-start gap-1.5 rounded-lg bg-muted/60 p-4 text-[13px] text-muted-foreground">
                    {example && (
                      <span className="truncate text-xs font-medium text-foreground">
                        Approved example · {example.title}
                      </span>
                    )}
                    {!template.version && template.language !== "en" ? (
                      <p>
                        The writer creates headings and copy in{" "}
                        {languages.of(template.language)} for each topic.
                      </p>
                    ) : !excerpt ? (
                      <p className="line-clamp-3">
                        Outline · <bdi>{template.sections.join(" · ")}</bdi>
                      </p>
                    ) : (
                      <blockquote
                        dir="auto"
                        className="line-clamp-3 leading-relaxed"
                      >
                        {excerpt}
                      </blockquote>
                    )}
                  </div>
                  {!!conflicts.length && (
                    <p className="text-chart-4">Review conflicting rules</p>
                  )}
                </CardContent>
                <CardFooter className="mt-auto flex-wrap justify-between gap-2 bg-transparent py-3 text-[13px]">
                  <span className="text-muted-foreground">
                    {articles} {articles === 1 ? "article" : "articles"} ·{" "}
                    {languages.of(template.language)}
                  </span>
                  <span className="flex items-center gap-1 font-medium text-primary group-hover/template:underline">
                    {data.canEdit ? "Edit template" : "View template"}{" "}
                    <ArrowRight className="size-4" />
                  </span>
                </CardFooter>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

const loadErrors: Record<number, string> = {
  401: "Your session expired. Sign in again to view templates.",
  403: "Only the workspace owner can view templates. Check your account or contact the owner.",
  404: "Templates are unavailable for this project. Check the selected website and retry.",
  409: "Verify the website in project settings before using templates.",
};

export default function Templates({
  path,
  base,
}: {
  path: string;
  base: string;
}) {
  const params = useSearchParams();
  const format = params.get("format");
  const [data, setData] = useState<PageTemplates>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (signal.aborted) return;
        if (!response.ok) {
          setError(
            loadErrors[response.status] ??
              "Could not load templates. Try again.",
          );
          return;
        }
        const result: PageTemplates = await response.json();
        if (!signal.aborted) setData(result);
      } catch {
        if (!signal.aborted)
          setError(
            "Could not load templates. Check your connection and try again.",
          );
      }
    }
    void load();
    return () => controller.abort();
  }, [path, attempt]);

  if (error || data?.templates.length === 0)
    return (
      <div className="grid gap-5">
        <ArticleNav base={base} />
        <Card role="alert" className="items-center p-5 text-center">
          {error || "No templates are available for this project."}
          <Link
            href={projectHref(base, "/settings")}
            className="text-primary hover:underline"
          >
            Project settings
          </Link>
          <Button
            variant="outline"
            onClick={() => {
              setError("");
              retry((n) => n + 1);
            }}
          >
            Retry
          </Button>
        </Card>
      </div>
    );
  if (!data) return <Placeholder shape="rows" label="Loading templates" />;
  const language =
    templateLanguage(params.get("language") ?? "") ?? data.language;
  const templates =
    language === data.language
      ? data.templates
      : data.templates.map(({ template: { format } }) => {
          const saved = data.variants.find(
            (row) =>
              row.template.format === format &&
              row.template.language === language,
          );
          if (saved) return saved;
          const template = starterTemplate(format, language);
          return {
            template,
            articles: 0,
            conflicts: templateConflicts(template, data.disabledBlocks),
          };
        });
  if (!format)
    return (
      <Gallery
        data={{ ...data, templates }}
        base={base}
        language={language}
        path={path}
      />
    );
  const entry = templates.find(({ template }) => template.format === format);
  const back = projectHref(base, "/articles", {
    section: "templates",
    language,
  });
  if (!entry)
    return (
      <p role="alert">
        Template unavailable.{" "}
        <Link href={back} className="underline">
          View templates
        </Link>
      </p>
    );
  return (
    <TemplateEditor
      key={format + ":" + language}
      initial={entry.template}
      data={data}
      path={path}
      back={back}
      saved={setData}
    />
  );
}
