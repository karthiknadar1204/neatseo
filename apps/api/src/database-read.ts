import { setTimeout as delay } from "node:timers/promises";
import { temporaryDatabaseError } from "@repo/db";

export async function readWithRetry<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (!temporaryDatabaseError(error)) throw error;
    await delay(250);
    return read();
  }
}
