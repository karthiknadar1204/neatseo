import { can, type Workspace } from "@repo/contracts";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { articleHref, projectHref } from "../routes";

type Issue = {
  articleId?: string | null;
  kind: string;
};

export function category(kind: string) {
  switch (kind) {
    case "content-provider":
      return "Provider access";
    case "grant":
    case "failure":
      return "Google connections";
    case "content-search":
    case "content-milestone":
      return "Search performance";
    default:
      return "Content & publishing";
  }
}

function action(
  base: string,
  { kind, articleId }: Issue,
  role: Workspace["role"],
) {
  if (kind === "content-search" || kind === "content-milestone")
    return {
      href: projectHref(base, "/analytics"),
      label: "View search performance",
    };
  if (kind === "failure" || kind === "grant" || kind === "content-provider") {
    if (!can(role, "connections.manage")) return null;
    return kind === "content-provider"
      ? {
          href: projectHref(base, "/settings/connections"),
          label: "Check provider keys",
        }
      : {
          href: projectHref(base, "/settings/google"),
          label: "Check Google access",
        };
  }
  if (articleId) {
    if (role !== "owner") return null;
    const link = (tab: string, label: string) => ({
      href: articleHref(base, articleId, tab),
      label,
    });
    switch (kind) {
      case "content-review":
        return link("review", "Review draft");
      case "content-build":
        return link("preview", "Inspect build");
      case "content-publication":
      case "content-verification":
      case "publication":
        return link("preview", "View publication");
      default:
        return link("activity", "View article activity");
    }
  }
  if (kind === "content-research")
    return {
      href: projectHref(base, "/queue", { section: "research" }),
      label: "Inspect research",
    };
  return { href: projectHref(base, "/queue"), label: "View queue" };
}

export function Recovery({
  base,
  issue,
  role,
  resolved,
}: {
  base: string;
  issue: Issue;
  role: Workspace["role"];
  resolved: boolean;
}) {
  const target = action(base, issue, role);
  if (!target)
    return resolved ? null : (
      <span className="text-xs text-muted-foreground">
        Ask the workspace owner to check this issue.
      </span>
    );
  return (
    <Link
      prefetch={false}
      href={target.href}
      className="inline-flex w-fit items-center gap-1 rounded-sm text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {target.label} <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  );
}
