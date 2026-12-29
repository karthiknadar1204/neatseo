import { WorkspacePage, type PageProps } from "../../dashboard/view";

export const metadata = {
  title: "Article | Neatseo",
  robots: { index: false },
};

export default async function Page(
  props: PageProps & { params: Promise<{ id: string }> },
) {
  return (
    <WorkspacePage
      searchParams={props.searchParams}
      path="/articles"
      article={(await props.params).id}
    />
  );
}
