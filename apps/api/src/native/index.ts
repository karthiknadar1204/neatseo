import type { NativeImplementation } from "@repo/contracts";
import { posix } from "node:path";
import { projectStack, scope, withSharedUI, type Project } from "./project";
import { editorial, pageMap } from "./routes";
import { conventions } from "./conventions";
import { markdown } from "./markdown";
import { findStore } from "./stores";

type Articles = NativeImplementation["articles"];

function articles(
  map: ReturnType<typeof pageMap>,
  prefix: string,
  paths: string[],
  files: ReadonlyMap<string, string>,
  pages: Project["pages"],
  directory: string | undefined,
  selected: ReadonlySet<string> | undefined,
): { articles: Articles; articleRoutes: string[] } {
  const { patterns, sections, forwarded, dynamic, specialist } = map;
  const base = {
    directory: null,
    pattern: null,
    template: null,
    frontmatter: [],
    dated: false,
    bodyHeading: false,
    store: null,
  };
  function unresolved(reason: string): {
    articles: Articles;
    articleRoutes: string[];
  } {
    return {
      articles: { ...base, kind: "uncertain", reason },
      articleRoutes: [],
    };
  }
  const active = patterns.filter((p) => !specialist.has(p.base));
  const candidates = directory
    ? paths.filter(
        (path) =>
          posix.dirname(path) === directory ||
          (posix.dirname(posix.dirname(path)) === directory &&
            /\/(?:index|page)\.(?:mdx?|markdown)$/i.test(path)),
      )
    : paths;
  const folder = markdown(candidates, files, prefix, active);
  if (directory) {
    if (
      folder?.directory !== directory ||
      !folder.pattern ||
      !folder.routes.length ||
      !files.has(folder.template)
    )
      return unresolved(
        "The selected folder needs article files matching public URLs. Check the folder or restore automatic detection.",
      );
    const { routes, ...details } = folder;
    return {
      articles: { ...base, ...details },
      articleRoutes: routes.slice(0, 8),
    };
  }
  const { matches, mixed } = findStore(
    active,
    selected
      ? new Map([...files].filter(([path]) => selected.has(path)))
      : files,
    pages,
  );
  const hit = matches[0];
  if (mixed || (hit && folder?.pattern === hit.pattern))
    return unresolved(
      "Multiple sources or URL patterns match the same content. Recheck the article collection.",
    );
  if (hit) {
    return {
      articles: {
        ...base,
        kind: "structured",
        directory: posix.dirname(hit.store.path),
        pattern: hit.pattern,
        template:
          dynamic.get(posix.dirname(hit.pattern.replace(/\/$/, ""))) ?? null,
        store: hit.store,
        reason:
          "The article collection contains published slugs and consistent title fields.",
      },
      articleRoutes: hit.routes.slice(0, 8),
    };
  }
  if (folder?.pattern) {
    const { routes, ...details } = folder;
    return {
      articles: { ...base, ...details },
      articleRoutes: routes.slice(0, 8),
    };
  }
  const section = [...sections];
  if (section.length > 1)
    return unresolved(
      "Several article sections are present. Confirm which template serves the published content.",
    );
  if (section[0]) {
    const [route, detail] = section[0];
    if (!detail.listing)
      return unresolved("Multiple listings link to this article section.");
    return {
      articles: {
        ...base,
        kind: "pages",
        directory: posix.dirname(detail.index),
        ...(route !== detail.listing && { listing: detail.listing }),
        pattern: route + "/{slug}",
        template: detail.template,
        reason: "An existing section links to native article pages.",
      },
      articleRoutes: detail.examples.slice(0, 8),
    };
  }
  if ([...forwarded].some((path) => editorial.test(path))) {
    return {
      articles: {
        ...base,
        kind: "forwarded",
        reason:
          "A hosting rule forwards an editorial route. Preserve the existing route and choose a separate native location.",
      },
      articleRoutes: [],
    };
  }
  if (folder) {
    const { routes, ...details } = folder;
    return { articles: { ...base, ...details }, articleRoutes: routes };
  }
  if (
    active.some((p) => editorial.test(p.base)) ||
    [...dynamic.keys()].some((route) => editorial.test(route))
  )
    return unresolved(
      "Article routes exist, but their source could not be verified. Reinspect the collection before writing.",
    );
  return {
    articles: {
      ...base,
      kind: "none",
      reason: specialist.size
        ? "Specialized content does not establish a general article template."
        : "No supported article destination was found.",
    },
    articleRoutes: [],
  };
}

export function analyzeImplementation(
  project: Project,
  selected?: ReadonlySet<string>,
): NativeImplementation {
  const { prefix, paths, files } = scope(project);
  const map = pageMap(project, prefix, paths, files);
  const { articles: collection, articleRoutes } = articles(
    map,
    prefix,
    paths,
    files,
    project.pages,
    project.directory,
    selected,
  );
  if (collection.template) map.templates.push(collection.template);
  const ui = withSharedUI(project, paths, files, map.templates);
  return {
    root: project.root,
    ...projectStack(project, prefix, paths),
    articles: collection,
    articleRoutes,
    exampleRoutes: map.examples.slice(0, 6),
    suggestedRoute:
      collection.kind === "none" || collection.kind === "forwarded"
        ? map.suggestedRoute
        : null,
    occupied: [...map.occupied].sort().slice(0, 100),
    forwarded: [...map.forwarded].sort().slice(0, 24),
    internalLinks: [...map.internalLinks].slice(0, 24),
    ...conventions(ui.paths, ui.files),
  };
}
