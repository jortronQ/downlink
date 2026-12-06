const skipSeconds = 15;
const arrowSeekOffsets = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowUp: 1,
};

function wholeSeconds(time) {
  return Number.isFinite(time) && time > 0 ? Math.floor(time) : 0;
}

export function formatPlaybackTime(time) {
  const seconds = wholeSeconds(time);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const clockSeconds = String(seconds % 60).padStart(2, '0');
  return hours
    ? hours + ':' + String(minutes).padStart(2, '0') + ':' + clockSeconds
    : minutes + ':' + clockSeconds;
}

function spokenTime(time) {
  const hundredths = Math.round(time * 100);
  if (time > 0 && hundredths === 0) return 'less than 0.01 seconds';
  const minutes = Math.floor(hundredths / 6000);
  const remainder = (hundredths % 6000) / 100;
  const secondLabel = remainder + (remainder === 1 ? ' second' : ' seconds');
  if (!minutes) return secondLabel;
  return minutes + (minutes === 1 ? ' minute ' : ' minutes ') + secondLabel;
}

export function initialiseAudioPlayer(
  player,
  audio,
  { mediaSession, createMetadata },
) {
  if (!player || typeof audio.play !== 'function') return;

  const seek = player.querySelector('#seek');
  const elapsed = player.querySelector('#playback-elapsed');
  const duration = player.querySelector('#playback-duration');
  const back = player.querySelector('#skip-back');
  const toggle = player.querySelector('#toggle-playback');
  const forward = player.querySelector('#skip-forward');
  const playIcon = player.querySelector('#play-icon');
  const pauseIcon = player.querySelector('#pause-icon');
  const speed = player.querySelector('#playback-speed');
  const error = player.querySelector('#playback-error');
  if (
    seek?.type !== 'range' ||
    ![
      elapsed,
      duration,
      back,
      toggle,
      forward,
      playIcon,
      pauseIcon,
      speed,
      error,
    ].every(Boolean)
  )
    return;

  const speedOptions = Array.from(speed.options, (option) => option.value);
  let preferredRate = Number(speed.value);

  function hasClip() {
    return Boolean(audio.getAttribute('src')) && !audio.error;
  }

  function canSeek() {
    return hasClip() && Number.isFinite(audio.duration) && audio.duration > 0;
  }

  function renderPosition() {
    const seekable = canSeek();
    const total = seekable ? audio.duration : 0;
    const current = seekable
      ? audio.ended
        ? total
        : Math.min(audio.currentTime, total)
      : 0;
    seek.disabled = back.disabled = forward.disabled = !seekable;
    seek.max = String(total);
    seek.value = String(current);
    seek.style.setProperty(
      '--position',
      (seekable ? (current / total) * 100 : 0) + '%',
    );
    let positionLabel = 'Audio not available for seeking';
    if (seekable) {
      positionLabel = spokenTime(current) + ' of ' + spokenTime(total);
      if (current === total) positionLabel = 'End of clip, ' + positionLabel;
    }
    if (seek.getAttribute('aria-valuetext') !== positionLabel) {
      seek.setAttribute('aria-valuetext', positionLabel);
    }
    const elapsedLabel = formatPlaybackTime(current);
    if (elapsed.textContent !== elapsedLabel)
      elapsed.textContent = elapsedLabel;
    const durationLabel = seekable ? formatPlaybackTime(total) : '—:—';
    if (duration.textContent !== durationLabel)
      duration.textContent = durationLabel;
  }

  function renderState() {
    const available = hasClip();
    const playing = available && !audio.paused && !audio.ended;
    toggle.disabled = speed.disabled = !available;
    playIcon.toggleAttribute('hidden', playing);
    pauseIcon.toggleAttribute('hidden', !playing);
    toggle.setAttribute('aria-label', playing ? 'Pause audio' : 'Play audio');
    speed.value = String(available ? audio.playbackRate : preferredRate);
    renderPosition();

    if (mediaSession && 'playbackState' in mediaSession) {
      const state = !available ? 'none' : playing ? 'playing' : 'paused';
      try {
        if (mediaSession.playbackState !== state)
          mediaSession.playbackState = state;
      } catch {
        // The element remains the source of truth if this platform rejects the state.
      }
    }
  }

  function seekTo(time) {
    if (!canSeek() || !Number.isFinite(time)) return;
    audio.currentTime = Math.min(audio.duration, Math.max(0, time));
    renderPosition();
  }

  async function play() {
    if (!hasClip()) return;
    const source = audio.getAttribute('src');
    error.textContent = '';
    try {
      await audio.play();
    } catch (failure) {
      if (source !== audio.getAttribute('src') || !hasClip()) return;
      renderState();
      // Pausing or resetting the element may abort a pending play request.
      if (audio.paused && failure?.name !== 'AbortError') {
        error.textContent =
          'Playback could not start. Try pressing Play again.';
      }
    }
  }

  function applyRate(rate) {
    try {
      audio.playbackRate = rate;
      return audio.playbackRate === rate;
    } catch {
      return false;
    }
  }

  const mediaActions = {
    play,
    pause: () => {
      if (hasClip()) audio.pause();
    },
    seekbackward: ({ seekOffset = skipSeconds } = {}) => {
      seekTo(audio.currentTime - seekOffset);
    },
    seekforward: ({ seekOffset = skipSeconds } = {}) => {
      seekTo(audio.currentTime + seekOffset);
    },
  };

  function setClip(narrator) {
    error.textContent = '';
    if (hasClip()) applyRate(preferredRate);
    if (mediaSession) {
      try {
        if ('metadata' in mediaSession) {
          mediaSession.metadata = narrator
            ? (createMetadata?.(narrator) ?? null)
            : null;
        }
      } catch {
        // Metadata may be unavailable even when action handlers are supported.
      }
      if (typeof mediaSession.setActionHandler === 'function') {
        for (const [action, handler] of Object.entries(mediaActions)) {
          try {
            mediaSession.setActionHandler(action, narrator ? handler : null);
          } catch {
            // Browsers can expose Media Session without supporting every action.
          }
        }
      }
    }
    renderState();
  }

  toggle.addEventListener('click', () => {
    if (audio.paused || audio.ended) play();
    else mediaActions.pause();
  });
  back.addEventListener('click', () => mediaActions.seekbackward());
  forward.addEventListener('click', () => mediaActions.seekforward());
  seek.addEventListener('input', () => seekTo(seek.valueAsNumber));
  seek.addEventListener('keydown', (event) => {
    // Keep a predictable one-second arrow step, clamped to short clips.
    const offset = arrowSeekOffsets[event.key];
    if (
      !offset ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    seekTo(audio.currentTime + offset);
  });
  speed.addEventListener('change', () => {
    if (hasClip() && speedOptions.includes(speed.value)) {
      const rate = Number(speed.value);
      if (applyRate(rate)) {
        preferredRate = rate;
        error.textContent = '';
      } else {
        error.textContent = 'This browser could not set that playback speed.';
      }
    }
    renderState();
  });
  audio.addEventListener('loadedmetadata', () => {
    // Loading a new resource can reset playbackRate to the browser default.
    if (hasClip()) applyRate(preferredRate);
    renderState();
  });
  for (const event of [
    'play',
    'playing',
    'pause',
    'ended',
    'emptied',
    'error',
    'ratechange',
  ]) {
    audio.addEventListener(event, renderState);
  }
  for (const event of ['durationchange', 'timeupdate', 'seeking', 'seeked']) {
    audio.addEventListener(event, renderPosition);
  }

  renderState();
  player.hidden = false;
  return { setClip };
}
