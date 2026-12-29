import { WorkspacePage, type PageProps } from "./view";

export const metadata = {
  title: "Overview | Neatseo",
  robots: { index: false },
};

export default function Page(props: PageProps) {
  return <WorkspacePage searchParams={props.searchParams} path="/dashboard" />;
}
