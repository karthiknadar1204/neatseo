import { visibilityQuery, type VisibilityData } from "@repo/contracts";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "../app-shell";
import { request } from "../dashboard/api";
import { portfolio } from "../dashboard/paths";
import { dashboardContext } from "../insights";
import type { Query } from "../routes";
import { Visibility } from "./visibility";

export const metadata = {
  title: "AI visibility | Neatseo",
  robots: { index: false },
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const params = await searchParams;
  const strings: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) notFound();
    if (value !== undefined) strings[key] = value;
  }
  const { days, market, track, kind, target } = strings;
  const parsed = visibilityQuery.safeParse({
    days,
    sources:
      strings.tab?.toLowerCase() === "citations"
        ? (strings.sources ?? "selected")
        : undefined,
    market,
    track,
    kind,
    target,
  });
  if (!parsed.success) notFound();
  const { user, workspace, selected, path, choices, available } =
    await dashboardContext(strings);
  const base = portfolio(workspace.id) + "&project=" + selected.id;
  const filters = new URLSearchParams();
  for (const [key, value] of Object.entries(parsed.data))
    if (value) filters.set(key, value);
  const response = await request(path + "/reports/visibility?" + filters);
  if (!response) redirect("/");
  if (!response.ok) throw new Error("Could not load visibility measurements.");
  const data: VisibilityData = await response.json();
  return (
    <AppShell
      user={user}
      workspace={workspace}
      project={selected}
      choices={choices}
      workspaces={available}
      view="ai-visibility"
    >
      <Visibility
        key={selected.id}
        base={base}
        path={path}
        role={workspace.role}
        scheduled={selected.scheduled}
        data={data}
        query={parsed.data}
        tab={strings.tab}
      />
    </AppShell>
  );
}
