import {
  pageFormats,
  starterTemplate,
  templateCopy,
  templateLimits,
} from "@repo/contracts";
import { LockKeyhole } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Choice } from "../../search/keywords/market";
import { Reference } from "../reference";
import {
  blockNames,
  formatNames,
  languages,
  localeOptions,
  selectedExample,
} from "./labels";
import type { Fields } from "./rules";

const styles = pageFormats.map((format) => {
  const { reader, voice, sample } = starterTemplate(format, "en");
  return {
    value: format,
    label: formatNames[format] + " starter",
    wording: { reader, voice, sample },
  };
});

export function Writing({
  template,
  update,
  data,
  chooseLanguage,
}: Fields & { chooseLanguage: (language: string) => void }) {
  const selected = styles.find(
    ({ wording }) =>
      wording.reader === template.reader &&
      wording.voice === template.voice &&
      wording.sample === template.sample,
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Language</h2>
        <Choice
          title="Language"
          options={localeOptions}
          value={template.language}
          choose={chooseLanguage}
        />
      </div>
      {template.language !== data.language && (
        <p className="text-chart-4">
          Your site uses {languages.of(data.language)}. Only drafts in{" "}
          {languages.of(template.language)} will use this version.
        </p>
      )}
      {template.language !== "en" && !template.version && (
        <p className="text-muted-foreground">
          Neatseo writes headings and calls to action in{" "}
          {languages.of(template.language)} for each topic. To use fixed
          wording, edit Structure.
        </p>
      )}
      <Label className="grid gap-2">
        Purpose
        <Textarea
          dir="auto"
          value={template.purpose}
          maxLength={templateLimits.purpose}
          onChange={(e) => update({ purpose: e.target.value })}
        />
      </Label>
      <div className="grid gap-2 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>Audience and voice</h2>
          <Choice<string>
            title="Audience and voice preset"
            options={
              selected
                ? styles
                : [{ value: "custom", label: "Custom" }, ...styles]
            }
            value={selected?.value ?? "custom"}
            choose={(format) => {
              const style = styles.find((item) => item.value === format);
              if (style) update(style.wording);
            }}
          />
        </div>
        <p className="text-[13px] text-muted-foreground">
          Choosing a starter replaces the audience, voice and sample below.
        </p>
      </div>
      <Label className="grid gap-2">
        Audience
        <Textarea
          dir="auto"
          value={template.reader}
          maxLength={templateLimits.reader}
          onChange={(e) => update({ reader: e.target.value })}
        />
      </Label>
      <Label className="grid gap-2">
        Voice
        <Textarea
          dir="auto"
          value={template.voice}
          maxLength={templateLimits.voice}
          onChange={(e) => update({ voice: e.target.value })}
        />
      </Label>
      <Label className="grid gap-2">
        Sample paragraph
        <Textarea
          dir="auto"
          value={template.sample}
          maxLength={templateLimits.sample}
          onChange={(e) => update({ sample: e.target.value })}
        />
      </Label>
      <p className="text-[13px] text-muted-foreground">
        {templateCopy(template).sample
          ? "The writer uses this sample when no approved examples match."
          : "Replace this example with your own text in " +
            languages.of(template.language) +
            " to guide the writer."}
      </p>
    </>
  );
}

export function Structure({ template, update }: Fields) {
  const required = template.requiredBlocks.includes("cta");
  const excluded = template.prohibitedBlocks.includes("cta");
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="template-sections">Required sections</Label>
        <p
          id="template-section-hint"
          className="text-[13px] text-muted-foreground"
        >
          Enter {templateLimits.minSections} to {templateLimits.maxSections}{" "}
          headings in order, one per line. Keep the FAQ separate.
        </p>
        <Textarea
          dir="auto"
          id="template-sections"
          aria-describedby="template-section-hint"
          value={template.sections.join("\n")}
          className="min-h-32 leading-7"
          onChange={(e) => update({ sections: e.target.value.split("\n") })}
        />
      </div>
      <div className="grid gap-2">
        <Label>
          <Checkbox
            checked={template.locked}
            onCheckedChange={(locked) => update({ locked })}
          />
          Lock outline
        </Label>
        <p className="text-[13px] text-muted-foreground">
          Require exactly these headings. With the outline unlocked, the writer
          may add sections between them.
        </p>
      </div>
      <div className="grid gap-2 border-t pt-4">
        <Label htmlFor="template-cta">Call to action</Label>
        <p className="text-[13px] text-muted-foreground">
          {excluded
            ? "The writer will omit this sentence while the block is prohibited in Rules."
            : required
              ? "Use this exact sentence before any FAQ."
              : "The writer can use this suggestion when relevant."}
        </p>
        <Textarea
          dir="auto"
          id="template-cta"
          value={template.cta}
          maxLength={templateLimits.cta}
          onChange={(e) => update({ cta: e.target.value })}
        />
      </div>
    </>
  );
}

export function Sample({ template, data }: Pick<Fields, "template" | "data">) {
  const example = selectedExample(template, data.examples);
  const { sections, cta, sample } = templateCopy(template);
  const language = languages.of(template.language);
  return (
    <Card
      id="template-preview"
      tabIndex={-1}
      className="min-w-0 scroll-mt-20 shadow-none min-[1180px]:sticky min-[1180px]:top-6 min-[1180px]:max-h-[calc(100dvh-3rem)] min-[1180px]:overflow-y-auto"
    >
      <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b">
        <h2>Live sample</h2>
        <Badge variant="outline">{languages.of(template.language)}</Badge>
      </CardHeader>
      <CardContent className="grid gap-5 leading-relaxed">
        <dl className="grid gap-2 text-[13px] text-muted-foreground">
          <div>
            <dt className="inline font-medium text-foreground">Audience · </dt>
            <dd className="inline">{template.reader}</dd>
          </div>
          <div>
            <dt className="inline font-medium text-foreground">Voice · </dt>
            <dd className="inline">{template.voice}</dd>
          </div>
        </dl>
        <div className="grid gap-4 border-t pt-5">
          <h3
            dir="auto"
            className="text-[21px] font-semibold leading-snug tracking-tight text-pretty"
          >
            {template.purpose}
          </h3>
          {example ? (
            <div className="grid gap-1.5">
              <span className="text-[13px] text-muted-foreground">
                Selected example ·{" "}
                <Reference url={example.url}>{example.title}</Reference>
              </span>
              {example.excerpt && (
                <blockquote dir="auto">{example.excerpt}</blockquote>
              )}
            </div>
          ) : sample ? (
            <div className="grid gap-1.5">
              <span className="text-[13px] text-muted-foreground">
                Sample paragraph
              </span>
              <p
                dir="auto"
                className="whitespace-pre-wrap text-[15px] leading-7 wrap-anywhere"
              >
                {sample}
              </p>
            </div>
          ) : (
            <p className="text-muted-foreground">
              The writer follows your audience and voice guidance in {language}.
            </p>
          )}
        </div>
        <div className="grid gap-3">
          <h3 className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {template.locked ? (
              <>
                <LockKeyhole className="size-3.5" />
                Locked outline
              </>
            ) : (
              "Required sections"
            )}
          </h3>
          {sections.length ? (
            <ol className="grid gap-2">
              {sections.map((heading, i) => (
                <li key={i} className="flex items-baseline gap-2.5">
                  <span
                    aria-hidden
                    className="grid size-6 shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-medium text-primary"
                  >
                    {i + 1}
                  </span>
                  <span dir="auto">{heading}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p>Headings follow the topic in {language}.</p>
          )}
        </div>
        {!template.prohibitedBlocks.includes("cta") && (
          <p dir="auto" className="border-s-2 border-primary ps-3 text-primary">
            {cta ?? "Adapted to the topic in " + language}
          </p>
        )}
        <p className="border-t pt-3 text-[13px] text-muted-foreground">
          Required blocks ·{" "}
          {template.requiredBlocks
            .map((block) => blockNames[block])
            .join(", ") || "None"}
        </p>
      </CardContent>
    </Card>
  );
}
