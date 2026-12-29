import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogDescription } from "@/components/ui/dialog";
import { Modal } from "../modal";

export function useDiscard(
  dirty: boolean,
  close: () => void,
  staysOpen?: (destination: string) => boolean,
) {
  const [leave, ask] = useState<string>();
  const router = useRouter();
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    function navigate(e: MouseEvent) {
      if (
        e.button !== 0 ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey ||
        !(e.target instanceof Element)
      )
        return;
      const anchor = e.target.closest<HTMLAnchorElement>("a[href]");
      if (
        !anchor ||
        anchor.closest("[data-visual-editor]") ||
        anchor.target ||
        anchor.hasAttribute("download") ||
        anchor.origin !== location.origin ||
        staysOpen?.(anchor.href)
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      ask(anchor.href);
    }
    function back(e: NavigateEvent) {
      if (
        e.navigationType !== "traverse" ||
        !e.destination.sameDocument ||
        !e.cancelable ||
        (e.destination.url && staysOpen?.(e.destination.url))
      )
        return;
      e.preventDefault();
      ask(e.destination.url ?? "");
    }
    window.addEventListener("beforeunload", warn);
    window.navigation?.addEventListener("navigate", back);
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.navigation?.removeEventListener("navigate", back);
      document.removeEventListener("click", navigate, true);
    };
  }, [dirty, staysOpen]);
  function discard() {
    ask(undefined);
    close();
    if (leave) router.push(leave);
  }
  return {
    open: leave !== undefined,
    request: () => (dirty ? ask("") : close()),
    cancel: () => ask(undefined),
    discard,
  };
}

export function DiscardDialog({
  guard,
  pending,
}: {
  guard: ReturnType<typeof useDiscard>;
  pending: boolean;
}) {
  if (!guard.open) return null;
  return (
    <Modal
      confirmation
      pending={pending}
      close={guard.cancel}
      title="Discard unsaved changes?"
    >
      <DialogDescription>
        Your changes will be lost. The saved version will stay unchanged.
      </DialogDescription>
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={pending} onClick={guard.cancel}>
          Keep editing
        </Button>
        <Button
          variant="destructive"
          disabled={pending}
          onClick={guard.discard}
        >
          Discard changes
        </Button>
      </div>
    </Modal>
  );
}
