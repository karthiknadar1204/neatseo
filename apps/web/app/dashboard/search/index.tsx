"use client";

import {
  searchFilters,
  searchPeriodLimit,
  type SearchDashboard,
  type SearchFilters,
  type SearchIntelligence,
} from "@repo/contracts";
import {
  ArrowUpRight,
  CalendarDays,
  ChartNoAxesCombined,
  Globe2,
  MonitorSmartphone,
  Check,
  Lightbulb,
  RefreshCw,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SyncStatus, failureText, importing } from "../google/status";
import { useMutation } from "../mutation";
import { Placeholder } from "../placeholders";
import { Refresh } from "../../insights/sources/controls";
import { Records } from "./records";
import { projectHref, researchSection } from "../../routes";
import { QueueNav } from "../content/queue-nav";
import { AnalyticsNav, keywordContext, searchContext } from "./analytics-nav";
import { TrafficSummary } from "./traffic-summary";
import { propertyLabel } from "./search-format";
import { PeriodView, Publications } from "./period-view";
import { ranges } from "../content/seo-period";
import { Performance, dateLabel } from "./performance";

const Keywords = dynamic(() => import("./keywords"), {
  loading: () => <Placeholder shape="rows" label="Loading keywords" />,
});
const Research = dynamic(() => import("./research"), {
  loading: () => <Placeholder shape="rows" label="Loading research" />,
});
const Discovery = dynamic(() => import("./discovery"), {
  loading: () => <Placeholder shape="rows" label="Loading trends" />,
});
type Props = {
  data: SearchDashboard;
  filters: SearchFilters;
  path: string;
  base: string;
};
function Dimension({
  name,
  value,
  onChange,
  options,
}: {
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
}) {
  const all = "All " + (name === "country" ? "countries" : "devices");
  const items = [
    { value: "all", label: all },
    ...[...new Set([...options, ...(value === "all" ? [] : [value])])].map(
      (value) => ({
        value,
        label:
          name === "device"
            ? value.slice(0, 1) + value.slice(1).toLowerCase()
            : value.toUpperCase(),
      }),
    ),
  ];
  return (
    <Select
      name={name}
      value={value}
      onValueChange={(next) => onChange(next ?? "all")}
      items={items}
    >
      <SelectTrigger aria-label={name === "country" ? "Country" : "Device"}>
        {name === "country" ? (
          <Globe2 aria-hidden />
        ) : (
          <MonitorSmartphone aria-hidden />
        )}
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function Filters({ data, filters, base }: Omit<Props, "path">) {
  const router = useRouter();
  const [pending, transition] = useTransition();
  const [invalid, setInvalid] = useState(false);
  const { report: r } = data;
  const [custom, setCustom] = useState(!filters.range);
  const [country, setCountry] = useState(filters.country ?? "all");
  const [device, setDevice] = useState<string>(filters.device ?? "all");
  const market = keywordContext(useSearchParams());
  const choices = [
    ...ranges.map(({ value, label }) => ({ value: String(value), label })),
    { value: "custom", label: "Custom dates" },
  ];
  const reset = projectHref(base, "/analytics", market);
  function apply(values: FormData, range: string | undefined) {
    const params = new URLSearchParams();
    for (const [k, v] of values)
      if (
        typeof v === "string" &&
        v &&
        v !== "all" &&
        !(range && (k === "from" || k === "to"))
      )
        params.set(k, v);
    if (range) params.set("range", range);
    if (
      !searchFilters.safeParse(Object.fromEntries(params)).success ||
      (params.get("from") ?? "") > (params.get("to") ?? "")
    ) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    for (const [key, value] of market) params.set(key, value);
    transition(() =>
      router.push(projectHref(base, "/analytics", params), { scroll: false }),
    );
  }
  const form = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={form}
      className="flex flex-wrap items-center gap-2"
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        apply(
          new FormData(e.currentTarget),
          custom ? undefined : filters.range,
        );
      }}
    >
      <Select
        items={choices}
        value={custom ? "custom" : (filters.range ?? "30")}
        disabled={pending}
        onValueChange={(v) => {
          if (!v || !form.current) return;
          if (v === "custom") {
            setCustom(true);
            return;
          }
          setCustom(false);
          apply(new FormData(form.current), v);
        }}
      >
        <SelectTrigger aria-label="Search period">
          <CalendarDays />
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          {choices.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {custom && (
        <div className="flex min-w-0 items-center gap-2">
          <Input
            aria-label="Start date"
            type="date"
            required
            name="from"
            className="w-auto min-w-0"
            defaultValue={r.from}
          />
          <span className="text-muted-foreground">–</span>
          <Input
            aria-label="End date"
            type="date"
            required
            name="to"
            className="w-auto min-w-0"
            defaultValue={r.to}
          />
        </div>
      )}
      {r.link && (
        <>
          <Dimension
            name="country"
            value={country}
            onChange={setCountry}
            options={r.countries}
          />
          <Dimension
            name="device"
            value={device}
            onChange={setDevice}
            options={r.devices}
          />
        </>
      )}
      {(custom || r.link) && (
        <Button variant="secondary" type="submit" disabled={pending}>
          {pending ? "Applying…" : "Apply"}
        </Button>
      )}
      {(custom ||
        country !== "all" ||
        device !== "all" ||
        filters.country ||
        filters.device ||
        filters.range !== "30") && (
        <Link
          className={buttonVariants({ variant: "ghost" })}
          href={reset}
          scroll={false}
          onNavigate={() => {
            setInvalid(false);
            setCustom(false);
            setCountry("all");
            setDevice("all");
          }}
        >
          Reset
        </Link>
      )}
      {invalid && (
        <span role="alert" className="text-xs text-destructive">
          Choose up to {searchPeriodLimit} days with the start date first.
        </span>
      )}
    </form>
  );
}
function Signals({ r, base }: { r: SearchIntelligence; base: string }) {
  const storage = [
    "search-insights",
    projectHref(base, "/analytics"),
    r.link?.property.id,
    r.from,
    r.to,
  ].join(":");
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const saved: unknown = JSON.parse(
          sessionStorage.getItem(storage) ?? "[]",
        );
        if (Array.isArray(saved))
          setDismissed(saved.filter((v): v is string => typeof v === "string"));
      } catch {
        setDismissed([]);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [storage]);
  function update(keys: string[]) {
    setDismissed(keys);
    try {
      if (keys.length) sessionStorage.setItem(storage, JSON.stringify(keys));
      else sessionStorage.removeItem(storage);
    } catch {
      return;
    }
  }
  const signals: { title: string; detail: string; page?: string | null }[] = [
    ...r.wins.map((w) => ({ title: w.headline, detail: w.detail })),
    ...r.opportunities.map((o) => ({
      title: o.action,
      page: o.kind === "other_host" ? null : o.page,
      detail: [o.query, o.page, o.otherPage, o.evidence]
        .filter(Boolean)
        .join(" · "),
    })),
    ...r.refresh.map((c) => ({
      title: "Refresh " + (c.title ?? c.page),
      page: c.page,
      detail:
        c.query +
        " · " +
        c.impressions +
        " impressions in " +
        c.days +
        " days · Position " +
        c.position.toFixed(1) +
        (c.positionImpressions != null && c.positionImpressions < c.impressions
          ? " from " + c.positionImpressions + " known impressions"
          : "") +
        " · Eligible range 5–20 with at least 10 known impressions",
    })),
  ];
  const insights = signals
    .map((s) => ({ ...s, key: JSON.stringify([s.title, s.detail, s.page]) }))
    .filter((s) => !dismissed.includes(s.key));
  const hidden = signals.length - insights.length;
  const [all, expand] = useState(false);
  return (
    <>
      {r.road && (
        <Card className="grid gap-2 p-5">
          <h2 className="font-medium">{r.road.title}</h2>
          <p className="text-sm text-muted-foreground">{r.road.detail}</p>
          <ul className="flex flex-wrap gap-4 text-xs">
            {r.road.steps.map((s) => (
              <li key={s.key} className="inline-flex items-center gap-1.5">
                {s.done ? (
                  <Check className="size-4 text-emerald-500" />
                ) : (
                  <span className="size-3 rounded-full border" />
                )}
                {s.label}
                {s.at && " · " + dateLabel(s.at)}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {hidden > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {hidden} dismissed for this period in this tab
          <Button variant="link" size="xs" onClick={() => update([])}>
            Restore dismissed
          </Button>
        </div>
      )}
      {insights.length > 0 && (
        <section className="grid gap-3 border-l-2 border-primary/60 px-4 text-sm">
          <p className="text-xs text-muted-foreground">
            {dateLabel(r.from)} – {dateLabel(r.to)}
          </p>
          {insights.slice(0, all ? undefined : 2).map((v, i) => (
            <div key={i} className="grid gap-1">
              <div className="flex items-start gap-2 font-medium">
                <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" />
                {v.title}
              </div>
              <p className="pl-6 text-muted-foreground">{v.detail}</p>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                {v.page && (
                  <Link
                    className={buttonVariants({
                      variant: "link",
                      size: "xs",
                      className: "px-0",
                    })}
                    prefetch={false}
                    href={projectHref(base, "/queue", {
                      section: "improvements",
                      target: v.page,
                    })}
                  >
                    Review in queue <ArrowUpRight />
                  </Link>
                )}
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => update([...dismissed, v.key])}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ))}
          {insights.length > 2 && (
            <Button
              variant="ghost"
              size="sm"
              className="w-fit"
              onClick={() => expand(!all)}
            >
              {all ? "Show less" : "Show all " + insights.length + " insights"}
            </Button>
          )}
        </section>
      )}
    </>
  );
}
const researchTools = [
  ["research", "Topic research"],
  ["trends", "Trends"],
] as const;

function ResearchTools({
  base,
  section,
}: {
  base: string;
  section: (typeof researchTools)[number][0];
}) {
  const range = Object.fromEntries(searchContext(useSearchParams()));
  return (
    <nav
      className="flex flex-wrap items-center gap-1"
      aria-label="Research tools"
    >
      {researchTools.map(([key, label]) => (
        <Link
          key={key}
          prefetch={false}
          aria-current={section === key ? "page" : undefined}
          href={projectHref(base, "/queue", { ...range, section: key })}
          className={buttonVariants({
            size: "sm",
            variant: section === key ? "secondary" : "ghost",
          })}
        >
          {label}
        </Link>
      ))}
      <Link
        prefetch={false}
        href={projectHref(base, "/analytics", {
          ...range,
          section: "keywords",
          keywordTab: "research",
        })}
        className={buttonVariants({
          size: "sm",
          variant: "ghost",
          className: "sm:ml-auto",
        })}
      >
        Keyword lookup <ArrowUpRight />
      </Link>
      <Link
        prefetch={false}
        href={projectHref(base, "/analytics", range)}
        className={buttonVariants({ size: "sm", variant: "ghost" })}
      >
        Search Console <ArrowUpRight />
      </Link>
    </nav>
  );
}

export function SearchView({ data, filters, path, base }: Props) {
  const router = useRouter();
  const params = useSearchParams();
  const section = params.get("section") ?? undefined;
  const { run, pending, error } = useMutation();
  const settings = projectHref(base, "/settings/google");
  const { report: r, manage } = data;
  const { link } = r;
  if (researchSection(section)) {
    const panel =
      section === "research" ? (
        <Research
          path={path.replace(/\/google\/search$/, "/research")}
          base={base}
        />
      ) : (
        <Discovery
          key={path}
          path={path.replace(/\/google\/search$/, "/discovery")}
          base={base}
        />
      );
    if (section === "research" && params.get("report") === "details")
      return panel;
    return (
      <div className="grid min-w-0 grid-cols-1 gap-6 wrap-anywhere">
        <header className="grid min-w-0 gap-2">
          <h1>Queue</h1>
          <p className="text-sm text-muted-foreground">
            Explore search demand and find topics for upcoming articles.
          </p>
        </header>
        <QueueNav base={base} />
        <ResearchTools base={base} section={section} />
        {panel}
      </div>
    );
  }
  const keywords = section === "keywords";
  if (
    !keywords &&
    link &&
    params.get("detail") === "period" &&
    filters.from &&
    filters.to
  )
    return <PeriodView data={data} base={base} filters={filters} path={path} />;

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 wrap-anywhere">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1>Analytics</h1>
            {!keywords && link && <SyncStatus link={link} />}
          </div>
          <p className="text-sm text-muted-foreground">
            {keywords ? (
              "Track keyword positions and search demand by market."
            ) : link ? (
              <>
                {propertyLabel(link.property.id)} · Web · Pacific time
                {link.lastSyncedAt &&
                  " · Updated " + dateLabel(link.lastSyncedAt)}
              </>
            ) : (
              "See how people find your website on Google."
            )}
          </p>
        </div>
        {!keywords && manage && (
          <div className="flex flex-wrap gap-2">
            <Link
              className={buttonVariants({
                variant: link ? "outline" : "default",
              })}
              href={settings}
            >
              {link ? "Manage connection" : "Connect Search Console"}
            </Link>
            {link && (
              <Button
                variant="outline"
                disabled={
                  pending || importing(link) || link.error === "reconnect"
                }
                onClick={() =>
                  run(async (send) => {
                    await send(path.replace(/\/search$/, "/sync"), "POST", {
                      linkId: link.id,
                    });
                    router.refresh();
                  })
                }
              >
                <RefreshCw
                  className={
                    pending || importing(link) ? "motion-safe:animate-spin" : ""
                  }
                />
                Sync
              </Button>
            )}
          </div>
        )}
      </header>
      <AnalyticsNav base={base} current={keywords ? "keywords" : "overview"} />
      {keywords ? (
        <Keywords
          path={path.replace(/\/google\/search$/, "/keywords")}
          base={base}
        />
      ) : (
        <>
          {error && <p role="alert">{error}</p>}
          {!link ? (
            <>
              {data.analytics && (
                <Filters base={base} filters={filters} data={data} />
              )}
              <TrafficSummary data={data} settings={settings} />
              <Signals r={r} base={base} key={base + r.from + r.to} />
              <Card className="grid justify-items-center gap-2 px-5 py-14 text-center shadow-none">
                <ChartNoAxesCombined
                  aria-hidden
                  className="mb-2 size-7 text-primary"
                />
                <h2>Google search performance</h2>
                <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
                  {manage
                    ? "Connect Search Console to see clicks, impressions and rankings for this site."
                    : "Ask your project owner to connect Search Console to see clicks, impressions and rankings."}
                </p>
                <Link
                  href={projectHref(base, "/queue", { section: "research" })}
                  className={buttonVariants({ variant: "link", size: "sm" })}
                >
                  Explore topic research <ArrowUpRight />
                </Link>
              </Card>
            </>
          ) : (
            <>
              <Refresh active={importing(link)} />
              {link.error && (
                <p role="alert">
                  {failureText[link.error]}{" "}
                  {link.lastSyncedAt && "Showing the last saved report."}
                </p>
              )}
              <Filters base={base} filters={filters} data={data} />
              <Performance
                base={base}
                data={data}
                path={path}
                filters={filters}
              />
              <TrafficSummary data={data} settings={settings} />
              <Publications
                base={base}
                data={data}
                path={path}
                filters={filters}
              />
              <Records
                data={data}
                settings={settings}
                filters={filters}
                path={path}
                base={base}
              />
              <Signals r={r} base={base} key={base + r.from + r.to} />
            </>
          )}
        </>
      )}
    </div>
  );
}
