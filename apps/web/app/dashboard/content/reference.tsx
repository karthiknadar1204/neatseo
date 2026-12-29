import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

function external(url: string) {
  const link = URL.parse(url);
  return link &&
    ["https:", "http:"].includes(link.protocol) &&
    !link.username &&
    !link.password
    ? link
    : null;
}

export function Reference({
  url,
  children,
}: {
  url: string;
  children?: ReactNode;
}) {
  const link = external(url);
  if (!link) return <span>{children ?? url}</span>;
  return (
    <a
      className="text-chart-1 underline-offset-4 hover:underline"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children ?? link.hostname}
      <ArrowUpRight className="ml-0.5 inline size-3.5" />
    </a>
  );
}
