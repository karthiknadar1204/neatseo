import { Dashboard, type PageProps } from "../insights";

export const metadata = {
  title: "Visibility | Neatseo",
  robots: { index: false },
};

export default function Page({ searchParams }: PageProps) {
  return <Dashboard page="visibility" searchParams={searchParams} />;
}
