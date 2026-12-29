import { randomUUID } from "node:crypto";
import { readMigrationConfig } from "@repo/config";
import { resourceId } from "@repo/contracts";
import { eq } from "drizzle-orm";
import { openDatabase } from "../src";
import { inventories } from "../src/inventory-schema";
import { matches } from "../src/provider-targets";
import { articleRuns, contentIdeas, siteProfiles } from "../src/schema";
import { editorial, preferences } from "../src/setup-rules";
import { required } from "../src/tenant";
import { inventory } from "./inventory-fixture";

const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
if (
  !["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL_UNPOOLED).hostname)
)
  throw new Error("Article fixtures require local PostgreSQL");
const scope = {
  workspaceId: resourceId.parse(process.argv[2]),
  projectId: resourceId.parse(process.argv[3]),
};
const db = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
try {
  const result = await db.db.transaction(async (tx) => {
    const [site] = await tx
      .select()
      .from(siteProfiles)
      .where(matches(scope, siteProfiles));
    if (site?.url !== "https://reports.invalid/")
      throw new Error("Expected the local reports site");
    const runs = await tx
      .select()
      .from(articleRuns)
      .where(matches(scope, articleRuns));
    const live = required(
      runs.find((r) => r.context.publication?.live?.status === "live"),
    );
    const url = required(live.context.publication?.live?.url);
    const review = required(runs.find((r) => r.editorial?.state === "blocked"));
    const history = required(review.editorial);
    history.state = "ready";
    required(history.revisions.at(-1)).report = required(
      live.editorial?.revisions.at(-1)?.report,
    );
    await tx
      .update(articleRuns)
      .set({ editorial: history })
      .where(eq(articleRuns.id, review.id));
    await tx
      .update(contentIdeas)
      .set({ volume: 320, difficulty: 0 })
      .where(eq(contentIdeas.id, live.ideaId));
    await tx
      .update(siteProfiles)
      .set({
        setup: {
          ...site.setup,
          editorial: editorial({
            ...preferences(site, null, null),
            review: true,
          }),
        },
      })
      .where(matches(scope, siteProfiles));
    const now = Date.now();
    const ideas = Array.from({ length: 102 }, (_, i) => {
      const keyword =
        i === 0
          ? "cash flow forecast"
          : "payment policy " + String(i).padStart(3, "0");
      return {
        ...scope,
        id: randomUUID(),
        site: site.url,
        keyword,
        title: keyword,
        source: "owner" as const,
        status: i === 0 ? ("scheduled" as const) : ("parked" as const),
        startedAt: new Date(now - i * 60000),
      };
    });
    await tx.insert(contentIdeas).values(ideas);
    await tx.insert(articleRuns).values(
      ideas.map((idea, i) => {
        const id = randomUUID();
        return {
          ...scope,
          id,
          ideaId: idea.id,
          requesterId: review.requesterId,
          context: review.context,
          input: { ...review.input, runId: id, keyword: idea.keyword },
          status: i === 0 ? ("running" as const) : ("parked" as const),
          stage: "research" as const,
          step: "Search results",
          memo: {},
          nextAt: i === 0 ? new Date(now + 600000) : null,
          createdAt: idea.startedAt,
          updatedAt: idea.startedAt,
        };
      }),
    );
    const snapshot = inventory();
    const home = {
      ...required(snapshot.pages[0]),
      url: site.url,
      canonical: site.url,
      title: "Accounting home",
    };
    const previous = new URL("/guides/payroll", site.url).href;
    const article = (url: string, title: string) => ({
      ...home,
      url,
      canonical: url,
      title,
      purpose: "article" as const,
      published: new Date(now - 86400000).toISOString(),
    });
    snapshot.url = site.url;
    snapshot.home = home;
    snapshot.pages = [
      home,
      article(previous, "Payroll handbook"),
      article(previous + "?source=nav", "Second payroll link"),
      article(url + "/?source=nav", "Live duplicate"),
    ];
    snapshot.digest.totalPages = snapshot.pages.length;
    await tx.insert(inventories).values({
      ...scope,
      url: site.url,
      exclusions: site.exclusions,
      status: "completed",
      finishedAt: new Date(),
      snapshot,
      nextAt: null,
    });
    return { url, previous };
  });
  console.log(JSON.stringify(result));
} finally {
  await db.close();
}
