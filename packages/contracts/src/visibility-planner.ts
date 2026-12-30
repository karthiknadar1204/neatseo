import { collectionEligible } from "./collection";
import { quoteCost } from "./quote-cost";
import { quoteInput, supportsTarget, type ProviderState } from "./providers";
import type { CheckSettings } from "./checks";
import type { QuestionSet } from "./library";

export function availableChannels(
  access: ProviderState,
  settings: CheckSettings,
  set: QuestionSet,
  language: string,
  keys: Record<string, string>,
) {
  return access.targets
    .filter((target) => target.supplier === "dataforseo")
    .map((target) => {
      const compatible = access.connections.filter((c) =>
        supportsTarget(c, target),
      );
      const key =
        compatible.find((c) => c.id === keys[target.id]) ?? compatible[0];
      const markets = target.markets.filter(
        (market) => !target.disabledMarkets.includes(market),
      );
      function blocked() {
        if (!settings.customerReady) return "Provider keys are unavailable.";
        if (!key) return "Verify a DataForSEO connection.";
        if (target.unavailable) return target.unavailable;
        if (!target.price) return "Current pricing unavailable.";
        if (language !== "en" || !target.languages.includes(language))
          return "Question language unsupported.";
        if (set.questions.some((q) => !collectionEligible(target.id, q.text)))
          return "Question exceeds the collector’s limits.";
        if (!markets.length) return "All supported markets are disabled.";
        return null;
      }
      return { target, key, compatible, markets, reason: blocked() };
    });
}
type Channel = ReturnType<typeof availableChannels>[number];

export function planFor(
  setId: string,
  language: string,
  markets: string[],
  repeats: number,
  chosen: Channel[],
): ReturnType<typeof quoteInput.safeParse> {
  const connectionId = chosen[0]?.key?.id;
  const overrides = chosen
    .filter((o) => o.key?.id !== connectionId)
    .map((o) => [o.target.id, o.key!.id]);
  return quoteInput.safeParse({
    setId,
    connectionId,
    targetIds: chosen.map((o) => o.target.id),
    ...(overrides.length && {
      targetConnections: Object.fromEntries(overrides),
    }),
    markets,
    language,
    repeats,
    inputTokens: 2048,
    outputTokens: 2048,
    retries: 0,
    judgment: false,
    rendering: false,
  });
}

export function recommendChannels(
  setId: string,
  language: string,
  markets: string[],
  options: Channel[],
) {
  const candidates = options.filter(
    (o) => !o.reason && markets.every((m) => o.markets.includes(m)),
  );
  const plan = planFor(setId, language, markets, 1, candidates);
  if (!plan.success) return [];
  const ranked = candidates
    .map(({ target }) => ({
      target,
      cost: quoteCost(target, plan.data, 1).total,
    }))
    .sort(
      (a, b) =>
        Number(a.target.channel !== "app") -
          Number(b.target.channel !== "app") ||
        Number(!a.target.search) - Number(!b.target.search) ||
        a.cost - b.cost ||
        a.target.id.localeCompare(b.target.id),
    );
  const picks = new Map<string, string>();
  for (const { target } of ranked) {
    if (!picks.has(target.assistant)) picks.set(target.assistant, target.id);
  }
  return [...picks.values()];
}
