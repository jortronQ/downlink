import { describe, expect, it, vi } from 'vitest';
import { formatPlaybackTime, initialiseAudioPlayer } from './audio-player.js';

class TestElement extends EventTarget {
  attributes = new Map();
  textContent = '';
  style = { setProperty: vi.fn() };

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  toggleAttribute(name, force) {
    if (force) this.setAttribute(name, '');
    else this.removeAttribute(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  emit(event) {
    this.dispatchEvent(new Event(event));
  }
}

function setup(options) {
  const play = new TestElement();
  const playIcon = new TestElement();
  const pauseIcon = new TestElement();
  const back = new TestElement();
  const forward = new TestElement();
  const seek = Object.assign(new TestElement(), { type: 'range' });
  const elapsed = new TestElement();
  const duration = new TestElement();
  const error = new TestElement();
  const speed = Object.assign(new TestElement(), {
    value: '1',
    options: ['0.75', '1', '1.25', '1.5', '1.75', '2'].map((value) => ({
      value,
    })),
  });
  const audio = Object.assign(new TestElement(), {
    currentTime: 0,
    duration: NaN,
    playbackRate: 1,
    paused: true,
    ended: false,
    play: vi.fn(async () => {
      if (audio.ended) {
        audio.ended = false;
        audio.currentTime = 0;
      }
      audio.paused = false;
      audio.emit('play');
    }),
    pause: vi.fn(() => {
      audio.paused = true;
      audio.emit('pause');
    }),
  });
  const elements = {
    '#toggle-playback': play,
    '#play-icon': playIcon,
    '#pause-icon': pauseIcon,
    '#skip-back': back,
    '#skip-forward': forward,
    '#seek': seek,
    '#playback-elapsed': elapsed,
    '#playback-duration': duration,
    '#playback-speed': speed,
    '#playback-error': error,
  };
  const container = { hidden: true, querySelector: (name) => elements[name] };
  const player = initialiseAudioPlayer(container, audio, options ?? {});

  function load(source = 'blob:first', narrator = 'Isabella') {
    audio.setAttribute('src', source);
    player.setClip(narrator);
  }

  function loadMetadata(seconds = 40.2) {
    audio.duration = seconds;
    audio.emit('loadedmetadata');
  }

  function unload() {
    audio.pause();
    audio.removeAttribute('src');
    Object.assign(audio, {
      currentTime: 0,
      duration: NaN,
      playbackRate: 1,
      ended: false,
    });
    player.setClip();
    audio.emit('emptied');
  }

  return {
    audio,
    back,
    forward,
    play,
    playIcon,
    pauseIcon,
    seek,
    elapsed,
    duration,
    speed,
    error,
    load,
    loadMetadata,
    unload,
  };
}

describe('formatPlaybackTime', () => {
  it.each([
    [NaN, '0:00'],
    [Infinity, '0:00'],
    [-4, '0:00'],
    [0.999, '0:00'],
    [9.8, '0:09'],
    [65, '1:05'],
    [3661, '1:01:01'],
  ])('formats %s as %s', (seconds, label) => {
    expect(formatPlaybackTime(seconds)).toBe(label);
  });
});

it('keeps native controls available if custom controls cannot initialise', () => {
  const player = { hidden: true, querySelector: () => null };
  const audio = { controls: true, play() {} };
  expect(initialiseAudioPlayer(player, audio, {})).toBeUndefined();
  expect(player.hidden).toBe(true);
  expect(audio.controls).toBe(true);
});

it('enables controls only when usable and follows external media events', () => {
  const {
    audio,
    play,
    playIcon,
    pauseIcon,
    seek,
    speed,
    elapsed,
    duration,
    load,
    loadMetadata,
  } = setup();
  expect([play.disabled, speed.disabled, seek.disabled]).toEqual([
    true,
    true,
    true,
  ]);
  expect(duration.textContent).toBe('—:—');
  load();
  expect([play.disabled, speed.disabled, seek.disabled]).toEqual([
    false,
    false,
    true,
  ]);
  loadMetadata(65);
  expect(seek.disabled).toBe(false);
  expect(duration.textContent).toBe('1:05');

  play.emit('click');
  expect(audio.play).toHaveBeenCalledOnce();
  expect(play.getAttribute('aria-label')).toBe('Pause audio');
  expect(playIcon.getAttribute('hidden')).toBe('');
  expect(pauseIcon.getAttribute('hidden')).toBeNull();
  audio.currentTime = 12.6;
  audio.emit('timeupdate');
  expect(seek.value).toBe('12.6');
  expect(elapsed.textContent).toBe('0:12');
  expect(seek.getAttribute('aria-valuetext')).toBe(
    '12.6 seconds of 1 minute 5 seconds',
  );
  audio.pause();
  expect(play.getAttribute('aria-label')).toBe('Play audio');
  expect(pauseIcon.getAttribute('hidden')).toBe('');
});

it('clamps skips and range input to the actual duration, including fractional endpoints', () => {
  const { audio, back, forward, seek, load, loadMetadata } = setup();
  load();
  forward.emit('click');
  expect(audio.currentTime).toBe(0);
  loadMetadata();
  forward.emit('click');
  expect(audio.currentTime).toBe(15);
  audio.currentTime = 31;
  forward.emit('click');
  expect(audio.currentTime).toBe(40.2);
  expect(seek.max).toBe('40.2');
  expect(seek.getAttribute('aria-valuetext')).toBe(
    'End of clip, 40.2 seconds of 40.2 seconds',
  );
  back.emit('click');
  expect(audio.currentTime).toBeCloseTo(25.2);
  seek.valueAsNumber = 5.5;
  seek.emit('input');
  expect(audio.currentTime).toBe(5.5);
  back.emit('click');
  expect(audio.currentTime).toBe(0);
});

it('moves by an announced second per arrow press and leaves other keys native', () => {
  const { audio, seek, load, loadMetadata } = setup();
  load();
  loadMetadata();
  const right = Object.assign(new Event('keydown', { cancelable: true }), {
    key: 'ArrowRight',
  });
  seek.dispatchEvent(right);
  expect(right.defaultPrevented).toBe(true);
  expect(audio.currentTime).toBe(1);
  expect(seek.getAttribute('aria-valuetext')).toBe('1 second of 40.2 seconds');

  const end = Object.assign(new Event('keydown', { cancelable: true }), {
    key: 'End',
  });
  seek.dispatchEvent(end);
  expect(end.defaultPrevented).toBe(false);
});

it('distinguishes fractional positions within a sub-second clip', () => {
  const { audio, seek, elapsed, duration, load, loadMetadata } = setup();
  load();
  loadMetadata(0.42);
  expect(seek.getAttribute('aria-valuetext')).toBe('0 seconds of 0.42 seconds');
  seek.valueAsNumber = 0.17;
  seek.emit('input');
  expect(seek.getAttribute('aria-valuetext')).toBe(
    '0.17 seconds of 0.42 seconds',
  );
  audio.currentTime = 0.419;
  audio.emit('timeupdate');
  expect(seek.getAttribute('aria-valuetext')).not.toContain('End of clip');
  audio.ended = true;
  audio.emit('ended');
  expect(seek.value).toBe(seek.max);
  expect(seek.getAttribute('aria-valuetext')).toBe(
    'End of clip, 0.42 seconds of 0.42 seconds',
  );
  expect([elapsed.textContent, duration.textContent]).toEqual(['0:00', '0:00']);
});

it.each(['0.75', '1', '1.25', '1.5', '1.75', '2'])(
  'applies %s× speed and preserves it across replacement',
  (rate) => {
    const { audio, play, seek, speed, elapsed, load, loadMetadata, unload } =
      setup();
    load();
    loadMetadata();
    speed.value = rate;
    speed.emit('change');
    expect(audio.playbackRate).toBe(Number(rate));
    play.emit('click');
    audio.currentTime = 12;
    unload();
    expect(audio.paused).toBe(true);
    expect(play.disabled).toBe(true);
    expect(seek.disabled).toBe(true);
    expect(speed.value).toBe(rate);
    expect(elapsed.textContent).toBe('0:00');

    load('blob:next', 'Heart');
    loadMetadata();
    expect(audio.paused).toBe(true);
    expect(audio.playbackRate).toBe(Number(rate));
    expect(speed.value).toBe(rate);
    expect(seek.value).toBe('0');
  },
);

it('reflects rate changes reported by the element and does not apply invalid options', () => {
  const { audio, speed, load, loadMetadata } = setup();
  load();
  loadMetadata();
  audio.playbackRate = 1.5;
  audio.emit('ratechange');
  expect(speed.value).toBe('1.5');
  speed.value = '3';
  speed.emit('change');
  expect(speed.value).toBe('1.5');
  expect(audio.playbackRate).toBe(1.5);
});

it('shows the endpoint at completion, then follows the element when playback restarts', () => {
  const { audio, play, seek, elapsed, load, loadMetadata } = setup();
  load();
  loadMetadata();
  play.emit('click');
  audio.currentTime = 40.2;
  audio.ended = true;
  audio.emit('ended');
  expect(play.getAttribute('aria-label')).toBe('Play audio');
  expect(seek.value).toBe(seek.max);
  expect(elapsed.textContent).toBe('0:40');
  play.emit('click');
  expect(play.getAttribute('aria-label')).toBe('Pause audio');
  expect(seek.value).toBe('0');
});

it('reports retryable playback failures, not interruptions or failures from replaced audio', async () => {
  const { audio, play, error, load, loadMetadata, unload } = setup();
  load();
  loadMetadata();
  audio.play.mockRejectedValueOnce(new Error('Playback denied'));
  play.emit('click');
  await Promise.resolve();
  expect(error.textContent).toContain('Try pressing Play again');

  audio.play.mockRejectedValueOnce(
    new DOMException('Interrupted', 'AbortError'),
  );
  play.emit('click');
  await Promise.resolve();
  expect(error.textContent).toBe('');

  let rejectPlay;
  audio.play.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        rejectPlay = reject;
      }),
  );
  play.emit('click');
  unload();
  load('blob:next');
  rejectPlay(new Error('Previous clip'));
  await Promise.resolve();
  expect(error.textContent).toBe('');

  audio.error = { code: 3 };
  audio.emit('error');
  expect(play.disabled).toBe(true);
});

it('uses supported Media Session actions and clears metadata and state when unloaded', () => {
  const actions = new Map();
  const mediaSession = {
    metadata: null,
    playbackState: 'none',
    setActionHandler: (action, handler) => {
      if (action === 'seekbackward') throw new Error('Unsupported action');
      actions.set(action, handler);
    },
  };
  const { audio, load, loadMetadata, unload } = setup({
    mediaSession,
    createMetadata: (narrator) => ({ artist: narrator }),
  });
  load();
  loadMetadata();
  expect(mediaSession.metadata.artist).toBe('Isabella');
  expect(mediaSession.playbackState).toBe('paused');
  actions.get('play')();
  expect(mediaSession.playbackState).toBe('playing');
  actions.get('seekforward')({ seekOffset: 7 });
  expect(audio.currentTime).toBe(7);
  actions.get('seekforward')({});
  expect(audio.currentTime).toBe(22);
  audio.ended = true;
  audio.emit('ended');
  expect(mediaSession.playbackState).toBe('paused');
  actions.get('pause')();
  expect(audio.paused).toBe(true);
  unload();
  expect(mediaSession.metadata).toBeNull();
  expect(mediaSession.playbackState).toBe('none');
  expect([...actions.values()]).toEqual([null, null, null]);
});
