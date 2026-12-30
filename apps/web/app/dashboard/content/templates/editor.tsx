import {
  pageTemplate,
  templateConflicts,
  templateCopy,
  templateLanguageIssue,
  templateLimits,
  type PageTemplate,
  type PageTemplates,
} from "@repo/contracts";
import { ArrowLeft, Check, Eye } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTemplateApproval } from "./approval";
import { Confirm } from "../controls";
import { DiscardDialog, useDiscard } from "../discard-edits";
import {
  formatNames,
  languages,
  selectTemplateLanguage,
  versionName,
} from "./labels";
import { Examples, Rules } from "./rules";
import { Sample, Structure, Writing } from "./writing";

const guidance: Partial<Record<keyof PageTemplate, string>> = {
  sections: `Enter ${templateLimits.minSections} to ${templateLimits.maxSections} distinct headings, each up to ${templateLimits.heading} characters, in Structure.`,
  cta: "Enter a single sentence for the call to action in Structure.",
  forbiddenPhrases: `In Rules, use up to ${templateLimits.forbiddenPhrases} distinct phrases with a maximum of ${templateLimits.phrase} characters each.`,
  requiredLinks: `In Rules, use up to ${templateLimits.requiredLinks} distinct HTTP or HTTPS links, one per line.`,
  evidence: "Add evidence requirements in Rules.",
  purpose: "Enter the purpose in Writing.",
  reader: "Enter the audience in Writing.",
  voice: "Describe the voice in Writing.",
  sample: "Add a sample paragraph in Writing.",
};

function nonempty(values: string[]) {
  return values.map((item) => item.trim()).filter(Boolean);
}

export function TemplateEditor({
  initial,
  data,
  back,
  path,
  saved,
}: {
  initial: PageTemplate;
  data: PageTemplates;
  back: string;
  path: string;
  saved: (data: PageTemplates) => void;
}) {
  const [template, set] = useState(initial);
  const [tab, select] = useState("Writing");
  const [confirm, ask] = useState(false);
  const [notice, notify] = useState("");
  const { approve, pending, error, clearError } = useTemplateApproval(path);
  const dirty = JSON.stringify(template) !== JSON.stringify(initial);
  const [nextLanguage, change] = useState<string>();
  const guard = useDiscard(dirty, () => {
    set(initial);
    if (nextLanguage) selectTemplateLanguage(nextLanguage);
  });
  const preview = {
    ...template,
    sections: nonempty(template.sections),
    forbiddenPhrases: nonempty(template.forbiddenPhrases),
    requiredLinks: nonempty(template.requiredLinks),
  };
  const parsed = pageTemplate.safeParse(preview);
  const badField = parsed.error?.issues[0]?.path[0] as keyof PageTemplate;
  const conflicts = templateConflicts(preview, data.disabledBlocks);
  const missing = template.examples.some(
    (url) =>
      !data.examples.some(
        (p) => p.language === template.language && p.url === url,
      ),
  );
  const lockedChange =
    initial.locked &&
    template.locked &&
    JSON.stringify(preview.sections) !== JSON.stringify(initial.sections);
  const invalid = !parsed.success
    ? (guidance[badField] ?? "Check the template fields.")
    : lockedChange
      ? "Uncheck Lock outline in Structure before changing a locked outline."
      : missing
        ? "Remove unavailable pages in Examples before approving."
        : (templateLanguageIssue(preview) ?? "");
  const fields = {
    template,
    data,
    update(changes: Partial<PageTemplate>) {
      notify("");
      set((value) => ({ ...value, ...changes }));
    },
  };
  const { format, language, version } = template;
  const next = version + 1;
  const label = formatNames[format];
  return (
    <div className="mx-auto grid max-w-6xl min-w-0 gap-5">
      <Link
        prefetch={false}
        href={back}
        className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Back to templates
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1>{label} template</h1>
            <Badge variant="secondary">{versionName(initial)}</Badge>
          </div>
          <p className="text-muted-foreground">
            {!version
              ? "This starter works automatically. Approve a custom version to set rules for future drafts."
              : "Changes apply to future drafts. Existing drafts keep their original version."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="min-[1180px]:hidden"
            variant="outline"
            onClick={() => {
              const target = document.getElementById("template-preview");
              target?.focus({ preventScroll: true });
              target?.scrollIntoView();
            }}
          >
            <Eye /> Preview
          </Button>
          {data.canEdit && (
            <Button
              disabled={
                pending ||
                !!invalid ||
                !!conflicts.length ||
                (!dirty && version > 0)
              }
              onClick={() => ask(true)}
            >
              <Check /> Approve template
            </Button>
          )}
        </div>
      </header>
      {notice && (
        <p role="status" className="text-primary">
          {notice}
        </p>
      )}
      {invalid && (dirty || version > 0) && <p role="alert">{invalid}</p>}
      {!!conflicts.length && (
        <div
          role="alert"
          className="grid gap-2 rounded-lg border border-destructive/40 p-3"
        >
          {conflicts.map((conflict) => (
            <p key={conflict}>{conflict}</p>
          ))}
          <div className="flex flex-wrap items-center gap-2 text-foreground">
            <p>
              Change the block or phrase in Rules, or edit the required text in
              Structure.
            </p>
            <Button variant="outline" size="sm" onClick={() => select("Rules")}>
              Review rules
            </Button>
          </div>
        </div>
      )}
      <div className="grid min-w-0 grid-cols-1 items-start gap-6 min-[1180px]:grid-cols-2 min-[1180px]:gap-10">
        <Tabs
          value={tab}
          onValueChange={(value) => select(String(value))}
          className="min-w-0 gap-5"
        >
          <TabsList
            aria-label="Template settings"
            className="h-auto w-full flex-wrap group-data-horizontal/tabs:h-auto"
          >
            {["Writing", "Structure", "Rules", "Examples"].map((name) => (
              <TabsTrigger key={name} value={name} className="h-8 text-[13px]">
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
          <fieldset disabled={!data.canEdit || pending} className="min-w-0">
            <TabsContent value="Writing" className="grid gap-4">
              <Writing
                {...fields}
                chooseLanguage={(language) => {
                  if (!dirty) return selectTemplateLanguage(language);
                  change(language);
                  guard.request();
                }}
              />
            </TabsContent>
            <TabsContent value="Structure" className="grid gap-5">
              <Structure {...fields} />
            </TabsContent>
            <TabsContent value="Rules" className="grid gap-4">
              <Rules {...fields} />
            </TabsContent>
            <TabsContent value="Examples" className="grid gap-4">
              <Examples {...fields} />
            </TabsContent>
          </fieldset>
        </Tabs>
        <Sample template={preview} data={data} />
      </div>
      <DiscardDialog
        guard={{
          ...guard,
          cancel() {
            change(undefined);
            guard.cancel();
          },
        }}
        pending={pending}
      />
      {confirm && parsed.success && (
        <Confirm
          title={"Approve version " + next}
          detail={[
            "Use this " +
              label.toLowerCase() +
              " template for future drafts in " +
              languages.of(language) +
              ".",
            template.locked
              ? "The outline will be locked to these exact headings."
              : "The writer may add sections between the required headings.",
            template.examples.length
              ? "Selected examples will be approved for writing guidance."
              : templateCopy(template).sample
                ? "The writer will use the sample paragraph for style."
                : "The writer will use the audience and voice guidance.",
          ].join(" ")}
          command={{ action: "approve", template: parsed.data } as const}
          pending={pending}
          error={error}
          close={() => {
            ask(false);
            clearError();
          }}
          submit={(command) =>
            approve(format, language, command, (version, updated) => {
              saved(updated);
              set(version);
              ask(false);
              notify(versionName(version) + " approved for future drafts.");
            })
          }
        />
      )}
    </div>
  );
}
