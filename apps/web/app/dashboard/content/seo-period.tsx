import { overviewPeriods, type OverviewPeriod } from "@repo/contracts";
import { CalendarDays } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const labels: Record<OverviewPeriod, string> = {
  7: "7 days",
  30: "30 days",
  91: "3 months",
  365: "12 months",
  all: "All time",
};
export const ranges = overviewPeriods.map((value) => ({
  value,
  label: labels[value],
}));

export function SeoPeriod({
  label,
  value,
  onChange,
}: {
  label: string;
  value: OverviewPeriod;
  onChange: (value: OverviewPeriod) => void;
}) {
  return (
    <Select<OverviewPeriod>
      items={ranges}
      value={value}
      onValueChange={(period) => {
        if (period != null) onChange(period);
      }}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <CalendarDays className="size-3.5" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        {ranges.map((range) => (
          <SelectItem key={range.value} value={range.value}>
            {range.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
