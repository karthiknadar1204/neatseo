import type {
  ContextFactState,
  ContextOrigin,
  ContextPassage,
  ContextStatus,
  ContextNotionState,
  ContextSource,
  ContextAnalysis,
  ContextDetail,
  ModelRoute,
} from "@repo/contracts";
import { getTableColumns, sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  vector,
  foreignKey,
  index,
  unique,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { siteProfiles } from "./site-schema";

const scope = () => ({
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const time = (name: string) => timestamp(name, { withTimezone: true });
export const contextSources = pgTable(
  "context_sources",
  {
    ...scope(),
    provider: text("provider").$type<ContextOrigin>().notNull(),
    ownerId: text("owner_id").notNull(),
    accountId: text("account_id").notNull(),
    account: text("account"),
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
    url: text("url"),
    sealed: text("sealed"),
    status: text("status").$type<ContextStatus>().notNull(),
    attemptedAt: time("attempted_at"),
    succeededAt: time("succeeded_at"),
    nextAt: time("next_at"),
    error: text("error"),
    cursor: text("cursor"),
    sync: jsonb("sync").$type<{
      descendants?: boolean;
      comments?: boolean;
      discussions?: boolean;
      commentsSince?: string;
      notionCommentTargets?: string[];
      pollAt?: string;
      notion?: ContextNotionState;
      reconciledAt?: string;
      lastRead?: ContextSource["lastRead"];
      forceFull?: boolean;
      drive?: boolean;
      eventIds?: string[];
      issues?: string[];
      withhold?: boolean;
      retryUntil?: number;
      receipts?: string[];
      ai?: ModelRoute;
      analysis?: ContextAnalysis;
      analysisRetry?: boolean;
      requests?: number;
      checkpoint?: string;
      statement?: { reason: string; comparedId?: string };
      operations?: string[];
    }>(),
    generation: integer("generation").notNull(),
    failures: integer("failures").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
      name: "context_source_project_fk",
    }).onDelete("cascade"),
    unique("context_scope_id").on(t.workspaceId, t.projectId, t.id),
    unique("context_location").on(
      t.workspaceId,
      t.projectId,
      t.provider,
      t.accountId,
      t.externalId,
    ),
    index("context_due")
      .on(t.nextAt)
      .where(sql`${t.nextAt} is not null`),
    check(
      "context_provider",
      sql`${t.provider} in ('owner','website','example','notion','google-docs') or (${t.provider} = 'slack' and ${t.status} = 'paused' and ${t.nextAt} is null and (${t.sync}->>'withhold') is not distinct from 'true')`,
    ),
    check(
      "context_status",
      sql`${t.status} in ('syncing','current','paused','partial','retry','reconnect')`,
    ),
  ],
).enableRLS();

export const contextDocuments = pgTable(
  "context_documents",
  {
    ...scope(),
    sourceId: uuid("source_id").notNull(),
    hash: text("hash").notNull(),
    title: text("title").notNull(),
    url: text("url"),
    author: text("author"),
    modifiedAt: time("modified_at"),
    importedAt: time("imported_at").notNull(),
    retiredAt: time("retired_at"),
    passages: jsonb("passages").$type<ContextPassage[]>().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.sourceId],
      foreignColumns: [
        contextSources.workspaceId,
        contextSources.projectId,
        contextSources.id,
      ],
      name: "context_document_source_fk",
    }).onDelete("cascade"),
    uniqueIndex("context_current_document")
      .on(t.sourceId)
      .where(sql`${t.retiredAt} is null`),
    index("context_document_versions").on(
      t.workspaceId,
      t.projectId,
      t.sourceId,
    ),
  ],
).enableRLS();

export type Proof = { documentId: string; index: number };
export type ContextUse = Proof & {
  articleId: string;
  revision: number;
  section: string;
};
export const contextVectorDimensions = 384;
export const contextFacts = pgTable(
  "context_facts",
  {
    ...scope(),
    key: text("key").notNull(),
    previous: uuid("previous"),
    status: text("status").$type<ContextFactState>().notNull(),
    detail: jsonb("detail").$type<ContextDetail>(),
    embedding: vector("embedding", { dimensions: contextVectorDimensions }),
    embeddingKey: text("embedding_key"),
    proofs: jsonb("proofs").$type<Proof[]>().notNull(),
    uses: jsonb("uses").$type<ContextUse[]>().notNull(),
    createdAt: time("created_at").notNull(),
    retiredAt: time("retired_at"),
    reviewerId: text("reviewer_id"),
    reviewer: text("reviewer"),
    decidedAt: time("decided_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
      name: "context_fact_project_fk",
    }).onDelete("cascade"),
    uniqueIndex("context_current_fact")
      .on(t.workspaceId, t.projectId, t.key)
      .where(sql`${t.retiredAt} is null`),
    index("context_fact_versions").on(t.workspaceId, t.projectId, t.createdAt),
  ],
).enableRLS();
export type SourceRow = typeof contextSources.$inferSelect;
export type DocumentRow = typeof contextDocuments.$inferSelect;
const {
  embedding: _embedding,
  embeddingKey: _embeddingKey,
  ...factFields
} = getTableColumns(contextFacts);
export { factFields };
export type FactRow = Omit<
  typeof contextFacts.$inferSelect,
  "embedding" | "embeddingKey"
>;
