import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function Choice({
  label,
  value,
  options,
  compact,
  change,
}: {
  label: string;
  value: string;
  compact?: boolean;
  options: { value: string; label: string }[];
  change: (v: string) => void;
}) {
  return (
    <div className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
      {!compact && label}
      <Select
        value={value}
        items={options}
        onValueChange={(v) => v && change(v)}
      >
        <SelectTrigger className="w-full text-foreground" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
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
