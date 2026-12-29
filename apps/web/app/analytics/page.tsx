import { WorkspacePage, type PageProps } from "../dashboard/view";

export const metadata = {
  title: "Analytics | Neatseo",
  robots: { index: false },
};

export default function Page(props: PageProps) {
  return <WorkspacePage searchParams={props.searchParams} path="/analytics" />;
}
