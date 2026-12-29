import { load } from "cheerio";
import { marked } from "marked";
import { NativeWriteError } from "./write-content";

const render = (body: string) =>
  load(marked.parse(body, { async: false }), null, false);
const destination = (ref: string, url: string) => {
  const link = URL.parse(ref, url);
  if (!link)
    throw new NativeWriteError(
      "The original page contains a link that cannot be verified.",
    );
  const host = link.hostname.replace(/^www\./, "");
  if (host === new URL(url).hostname.replace(/^www\./, ""))
    link.hostname = host;
  return link.href;
};

export function preserveContent(
  original: string,
  revision: string,
  url: string,
) {
  const before = render(original);
  const after = render(revision);
  const links = new Set(
    after("a[href]")
      .toArray()
      .map((a) => destination(after(a).attr("href")!, url)),
  );
  if (
    before("a[href]")
      .toArray()
      .some((a) => !links.has(destination(before(a).attr("href")!, url)))
  )
    throw new NativeWriteError(
      "The revision removes an existing destination. Preserve its working links before rebuilding.",
    );
  const ids = new Set(
    after("[id]")
      .toArray()
      .map((el) => after(el).attr("id")),
  );
  const examples = new Set(
    after("pre")
      .toArray()
      .map((el) => after(el).text().trim()),
  );
  if (
    before("form,iframe,video,audio,button,script,input,details,[data-action]")
      .length ||
    before("[id]")
      .toArray()
      .some((el) => !ids.has(before(el).attr("id"))) ||
    before("pre")
      .toArray()
      .some((el) => !examples.has(before(el).text().trim())) ||
    before("img").length > after("img").length
  )
    throw new NativeWriteError(
      "Keep the existing examples, media, section destinations and interactive controls intact.",
    );
}
