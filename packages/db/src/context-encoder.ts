import type { Tensor } from "@huggingface/transformers";
import { homedir } from "node:os";
import { join } from "node:path";
import { contextVectorDimensions as embeddingDimensions } from "./context-schema";

const model = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
const revision = "2c4055b12046f11709e9df2c122e59ffbdc2f900";
const dtype = "q8";
const batchSize = 8;
const maxTokens = 128;
export { embeddingDimensions };
export const embeddingVersion = [
  model,
  revision,
  dtype,
  "mean",
  maxTokens,
].join(":");

let encoder: ((texts: string[]) => Promise<Tensor>) | undefined;
let loading: Promise<void> | undefined;

async function loadEncoder() {
  const { pipeline, mean_pooling } = await import("@huggingface/transformers");
  const extractor = await pipeline("feature-extraction", model, {
    revision,
    dtype,
    device: "cpu",
    cache_dir: join(homedir(), ".cache", "neatseo", "models"),
    env: { hfToken: null },
    session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
  });
  encoder = async (texts) => {
    const inputs = extractor.tokenizer(texts, {
      padding: true,
      truncation: true,
      max_length: maxTokens,
    });
    const output = await extractor.model(inputs);
    return mean_pooling(
      output.last_hidden_state,
      inputs.attention_mask,
    ).normalize(2, -1);
  };
}

export function warmContextEncoder(): Promise<void> {
  loading ??= loadEncoder().catch(() => {
    loading = undefined;
    throw new Error("Local context encoder unavailable");
  });
  return loading;
}

export function contextEncoderReady() {
  return !!encoder;
}

export async function encodeContext(texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  if (!encoder) throw new Error("Local context encoder is not ready");
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const result = await encoder(batch);
    if (
      result.dims.length !== 2 ||
      result.dims[0] !== batch.length ||
      result.dims[1] !== embeddingDimensions ||
      !(result.data instanceof Float32Array)
    )
      throw new Error("Unexpected context embedding dimensions");
    for (let j = 0; j < batch.length; j++) {
      const offset = j * embeddingDimensions;
      const vector = Array.from(
        result.data.subarray(offset, offset + embeddingDimensions),
      );
      if (!vector.every(Number.isFinite) || !vector.some(Boolean))
        throw new Error("Invalid context embedding");
      vectors.push(vector);
    }
  }
  return vectors;
}
