import type { TrendTake, TrendTopic } from "@repo/contracts";
import { ChevronRight, Lightbulb, Radar } from "lucide-react";
import Link from "next/link";
import { projectHref } from "../../../routes";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Reference } from "../../content/reference";
import { Modal } from "../../modal";
import { time } from "../../providers/format";
import { Evidence, type Panel, Status } from "./shared";

function Idea({ idea, panel }: { idea: TrendTake; panel: Panel }) {
  function decide(decision: "queue" | "reject") {
    panel.confirm({
      command: { action: "decide", id: idea.id, decision },
      title: decision === "queue" ? "Add to queue" : "Reject idea",
      detail:
        decision === "queue"
          ? "Add “" +
            idea.title +
            "” to your content queue. Your publishing settings apply. Automatic rank tracking starts after the live page is verified."
          : "Reject “" +
            idea.title +
            "” and keep its research here for reference.",
    });
  }
  return (
    <li className="grid gap-3 border-t py-5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Status value={idea.progress?.status ?? idea.status} />
        {idea.target ? "Page update" : "New article"} · {idea.keyword}
        {idea.seed && (
          <span className="text-muted-foreground">
            Responds to the original discussion
          </span>
        )}
      </div>
      <h4 className="text-base font-medium">{idea.title}</h4>
      <p>{idea.angle}</p>
      {idea.target && (
        <p>
          Update <Reference url={idea.target}>{idea.target}</Reference>
        </p>
      )}
      <dl className="grid gap-3 text-muted-foreground">
        <div>
          <dt className="font-medium text-foreground">Demand</dt>
          <dd>{idea.demand}</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Competition</dt>
          <dd>{idea.ranking}</dd>
        </div>
      </dl>
      {idea.results.length > 0 && (
        <div className="grid gap-1">
          <h5 className="font-medium">Ranking pages</h5>
          {idea.results.map((result, i) => (
            <Reference key={i} url={result.url}>
              {result.title}
            </Reference>
          ))}
        </div>
      )}
      {idea.links.length > 0 && (
        <div className="grid gap-1">
          <h5 className="font-medium">Related links</h5>
          {idea.links.map((url, i) => (
            <Reference key={i} url={url}>
              {url}
            </Reference>
          ))}
        </div>
      )}
      {idea.status === "pending" && panel.writable && (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={panel.pending || !!panel.data.active}
            onClick={() => decide("queue")}
          >
            Add to queue
          </Button>
          <Button
            variant="ghost"
            disabled={panel.pending || !!panel.data.active}
            onClick={() => decide("reject")}
          >
            Reject idea
          </Button>
        </div>
      )}
      {idea.progress?.url && (
        <Reference url={idea.progress.url}>Open published page</Reference>
      )}
      {idea.ideaId && (
        <Link
          className="text-primary hover:underline"
          href={projectHref(panel.base, "/queue", { idea: idea.ideaId })}
        >
          View in content queue
        </Link>
      )}
    </li>
  );
}

function Topic({ topic, panel }: { topic: TrendTopic; panel: Panel }) {
  const { data, now, writable, pending, confirm, searchReady, close } = panel;
  const wait = topic.expandAfter && Date.parse(topic.expandAfter) > now;
  return (
    <Modal title={topic.title} pending={pending} close={close} wide>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Status value={topic.status} />
        Found {time(topic.createdAt)}
      </div>
      <p>{topic.whyNow}</p>
      {topic.seed && (
        <div className="grid gap-1 text-sm">
          <h3 className="font-medium">Original video or discussion</h3>
          <Reference url={topic.seed.url}>{topic.seed.url}</Reference>
          <p className="text-muted-foreground">{topic.seed.stats}</p>
        </div>
      )}
      <Evidence items={topic.evidence} />
      {writable && topic.status !== "dismissed" && (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            {topic.status === "new" && (
              <Button
                disabled={pending || !searchReady || !!wait}
                onClick={() =>
                  confirm({
                    title: "Get article ideas",
                    command: { action: "expand", id: topic.id },
                    detail:
                      "Check demand and competition for “" +
                      topic.title +
                      "” using your connected model" +
                      (data.canRank ? " and DataForSEO" : "") +
                      ". Provider charges may apply. You decide which ideas to queue.",
                  })
                }
              >
                <Lightbulb />
                Get article ideas
              </Button>
            )}
            <Button
              variant="ghost"
              disabled={pending || !!data.active}
              onClick={() =>
                confirm({
                  title: "Dismiss trend",
                  command: { action: "dismiss", id: topic.id },
                  detail:
                    "Hide this trend and reject any pending ideas. You can still review the evidence under Dismissed.",
                })
              }
            >
              Dismiss trend
            </Button>
          </div>
          {wait && topic.status === "new" && (
            <p className="text-xs text-muted-foreground">
              Retry available after {time(topic.expandAfter!)}
            </p>
          )}
          {data.active && (
            <p role="status" className="text-sm text-muted-foreground">
              {data.active.subject} · {data.active.step}
            </p>
          )}
        </div>
      )}
      {topic.notes.map((note, i) => (
        <p key={i} className="text-sm text-muted-foreground">
          {note}
        </p>
      ))}
      {topic.takes.length > 0 && (
        <section className="grid gap-2">
          <h3 className="font-medium">Article ideas · {topic.takes.length}</h3>
          <ul>
            {topic.takes.map((idea) => (
              <Idea key={idea.id} idea={idea} panel={panel} />
            ))}
          </ul>
        </section>
      )}
    </Modal>
  );
}

export function Trends(panel: Panel) {
  const { data, searchReady, now, selected, confirm, open } = panel;
  const [dismissed, show] = useState(false);
  const visible = data.topics.filter(
    (t) => (t.status === "dismissed") === dismissed,
  );
  const selectedTopic = data.topics.find((t) => t.id === selected);
  const wait = data.scanAfter && Date.parse(data.scanAfter) > now;
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2>Emerging topics</h2>
          <p className="text-sm text-muted-foreground">
            {data.lastScan
              ? "Last scan " + time(data.lastScan)
              : "Find timely questions your audience is starting to ask."}
          </p>
          {wait && (
            <p className="text-xs text-muted-foreground">
              Next scan available after {time(data.scanAfter!)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {data.topics.some((t) => t.status === "dismissed") && (
            <Button variant="ghost" onClick={() => show(!dismissed)}>
              {dismissed ? "Active trends" : "Dismissed"}
            </Button>
          )}
          {data.canManage && (
            <Button
              disabled={panel.pending || !searchReady || !!wait}
              onClick={() =>
                confirm({
                  title: "Scan now",
                  command: { action: "scan" },
                  detail:
                    "Search the web once for emerging topics in your market. Your connected model may charge for this scan. Get article ideas separately for topics you choose.",
                })
              }
            >
              <Radar />
              Scan now
            </Button>
          )}
        </div>
      </div>
      {!visible.length ? (
        <Card className="p-6 text-sm text-muted-foreground">
          {data.lastScan
            ? "No active trends. A later scan may find new signals."
            : "No trends yet. A scan checks recent sources against your site and search performance."}
        </Card>
      ) : (
        <Card className="gap-0 divide-y p-0">
          {visible.map((topic) => (
            <Button
              key={topic.id}
              variant="ghost"
              className="h-auto w-full justify-between gap-3 p-4 text-left whitespace-normal sm:p-5"
              onClick={() => open(topic.id)}
            >
              <span className="grid min-w-0 gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <Status value={topic.status} />
                  {topic.title}
                </span>
                <span className="line-clamp-2 font-normal text-muted-foreground">
                  {topic.whyNow}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  {time(topic.createdAt)} · {topic.evidence.length}{" "}
                  {topic.evidence.length === 1 ? "source" : "sources"} ·{" "}
                  {topic.takes.length}{" "}
                  {topic.takes.length === 1 ? "idea" : "ideas"}
                </span>
              </span>
              <ChevronRight className="text-muted-foreground" />
            </Button>
          ))}
        </Card>
      )}
      {selectedTopic && <Topic topic={selectedTopic} panel={panel} />}
    </section>
  );
}
