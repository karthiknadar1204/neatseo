import {
  googleRevocation,
  type GoogleStatus,
  type GoogleService,
} from "@repo/contracts";
import {
  type Client,
  type Fields,
  requireValue,
  select,
  version,
} from "./editorial-common";
import { CliError } from "./session";

type Status = Pick<GoogleStatus, "links"> & {
  grants: Pick<GoogleStatus["grants"][number], "id" | "email" | "canRevoke">[];
};

export async function unlinkGoogle(api: Client, v: Fields) {
  select(v, ["linkId", "confirm", "dryRun"]);
  const linkId = requireValue(v.linkId, "--link-id from google status");
  const { links } = await api.get<Status>("get_google_status");
  const current = links.find((link) => link.id === linkId);
  if (!current && !api.confirmed)
    throw new CliError("This link is unavailable. Check google status.", 5);
  return api.mutate(
    "unlink_google_property",
    { linkId, confirm: true },
    "Stop imports for this property. The Google account remains connected. To revoke Google access from the CLI, use google revoke before removing the last link.",
    { current },
  );
}

export async function revokeGoogleGrant(api: Client, v: Fields) {
  select(v, ["grantId", "confirmedLinkIds", "confirm", "dryRun"]);
  const grantId = requireValue(v.grantId, "--grant-id from google status");
  const { links, grants } = await api.get<Status>("get_google_status");
  const grant = grants.find((item) => item.id === grantId);
  if (!grant?.canRevoke)
    throw new CliError(
      "Only Google access used exclusively by this project can be revoked here. Review other grants in Google settings.",
      5,
    );
  const affected = links.filter((link) => link.grantId === grantId);
  const ids = affected.map((link) => link.id);
  const next =
    "Review and repeat with --confirmed-link-ids " +
    ids.join(",") +
    " --confirm.";
  if (api.confirmed && v.confirmedLinkIds === undefined)
    throw new CliError(next);
  const parsed = googleRevocation.safeParse({
    grantId,
    confirmedLinkIds:
      typeof v.confirmedLinkIds === "string"
        ? v.confirmedLinkIds.split(",").map((id) => id.trim())
        : v.confirmedLinkIds === undefined
          ? ids
          : v.confirmedLinkIds,
  });
  if (
    !parsed.success ||
    parsed.data.confirmedLinkIds.length !== ids.length ||
    !ids.every((id) => parsed.data.confirmedLinkIds.includes(id))
  )
    throw new CliError(
      "The affected links have changed. Check google status.",
      5,
    );
  return api.mutate(
    "revoke_google_grant",
    { ...parsed.data, confirm: true },
    "Revoke Google access and stop all listed imports. Local credentials are removed even if Google cannot confirm revocation.",
    { account: grant.email, affected },
    next,
  );
}

export async function selectGoogleProperty(
  api: Client,
  service: GoogleService,
  v: Fields,
) {
  select(v, [
    "confirm",
    "grantId",
    "id",
    "streamId",
    "confirmedLinkId",
    "dryRun",
  ]);
  if (service === "search" && v.streamId !== undefined)
    throw new CliError("A stream ID applies only to Google Analytics.");
  const grantId = requireValue(v.grantId, "--grant-id from google status");
  const id = requireValue(v.id, "--id from google properties");
  const streamId =
    service === "analytics"
      ? requireValue(v.streamId, "--stream-id from google properties")
      : undefined;
  const { links } = await api.get<Status>("get_google_status");
  const current = links.find((link) => link.property.service === service);
  const replacing =
    current &&
    (current.grantId !== grantId ||
      current.property.id !== id ||
      current.property.streamId !== (streamId ?? null));
  const confirmedLinkId = replacing
    ? version(current.id, v.confirmedLinkId, "confirmed-link-id", api.confirmed)
    : v.confirmedLinkId;
  return api.mutate(
    "select_google_property",
    { service, grantId, id, streamId, confirmedLinkId, confirm: true },
    replacing
      ? "Stop the current import and switch to the selected matching property."
      : "Connect the matching property and start its import if needed.",
    { current },
    replacing
      ? "Review and repeat with --confirmed-link-id " +
          current.id +
          " --confirm."
      : undefined,
  );
}
