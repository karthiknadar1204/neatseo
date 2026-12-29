import {
  defaultUtilityModel,
  jevModel,
  type ProviderState,
  type SetupState,
} from "@repo/contracts";
import {
  ChartNoAxesCombined,
  CircleCheck,
  LockKeyhole,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConnectionList, ConnectionRow } from "../../start/connection";
import type { Actions } from ".";
import { Connections } from "./connections";
import { suppliers } from "./format";
import { ModelPreferences, setupRoleLabel } from "./model-settings";

const entries = [
  {
    field: "model",
    icon: <Sparkles className="text-chart-2" />,
    title: "AI provider",
    supplier: defaultUtilityModel.supplier,
    detail:
      "Analyze your site, plan topics, write articles and review each draft.",
  },
  {
    field: "research",
    icon: <ChartNoAxesCombined className="text-chart-1" />,
    title: suppliers.dataforseo,
    supplier: "dataforseo",
    detail:
      "Compare keyword demand and difficulty, then track your Google rankings.",
  },
] as const;

export function SetupConnections({
  path,
  state,
  readiness,
  open,
}: {
  path: string;
  state: ProviderState;
  readiness: SetupState["providers"];
  open: Actions["open"];
}) {
  const saved = state.connections.filter((key) => key.status !== "revoked");
  const requiresModels =
    !readiness.model &&
    saved.some(
      (key) => key.status === "verified" && key.supplier !== "dataforseo",
    );
  const missing = readiness.missingRoles?.map(setupRoleLabel);
  return (
    <div className="grid min-w-0 gap-4">
      {!state.vaultReady && (
        <p role="alert" className="text-sm text-destructive">
          Encrypted key storage is unavailable. Check the server settings before
          continuing.
        </p>
      )}
      <ConnectionList>
        {entries.map(({ field, icon, title, supplier, detail }) => {
          const ready = readiness[field];
          const provider = suppliers[supplier];
          const key = saved.find(
            (c) => c.supplier === supplier && c.status === "unverified",
          );
          const revoked =
            !saved.some((c) => c.supplier === supplier) &&
            state.connections.some(
              (c) => c.supplier === supplier && c.status === "revoked",
            );
          const route = field === "model" && state.automation?.onboarding;
          const selected =
            route && saved.find((c) => c.id === route.connectionId);
          const chooseModels = field === "model" && requiresModels;
          const primary = field === "model" ? !chooseModels : readiness.model;
          return (
            <ConnectionRow
              key={field}
              icon={icon}
              title={title}
              status={
                ready ? (
                  <Badge variant="secondary" className="text-chart-3">
                    <CircleCheck /> Ready
                  </Badge>
                ) : field === "model" && !key && !revoked && !chooseModels ? (
                  <Badge variant="outline" className="text-muted-foreground">
                    {provider} recommended
                  </Badge>
                ) : null
              }
              action={
                !ready &&
                (key ? (
                  <Button
                    size="lg"
                    disabled={!state.vaultReady}
                    onClick={() =>
                      open({ type: "Verify key", connection: key })
                    }
                  >
                    Verify {provider}
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    variant={primary ? "default" : "outline"}
                    disabled={!state.vaultReady}
                    onClick={() => open({ type: "Add connection", supplier })}
                  >
                    Connect {provider}
                  </Button>
                ))
              }
            >
              <p>{detail}</p>
              {ready && selected && (
                <p className="flex flex-wrap items-center gap-x-2 text-[13px]">
                  <span>
                    {suppliers[selected.supplier]} for website analysis
                  </span>
                  <code className="text-foreground">{selected.masked}</code>
                </p>
              )}
              {!ready && key && (
                <div className="flex flex-wrap items-center gap-x-3 text-[13px]">
                  <span className="text-chart-4">
                    {key.masked} needs verification.
                  </span>
                  <Button
                    variant="link"
                    className="h-auto px-0 text-foreground underline"
                    disabled={!state.vaultReady}
                    onClick={() =>
                      open({ type: "Rotate key", connection: key })
                    }
                  >
                    Replace key
                  </Button>
                </div>
              )}
              {!ready && revoked && (
                <p className="text-chart-4">
                  Access was revoked. Connect a new {provider} key.
                </p>
              )}
              {chooseModels && (
                <p className="text-chart-4">
                  Assign verified models in Advanced settings
                  {missing?.length ? " for " + missing.join(", ") : ""}.
                </p>
              )}
            </ConnectionRow>
          );
        })}
      </ConnectionList>
      <p className="flex items-start gap-2 text-[13px] leading-relaxed text-muted-foreground">
        <LockKeyhole className="mt-1 size-3.5 shrink-0" aria-hidden />
        Neatseo encrypts keys for this website. Each provider bills your
        account directly.
      </p>
      <Accordion>
        <AccordionItem value="advanced">
          <AccordionTrigger
            aria-label="Advanced settings"
            className="items-center gap-2.5 py-3 hover:no-underline"
          >
            <SlidersHorizontal
              className="size-4 text-muted-foreground"
              aria-hidden
            />
            <span className="grid gap-0.5">
              Advanced settings
              <span className="text-[13px] font-normal text-muted-foreground">
                Other AI providers, model selection and key management
              </span>
            </span>
          </AccordionTrigger>
          <AccordionContent className="space-y-4">
            <p className="leading-relaxed text-muted-foreground">
              Add another provider, choose models for individual tasks or
              replace a key. {suppliers[jevModel.supplier]} is optional for
              research and editorial checks.
            </p>
            <ModelPreferences path={path} state={state} setup />
            <Connections state={state} open={open} />
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
