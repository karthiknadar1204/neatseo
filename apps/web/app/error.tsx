"use client";
import { Button } from "@/components/ui/button";
import { Brand } from "./brand";
import styles from "./auth.module.css";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className={styles.error}>
      <Brand />
      <h1>Unable to load this page</h1>
      <p role="alert">Check your connection and try loading the page again.</p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
