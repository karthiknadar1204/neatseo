import type { LivePublication } from "@repo/contracts";
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  CircleAlert,
  LoaderCircle,
} from "lucide-react";
import Link from "next/link";
import { projectHref } from "@/app/routes";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { time } from "../providers/format";
import { liveLabels } from "@repo/contracts";
import { liveTone } from "./publication-status";

const deployment = {
  unknown: "No status reported",
  pending: "In progress",
  success: "Succeeded",
  failure: "Failed",
};
const sitemap = {
  pending: "Pending",
  invalid: "Invalid sitemap",
  unavailable: "Unavailable",
  verified: "Verified",
  submitted: "Submitted",
  failed: "Submission failed",
};
const indexing = {
  pending: "Pending inspection",
  unavailable: "Unavailable",
  indexed: "Indexed",
  "not-indexed": "Not indexed",
  unknown: "Unknown",
  failed: "Inspection failed",
};
const tracking = {
  pending: "Pending",
  active: "Active",
  paused: "Paused",
  unavailable: "Unavailable",
};

function Address({ url }: { url: string }) {
  if (!/^https?:\/\//i.test(url)) return url;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="min-w-0 text-chart-1 hover:underline underline-offset-4"
    >
      {url} <ArrowUpRight className="inline size-3.5" />
    </a>
  );
}

export function LiveStatus({
  live,
  base,
  children,
}: {
  live: LivePublication;
  base: string;
  children: ReactNode;
}) {
  const Icon =
    live.status === "live"
      ? CheckCircle2
      : live.status === "failed"
        ? CircleAlert
        : live.status === "checking"
          ? LoaderCircle
          : CircleDashed;
  const reverted = live.status === "rolled-back" || live.status === "removed";
  const verified = live.status === "live";
  return (
    <Card className="min-w-0 gap-4 px-4 text-[13px] wrap-anywhere sm:px-5">
      <section aria-label="Live verification" className="grid min-w-0 gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid min-w-0 flex-1 basis-60 gap-1.5">
            <h2
              className="flex flex-wrap items-center gap-2 text-[15px] font-medium"
              aria-live="polite"
            >
              <Icon
                className={
                  "size-4 " +
                  liveTone(live.status) +
                  (live.status === "checking" ? " animate-spin" : "")
                }
              />
              {liveLabels[live.status]}
              {verified && live.first && (
                <Badge variant="secondary">First publication</Badge>
              )}
            </h2>
            {live.status === "removed" ? live.url : <Address url={live.url} />}
          </div>
          <div className="flex flex-wrap gap-2">{children}</div>
        </header>
        {live.reason && <p role="status">{live.reason}</p>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y py-4 sm:grid-cols-4">
          {[
            ["Deployment", deployment[live.deployment]],
            ["Sitemap", sitemap[live.sitemap.status]],
            ["Google index", indexing[live.indexing.status]],
            ["Keyword tracking", tracking[live.tracking]],
          ].map(([name, value]) => (
            <div key={name} className="grid content-start gap-1">
              <dt className="text-xs text-muted-foreground">{name}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        {live.indexing.reason && !reverted && (
          <p className="text-muted-foreground">
            Search Console · {live.indexing.reason}{" "}
            {live.indexing.status === "unavailable" && (
              <Link
                href={projectHref(base, "/settings/google")}
                className="text-foreground underline underline-offset-4"
              >
                Google settings
              </Link>
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
          <time dateTime={live.mergedAt}>Merged {time(live.mergedAt)}</time>
          {live.publishedAt && (
            <time dateTime={live.publishedAt}>
              Published {time(live.publishedAt)}
            </time>
          )}
          {live.verifiedAt && (
            <time dateTime={live.verifiedAt}>
              Verified {time(live.verifiedAt)}
            </time>
          )}
          {live.checkedAt && live.checkedAt !== live.verifiedAt && (
            <time dateTime={live.checkedAt}>
              Checked {time(live.checkedAt)}
            </time>
          )}
          {live.nextCheck && (
            <time dateTime={live.nextCheck}>
              Next check {time(live.nextCheck)}
            </time>
          )}
        </div>
        <details className="group">
          <summary className="flex w-fit cursor-pointer items-center gap-2 font-medium">
            <ChevronDown className="size-3.5 -rotate-90 transition-transform group-open:rotate-0" />
            Publication history
          </summary>
          <div className="mt-3 grid min-w-0 gap-2">
            {live.canonical && (
              <p>
                Canonical · <Address url={live.canonical} />
              </p>
            )}
            {live.sitemap.url && (
              <p>
                Sitemap · <Address url={live.sitemap.url} />
              </p>
            )}
            {live.indexing.checkedAt && (
              <p>Google inspection · {time(live.indexing.checkedAt)}</p>
            )}
            {live.history.length > 0 && (
              <ol
                className="divide-y border-t"
                aria-label="Publication history"
              >
                {live.history.map(({ at, message }, i) => (
                  <li
                    key={at + i}
                    className="grid gap-1 py-2 sm:grid-cols-[11rem_1fr]"
                  >
                    <time
                      dateTime={at}
                      className="text-xs text-muted-foreground"
                    >
                      {time(at)}
                    </time>
                    <span>{message}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </details>
      </section>
    </Card>
  );
}
