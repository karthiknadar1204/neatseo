import {
  ArrowRight,
  ArrowUpRight,
  FileText,
  GitPullRequest,
  KeyRound,
  Menu,
  SearchCheck,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Brand } from "./brand";
import { entryDestination } from "./entry";
import { GoogleSignIn } from "./google-sign-in";
import { guidePath, guides } from "./guides/collection";
import { ProductDemo } from "./landing-demo";
import { DomainCta } from "./start/domain-cta";
import styles from "./landing.module.css";

export const metadata = {
  title: "Neatseo | Automated SEO publishing for GitHub websites",
  description:
    "Find search opportunities, write source-backed articles and publish through GitHub with your own AI and keyword research keys.",
  alternates: { canonical: "/" },
};

const links = [
  ["#demo", "Product demo"],
  ["#how-it-works", "How it works"],
  ["#faq", "FAQ"],
] as const;

const steps = [
  {
    title: "Find the right topics",
    icon: SearchCheck,
    detail:
      "Neatseo reads your site and checks search demand against the pages you already have. New topics and page updates go into one queue.",
  },
  {
    title: "Write and check the draft",
    icon: FileText,
    detail:
      "Each draft starts with a plan and a set of sources. Neatseo checks claims, revises the text and flags anything that still needs attention.",
  },
  {
    title: "Publish through GitHub",
    icon: GitPullRequest,
    detail:
      "Neatseo builds the page in your site’s style and opens a pull request. Review changes yourself or enable automatic merging after checks pass.",
  },
];
const faq = [
  [
    "What does bring your own key mean?",
    "You connect your own AI and DataForSEO accounts. Your AI provider handles planning, writing and review. DataForSEO supplies keyword and ranking data. The providers charge your accounts directly for usage.",
  ],
  [
    "What happens when I check a website?",
    "Neatseo checks the public address, looks for a blog and identifies how the site is built. The check needs no API keys and makes no changes to your site. Continue with Google to save the result and finish setup.",
  ],
  [
    "Do I have to choose keywords?",
    "No. Neatseo uses your existing pages, keyword research and available Google Search Console data to plan topics. You can see why a topic was selected and change its priority in the queue.",
  ],
  [
    "Which websites can I publish to?",
    "Publishing works with supported websites whose source code lives on GitHub. You select the repository. Neatseo inspects how the site is built and checks that it can create a working preview before publishing.",
  ],
  [
    "Can I review articles before they go live?",
    "Yes. You can require approval for each draft and review the pull request on GitHub. If you enable automatic publishing, unresolved editorial or build issues still stop publication.",
  ],
  [
    "How do I see what’s working?",
    "Connect Google Search Console to track impressions, clicks and search positions. Compare individual pages and date ranges in Analytics as the data comes in.",
  ],
] as const;

function FeaturedGuide() {
  const guide = guides[0]!;
  return (
    <Link href={guidePath(guide.slug)} className={styles.guide}>
      <Image
        src="/beacon.svg"
        width={720}
        height={336}
        priority
        unoptimized
        alt=""
      />
      <span className={styles.caption}>
        <span>Sample article</span>
        <strong>{guide.title}</strong>
        <span>
          Read the guide <ArrowUpRight size={16} />
        </span>
      </span>
    </Link>
  );
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ home?: string }>;
}) {
  const [params, destination] = await Promise.all([
    searchParams,
    entryDestination(),
  ]);
  if (destination && params.home !== "1") redirect(destination);
  const setup = destination?.startsWith("/start");
  return (
    <div className={styles.page} id="top">
      <header className={styles.header}>
        <div>
          <a href="#top">
            <Brand />
          </a>
          <nav aria-label="Main">
            {links.map(([href, label]) => (
              <a key={href} href={href}>
                {label}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            {!destination && <GoogleSignIn variant="compact" />}
            {destination ? (
              <Link
                href={destination}
                prefetch={false}
                className={buttonVariants({
                  className: styles.cta,
                })}
              >
                {setup ? "Resume setup" : "Open dashboard"}
              </Link>
            ) : (
              <a
                href="#get-started"
                className={buttonVariants({
                  className: styles.cta,
                })}
              >
                Get started
              </a>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="Page menu"
                render={
                  <Button variant="ghost" size="icon" className={styles.menu} />
                }
              >
                <Menu />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {links.map(([href, label]) => (
                  <DropdownMenuItem
                    key={href}
                    render={<a href={href} />}
                    className="px-3 py-2.5"
                  >
                    {label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      <main>
        <section className={styles.hero}>
          <div className={styles.intro}>
            {destination && setup && (
              <Link
                prefetch={false}
                href={destination}
                className={styles.resume}
              >
                Continue your website setup <ArrowRight size={15} />
              </Link>
            )}
            <h1>Turn searches into articles.</h1>
            <p>
              Neatseo finds questions your customers ask, writes articles with
              sources and publishes them through GitHub.
            </p>
            <DomainCta />
            <div className={styles.terms}>
              <span>
                <KeyRound size={15} /> Bring your own keys
              </span>
              <span>
                <GitPullRequest size={15} /> Review before publishing
              </span>
            </div>
          </div>
          <FeaturedGuide />
        </section>
        <ProductDemo
          articles={guides.map(({ sections, ...guide }) => ({
            ...guide,
            excerpt: sections[0]!.text,
          }))}
        />
        <section className={styles.how} id="how-it-works">
          <h2>From a search to a published page</h2>
          <div className={styles.steps}>
            {steps.map(({ title, icon: Icon, detail }) => (
              <div key={title}>
                <Icon size={27} aria-hidden />
                <h3>{title}</h3>
                <p>{detail}</p>
              </div>
            ))}
          </div>
          <div className={styles.keys}>
            <KeyRound aria-hidden />
            <div>
              <h3>Use your own API keys</h3>
              <p>
                Connect an AI provider for writing and DataForSEO for research.
                You pay each provider directly and can see recorded usage in
                your dashboard.
              </p>
            </div>
          </div>
        </section>
        <section className={styles.faq} id="faq">
          <h2>Frequently asked questions</h2>
          <Accordion>
            {faq.map(([question, answer]) => (
              <AccordionItem key={question} value={question}>
                <AccordionTrigger className="items-center gap-4 py-5 text-base leading-snug tracking-tight hover:no-underline sm:text-lg">
                  {question}
                </AccordionTrigger>
                <AccordionContent className="max-w-prose pb-6 text-base leading-relaxed text-muted-foreground">
                  {answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>
        <section className={styles.finish}>
          <h2>Start with your website</h2>
          <a
            href="#get-started"
            className={buttonVariants({
              className: styles.cta,
              size: "lg",
            })}
          >
            Get started <ArrowRight />
          </a>
        </section>
      </main>
      <footer className={styles.footer}>
        <a href="#top">
          <Brand />
        </a>
        <a href="/status">System status</a>
        <a href="#top">Back to top ↑</a>
      </footer>
    </div>
  );
}
