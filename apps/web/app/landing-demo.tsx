"use client";

import {
  ArrowUpRight,
  ChartNoAxesCombined,
  TrendingUp,
  ChevronLeft,
  ChevronRight,
  FileText,
  ListOrdered,
  Search,
  GitPullRequest,
  PenLine,
} from "lucide-react";
import { useRef, useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { guidePath, type guides } from "./guides/collection";
import styles from "./landing.module.css";

type Article = Omit<(typeof guides)[number], "sections"> & { excerpt: string };
const example = {
  Clicks: [
    3, 4, 3, 7, 6, 4, 8, 6, 10, 12, 8, 11, 16, 13, 15, 21, 19, 23, 17, 21, 26,
    24, 32, 31, 27, 35, 42, 45,
  ],
  Impressions: [
    72, 84, 108, 142, 124, 168, 148, 156, 210, 248, 220, 259, 341, 317, 382,
    436, 539, 471, 502, 611, 533, 591, 710, 730, 649, 801, 822, 926,
  ],
};
const metrics = Object.keys(example) as (keyof typeof example)[];
const format = new Intl.NumberFormat("en-US");
const tabs = [
  { name: "Performance", icon: ChartNoAxesCombined },
  { name: "Top pages", icon: TrendingUp },
  { name: "Articles", icon: FileText },
  { name: "Queue", icon: ListOrdered },
];

function Performance() {
  const [metric, setMetric] = useState<keyof typeof example>("Clicks");
  const values = example[metric];
  const ceiling = Math.max(...values) * 1.12;
  const points = values
    .map((v, i) =>
      [(i * 800) / (values.length - 1), 200 * (1 - v / ceiling)].join(","),
    )
    .join(" ");
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold tracking-tight sm:text-xl">
          Google Search
        </h3>
        <span className="text-sm text-muted-foreground">
          Last {values.length} days
        </span>
      </div>
      <div className="my-5 flex gap-2 sm:gap-4">
        {metrics.map((name) => (
          <Button
            key={name}
            variant="outline"
            aria-label={name}
            aria-pressed={metric === name}
            onClick={() => setMetric(name)}
            className="h-auto min-w-0 flex-1 flex-col items-start gap-1 rounded-xl px-3 py-3 text-muted-foreground aria-pressed:border-chart-1/40 aria-pressed:bg-chart-1/5 aria-pressed:text-chart-1 sm:max-w-44 sm:px-5"
          >
            <span className="text-xs sm:text-sm">{name}</span>
            <span className="text-2xl leading-tight font-semibold tracking-tight text-foreground tabular-nums sm:text-3xl">
              {format.format(example[name].reduce((n, v) => n + v, 0))}
            </span>
          </Button>
        ))}
      </div>
      <svg
        role="img"
        aria-label={metric + " over " + values.length + " days"}
        viewBox="0 0 800 200"
        preserveAspectRatio="none"
        className="h-44 w-full overflow-visible text-chart-1 sm:h-56"
      >
        <defs>
          <linearGradient id="search-fill" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".25" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
          </linearGradient>
        </defs>
        {[0, 50, 100, 150, 200].map((y) => (
          <line
            key={y}
            x1="0"
            x2="800"
            y1={y}
            y2={y}
            stroke="white"
            strokeOpacity=".1"
            strokeDasharray="4 4"
          />
        ))}
        <polygon
          points={"0,200 " + points + " 800,200"}
          fill="url(#search-fill)"
        />
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="mt-3 flex justify-between text-xs text-muted-foreground">
        {[1, 7, 14, 21, values.length].map((day) => (
          <span key={day}>Day {day}</span>
        ))}
      </div>
    </>
  );
}

function adjacent(current: string, step: number) {
  const index = tabs.findIndex((tab) => tab.name === current);
  return tabs[(index + step + tabs.length) % tabs.length]!.name;
}

function useShowcase() {
  const [tab, select] = useState(tabs[0]!.name);
  const touched = useRef<React.Touch | undefined>(undefined);
  function change(step: number) {
    select((current) => adjacent(current, step));
  }
  function onTouchEnd(e: React.TouchEvent) {
    const start = touched.current;
    touched.current = undefined;
    const end = e.changedTouches[0];
    if (!start || !end) return;
    const distance = end.clientX - start.clientX;
    if (
      Math.abs(distance) > Math.max(44, Math.abs(end.clientY - start.clientY))
    )
      change(distance < 0 ? 1 : -1);
  }
  return {
    tab,
    select,
    change,
    controls: {
      onTouchStart: (event: React.TouchEvent) => {
        touched.current =
          event.touches.length === 1 ? event.touches[0] : undefined;
      },
      onTouchCancel: () => {
        touched.current = undefined;
      },
      onTouchEnd,
    },
  };
}

export function ProductDemo({ articles }: { articles: Article[] }) {
  const [index, setIndex] = useState(0);
  const { tab, select, change, controls } = useShowcase();
  const current = articles[index]!;
  function preview(i: number) {
    setIndex(i);
    select("Articles");
  }
  return (
    <section
      {...controls}
      id="demo"
      aria-label="Product demo"
      className={styles.demo}
    >
      <Tabs className={styles.showcase} value={tab} onValueChange={select}>
        <div className={styles.selector}>
          <h2>Inside Neatseo</h2>
          <p>
            Explore the queue, read sample articles and see how readers find
            them.
          </p>
          <TabsList aria-label="Dashboard views" className={styles.views}>
            {tabs.map(({ name, icon: Icon }) => (
              <TabsTrigger
                key={name}
                value={name}
                className="gap-2 rounded-lg px-1 text-xs transition-colors min-[380px]:text-sm"
              >
                <Icon aria-hidden className="max-sm:hidden" />
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="min-w-0 overflow-hidden rounded-2xl border bg-card">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-2 text-xs text-muted-foreground">
            <span>Example data</span>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Previous slide"
                onClick={() => change(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Next slide"
                onClick={() => change(1)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
          <div className="p-4 sm:p-7">
            <TabsContent value="Performance">
              <Performance />
            </TabsContent>
            <TabsContent value="Top pages" className="sm:min-h-[420px]">
              <h3 className="mb-1 text-xl font-semibold tracking-tight">
                Top pages by clicks
              </h3>
              <p className="mb-4 text-sm text-muted-foreground">
                Google Search · Last {example.Clicks.length} days
              </p>
              <ol className="divide-y">
                {articles
                  .map((article, i) => ({ article, i }))
                  .sort(
                    (a, b) =>
                      b.article.example.clicks - a.article.example.clicks,
                  )
                  .map(({ article, i }) => (
                    <li key={article.slug} className="py-5">
                      <Button
                        className="h-auto max-w-full justify-start p-0 text-left text-base whitespace-normal text-chart-1"
                        variant="link"
                        onClick={() => preview(i)}
                      >
                        {article.title}
                        <ArrowUpRight />
                      </Button>
                      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground tabular-nums">
                        <span>
                          {format.format(article.example.clicks)} clicks
                        </span>
                        <span>
                          {format.format(article.example.impressions)}{" "}
                          impressions
                        </span>
                        <span>Avg. position {article.example.position}</span>
                      </div>
                    </li>
                  ))}
              </ol>
            </TabsContent>
            <TabsContent value="Queue" className="sm:min-h-[420px]">
              <h3 className="mb-3 text-xl font-semibold tracking-tight">
                Content queue
              </h3>
              <Accordion defaultValue={[current.slug]}>
                {articles.map((article, i) => (
                  <AccordionItem value={article.slug} key={article.slug}>
                    <AccordionTrigger className="items-center gap-3 py-5 text-base hover:no-underline">
                      <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span className="mr-auto">
                        {article.topic}
                        <span className="mt-1 block text-xs leading-relaxed font-normal text-muted-foreground sm:text-sm">
                          {format.format(article.example.monthlySearches)}{" "}
                          monthly searches · Difficulty{" "}
                          {article.example.difficulty} · {article.example.day}
                        </span>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-4 pb-6 text-muted-foreground sm:pl-7">
                      <p className="flex gap-3">
                        <Search className="mt-0.5 size-4 shrink-0 text-chart-1" />
                        Research the search intent behind “{article.topic}”.
                      </p>
                      <p className="flex gap-3">
                        <PenLine className="mt-0.5 size-4 shrink-0 text-chart-1" />
                        Write and check “{article.title}”
                      </p>
                      <p className="flex gap-3">
                        <GitPullRequest className="mt-0.5 size-4 shrink-0 text-chart-1" />
                        Preview the page and publish through GitHub after checks
                        pass.
                      </p>
                      <Button variant="secondary" onClick={() => preview(i)}>
                        Preview article <ArrowUpRight />
                      </Button>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </TabsContent>
            <TabsContent
              value="Articles"
              className="mx-auto max-w-2xl sm:min-h-[420px]"
            >
              <div className="mb-6 flex items-center justify-between">
                <Badge variant="secondary">{current.category}</Badge>
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Previous article"
                    onClick={() =>
                      preview((index + articles.length - 1) % articles.length)
                    }
                  >
                    <ChevronLeft />
                  </Button>
                  {index + 1} / {articles.length}
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Next article"
                    onClick={() => preview((index + 1) % articles.length)}
                  >
                    <ChevronRight />
                  </Button>
                </div>
              </div>
              <article aria-live="polite" className="space-y-4">
                <h3 className="text-2xl leading-tight font-semibold tracking-tight sm:text-4xl">
                  {current.title}
                </h3>
                <p className="text-lg leading-relaxed">{current.summary}</p>
                <p className="leading-relaxed text-muted-foreground">
                  {current.excerpt}
                </p>
                <a
                  className={buttonVariants({
                    variant: "outline",
                    className: "mt-2",
                  })}
                  href={guidePath(current.slug)}
                >
                  Read article <ArrowUpRight />
                </a>
              </article>
            </TabsContent>
          </div>
        </div>
      </Tabs>
    </section>
  );
}
