import {
  extractSources,
  type AnalysisHistory,
  type AnalysisVersion,
  type Answer,
  type Capture,
} from "@repo/contracts";
import { useState } from "react";
import { time, usd } from "../providers/format";
import { AnswerText, Sources } from "./evidence";
import { Mentions } from "./mentions";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./checks.module.css";

type Props = {
  answer: Answer;
  capture: Capture | null;
  history: AnalysisHistory;
  initialRevision: number | null;
};

function Assessment({ version }: { version: AnalysisVersion }) {
  const { assessment, costMicros } = version;
  return (
    <>
      {assessment === "denied" && (
        <p role="status">
          Assessment denied. Tone and recommendation · <strong>Unknown</strong>.
        </p>
      )}
      {assessment === "pending" && <p role="status">Assessing mentions…</p>}
      {assessment === "unknown" && (
        <p>
          The assessment could not be confirmed. Tone and recommendation remain
          unknown.
        </p>
      )}
      {costMicros !== null && assessment !== "none" && (
        <p>Assessment cost · {usd(costMicros)}</p>
      )}
    </>
  );
}

export function Analysis({ answer, capture, history, initialRevision }: Props) {
  const [revision, select] = useState(initialRevision);
  const latest = history.versions[0];
  const version =
    history.versions.find((item) => item.revision === revision) ?? latest;
  const current = latest === version;
  return (
    <>
      <section id="answer" className={styles.card}>
        <h2>Answer</h2>
        <AnswerText answer={answer} mentions={version?.mentions ?? []} />
        {version && version.mentions.length > 0 && (
          <div className={css.roles}>
            {version.mentions.some((m) => !m.review && m.kind !== "domain") && (
              <span className={styles.good}>Confirmed mention</span>
            )}
            {version.mentions.some((m) => m.review) && (
              <span className={styles.warning}>Needs review</span>
            )}
            {version.mentions.some((m) => m.kind === "domain") && (
              <span className={styles.badge}>Domain reference</span>
            )}
          </div>
        )}
      </section>
      <section className={styles.card} aria-label="Brand mentions">
        <div className={ui.row}>
          <h2>Brand mentions</h2>
          {version && (
            <label className={css.versions}>
              Analysis version
              <select
                value={version.revision}
                onChange={(event) => {
                  select(Number(event.target.value));
                }}
              >
                {history.versions.map((item) => (
                  <option key={item.revision} value={item.revision}>
                    v{item.revision} · {time(item.createdAt)}
                    {item.revision === 1 && " · Original"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {version && (
          <p>
            Rule · {version.rule}
            {!current && " · Saved version"}
          </p>
        )}
        {history.pending && <p role="status">Analyzing saved answers…</p>}
        {!version && !history.pending && <p>No saved analysis yet.</p>}
        {version && (
          <>
            <Mentions
              version={version}
              text={answer.text}
              busy={history.pending}
              review={null}
            />
            <Assessment version={version} />
          </>
        )}
      </section>
      <Sources evidence={version ?? extractSources(answer, capture)} />
    </>
  );
}
