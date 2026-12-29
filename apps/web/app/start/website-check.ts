import type { Qualification } from "@repo/contracts";

export type CheckedWebsite = {
  site: Qualification;
  fingerprint: string;
};

export async function checkedWebsite(
  site: Qualification,
): Promise<CheckedWebsite> {
  const key = new TextEncoder().encode(site.checkedAt + "\n" + site.url);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
  const fingerprint = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return { site, fingerprint };
}
