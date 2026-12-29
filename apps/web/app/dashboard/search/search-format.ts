export function propertyLabel(id: string) {
  return id.startsWith("sc-domain:")
    ? id.slice("sc-domain:".length) + " and all subdomains"
    : id;
}

export function amount(n: number | null) {
  return n === null
    ? "—"
    : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}
export const rate = (value: number | null) =>
  value === null ? "—" : amount(value * 100) + "%";
export function dateLabel(s: string) {
  return new Date(s).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
export const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
