import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { env } from "node:process";
import { createInterface } from "node:readline";
import { startApi, withSession } from "./api.js";
import { fitsPhone } from "./traffic-fixtures.js";

type Checkpoint = {
  workspaceId: string;
  projectId: string;
  name: string;
  day: number;
  approved: string[];
  reserve: string[];
};

test("44N · the same project's queue survives refill, backoff and recovery across browser reloads", async ({
  page,
  context,
}, info) => {
  test.setTimeout(120_000);
  const stop = await startApi("e2e-cycles");
  try {
    await withSession(context, async ({ user }) => {
      const process = spawn(
        "bun",
        [
          "--no-env-file",
          "test",
          "--timeout",
          "45000",
          "tests/research-cycles.test.ts",
        ],
        {
          cwd: new URL("../../packages/db/", import.meta.url),
          env: {
            PATH: env.PATH,
            DATABASE_URL: env.DATABASE_URL,
            DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
            RESEARCH_CYCLE_INPUTS: env.RESEARCH_CYCLE_INPUTS,
            RESEARCH_CYCLE_USER: user.id,
          },
          stdio: ["pipe", "pipe", "inherit"],
        },
      );
      const done = once(process, "exit");
      const projects = new Map<string, number[]>();
      try {
        for await (const line of createInterface({ input: process.stdout })) {
          if (!line.startsWith("{")) continue;
          const {
            projectId,
            workspaceId,
            name,
            day,
            approved,
            reserve,
          }: Checkpoint = JSON.parse(line);
          const seen = projects.get(projectId) ?? [];
          const route =
            "/dashboard?" +
            new URLSearchParams({
              workspace: workspaceId,
              project: projectId,
              view: "content",
            });
          await page.setViewportSize(
            day === 40
              ? { width: 390, height: 844 }
              : { width: 1280, height: 850 },
          );
          if (!seen.length) await page.goto(route);
          else await page.reload();
          const topics = page.getByRole("list", {
            name: "Topics",
            exact: true,
          });
          const check = async (titles: string[]) => {
            await expect(topics.getByRole("button")).toHaveCount(titles.length);
            for (const title of titles)
              await expect(
                topics.getByRole("button", { name: title, exact: true }),
              ).toBeVisible();
          };
          await check(approved);
          if (day === 40) await fitsPhone(page);
          const path = info.outputPath(projectId + "-" + day + ".png");
          await page.screenshot({ path, fullPage: true });
          await info.attach(name + " day " + day, {
            path,
            contentType: "image/png",
          });
          await page.getByRole("combobox", { name: "Filter topics" }).click();
          await page.getByRole("option", { name: /^Reserve ·/ }).click();
          await check(reserve);
          projects.set(projectId, [...seen, day]);
          process.stdin.write(projectId + "\n");
        }
        expect((await done)[0]).toBe(0);
        expect(projects.size).toBeGreaterThan(0);
        for (const days of projects.values())
          expect(days).toEqual([0, 4, 12, 40]);
      } finally {
        process.stdin.end();
        if (process.exitCode === null) process.kill();
        await done;
      }
    });
  } finally {
    await stop();
  }
});
