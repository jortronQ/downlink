import { readFileSync } from 'node:fs';
import { PreTrainedTokenizer } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { expect, it, vi } from 'vitest';
import { fixtures } from '../benchmark/fixtures.js';
import { narrators } from './narrators.js';
import { guardSpeechTokenizer, SpeechInputTooLong } from './speech-input.js';

function fixtureFile(name) {
  return JSON.parse(
    readFileSync(
      new URL('../test/fixtures/kokoro-v1.0/' + name, import.meta.url),
      'utf8',
    ),
  );
}

const tokenizerJson = fixtureFile('tokenizer.json');
const tokenizerConfig = fixtureFile('tokenizer_config.json');
const numberHeavy = fixtures.find(({ id }) => id === 'numbers').text;
const withEnding = (ending) =>
  numberHeavy.replace('The last word is lighthouse.', ending);

function createSpeechPipeline(config = tokenizerConfig) {
  const tokenizer = new PreTrainedTokenizer(tokenizerJson, config);
  const encode = vi.fn((text, options) => tokenizer(text, options));
  encode.model_max_length = tokenizer.model_max_length;
  const onAccepted = vi.fn();
  const model = new KokoroTTS(null, guardSpeechTokenizer(encode, onAccepted));
  const infer = vi.spyOn(model, 'generate_from_ids').mockResolvedValue(null);
  return { model, encode, infer, onAccepted };
}

it('lists the correct voices and locales in locked Kokoro.js', () => {
  const { voices } = new KokoroTTS(null, null);
  expect(narrators.map(({ id }) => [id, voices[id]?.language])).toEqual([
    ['bf_isabella', 'en-gb'],
    ['af_heart', 'en-us'],
    ['am_onyx', 'en-us'],
    ['bm_daniel', 'en-gb'],
  ]);
});

it.each(narrators.map(({ id }) => id))(
  'uses real preprocessing and rejects the 531-token public fixture before inference for %s',
  async (voice) => {
    const { model, encode, infer, onAccepted } = createSpeechPipeline();
    expect(numberHeavy).toHaveLength(248);
    await expect(model.generate(numberHeavy, { voice })).rejects.toMatchObject({
      inputTokens: { tokenCount: 531, tokenLimit: 512 },
    });
    expect(encode).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('lˈaɪthaʊs'),
      { truncation: false },
    );
    expect(onAccepted).not.toHaveBeenCalled();
    expect(infer).not.toHaveBeenCalled();
  },
);

it.each(narrators.map(({ id }) => id))(
  'passes the exact tensor at and below the boundary and rejects one token over for %s',
  async (voice) => {
    const { model, encode, infer, onAccepted } = createSpeechPipeline();
    await model.generate(withEnding('The end.'), { voice });
    await model.generate(withEnding('We end.'), { voice });
    await expect(
      model.generate(withEnding('That ends.'), { voice }),
    ).rejects.toMatchObject({
      inputTokens: { tokenCount: 513, tokenLimit: 512 },
    });
    expect(onAccepted.mock.calls).toEqual([
      [{ tokenCount: 511, tokenLimit: 512 }],
      [{ tokenCount: 512, tokenLimit: 512 }],
    ]);
    expect(encode).toHaveBeenCalledTimes(3);
    expect(infer).toHaveBeenCalledTimes(2);
    for (const [index, [ids, options]] of infer.mock.calls.entries()) {
      expect(ids).toBe(encode.mock.results[index].value.input_ids);
      expect(options).toEqual({ voice, speed: 1 });
    }
  },
);

it('retains numeric expansion and distinct narrator-specific phonemisation', async () => {
  const { model, encode, onAccepted } = createSpeechPipeline();
  const text = withEnding('Stop.');
  await model.generate(text, { voice: 'am_onyx' });
  await model.generate(text, { voice: 'bm_daniel' });
  expect(onAccepted.mock.calls).toEqual([
    [{ tokenCount: 510, tokenLimit: 512 }],
    [{ tokenCount: 509, tokenLimit: 512 }],
  ]);
  expect(encode.mock.calls[0][0]).not.toBe(encode.mock.calls[1][0]);
  expect(encode.mock.calls[0][0]).not.toMatch(/\p{Number}/u);
});

it('honours the lower of the model and tokenizer limits', async () => {
  const wider = createSpeechPipeline({
    ...tokenizerConfig,
    model_max_length: 1024,
  });
  await expect(
    wider.model.generate(withEnding('That is all.')),
  ).rejects.toMatchObject({
    inputTokens: { tokenCount: 515, tokenLimit: 512 },
  });
  const narrower = createSpeechPipeline({
    ...tokenizerConfig,
    model_max_length: 511,
  });
  await expect(
    narrower.model.generate(withEnding('We end.')),
  ).rejects.toBeInstanceOf(SpeechInputTooLong);
  expect(wider.infer).not.toHaveBeenCalled();
  expect(narrower.infer).not.toHaveBeenCalled();
});
