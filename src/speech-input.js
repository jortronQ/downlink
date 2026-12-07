// The v1.0 q8 ONNX encoder has 512 positional embeddings. This is the
// total input_ids budget, including the tokenizer's start and end tokens.
const modelTokenLimit = 512;

export class SpeechInputTooLong extends Error {
  constructor(inputTokens) {
    super('Speech input exceeds the supported token budget');
    this.inputTokens = inputTokens;
  }
}

export function guardSpeechTokenizer(tokenizer, onAccepted) {
  const tokenLimit = Math.min(
    modelTokenLimit,
    tokenizer.model_max_length ?? modelTokenLimit,
  );
  if (!Number.isSafeInteger(tokenLimit) || tokenLimit < 1) {
    throw new Error('Invalid speech tokenizer limit');
  }

  // Kokoro 1.2.1 calls its public tokenizer once, after its own text
  // preparation, and passes the returned IDs directly to generate_from_ids.
  return new Proxy(tokenizer, {
    apply(target, thisArg, [phonemes, options]) {
      const tokens = Reflect.apply(target, thisArg, [
        phonemes,
        { ...options, truncation: false },
      ]);
      const tokenCount = tokens.input_ids.dims.at(-1);
      const inputTokens = { tokenCount, tokenLimit };
      if (tokenCount > tokenLimit) throw new SpeechInputTooLong(inputTokens);
      onAccepted(inputTokens);
      return tokens;
    },
  });
}
