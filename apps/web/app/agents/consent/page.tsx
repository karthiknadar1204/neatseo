import { resourceId } from "@repo/contracts";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { Brand } from "../../brand";
import { account, request } from "../../dashboard/api";
import { GoogleSignIn } from "../../google-sign-in";
import { Authorize, type Consent } from "./authorize";

export const metadata = {
  title: "Review project access | Neatseo",
  robots: { index: false },
  referrer: "no-referrer",
} as const;

function Unavailable({ retry }: { retry: boolean }) {
  return (
    <>
      <h1>{retry ? "Unable to load request" : "Request unavailable"}</h1>
      <p className="text-muted-foreground">
        {retry
          ? "Refresh this page to try again."
          : "This request may have expired or already been used. Start a new request from your client."}
      </p>
      <Link
        href="/dashboard"
        className={buttonVariants({ variant: "outline" })}
      >
        Back to dashboard
      </Link>
    </>
  );
}

type SetupIntent = "workspace" | "project" | undefined;

async function Access({ id, setup }: { id: string; setup: SetupIntent }) {
  const user = await account();
  if (!user)
    return (
      <>
        <h1>Sign in to review access</h1>
        <p className="text-muted-foreground">
          Use the Google account that owns the workspace. You can review the
          request before granting access.
        </p>
        <GoogleSignIn
          callbackURL={`/agents/consent?request=${id}${setup ? "&setup=" + setup : ""}`}
        />
      </>
    );
  const response = await request("/api/v1/agents/consent?request=" + id);
  if (!response?.ok)
    return <Unavailable retry={!!response && response.status >= 500} />;
  const consent: Consent = await response.json();
  return (
    <Authorize
      key={id}
      request={id}
      consent={consent}
      email={user.email}
      setup={setup}
    />
  );
}

export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ request?: string; setup?: string }>;
}) {
  const params = await searchParams;
  const id = resourceId.safeParse(params.request);
  const setup =
    params.setup === "workspace" || params.setup === "project"
      ? params.setup
      : undefined;
  return (
    <main className="mx-auto grid min-h-svh max-w-xl grid-cols-1 content-center gap-6 px-5 py-10">
      <div className="justify-self-center">
        <Brand />
      </div>
      <Card className="[--card-spacing:--spacing(5)] sm:[--card-spacing:--spacing(6)]">
        <CardContent className="grid min-w-0 grid-cols-1 gap-5 wrap-anywhere">
          {id.success ? (
            <Access id={id.data} setup={setup} />
          ) : (
            <Unavailable retry={false} />
          )}
        </CardContent>
      </Card>
    </main>
  );
}
