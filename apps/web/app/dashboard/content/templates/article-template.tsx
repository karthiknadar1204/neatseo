import {
  canLockTemplate,
  templateCopy,
  templateHeadings,
  templateLanguage,
  type ArticleDetail,
  type PinnedTemplate,
} from "@repo/contracts";
import { LayoutList, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useTemplateApproval } from "./approval";
import { Confirm } from "../controls";
import { Reference } from "../reference";
import {
  blockNames,
  formatNames,
  languages,
  templateHref,
  versionName,
} from "./labels";

function PinnedRules({ template }: { template: PinnedTemplate }) {
  const { sections, cta } = templateCopy(template);
  const language = languages.of(template.language);
  return (
    <>
      {!!template.conflicts.length && (
        <section className="grid gap-1.5 rounded-lg border border-chart-4/30 p-3 text-chart-4">
          <h3>Rule conflicts</h3>
          {template.conflicts.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </section>
      )}
      <section className="grid gap-2">
        <h3>
          {!template.version
            ? "Suggested outline"
            : template.locked
              ? "Locked outline"
              : "Required sections"}
        </h3>
        {sections.length ? (
          <ol className="grid list-decimal gap-1 pl-5 marker:text-muted-foreground">
            {sections.map((section) => (
              <li key={section}>{section}</li>
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground">
            The writer chooses headings in {language} based on the topic and
            sources.
          </p>
        )}
      </section>
      <dl className="grid gap-4 border-t pt-4">
        {[
          ["Purpose", template.purpose],
          ["Audience", template.reader],
          ["Voice", template.voice],
          ["Evidence requirements", template.evidence],
          [
            "Required blocks",
            template.requiredBlocks.map((key) => blockNames[key]).join(", "),
          ],
          [
            "Optional blocks",
            template.optionalBlocks.map((key) => blockNames[key]).join(", "),
          ],
          [
            "Prohibited blocks",
            template.prohibitedBlocks.map((key) => blockNames[key]).join(", "),
          ],
          ["Forbidden phrases", template.forbiddenPhrases.join(" · ")],
          [
            "Call to action",
            template.prohibitedBlocks.includes("cta")
              ? ""
              : (cta ?? "Adapted to the topic in " + language),
          ],
        ].map(
          ([label, text]) =>
            text && (
              <div key={label}>
                <dt className="font-medium">{label}</dt>
                <dd className="text-muted-foreground">{text}</dd>
              </div>
            ),
        )}
        {!!template.requiredLinks.length && (
          <div>
            <dt className="font-medium">Required links</dt>
            {template.requiredLinks.map((url) => (
              <dd key={url}>
                <Reference url={url}>{url}</Reference>
              </dd>
            ))}
          </div>
        )}
      </dl>
    </>
  );
}

export function ArticleTemplate({
  article,
  base,
  path,
  reload,
}: {
  article: ArticleDetail;
  base: string;
  path: string;
  reload: () => void;
}) {
  const [locking, ask] = useState<number>();
  const [notice, notify] = useState("");
  const { approve, pending, error, clearError } = useTemplateApproval(path);
  const { template, writing, editorial, draft, plan } = article;
  const format = template?.format ?? article.format;
  const language =
    template?.language ?? templateLanguage(article.focus?.language ?? "");
  if (!format) return null;
  const version = template?.version ?? 0;
  const revision = editorial?.revisions.at(-1)?.revision;
  const current = article.currentTemplateVersion;
  const replaced = current !== undefined && current !== version;
  const eligible = canLockTemplate(article) && !notice && !!draft && !!revision;
  const label = formatNames[format];
  const examples = writing?.examples;
  return (
    <DetailSheet>
      <SheetTrigger
        render={
          <Button
            variant="link"
            size="xs"
            className="h-auto max-w-full px-0 text-left whitespace-normal wrap-anywhere"
          />
        }
      >
        <LayoutList /> {label}
        {template && " · " + versionName(template)}
      </SheetTrigger>
      <DetailContent className="data-[side=right]:sm:max-w-xl">
        <DetailHeader>
          <SheetTitle>{label} template</SheetTitle>
          <SheetDescription>
            {template
              ? "Pinned to this article · " +
                versionName(template) +
                " · " +
                languages.of(template.language)
              : "No template was applied to this article."}
          </SheetDescription>
        </DetailHeader>
        <DetailBody className="text-sm">
          <div className="grid justify-items-start gap-3">
            {notice ? (
              <p role="status" className="text-primary">
                {notice}
              </p>
            ) : (
              replaced && (
                <p>
                  Version {current} applies to future drafts. This article keeps
                  its original settings.
                </p>
              )
            )}
            {eligible && (
              <Button variant="outline" size="sm" onClick={() => ask(revision)}>
                <LockKeyhole /> Lock outline
              </Button>
            )}
            <Link
              className="text-primary hover:underline"
              prefetch={false}
              href={templateHref(base, format, language)}
            >
              View current template
            </Link>
          </div>
          <section className="grid gap-2 border-y py-4">
            <h3>Selected examples</h3>
            {examples?.length ? (
              examples.map((example) => (
                <div key={example.url}>
                  <Reference url={example.url}>
                    {example.title || example.url}
                  </Reference>
                  {example.reason && (
                    <p className="text-muted-foreground">{example.reason}</p>
                  )}
                </div>
              ))
            ) : template && !templateCopy(template).sample ? (
              <p>
                The writer follows the audience and voice guidance in{" "}
                {languages.of(template.language)}.
              </p>
            ) : template ? (
              <>
                <p>
                  No approved example matched. The writer used this sample for
                  style.
                </p>
                <blockquote
                  dir="auto"
                  className="border-l-2 pl-3 text-muted-foreground"
                >
                  {template.sample}
                </blockquote>
              </>
            ) : (
              <p className="text-muted-foreground">
                No examples were recorded.
              </p>
            )}
          </section>
          {template && <PinnedRules template={template} />}
          {locking && locking === revision && eligible && (
            <Confirm
              title="Lock outline as template"
              detail={
                "Use these exact headings from approved revision " +
                revision +
                " for future " +
                label.toLowerCase() +
                " drafts. Existing drafts stay unchanged."
              }
              command={{
                action: "lock",
                articleId: article.id,
                version,
                revision,
              }}
              pending={pending}
              error={error}
              close={() => {
                clearError();
                ask(undefined);
              }}
              submit={(command) =>
                approve(format, language, command, (version) => {
                  notify(versionName(version) + " locked for future drafts.");
                  ask(undefined);
                  reload();
                })
              }
            >
              <ol className="grid list-decimal gap-1 pl-5 marker:text-muted-foreground">
                {templateHeadings(draft.markdown, draft.faqHeading).map(
                  (heading) => (
                    <li key={heading}>{heading}</li>
                  ),
                )}
              </ol>
              {!version && plan && (
                <div className="grid gap-1.5">
                  <h3>Audience and sample</h3>
                  <p>{plan.reader}</p>
                  <p className="text-muted-foreground">{plan.introduction}</p>
                </div>
              )}
            </Confirm>
          )}
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
