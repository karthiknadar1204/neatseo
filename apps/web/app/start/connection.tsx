import type { ReactNode } from "react";

export function ConnectionList({ children }: { children: ReactNode }) {
  return (
    <div className="@container/connections min-w-0 divide-y border-y">
      {children}
    </div>
  );
}

export function ConnectionRow({
  icon,
  title,
  status,
  action,
  children,
}: {
  icon: ReactNode;
  title: string;
  status?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 py-4 wrap-anywhere @xl/connections:grid-cols-[auto_minmax(0,1fr)_auto] @xl/connections:gap-x-4 @xl/connections:gap-y-1 @xl/connections:py-5"
    >
      <span
        aria-hidden
        className="grid size-9 place-items-center self-start rounded-lg bg-muted text-foreground @xl/connections:row-span-2 @xl/connections:size-10 [&>svg]:size-5"
      >
        {icon}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        {status}
      </div>
      <div className="col-span-full grid min-w-0 gap-2 text-[13px] leading-relaxed text-muted-foreground @xl/connections:col-span-1 @xl/connections:col-start-2">
        {children}
      </div>
      {action && (
        <div className="col-span-full flex min-w-0 flex-wrap items-center gap-2 @xl/connections:col-span-1 @xl/connections:col-start-3 @xl/connections:row-span-2 @xl/connections:row-start-1">
          {action}
        </div>
      )}
    </section>
  );
}
