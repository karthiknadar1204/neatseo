import { randomUUID } from "node:crypto";
import { object, pictureAccount, pictureSvg } from "@repo/contracts";
import type { ContentSettings } from "./content-schema";
import type { ProviderScope } from "./provider-targets";
import { openSecret, sealSecret } from "./vault";

type Connection = NonNullable<ContentSettings["picture"]>;
export const pictureModel = "@cf/black-forest-labs/flux-2-klein-4b";
const width = 1024,
  height = 576;
const microsPerTile = 287;
export const pictureCostMicros =
  Math.ceil(width / 512) * Math.ceil(height / 512) * microsPerTile;
function identity(
  scope: ProviderScope,
  site: string,
  owner: string,
  version: string,
) {
  return Buffer.from(
    JSON.stringify([
      "article-cover",
      scope.workspaceId,
      scope.projectId,
      site,
      owner,
      version,
    ]),
  );
}
export function sealPictureAccount(
  scope: ProviderScope,
  site: string,
  owner: string,
  credentials: ReturnType<typeof pictureAccount.parse>,
  vault: string,
): Connection {
  const version = randomUUID();
  return {
    owner,
    version,
    sealed: sealSecret(
      identity(scope, site, owner, version),
      JSON.stringify(credentials),
      vault,
    ),
  };
}

export function openPictureAccount(
  scope: ProviderScope,
  site: string,
  connection: Connection,
  vault: string,
) {
  const { owner, version, sealed } = connection;
  const value = openSecret(
    identity(scope, site, owner, version),
    sealed,
    vault,
  );
  return pictureAccount.parse(JSON.parse(value));
}

export async function generatePicture(
  credentials: ReturnType<typeof pictureAccount.parse>,
  prompt: string,
) {
  const body = new FormData();
  body.set("prompt", prompt);
  body.set("width", String(width));
  body.set("height", String(height));
  const response = await fetch(
    "https://api.cloudflare.com/client/v4/accounts/" +
      credentials.account +
      "/ai/run/" +
      pictureModel,
    {
      method: "POST",
      body,
      headers: { Authorization: "Bearer " + credentials.token },
      redirect: "error",
      signal: AbortSignal.timeout(60000),
      cache: "no-store",
    },
  );
  if (
    !response.ok ||
    Number(response.headers.get("Content-Length")) > 1_000_000
  ) {
    await response.body?.cancel();
    return null;
  }
  const data: unknown = await response.json();
  if (
    !object(data) ||
    !object(data.result) ||
    typeof data.result.image !== "string"
  )
    return null;
  return pictureSvg(
    data.result.image.replace(/^data:image\/(?:jpeg|png|webp);base64,/, ""),
  );
}
