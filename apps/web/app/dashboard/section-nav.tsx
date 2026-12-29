import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type SectionLink = { label: string; href: string; active: boolean };

export function SectionNav({
  label,
  links,
}: {
  label: string;
  links: SectionLink[];
}) {
  return (
    <nav
      aria-label={label}
      className="flex min-w-0 gap-3 overflow-x-auto border-b sm:gap-6"
    >
      {links.map(({ label, href, active }) => (
        <Link
          key={label}
          prefetch={false}
          aria-current={active ? "page" : undefined}
          href={href}
          className={cn(
            buttonVariants({ variant: "ghost", size: "sm" }),
            "h-10 rounded-none border-x-0 border-t-0 border-b-2 px-0 text-muted-foreground hover:bg-transparent focus-visible:ring-inset aria-[current=page]:border-foreground aria-[current=page]:text-foreground max-sm:text-xs dark:hover:bg-transparent",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
