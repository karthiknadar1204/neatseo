import { expect, test } from "bun:test";
import { answer } from "../src/writer";
const task = {
  id: crypto.randomUUID(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  task: { instructions: "echo", state: "$(exit 1)" },
};
test("the writer runs a fixed executable with JSON input and keeps the session out of its environment", async () => {
  const result = await answer(task, [
    process.execPath,
    "--no-env-file",
    "-e",
    "console.log(JSON.stringify({input:JSON.parse(await Bun.stdin.text()), secret:process.env.NEATSEO_TOKEN, database:process.env.DATABASE_URL}))",
  ]);
  expect(JSON.parse(result)).toEqual({ input: task });
  expect(() => answer({ ...task, expiresAt: "invalid" }, ["false"])).toThrow(
    "expired",
  );
  await expect(answer(task, ["false"])).rejects.toThrow("failed");
  await expect(
    answer(task, [
      process.execPath,
      "--no-env-file",
      "-e",
      'console.log("a".repeat(150001))',
    ]),
  ).rejects.toThrow("oversized");
});
