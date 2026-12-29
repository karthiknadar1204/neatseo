import type {
  DiscoveryCommand,
  DiscoveryDashboard,
  DiscoveryEvidence,
  DiscoveryJob,
} from "@repo/contracts";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Reference } from "../../content/reference";
import { Modal } from "../../modal";
import { time } from "../../providers/format";
import { Choice } from "../keywords/market";
import { Charge, ProviderActivity, RunStatus } from "../research/history";

export type Confirmation = {
  title: string;
  detail: string;
  command: DiscoveryCommand;
};
export type Panel = {
  data: DiscoveryDashboard;
  base: string;
  now: number;
  writable: boolean;
  searchReady: boolean;
  pending: boolean;
  selected: string | null;
  open: (id: string) => void;
  close: () => void;
  confirm: (value: Confirmation) => void;
};

export function Evidence({ items }: { items: DiscoveryEvidence[] }) {
  if (!items.length) return null;
  return (
    <section className="grid gap-3 text-sm">
      <h3 className="font-medium">Evidence</h3>
      {items.map((source, i) => (
        <div className="grid gap-1 border-l-2 pl-3" key={i}>
          <div>
            <Reference url={source.url}>{source.title}</Reference>
          </div>
          <p>{source.signal}</p>
          <p className="text-xs text-muted-foreground">
            {URL.parse(source.url)?.hostname}
            {source.date && " · " + source.date}
          </p>
        </div>
      ))}
    </section>
  );
}

const actions = {
  scan: "Trend scan",
  expand: "Article ideas",
};
export function Activity({ job }: { job: DiscoveryJob }) {
  return (
    <div className="grid gap-2 text-sm" role="status">
      <div className="flex flex-wrap items-center gap-2">
        <RunStatus run={job} />
        <span className="font-medium">{actions[job.action]}</span>
        <span className="text-xs text-muted-foreground">
          {time(job.finishedAt ?? job.createdAt)}
        </span>
        {job.receipts.length > 0 && <Charge run={job} />}
      </div>
      <p>
        {job.subject}
        {job.step && " · " + job.step}
      </p>
      {job.notes.map((note, i) => (
        <p key={i} className="text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  );
}

export function History({
  jobs,
  close,
}: {
  jobs: DiscoveryJob[];
  close: () => void;
}) {
  const [id, select] = useState(jobs[0]?.id);
  const job = jobs.find((j) => j.id === id) ?? jobs[0];
  if (!job) return null;
  return (
    <Modal title="Activity and costs" pending={false} close={close} wide>
      <Choice
        title="Activity"
        value={job.id}
        options={jobs.map((j) => ({
          value: j.id,
          label: actions[j.action] + " · " + time(j.createdAt),
        }))}
        choose={select}
      />
      <Activity job={job} />
      <ProviderActivity run={job} tracePath={null} />
    </Modal>
  );
}

export function Status({ value }: { value: string }) {
  return (
    <Badge
      variant={value === "queued" ? "default" : "secondary"}
      className="capitalize"
    >
      {value}
    </Badge>
  );
}
