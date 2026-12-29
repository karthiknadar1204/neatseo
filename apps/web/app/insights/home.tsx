import {
  activityPage,
  answer,
  can,
  dashboardRecords,
  providerState,
  reportGroups,
  type DashboardStatus,
  type Workspace,
  type Project,
  type VisibilityReport,
} from "@repo/contracts";
import { Bot, ChevronDown } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { buttonVariants } from "@/components/ui/button";
import { read } from "../dashboard/api";
import { workspacePath } from "../dashboard/paths";
import { localDate, usd } from "../dashboard/providers/format";
import { Icon } from "./glyph";
import { projectHref } from "../routes";
import { channels, monitoringPath } from "./links";
import { InsightStatus } from "./recommendations";
import { Rate, Summary } from "./summary";
import ui from "./insights.module.css";
import css from "./home.module.css";

type Props = {
  path: string;
  report: VisibilityReport;
  status: DashboardStatus;
  workspace: Workspace;
  project: Project;
  settings: string;
  base: string;
  live: string;
  query: { snapshotId?: string };
  activityHref: string | null;
};

async function missedAnswer(snapshot: string) {
  const groups = await read(
    snapshot + "/groups?by=promptId&misses=true&limit=1",
    reportGroups,
  );
  const missed = groups.rows[0];
  const scope = missed
    ? "&promptId=" + missed.value + "&channel=" + missed.channel
    : "";
  const records = await read(
    snapshot + "/records?result=missed&limit=1" + scope,
    dashboardRecords,
  );
  return records.rows[0];
}

async function AnswerPreview({ resource }: { resource: string }) {
  const { text } = await read(resource, answer);
  const preview = text
    .slice(0, 1200)
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^)\n]+\)/gi, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .trim();
  return (
    <blockquote className={css.excerpt}>
      {preview.length > 320 ? preview.slice(0, 320).trimEnd() + "…" : preview}
    </blockquote>
  );
}

async function Events({
  workspaceId,
  projectId,
  timeZone,
}: {
  workspaceId: string;
  projectId: string;
  timeZone: string;
}) {
  const { records } = await read(
    workspacePath(workspaceId) + "/activity/search?projectId=" + projectId,
    activityPage,
  );
  if (!records.length)
    return <p className={ui.detail}>No recent activity for this project.</p>;
  const formatter = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
  return (
    <ol className={css.events}>
      {records.slice(0, 3).map((entry) => (
        <li key={entry.category + entry.id}>
          <span title={entry.label}>{entry.label}</span>
          <time
            dateTime={entry.createdAt}
            title={localDate(entry.createdAt, timeZone)}
          >
            {formatter.format(new Date(entry.createdAt))}
          </time>
        </li>
      ))}
    </ol>
  );
}

function Coverage({ report, base }: Pick<Props, "report" | "base">) {
  const { metrics: m } = report;
  const partial =
    m.eligible < m.scheduled ||
    m.citationCoverage.numerator < m.eligible ||
    m.judgmentCoverage.numerator < m.judgmentCoverage.denominator;
  return (
    <details className={css.coverage}>
      <summary className={partial ? ui.loss : ui.muted}>
        {partial ? "Partial coverage" : "Sample coverage"}{" "}
        <ChevronDown size={14} aria-hidden />
      </summary>
      <section className={ui.panel} id="coverage">
        <div className={ui.spread}>
          <h2>Sample coverage</h2>
          <Link prefetch={false} href={base + "&metric=collection"}>
            Check details <Icon name="arrow" />
          </Link>
        </div>
        <div className={ui.spread}>
          <span>Eligible answers</span>
          <strong>
            {m.eligible} / {m.scheduled}
          </strong>
        </div>
        <div className={ui.spread}>
          <span>Complete citation data</span>
          <strong>
            {m.citationCoverage.numerator} / {m.eligible}
          </strong>
        </div>
        {m.judgmentCoverage.denominator > 0 && (
          <div className={ui.spread}>
            <span>Mentions with clear advice</span>
            <strong>
              {m.judgmentCoverage.numerator} / {m.judgmentCoverage.denominator}
            </strong>
          </div>
        )}
        {report.excludedCohort > 0 && (
          <p className={ui.muted}>
            {report.excludedCohort}{" "}
            {report.excludedCohort === 1 ? "check excluded" : "checks excluded"}{" "}
            by question type.
          </p>
        )}
        {Object.entries(report.excluded).map(([reason, n]) => (
          <p className={ui.muted} key={reason}>
            {reason.replaceAll("_", " ")} · {n}
          </p>
        ))}
      </section>
    </details>
  );
}

export async function Home({
  path,
  report,
  status,
  workspace,
  project,
  settings,
  base,
  live,
  query,
  activityHref,
}: Props) {
  const { metrics: m } = report;
  const snapshot = path + "/reports/" + report.snapshotId;
  const misses = m.eligible - m.mentionRate.numerator;
  const promptsChecked = m.topicScore.denominator;
  const [missed, assistants, providersReport] = await Promise.all([
    misses ? missedAnswer(snapshot) : null,
    m.scheduled
      ? read(snapshot + "/groups?by=assistant&limit=6", reportGroups)
      : null,
    (status.reviewed || status.latest) && can(workspace.role, "spend")
      ? read(path + "/providers", providerState)
      : null,
  ]);
  const stale =
    status.latest &&
    new Date().getTime() - Date.parse(status.latest) > 7 * 86400000;
  const usage = providersReport?.usage;
  const visibility = (query.snapshotId ? base : live).replace(
    monitoringPath("home") + "?",
    "/visibility?",
  );
  const providers = projectHref(settings, "/settings/connections");
  const prompts = base.replace(monitoringPath("home") + "?", "/prompts?");
  const activity = activityHref && can(workspace.role, "activity.read") && (
    <section className={ui.card}>
      <div className={ui.bar}>
        <h2>Recent activity</h2>
        <Link prefetch={false} href={activityHref}>
          All activity <Icon name="arrow" />
        </Link>
      </div>
      <Suspense fallback={<p className={ui.detail}>Loading activity…</p>}>
        <Events
          workspaceId={workspace.id}
          projectId={project.id}
          timeZone={report.filters.timeZone}
        />
      </Suspense>
    </section>
  );
  return (
    <>
      {(status.latest ||
        status.running > 0 ||
        (status.reviewed && !query.snapshotId)) && (
        <div className={ui.overview}>
          {m.eligible > 0 && (
            <span>
              {m.mentionRate.numerator} of {m.eligible}{" "}
              {m.eligible === 1 ? "answer" : "answers"} · {promptsChecked}{" "}
              {promptsChecked === 1 ? "prompt" : "prompts"}
            </span>
          )}
          {status.latest && (
            <time dateTime={status.latest}>
              Last check · {localDate(status.latest, report.filters.timeZone)}
            </time>
          )}
          {status.running > 0 && (
            <span className={ui.tag}>Running · {status.running}</span>
          )}
          {stale && <span className={ui.loss}>Stale · Over 7 days</span>}
          {status.latest && <Coverage report={report} base={base} />}
          {!query.snapshotId && (
            <Suspense fallback={null}>
              <InsightStatus
                path={path}
                workspace={workspace}
                project={project}
              />
            </Suspense>
          )}
        </div>
      )}
      {missed && (
        <section className={ui.feature}>
          <div>
            <div className={ui.row}>
              <Icon name="prompts" /> {missed.assistant} missed {missed.company}
            </div>
            <h2>{missed.question}</h2>
            {missed.answerId && (
              <Suspense fallback={null}>
                <AnswerPreview
                  resource={path + "/answers/" + missed.answerId}
                />
              </Suspense>
            )}
            <p>
              {channels[missed.channel]} · {missed.market} · {missed.day}
            </p>
          </div>
          <div className={ui.actions}>
            <Link
              prefetch={false}
              className={buttonVariants()}
              href={
                prompts +
                "&origin=home&promptIdDetail=" +
                missed.promptId +
                "&observationId=" +
                missed.observationId
              }
            >
              Open missed answer <Icon name="arrow" />
            </Link>
            {misses > 1 && (
              <Link
                prefetch={false}
                href={base + "&metric=mentionRate&result=missed"}
              >
                View all {misses} misses
              </Link>
            )}
          </div>
        </section>
      )}
      {status.latest && <Summary report={report} base={base} full={false} />}
      {(!!assistants?.rows.length || activity) && (
        <div className={ui.grid}>
          {assistants && assistants.rows.length > 0 && (
            <section className={ui.card}>
              <div className={ui.bar}>
                <h2>Mentions by assistant</h2>
                <Link prefetch={false} href={visibility}>
                  View visibility <Icon name="arrow" />
                </Link>
              </div>
              {assistants.rows.map(({ label, value, channel, metrics }) => (
                <Link
                  key={channel + ":" + value}
                  prefetch={false}
                  className={ui.assistant}
                  href={
                    base +
                    "&" +
                    new URLSearchParams({
                      by: "assistant",
                      group: value,
                      groupChannel: channel,
                      metric: "mentionRate",
                      result: "eligible",
                    })
                  }
                >
                  <Bot size={18} aria-hidden />
                  <span>
                    <strong>{label}</strong>
                    <small>
                      {channels[channel]} · {metrics.mentionRate.numerator} of{" "}
                      {metrics.eligible}{" "}
                      {metrics.eligible === 1 ? "answer" : "answers"}
                    </small>
                  </span>
                  <Rate metric={metrics.mentionRate} />
                  <Icon name="up" />
                </Link>
              ))}
              {assistants.next && (
                <p className={ui.detail}>
                  Showing the six lowest mention rates.
                </p>
              )}
            </section>
          )}
          {activity}
        </div>
      )}
      {usage && (
        <div className={css.management}>
          <section>
            <div className={ui.spread}>
              <h2>Provider usage</h2>
              <Link prefetch={false} href={providers + "&section=connections"}>
                Manage keys <Icon name="arrow" />
              </Link>
            </div>
            <p>
              {usage.period} · {usage.spentUnits} requests ·{" "}
              {usd(usage.spentMicros)} estimated cost
            </p>
          </section>
        </div>
      )}
    </>
  );
}
