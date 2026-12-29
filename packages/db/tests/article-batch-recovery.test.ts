import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ArticleBatch } from "../src/article-batch";
import { enabled } from "./article-batch-crash";

test.if(enabled)(
  "58 · a lost OpenAI acceptance recovers the same billed batch and replays its receipt",
  async () => {
    const cwd = mkdtempSync(join(tmpdir(), "neatseo-batch-"));
    const key = randomUUID();
    const read = (file: string) =>
      JSON.parse(readFileSync(join(cwd, file + ".json"), "utf8"));
    const saved = (): ArticleBatch => read("checkpoint");
    async function child(mode: "submit" | "poll" | "replay") {
      const worker = Bun.spawn(
        [
          process.execPath,
          "--no-env-file",
          join(import.meta.dir, "article-batch-crash.ts"),
          mode,
          key,
        ],
        {
          cwd,
          stdout: "ignore",
          stderr: "ignore",
        },
      );
      const result = await worker.exited;
      if (mode === "submit") expect(worker.signalCode).toBe("SIGKILL");
      else expect(result).toBe(0);
    }
    try {
      await child("submit");
      const interrupted = saved();
      expect(interrupted.status).toBe("submitting");
      expect(interrupted.key).toBe(key);
      expect(interrupted.id).toBeNull();
      expect(interrupted.inputFile).toBeTruthy();
      const accepted = read("observer");
      expect(accepted).toBeTruthy();

      while (true) {
        await child("poll");
        const result = read("poll");
        const current = saved();
        if (current.id) expect(current.id).toBe(accepted);
        expect(current.inputFile).toBe(interrupted.inputFile);
        if (!result.until) break;
        await Bun.sleep(Math.max(0, result.until - Date.now()));
      }
      const completed = saved();
      expect(completed.status).toBe("completed");
      expect(completed.id).toBe(accepted);
      expect(completed.attempts).toHaveLength(1);
      const receipt = read("poll");
      expect(receipt.id).toBe(completed.attempts[0]?.responseId);
      expect(receipt.cost).toBeGreaterThan(0);
      await child("replay");
      expect(read("replay")).toEqual(receipt);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  27 * 60 * 60 * 1000,
);
