# Production desktop inference check (#5)

This check exercises the built Downlink page, not the experimental benchmark selector. Compare it with the [desktop experimental screen](./webgpu-desktop.md), which verified actual GPU kernels and CPU partitioning. The production build uses the same pinned fp32 weights, runtime and default graph optimisation, without per-run kernel tracing.

- Browser and host: Chrome 158.0.8127.109, macOS 26.6.2 (25G83), Apple M1 Pro. Build assets: `index-C3WZJY3O.js`, `speech-worker-D12NtqXv.js`, `speech-webgpu-worker-BqqBhiUC.js`. The desktop gate was not bypassed.
- Same loopback origin and isolated browser profile for both configurations. Both model variants and configs were already cached and model network requests were blocked. Heart was already cached; the remaining exact narrator assets were seeded in the origin's normal voice cache after the automated browser's redirected narrator requests failed in both modes. This tests warmed cache reuse, not production cold acquisition.
- Used the public short fixture at speed 1. Each narrator had an untimed warm-up before repeated measurements in the same live worker. Verify native audio metadata, play/pause without autoplay, matching transcript and narrator metadata, and finite 24 kHz mono waveform samples. No subjective listening is claimed here.

The warmed fp32 production path generated all four voices, with three measured short clips per voice after warm-up. Native playback and the captured narration metadata matched each submitted snapshot. Every inspected fp32 clip was finite, with no samples at or near full scale or outside ±1. A warm live-worker Daniel request also reached playable audio under emulated network loss; this is not an offline restart test.

| Narrator | fp32 warm generation, median (range) |   Audio | Median RTF |
| -------- | -----------------------------------: | ------: | ---------: |
| Heart    |                1.403 s (1.402–1.404) | 6.500 s |     0.216× |
| Isabella |                2.410 s (1.388–2.593) | 6.475 s |     0.372× |
| Onyx     |                2.485 s (1.403–2.761) | 6.525 s |     0.381× |
| Daniel   |                2.212 s (1.248–2.393) | 6.200 s |     0.357× |

In the same production profile, Heart Compatibility produced 6.575 s of playable audio, with warm repeats taking 14.040 s and 97.393 s after a 14.144 s warm-up. The long repeat was retained; its cause was not measured. A third attempt was stopped by the test driver, not an app failure. The automation also observed the window switch to hidden during a later Compatibility block. For the remaining narrator checks, the scratch browser was relaunched with background throttling disabled. One technical q8 check per narrator passed: Isabella 14.411 s (6.550 s audio), Onyx 13.840 s (6.500 s audio), and Daniel 14.088 s (6.200 s audio). These are not matched timing pairs. Both modes produced finite, unclipped audio and correct metadata, with no observed Hugging Face request after priming.

Do not use these production timings as a controlled speedup estimate across voices. The earlier foreground desktop benchmark remains the stronger matched Heart near-limit performance evidence: 46.636 s median q8 versus 4.482 s fp32 (21.100 and 21.075 s audio, respectively).

The benchmark-only recovery tools and experimental variants are not entry points of the production build. Automated fault tests cover one Compatibility retry, stale GPU responses, interruption recovery without replay, token rejection without fallback, cancellation, storage and lock ownership, and preservation of existing output. Hardware device-loss recovery, cold narrator requests outside the automation profile, broader desktop support and this production build's iPhone and assistive-technology behaviour still require verification.

## Combined branding and optimisation check

Chrome 158.0.8127.109 on macOS 26.6.2, production entry `index-BFPBhVxc.js`, warmed model and narrator caches. All four narrators generated and played a short clip through each real production worker. The previous clip, transcript, narrator and artwork stayed associated while the next clip was in flight; the Signal Tile URLs stayed the same across narrators and backends. Real accelerated over-budget rejection kept the existing clip and Generate focus without creating a fallback worker.

An injected GPU-loss message retired the accelerated worker before exactly one real Compatibility retry. Separately simulated artwork rejection retained Media Session title and narrator, and a simulated playback error cleared audio, transcript and Media Session metadata and restored focus. These checks do not reproduce hardware device loss or a browser process termination. No new listening, cold-download, offline restart, or iPhone results were collected on this combined build.

## Owner verification — 17–18 December 2026

Sources: [Chrome on iPhone report](https://github.com/jortronQ/downlink/pull/24#issuecomment-7805425583) and [desktop report](https://github.com/jortronQ/downlink/pull/24#issuecomment-7830759218). These are owner observations, separate from the earlier scripted runs above. Both used `index-IHqsCIB0.js`, originally built from `b80a583` plus the local replacement-audio fix. A clean build of [`2a0bcc5`](https://github.com/jortronQ/downlink/commit/2a0bcc502cc9e4380c1de38151e1d38243ba1756) reproduced the retained production directory byte-for-byte. The application SHA-256 is `2464d0a66e6162ea28844f9b35df806dae654cfe94ad469776bbf90d56c3556e`; the q8 and WebGPU workers are `speech-worker-D12NtqXv.js` and `speech-webgpu-worker-BqqBhiUC.js`.

- **iPhone 13, iOS 27.2.1, Chrome 159.0.8154.57:** Compatibility and Isabella were default; all four voices generated complete short clips. Playback, metadata, replacement without autoplay, cancellation and retry passed. Short generation: Isabella 16.2 s (good), Heart 14.3 s (good), Onyx 15.6 s (acceptable), Daniel 14.3 s (acceptable). VoiceOver announced repeated rejection without moving focus or rereading the textarea; editing cleared the error, and the 512-token retry played to the end. The original fixture was rejected at 531 tokens. Not every branding, Settings VoiceOver or leaving-page cleanup subcheck was evidenced separately. Safari was not tested on that build; see the independent retest below.
- **MacBook Pro, M1 Pro, 16 GB, macOS 26.6.2, Chrome 158.0.8127.108:** Keyboard Settings, Cancel initial focus, Escape and focus restoration, one-time Compatibility choice and explicit fp32 acquisition passed. Preparation took 30.6 s; first accelerated inference took 1.6 s. All four voices played complete clips, with correct transcript, narrator and artwork; replacement and cancellation preserved the prior clip until ready. The owner preferred the accelerated samples, particularly Daniel; this is a subjective observation. Reload during an active attempt restored Compatibility, explained the interruption and did not replay. Repeated 531-token rejection preserved the current clip without fallback and the 512-token retry was complete, but VoiceOver on macOS Chrome did **not** announce the rejection. Tab reaching the browser toolbar did not establish an escape into underlying app controls.

### Matched warm Heart runs on the owner's Mac

| Fixture    | q8 WASM runs (s) | Median (s) | fp32 mixed WebGPU/CPU runs (s) | Median (s) | Generation time reduction |
| ---------- | ---------------- | ---------: | ------------------------------ | ---------: | ------------------------: |
| Short      | 14.1, 14.0, 13.8 |      14.00 | 1.9, 1.5, 1.5                  |       1.50 |                     89.3% |
| Near-limit | 44.5, 45.6, 45.0 |      45.00 | 4.5, 4.3, 4.3                  |       4.30 |                     90.4% |

All 12 measured runs and seven controls passed in foreground Chrome with warmed models and the expected backend. The medians are 9.33× and 10.47× faster for these runs, not general device guarantees. Actual GPU device loss and browser-process termination were not tested.

### Offline coverage

- **Desktop:** A warmed worker generated with all four narrators offline. With the page already loaded, a fresh worker initialised offline and used cached accelerated assets for Heart and Daniel under Chrome network emulation. Full offline page reload failed; reconnection restored both backends.
- **iPhone:** With Airplane Mode on and Wi-Fi off, all four voices generated in a warmed worker. After an online reload and online Isabella warm-up, Onyx and Daniel generated offline on first use in that worker from cached narrator assets. Fresh-worker startup with the connection already off failed before the worker became ready; a full offline reload also failed. Reconnecting restored generation. The early worker failure is not evidence of a model or narrator cache miss.

Neither result verifies full offline application support. The existing release scope does not add a service worker or guarantee that the app shell or worker script is available on offline navigation.

### Targeted VoiceOver verification — Variant F

In the [follow-up lab](https://github.com/jortronQ/downlink/pull/24#issuecomment-7861944587), Variant F was the only new candidate to pass on both devices. The [owner then reported all 24 targeted checks passed](https://github.com/jortronQ/downlink/pull/24#issuecomment-7865531534) using real inference in the production preview with `index-DkBbVyV0.js` (SHA-256 `1fd243fe5842653d26d8650cf0e151145896daebc7d2727f8501b0891262dcc6`). The macOS Chrome and iPhone Chrome checks covered the initial rejection, three identical retries, a corrected submission that played to the end, and another rejection after success. The numbered shortening guidance was spoken once per rejection, focus stayed on Generate, and the textarea was not reread. The current clip, transcript, metadata and backend were preserved on rejection; editing cleared the error.

These results are specific to the owner-tested build and browsers. The Mac VoiceOver status-text preference was not recorded for the production retest. This Chrome retest did not cover iPhone Safari, the remaining modal checks or the offline disposition. No backend, model, runtime or benchmark changes are attributed to Variant F.

### Independent iPhone Safari owner verification

The [owner's Safari report](https://github.com/jortronQ/downlink/pull/24#issuecomment-7866172909) covers iOS 27.2.1 on `index-DkBbVyV0.js` at the [round 4 reviewed head](https://github.com/jortronQ/downlink/pull/24#issuecomment-7865616935), `5599b782cf6ba438316329a32fd8e1183ab5b274`. The Safari version was not separately recorded. These are owner observations, not independently reproduced.

- **Generation and playback (9/9):** All four narrators played to the end. Isabella and Compatibility were the defaults; acceleration was unavailable. Manual controls, Lock Screen artwork and metadata, clip replacement and no autoplay passed. Short generation: Isabella 15.7 s (good), Heart 15.2 s (quality not recorded), Onyx 15.8 s (acceptable), Daniel 14.7 s (acceptable).
- **Cancellation, validation and VoiceOver (20/20):** Cancellation kept the previous clip and metadata and restored controls. Four successive rejections plus one after a successful retry each spoke the complete numbered guidance once. Generate focus, error association and no textarea reread passed. Safari rejected 531 tokens and generated the corrected 357-token clip in 48.9 s; the exact 512-token acceptance boundary was not retested in Safari.
- **Offline, cache and recovery (15/17):** Warmed offline generation with all four narrators, model reuse, metadata, Lock Screen playback and persistent narrator cache reuse after an online reload and warm-up passed. After cancellation while offline, fresh-worker startup failed; a full offline reload also failed. Reconnection restored generation. These are known preview limitations, not evidence of a model-cache miss or support for full offline page loading.

No new Safari-specific defect was identified. The technical lead recommends no further VoiceOver or narrator/performance retests on this build.

### Desktop consent modal and offline disposition

The [macOS Chrome owner check](https://github.com/jortronQ/downlink/pull/24#issuecomment-7866359195) confirmed that Tab, Shift+Tab and pointer input could not reach underlying page controls while the download dialog was open. Escape cancelled the dialog and restored focus to Generate audio; the existing clip remained available. Browser-toolbar focus is not a breach of webpage inertness. The asset fingerprint was not separately recorded for this check.

The [owner accepted the documented offline limits](https://github.com/jortronQ/downlink/pull/24#issuecomment-7866391923) for this scope. Warmed offline synthesis and narrator cache reuse passed; desktop cached fresh-worker startup passed. Fresh-worker startup offline failed in the tested iPhone Chrome and Safari previews, and full offline page reload failed in the tested preview environments. Reconnecting restored generation. These results do not establish a model-cache miss or full offline application support. Worker and page delivery remain separate follow-up work in [#8](https://github.com/jortronQ/downlink/issues/8).

[Issue #4 closed](https://github.com/jortronQ/downlink/issues/4) on owner-approved narrowed comparison scope. See the [screening disposition](./screening-conclusion.md#final-disposition--19-december-2026) for deferred work. These verification results and the offline decision are not merge, release or deployment approval.
