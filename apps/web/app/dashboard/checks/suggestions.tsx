import type { Decision, Proposals } from "@repo/contracts";
import { title } from "../library/fields";
import styles from "../library/library.module.css";

type Props = {
  proposals: Proposals;
  decision: Decision | null;
};

function Result({ accepted }: { accepted: boolean }) {
  return (
    <span className={accepted ? styles.good : styles.badge}>
      {accepted ? "Accepted" : "Rejected"}
    </span>
  );
}

export function Suggestions({ proposals, decision }: Props) {
  const { variation, items } = proposals;
  const first = items[0]!;
  return (
    <div className={styles.stack}>
      {variation ? (
        <section className={styles.card}>
          <h2>{first.topic}</h2>
          <p>
            {first.product} · {first.buyer}
          </p>
          <p>
            {items.length} unique{" "}
            {items.length === 1 ? "question" : "questions"} from{" "}
            {variation.count} requested.
          </p>
        </section>
      ) : (
        <section className={styles.card}>
          <h2>Company details</h2>
          <strong>{proposals.company}</strong>
          <p>{proposals.description}</p>
          {decision && (
            <div>
              <Result accepted={decision.company} />
            </div>
          )}
        </section>
      )}
      <section className={styles.card}>
        <h2>Suggested questions</h2>
        {proposals.items.map((item, index) => (
          <div key={index} className={styles.inset}>
            <strong>{item.question}</strong>
            {item.specificity ? (
              <div>
                <span className={styles.badge}>{title(item.specificity)}</span>
              </div>
            ) : (
              <>
                <p>Product · {item.product}</p>
                <p>Buyer · {item.buyer}</p>
                <p>Topic · {item.topic}</p>
                {item.competitor && <p>Competitor · {item.competitor}</p>}
                <p>Evidence · {item.evidence}</p>
              </>
            )}
            {decision && (
              <div>
                <Result accepted={decision.accepted.includes(index)} />
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
