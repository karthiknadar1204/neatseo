import { Skeleton } from "@/components/ui/skeleton";

function Rows({ count }: { count: number }) {
  return (
    <div className="divide-y rounded-xl border">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-4 p-4">
          <Skeleton className="size-7 shrink-0" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-3.5 w-3/4 max-w-sm" />
            <Skeleton className="h-3 w-1/2 max-w-44" />
          </div>
          <Skeleton className="h-4 w-14" />
        </div>
      ))}
    </div>
  );
}

function Week() {
  return (
    <div className="grid min-w-0 gap-4">
      <Skeleton className="h-5 w-36" />
      <div className="grid grid-cols-7 gap-1.5">
        {Array.from({ length: 7 }, (_, i) => (
          <Skeleton key={i} className="h-16" />
        ))}
      </div>
      <Rows count={2} />
    </div>
  );
}

type Shape =
  | "overview"
  | "article"
  | "calendar"
  | "queue"
  | "activity"
  | "articles"
  | "metrics"
  | "analytics"
  | "form"
  | "rows";

export function Placeholder({
  label,
  shape,
  heading = false,
}: {
  label: string;
  shape: Shape;
  heading?: boolean;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className="grid min-w-0 grid-cols-1 gap-5"
    >
      {heading && (
        <div className="flex items-center justify-between gap-3">
          <div className="grid min-w-0 flex-1 gap-3">
            <Skeleton className="h-7 w-40 max-w-full" />
            <Skeleton className="h-3.5 w-64 max-w-full" />
          </div>
          <Skeleton className="h-8 w-24" />
        </div>
      )}
      <Sections shape={shape} heading={heading} />
    </div>
  );
}

function Sections({ shape, heading }: { shape: Shape; heading: boolean }) {
  if (shape === "overview")
    return (
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_1.55fr]">
        <div className="grid gap-4">
          <Skeleton className="h-5 w-28" />
          <Rows count={3} />
        </div>
        <Week />
        <Rows count={3} />
        <Rows count={3} />
      </div>
    );
  if (shape === "article")
    return (
      <>
        <Skeleton className="h-9 w-3/4 max-w-2xl" />
        <Skeleton className="h-5 w-1/2 max-w-sm" />
        <div className="grid grid-cols-1 items-start gap-8 min-[1100px]:grid-cols-[1fr_17rem]">
          <div className="mx-auto grid w-full max-w-3xl gap-4">
            <Skeleton className="aspect-video" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
          <Rows count={3} />
        </div>
      </>
    );
  if (shape === "analytics" || shape === "metrics")
    return (
      <>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <div className="grid gap-2" key={i}>
              <Skeleton className="h-3 w-2/5" />
              <Skeleton className="h-5 w-2/3" />
            </div>
          ))}
        </div>
        {shape === "analytics" && <Skeleton className="h-48 rounded-xl" />}
      </>
    );
  if (shape === "form")
    return (
      <div className="grid gap-4 rounded-xl border p-5">
        <Skeleton className="h-4 w-1/3 max-w-44" />
        <Skeleton className="h-3 w-3/4 max-w-md" />
        <Skeleton className="h-9 w-full max-w-lg" />
      </div>
    );
  return (
    <>
      {(shape === "queue" || shape === "calendar" || shape === "articles") && (
        <Skeleton className="h-8 w-full max-w-sm" />
      )}
      {shape === "calendar" ? <Week /> : <Rows count={heading ? 6 : 4} />}
    </>
  );
}
