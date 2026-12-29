import type { SiteEvent } from "@repo/contracts";

export declare const sourcesByKind: Record<SiteEvent["kind"], string[]>;
export declare const rangeUrls: Record<string, string>;
export declare function matchesRange(ip: string, cidr: string): boolean;
export declare function referralSource(
  host: string,
  tag: string | undefined,
): string | null;
export declare function cleanPath(path: string): string;
export declare function normalizeLog(
  row: unknown,
  hostname: string,
): SiteEvent | null;

declare const worker: {
  fetch(
    request: Request,
    env: {
      NEATSEO_KEY: string;
      NEATSEO_HOSTNAME: string;
      NEATSEO_ENDPOINT: string;
    },
    ctx: { waitUntil(task: Promise<void>): void },
  ): Promise<Response>;
};
export default worker;
