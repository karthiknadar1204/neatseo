import { createHash } from "node:crypto";
import { WorkspaceError } from "@repo/db";
import type { NativeImplementation } from "@repo/contracts";
import { pageDocument, type Text } from "./owner-markdown";
import { storeDocument } from "./owner-store";
import { nativeDocument } from "./owner-native";

export function documentDigest({ title, description, body }: Text) {
  return createHash("sha256")
    .update(JSON.stringify([title, description, body]))
    .digest("hex");
}

export function readDocument(
  native: NativeImplementation,
  path: string,
  url: string,
  slug: string,
  source: string,
) {
  try {
    if (native.articles.kind === "structured" && native.articles.store)
      return storeDocument(native.articles.store, slug, source);
    return /\.[jt]sx?$/.test(path)
      ? nativeDocument(path, url, source)
      : pageDocument(path, slug, source);
  } catch {
    throw new WorkspaceError(409, "NATIVE_ROUTE");
  }
}
