import type { Improvement } from "@repo/contracts";
import { FilePenLine, Link2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "../modal";
import { Reference } from "./reference";

export const improvements = {
  refresh: "Refresh page",
  decay: "Recover lost traffic",
  consolidate: "Consolidate coverage",
  differentiate: "Separate competing pages",
  orphan: "Connect orphan page",
  link: "Add internal links",
} satisfies Record<Improvement["kind"], string>;

export function ImprovementPlan({ item }: { item: Improvement }) {
  return (
    <div className="grid min-w-0 gap-5 text-sm wrap-anywhere">
      <section className="grid justify-items-start gap-2">
        <Badge variant="secondary">
          {item.contextCorrection
            ? "Check business facts"
            : improvements[item.kind]}
        </Badge>
        <p>{item.reason}</p>
        <Reference url={item.url}>{item.url}</Reference>
        {item.keyword && (
          <p className="text-muted-foreground">Search term · {item.keyword}</p>
        )}
      </section>
      {!!item.contextSections?.length && (
        <section className="grid gap-2 rounded-lg border bg-muted/30 p-4">
          <h3>Affected sections</h3>
          <ul className="grid list-disc gap-1.5 pl-4">
            {item.contextSections.map((section) => (
              <li key={section}>{section}</li>
            ))}
          </ul>
        </section>
      )}
      {item.evidence.length > 0 && (
        <section className="grid gap-2 border-t pt-4">
          <h3>{item.contextCorrection ? "Source changes" : "Evidence"}</h3>
          <ul className="grid list-disc gap-1.5 pl-4 text-muted-foreground">
            {item.evidence.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {item.related.length > 0 && (
        <section className="grid gap-2 border-t pt-4">
          <h3>Related pages</h3>
          {item.related.map((page) => (
            <div className="grid gap-1" key={page.url}>
              <p>{page.title}</p>
              <Reference url={page.url}>{page.url}</Reference>
              {page.keyword && (
                <p className="text-muted-foreground">{page.keyword}</p>
              )}
            </div>
          ))}
        </section>
      )}
      {item.links.length > 0 && (
        <section className="grid gap-2 border-t pt-4">
          <h3 className="flex items-center gap-2">
            <Link2 className="size-4" />
            Proposed internal links
          </h3>
          <ol className="grid gap-3">
            {item.links.map((link, index) => (
              <li
                className="grid gap-1 rounded-lg border bg-muted/30 p-3"
                key={index}
              >
                <p>
                  From <Reference url={link.from}>{link.from}</Reference>
                </p>
                <p>
                  To <Reference url={link.to}>{link.to}</Reference>
                </p>
                <p className="text-muted-foreground">
                  {link.anchor ? (
                    <>Link text · “{link.anchor}”</>
                  ) : (
                    "Use the page title in a related link."
                  )}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

export function ImprovementDetails({ item }: { item: Improvement }) {
  const [show, open] = useState(false);
  return (
    <>
      <Button
        size="xs"
        variant="link"
        className="h-auto px-0"
        onClick={() => open(true)}
      >
        <FilePenLine />
        Improvement plan
      </Button>
      {show && (
        <Modal
          title={item.title}
          close={() => open(false)}
          pending={false}
          wide
        >
          <ImprovementPlan item={item} />
        </Modal>
      )}
    </>
  );
}
