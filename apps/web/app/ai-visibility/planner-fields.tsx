import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const trackLabels = {
  monitoring: "Track over time",
  experiment: "Test ideas",
} as const;

export function Choice({
  label,
  value,
  options,
  compact,
  placeholder,
  change,
}: {
  label: string;
  value: string | null;
  compact?: boolean;
  placeholder?: string;
  options: { value: string; label: string; detail?: string }[];
  change: (v: string) => void;
}) {
  return (
    <div className="grid min-w-0 max-w-full gap-1.5 text-xs text-muted-foreground">
      {!compact && label}
      <Select
        value={value}
        items={options.map(({ value, label, detail }) => ({
          value,
          label: detail ? label + " · " + detail : label,
        }))}
        onValueChange={(v) => v && change(v)}
      >
        <SelectTrigger className="w-full text-foreground" aria-label={label}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {options.map((opt) => (
            <SelectItem
              key={opt.value}
              value={opt.value}
              className={opt.detail ? "py-2" : undefined}
            >
              {opt.detail ? (
                <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-5 gap-y-0.5">
                  <span>{opt.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {opt.detail}
                  </span>
                </span>
              ) : (
                opt.label
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function Field({
  label,
  value,
  change,
  placeholder,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
      {label}
      <Input
        className="text-foreground"
        value={value}
        onChange={(e) => change(e.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
}

export function Tags({
  label,
  values,
  change,
}: {
  label: string;
  values: string[];
  change: (items: string[]) => void;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
      {label}
      <Input
        className="text-foreground"
        defaultValue={values.join(", ")}
        onChange={(e) =>
          change(
            e.target.value
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          )
        }
        placeholder="Separate with commas"
      />
    </label>
  );
}
