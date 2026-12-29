import { WorkspacePage, type PageProps } from "../../dashboard/view";

export const metadata = {
  title: "Settings | Neatseo",
  robots: { index: false },
};

export default async function Page(
  props: PageProps & { params: Promise<{ section: string }> },
) {
  return (
    <WorkspacePage
      searchParams={props.searchParams}
      path={"/settings/" + (await props.params).section}
    />
  );
}
