import {
  templateBlocks,
  templateLimits,
  type PageTemplate,
  type PageTemplates,
  type TemplateBlock,
} from "@repo/contracts";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Choice } from "../../search/keywords/market";
import { Reference } from "../reference";
import { blockNames, languages } from "./labels";

export type Fields = {
  template: PageTemplate;
  update: (changes: Partial<PageTemplate>) => void;
  data: PageTemplates;
};

const categories = [
  { value: "requiredBlocks", label: "Required" },
  { value: "optionalBlocks", label: "Optional" },
  { value: "prohibitedBlocks", label: "Prohibited" },
] as const;

function adjustBlocks(
  template: PageTemplate,
  block: TemplateBlock,
  category: (typeof categories)[number]["value"],
) {
  function list(key: typeof category) {
    const rest = template[key].filter((item) => item !== block);
    return key === category ? [...rest, block] : rest;
  }
  return {
    requiredBlocks: list("requiredBlocks"),
    optionalBlocks: list("optionalBlocks"),
    prohibitedBlocks: list("prohibitedBlocks"),
  };
}

export function Rules({ template, update, data }: Fields) {
  return (
    <>
      <div className="grid gap-1">
        <h2>Content blocks</h2>
        <p className="text-[13px] text-muted-foreground">
          Site rules take priority over templates, audience and language
          guidance, writer preferences and the brief.
        </p>
      </div>
      <div className="divide-y">
        {templateBlocks.map((block) => (
          <div
            key={block}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              {blockNames[block]}
              {data.disabledBlocks.includes(block) && (
                <Badge variant="outline">Disabled on site</Badge>
              )}
            </div>
            <Choice
              title={blockNames[block] + " block"}
              options={[...categories]}
              value={
                categories.find(({ value }) => template[value].includes(block))!
                  .value
              }
              choose={(value) => update(adjustBlocks(template, block, value))}
            />
          </div>
        ))}
      </div>
      <Label className="grid gap-2">
        Evidence requirements
        <Textarea
          dir="auto"
          value={template.evidence}
          maxLength={templateLimits.evidence}
          onChange={(e) => update({ evidence: e.target.value })}
        />
      </Label>
      <Label className="grid gap-2">
        Required links
        <Textarea
          dir="auto"
          value={template.requiredLinks.join("\n")}
          placeholder="One URL per line"
          onChange={(e) =>
            update({ requiredLinks: e.target.value.split("\n") })
          }
        />
      </Label>
      <Label className="grid gap-2">
        Forbidden phrases
        <Textarea
          dir="auto"
          value={template.forbiddenPhrases.join("\n")}
          placeholder="One phrase per line"
          onChange={(e) =>
            update({ forbiddenPhrases: e.target.value.split("\n") })
          }
        />
      </Label>
    </>
  );
}

export function Examples({ template, update, data }: Fields) {
  const [search, setSearch] = useState("");
  const { examples, language } = template;
  const pages = data.examples.filter((p) => p.language === language);
  const available = new Set(pages.map((p) => p.url));
  const query = search.trim().toLowerCase();
  const matches = pages.filter(
    (p) =>
      !query ||
      [p.title, p.url].some((text) => text.toLowerCase().includes(query)),
  );
  function remove(url: string) {
    update({ examples: examples.filter((value) => value !== url) });
  }
  return (
    <>
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>Writing examples</h2>
          <Badge variant="secondary" role="status">
            {examples.length} selected
          </Badge>
        </div>
        <p className="text-[13px] text-muted-foreground">
          Select up to {templateLimits.examples} pages that match this format.
          Approval lets the writer use their text as style guidance. Facts still
          need separate evidence.
        </p>
      </div>
      {examples
        .filter((url) => !available.has(url))
        .map((url) => (
          <Label key={url} className="items-start leading-normal">
            <Checkbox checked onCheckedChange={() => remove(url)} />
            <span>
              {url}{" "}
              <span className="text-chart-4">
                Unavailable for this language. Uncheck to remove.
              </span>
            </span>
          </Label>
        ))}
      {!pages.length ? (
        <p className="rounded-lg border border-dashed p-4 leading-relaxed text-muted-foreground">
          No eligible pages in {languages.of(language)}. Edit the sample
          paragraph in Writing to set the style for this format.
        </p>
      ) : (
        <>
          <Input
            dir="auto"
            type="search"
            placeholder="Search pages by title or URL"
            aria-label="Search examples"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {!matches.length && <p>No matching pages. Try another search.</p>}
          <div className="grid max-h-96 min-w-0 divide-y overflow-y-auto px-1">
            {matches.map(({ url, title, reason }) => {
              const selected = examples.includes(url);
              return (
                <div key={url} className="grid min-w-0 gap-1.5 py-3">
                  <Label className="items-start leading-snug">
                    <Checkbox
                      className="mt-0.5"
                      checked={selected}
                      disabled={
                        !selected && examples.length >= templateLimits.examples
                      }
                      onCheckedChange={(checked) =>
                        checked
                          ? update({ examples: [...examples, url] })
                          : remove(url)
                      }
                    />
                    {title || url}
                  </Label>
                  <div className="grid min-w-0 gap-1 pl-6 text-xs text-muted-foreground">
                    <Reference url={url}>{url}</Reference>
                    <span>{reason}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
