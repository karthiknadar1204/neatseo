"use client";

import type { ResearchReceipt } from "@repo/contracts";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { usd } from "./format";
import { RequestTrace } from "./trace";

const pageSize = 16;

type Receipt = ResearchReceipt & { label?: string };

function requests(receipts: Receipt[]) {
  const counts = new Map<string, number>();
  return receipts
    .map((r) => {
      const params = new URLSearchParams({ step: r.key, receipt: r.id });
      const key = params.toString();
      const attempt = counts.get(key) ?? 0;
      counts.set(key, attempt + 1);
      if (attempt) params.set("attempt", String(attempt));
      return { ...r, title: r.label ?? r.key, ref: params.toString() };
    })
    .sort((a, b) => {
      if (!a.startedAt || !b.startedAt)
        return Number(!!b.startedAt) - Number(!!a.startedAt);
      return a.startedAt.localeCompare(b.startedAt);
    });
}

function price(r: Receipt) {
  if (r.cached) return "Cached";
  return r.costMicros === null ? "Unknown cost" : usd(r.costMicros);
}

export function ProviderRequests({
  receipts,
  initialFilter,
  path,
}: {
  receipts: Receipt[];
  initialFilter: string;
  path: string | null;
}) {
  const query = useSearchParams();
  const [limit, setLimit] = useState(pageSize);
  const [filter, find] = useState(initialFilter);
  const trigger = useRef<HTMLButtonElement>(null);
  const needle = filter.trim().toLowerCase();
  const rows = requests(receipts).filter((r) =>
    [r.title, r.key, r.preview, r.provider, r.status, r.id, price(r)].some(
      (value) => value?.toLowerCase().includes(needle),
    ),
  );
  const position = path
    ? rows.findIndex((r) => r.ref === query.get("trace"))
    : -1;
  const selected = rows[position];

  function select(ref: string | null) {
    const url = new URL(location.href);
    if (ref) url.searchParams.set("trace", ref);
    else url.searchParams.delete("trace");
    if (selected) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="min-w-0 max-w-sm flex-1 max-sm:min-w-full">
          <InputGroupInput
            type="search"
            aria-label="Filter provider activity"
            value={filter}
            placeholder="Search requests, providers or IDs"
            onChange={(event) => {
              find(event.target.value);
              setLimit(pageSize);
            }}
          />
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
        </InputGroup>
        <span className="ml-auto text-xs text-muted-foreground" role="status">
          {Math.min(limit, rows.length)} of {rows.length}{" "}
          {needle ? "matching requests" : "requests"}
        </span>
      </div>
      {!rows.length ? (
        <p className="py-3 text-sm text-muted-foreground">
          No matching requests.
        </p>
      ) : (
        <Table aria-label="Provider requests" className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>Request</TableHead>
              <TableHead className="hidden w-1/4 md:table-cell">
                Provider
              </TableHead>
              <TableHead className="w-28 text-right">Cost</TableHead>
              {path && (
                <TableHead className="w-9">
                  <span className="sr-only">Trace</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, limit).map((r, i) => (
              <TableRow
                key={r.ref}
                className="group relative focus-within:bg-muted/50"
              >
                <TableCell className="py-3 wrap-anywhere whitespace-normal">
                  <span className="font-medium">{r.title}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    <span className="md:hidden">{r.provider} · </span>
                    <span className="capitalize">{r.status}</span>
                    {r.startedAt && !r.cached && (
                      <time dateTime={r.startedAt}>
                        {" "}
                        · {r.startedAt.slice(11, 19)} UTC
                      </time>
                    )}
                    {r.preview && (
                      <span className="mt-0.5 line-clamp-2 text-foreground/80">
                        {r.preview}
                      </span>
                    )}
                    {!path && " · " + r.id}
                  </span>
                </TableCell>
                <TableCell className="hidden wrap-anywhere whitespace-normal text-muted-foreground md:table-cell">
                  {r.provider}
                </TableCell>
                <TableCell className="text-right whitespace-normal tabular-nums">
                  {r.cached ? (
                    <Badge variant="outline">Cached</Badge>
                  ) : (
                    price(r)
                  )}
                </TableCell>
                {path && (
                  <TableCell className="px-0">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-haspopup="dialog"
                      aria-label={
                        "View trace for " + r.title + ", request " + (i + 1)
                      }
                      className="cursor-pointer text-muted-foreground after:absolute after:inset-0 group-hover:text-foreground"
                      onClick={(event) => {
                        trigger.current = event.currentTarget;
                        select(r.ref);
                      }}
                    >
                      <ChevronRight />
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {rows.length > limit && (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-center"
          onClick={() => setLimit(limit + pageSize)}
        >
          Show {Math.min(pageSize, rows.length - limit)} more requests
        </Button>
      )}
      <DetailSheet
        open={!!selected}
        onOpenChange={(open) => {
          if (!open && selected) select(null);
        }}
      >
        {selected && path && (
          <DetailContent
            finalFocus={trigger}
            className="data-[side=right]:sm:max-w-[min(92vw,42rem)]"
          >
            <DetailHeader>
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span className="mr-auto tabular-nums">
                  Request {position + 1} of {rows.length}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Previous request"
                  disabled={position === 0}
                  onClick={() => select(rows[position - 1]!.ref)}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Next request"
                  disabled={position === rows.length - 1}
                  onClick={() => select(rows[position + 1]!.ref)}
                >
                  <ChevronRight />
                </Button>
              </div>
              <SheetTitle aria-live="polite">{selected.title}</SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Badge variant="secondary" className="capitalize">
                  {selected.status}
                </Badge>
                <span>{selected.provider}</span>
                <span className="font-medium text-foreground tabular-nums">
                  {price(selected)}
                </span>
              </SheetDescription>
            </DetailHeader>
            <DetailBody key={path + selected.ref}>
              <RequestTrace url={path + "?" + selected.ref} />
            </DetailBody>
          </DetailContent>
        )}
      </DetailSheet>
    </div>
  );
}
