"use client";

import type {
  SetupState,
  WebsiteInventory,
  WebsiteProfile,
} from "@repo/contracts";
import {
  CheckCircle2,
  Globe2,
  PanelsTopLeft,
  LoaderCircle,
  PencilLine,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Accordion,
  AccordionItem,
  AccordionContent,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ProfileEditor } from "../dashboard/inventory/profile";
import { Modal } from "../dashboard/modal";
import { useMutation } from "../dashboard/mutation";
import { useRefresh } from "../dashboard/refresh";
import { projectHref } from "../routes";
import { marketLabel } from "./preferences";
import { projectAPI, setupPath } from "./paths";

export type SiteSummary = Pick<
  WebsiteInventory,
  | "profile"
  | "profileStatus"
  | "profileLocked"
  | "id"
  | "profileError"
  | "status"
  | "processed"
> & {
  digest: NonNullable<WebsiteInventory["snapshot"]>["digest"] | null;
};

const ageSource = {
  owner: "Provided by you",
  archive: "Web archive",
  search: "Search Console",
  site: "Website",
};
const date = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function Scan({
  site,
  report,
  scansEnabled,
}: {
  site: SetupState;
  report: SiteSummary | null;
  scansEnabled: boolean;
}) {
  const { pending, run, error } = useMutation();
  const router = useRouter();
  const path = projectAPI(site) + "/inventory";
  const scanFailed =
    report?.status === "failed" || report?.status === "cancelled";
  const needsModel = report?.profileStatus === "unavailable";
  const busy =
    report?.status === "queued" ||
    report?.status === "running" ||
    report?.profileStatus === "running" ||
    report?.profileStatus === "queued" ||
    report?.profileError === "PROVIDER_RETRY";
  const retryScan = scanFailed || !report;
  const retryProfile = report?.profileStatus === "failed" || needsModel;
  useRefresh(scansEnabled && !pending && (busy || !report), 5000);
  if (report?.profileStatus === "uncertain")
    return (
      <p role="alert">
        The provider may already have processed this request.{" "}
        <Link
          href={projectHref(setupPath(site), "/settings", {
            report: "website",
            tab: "business",
          })}
          className="text-chart-1 underline"
        >
          Check the website report
        </Link>{" "}
        before retrying.
      </p>
    );
  if (!busy && !retryScan && !retryProfile) return null;
  if (!scansEnabled)
    return (
      <p role="status">
        Website scans are unavailable. Refresh setup when the worker reconnects.
      </p>
    );
  if (busy)
    return (
      <p
        role="status"
        className="flex items-center gap-2 text-muted-foreground"
      >
        <LoaderCircle className="size-4 motion-safe:animate-spin" />
        {report?.status === "completed"
          ? "Preparing your business profile…"
          : report?.processed
            ? "Reading website pages… " + report.processed + " checked"
            : "Reading website pages…"}
      </p>
    );
  if (!retryScan && !site.providers.model)
    return (
      <p className="text-muted-foreground">
        <Link
          prefetch={false}
          className="text-chart-1 hover:underline"
          href={setupPath(site, "providers")}
        >
          Connect your AI provider
        </Link>{" "}
        to identify products, services and your audience.
      </p>
    );
  return (
    <div className="grid gap-2">
      <p className="text-muted-foreground">
        {!report
          ? "The site scan will start automatically."
          : scanFailed
            ? "Check that the website is publicly accessible, then retry the scan."
            : needsModel
              ? "Your AI key is ready. The business profile will be prepared before the first research run."
              : "The business profile could not be generated. Check your AI provider and try again."}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="w-fit"
        disabled={pending}
        onClick={() =>
          run(async (send) => {
            await send(
              retryScan ? path : path + "/profile",
              "POST",
              retryScan ? {} : { id: report.id },
              {
                WORKFLOW_UNAVAILABLE:
                  "The website worker is unavailable. Try again shortly.",
                QUEUE_CHANGED:
                  "The scan changed. Refresh setup to see the latest results.",
              },
            );
            router.refresh();
          })
        }
      >
        <RefreshCw className={pending ? "animate-spin" : ""} />
        {!report
          ? "Scan now"
          : retryScan
            ? "Retry scan"
            : "Generate profile with my key"}
      </Button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function BusinessSummary({
  site,
  report,
  scansEnabled,
}: {
  site: SetupState;
  report: SiteSummary | null;
  scansEnabled: boolean;
}) {
  const { preferences, age, qualification } = site;
  const profile = report?.profile;
  const digest = report?.digest;
  const router = useRouter();
  const [editing, setEditing] = useState<{
    id: string;
    profile: WebsiteProfile;
  } | null>(null);
  const { pending, run, error, clearError } = useMutation();
  const categories = profile?.categories ?? digest?.categories ?? [];
  const platform = [
    qualification?.framework || qualification?.platform,
    qualification?.host,
    qualification?.hasBlog && "Blog detected",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="grid min-w-0 gap-4 text-sm leading-relaxed wrap-anywhere">
      <div className="grid gap-2 border-t pt-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">Business profile</h2>
          {site.verified && (
            <Badge variant="secondary" className="text-chart-3">
              <CheckCircle2 />
              Ownership verified
            </Badge>
          )}
          {profile && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => {
                clearError();
                setEditing({ id: report.id, profile });
              }}
            >
              <PencilLine />
              Edit profile
            </Button>
          )}
        </div>
        {preferences.description && (
          <p className="text-[15px] leading-relaxed text-pretty">
            {preferences.description}
          </p>
        )}
      </div>
      <dl className="grid min-w-0 gap-5">
        <div className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div className="grid content-start gap-1">
            <dt className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
              <Globe2 className="size-3.5" />
              Target market
            </dt>
            <dd className="font-medium">{marketLabel(preferences)}</dd>
          </div>
          {platform && (
            <div className="grid content-start gap-1 border-t pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-5">
              <dt className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                <PanelsTopLeft className="size-3.5" />
                Site technology
              </dt>
              <dd className="font-medium">{platform}</dd>
            </div>
          )}
        </div>
        {profile?.audience && (
          <div className="grid gap-1">
            <dt className="font-medium">Audience</dt>
            <dd className="text-muted-foreground">{profile.audience}</dd>
          </div>
        )}
        {!!profile?.offerings.length && (
          <div className="grid gap-2">
            <dt className="font-medium">Products and services</dt>
            <dd className="flex flex-wrap gap-1.5">
              {profile.offerings.map((item, i) => (
                <Badge
                  key={i}
                  variant="secondary"
                  className="h-auto max-w-full px-2 py-1 text-[13px] font-normal whitespace-normal"
                >
                  {item}
                </Badge>
              ))}
            </dd>
          </div>
        )}
        {!!categories.length && (
          <div className="grid gap-1">
            <dt className="font-medium">Content categories</dt>
            <dd className="text-muted-foreground">{categories.join(", ")}</dd>
          </div>
        )}
      </dl>
      {site.verified && (
        <Scan site={site} report={report} scansEnabled={scansEnabled} />
      )}
      {(digest ||
        age.launchedAt ||
        age.registeredAt ||
        !!qualification?.signals.length) && (
        <Accordion>
          <AccordionItem value="structure">
            <AccordionTrigger className="items-center gap-2 border-t pt-4 pb-0 font-medium">
              {digest
                ? "Website structure · " +
                  digest.totalPages +
                  " " +
                  (digest.totalPages === 1 ? "page" : "pages") +
                  (digest.truncated ? " sampled" : "")
                : "Website details"}
            </AccordionTrigger>
            <AccordionContent className="grid gap-2 pt-2 pb-0">
              {digest?.topSections.map((section) => (
                <div key={section.path} className="flex justify-between gap-3">
                  <code>{section.path}</code>
                  <span>{section.count}</span>
                </div>
              ))}
              {!!digest?.sampleTitles.length && (
                <div>
                  <h3 className="mb-1 font-medium">Existing pages</h3>
                  <ul className="grid gap-1 text-muted-foreground">
                    {digest.sampleTitles.map((title, i) => (
                      <li key={i}>{title}</li>
                    ))}
                  </ul>
                </div>
              )}
              {age.launchedAt && (
                <p>
                  {age.atLeast ? "Active by " : "Launched "}
                  {date.format(new Date(age.launchedAt))}
                  {age.source && " · " + ageSource[age.source]}
                </p>
              )}
              {age.registeredAt && (
                <p>
                  Domain registered {date.format(new Date(age.registeredAt))}
                </p>
              )}
              {qualification?.signals.map((value, i) => (
                <p className="text-xs text-muted-foreground" key={i}>
                  {value}
                </p>
              ))}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      {editing && (
        <Modal
          pending={pending}
          close={() => setEditing(null)}
          title="Edit business profile"
        >
          <ProfileEditor
            initial={editing.profile}
            pending={pending}
            cancel={() => setEditing(null)}
            save={(profile) =>
              run(async (send) => {
                await send(
                  projectAPI(site) + "/inventory/profile",
                  "PATCH",
                  { id: editing.id, profile },
                  {
                    QUEUE_CHANGED:
                      "The scan changed. Refresh setup and review the new results.",
                  },
                );
                setEditing(null);
                router.refresh();
              })
            }
          />
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </Modal>
      )}
    </div>
  );
}
