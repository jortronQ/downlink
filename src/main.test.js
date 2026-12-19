import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('./speech-worker.js?worker&url', () => ({
  default: '/downlink/speech-worker.js',
}));
vi.mock('./speech-webgpu-worker.js?worker&url', () => ({
  default: '/downlink/speech-webgpu-worker.js',
}));

class Element extends EventTarget {
  textContent = '';
  hidden = false;
  disabled = false;
  attributes = new Map();
  style = { setProperty() {} };

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  toggleAttribute(name, force) {
    if (force) this.setAttribute(name, '');
    else this.removeAttribute(name);
  }

  matches(selector) {
    return selector === ':enabled' && !this.disabled;
  }

  emit(type) {
    this.dispatchEvent(new Event(type, { cancelable: true }));
  }
}

async function setup({
  rejectArtwork = false,
  desktop = false,
  cached = true,
  online = true,
  stored = new Map(),
} = {}) {
  vi.resetModules();
  const elements = new Map();
  function get(id) {
    if (!elements.has(id))
      elements.set(id, Object.assign(new Element(), { id: id.slice(1) }));
    return elements.get(id);
  }
  const document = { querySelector: get, createElement: () => new Element() };
  const input = Object.assign(get('#briefing-text'), {
    value: '  First briefing  ',
    maxLength: 350,
    setCustomValidity: vi.fn(),
    reportValidity: vi.fn(),
  });
  const voice = Object.assign(get('#voice'), {
    add: vi.fn(),
  });
  const generate = get('#generate');
  generate.textContent = 'Generate audio';
  input.focus = () => (document.activeElement = input);
  generate.focus = () => (document.activeElement = generate);
  get('#accelerated-option').disabled = true;

  const consent = get('#acceleration-consent');
  consent.open = false;
  consent.showModal = vi.fn(() => {
    consent.open = true;
  });
  consent.close = (value) => {
    if (value !== undefined) consent.returnValue = value;
    consent.open = false;
    queueMicrotask(() => consent.emit('close'));
  };
  const audio = Object.assign(get('#audio'), {
    paused: true,
    error: null,
    duration: 0.42,
    currentTime: 0,
    playbackRate: 1,
    play: vi.fn(),
    pause: vi.fn(),
    load: vi.fn(),
  });
  Object.defineProperty(audio, 'src', {
    set(url) {
      audio.setAttribute('src', url);
    },
  });
  const play = get('#toggle-playback');
  const seek = Object.assign(get('#seek'), { type: 'range' });
  Object.assign(get('#playback-speed'), { value: '1', options: [] });
  Object.assign(get('#audio-player'), {
    querySelector: get,
    contains: (element) => element === play || element === seek,
  });
  get('#log').append = vi.fn();
  const transcriptSummary = get('#transcript-summary');
  const transcriptText = get('#transcript-text');
  const transcript = Object.assign(get('#clip-transcript'), {
    hidden: true,
    contains: (element) =>
      [transcript, transcriptSummary, transcriptText].includes(element),
  });
  const postMessage = vi.fn();
  const workers = [];
  let worker;
  class Worker extends EventTarget {
    constructor(url) {
      super();
      worker = this;
      this.url = url;
      workers.push(this);
    }
    postMessage = postMessage;
    terminate = vi.fn();
  }
  const mediaSession = { metadata: null };
  vi.stubGlobal('document', document);
  const limits = {
    maxBufferSize: 4294967292,
    maxStorageBufferBindingSize: 4294967292,
  };
  vi.stubGlobal('navigator', {
    mediaSession,
    onLine: online,
    ...(desktop && {
      userAgentData: { platform: 'macOS', mobile: false },
      maxTouchPoints: 0,
      gpu: {
        requestAdapter: async () => ({
          info: {
            vendor: 'apple',
            architecture: 'metal-3',
            isFallbackAdapter: false,
          },
          limits,
        }),
      },
      locks: { request: async (_name, _options, action) => action({}) },
    }),
  });
  vi.stubGlobal('isSecureContext', desktop);
  vi.stubGlobal('caches', { match: async () => (cached ? {} : undefined) });
  vi.stubGlobal('localStorage', {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: (key) => stored.delete(key),
  });
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(metadata) {
        if (rejectArtwork && metadata.artwork) {
          throw new TypeError('Artwork is not supported');
        }
        Object.assign(this, metadata);
      }
    },
  );
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { href: 'http://localhost/downlink/' });
  vi.stubGlobal('Worker', Worker);
  vi.stubGlobal(
    'Option',
    class {
      constructor(text, value) {
        this.text = text;
        this.value = value;
      }
    },
  );
  vi.spyOn(URL, 'createObjectURL')
    .mockReturnValueOnce('blob:first')
    .mockReturnValueOnce('blob:second')
    .mockReturnValue('blob:next');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await import('./main.js');
  await Promise.resolve();

  function reply(type, fields, target = worker) {
    target.dispatchEvent(
      new MessageEvent('message', { data: { type, ...fields } }),
    );
  }

  return {
    get,
    input,
    voice,
    document,
    generate,
    play,
    seek,
    audio,
    transcript,
    transcriptSummary,
    transcriptText,
    mediaSession,
    postMessage,
    workers,
    consent,
    revoke,
    submit: () => get('#briefing-form').emit('submit'),
    reply,
    complete: () =>
      reply('complete', {
        wav: new Uint8Array(48),
        elapsed: 0.1,
        seconds: 0.42,
      }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('associates the submitted snapshot with the clip despite edits during and after generation', async () => {
  const app = await setup();
  app.generate.focus();
  app.submit();
  expect(app.input.readOnly).not.toBe(true);
  app.input.value = 'Edited before worker startup';
  app.reply('worker-ready');
  expect(app.postMessage).toHaveBeenCalledWith({
    text: 'First briefing',
    voice: 'bf_isabella',
  });
  app.reply('generating');
  app.input.value = 'Edited during synthesis';
  app.complete();
  expect(app.document.activeElement).toBe(app.generate);
  expect(app.audio.getAttribute('src')).toBe('blob:first');
  expect(app.mediaSession.metadata.artist).toBe('Isabella · British English');
  expect(app.transcript.hidden).toBe(false);
  expect(app.transcriptText.textContent).toBe('First briefing');
  expect(app.input.value).toBe('Edited during synthesis');
  app.input.value = 'Edited after generation';
  app.input.emit('input');
  expect(app.transcriptText.textContent).toBe('First briefing');
});

it('preserves the old clip until a successfully generated replacement is ready', async () => {
  const app = await setup();
  app.submit();
  app.reply('worker-ready');
  app.complete();
  const { artwork } = app.mediaSession.metadata;
  expect(app.mediaSession.metadata.title).toBe('Downlink briefing');
  expect(artwork).toHaveLength(3);
  for (const [index, size] of [96, 192, 512].entries()) {
    expect(artwork[index]).toMatchObject({
      sizes: size + 'x' + size,
      type: 'image/png',
    });
    const url = new URL(artwork[index].src);
    expect(url.origin).toBe('http://localhost');
    expect(url.pathname).toMatch(
      new RegExp('signal-tile-' + size + '.*\\.png$'),
    );
  }
  app.transcript.open = true;
  app.input.value = 'Second briefing';
  app.voice.value = 'af_heart';
  app.submit();
  expect(app.audio.getAttribute('src')).toBe('blob:first');
  app.reply('input-accepted', {
    inputTokens: { tokenCount: 12, tokenLimit: 512 },
  });
  expect(app.revoke).not.toHaveBeenCalled();
  expect(app.audio.getAttribute('src')).toBe('blob:first');
  expect(app.transcript.open).toBe(true);
  expect(app.transcriptText.textContent).toBe('First briefing');
  expect(app.mediaSession.metadata.artist).toBe('Isabella · British English');
  expect(app.mediaSession.metadata.artwork).toEqual(artwork);
  app.complete();
  expect(app.revoke).toHaveBeenCalledWith('blob:first');
  expect(app.audio.getAttribute('src')).toBe('blob:second');
  expect(app.transcript.hidden).toBe(false);
  expect(app.transcriptText.textContent).toBe('Second briefing');
  expect(app.mediaSession.metadata.artist).toBe('Heart · American English');
  expect(app.mediaSession.metadata.artwork).toEqual(artwork);

  app.input.value = 'Third briefing';
  app.submit();
  app.reply('failed', { stage: 'generation' });
  expect(app.revoke).not.toHaveBeenCalledWith('blob:second');
  expect(app.audio.getAttribute('src')).toBe('blob:second');
  expect(app.transcript.hidden).toBe(false);
  expect(app.transcriptText.textContent).toBe('Second briefing');
  expect(app.mediaSession.metadata.artist).toBe('Heart · American English');
  expect(app.mediaSession.metadata.artwork).toEqual(artwork);
  expect(app.get('#status').textContent).toBe('No new audio generated');
});

it.each(['success', 'invalid', 'cancelled'])(
  'handles replacement WAV decode: %s, without waiting for native media preload',
  async (outcome) => {
    const app = await setup();
    // Simulate a browser that never emits canplay for an offscreen probe.
    const probe = vi.fn(function () {
      this.removeAttribute = vi.fn();
      this.load = vi.fn();
    });
    vi.stubGlobal('Audio', probe);
    const result = Promise.withResolvers();
    const decodeAudioData = vi.fn(() => result.promise);
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = decodeAudioData;
      },
    );

    app.submit();
    app.reply('worker-ready');
    app.complete();
    const priorMetadata = app.mediaSession.metadata;
    app.input.value = 'Heart replacement';
    app.voice.value = 'af_heart';
    app.submit();
    app.complete();
    await vi.waitFor(() => expect(decodeAudioData).toHaveBeenCalledOnce());
    expect(probe).not.toHaveBeenCalled();
    expect(app.audio.getAttribute('src')).toBe('blob:first');
    expect(app.transcriptText.textContent).toBe('First briefing');
    expect(app.mediaSession.metadata).toBe(priorMetadata);
    expect(app.revoke).not.toHaveBeenCalled();

    if (outcome === 'cancelled') {
      app.get('#cancel-generation').emit('click');
      await vi.waitFor(() =>
        expect(app.get('#status').textContent).toBe('Generation cancelled'),
      );
      result.resolve({ length: 2400 });
      await Promise.resolve();
      await Promise.resolve();
    } else {
      if (outcome === 'success') result.resolve({ length: 2400 });
      else result.reject(new DOMException('Invalid WAV', 'EncodingError'));
      await vi.waitFor(() =>
        expect(app.generate.getAttribute('aria-disabled')).toBeNull(),
      );
    }
    if (outcome === 'success') {
      expect(app.audio.getAttribute('src')).toBe('blob:second');
      expect(app.transcriptText.textContent).toBe('Heart replacement');
      expect(app.mediaSession.metadata.artist).toBe('Heart · American English');
      expect(app.mediaSession.metadata.artwork).toEqual(priorMetadata.artwork);
      expect(app.revoke).toHaveBeenCalledExactlyOnceWith('blob:first');
      expect(app.audio.play).not.toHaveBeenCalled();
    } else {
      expect(app.audio.getAttribute('src')).toBe('blob:first');
      expect(app.transcriptText.textContent).toBe('First briefing');
      expect(app.mediaSession.metadata).toBe(priorMetadata);
      expect(app.revoke).toHaveBeenCalledExactlyOnceWith('blob:second');
      if (outcome === 'invalid')
        expect(app.get('#error').textContent).toContain('replacement audio');
    }
  },
);

it('keeps the title, narrator and playback if MediaMetadata rejects artwork', async () => {
  const app = await setup({ rejectArtwork: true });
  app.submit();
  app.reply('worker-ready');
  app.complete();

  expect(app.mediaSession.metadata).toEqual({
    title: 'Downlink briefing',
    artist: 'Isabella · British English',
  });
  expect(app.audio.getAttribute('src')).toBe('blob:first');
  expect(app.play.disabled).toBe(false);
});

it('lists four narrators, defaults to Isabella and changes clip metadata only after generation', async () => {
  const app = await setup();
  expect(app.voice.value).toBe('bf_isabella');
  expect(app.voice.add.mock.calls.map(([option]) => option.value)).toEqual([
    'bf_isabella',
    'af_heart',
    'am_onyx',
    'bm_daniel',
  ]);

  app.voice.value = 'am_onyx';
  app.submit();
  app.reply('worker-ready');
  expect(app.postMessage).toHaveBeenLastCalledWith({
    text: 'First briefing',
    voice: 'am_onyx',
  });
  app.complete();
  const firstUrl = app.audio.getAttribute('src');
  expect(app.get('#clip-label').textContent).toBe('Onyx · American English');
  expect(app.mediaSession.metadata.artist).toBe('Onyx · American English');

  app.voice.value = 'bm_daniel';
  app.voice.emit('change');
  expect(app.audio.getAttribute('src')).toBe(firstUrl);
  expect(app.get('#clip-label').textContent).toBe('Onyx · American English');
  expect(app.mediaSession.metadata.artist).toBe('Onyx · American English');
  expect(app.transcriptText.textContent).toBe('First briefing');

  app.input.value = 'Daniel briefing';
  app.submit();
  expect(app.postMessage).toHaveBeenLastCalledWith({
    text: 'Daniel briefing',
    voice: 'bm_daniel',
  });
  app.complete();
  expect(app.mediaSession.metadata.artist).toBe('Daniel · British English');
  expect(app.transcriptText.textContent).toBe('Daniel briefing');
});

it.each([
  ['play', 'generate'],
  ['seek', 'generate'],
  ['audio', 'generate'],
  ['transcriptSummary', 'generate'],
  ['transcriptText', 'generate'],
  ['input', 'input'],
  ['voice', 'voice'],
])(
  'recovers from a fatal error with %s focused, leaving focus on %s',
  async (focused, expected) => {
    const app = await setup();
    app.submit();
    app.reply('worker-ready');
    app.complete();
    app.transcript.open = true;
    app.document.activeElement = app[focused];
    app.audio.emit('pause');
    expect(app.document.activeElement).toBe(app[focused]);

    app.audio.error = { code: 3 };
    app.audio.emit('error');
    expect(app.play.disabled).toBe(true);
    expect(app.audio.getAttribute('src')).toBeNull();
    expect(app.transcript.hidden).toBe(true);
    expect(app.transcript.open).toBe(false);
    expect(app.transcriptText.textContent).toBe('');
    expect(app.get('#error').textContent).toContain('Select Generate audio');
    expect(app.document.activeElement).toBe(app[expected]);
  },
);

it('describes the textarea with the current character count without a live region', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const textarea = html.match(/<textarea[^>]*>/)[0];
  const count = html.match(/<span[^>]*id="text-count"[^>]*>/)[0];
  expect(textarea).toContain('aria-describedby="text-count input-error"');
  expect(textarea).toContain('maxlength="350"');
  expect(count).not.toMatch(/aria-hidden|aria-live|role=/);

  const app = await setup();
  app.input.value = 'a'.repeat(350);
  app.input.emit('input');
  expect(app.get('#text-count-value').textContent).toBe('350 / 350');
  app.input.value = '   ';
  app.submit();
  expect(app.input.reportValidity).toHaveBeenCalledOnce();
  expect(app.postMessage).not.toHaveBeenCalled();
});

it('updates the persistent alert on each rejection, keeps focus and audio, and allows retry', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  expect(html).toContain(
    '<p id="input-error" aria-live="assertive" aria-atomic="true"></p>',
  );
  const app = await setup();
  app.submit();
  app.reply('worker-ready');
  app.complete();
  app.transcript.open = true;

  app.input.value = 'Number-heavy briefing';
  app.generate.focus();
  const alert = app.get('#input-error');
  const status = app.get('#status');
  const messages = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    app.submit();
    expect(alert.textContent).toBe('');
    expect(app.generate.getAttribute('aria-disabled')).toBe('true');
    expect(app.generate.disabled).toBe(false);
    expect(app.generate.textContent).toBe('Generate audio');
    expect(app.document.activeElement).toBe(app.generate);
    const requestCount = app.postMessage.mock.calls.length;
    app.submit();
    expect(app.postMessage).toHaveBeenCalledTimes(requestCount);
    app.reply('generating');
    expect(status.textContent).toBe('Preparing audio');
    app.reply('input-rejected', {
      inputTokens: { tokenCount: 531, tokenLimit: 512 },
    });
    expect(status.textContent).toBe('');
    expect(app.get('#input-error')).toBe(alert);
    messages.push(alert.textContent);
    expect(app.generate.getAttribute('aria-disabled')).toBeNull();
    expect(app.document.activeElement).toBe(app.generate);
  }
  const guidance =
    'This briefing is too long to generate in one go. Numbers and some words require extra processing. Shorten the text slightly and try again.';
  expect(messages).toEqual(
    [2, 3, 4, 5].map(
      (number) => 'Submission ' + number + ' rejected. ' + guidance,
    ),
  );
  expect(app.input.getAttribute('aria-invalid')).toBe('true');
  expect(app.input.value).toBe('Number-heavy briefing');
  expect(app.audio.getAttribute('src')).toBe('blob:first');
  expect(app.mediaSession.metadata.artist).toBe('Isabella · British English');
  expect(app.transcript.open).toBe(true);
  expect(app.transcriptText.textContent).toBe('First briefing');
  expect(app.revoke).not.toHaveBeenCalled();
  expect(app.get('#elapsed').textContent).toBe('0.1 s');

  app.input.value = 'Shorter briefing';
  app.input.emit('input');
  expect(app.input.getAttribute('aria-invalid')).toBeNull();
  expect(app.get('#input-error').textContent).toBe('');
  app.submit();
  app.reply('input-accepted', {
    inputTokens: { tokenCount: 20, tokenLimit: 512 },
  });
  expect(status.textContent).toBe('Generating audio');
  app.complete();
  expect(app.transcriptText.textContent).toBe('Shorter briefing');
  expect(app.audio.getAttribute('src')).toBe('blob:second');
  expect(app.input.getAttribute('aria-invalid')).toBeNull();
  expect(alert.textContent).toBe('');

  const metadata = app.mediaSession.metadata;
  app.input.value = 'Number-heavy briefing';
  app.input.emit('input');
  app.submit();
  app.reply('input-rejected', {
    inputTokens: { tokenCount: 531, tokenLimit: 512 },
  });
  expect(alert.textContent).toBe('Submission 7 rejected. ' + guidance);
  expect(app.document.activeElement).toBe(app.generate);
  expect(app.audio.getAttribute('src')).toBe('blob:second');
  expect(app.transcriptText.textContent).toBe('Shorter briefing');
  expect(app.mediaSession.metadata).toBe(metadata);
  expect(app.workers).toHaveLength(1);
});

it('numbers accepted submissions across cancellation without announcing stale replies', async () => {
  const app = await setup();
  const alert = app.get('#input-error');
  const tokenRejection = { inputTokens: { tokenCount: 531, tokenLimit: 512 } };
  app.submit();
  app.reply('worker-ready');
  const cancelledWorker = app.workers[0];
  app.get('#cancel-generation').emit('click');
  await vi.waitFor(() =>
    expect(app.get('#status').textContent).toBe('Generation cancelled'),
  );
  expect(alert.textContent).toBe('');

  app.input.value = 'Replacement draft';
  app.input.emit('input');
  app.submit();
  app.reply('worker-ready');
  app.reply('input-rejected', tokenRejection, cancelledWorker);
  expect(alert.textContent).toBe('');
  app.reply('input-rejected', tokenRejection);
  expect(alert.textContent).toMatch(/^Submission 2 rejected\./);
});

it('does not move focus or mark a newer draft invalid when an earlier submission is rejected', async () => {
  const app = await setup();
  app.submit();
  app.reply('worker-ready');
  app.input.focus();
  app.input.value = 'Shorter draft typed during preparation';
  app.input.emit('input');
  app.reply('input-rejected', {
    inputTokens: { tokenCount: 531, tokenLimit: 512 },
  });

  expect(app.document.activeElement).toBe(app.input);
  expect(app.input.getAttribute('aria-invalid')).toBeNull();
  expect(app.get('#input-error').textContent).toContain('Shorten the text');
});

async function selectAcceleration(app) {
  await vi.waitFor(() =>
    expect(app.get('#accelerated-option').disabled).toBe(false),
  );
  const select = app.get('#inference-preference');
  select.value = 'accelerated';
  select.emit('change');
}

it('requires explicit consent before downloading and supports decline and cancellation', async () => {
  const app = await setup({ desktop: true, cached: false });
  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() =>
    expect(app.consent.showModal).toHaveBeenCalledTimes(1),
  );
  expect(app.workers).toHaveLength(0);
  app.get('#acceleration-cancel').emit('click');
  await vi.waitFor(() =>
    expect(app.generate.getAttribute('aria-disabled')).toBeNull(),
  );
  expect(app.document.activeElement).toBe(app.generate);
  expect(app.workers).toHaveLength(0);

  app.submit();
  await vi.waitFor(() =>
    expect(app.consent.showModal).toHaveBeenCalledTimes(2),
  );
  app.get('#acceleration-decline').emit('click');
  await vi.waitFor(() =>
    expect(app.workers[0]?.url).toBe('/downlink/speech-worker.js'),
  );
  app.reply('worker-ready');
  app.complete();

  app.submit();
  await vi.waitFor(() =>
    expect(app.consent.showModal).toHaveBeenCalledTimes(3),
  );
  app.get('#acceleration-download').emit('click');
  await vi.waitFor(() =>
    expect(app.workers[1]?.url).toBe('/downlink/speech-webgpu-worker.js'),
  );
  expect(app.workers[0].terminate).toHaveBeenCalledOnce();
  app.reply('worker-ready');
  app.complete();
});

it('does not start fallback when the idle Compatibility worker fails during cache lookup', async () => {
  const app = await setup({ desktop: true, cached: false });
  app.submit();
  app.reply('worker-ready');
  app.complete();
  const idle = app.workers[0];
  await selectAcceleration(app);

  const lookup = Promise.withResolvers();
  vi.spyOn(globalThis.caches, 'match').mockReturnValue(lookup.promise);
  app.submit();
  idle.dispatchEvent(new Event('error'));
  await Promise.resolve();
  expect(idle.terminate).toHaveBeenCalledOnce();
  expect(app.workers).toHaveLength(1);
  expect(app.postMessage).toHaveBeenCalledOnce();

  lookup.resolve(undefined);
  await vi.waitFor(() => expect(app.consent.showModal).toHaveBeenCalledOnce());
  app.get('#acceleration-cancel').emit('click');
  await vi.waitFor(() =>
    expect(app.generate.getAttribute('aria-disabled')).toBeNull(),
  );
  expect(app.workers).toHaveLength(1);
  expect(app.get('#status').textContent).toBe('Generation cancelled');
  expect(app.audio.getAttribute('src')).toBe('blob:first');
  expect(app.transcriptText.textContent).toBe('First briefing');
  expect(app.mediaSession.metadata.artist).toBe('Isabella · British English');
});

it.each([
  ['decline', '/downlink/speech-worker.js'],
  ['download', '/downlink/speech-webgpu-worker.js'],
])(
  'waits for %s even if the idle worker fails while consent is open',
  async (choice, workerUrl) => {
    const app = await setup({ desktop: true, cached: false });
    app.submit();
    app.reply('worker-ready');
    app.complete();
    const idle = app.workers[0];
    await selectAcceleration(app);
    app.input.value = 'Approved request';
    app.submit();
    await vi.waitFor(() =>
      expect(app.consent.showModal).toHaveBeenCalledOnce(),
    );

    app.reply('failed', { stage: 'worker-request' }, idle);
    await Promise.resolve();
    expect(app.workers).toHaveLength(1);
    expect(app.postMessage).toHaveBeenCalledOnce();
    expect(app.get('#inference-notice').textContent).not.toContain(
      'Trying Compatibility',
    );

    app.input.value = 'Edited while waiting';
    app.get('#acceleration-' + choice).emit('click');
    await vi.waitFor(() => expect(app.workers[1]?.url).toBe(workerUrl));
    idle.dispatchEvent(new Event('messageerror'));
    app.reply('worker-ready');
    app.reply('worker-ready');
    expect(app.postMessage).toHaveBeenCalledTimes(2);
    expect(app.postMessage).toHaveBeenLastCalledWith({
      text: 'Approved request',
      voice: 'bf_isabella',
    });
    app.complete();
    expect(app.transcriptText.textContent).toBe('Approved request');
  },
);

it('does not fall back on device loss from an idle GPU worker during a new reservation', async () => {
  const app = await setup({ desktop: true });
  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() => expect(app.workers).toHaveLength(1));
  app.reply('worker-ready');
  app.reply('model-ready');
  app.complete();
  const idle = app.workers[0];

  const lock = Promise.withResolvers();
  const reserve = vi
    .spyOn(navigator.locks, 'request')
    .mockImplementation(async (_name, _options, action) => {
      await lock.promise;
      return action({});
    });
  app.submit();
  await vi.waitFor(() => expect(reserve).toHaveBeenCalledOnce());
  app.reply('failed', { stage: 'device-lost' }, idle);
  app.reply('disposed', {}, idle);
  expect(app.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
  expect(app.workers).toHaveLength(1);

  lock.resolve();
  await vi.waitFor(() =>
    expect(app.workers[1]?.url).toContain('speech-webgpu-worker.js?cached=1'),
  );
  expect(idle.terminate).toHaveBeenCalledOnce();
  app.reply('worker-ready');
  app.complete();
  expect(app.get('#inference-preference').value).toBe('accelerated');
});

it('ignores a closed dialog from a cancelled request before dispatching a newer request', async () => {
  const app = await setup({ desktop: true, cached: false });
  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() => expect(app.consent.showModal).toHaveBeenCalledOnce());

  // Native dialogs queue the close event; cancellation happens before delivery.
  app.get('#acceleration-download').emit('click');
  app.get('#cancel-generation').emit('click');
  await vi.waitFor(() =>
    expect(app.generate.getAttribute('aria-disabled')).toBeNull(),
  );
  expect(app.workers).toHaveLength(0);

  app.input.value = 'New request';
  app.submit();
  await vi.waitFor(() =>
    expect(app.consent.showModal).toHaveBeenCalledTimes(2),
  );
  expect(app.workers).toHaveLength(0);
  app.get('#acceleration-decline').emit('click');
  await vi.waitFor(() =>
    expect(app.workers[0]?.url).toBe('/downlink/speech-worker.js'),
  );
  app.reply('worker-ready');
  expect(app.postMessage).toHaveBeenCalledExactlyOnceWith({
    text: 'New request',
    voice: 'bf_isabella',
  });
  app.complete();
});

it('does not reserve acceleration after cancellation or change a newer request', async () => {
  const attempt = 'downlink-acceleration-attempt-v1';
  const stored = new Map();
  const app = await setup({ desktop: true, stored });
  await selectAcceleration(app);
  const write = vi.spyOn(globalThis.localStorage, 'setItem');
  const lock = Promise.withResolvers();
  const reserve = vi
    .spyOn(navigator.locks, 'request')
    .mockImplementation(async (_name, _options, action) => {
      await lock.promise;
      return action({});
    });
  app.submit();
  await vi.waitFor(() => expect(reserve).toHaveBeenCalledOnce());
  app.get('#cancel-generation').emit('click');
  await vi.waitFor(() =>
    expect(app.generate.getAttribute('aria-disabled')).toBeNull(),
  );

  const select = app.get('#inference-preference');
  select.value = 'compatibility';
  select.emit('change');
  app.input.value = 'New request';
  app.submit();
  lock.resolve();
  await reserve.mock.results[0].value;
  expect(write.mock.calls.map(([key]) => key)).not.toContain(attempt);
  expect(stored.has(attempt)).toBe(false);
  expect(app.workers).toHaveLength(1);
  expect(app.workers[0].url).toBe('/downlink/speech-worker.js');
  app.reply('worker-ready');
  expect(app.postMessage).toHaveBeenCalledExactlyOnceWith({
    text: 'New request',
    voice: 'bf_isabella',
  });
  app.complete();
});

it('does not overwrite a different interrupted marker without explaining it first', async () => {
  const attempt = 'downlink-acceleration-attempt-v1';
  const stored = new Map([[attempt, '{"version":1,"id":"old"}']]);
  const app = await setup({ desktop: true, stored });
  await selectAcceleration(app);
  const other = '{"version":1,"id":"another-tab"}';
  stored.set(attempt, other);
  app.submit();
  await vi.waitFor(() =>
    expect(app.workers[0]?.url).toBe('/downlink/speech-worker.js'),
  );
  expect(stored.get(attempt)).toBe(other);
  expect(app.get('#inference-notice').textContent).toContain(
    'Reselect Accelerated',
  );
  app.reply('worker-ready');
  app.complete();

  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() =>
    expect(app.workers[1]?.url).toContain('speech-webgpu-worker.js'),
  );
  expect(stored.get(attempt)).not.toBe(other);
  app.reply('worker-ready');
  app.complete();
  expect(stored.has(attempt)).toBe(false);
});

it('does not synthesise or download if the consent dialog cannot open', async () => {
  const app = await setup({ desktop: true, cached: false });
  await selectAcceleration(app);
  app.consent.showModal.mockImplementation(() => {
    throw new Error('Dialog unavailable');
  });
  app.submit();
  await vi.waitFor(() =>
    expect(app.get('#error').textContent).toContain('select Compatibility'),
  );
  expect(app.workers).toHaveLength(0);
  expect(app.generate.getAttribute('aria-disabled')).toBeNull();
});

it.each(['model-initialisation', 'device-lost', 'generation'])(
  'terminates acceleration before one fallback after %s, ignoring stale output',
  async (stage) => {
    const app = await setup({ desktop: true });
    app.submit();
    app.reply('worker-ready');
    app.complete();
    await selectAcceleration(app);
    app.input.value = 'Captured replacement';
    app.submit();
    await vi.waitFor(() => expect(app.workers[1]?.url).toContain('cached=1'));
    const gpu = app.workers[1];
    app.reply('worker-ready');
    app.reply('input-accepted', {
      inputTokens: { tokenCount: 20, tokenLimit: 512 },
    });
    app.reply('failed', { stage });
    expect(app.workers).toHaveLength(2);
    expect(app.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
    app.reply('complete', { wav: new Uint8Array(48), seconds: 1 }, gpu);
    expect(app.audio.getAttribute('src')).toBe('blob:first');
    app.reply('disposed', {}, gpu);
    await vi.waitFor(() =>
      expect(app.workers[2]?.url).toBe('/downlink/speech-worker.js'),
    );
    expect(gpu.terminate).toHaveBeenCalledOnce();
    app.input.value = 'Edited while falling back';
    app.reply('worker-ready');
    expect(app.postMessage).toHaveBeenLastCalledWith({
      text: 'Captured replacement',
      voice: 'bf_isabella',
    });
    app.reply('failed', { stage: 'generation' });
    expect(app.workers).toHaveLength(3);
    expect(app.audio.getAttribute('src')).toBe('blob:first');
    expect(app.transcriptText.textContent).toBe('First briefing');
    expect(app.mediaSession.metadata.artist).toBe('Isabella · British English');
  },
);

it('preserves the accelerated clip and does not fall back on repeated token rejection', async () => {
  const app = await setup({ desktop: true });
  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() => expect(app.workers).toHaveLength(1));
  app.reply('worker-ready');
  app.reply('model-ready');
  app.complete();
  const metadata = app.mediaSession.metadata;
  const alert = app.get('#input-error');
  app.generate.focus();
  app.input.value = 'Number-heavy briefing';

  for (let attempt = 0; attempt < 2; attempt++) {
    app.submit();
    expect(alert.textContent).toBe('');
    await vi.waitFor(() =>
      expect(app.postMessage).toHaveBeenCalledTimes(attempt + 2),
    );
    app.reply('input-rejected', {
      inputTokens: { tokenCount: 531, tokenLimit: 512 },
    });
    expect(alert.textContent).toContain(
      'Submission ' + (attempt + 2) + ' rejected.',
    );
    expect(alert.textContent).toContain('Shorten the text');
    expect(app.get('#status').textContent).toBe('');
    expect(app.document.activeElement).toBe(app.generate);
    expect(app.input.getAttribute('aria-invalid')).toBe('true');
    expect(app.audio.getAttribute('src')).toBe('blob:first');
    expect(app.transcriptText.textContent).toBe('First briefing');
    expect(app.mediaSession.metadata).toBe(metadata);
    expect(app.get('#inference-preference').value).toBe('accelerated');
    expect(app.workers).toHaveLength(1);
  }

  app.input.value = 'Shortened briefing';
  app.input.emit('input');
  expect(alert.textContent).toBe('');
  expect(app.input.getAttribute('aria-invalid')).toBeNull();
  app.submit();
  await vi.waitFor(() => expect(app.postMessage).toHaveBeenCalledTimes(4));
  app.complete();
  expect(app.transcriptText.textContent).toBe('Shortened briefing');
  expect(app.workers).toHaveLength(1);
});

it('does not fall back on accelerated token rejection or cancellation', async () => {
  const app = await setup({ desktop: true });
  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() => expect(app.workers).toHaveLength(1));
  app.reply('worker-ready');
  app.reply('model-ready');
  app.reply('input-rejected', {
    inputTokens: { tokenCount: 531, tokenLimit: 512 },
  });
  expect(app.get('#input-error').textContent).toContain('Shorten the text');
  expect(app.workers).toHaveLength(1);
  app.submit();
  await vi.waitFor(() => expect(app.postMessage).toHaveBeenCalledTimes(2));
  app.get('#cancel-generation').emit('click');
  app.reply('disposed');
  await vi.waitFor(() =>
    expect(app.generate.getAttribute('aria-disabled')).toBeNull(),
  );
  expect(app.workers).toHaveLength(1);
  expect(app.get('#status').textContent).toBe('Generation cancelled');
});

it('tries Compatibility once when accelerated assets are missing offline', async () => {
  const app = await setup({ desktop: true, cached: false, online: false });
  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() =>
    expect(app.workers[0]?.url).toBe('/downlink/speech-worker.js'),
  );
  expect(app.consent.showModal).not.toHaveBeenCalled();
  app.reply('worker-ready');
  app.reply('failed', { stage: 'model-assets' });
  expect(app.get('#error').textContent).toContain(
    'Compatibility could not finish offline',
  );
  expect(app.workers).toHaveLength(1);
});

it('selects Compatibility without replay on a reload with an unresolved marker', async () => {
  const stored = new Map([
    ['downlink-inference-preference-v1', 'accelerated'],
    ['downlink-acceleration-attempt-v1', '{"version":1,"id":"old"}'],
  ]);
  const app = await setup({ desktop: true, stored });
  expect(app.get('#inference-preference').value).toBe('compatibility');
  expect(app.get('#inference-notice').textContent).toContain(
    'Nothing was resumed',
  );
  expect(app.workers).toHaveLength(0);
  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() => expect(app.workers).toHaveLength(1));
  expect(stored.get('downlink-acceleration-attempt-v1')).not.toContain('"old"');
  app.reply('worker-ready');
  app.complete();
  expect(stored.has('downlink-acceleration-attempt-v1')).toBe(false);
});

it('keeps the interruption marker when the page leaves during acceleration', async () => {
  const stored = new Map();
  const app = await setup({ desktop: true, stored });
  await selectAcceleration(app);
  app.submit();
  await vi.waitFor(() => expect(app.workers).toHaveLength(1));
  const marker = stored.get('downlink-acceleration-attempt-v1');
  expect(marker).toBeTruthy();
  globalThis.window.dispatchEvent(new Event('pagehide'));
  expect(app.workers[0].terminate).toHaveBeenCalledOnce();
  expect(stored.get('downlink-acceleration-attempt-v1')).toBe(marker);
});
