import {
  supplier,
  supplierLabels,
  type ObservationRoute,
  type VisibilitySample,
} from "@repo/contracts";
import { route } from "../dashboard/providers/format";

type Channel = Pick<VisibilitySample, "channel" | "supplier">;

export function isModelResponse(t: Channel) {
  return t.channel === "api" && t.supplier === "dataforseo";
}

export function channelLabel(t: Channel) {
  if (isModelResponse(t)) return "Model API";
  return { app: "App", api: "API", router: "Router" }[t.channel];
}

export function channelProvider(t: Channel) {
  const parsed = supplier.safeParse(t.supplier);
  const provider = parsed.success ? supplierLabels[parsed.data] : t.supplier;
  if (t.channel === "router") return "Routed via " + provider;
  if (t.channel === "api" && !isModelResponse(t)) return provider + " API";
  return channelLabel(t) + " via " + provider;
}

export function visibilityRoute(t: ObservationRoute) {
  return isModelResponse(t) ? channelProvider(t) : route(t);
}
