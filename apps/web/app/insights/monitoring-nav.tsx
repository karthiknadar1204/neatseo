import { reportQuery } from "@repo/contracts";
import { SectionNav } from "../dashboard/section-nav";

const visibility = [
  ["visibility", "Visibility"],
  ["checks", "Checks"],
  ["reports", "Reports"],
] as const;
const prompts = [
  ["prompts", "Prompts"],
  ["library", "Question library"],
] as const;
type Current = (typeof visibility | typeof prompts)[number][0];

export function MonitoringNav({
  base,
  current,
}: {
  base: string;
  current: Current;
}) {
  const source = new URLSearchParams(base.slice(base.indexOf("?") + 1));
  const filters = new URLSearchParams();
  for (const key of [
    "workspace",
    "project",
    ...Object.keys(reportQuery.shape),
    "snapshotId",
  ]) {
    const value = source.get(key);
    if (value) filters.set(key, value);
  }
  const questions = current === "prompts" || current === "library";
  const links = questions ? prompts : visibility;
  return (
    <SectionNav
      label={questions ? "Prompts sections" : "Visibility sections"}
      links={links.map(([key, label]) => ({
        label,
        active: key === current,
        href:
          key === "visibility" || key === "prompts"
            ? "/" + key + "?" + filters
            : "/dashboard?" + filters + "&view=" + key,
      }))}
    />
  );
}
