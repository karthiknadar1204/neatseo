import { expect, test } from "bun:test";
import type { ContentObservations } from "../src/content-observations";
import { contentTiming, contentPace } from "../src/content-timing";
import { day } from "../src/search-history";

const monday = new Date("2026-02-02T05:30:00Z");
const ago = (days: number) => new Date(+monday - days * day);
function site(
  age: number,
  total: number,
  indexed: number,
): ContentObservations {
  return {
    createdAt: ago(age),
    link: null,
    history: [{ date: "2026-01-30", impressions: 90, pages: [] }],
    articles: Array.from({ length: total }, (_, i) => ({
      page: "https://example.org/" + i,
      title: null,
      keyword: null,
      managed: true,
      publishedAt: ago(age).toISOString(),
      indexedAt: i < indexed ? ago(age - 1).toISOString() : null,
    })),
  };
}
const schedule = {
  now: monday,
  articlesPerWeek: 3,
  quietDays: [] as number[],
  timeZone: "UTC",
  starts: [] as Date[],
  pendingReview: 0,
  active: false,
  paused: false,
  earliest: null,
  nextCheck: null,
  count: 4,
};
const mature = site(65, 5, 3);

test("Write now skips calendar limits while keeping automatic starts and safety holds intact", () => {
  const full = {
    ...schedule,
    starts: [monday],
    quietDays: [monday.getUTCDay()],
    earliest: new Date(+monday + 2 * day),
  };
  const young = site(2, 0, 0);
  for (const quietDays of [full.quietDays, []]) {
    const timing = contentTiming(young, { ...full, quietDays });
    expect(timing).toMatchObject({
      canStart: false,
      canWriteNow: true,
      quota: 1,
      usedThisWeek: 1,
      nextAfter: null,
    });
    expect(timing.nextAt?.getUTCDay()).toBe(quietDays.length ? 2 : 1);
    expect(timing.dates[0]).toEqual(timing.nextAt!);
  }
  for (const block of [
    { paused: true },
    { active: true },
    { pendingReview: 3 },
  ])
    expect(contentTiming(young, { ...full, ...block }).canWriteNow).toBeFalse();
  expect(contentTiming(site(60, 6, 0), full).canWriteNow).toBeFalse();
});

test("31 · The site age limit changes at four and eight weeks and the indexing limit uses only mature, verified articles", () => {
  const pace = (o: ContentObservations) => contentPace(o, monday, 7);
  for (const [age, stage, cap] of [
    [27, "ramp-1", 1],
    [28, "ramp-2", 2],
    [55, "ramp-2", 2],
    [56, "full", 7],
  ] as const) {
    expect(pace(site(age, 5, 3))).toMatchObject({ stage, quota: cap });
  }
  expect(pace({ ...mature, history: [] })).toMatchObject({
    stage: "no-gsc",
    quota: 1,
  });
  for (const count of [2, 3, 5, 6]) {
    const threshold = site(56, count, 0);
    expect(pace(threshold).stage).toBe(
      count === 6 ? "pause" : "awaiting-index",
    );
    expect(pace(site(28, count, 0)).stage).toBe(
      count === 6 ? "brake" : "ramp-2",
    );
  }
  expect(pace(site(56, 10, 4)).stage).toBe("awaiting-index");
  expect(pace(site(56, 10, 6)).stage).toBe("full");
  expect(pace({ ...site(13, 4, 4), createdAt: ago(90) }).stage).toBe(
    "awaiting-index",
  );
  expect(pace({ ...site(14, 3, 3), createdAt: ago(90) }).stage).toBe("full");
  const older = site(90, 40, 40);
  older.articles.unshift(
    ...site(30, 6, 0).articles.map((a) => ({ ...a, managed: false })),
  );
  older.articles.push(...site(91, 80, 0).articles);
  expect(pace(older).stage).toBe("full");
});

test("31 · Monday resets usage, and Sunday starts retain calendar spacing across midnight", () => {
  const starts = [new Date("2026-02-01T23:59:00Z")];
  for (const articlesPerWeek of [1, 3, 4, 7]) {
    const timing = contentTiming(mature, {
      ...schedule,
      articlesPerWeek,
      starts,
    });
    expect(timing.usedThisWeek).toBe(0);
    expect(timing.canStart).toBe(articlesPerWeek >= 4);
    expect(timing.dates[0]?.getUTCDate()).toBe(articlesPerWeek >= 4 ? 2 : 3);
  }
  const full = contentTiming(mature, {
    ...schedule,
    starts: [monday],
    articlesPerWeek: 1,
  });
  expect(full.canStart).toBeFalse();
  expect(full.nextAt?.toISOString()).toBe("2026-02-09T00:00:00.000Z");
  expect(full.dates.at(0)).toEqual(full.nextAt!);
  expect(
    contentTiming(mature, { ...schedule, articlesPerWeek: 1 }).nextAfter,
  ).toEqual(full.nextAt);
  const dates = contentTiming(mature, schedule).dates;
  expect(dates.map((d) => d.getUTCDate())).toEqual([2, 4, 6, 9]);
  const later = contentTiming(mature, {
    ...schedule,
    now: new Date("2026-02-02T05:40:00Z"),
  });
  expect(later.dates[0]).toEqual(later.nextAt!);
  const delayed = contentTiming(mature, {
    ...schedule,
    earliest: new Date("2026-02-16T00:00Z"),
    count: 1,
    starts: [monday],
    articlesPerWeek: 1,
  });
  expect(delayed.dates[0]?.getUTCDate()).toBe(16);
  expect(delayed.open.map((d) => d.getUTCDate())).toEqual([23, 2]);
});

test("31 · Quiet days cover local and UTC weekdays, preserving spacing after a shifted date", () => {
  const plan = { ...schedule, quietDays: [5, 6], timeZone: "Asia/Jerusalem" };
  const late = contentTiming(mature, {
    ...plan,
    now: new Date("2026-02-05T22:05Z"),
  });
  expect(late.canStart).toBeFalse();
  expect(late.nextAt?.toISOString()).toBe("2026-02-08T00:00:00.000Z");
  expect(late.dates.slice(0, 2).map((d) => d.getUTCDate())).toEqual([8, 10]);
  const early = contentTiming(mature, {
    ...plan,
    now: new Date("2026-02-07T22:35Z"),
  });
  expect(early.canStart).toBeFalse();
  expect(early.nextAt).toEqual(late.nextAt);
  const dst = contentTiming(mature, {
    ...schedule,
    quietDays: [0],
    timeZone: "America/New_York",
    now: new Date("2026-03-09T02:00Z"),
  });
  expect(dst.nextAt?.toISOString()).toBe("2026-03-09T04:00:00.000Z");
});

test("31 · Review pressure and active work hold new starts, and pausing hides projections", () => {
  for (const pendingReview of [2, 3, 4]) {
    const result = contentTiming(mature, { ...schedule, pendingReview });
    expect(result.canStart).toBe(pendingReview < 3);
    expect(!!result.hold).toBe(pendingReview >= 3);
  }
  expect(
    contentTiming(mature, { ...schedule, active: true }).canStart,
  ).toBeFalse();
  expect(contentTiming(mature, { ...schedule, paused: true })).toMatchObject({
    canStart: false,
    dates: [],
    open: [],
    nextAt: null,
    nextAfter: null,
  });
  expect(contentTiming(mature, { ...schedule, count: 0 }).open.at(0)).toEqual(
    contentTiming(mature, schedule).dates[0],
  );
});

test("52A · An Inngest wake on the next day changes the forecast without blocking a manual start", () => {
  const now = new Date("2026-02-08T23:55Z");
  const nextCheck = new Date("2026-02-09T00:10Z");
  const current = contentTiming(mature, {
    ...schedule,
    now,
    nextCheck,
    starts: [new Date(+now + 1000), nextCheck],
  });
  expect(current.startsThisWeek).toEqual([]);
  expect(current.usedThisWeek).toBe(0);
  expect(current.nextAt).toEqual(now);
  expect(current.canStart).toBeTrue();
  expect(current.dates[0]).toEqual(nextCheck);
  expect(current.dates.map((d) => d.getUTCDate())).toEqual([9, 11, 13, 16]);
  for (const blocked of [
    { active: true },
    { pendingReview: 3 },
    { paused: true },
  ]) {
    const held = contentTiming(mature, { ...schedule, ...blocked });
    expect(held.nextAt).toBeNull();
    expect(held.dates).toEqual([]);
    expect(held.open).toEqual([]);
  }
});

test("52A · After a quiet weekend a shifted start consumes the following week's quota", () => {
  const plan = {
    ...schedule,
    now: new Date("2026-02-07T14:15Z"),
    articlesPerWeek: 1,
    quietDays: [0, 6],
    timeZone: "America/New_York",
    count: 2,
  };
  const forecast = contentTiming(mature, plan);
  expect(forecast.dates.map((d) => d.toISOString())).toEqual([
    "2026-02-09T05:00:00.000Z",
    "2026-02-16T05:00:00.000Z",
  ]);
  expect(forecast.open.map((d) => d.getUTCDate())).toEqual([23, 2, 9]);
  const first = forecast.dates[0]!;
  const second = forecast.dates[1]!;
  const start = contentTiming(mature, { ...plan, now: first });
  expect(start.canStart).toBeTrue();
  expect(start.nextAfter).toEqual(second);
  const after = contentTiming(mature, { ...plan, now: first, starts: [first] });
  expect(after.startsThisWeek).toEqual([first]);
  expect(after.nextAt).toEqual(second);
  expect(after.dates[0]).toEqual(second);
});

test("indexing holds expose exactly the qualifying URLs and distinguish failed checks from uninspected pages", () => {
  const observed = site(56, 6, 2);
  observed.articles[2]!.inspection = {
    checkedAt: ago(2).toISOString(),
    status: "failed",
  };
  observed.articles.push(...site(40, 3, 3).articles);
  const result = contentTiming(observed, schedule);
  expect(result.stage).toBe("pause");
  expect(result.indexingSample?.days).toBe(56);
  const pages = result.indexingSample!.pages;
  expect(pages.map((p) => p.page)).toEqual(
    observed.articles.slice(0, 6).map((p) => p.page),
  );
  expect(pages.filter((p) => p.indexedAt)).toHaveLength(2);
  expect(pages[2]?.inspection?.status).toBe("failed");
  expect(pages[3]?.inspection).toBeNull();
  expect(contentPace(site(28, 6, 1), monday, 3).indexingSample?.days).toBe(28);
  expect(contentPace(site(80, 2, 2), monday, 3).indexingSample?.days).toBe(14);
  expect(contentPace(mature, monday, 3).indexingSample).toBeNull();
});

test("an exhausted week separates actual starts from current capacity and counts only spent attempts in that week", () => {
  const timing = contentTiming(mature, {
    ...schedule,
    articlesPerWeek: 1,
    starts: [monday, monday, monday],
    earlierStarts: [
      { at: monday, status: "parked" },
      { at: ago(1), status: "completed" },
    ],
  });
  expect(timing.usedThisWeek).toBe(4);
  expect(timing.quota).toBe(1);
  expect(timing.usageNote).toContain(
    "4 starts since Monday 00:00 UTC, including 1 parked attempt.",
  );
  expect(timing.usageNote).toContain("current weekly limit of 1");
  expect(timing.nextAt?.toISOString()).toBe("2026-02-09T00:00:00.000Z");
  const discarded = contentTiming(mature, {
    ...schedule,
    earlierStarts: [{ at: monday, status: "completed" }],
  });
  expect(discarded.usageNote).toContain("1 discarded draft");
  expect(contentTiming(mature, schedule).usageNote).toBeNull();
});
