import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Brand } from "../../brand";
import { guides, guidePath } from "../collection";

type Props = { params: Promise<{ slug: string }> };
export function generateStaticParams() {
  return guides.map(({ slug }) => ({ slug }));
}
async function guideFor({ params }: Props) {
  const { slug } = await params;
  return guides.find((guide) => guide.slug === slug) ?? notFound();
}
export async function generateMetadata(props: Props) {
  const { title, summary } = await guideFor(props);
  return { title: title + " | Neatseo", description: summary };
}
export default async function Guide(props: Props) {
  const guide = await guideFor(props);
  return (
    <div className="mx-auto max-w-5xl px-5 sm:px-8">
      <header className="flex h-18 items-center justify-between border-b">
        <Link href="/?home=1">
          <Brand />
        </Link>
        <Link
          href="/?home=1#demo"
          className={buttonVariants({ variant: "ghost" })}
        >
          <ArrowLeft />
          Product demo
        </Link>
      </header>
      <main className="mx-auto max-w-[42rem] py-12 sm:py-20">
        <article>
          <Badge
            variant="outline"
            className="rounded-full px-3 py-1 text-chart-1"
          >
            {guide.category}
          </Badge>
          <h1 className="mt-5 text-4xl leading-[1.1] font-semibold text-balance sm:text-5xl">
            {guide.title}
          </h1>
          <p className="mt-6 text-xl leading-relaxed text-muted-foreground">
            {guide.summary}
          </p>
          {guide.sections.map((section) => (
            <section key={section.heading} className="mt-10">
              <h2 className="text-2xl">{section.heading}</h2>
              <p className="mt-3 text-lg leading-relaxed text-secondary-foreground">
                {section.text}
              </p>
            </section>
          ))}
        </article>
        <nav
          aria-label="More articles"
          className="mt-12 grid gap-3 border-t pt-8"
        >
          <h2>More guides</h2>
          {guides
            .filter((other) => other !== guide)
            .map((other) => (
              <Link
                key={other.slug}
                href={guidePath(other.slug)}
                className="flex items-center justify-between gap-4 py-1 text-base text-chart-1 hover:underline"
              >
                {other.title}
                <ArrowRight className="size-4 shrink-0" />
              </Link>
            ))}
        </nav>
      </main>
    </div>
  );
}
