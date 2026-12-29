import Link from "next/link";
import { cookies } from "next/headers";
import { Brand } from "../../brand";
import { GoogleSignIn, ResumeWebsite } from "../../google-sign-in";
import styles from "../../auth.module.css";

export const metadata = {
  title: "Sign in | Neatseo",
  robots: { index: false },
};

export default async function SignInError({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const pending = (await cookies()).has("neatseo_setup");
  const { error } = await searchParams;
  const cancelled = error === "access_denied";
  const outdated = error === "state_mismatch" || error === "state_not_found";
  return (
    <main className={styles.error}>
      <Brand />
      <h1>{cancelled ? "Sign-in cancelled" : "We couldn’t sign you in"}</h1>
      <p>
        {cancelled
          ? "You can try again whenever you’re ready."
          : outdated
            ? "This sign-in link is out of date. If you started again in another tab, finish there. Otherwise, try again here."
            : "Please try signing in with Google again."}
      </p>
      <GoogleSignIn retry callbackURL={pending ? "/start" : "/"} />
      {pending && <ResumeWebsite />}
      <Link href="/">Back to home</Link>
    </main>
  );
}
