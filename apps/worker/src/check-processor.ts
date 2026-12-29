import type { readWorkerConfig } from "@repo/config";
import type { checkRunner } from "@repo/db";
import { completeDirect, submitDirect, retrieveDirect } from "./direct";
import {
  completeCollection,
  submitCollection,
  retrieveCollection,
} from "./collection";

export type CheckRunner = ReturnType<typeof checkRunner>;
export type CheckKeys = Pick<
  ReturnType<typeof readWorkerConfig>,
  "CHECK_VAULT_KEY"
>;

export async function processCheck(
  runner: CheckRunner,
  config: CheckKeys,
  checkId: string,
) {
  const job = await runner.claim(checkId);
  if (!job) return;
  const { lease, input, receiptId, raw, credential, receivedAt } = job;
  const { supplier } = input.route;
  const collection = supplier === "dataforseo";
  if (raw !== null) {
    const result = collection
      ? completeCollection(raw, input)
      : completeDirect(raw, input, receivedAt);
    if (await runner.complete(checkId, lease, result)) return "complete";
    return;
  }
  const key =
    input.funding === "customer" && credential?.supplier === supplier
      ? runner.key(credential, config.CHECK_VAULT_KEY)
      : null;
  if (!key) {
    await runner.record(checkId, lease, {
      state: receiptId === null ? "rejected" : "unknown",
      error: "PROVIDER_UNAVAILABLE",
    });
    return;
  }
  const submit = collection ? submitCollection : submitDirect;
  const retrieve = collection ? retrieveCollection : retrieveDirect;
  const result =
    receiptId === null
      ? await submit(input, key)
      : await retrieve(input, receiptId, key);
  const saved = await runner.record(checkId, lease, result);
  if (saved && (result.state === "pending" || result.state === "final"))
    return result.state;
}
