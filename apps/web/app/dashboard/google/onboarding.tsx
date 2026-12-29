import {
  googleMatch,
  type GoogleGrant,
  type GoogleLink,
  type GoogleService,
  type GoogleStatus,
  type SetupState,
} from "@repo/contracts";
import {
  ArrowUpRight,
  ChartColumn,
  ChevronRight,
  LoaderCircle,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConnectionList, ConnectionRow } from "../../start/connection";
import { projectHref } from "../../routes";
import { projectAPI, setupPath } from "../../start/paths";
import { useMutation } from "../mutation";
import {
  clearGoogleProgress,
  PropertySetup,
  useGoogleProgress,
} from "./search-setup";
import { failureText, propertyName, SyncStatus } from "./status";

type GoogleSetupProps = {
  site: SetupState;
  status: GoogleStatus;
  accounts: GoogleGrant[];
  authorize: (services: GoogleService[], setupAccess: boolean) => void;
  discover: (service: GoogleService, grantId: string) => void;
  unlink: (link: GoogleLink) => void;
  sync: (link: GoogleLink) => void;
};

const messages = {
  missing:
    "Use the account that manages this site. Read-only access lets Neatseo import search queries, clicks and impressions.",
  connected: "Choose your website’s Search Console property.",
  mismatch:
    "No matching property found. Switch accounts or add this site to Search Console.",
  revoked:
    "Google access expired. Reconnect an account that can view this property.",
  unknown: "Google couldn’t confirm access. Try again or switch accounts.",
  ready: "See the searches that bring people to this site.",
};

export function GoogleSetup({
  site,
  status,
  accounts,
  authorize,
  discover,
  unlink,
  sync,
}: GoogleSetupProps) {
  const router = useRouter();
  const { pending, error, run } = useMutation();
  const endpoint = projectAPI(site) + "/google/";
  const progress = useGoogleProgress(endpoint, site.url);
  const [attempt, setAttempt] = useState<SetupState["google"] | null>(null);
  const state = attempt ?? site.google;
  const search = status.links.find(
    (link) => link.property.service === "search",
  );
  const analytics = status.links.find(
    (link) => link.property.service === "analytics",
  );
  const analyticsAccount = status.grants.find(
    (grant) => !grant.reconnect && grant.services.includes("analytics"),
  );
  const ready = state === "ready" && !!search;
  const canCheck = !!accounts.length && !progress && !ready;
  const canSetup = state === "mismatch" && !search && accounts.length > 0;
  const account = status.grants.find((g) => g.id === search?.grantId);
  const email =
    account?.email ?? (accounts.length === 1 ? accounts[0]?.email : null);
  const manager = projectHref(setupPath(site), "/settings/google");
  const analyticsAccess = status.grants.some(
    (grant) =>
      grant.id === analytics?.grantId &&
      !grant.reconnect &&
      grant.services.includes("analytics"),
  );
  const gaRevoked =
    analytics &&
    (!analyticsAccess ||
      analytics.error === "reconnect" ||
      analytics.error === "forbidden");
  function check() {
    if (pending || !canCheck) return;
    run(async (send) => {
      const response = await send(
        projectAPI(site) + "/setup/google",
        "POST",
        {},
        {
          GOOGLE_RECONNECT: "Reconnect your Google account.",
          GOOGLE_RETRY: "Google is temporarily unavailable. Try again later.",
        },
      );
      const latest: SetupState = await response.json();
      if (
        latest.projectId !== site.projectId ||
        latest.workspaceId !== site.workspaceId ||
        latest.url !== site.url
      ) {
        router.refresh();
        throw new Error(
          "The website changed. Review the Google connection again.",
        );
      }
      setAttempt(latest.google);
      if (latest.google === "ready" || latest.google === "revoked") {
        clearGoogleProgress(endpoint);
        router.refresh();
      }
    });
  }
  const resume = useEffectEvent(() => {
    if (["missing", "ready", "revoked"].includes(site.google))
      clearGoogleProgress(endpoint);
    if (site.google === "connected") check();
  });
  useEffect(() => {
    const timer = setTimeout(resume, 0);
    return () => clearTimeout(timer);
  }, [endpoint, site.google]);
  const checking =
    pending || (site.google === "connected" && !attempt && canCheck && !error);
  const writeAccess = accounts.some((grant) => grant.setupAccess);
  const searchAction = !ready && !checking && (
    <Button
      size="lg"
      variant={
        accounts.length && !search && state !== "revoked"
          ? "outline"
          : "default"
      }
      onClick={() => authorize(["search"], false)}
    >
      {search || state === "revoked"
        ? "Reconnect Google"
        : accounts.length
          ? "Use another account"
          : "Open Google"}
      <ArrowUpRight />
    </Button>
  );
  const analyticsAction =
    !analytics && analyticsAccount ? (
      <Button
        size="lg"
        variant="outline"
        onClick={() => discover("analytics", analyticsAccount.id)}
      >
        Choose web stream
      </Button>
    ) : !analytics || gaRevoked ? (
      <Button
        size="lg"
        variant="outline"
        onClick={() => authorize(["analytics"], false)}
      >
        {gaRevoked ? "Reconnect Analytics" : "Connect Analytics"}
        <ArrowUpRight />
      </Button>
    ) : null;
  return (
    <>
      <ConnectionList>
        <ConnectionRow
          icon={<Search className="text-chart-2" />}
          title="Search Console"
          status={ready ? <SyncStatus link={search} /> : null}
          action={searchAction}
        >
          <p role="status">
            {checking ? (
              <>
                <LoaderCircle className="mr-2 inline size-4 motion-safe:animate-spin" />
                Finding your Search Console property…
              </>
            ) : progress && !ready ? (
              "Finish verifying your Search Console property below."
            ) : (
              messages[state]
            )}
          </p>
          {(search || email) && (
            <div className="grid gap-0.5 text-[13px]">
              {search && (
                <span className="text-foreground">
                  {propertyName(search.property).replace(/^sc-domain:/, "")}
                </span>
              )}
              {email && <span>{email}</span>}
            </div>
          )}
          {ready && search.error && (
            <p className="text-chart-4">{failureText[search.error]}</p>
          )}
          {search && !ready && !checking && (
            <p>To switch accounts, unlink the current property first.</p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {!ready && !checking && (canCheck || search) && (
            <div className="flex flex-wrap gap-2 text-foreground">
              {!search && accounts[0] && !progress && (
                <Button
                  variant="outline"
                  onClick={() => discover("search", accounts[0]!.id)}
                >
                  Choose property
                </Button>
              )}
              {canCheck && (
                <Button variant="ghost" onClick={check}>
                  Check again
                </Button>
              )}
              {search && (
                <Button variant="ghost" onClick={() => unlink(search)}>
                  Unlink property
                </Button>
              )}
            </div>
          )}
        </ConnectionRow>
        <ConnectionRow
          title="Google Analytics 4"
          icon={<ChartColumn className="text-chart-4" />}
          status={
            analytics && !gaRevoked ? (
              <SyncStatus link={analytics} />
            ) : (
              <Badge variant="outline" className="text-muted-foreground">
                Optional
              </Badge>
            )
          }
          action={analyticsAction}
        >
          <p>
            {gaRevoked
              ? "Reconnect the account with access to this stream."
              : analytics && !googleMatch(site.url, analytics.property)
                ? "This stream’s address differs from your website. Review it before using its reports."
                : analytics
                  ? "Track landing pages, referrals and key events."
                  : "See which pages lead to key events. You can connect Analytics later in Settings."}
          </p>
          {analytics && (
            <div className="grid gap-2">
              <span className="text-[13px] text-foreground">
                {propertyName(analytics.property)}
              </span>
              {analytics.error && !gaRevoked && (
                <span className="text-chart-4">
                  {failureText[analytics.error]}
                </span>
              )}
              <div className="flex flex-wrap gap-2 text-foreground">
                {gaRevoked && analyticsAccess && (
                  <Button variant="outline" onClick={() => sync(analytics)}>
                    Retry import
                  </Button>
                )}
                <Button variant="outline" onClick={() => unlink(analytics)}>
                  Unlink stream
                </Button>
              </div>
            </div>
          )}
          {!analytics && analyticsAccount && (
            <Button
              variant="link"
              className="h-auto w-fit px-0 text-foreground underline"
              onClick={() => authorize(["analytics"], false)}
            >
              Use another account <ArrowUpRight />
            </Button>
          )}
        </ConnectionRow>
      </ConnectionList>
      {(canSetup || (progress && !search && accounts.length > 0)) && (
        <>
          <PropertySetup
            endpoint={endpoint}
            siteUrl={site.url}
            accounts={accounts}
            setupEnabled={!!status.setupEnabled}
          />
          {status.setupEnabled && !writeAccess && (
            <div className="grid gap-3 text-sm">
              <p className="leading-relaxed text-muted-foreground">
                To add and verify this site, Neatseo needs site verification
                and Search Console management access across your Google account.
                Any repository edit requires separate confirmation.
              </p>
              <Button
                variant="outline"
                className="w-fit"
                onClick={() => authorize(["search"], true)}
              >
                Allow Search Console setup <ArrowUpRight />
              </Button>
            </div>
          )}
        </>
      )}
      {status.grants.length > 0 && (
        <Link
          prefetch={false}
          href={manager}
          className={buttonVariants({
            variant: "link",
            className:
              "h-auto w-fit p-0 text-[13px] text-muted-foreground hover:text-foreground",
          })}
        >
          Manage Google connections
          <ChevronRight />
        </Link>
      )}
    </>
  );
}
