import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { websiteProfile, type ResearchCandidate } from "@repo/contracts";
import {
  authSchema,
  inventoryService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { contentIdeas } from "../src/content-schema";
import { recordResearchIdeas } from "../src/content-store";
import { day } from "../src/keyword-rules";
import {
  backlogNeeded,
  ideasNeeded,
  normalizeKeyword,
  selectRanked,
} from "../src/research-choices-math";
import {
  type RankedCandidate,
  widerAllowance,
} from "../src/research-engine-policy";
import { researchInput } from "../src/research-input";
import { researchRuns } from "../src/research-schema";
import { replenishment, researchService } from "../src/research-service";
import { required, tenant } from "../src/tenant";
import { profile, url } from "./inventory-fixture";

type Page = {
  name: string;
  description: string;
  canonicalUrl: string;
  headings: string[];
};
async function inputs(folder: string | undefined) {
  if (!folder)
    return [
      {
        name: profile.name,
        description: profile.short,
        canonicalUrl: url,
        headings: [
          "lesson schedules",
          "summer programs",
          "daily conversation",
          "classes for children",
          "group courses",
          "pronunciation",
          "new vocabulary",
          "verbs",
          "student assessments",
          "fluency tips",
          "reading skills",
          "practice writing",
          "travel language",
        ],
      },
    ];
  const files = (await readdir(folder)).filter((file) =>
    file.endsWith(".posts"),
  );
  if (!files.length) throw Error("No captured websites");
  return Promise.all(
    files.map(async (file) => {
      const home: Page = await Bun.file(
        join(folder, file.replace(/\.posts$/, ".json")),
      ).json();
      const pages: Page[] = await Bun.file(join(folder, file)).json();
      return {
        ...home,
        headings: [...home.headings, ...pages.flatMap((page) => page.headings)],
      };
    }),
  );
}

const anchor = Date.parse("2026-01-01T05:30:00Z");
const at = (n: number) => new Date(anchor + n * day);
const browserOwner = process.env.RESEARCH_CYCLE_USER;
const acknowledgements = browserOwner
  ? createInterface({ input: process.stdin })[Symbol.asyncIterator]()
  : undefined;
for (const capture of await inputs(process.env.RESEARCH_CYCLE_INPUTS)) {
  test(
    "43B · Queue depletion, duplicate admissions, empty cycles and recovery · " +
      capture.name,
    async () => {
      const config = readDatabaseConfig(process.env);
      const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
      for (const uri of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
        if (!["localhost", "127.0.0.1"].includes(new URL(uri).hostname))
          throw Error("Cycle tests require isolated local PostgreSQL");
      const api = openDatabase(config);
      const admin = openDatabase({
        DATABASE_URL: DATABASE_URL_UNPOOLED,
        DATABASE_POOL_MAX: 1,
      });
      const fixture = {
        id: randomUUID(),
        name: "Publisher",
        email: randomUUID() + "@example.org",
        emailVerified: true,
        createdAt: new Date(),
      };
      try {
        const owner = browserOwner
          ? required(
              (
                await admin.db
                  .select({
                    id: authSchema.user.id,
                    name: authSchema.user.name,
                    email: authSchema.user.email,
                  })
                  .from(authSchema.user)
                  .where(eq(authSchema.user.id, browserOwner))
              )[0],
            )
          : fixture;
        if (!browserOwner) await api.db.insert(authSchema.user).values(fixture);
        const workspace = workspaceService(api, owner);
        const workspaceId = (await workspace.createWorkspace("Research")).id;
        const projectId = (
          await workspace.createProject(workspaceId, capture.name)
        ).id;
        const scope = { workspaceId, projectId };
        const site = siteService(api, owner, workspaceId, projectId);
        await site.add({ url: capture.canonicalUrl });
        await site.issue({
          method: "dns",
          hostname: new URL(capture.canonicalUrl).hostname,
        });
        await admin.db.execute(
          sql`update verification_challenges set verified_at=now(), checked_at=now() where project_id=${projectId}`,
        );
        const terms = [
          ...new Set(capture.headings.map(normalizeKeyword).filter(Boolean)),
        ];
        expect(terms.length).toBeGreaterThanOrEqual(13);
        await inventoryService(api, owner, scope).edit(
          null,
          websiteProfile.parse({
            ...profile,
            name: capture.name,
            short: capture.description.slice(0, 160),
            categories: [terms[0]!.slice(0, 40)],
          }),
        );
        await researchService(api, owner, scope, undefined).schedule({
          articlesPerWeek: 2,
          policy: "v2",
          enabled: false,
        });
        const db = tenant(api, owner);
        const read = (n: number) =>
          db.scoped(workspaceId, projectId, "read", (tx) =>
            researchInput(tx, scope, owner.id, undefined, at(n)),
          );
        const cycle = async (
          n: number,
          picks: number[],
          dead: string[],
          mode: "live" | "failed" | "shadow",
        ) => {
          const before = await read(n);
          const input = required(before.input);
          const ranked: RankedCandidate[] = picks.map((i, rank) => ({
            keyword: terms[i]!,
            volume: 100 - rank,
            kd: 12,
            cluster: terms[i === 8 ? 2 : i % 2]!,
            fit: 0.95,
            pitch: 0.1,
            evergreen: 0.8,
            rank,
            serp: null,
            worth: 3,
            intent: "informational",
            detectedLanguage: null,
            isAnotherLanguage: null,
          }));
          const limits = {
            young: true,
            open: input.open,
            needed: backlogNeeded(input.stats.total, before.readiness.backlog),
            visibleNeeded: ideasNeeded(
              input.stats.approved,
              input.articlesPerWeek,
            ),
          };
          const selected = selectRanked(ranked, limits);
          const admitted = selected.filter((c) => c.status !== "deferred");
          expect(admitted.length).toBeLessThanOrEqual(limits.needed);
          expect(
            admitted.filter((c) => c.status === "approved").length,
          ).toBeLessThanOrEqual(limits.visibleNeeded);
          const candidates: ResearchCandidate[] = selected.map((r) => ({
            keyword: r.keyword,
            source: "discovery",
            status: r.status,
            reason: r.reason,
            volume: r.volume,
            difficulty: r.kd,
            cluster: r.cluster,
            rank: r.rank + 1,
            impressions: null,
            position: null,
            days: null,
            competition: null,
            shortlist: null,
            worth: r.worth,
            fit: r.fit,
            intent: r.intent,
            evergreen: r.evergreen,
            competitor: r.pitch,
          }));
          const id = randomUUID();
          const result = {
            candidates,
            deadSeeds: dead,
            engine: { ranked },
            passed: ranked.length,
            measured: ranked.length,
            shortlist: [],
            searchRoom: 0,
            searchDays: 0,
          };
          const [run] = await admin.db
            .insert(researchRuns)
            .values({
              ...scope,
              id,
              requesterId: owner.id,
              createdAt: at(n),
              finishedAt: at(n),
              input,
              request: {
                id,
                policy: "v2",
                scheduled: false,
                shadow: mode === "shadow",
                ignoreDead: false,
              },
              status: mode === "failed" ? "failed" : "completed",
              result: sql`${JSON.stringify(result)}::jsonb`,
            })
            .returning();
          if (mode !== "failed")
            await db.scoped(workspaceId, projectId, "write", (tx) =>
              recordResearchIdeas(tx, required(run), candidates),
            );
          const after = await read(n);
          const saved = required(after.input);
          if (mode === "live") {
            const added = after.ideas.filter((idea) => idea.runId === id);
            expect(saved.backoff.recent_added[0]).toBe(added.length);
          } else {
            expect(saved.backoff).toEqual(input.backoff);
          }
          if (acknowledgements && [0, 4, 12, 40].includes(n)) {
            const approved = after.ideas
              .filter((i) => i.status === "approved")
              .map((i) => i.title);
            const reserve = after.ideas
              .filter((i) => i.status === "pending")
              .map((i) => i.title);
            console.log(
              JSON.stringify({
                ...scope,
                name: capture.name,
                day: n,
                approved,
                reserve,
              }),
            );
            expect((await acknowledgements.next()).value).toBe(projectId);
          }
          return after;
        };
        const first = await cycle(0, [0, 1, 2, 3, 4, 5, 6, 7, 8], [], "live");
        expect(first.input?.stats).toMatchObject({ approved: 6, total: 8 });
        expect(
          replenishment(at(4), first.latest, required(first.input)).due,
        ).toBeFalse();
        await admin.db
          .update(contentIdeas)
          .set({ status: "scheduled", startedAt: at(1) })
          .where(
            and(
              eq(contentIdeas.projectId, projectId),
              eq(contentIdeas.keyword, terms[0]!),
            ),
          );
        const drained = await read(4);
        expect(drained.input?.stats).toMatchObject({ approved: 5, total: 7 });
        expect(drained.input?.history.approved).toContain(terms[0]!);
        expect(
          replenishment(at(4), drained.latest, required(drained.input)).due,
        ).toBeTrue();
        const second = await cycle(4, [1, 9, 10], [], "live");
        expect(second.input?.backoff.recent_added).toEqual([2, 8]);
        expect(second.ideas.find((i) => i.keyword === terms[6])?.status).toBe(
          "approved",
        );
        expect(second.ideas.find((i) => i.keyword === terms[9])?.status).toBe(
          "pending",
        );
        await cycle(8, [1], [], "live");
        const empty = await cycle(12, [], [terms[3]!], "live");
        expect(empty.input?.backoff.recent_added).toEqual([0, 0]);
        expect(widerAllowance(required(empty.input).backoff, at(16))).toBe(0);
        expect(widerAllowance(required(empty.input).backoff, at(19))).toBe(6);
        const preview = await cycle(14, [11], [], "shadow");
        const outage = await cycle(15, [12], [], "failed");
        for (const state of [preview, outage]) {
          expect(state.latest).toEqual(at(12));
          expect(state.input?.backoff).toEqual(empty.input?.backoff);
          expect(state.ideas).toHaveLength(10);
        }
        expect(
          replenishment(at(39), outage.latest, required(outage.input)).due,
        ).toBeFalse();
        expect(
          replenishment(at(40), outage.latest, required(outage.input)).due,
        ).toBeTrue();
        const recovery = await cycle(40, [11, 12], [], "live");
        expect(recovery.input?.backoff).toEqual({
          recent_added: [2, 0],
          research_backoff_until: null,
        });
        expect((await read(42)).input?.dead).toEqual([terms[3]!]);
        expect((await read(43)).input?.dead).toEqual([]);
      } finally {
        if (!browserOwner)
          await admin.db
            .delete(authSchema.user)
            .where(eq(authSchema.user.id, fixture.id));
        await Promise.all([api.close(), admin.close()]);
      }
    },
  );
}
