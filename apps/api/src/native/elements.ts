import { parse } from "@babel/parser";
import { load } from "cheerio";
import { marked } from "marked";

const tableLayout = `[data-article-table]{container-type:inline-size}
@container (max-width:36rem){
  [data-article-table] table,[data-article-table] tbody,[data-article-table] tr,[data-article-table] td{display:block;width:100%;min-width:0;box-sizing:border-box}
  [data-article-table] thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  [data-article-table] tr+tr{margin-block-start:1.25em}
  [data-article-table] td{white-space:normal;overflow-wrap:anywhere;text-align:start}
  [data-article-table] td::before{display:block;content:attr(data-heading);font-weight:bold}
}`;

export function responsiveTables(html: string) {
  if (!html.includes("<table")) return html;
  const doc = load(html, null, false);
  const tables = doc("table").filter((_, el) =>
    doc(el).parent().is("div[style]"),
  );
  if (!tables.length) return html;
  tables.each((_, el) => {
    const headings = doc(el).find("thead th").toArray();
    if (!headings.length) return;
    doc(el).parent().attr("data-article-table", "");
    doc(el)
      .find("tbody tr")
      .each((_, row) => {
        doc(row)
          .children("td")
          .each((index, cell) => {
            const heading = headings[index];
            if (heading)
              doc(cell).attr("data-heading", doc(heading).text().trim());
          });
      });
  });
  const first = doc("[data-article-table]").first();
  if (!first.length || doc("style[data-article-layout]").length) return html;
  first.before("<style data-article-layout>" + tableLayout + "</style>");
  return doc.html();
}

export function articleElements(markdown: string) {
  const doc = load(marked.parse(markdown, { async: false }), null, false);
  const sections: { id: string; title: string }[] = [];
  doc("h2").each((i, el) => {
    const id = "section-" + (i + 1);
    sections.push({ id, title: doc(el).text().trim() });
    doc(el).attr("id", id);
  });
  doc("table").each((_, el) => {
    doc(el).wrap('<div style="max-width:100%;overflow-x:auto"></div>');
  });
  return { html: doc.html(), sections };
}

export function retainProse(
  next: ReturnType<typeof articleElements>,
  previous: string,
) {
  const before = load(previous, null, false);
  const doc = load(next.html, null, false);
  for (const tag of [
    "p",
    "h2",
    "h3",
    "h4",
    "a",
    "ul",
    "ol",
    "li",
    "pre",
    "code",
    "img",
    "blockquote",
    "table",
    "th",
    "td",
  ]) {
    const samples = before(tag).toArray();
    for (const key of ["class", "style"]) {
      const values = samples.map((el) => before(el).attr(key));
      const common = new Set(values).size === 1 ? values[0] : undefined;
      doc(tag).each((i, el) => {
        const value = values[i] ?? common;
        if (
          !value ||
          doc(el).attr(key) ||
          (key === "style" && /url\s*\(|[\\@{}<>]|expression\s*\(/i.test(value))
        )
          return;
        doc(el).attr(key, value);
      });
    }
  }
  for (const heading of before("h2[id]").toArray()) {
    const id = before(heading).attr("id")!;
    if (/^section-\d+$/.test(id)) continue;
    const match = next.sections.filter(
      (s) => s.title === before(heading).text().trim(),
    );
    if (match.length !== 1) continue;
    doc("#" + match[0]!.id).attr("id", id);
    match[0]!.id = id;
  }
  const html = before("[data-article-table]").length
    ? responsiveTables(doc.html())
    : doc.html();
  return { html, sections: next.sections };
}

function sitemapResult(entries: string) {
  return (
    "existingEntries.concat(" +
    entries +
    ".filter(({url}) => !existingEntries.some(entry => entry.url === url)))"
  );
}

export function includeSitemapRoutes(source: string, urls: string[]) {
  const ast = parse(source, {
    sourceType: "module",
    plugins: ["typescript"],
    errorRecovery: true,
  });
  const exp = ast.program.body.find(
    (n) => n.type === "ExportDefaultDeclaration",
  );
  if (
    exp?.type !== "ExportDefaultDeclaration" ||
    exp.declaration.type !== "FunctionDeclaration" ||
    exp.declaration.params.length ||
    ast.errors?.length
  )
    return null;
  const fn = exp.declaration;
  const result = fn.body.body.at(-1);
  if (result?.type !== "ReturnStatement" || !result.argument || !fn.returnType)
    return null;
  const type = source.slice(fn.returnType.start!, fn.returnType.end!);
  if (!/^:\s*MetadataRoute\.Sitemap$/.test(type)) return null;
  const missing = new Set(urls);
  const output = result.argument;
  const entries = source.slice(output.start!, output.end!);
  if (fn.body.body.length === 2 && output.type === "CallExpression") {
    const filtered = output.arguments[0];
    if (
      filtered?.type !== "CallExpression" ||
      filtered.callee.type !== "MemberExpression"
    )
      return null;
    const list = filtered.callee.object;
    if (list.type !== "ArrayExpression") return null;
    const shape =
      source.slice(output.start!, list.start!) +
      "[]" +
      source.slice(list.end!, output.end!);
    const compact = (s: string) =>
      s
        .replace(/\s+/g, "")
        .replace(/,\)/g, ")")
        .replace("(entry)=>", "entry=>");
    if (compact(shape) !== compact(sitemapResult("[]"))) return null;
    for (const entry of list.elements) {
      if (entry?.type !== "ObjectExpression") return null;
      const property = entry.properties.find(
        (p) =>
          p.type === "ObjectProperty" &&
          !p.computed &&
          ((p.key.type === "Identifier" && p.key.name === "url") ||
            (p.key.type === "StringLiteral" && p.key.value === "url")),
      );
      if (
        property?.type !== "ObjectProperty" ||
        property.value.type !== "StringLiteral"
      )
        return null;
      missing.delete(property.value.value);
    }
    if (!missing.size) return source;
    const last = list.elements.at(-1);
    const offset = last ? last.end! : list.start! + 1;
    const added = [...missing].map((url) => JSON.stringify({ url })).join(",");
    return (
      source.slice(0, offset) + (last ? "," : "") + added + source.slice(offset)
    );
  }
  if (fn.body.body.length !== 1 || source.includes("existingEntries"))
    return null;
  const extra = JSON.stringify([...missing].map((url) => ({ url })));
  const replacement =
    "const existingEntries" +
    type +
    " = " +
    entries +
    ";\n  return " +
    sitemapResult(extra) +
    ";";
  return (
    source.slice(0, result.start!) + replacement + source.slice(result.end!)
  );
}
