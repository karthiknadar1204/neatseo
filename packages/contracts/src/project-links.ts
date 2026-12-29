export function projectHref(
  base: string,
  path: string,
  params?: Record<string, string> | URLSearchParams,
) {
  const source = new URLSearchParams(base.slice(base.indexOf("?") + 1));
  const query = new URLSearchParams();
  for (const key of ["workspace", "project"]) {
    const id = source.get(key);
    if (id) query.set(key, id);
  }
  for (const [key, value] of new URLSearchParams(params)) {
    if (
      key === "view"
        ? path === "/sources"
        : !["workspace", "project", "context", "article"].includes(key)
    )
      query.set(key, value);
  }
  return path + (query.size ? "?" + query : "");
}

export function articleHref(base: string, id: string, tab?: string) {
  return projectHref(
    base,
    "/articles/" + encodeURIComponent(id),
    tab ? { tab } : undefined,
  );
}
