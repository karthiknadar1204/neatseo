import type {
  BusinessContext,
  ContextCommand,
  ContextFact,
  ContextFactState,
  ContextKind,
  ContextOrigin,
} from "@repo/contracts";
import {
  ArrowUpRight,
  BookOpen,
  CircleCheck,
  FileText,
  Globe,
  Hash,
  MessageSquare,
  NotebookText,
  UserRound,
} from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";

export const providerNames = {
  website: "Website",
  owner: "Owner",
  example: "Article sample",
  slack: "Slack",
  notion: "Notion",
  "google-docs": "Google Docs",
} satisfies Record<ContextOrigin, string>;

export const kindNames = {
  fact: "Fact",
  proof: "Customer evidence",
  guidance: "Writing guidance",
  example: "Style example",
  feedback: "Feedback",
} satisfies Record<ContextKind, string>;

export const stateNames = {
  suggested: "Suggested",
  scheduled: "Scheduled",
  disputed: "Disputed",
  requested: "Review requested",
  superseded: "Superseded",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  provided: "Provided",
  feedback: "Feedback",
} satisfies Record<ContextFactState, string>;

export function isFeedback(entry: ContextFact) {
  return entry.kind === "feedback" || entry.status === "feedback";
}

export { needsContextReview as needsReview } from "@repo/contracts";

export function FactBadge({ status }: { status: ContextFactState }) {
  if (status === "feedback") {
    return (
      <Badge variant="secondary" className="bg-chart-3/10 text-chart-3">
        <MessageSquare />
        {stateNames[status]}
      </Badge>
    );
  }
  return (
    <Badge
      variant="secondary"
      className={
        status === "approved"
          ? "bg-primary/10 text-primary"
          : status === "suggested" ||
              status === "disputed" ||
              status === "requested"
            ? "bg-chart-4/10 text-chart-4"
            : "text-muted-foreground"
      }
    >
      {status === "approved" && <CircleCheck />}
      {stateNames[status]}
    </Badge>
  );
}

export function OriginIcon({ provider }: { provider: ContextOrigin }) {
  const Icon = {
    website: Globe,
    owner: UserRound,
    example: BookOpen,
    slack: Hash,
    notion: NotebookText,
    "google-docs": FileText,
  }[provider];
  return <Icon aria-hidden className="size-4 shrink-0" />;
}

export function OriginLink({
  url,
  children,
}: {
  url: string | null;
  children: ReactNode;
}) {
  if (!url || !/^https?:\/\//i.test(url)) return <span>{children}</span>;
  return (
    <a
      className="hover:text-primary hover:underline underline-offset-4"
      target="_blank"
      rel="noopener noreferrer"
      href={url}
    >
      {children} <ArrowUpRight className="inline size-3.5" />
    </a>
  );
}

export function stamp(value: string | null) {
  if (!value) return "Never";
  return new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function Empty({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed px-4 py-10 text-center">
      <h3>{title}</h3>
      <div className="mx-auto mt-1 grid max-w-md justify-items-center gap-3 leading-relaxed text-muted-foreground">
        {children}
      </div>
    </div>
  );
}

export type ContextActions = {
  path: string;
  pending: boolean;
  error: string;
  clear: () => void;
  submit: (command: ContextCommand, done?: () => void) => void;
};
export type ContextView = {
  data: BusinessContext;
  base: string;
};

type ViewKey =
  | "tab"
  | "q"
  | "status"
  | "source"
  | "location"
  | "product"
  | "market"
  | "kind"
  | "fact"
  | "trace"
  | "from"
  | "to"
  | "eventSource"
  | "eventStatus"
  | "eventFact"
  | "eventDocument"
  | "compare"
  | "connect"
  | "cancelled"
  | "connectionFailed";
export function navigate(
  params: Partial<Record<ViewKey, string>>,
  mode: "push" | "replace",
) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href === location.href) return;
  if (mode === "replace") window.history.replaceState(null, "", url);
  else
    window.history.pushState(
      params.fact
        ? { proof: params.fact }
        : params.trace
          ? { trace: params.trace }
          : null,
      "",
      url,
    );
}

export function openProof(id: string) {
  navigate({ fact: id, trace: "" }, "push");
}

export function showTab(tab: string) {
  navigate(
    {
      tab,
      fact: "",
      compare: "",
      trace: "",
      location: "",
      connect: "",
      cancelled: "",
      connectionFailed: "",
    },
    "push",
  );
}

export function showComparison(id: string) {
  navigate(
    { tab: "review", compare: id, fact: "", trace: "" },
    new URL(location.href).searchParams.has("fact") ? "replace" : "push",
  );
}
