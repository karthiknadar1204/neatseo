import { Skeleton } from "@/components/ui/skeleton";
export default function Loading() {
  return (
    <main
      className="grid gap-6 p-6"
      aria-label="Loading AI visibility"
      aria-busy
    >
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-10 w-full max-w-xl" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-32" />
        ))}
      </div>
      <Skeleton className="h-72" />
    </main>
  );
}
