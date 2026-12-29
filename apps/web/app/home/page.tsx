import { WorkspacePage, type PageProps } from "../dashboard/view";

export const metadata = {
  title: "Overview | Neatseo",
  robots: { index: false },
};

export default function Page(props: PageProps) {
  return <WorkspacePage searchParams={props.searchParams} path="/home" />;
}
