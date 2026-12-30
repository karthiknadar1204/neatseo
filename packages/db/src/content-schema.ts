import type {
  WriterSettings,
  BusinessPriority,
  ContentItem,
  ContentStatus,
  PageFormat,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  uuid,
  timestamp,
  integer,
  doublePrecision,
  foreignKey,
  index,
  uniqueIndex,
  check,
  jsonb,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";
import { siteProfiles } from "./site-schema";
import { researchRuns } from "./research-schema";

export type ContentSettings = {
  writer?: WriterSettings;
  writerDispatch?: string;
  picture?: { owner: string; version: string; sealed: string };
  site: string;
  owner: string;
  authorization: string;
  enabled: boolean;
  enabledAt?: string;
  improvements?: boolean;
  quietDays: number[];
  pause: { rule: string; at: string; reason: string } | null;
  resumedAt: string | null;
  alerts: Record<string, string>;
  earliest: string | null;
  message: string | null;
  check: {
    id: string;
    manual: boolean;
    refused: number;
    writeNow?: true;
    page?: {
      ideaId: string;
      format?: PageFormat;
      direction?: import("@repo/contracts").WritingDirection;
    };
  } | null;
};
export type Verification = {
  format?: PageFormat;
  priority?: BusinessPriority;
  reviewRequired?: boolean;
  target?: string;
  visibilityChecks?: string[];
  citation?: import("@repo/contracts").CitationBrief;
  citationOriginal?: { title: string; description: string; body: string };
  trend?: {
    subject: string;
    whyNow: string;
    evidence: import("@repo/contracts").DiscoveryEvidence[];
    seed: import("@repo/contracts").TrendTopic["seed"];
    links: string[];
  };
  improvement?: import("@repo/contracts").Improvement;
  automatic?: boolean;
  selectionReason?: string;
  owner: string;
  authorization: string | null;
  request: string;
  overview?: string;
  difficulty?: string;
};
const at = (key: string) => timestamp(key, { withTimezone: true });
export const contentIdeas = pgTable(
  "content_ideas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    site: text("site").notNull(),
    runId: uuid("run_id").references(() => researchRuns.id),
    keyword: text("keyword").notNull(),
    title: text("title").notNull(),
    source: text("source").$type<ContentItem["source"]>().notNull(),
    status: text("status").$type<ContentStatus>().notNull(),
    reason: text("reason"),
    rationale: text("rationale"),
    volume: integer("volume"),
    difficulty: doublePrecision("difficulty"),
    fit: doublePrecision("fit"),
    intent: text("intent"),
    cluster: text("cluster"),
    rank: integer("rank"),
    position: integer("position"),
    verification: jsonb("verification").$type<Verification>(),
    createdAt: at("created_at").notNull().defaultNow(),
    changedAt: at("changed_at").notNull().defaultNow(),
    startedAt: at("started_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("content_inventory").on(
      t.workspaceId,
      t.projectId,
      t.site,
      t.status,
      t.createdAt,
    ),
    uniqueIndex("content_topic")
      .on(t.workspaceId, t.projectId, t.site, t.keyword)
      .where(sql`status not in ('rejected','failed','published')`),
    uniqueIndex("content_slot")
      .on(t.workspaceId, t.projectId, t.site)
      .where(sql`status='scheduled'`),
    check(
      "content_source",
      sql`source in ('owner','agent','search','discovery')`,
    ),
    check(
      "content_status",
      sql`status in ('checking','failed','approved','pending','scheduled','parked','rejected','review','published') and (status<>'scheduled' or started_at is not null)`,
    ),
  ],
).enableRLS();
export type Idea = typeof contentIdeas.$inferSelect;

export const researchNotes = pgTable(
  "research_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    site: text("site").notNull(),
    ideaId: uuid("idea_id").references(() => contentIdeas.id, {
      onDelete: "cascade",
    }),
    notes: jsonb("notes").$type<Record<string, unknown>>().notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
    }).onDelete("cascade"),
    uniqueIndex("research_note_idea").on(t.workspaceId, t.projectId, t.ideaId),
    index("research_note_recent")
      .on(t.workspaceId, t.projectId, t.createdAt)
      .where(sql`idea_id is null`),
    check("research_note_object", sql`jsonb_typeof(notes)='object'`),
  ],
).enableRLS();
