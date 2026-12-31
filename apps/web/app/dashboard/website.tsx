"use client";

import {
  can,
  resourceId,
  siteState,
  type SiteDomain,
  type SiteState,
  type Workspace,
} from "@repo/contracts";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  Globe,
  LayoutDashboard,
  Server,
  ShieldCheck,
  ChevronDown,
} from "lucide-react";
import Link from "next/link";
import { getDomain } from "tldts";
import { Placeholder } from "./placeholders";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { projectHref } from "../routes";
import { portfolio } from "./paths";
import { RegionSettings } from "./region-settings";
import { Inventory } from "./inventory";
import {
  Preview,
  Profile,
  Review,
  SiteRules,
  type Edits,
} from "./site-profile";
import ui from "./workspace.module.css";
import styles from "./website.module.css";

type Post = (resource: string, data: object) => Promise<void>;

const proofLabels = {
  unverified: "Unverified",
  pending: "Pending verification",
  verified: "Verified",
  invalid: "Verification failed",
  expired: "Verification expired",
};

function Progress({ site }: { site: SiteState | null }) {
  if (site?.profile.reviewed || site?.monitoringAllowed) return null;
  return (
    <span className={styles.progress}>
      Step {site ? 2 : 1} of 2
      <span aria-hidden="true" data-active="true" />
      <span aria-hidden="true" data-active={!!site} />
    </span>
  );
}

function ProofValue({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(undefined), 2400);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return (
    <div>
      <span>{label}</span>
      <div className={styles.value}>
        <code>{value}</code>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={"Copy " + label}
          title={"Copy " + label}
          onClick={copy}
        >
          {state === "copied" ? <Check /> : <Copy />}
        </Button>
      </div>
      <span aria-live="polite">
        {state === "copied"
          ? "Copied"
          : state === "failed"
            ? "Select the text and copy it manually."
            : ""}
      </span>
    </div>
  );
}

function Verification({
  site,
  post,
  setup,
}: {
  site: SiteState;
  post: Post;
  setup: boolean;
}) {
  const [selected, setHostname] = useState(site.hostname);
  const domain =
    site.domains.find((d) => d.hostname === selected) ??
    site.domains.find((d) => d.hostname === site.hostname);
  if (!domain) return null;
  const hostname = domain.hostname;
  const options = site.domains.map(({ hostname, status }) => ({
    value: hostname,
    label: hostname + " · " + proofLabels[status],
  }));
  const { challenge, status, checking } = domain;
  const expired = status === "expired";
  const verified = status === "verified";
  const dns = challenge?.method === "dns";
  const record = dns
    ? "_neatseo." + hostname
    : "https://" + hostname + "/.well-known/neatseo-verification.txt";
  const zone = dns && getDomain(hostname, { allowPrivateDomains: true });
  const content = (
    <div className={styles.stack}>
      {!verified && !setup && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Prove that you control{" "}
          <strong className="text-foreground">{hostname}</strong> before Neatseo
          scans the site or runs automation. Choose one method, publish the
          proof and check it here.
        </p>
      )}
      {!setup && site.domains.length > 1 && (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <Label htmlFor="verification-domain">Domain</Label>
          <Select
            items={options}
            value={hostname}
            onValueChange={(next) => {
              if (next) setHostname(next);
            }}
          >
            <SelectTrigger id="verification-domain" className="w-full min-w-0">
              <SelectValue className="min-w-0 truncate" />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {options.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    <span className="whitespace-normal wrap-anywhere">
                      {label}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      )}
      {!verified && (
        <div
          className={setup ? "grid min-w-0 gap-3 sm:grid-cols-2" : ui.buttons}
        >
          {(["dns", "file"] as const).map((method) => (
            <Button
              key={method}
              type="button"
              variant="outline"
              className={
                setup
                  ? "h-auto min-w-0 items-start justify-start gap-3 rounded-xl p-4 text-left whitespace-normal aria-pressed:border-chart-1/70 aria-pressed:bg-primary/10 aria-pressed:disabled:opacity-100"
                  : undefined
              }
              aria-label={method === "dns" ? "DNS TXT" : "HTTPS file"}
              aria-pressed={!expired && challenge?.method === method}
              disabled={checking || (!expired && challenge?.method === method)}
              onClick={() =>
                post("/verification-challenges", { hostname, method })
              }
            >
              {method === "dns" ? <Server /> : <FileText />}
              <span className="grid gap-1">
                {method === "dns" ? "DNS TXT" : "HTTPS file"}
                {setup && (
                  <span className="text-[13px] leading-normal font-normal text-muted-foreground">
                    {method === "dns"
                      ? "Add a record at your DNS provider."
                      : "Upload a text file to your website."}
                  </span>
                )}
              </span>
            </Button>
          ))}
        </div>
      )}
      {challenge && !expired && (
        <div className={styles.proof}>
          <p>
            {verified
              ? "Keep the proof in place for future checks."
              : dns
                ? "Add a TXT record with your DNS provider. Neatseo reads the public record and never changes your DNS."
                : "Publish a text file at this address with the exact value below."}
          </p>
          <ProofValue
            key={record}
            label={dns ? "Record name" : "File URL"}
            value={record}
          />
          {dns && !verified && zone && (
            <div className="grid gap-2">
              <p className="text-muted-foreground">
                If your DNS provider appends <strong>.{zone}</strong> to the
                name, enter only the part below. Use the default TTL.
              </p>
              <ProofValue
                label="Name without the domain"
                value={record.slice(0, -zone.length - 1)}
              />
            </div>
          )}
          <ProofValue
            key={challenge.id}
            label={dns ? "TXT value" : "File contents"}
            value={challenge.value}
          />
          {!dns && (
            <a
              download="neatseo-verification.txt"
              href={
                "data:text/plain;charset=utf-8," +
                encodeURIComponent(challenge.value)
              }
            >
              Download verification file
            </a>
          )}
          <p>
            {verified ? "Verification expires " : "Publish and check by "}
            <time dateTime={challenge.expiresAt}>
              {new Date(challenge.expiresAt).toLocaleString()}
            </time>
            .
          </p>
          {!verified && <p>Changing methods replaces this value.</p>}
        </div>
      )}
      <ProofNotice domain={domain} setup={setup} />
      {challenge && !expired && (
        <div>
          <Button
            type="button"
            disabled={checking}
            onClick={() =>
              post("/verification-challenges/" + challenge.id + "/check", {})
            }
          >
            {checking
              ? "Checking…"
              : verified
                ? "Recheck verification"
                : "Check verification"}
          </Button>
        </div>
      )}
    </div>
  );
  if (setup)
    return (
      <section
        aria-label="Verify ownership"
        className="grid min-w-0 grid-cols-1 gap-3 text-sm wrap-anywhere"
      >
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck size={17} />
          Verify ownership
        </h2>
        <p className="text-muted-foreground">
          Choose one method for{" "}
          <strong className="text-foreground">{hostname}</strong>. After you
          publish the proof, check it here.
        </p>
        {content}
      </section>
    );
  return (
    <details className={styles.fold}>
      <summary>
        <ShieldCheck size={16} />
        Verify ownership
        <ChevronDown size={14} />
      </summary>
      {content}
    </details>
  );
}

function ProofNotice({
  domain,
  setup,
}: {
  domain: SiteDomain;
  setup: boolean;
}) {
  if (domain.checking)
    return <p aria-live="polite">Checking ownership of {domain.hostname}…</p>;
  if (domain.status === "expired")
    return (
      <p role="alert">
        Verification expired. Choose a method to request a new proof.
      </p>
    );
  if (domain.status === "verified")
    return (
      <p>
        Verified ownership of {domain.hostname}. A successful recheck renews
        verification for seven days.
      </p>
    );
  if (setup && (domain.status === "invalid" || domain.lastError)) {
    return (
      <p role="alert" className="text-destructive">
        {domain.status === "invalid"
          ? "The public proof does not match yet. Check the name and value, then try again after the change is public."
          : "We couldn’t reach the verification service. Keep the current proof and try again."}
      </p>
    );
  }
  if (domain.status === "invalid")
    return (
      <p role="alert">
        Monitoring is paused. We could not find the correct proof. Check the
        published value and try again.
      </p>
    );
  if (domain.lastError)
    return (
      <p role="alert">
        Monitoring is paused. We could not reach the verification service. Try
        again later.
      </p>
    );
  if (!domain.challenge) return null;
  if (setup)
    return (
      <p className="text-muted-foreground">
        Keep this proof in place for future checks. Verification is valid for
        seven days.
      </p>
    );
  return (
    <p>
      Verification lasts seven days. An expired or failed check pauses
      monitoring for this hostname.
    </p>
  );
}

async function readProfile(path: string, signal: AbortSignal) {
  const request = () =>
    fetch(path + "/site-profile", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
  try {
    const response = await request();
    if (response.status !== 503) return response;
  } catch (error) {
    if (
      !(error instanceof TypeError) &&
      !(error instanceof DOMException && error.name === "TimeoutError")
    )
      throw error;
  }
  signal.throwIfAborted();
  return request();
}

export function Website({
  path,
  workspace,
  projectId,
  verificationOnly = false,
  showReport = false,
}: {
  path: string;
  workspace: Workspace;
  projectId: string;
  verificationOnly?: boolean;
  showReport?: boolean;
}) {
  const router = useRouter();
  const manage = can(workspace.role, "sites.manage");
  const [site, setSite] = useState<SiteState | null>();
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<Edits>({});
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(false);
  const [denied, setDenied] = useState(false);
  const [url, setUrl] = useState("");
  const [duplicate, setDuplicate] = useState<string | null>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const polling = site?.reading || site?.domains.some((d) => d.checking);
  const reviewing =
    manage &&
    (editing || (!site?.profile.reviewed && !site?.monitoringAllowed));
  const primary = site?.domains.find(
    (domain) => domain.hostname === site.hostname,
  );

  useEffect(() => {
    if (saving || retry || denied || (site !== undefined && !polling)) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const response = await readProfile(path, controller.signal);
          if (controller.signal.aborted) return;
          if ([401, 403, 404].includes(response.status)) return setDenied(true);
          if (!response.ok) throw new Error();
          const data = await response.json();
          if (!controller.signal.aborted)
            setSite(data === null ? null : siteState.parse(data));
        } catch {
          if (!controller.signal.aborted) setRetry(true);
        }
      },
      polling ? 1500 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [site, polling, path, saving, retry, denied]);

  function editProfile(active: boolean) {
    setEditing(active);
    setEdits({});
    setNotice("");
    setError("");
  }

  async function post(resource: string, data: object) {
    setError("");
    setNotice("");
    setSaving(true);
    const profile = resource === "/site-profile";
    try {
      const response = await fetch(path + resource, {
        method: profile ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if ([401, 403, 404].includes(response.status)) return setDenied(true);
      if (response.status === 429)
        return setError("Too many requests. Wait a few minutes and try again.");
      const body = await response.json();
      if (response.status === 409 && body.code === "DOMAIN_EXISTS") {
        const project = resourceId.safeParse(body.projectId);
        setDuplicate(project.success ? project.data : null);
        return;
      }
      if (response.status === 409 && body.code === "PRODUCT_IN_USE") {
        const removed = site?.profile.products.filter(
          (name) => !edits.products?.some((value) => value.trim() === name),
        );
        const product =
          removed?.length === 1 ? `“${removed[0]}”` : "a product you changed";
        return setError(
          `A saved buyer question uses ${product}. Keep the original name and select Add product to list another product.`,
        );
      }
      if (response.status === 409)
        return setError(
          "Website settings changed. Refresh the page to see the latest details.",
        );
      if (response.status === 400)
        return setError(
          profile
            ? "Check the language code, time zone, subdomains and excluded paths."
            : "Enter a public website address, such as example.com.",
        );
      if (!response.ok) throw new Error();
      const saved = siteState.parse(body);
      setSite(saved);
      setRetry(false);
      if (profile || resource === "/domains") router.refresh();
      if (profile) {
        editProfile(false);
        setNotice(saved.profile.reviewed ? "Profile saved." : "Draft saved.");
      }
    } catch {
      setError(
        "We could not save this change. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (verificationOnly && primary?.status === "verified") router.refresh();
  }, [verificationOnly, primary?.status, router]);

  const owner = workspace.role === "owner";
  const base = portfolio(workspace.id) + "&project=" + projectId;
  const inventory = site &&
    !denied &&
    !reviewing &&
    primary?.status === "verified" && (
      <Inventory
        path={path}
        manage={manage}
        owner={owner}
        site={site}
        onSave={setSite}
        showReport={showReport}
        reportHref={projectHref(base, "/settings", { report: "website" })}
        providers={projectHref(base, "/settings/connections")}
      />
    );

  if (showReport)
    return (
      <div className="grid min-w-0 grid-cols-1 gap-3 text-sm wrap-anywhere">
        <Link
          prefetch={false}
          className={buttonVariants({
            variant: "ghost",
            size: "sm",
            className: "-ml-2 w-fit text-muted-foreground",
          })}
          href={projectHref(base, "/settings")}
        >
          <ArrowLeft className="size-4" /> Back to project
        </Link>
        {inventory || (
          <>
            <h1>Website intelligence</h1>
            {denied ? (
              <p role="alert">
                Website access changed. Refresh the page to continue.
              </p>
            ) : retry ? (
              <Button
                className="w-fit"
                variant="outline"
                onClick={() => setRetry(false)}
              >
                Reload website
              </Button>
            ) : site === undefined ? (
              <Placeholder shape="rows" label="Loading website" />
            ) : (
              <p>
                Complete website setup and verify ownership to open this report.
              </p>
            )}
          </>
        )}
      </div>
    );
  if (!manage && !site && !retry) return null;
  if (verificationOnly)
    return (
      <fieldset className={styles.stack} disabled={saving} aria-busy={saving}>
        {!site && !denied && !retry && (
          <Placeholder shape="form" label="Loading verification" />
        )}
        {site && manage && !denied && (
          <Verification site={site} post={post} setup={verificationOnly} />
        )}
        {retry && (
          <Button variant="outline" onClick={() => setRetry(false)}>
            Reload verification
          </Button>
        )}
        {denied && (
          <p role="alert">Access changed. Refresh to check your permissions.</p>
        )}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    );
  return (
    <section className={styles.site} aria-labelledby="website-title">
      <div className={styles.title}>
        <Globe size={17} aria-hidden="true" />
        <h2 id="website-title">Website</h2>
        {manage && !denied && site !== undefined && <Progress site={site} />}
        {site && !denied && (
          <a
            href={site.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-w-0 items-center gap-1 font-medium hover:underline"
          >
            <span className="truncate">
              {site.hostname}
              {new URL(site.url).pathname.replace(/\/$/, "")}
            </span>
            <ArrowUpRight size={14} className="shrink-0" />
          </a>
        )}
        {primary &&
          !denied &&
          (!reviewing || primary.status !== "unverified") && (
            <Badge
              variant="secondary"
              className={
                primary.status === "verified"
                  ? "ml-auto " + styles.verified
                  : "ml-auto"
              }
            >
              {primary.checking ? "Checking…" : proofLabels[primary.status]}
            </Badge>
          )}
      </div>
      {denied ? (
        <p role="alert">
          Website access changed. Refresh the page to continue.
        </p>
      ) : (
        <>
          {retry ? (
            <div className={ui.buttons}>
              <p role="alert">Could not load the latest website details.</p>
              <Button variant="outline" onClick={() => setRetry(false)}>
                Retry
              </Button>
            </div>
          ) : (
            site === undefined && (
              <Placeholder shape="form" label="Loading website" />
            )
          )}
          <fieldset
            disabled={saving}
            className={styles.stack}
            aria-busy={saving}
          >
            {site === null && manage && (
              <form
                className={styles.stack}
                onSubmit={(event) => {
                  event.preventDefault();
                  post("/domains", { url });
                }}
              >
                <p>
                  Add your website to fill in your brand details. You can edit
                  them before saving.
                </p>
                <div className={styles.address}>
                  <label>
                    Website URL
                    <Input
                      type="text"
                      inputMode="url"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={2048}
                      placeholder="example.com"
                      required
                      value={url}
                      onChange={(event) => {
                        setUrl(event.target.value);
                        setDuplicate(undefined);
                        setError("");
                      }}
                    />
                  </label>
                  <Button type="submit" disabled={saving || !url.trim()}>
                    {saving ? "Adding…" : "Add website"} <ArrowRight />
                  </Button>
                </div>
                {duplicate !== undefined && (
                  <div className={styles.stack}>
                    <p>
                      This website already belongs to another project in this
                      workspace.
                    </p>
                    <div className={ui.buttons}>
                      {duplicate && (
                        <Link
                          className={buttonVariants({ variant: "outline" })}
                          href={projectHref(
                            portfolio(workspace.id) + "&project=" + duplicate,
                            "/settings",
                          )}
                        >
                          Open existing project
                        </Link>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          post("/domains", { url, separate: true })
                        }
                      >
                        Use separate project
                      </Button>
                    </div>
                  </div>
                )}
              </form>
            )}
            {site && reviewing && (
              <>
                <Preview site={site} refresh={() => post("/site-reads", {})} />
                <Review
                  site={site}
                  edits={edits}
                  update={(next) => {
                    setEdits(next);
                    setNotice("");
                    setError("");
                  }}
                  save={(data) => post("/site-profile", data)}
                  cancel={() => editProfile(false)}
                />
              </>
            )}
            {site && !reviewing && (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <Profile site={site} owner={owner} />
                  <div className={ui.buttons}>
                    {manage && !site.monitoringAllowed && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => editProfile(true)}
                      >
                        Edit profile
                      </Button>
                    )}
                    <Link
                      prefetch={false}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                      })}
                      href={base}
                    >
                      <LayoutDashboard /> Open dashboard
                    </Link>
                  </div>
                </div>
                {owner && (
                  <RegionSettings
                    path={path}
                    onSave={({ preferences }) => {
                      setSite(
                        (current) =>
                          current && {
                            ...current,
                            profile: {
                              ...current.profile,
                              market:
                                new Intl.DisplayNames(["en"], {
                                  type: "region",
                                }).of(preferences.country) ??
                                preferences.country,
                              language: preferences.language,
                              timeZone:
                                preferences.timeZone ||
                                current.profile.timeZone,
                            },
                          },
                      );
                    }}
                  />
                )}
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {notice && <p aria-live="polite">{notice}</p>}
            {inventory}
            {site && manage && (
              <Verification site={site} post={post} setup={verificationOnly} />
            )}
            {site?.monitoringAllowed && !reviewing && (
              <details className={styles.fold}>
                <summary>
                  <FileText size={16} />
                  Brand and website rules
                  <ChevronDown size={14} />
                </summary>
                <div className={styles.stack}>
                  <SiteRules site={site} />
                  {manage && (
                    <Button
                      className="w-fit"
                      size="sm"
                      variant="outline"
                      onClick={() => editProfile(true)}
                    >
                      Edit profile
                    </Button>
                  )}
                </div>
              </details>
            )}
            {site && manage && !reviewing && (
              <details className={styles.fold}>
                <summary>
                  <Globe size={16} />
                  Website preview
                  <ChevronDown size={14} />
                </summary>
                <Preview site={site} refresh={() => post("/site-reads", {})} />
              </details>
            )}
          </fieldset>
        </>
      )}
    </section>
  );
}
