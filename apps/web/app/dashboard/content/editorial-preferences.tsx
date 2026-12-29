import {
  setupEdit,
  type SetupPreferences,
  type SetupState,
} from "@repo/contracts";
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  authorError,
  EditorialFields,
  editorialValues,
} from "../../start/preferences";
import { Modal } from "../modal";
import { useMutation } from "../mutation";

export function EditorialPreferences({
  path,
  preferences,
  refresh,
}: {
  path: string;
  preferences?: SetupPreferences;
  refresh: () => void;
}) {
  const [initial, set] = useState<SetupPreferences>();
  const { run, error, pending, clearError } = useMutation();
  const url = path.replace(/\/content$/, "/setup");
  return (
    <>
      <Button
        variant={preferences ? "outline" : "ghost"}
        className={
          preferences ? undefined : "text-muted-foreground @max-xl:size-8"
        }
        title="Editorial preferences"
        size="sm"
        disabled={pending}
        onClick={() => {
          clearError();
          if (preferences) return set(preferences);
          run(async () => {
            const response = await fetch(url, {
              cache: "no-store",
              redirect: "error",
            });
            if (!response.ok)
              throw new Error("Could not load editorial preferences.");
            const setup: SetupState = await response.json();
            set(setup.preferences);
          });
        }}
      >
        {preferences ? (
          "Edit preferences"
        ) : (
          <>
            <SlidersHorizontal />{" "}
            <span className="@max-xl:sr-only">Editorial preferences</span>
          </>
        )}
      </Button>
      {!initial && error && <p role="alert">{error}</p>}
      {initial && (
        <Modal
          title="Editorial preferences"
          pending={pending}
          close={() => {
            clearError();
            set(undefined);
          }}
        >
          <form
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              const values = editorialValues(
                new FormData(event.currentTarget),
                initial,
              );
              const changes = Object.fromEntries(
                Object.entries(values).filter(
                  ([key, value]) =>
                    JSON.stringify(initial[key as keyof typeof values]) !==
                    JSON.stringify(value),
                ),
              );
              run(async (send) => {
                const parsed = setupEdit.safeParse(changes);
                if (!parsed.success)
                  throw new Error(
                    parsed.error.issues[0]?.path[0] === "author"
                      ? authorError
                      : "Keep at least two article types enabled.",
                  );
                if (Object.keys(changes).length) {
                  await send(url, "PATCH", parsed.data);
                  refresh();
                }
                set(undefined);
              });
            }}
          >
            <EditorialFields initial={initial} />
            <p className="text-sm text-muted-foreground">
              When review is off, future drafts that pass all required checks
              are approved automatically. Drafts already waiting still need a
              decision.
            </p>
            {error && <p role="alert">{error}</p>}
            <Button disabled={pending} type="submit">
              {pending ? "Saving…" : "Save editorial preferences"}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
