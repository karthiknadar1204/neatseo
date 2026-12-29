import { Dashboard, type PageProps } from "../insights";

export const metadata = {
  title: "Reports & alerts | Neatseo",
  robots: { index: false },
  referrer: "no-referrer",
};

export default function Page({ searchParams }: PageProps) {
  return <Dashboard page="updates" searchParams={searchParams} />;
}
