"use client";

import { setupEdit, type SetupState } from "@repo/contracts";
import { Globe2, Pencil, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Placeholder } from "@/app/dashboard/placeholders";
import { Market, marketLabel } from "../start/preferences";
import { useMutation } from "./mutation";

const sources = {
  owner: "Set by owner",
  archive: "Web archive",
  search: "Search Console",
  site: "Published pages",
};
const date = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const zones = Intl.supportedValuesOf("timeZone");

export function TimeZoneField({
  timeZone,
  onChange,
}: {
  timeZone: string;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(timeZone);
  const options = new Set([selected, "UTC", ...zones]);
  if (
    query &&
    setupEdit.safeParse({ timeZone: query }).success &&
    !Array.from(options).some(
      (zone) => zone.toLowerCase() === query.toLowerCase(),
    )
  )
    options.add(query);
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>Time zone</Label>
      <Combobox<string>
        items={Array.from(options)}
        name="timeZone"
        onInputValueChange={(value) => setQuery(value.trim())}
        onValueChange={(value) => {
          if (!value) return;
          setSelected(value);
          onChange?.(value);
        }}
        value={selected}
        autoHighlight
      >
        <ComboboxTrigger
          id={id}
          render={<Button type="button" variant="outline" />}
          className="w-full min-w-0 justify-between font-normal"
        >
          <span className="truncate">
            <ComboboxValue />
          </span>
        </ComboboxTrigger>
        <ComboboxContent className="min-w-0">
          <ComboboxInput
            aria-label="Search time zones"
            placeholder="Search time zones"
            showTrigger={false}
          />
          <ComboboxEmpty>No matching time zones</ComboboxEmpty>
          <ComboboxList>
            {(zone: string) => (
              <ComboboxItem key={zone} value={zone}>
                {zone}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}

type Region = Pick<SetupState, "age" | "preferences">;

function LaunchDate({
  path,
  initial,
}: {
  path: string;
  initial: string | null;
}) {
  const [value, setValue] = useState(initial ?? "");
  const [result, setResult] = useState("");
  const { run, error, pending, clearError } = useMutation();
  function detect() {
    setResult("");
    run(async (send) => {
      const response = await send(
        path + "/launch-date",
        "POST",
        {},
        {
          SITE_UNVERIFIED: "Verify ownership to check the launch date.",
          SETUP_CHANGED: "The site changed. Refresh and try again.",
        },
      );
      const { launchedAt, source, atLeast }: SetupState["age"] =
        await response.json();
      if (!source || !launchedAt) {
        setResult(
          "No dated evidence was available. Enter a date or leave it blank.",
        );
        return;
      }
      const threshold = new Date(value);
      threshold.setUTCDate(threshold.getUTCDate() - 3);
      const earlier = !value || new Date(launchedAt) < threshold;
      if (earlier) setValue(launchedAt);
      setResult(
        sources[source] +
          " · " +
          (atLeast ? "on or before " : "") +
          date.format(new Date(launchedAt)) +
          (earlier
            ? ". Save to use this date."
            : ". Kept the current date. Detection only moves it back by more than three days."),
      );
    });
  }
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor="launch-date">Website launch date</Label>
      <div className="flex min-w-0 gap-2">
        <Input
          id="launch-date"
          name="launchDate"
          type="date"
          className="min-w-0"
          max={new Date().toISOString().slice(0, 10)}
          value={value}
          readOnly={pending}
          onChange={(e) => {
            clearError();
            setResult("");
            setValue(e.currentTarget.value);
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={detect}
        >
          <RefreshCw className={pending ? "motion-safe:animate-spin" : ""} />
          {pending ? "Checking…" : "Detect"}
        </Button>
      </div>
      {result && (
        <p role="status" className="text-xs text-muted-foreground">
          {result}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function RegionSettings({
  path,
  onSave,
}: {
  path: string;
  onSave: (region: Region) => void;
}) {
  const [region, setRegion] = useState<Region | null>();
  const [editing, edit] = useState(false);
  const [saved, setSaved] = useState(false);
  const { run, pending, error, clearError } = useMutation();
  const router = useRouter();
  const url = path + "/setup";
  const loading = region === undefined;
  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok) throw new Error();
        const { age, preferences }: Region = await response.json();
        if (!signal.aborted) setRegion({ age, preferences });
      } catch {
        if (!signal.aborted) setRegion(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [url, loading]);
  if (loading)
    return <Placeholder shape="form" label="Loading research settings" />;
  if (!region)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <p role="alert">Research settings could not be loaded.</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setRegion(undefined)}
        >
          Retry
        </Button>
      </div>
    );
  const { age, preferences } = region;
  const timeZone = preferences.timeZone || "UTC";
  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-3 border-t pt-4"
      aria-labelledby="research-settings"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Globe2 size={16} className="text-muted-foreground" />
        <h3 id="research-settings">Research settings</h3>
        {!editing && (
          <Button
            className="ml-auto"
            size="sm"
            variant="outline"
            aria-label="Edit research settings"
            onClick={() => {
              setSaved(false);
              edit(true);
            }}
          >
            <Pencil /> Edit
          </Button>
        )}
      </div>
      {editing ? (
        <form
          className="grid min-w-0 grid-cols-1 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const changes = {
              country: data.get("country"),
              language: data.get("language"),
              timeZone: data.get("timeZone"),
              launchDate: data.get("launchDate") || null,
            };
            run(async (send) => {
              const checked = setupEdit.safeParse(changes);
              if (!checked.success)
                throw new Error(
                  "Check the country, language, time zone and launch date.",
                );
              const response = await send(url, "PATCH", checked.data, {
                SETUP_MARKET: "Choose a supported country and language.",
                ARTICLE_ACTIVE:
                  "Wait for the current draft to finish before changing markets.",
              });
              const { age, preferences }: Region = await response.json();
              setRegion({ age, preferences });
              onSave({ age, preferences });
              edit(false);
              setSaved(true);
              router.refresh();
            });
          }}
        >
          <fieldset
            disabled={pending}
            className="grid min-w-0 grid-cols-1 gap-4"
          >
            <p>
              Changing the market or language retires unused ideas. Run research
              for the new market to get fresh measurements. Time zone changes
              only affect quiet days.
            </p>
            <Market initial={preferences} />
            <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
              <TimeZoneField timeZone={timeZone} />
              <LaunchDate path={url} initial={preferences.launchDate} />
            </div>
            <p>
              Leave the launch date blank to use the earliest available date
              from Search Console, web archives or published pages.
            </p>
            {error && <p role="alert">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  clearError();
                  edit(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Save research settings"}
              </Button>
            </div>
          </fieldset>
        </form>
      ) : (
        <dl className="grid gap-3 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">
              Market and language
            </dt>
            <dd className="mt-1 font-medium">{marketLabel(preferences)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Time zone</dt>
            <dd className="mt-1 font-medium">{timeZone}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">
              Website launch date
            </dt>
            <dd className="mt-1 font-medium">
              {age.launchedAt ? (
                <>
                  {age.atLeast && "On or before "}
                  {date.format(new Date(age.launchedAt))}
                </>
              ) : (
                "Unknown"
              )}
              {age.source && (
                <span className="block text-xs font-normal text-muted-foreground">
                  {sources[age.source]}
                </span>
              )}
            </dd>
          </div>
        </dl>
      )}
      {saved && <p role="status">Research settings saved.</p>}
    </section>
  );
}
