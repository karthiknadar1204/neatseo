import {
  googlePropertyFit,
  googleServiceName,
  type GoogleStatus,
  type ProviderConnection,
  type ProviderState,
  type SetupState,
} from "@repo/contracts";
import {
  ChartColumn,
  ChartNoAxesCombined,
  ChevronDown,
  GitBranch,
  LockKeyhole,
  Search,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { projectHref } from "../../routes";
import { ConnectionList, ConnectionRow } from "../../start/connection";
import { githubStatus } from "../../start/github";
import {
  SyncDetails,
  SyncStatus,
  importing,
  propertyName,
  serviceNames,
} from "../google/status";
import { useRefresh } from "../refresh";
import type { Actions } from ".";
import { ResearchUsage } from "./balance";
import { VerifiedModels } from "./connections";
import { suppliers } from "./format";
import { setupRoleLabel } from "./model-settings";

type IntegrationsProps = {
  site: SetupState | null | undefined;
  google: GoogleStatus | null | undefined;
  path: string;
  base: string;
  state: ProviderState;
  open: Actions["open"];
  spend: boolean;
};

function KeyMenu({
  connection,
  vault,
  open,
}: {
  connection: ProviderConnection;
  vault: boolean;
  open: Actions["open"];
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" />}>
        Manage key <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuItem
          disabled={!vault}
          onClick={() => open({ type: "Verify key", connection })}
        >
          Verify key
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!vault}
          onClick={() => open({ type: "Rotate key", connection })}
        >
          Replace key
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          onClick={() => open({ type: "Revoke key", connection })}
        >
          Revoke key
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProviderRows({
  supplier,
  path,
  spend,
  state,
  open,
}: Pick<IntegrationsProps, "path" | "state" | "spend" | "open"> & {
  supplier: "openai" | "dataforseo";
}) {
  const entries = state.connections.filter((k) => k.supplier === supplier);
  const keys = entries.filter((k) => k.status !== "revoked");
  const research = supplier === "dataforseo";
  const name = suppliers[supplier];
  const active = keys
    .filter((k) => k.status === "verified")
    .sort(
      (a, b) =>
        b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
    )[0];
  return (keys.length ? keys : [null]).map((key) => (
    <ConnectionRow
      key={key?.id ?? supplier}
      icon={
        research ? (
          <ChartNoAxesCombined className="text-chart-1" />
        ) : (
          <Sparkles className="text-chart-2" />
        )
      }
      title={name}
      status={
        key ? (
          <Badge
            variant="secondary"
            className={
              key.status === "verified" ? "text-chart-3" : "text-chart-4"
            }
          >
            {key.status === "verified" ? "Verified" : "Unverified"}
          </Badge>
        ) : (
          <Badge variant="outline">
            {entries.length ? "Revoked" : "Not connected"}
          </Badge>
        )
      }
      action={
        key ? (
          <KeyMenu connection={key} vault={state.vaultReady} open={open} />
        ) : (
          <Button
            variant="outline"
            disabled={!state.vaultReady}
            onClick={() => open({ type: "Add connection", supplier })}
          >
            Connect {name}
          </Button>
        )
      }
    >
      {key ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3">
            <span>{key.masked}</span>
            {key.status === "unverified" && (
              <Button
                className="h-auto px-0 text-foreground underline"
                variant="link"
                size="sm"
                disabled={!state.vaultReady}
                onClick={() => open({ type: "Verify key", connection: key })}
              >
                Verify now
              </Button>
            )}
          </div>
          {!research && key.status === "verified" && (
            <VerifiedModels connection={key} />
          )}
          {research && spend && active === key && (
            <ResearchUsage key={key.version} path={path + "/keywords"} />
          )}
        </>
      ) : (
        <p>
          {research
            ? "Measure keyword demand and track your Google rankings."
            : "Analyze your site, plan topics and write articles. You can choose other AI providers in Advanced."}
        </p>
      )}
    </ConnectionRow>
  ));
}

function GitHubRow({
  site,
  base,
  spend,
}: Pick<IntegrationsProps, "site" | "base" | "spend">) {
  if (!spend)
    return (
      <ConnectionRow icon={<GitBranch />} title="GitHub">
        <p>The website owner manages the publishing repository.</p>
      </ConnectionRow>
    );
  const repository = site?.repository;
  const preview = site?.repositoryReview?.inspection?.preview;
  const ready = site?.github === "ready" && preview?.status === "complete";
  return (
    <ConnectionRow
      icon={<GitBranch />}
      title="GitHub"
      status={
        repository && (
          <Badge
            variant="secondary"
            className={ready ? "text-chart-3" : "text-chart-4"}
          >
            {ready
              ? "Build passed"
              : site.github === "checking" || site.github === "queued"
                ? "Checking"
                : "Needs attention"}
          </Badge>
        )
      }
      action={
        <Link
          className={buttonVariants({ variant: "outline" })}
          href={projectHref(base, "/settings/github")}
        >
          {repository ? "Manage" : "Connect GitHub"}
        </Link>
      }
    >
      {repository && (
        <p className="font-medium text-foreground">
          {repository.fullName}{" "}
          <span className="font-normal text-muted-foreground">
            on {repository.branch}
          </span>
        </p>
      )}
      <p>
        {site
          ? githubStatus[site.github]
          : "Open GitHub settings to check repository access."}
      </p>
      {repository && !ready && preview && preview.status !== "complete" && (
        <p className="text-chart-4">{preview.reason}</p>
      )}
    </ConnectionRow>
  );
}

function GoogleRows({
  google,
  base,
  site,
}: Pick<IntegrationsProps, "google" | "base" | "site">) {
  return googleServiceName.options.map((service) => {
    const search = service === "search";
    const link = google?.links.find((l) => l.property.service === service);
    const reconnect = google?.grants.find(
      (grant) => grant.id === link?.grantId,
    )?.reconnect;
    const mismatch =
      link &&
      google?.siteUrl &&
      googlePropertyFit(google.siteUrl, link.property) !== "matched";
    const issue =
      reconnect || (search && site?.google === "revoked")
        ? "Reconnect Google to resume imports."
        : mismatch || (search && site?.google === "mismatch")
          ? "Check the property. It doesn’t match this website."
          : null;
    return (
      <ConnectionRow
        key={service}
        icon={
          search ? (
            <Search className="text-chart-3" />
          ) : (
            <ChartColumn className="text-chart-4" />
          )
        }
        title={serviceNames[service]}
        status={
          issue ? (
            <Badge variant="secondary" className="text-chart-4">
              Needs attention
            </Badge>
          ) : link ? (
            <SyncStatus link={link} />
          ) : (
            !search && <Badge variant="outline">Optional</Badge>
          )
        }
        action={
          <Link
            className={buttonVariants({ variant: "outline" })}
            href={projectHref(base, "/settings/google")}
          >
            {link ? "Manage" : "Connect"}
          </Link>
        }
      >
        {!link && issue ? (
          <p className="text-chart-4">{issue}</p>
        ) : link ? (
          <>
            <p>{propertyName(link.property)}</p>
            {issue ? (
              <p className="text-chart-4">{issue}</p>
            ) : (
              <SyncDetails link={link} />
            )}
          </>
        ) : (
          <p>
            {!google?.configured
              ? "Open Google settings to check availability."
              : search
                ? "Import the search terms and pages that bring people to your site."
                : "Connect a web stream to see visits and conversions."}
          </p>
        )}
      </ConnectionRow>
    );
  });
}

export function Integrations(props: IntegrationsProps) {
  const { site, google, base, state } = props;
  const missingRoles = site?.providers.missingRoles;
  const hasModel = state.connections.some(
    (key) => key.status === "verified" && key.supplier !== "dataforseo",
  );
  useRefresh(
    !!google?.links.some(importing) ||
      site?.github === "checking" ||
      site?.github === "queued",
    6000,
  );
  return (
    <div className="grid min-w-0 gap-8 text-sm">
      {!state.vaultReady && (
        <p role="alert" className="text-destructive">
          Encrypted key storage is unavailable. Check the server configuration.
        </p>
      )}
      {hasModel && missingRoles?.length ? (
        <p className="text-chart-4">
          {missingRoles.length === 1
            ? setupRoleLabel(missingRoles[0]!) + " needs a verified model."
            : "Some tasks need verified models."}{" "}
          <Link
            href={projectHref(base, "/settings/connections", {
              section: "models",
            })}
            className="underline"
          >
            Review model settings
          </Link>
        </p>
      ) : null}
      <section className="grid min-w-0 gap-3">
        <h2>Research and writing</h2>
        <ConnectionList>
          <ProviderRows {...props} supplier="openai" />
          <ProviderRows {...props} supplier="dataforseo" />
        </ConnectionList>
        <p className="flex items-start gap-2 text-[13px] leading-relaxed text-muted-foreground">
          <LockKeyhole className="mt-1 size-3.5 shrink-0" aria-hidden />
          Keys are encrypted for this website. Each provider bills your account
          directly.
        </p>
      </section>
      <section className="grid min-w-0 gap-3">
        <h2>Publishing and analytics</h2>
        <ConnectionList>
          <GitHubRow site={site} base={base} spend={props.spend} />
          <GoogleRows site={site} google={google} base={base} />
        </ConnectionList>
      </section>
    </div>
  );
}
