import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import {
  searchCitations,
  investigationPlan,
  normalizeKeywords,
  keywordQuote,
  keywordTrackLimit,
  keywordLocations,
  type KeywordInput,
  type KeywordQuote,
  type KeywordRequest,
  type ReportedKeyword,
  type KeywordDashboard,
  type CurrentUser,
} from "@repo/contracts";
import {
  keywordMarkets as markets,
  keywordTasks as tasks,
  type KeywordTask,
  type KeywordMarket,
} from "./keyword-schema";
import {
  canonical,
  day,
  defaultMarket,
  estimate,
  invalid,
  fingerprint,
  receipt,
  measurements,
  trackedRanks,
  validateMarket,
  cacheMatch,
  type Market,
} from "./keyword-rules";
import {
  marketFor,
  siteForKeywords,
  keywordAccount,
  available,
  querySeeds,
  collision,
  inMarket,
  checkBalance,
  assertBalance,
  invalidateBalance,
  type KeywordProvider,
  type Account,
} from "./keyword-store";
import { siteProfiles } from "./site-schema";
import { researchNotes } from "./content-schema";
import { nextRankCheck } from "./keyword-rules";
import { matches, type ProviderScope } from "./provider-targets";
import { spendingAccess } from "./provider-access";
import { required, WorkspaceError, type Tx } from "./tenant";
import type { Database } from "./index";

function requireAccount(account: Account | null): asserts account is Account {
  if (!account) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
}
function host(value: string) {
  const url = URL.parse(value.includes("://") ? value : "https://" + value);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    !url.hostname.includes(".") ||
    url.port ||
    url.username ||
    url.password
  )
    invalid();
  return url.hostname.replace(/^www\./, "");
}
export function addTerms(
  previous: KeywordMarket["tracked"],
  keywords: string[],
  date: Date,
) {
  const saved = new Map(previous.map((term) => [term.keyword, term]));
  for (const keyword of normalizeKeywords(keywords))
    if (!saved.has(keyword))
      saved.set(keyword, {
        keyword,
        id: randomUUID(),
        createdAt: date.toISOString(),
      });
  return [...saved.values()];
}
export function keywordService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
  provider: KeywordProvider,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const write = <T>(fn: (tx: Tx) => Promise<T>) => access("spend.write", fn);
  const account = (tx: Tx) => keywordAccount(tx, scope, vault);
  const owned = (id: string) => and(matches(scope, tasks), eq(tasks.id, id));
  async function projectMarket() {
    return access("reports.read", async (tx) => {
      const site = await siteForKeywords(tx, scope);
      return defaultMarket(site?.market ?? "", site?.language ?? "");
    });
  }
  async function report(
    selected: Market | null,
    credentials: boolean,
  ): Promise<KeywordDashboard> {
    const data = await access("reports.read", async (tx, role) => {
      const site = await siteForKeywords(tx, scope);
      const market = selected
        ? validateMarket(selected)
        : defaultMarket(site?.market ?? "", site?.language ?? "");
      const settings = await marketFor(tx, scope, market);
      const canManage = credentials && role === "owner";
      const credential = canManage ? await account(tx) : null;
      const rows = site
        ? await tx
            .select()
            .from(tasks)
            .where(inMarket(scope, market, site.domain))
            .orderBy(desc(tasks.createdAt))
        : [];
      const queries = site
        ? await querySeeds(tx, scope, settings?.research?.blockedTopics ?? [])
        : [];
      const [cost] = await tx
        .select({
          total: sql<string>`sum((${tasks.response}->>'costMicros')::bigint)`,
        })
        .from(tasks)
        .where(matches(scope, tasks));
      return {
        site,
        market,
        settings,
        canManage,
        credential,
        rows,
        queries,
        projectCostMicros: Number(cost?.total ?? 0),
      };
    });
    const { site, market, settings, canManage, credential, rows, queries } =
      data;
    const history = rows.flatMap((r) =>
      r.status === "complete" && r.response?.strength
        ? [{ ...r.response.strength, checkedAt: r.settledAt!.toISOString() }]
        : [],
    );
    const competitors = settings?.competitors ?? [];
    const scheduled =
      !!settings?.enabled &&
      (!canManage ||
        (credential?.id === settings.connectionId &&
          credential.version === settings.version));
    return {
      ...market,
      domain: site?.domain ?? null,
      canManage,
      ...(await available(provider, site, credential, false)),
      schedule: {
        enabled: scheduled,
        paused: !!site?.paused,
        competitors,
        cadence:
          site?.rankCadence?.[market.country + ":" + market.language] ??
          (settings?.enabled ? "daily" : "weekly"),
      },
      queries,
      tracked: trackedRanks(
        settings?.tracked ?? [],
        rows,
        competitors,
        new Date(),
      ),
      metrics: measurements(rows),
      strength: history,
      firstReferringAt:
        history.filter((s) => s.referringDomains > 0).at(-1)?.checkedAt ?? null,
      receipts: rows.map(receipt),
      projectCostMicros: data.projectCostMicros,
      costMicros: rows.reduce((n, r) => n + (r.response?.costMicros ?? 0), 0),
    };
  }
  async function track(
    input: Market & {
      tracked: boolean;
      keywords: string[];
      reported?: Map<string, Omit<ReportedKeyword, "source" | "recordedAt">>;
    },
  ) {
    const market = validateMarket(input),
      keywords = normalizeKeywords(input.keywords);
    if (!keywords.length || keywords.length > keywordTrackLimit) invalid();
    return write(async (tx) => {
      const prior = await marketFor(tx, scope, market);
      const tracked = input.tracked
        ? addTerms(prior?.tracked ?? [], keywords, new Date())
        : (prior?.tracked ?? []).filter(
            (item) => !keywords.includes(item.keyword),
          );
      for (const term of tracked) {
        if (input.tracked && keywords.includes(term.keyword))
          term.publication = false;
        const info = input.reported?.get(term.keyword);
        if (info)
          term.reported = {
            ...term.reported,
            ...info,
            source: "agent",
            recordedAt: new Date().toISOString(),
          };
      }
      await tx
        .insert(markets)
        .values({ ...scope, ...market, tracked })
        .onConflictDoUpdate({
          target: [
            markets.workspaceId,
            markets.projectId,
            markets.country,
            markets.language,
          ],
          set: { tracked },
        });
    });
  }
  async function schedule(input: Market & RankSchedule) {
    const market = validateMarket(input);
    return write((tx) =>
      saveRankSchedule(tx, scope, actor.id, vault, market, input),
    );
  }
  async function prepare(tx: Tx, raw: KeywordRequest) {
    const request = canonical(raw);
    const site = await siteForKeywords(tx, scope);
    if (!site?.verified) throw new WorkspaceError(409, "SITE_UNVERIFIED");
    const key = await account(tx);
    requireAccount(key);
    const { fresh, keywords, ...rest } = request;
    const rank = request.operation === "rank";
    const selected = rank ? await marketFor(tx, scope, request) : null;
    if (
      rank &&
      !keywords.every((k) => selected?.tracked.some((t) => t.keyword === k))
    )
      invalid();
    const inputs: KeywordInput[] = (
      rank ? keywords.map((k) => [k]) : [keywords]
    ).map((terms) => ({
      ...rest,
      keywords: terms,
      domain: site.domain,
      tag: randomUUID(),
      sweep: rank && request.depth === 100,
    }));
    for (const input of inputs) {
      try {
        provider.keywordPlan(input);
      } catch {
        invalid();
      }
    }
    return { key, request, inputs, fresh };
  }
  async function investigation(tx: Tx, id: string) {
    const [record] = await tx
      .select({ value: researchNotes.notes })
      .from(researchNotes)
      .innerJoin(
        siteProfiles,
        and(
          matches(scope, siteProfiles),
          eq(siteProfiles.url, researchNotes.site),
        ),
      )
      .where(and(matches(scope, researchNotes), eq(researchNotes.id, id)));
    const plan = investigationPlan.safeParse(required(record).value);
    if (!plan.success || plan.data.projectId !== scope.projectId)
      throw new WorkspaceError(409, "RESEARCH_PLAN_CHANGED");
    const receipts = await tx
      .select({
        id: tasks.id,
        operation: sql<string>`${tasks.input}->>'operation'`,
        keyword: sql<string>`${tasks.input}#>>'{keywords,0}'`,
        status: tasks.status,
        reserved: sql<number>`(${tasks.input}->>'maxCostMicros')::integer`,
        charged: sql<
          number | null
        >`(${tasks.response}->>'costMicros')::integer`,
      })
      .from(tasks)
      .where(and(matches(scope, tasks), sql`${tasks.input}->>'planId' = ${id}`))
      .orderBy(tasks.createdAt, tasks.id);
    const limitMicros = plan.data.costMicros ?? 0;
    const usedMicros = receipts.reduce(
      (total, r) =>
        total +
        (r.status === "complete" || r.status === "failed"
          ? (r.charged ?? r.reserved)
          : Math.max(r.reserved, r.charged ?? 0)),
      0,
    );
    return {
      plan: plan.data,
      usage: {
        limitMicros,
        usedMicros,
        remainingMicros: Math.max(0, limitMicros - usedMicros),
        receipts,
      },
    };
  }
  async function purchasePlan(
    tx: Tx,
    request: KeywordRequest,
    planId?: string,
  ) {
    const bound = planId ? await investigation(tx, planId) : undefined;
    const plan = {
      ...(await prepare(tx, request)),
      remainingMicros: bound?.usage.remainingMicros,
    };
    const first = plan.inputs[0]!;
    const reused: string[] = [];
    const domain = first.domain;
    if (bound) {
      const { plan: saved, usage } = bound;
      const seeds = normalizeKeywords(
        saved.seeds.length ? saved.seeds : [saved.topic],
      );
      const keyword = first.keywords[0];
      if (
        saved.savedOnly ||
        !saved.sources.includes("dataforseo") ||
        saved.stopAfter === "plan" ||
        saved.locality ||
        saved.from ||
        saved.to ||
        saved.device !== "all" ||
        saved.country !== first.country ||
        saved.language !== first.language ||
        !keyword ||
        !seeds.includes(keyword) ||
        seeds.length > saved.queryLimit ||
        (first.operation === "suggestions"
          ? first.limit !== saved.limit || plan.fresh
          : first.operation !== "live" ||
            first.depth !==
              (saved.depth <= 10 ? 10 : saved.depth <= 30 ? 30 : 100))
      )
        throw new WorkspaceError(409, "RESEARCH_PLAN_CHANGED");
      const prior = usage.receipts.find(
        (r) => r.keyword === keyword && r.operation === first.operation,
      );
      if (prior) return { ...plan, domain, inputs: [], reused: [prior.id] };
    }
    if (!bound && (plan.fresh || ["rank", "live"].includes(first.operation)))
      return { ...plan, domain, reused };
    const now = new Date();
    const operations =
      first.operation === "difficulty"
        ? ["difficulty"]
        : ["volume", "overview"].includes(first.operation)
          ? ["volume", "overview"]
          : null;
    const rows = await tx
      .select()
      .from(tasks)
      .where(
        and(
          inMarket(scope, first, domain),
          eq(tasks.status, "complete"),
          operations
            ? and(
                inArray(sql`input->>'operation'`, operations),
                sql`(input->'keywords') ?| ${sql.param(first.keywords)}::text[]`,
              )
            : eq(tasks.fingerprint, fingerprint(first)),
          gte(
            tasks.settledAt,
            new Date(+now - (first.operation === "live" ? day : 30 * day)),
          ),
          bound?.plan.freshSince
            ? gte(tasks.createdAt, new Date(bound.plan.freshSince))
            : undefined,
        ),
      )
      .orderBy(desc(tasks.settledAt), tasks.id);
    const missing = new Set(first.keywords);
    for (const row of rows) {
      if (!operations) {
        if (
          first.operation === "live"
            ? row.input.depth < first.depth || !row.response
            : !cacheMatch(row, first, now)
        )
          continue;
        reused.push(row.id);
        return { ...plan, domain, reused, inputs: [] };
      }
      if (!row.response || !row.settledAt || +now - +row.settledAt >= 30 * day)
        continue;
      const before = missing.size;
      for (const term of row.input.keywords) missing.delete(term);
      if (missing.size !== before) reused.push(row.id);
      if (!missing.size) break;
    }
    if (!reused.length) return { ...plan, domain, reused };
    const inputs = missing.size ? [{ ...first, keywords: [...missing] }] : [];
    return { ...plan, domain, reused, inputs };
  }
  function sign(quote: KeywordQuote, key: Account, domain: string) {
    const body = keywordQuote.parse({ ...quote, signature: "" });
    return createHmac("sha256", Buffer.from(vault!, "base64"))
      .update(
        JSON.stringify([
          "keyword-quote",
          scope.workspaceId,
          scope.projectId,
          actor.id,
          domain,
          key.id,
          key.version,
          body,
        ]),
      )
      .digest("base64url");
  }
  async function quote(raw: KeywordRequest, planId?: string) {
    const { key, request, inputs, domain, reused } = await access(
      "spend.read",
      async (tx) => {
        const plan = await purchasePlan(tx, raw, planId);
        if (plan.inputs.length)
          await collision(tx, scope, plan.inputs.map(fingerprint));
        return plan;
      },
    );
    const pricing = !inputs.length
      ? null
      : await checkBalance(provider, key, false);
    const costMicros = pricing
      ? inputs.reduce((n, input) => n + estimate(input, pricing.rates), 0)
      : 0;
    if (pricing) assertBalance(pricing.balance, key.prior, costMicros);
    const payload = {
      id: randomUUID(),
      ...(planId && { planId }),
      receiptIds: [...inputs.map((i) => i.tag), ...reused],
      request,
      cached: !inputs.length,
      count: inputs.length,
      costMicros,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      signature: "",
    };
    return { ...payload, signature: sign(payload, key, domain) };
  }
  async function enqueue(
    tx: Tx,
    quote: KeywordQuote,
    source: "manual" | "research",
    scheduled: boolean,
  ) {
    const { inputs, key, domain, reused, remainingMicros } = await purchasePlan(
      tx,
      quote.request,
      quote.planId,
    );
    const signature = sign(quote, key, domain);
    if (
      Buffer.byteLength(signature) !== Buffer.byteLength(quote.signature) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(quote.signature))
    )
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    const previous = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(matches(scope, tasks), inArray(tasks.id, quote.receiptIds)));
    if (!quote.cached && previous.length === quote.receiptIds.length) return;
    if (!(Date.parse(quote.expiresAt) > Date.now()))
      throw new WorkspaceError(409, "QUOTE_EXPIRED");
    if (
      quote.count !== inputs.length ||
      quote.cached !== !inputs.length ||
      reused.length + inputs.length !== quote.receiptIds.length ||
      reused.some((id, i) => quote.receiptIds[inputs.length + i] !== id)
    )
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    if (!inputs.length) return;
    if (remainingMicros !== undefined && quote.costMicros > remainingMicros)
      throw new WorkspaceError(409, "RESEARCH_PLAN_LIMIT");
    await collision(tx, scope, inputs.map(fingerprint));
    await tx.insert(tasks).values(
      inputs.map((input, i) => {
        const id = quote.receiptIds[i]!;
        return {
          ...scope,
          id,
          input: {
            ...input,
            tag: id,
            ...(quote.planId && { planId: quote.planId }),
            ...(source === "research" && { scheduled }),
            maxCostMicros: quote.costMicros / inputs.length,
          },
          fingerprint: fingerprint(input),
          requesterId: actor.id,
          connectionId: key.id,
          version: key.version,
          source,
          status: "queued" as const,
          nextAt: new Date(),
        };
      }),
    );
  }
  async function runMany(quotes: KeywordQuote[]) {
    return write(async (tx) => {
      for (const quote of quotes) await enqueue(tx, quote, "manual", false);
    });
  }
  async function get(id: string) {
    return access("spend.read", async (tx) =>
      required((await tx.select().from(tasks).where(owned(id)))[0]),
    );
  }
  async function recoverSnapshot(task: KeywordTask) {
    if (
      task.status !== "uncertain" ||
      task.input.operation !== "snapshot" ||
      task.source !== "research" ||
      task.requesterId !== actor.id ||
      task.projectId !== scope.projectId ||
      task.workspaceId !== scope.workspaceId ||
      task.input.tag !== task.id ||
      !task.postedAt ||
      !provider.recoverSnapshot
    )
      return task;
    const key = await access("spend.read", async (tx) => {
      const site = await siteForKeywords(tx, scope);
      if (!site?.verified || site.domain !== task.input.domain) return null;
      return account(tx);
    });
    if (!key || task.connectionId !== key.id || task.version !== key.version)
      return task;
    const response = await provider.recoverSnapshot(
      key.key,
      task.input,
      task.postedAt,
    );
    if (
      !response ||
      (response.status !== "complete" && response.status !== "failed") ||
      !response.id ||
      (task.response?.id && task.response.id !== response.id) ||
      (task.response?.costMicros &&
        task.response.costMicros !== response.costMicros)
    )
      return task;
    const [saved] = await write((tx) =>
      tx
        .update(tasks)
        .set({
          status: response.status,
          response,
          settledAt: new Date(),
          reason: response.failure ?? null,
          nextAt: null,
        })
        .where(and(owned(task.id), eq(tasks.status, "uncertain")))
        .returning(),
    );
    invalidateBalance(key);
    return saved ?? get(task.id);
  }
  async function collect(id: string) {
    await write(async (tx) => {
      const [row] = await tx.select().from(tasks).where(owned(id));
      if (required(row).status === "pending")
        await tx.update(tasks).set({ nextAt: new Date() }).where(owned(id));
    });
  }
  async function resolve(id: string, providerId: string | null) {
    const task = await get(id);
    if (task.status !== "uncertain")
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    let next: Partial<KeywordTask> = {
      status: "closed",
      reason: "reviewed",
      settledAt: new Date(),
    };
    if (providerId) {
      if (task.input.operation !== "rank") invalid();
      const key = await access("spend.read", account);
      requireAccount(key);
      if (task.connectionId !== key.id || task.version !== key.version)
        throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
      const response = await provider.pollRank(
        key.key,
        providerId,
        task.response?.costMicros ?? 0,
        task.input.sweep,
        task.input.tag,
      );
      if (response.id !== providerId || response.status !== "complete")
        invalid();
      next = { status: "pending", nextAt: new Date(), response, reason: null };
    }
    await write(async (tx) => {
      const [changed] = await tx
        .update(tasks)
        .set(next)
        .where(and(owned(id), eq(tasks.status, "uncertain")))
        .returning({ id: tasks.id });
      if (!changed) throw new WorkspaceError(409, "QUOTE_CHANGED");
    });
  }
  async function balance() {
    const key = await access("spend.read", account);
    requireAccount(key);
    return checkBalance(provider, key, true);
  }
  async function suggest(input: {
    seed: string;
    modifiers: string[];
    language: string;
  }) {
    await access("reports.read", async () => true);
    if (
      !Object.values(keywordLocations).some((m) =>
        m.languages.includes(input.language),
      )
    )
      invalid();
    return {
      keywords: await provider.suggestKeywords(
        input.seed,
        input.modifiers,
        input.language,
      ),
    };
  }
  return {
    projectMarket,
    dashboard: (market: Market | null) => report(market, true),
    recorded: (market: Market | null) => report(market, false),
    planUsage: (id: string) =>
      access("spend.read", async (tx) => (await investigation(tx, id)).usage),
    citations: (from: string, to: string, timeZone: string) =>
      access("reports.read", async (tx) => {
        const site = await siteForKeywords(tx, scope);
        if (!site) return [];
        const selected = await tx
          .select()
          .from(markets)
          .where(matches(scope, markets));
        if (!selected.some((m) => m.tracked.length)) return [];
        const history = await tx
          .select()
          .from(tasks)
          .where(
            and(
              matches(scope, tasks),
              eq(tasks.status, "complete"),
              sql`
        input->>'domain'=${site.domain} and input->>'operation'='rank' and input->>'sweep'='true'
        and settled_at >= (${from}::date::timestamp at time zone ${timeZone})
        and settled_at < ((${to}::date+1)::timestamp at time zone ${timeZone})`,
            ),
          );
        return selected.flatMap(({ tracked, country, language }) => {
          const observations = history.filter(
            (t) => t.input.country === country && t.input.language === language,
          );
          const summary = searchCitations(
            site.domain,
            trackedRanks(tracked, observations, [], new Date()),
            timeZone,
          );
          return summary.checked
            ? [{ country, language, domain: site.domain, summary }]
            : [];
        });
      }),
    quote,
    run: (quote: KeywordQuote) => runMany([quote]),
    runMany,
    queueResearch: (tx: Tx, quote: KeywordQuote, scheduled: boolean) =>
      enqueue(tx, quote, "research", scheduled),
    track,
    schedule,
    balance,
    collect,
    recoverSnapshot,
    resolve,
    suggest,
  };
}

type RankSchedule = {
  enabled: boolean;
  competitors: string[];
  cadence?: "daily" | "weekly";
};
export async function saveRankSchedule(
  tx: Tx,
  scope: ProviderScope,
  owner: string,
  vault: string | undefined,
  market: Market,
  input: RankSchedule,
) {
  const { enabled, cadence } = input;
  const key = enabled ? await keywordAccount(tx, scope, vault) : null;
  const site = await siteForKeywords(tx, scope);
  if (enabled) {
    requireAccount(key);
    if (!site?.verified) throw new WorkspaceError(409, "SITE_UNVERIFIED");
  }
  const code = market.country + ":" + market.language;
  const frequency = cadence ?? site?.rankCadence?.[code] ?? "daily";
  const fields = {
    enabled,
    competitors: [...new Set(input.competitors.map(host))],
    connectionId: key?.id ?? null,
    version: key?.version ?? null,
    ownerId: enabled ? owner : null,
    nextAt: enabled ? nextRankCheck(new Date(), frequency) : null,
  };
  await tx
    .insert(markets)
    .values({ ...scope, ...market, ...fields })
    .onConflictDoUpdate({
      target: [
        markets.workspaceId,
        markets.projectId,
        markets.country,
        markets.language,
      ],
      set: fields,
    });
  if (cadence)
    await tx
      .update(siteProfiles)
      .set({
        setup: sql`jsonb_set(coalesce(${siteProfiles.setup},'{}'::jsonb),'{rankCadence}',coalesce(${siteProfiles.setup}->'rankCadence','{}'::jsonb)||jsonb_build_object(${code}::text,${cadence}::text))`,
      })
      .where(matches(scope, siteProfiles));
}
