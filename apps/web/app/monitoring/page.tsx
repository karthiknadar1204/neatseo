import { Dashboard, type PageProps } from "../insights";

export const metadata = {
  title: "Monitoring | Neatseo",
  robots: { index: false },
};

export default function Page({ searchParams }: PageProps) {
  return <Dashboard page="home" searchParams={searchParams} />;
}
