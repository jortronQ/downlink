import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('./speech-worker.js?worker&url', () => ({
  default: '/downlink/speech-worker.js',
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

async function setup() {
  vi.resetModules();
  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id, new Element());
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
    value: 'bf_isabella',
    selectedOptions: [{ label: 'Isabella' }],
  });
  const generate = get('#generate');
  generate.focus = () => (document.activeElement = generate);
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
  let worker;
  class Worker extends EventTarget {
    constructor() {
      super();
      worker = this;
    }
    postMessage = postMessage;
    terminate = vi.fn();
  }
  const mediaSession = { metadata: null };
  vi.stubGlobal('document', document);
  vi.stubGlobal('navigator', { mediaSession });
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(metadata) {
        Object.assign(this, metadata);
      }
    },
  );
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { href: 'http://localhost/downlink/' });
  vi.stubGlobal('Worker', Worker);
  vi.spyOn(URL, 'createObjectURL')
    .mockReturnValueOnce('blob:first')
    .mockReturnValueOnce('blob:second')
    .mockReturnValue('blob:next');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await import('./main.js');

  function reply(type, fields) {
    worker.dispatchEvent(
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
    revoke,
    submit: () => get('#briefing-form').emit('submit'),
    reply,
    complete: () =>
      reply('complete', { wav: new Uint8Array(), elapsed: 0.1, seconds: 0.42 }),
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
  expect(app.mediaSession.metadata.artist).toBe('Isabella');
  expect(app.transcript.hidden).toBe(false);
  expect(app.transcriptText.textContent).toBe('First briefing');
  expect(app.input.value).toBe('Edited during synthesis');
  app.input.value = 'Edited after generation';
  app.input.emit('input');
  expect(app.transcriptText.textContent).toBe('First briefing');
});

it('clears the old clip together, then shows only a successfully generated replacement', async () => {
  const app = await setup();
  app.submit();
  app.reply('worker-ready');
  app.complete();
  app.transcript.open = true;
  app.input.value = 'Second briefing';
  app.voice.value = 'af_heart';
  app.voice.selectedOptions = [{ label: 'Heart' }];
  app.submit();
  expect(app.revoke).toHaveBeenCalledWith('blob:first');
  expect(app.audio.getAttribute('src')).toBeNull();
  expect(app.transcript.hidden).toBe(true);
  expect(app.transcript.open).toBe(false);
  expect(app.transcriptText.textContent).toBe('');
  expect(app.mediaSession.metadata).toBeNull();
  app.complete();
  expect(app.audio.getAttribute('src')).toBe('blob:second');
  expect(app.transcript.hidden).toBe(false);
  expect(app.transcriptText.textContent).toBe('Second briefing');
  expect(app.mediaSession.metadata.artist).toBe('Heart');

  app.input.value = 'Third briefing';
  app.submit();
  app.reply('failed', { stage: 'generation' });
  expect(app.revoke).toHaveBeenCalledWith('blob:second');
  expect(app.audio.getAttribute('src')).toBeNull();
  expect(app.transcript.hidden).toBe(true);
  expect(app.transcriptText.textContent).toBe('');
  expect(app.mediaSession.metadata).toBeNull();
  expect(app.get('#status').textContent).toBe('No new audio generated');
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
  expect(textarea).toContain('aria-describedby="text-count"');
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
