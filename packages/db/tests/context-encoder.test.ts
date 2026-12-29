import { beforeAll, expect, test } from "bun:test";
import {
  contextEncoderReady,
  embeddingDimensions,
  encodeContext,
  warmContextEncoder,
} from "../src/context-encoder";

beforeAll(async () => {
  await Promise.all([warmContextEncoder(), warmContextEncoder()]);
  expect(contextEncoderReady()).toBeTrue();
}, 180_000);

function cosine(a: number[], b: number[]) {
  return a.reduce((sum, value, i) => sum + value * b[i]!, 0);
}

test("Local embeddings put paraphrases and translations ahead of unrelated text across batches", async () => {
  const texts = [
    "Cancel an annual membership",
    "End my yearly subscription",
    "Annuler mon abonnement annuel",
    "Fresh vegetables are available every Thursday.",
    "Tomorrow's meeting is postponed.",
    "La météo annonce de la pluie.",
    "今年のイベントは終了しました。",
    "The printer requires new ink.",
    "The fresh produce arrives weekly.",
  ];
  const vectors = await encodeContext(texts);
  expect(vectors).toHaveLength(texts.length);
  for (const row of vectors) {
    expect(row).toHaveLength(embeddingDimensions);
    expect(cosine(row, row)).toBeCloseTo(1, 4);
  }
  const unrelated = cosine(vectors[0]!, vectors[3]!);
  expect(cosine(vectors[0]!, vectors[1]!)).toBeGreaterThan(unrelated + 0.3);
  expect(cosine(vectors[0]!, vectors[2]!)).toBeGreaterThan(unrelated + 0.3);
  expect(cosine(vectors[3]!, vectors[8]!)).toBeGreaterThan(unrelated + 0.3);
  const query = await encodeContext([texts[8]!]);
  expect(cosine(query[0]!, vectors[8]!)).toBeGreaterThan(0.98);
  expect(await encodeContext([])).toEqual([]);
});
