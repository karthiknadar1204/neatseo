"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import { Info } from "lucide-react";
import { useEffect, useId, useState } from "react";

export function MetricHelp({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const description = useId();
  useEffect(() => {
    if (!open) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopPropagation();
      setOpen(false);
    }
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [open]);
  return (
    <Tooltip.Root open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger
        type="button"
        aria-label={label + " unavailable. Learn why"}
        aria-describedby={open ? description : undefined}
        delay={150}
        closeOnClick={false}
        onClick={() => setOpen(true)}
        className="-my-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-primary focus-visible:text-primary data-popup-open:text-primary"
      >
        <Info className="size-3.5" />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner
          sideOffset={6}
          collisionPadding={12}
          className="z-[60]"
        >
          <Tooltip.Popup
            id={description}
            role="tooltip"
            className="max-w-[min(17rem,var(--available-width))] rounded-lg border bg-secondary px-3 py-2 text-xs leading-relaxed text-secondary-foreground shadow-lg"
          >
            {text}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
