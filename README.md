# Downlink

**Your personal audio briefing.**

Downlink turns a written briefing into natural-sounding audio in your browser. The first milestone proves on-device speech synthesis and native audio playback with two English narrators: Isabella (British English, default) and Heart (American English).

## Browser requirements

- **Primary mobile:** Chrome on iOS.
- **Secondary mobile:** Safari on iOS.
- **Desktop:** Chrome, Safari and Firefox.

Downlink requires module workers, WebAssembly SIMD and native WAV playback. Prefer feature detection and handle failures rather than relying on browser identification. No WebGPU or cross-origin isolation is required. Test Chrome and Safari separately on iPhone: shared WebKit foundations do not guarantee identical behaviour.

## Run locally

Use Node.js 24 LTS and npm.

```sh
npm ci
npm run dev
```

Open [http://localhost:5173/downlink/](http://localhost:5173/downlink/). Edit the sample or paste a short English briefing, choose a narrator and select **Generate audio**. When audio is ready, press **Play audio** in the Listening Deck. Use the slider or the 15-second skip buttons to move through the clip. The deck remembers your selected playback speed for new clips until you reload or close the page. If the custom controls cannot initialise, the deck shows the browser's native controls when a clip is available.

To check the production artefact:

```sh
npm run lint
npm run format:check
npm test
npm run build
npm run preview
```

Open [http://localhost:4173/downlink/](http://localhost:4173/downlink/). The preview serves the production assets; the deployed site does not need a running Vite server.

## Speech and privacy

- Your briefing is processed in a browser worker. Downlink does not submit your text, send analytics or save briefings or audio. Closing or reloading the page discards the generated clip.
- First use may need a network connection for public speech assets. The q8 weights are roughly 92 MB and the same-origin ONNX WebAssembly runtime is approximately 22 MB. Asset hosts receive ordinary network request metadata, not your briefing.
- This release limits the editor to 350 characters for short compatibility tests. Kokoro has a finite phoneme context; if unusually dense text such as long runs of numbers sounds cut off, try a shorter sample. Long-form, multi-part generation is on the roadmap.
- Keep Downlink in the foreground while generating on iPhone. Generation speed and memory use depend on the device; mobile browsers can suspend background work or discard tabs under memory pressure.

The implementation follows the current [Kokoro.js docs](https://github.com/hexgrad/kokoro/tree/main/kokoro.js) and adapts the worker pattern from [Kokoro Web](https://huggingface.co/spaces/webml-community/kokoro-web). It uses the newer [Kokoro-82M-v1.0-ONNX model](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) for both voices, with single-threaded WASM instead of depending on the reference Space's custom isolation headers.

## Cache and performance diagnostics (v0.1.1)

Expand **Diagnostic log** after selecting **Generate audio**. The log separates worker startup, model preparation and audio generation. It also reports the worker's WebAssembly API and SIMD validation, and whether the WebGPU API is exposed. WebGPU is not used or tested with an adapter; inference remains q8 with single-threaded WASM.

| Asset                                                          | Source on a cold load                                                                          | What may be reused                                                                                                                                                                                   |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| q8 model weights, model config, tokeniser and tokeniser config | Hugging Face model repository (and its asset redirects)                                        | Transformers.js 3.8.1 checks the origin's `transformers-cache` Cache Storage before fetching; browser HTTP caching may also apply. An initialised model and tokeniser are reused in the live worker. |
| Isabella and Heart voice data                                  | Separate public Hugging Face voice files, fetched on first use of each voice                   | Kokoro.js 1.2.1 keeps loaded voices in worker memory and checks the separate `kokoro-voices` Cache Storage before fetching.                                                                          |
| App and speech worker scripts                                  | Same-origin Pages assets, including the worker bundle with bundled dependencies and phonemiser | Browser HTTP cache only. They are not stored in either model cache.                                                                                                                                  |
| ONNX Runtime ES module and WASM binary                         | Two separate same-origin Pages assets, from the locked Transformers.js release                 | Browser HTTP cache and the initialised runtime in the live worker, not the model Cache Storage.                                                                                                      |

- **Cache Storage** checks show which known entries are present before and after preparation (and around first use of a voice). An entry is not proof it was used, is valid, or will survive a restart. “Not found” applies only to the named store, not the HTTP cache. Storage access can be denied and browsers can evict entries.
- Transformers.js uses the same progress callbacks for cache reads and network responses. Downlink measures each required asset read and reports the total time to finish those reads, the overall preparation time and the remaining initialisation time after the last read. Reads are concurrent and initialisation can overlap them. The remainder is not the complete ONNX initialisation time.
- When [Resource Timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceResourceTiming) exposes delivery details, the log distinguishes browser cache delivery from observed network activity and shows request time and, if exposed, the response transfer window. Network activity can include HTTP revalidation; the response interval is not necessarily a full download. Cross-origin restrictions, browser support and missing entries (including worker or runtime script loads) can prevent attribution. No timing entry, or a zero transfer size alone, does not prove a cache hit.
- Generation time includes text processing, any first-use narrator load, inference and WAV encoding. Kokoro does not expose separate timings for these steps; a first-use narrator failure may not be distinguishable from a synthesis failure. Real-time factor is generation time divided by audio duration (lower is faster; 1× is real time).
- The browser's online/offline flag is only a hint. A failure before the worker-ready signal can be in script loading or module evaluation; it does not show that model retrieval was attempted or that memory ran out.

See the [Transformers.js environment options](https://huggingface.co/docs/transformers.js/v3.8.1/en/api/env) and the [Cache Storage API](https://developer.mozilla.org/en-US/docs/Web/API/CacheStorage) for the underlying cache controls. Downlink does not install a service worker. Cold startup may still require network access to Pages for the app, worker or runtime, and to Hugging Face for speech assets not locally available.

**Local v0.1.1 production-build check (Chromium 150.0.7871.250 in Electron, macOS 26.6.2):** Warm offline generation succeeded. After a page reload, emulated offline startup failed before the worker became ready. Reconnecting and retrying on the same page successfully started a new worker, found all four model entries and the Isabella entry already in Cache Storage, and generated audio. This verifies retention across a reload in that browser session, not across a process restart or on GitHub Pages.

**Production v0.1.1 acceptance results (GitHub Pages · Chrome on iOS · owner-verified):** Browser and OS versions were not supplied.

- Persistent model and narrator caching worked in the tested Chrome session.
- The speech worker and model initialised offline, and both Heart and Isabella generated audio offline.
- Subsequent requests reused the model in the live worker. Cache and performance diagnostics were accurate.
- WebAssembly SIMD was validated. The WebGPU API was detected, but GPU inference was not tested.
- q8 WASM generation still took about 2.4 seconds per second of audio (a real-time factor of about 2.4×).

### Verify caching on iOS

1. In a normal Chrome session, open the production Pages URL with a working connection. Record the iOS and browser versions. Generate with both voices to warm their caches, and record the **Diagnostic log** entries for model files, narrator data, worker and runtime. Where browser inspection is available, compare the named Cache Storage entries and network requests.
2. Close the Downlink tab and fully quit Chrome. Reopen it, then load the production page online **without generating**. Enable Airplane Mode and confirm Wi-Fi is off. Select **Generate audio**. Record whether a new worker becomes ready, whether each model asset is present before preparation, and where the first failure occurs, if any. Repeat with the other voice if the first run succeeds. A successful first generation in this new worker demonstrates cold inference after restart in that session, not guaranteed offline site loading or cache retention.
3. If the worker never becomes ready, the test has not established whether the model files survived. Reconnect and retry in the same page to check recovery. If needed, repeat the restart and generate online first to inspect which Cache Storage entries are already present before any reads.
4. Separately, warm the model and selected voice online and disconnect **without** closing or reloading the page. Generate again with the same voice and text: this tests live-worker reuse, not persistence. Repeat the tests separately in Safari on iOS and, where available, with storage restricted.

## Deploy to GitHub Pages

1. Use `jortronQ/downlink` on GitHub (create it if needed). Use a public repository or a GitHub plan that supports Pages for the repository's visibility. In **Settings → Pages**, select **GitHub Actions** as the source.
2. Commit the project, then set the local remote with `git remote add origin https://github.com/jortronQ/downlink.git` if it is not already configured. Push with `git push -u origin main`. The workflow checks and builds the app, uploads `dist`, and deploys it. You can also run **Check and deploy Downlink** from the **Actions** tab on `main`. Pull requests run checks only.
3. Open [https://jortronq.github.io/downlink/](https://jortronq.github.io/downlink/) from the deployment summary. No custom secrets or additional services are required. If you rename the repository, update the Vite base to match.

## v0.1 initial acceptance results

**Production GitHub Pages · Chrome on iOS · owner-verified.** Browser and iOS version numbers were not recorded. Safari on iOS and production Pages testing in desktop Chrome, Safari and Firefox are still pending. Local desktop Chrome production smoke tests passed during initial development.

- [x] Load the production Pages site in Chrome on iOS.
- [x] Generate intelligible audio of good quality with both Isabella and Heart. The module worker and WASM inference ran successfully.
- [x] Play, pause, resume and seek using the native player. Audio plays in silent mode and continues when the screen is locked or when switching browser tabs.
- [x] Reuse the loaded model on subsequent requests. With the same narrator and no page reload, generation ran offline after initialisation: 42.3 s online and 43.6 s offline for 18.2 s of audio. The log reported “Reusing loaded Kokoro model” and there were no generation errors.
- An initial cold attempt after restarting Chrome, loading the page and enabling Airplane Mode failed with “Speech worker stopped unexpectedly”, before any model events. This did not establish a model cache miss; see the later v0.1.1 production acceptance results above.
- [ ] Verify fresh-context offline failure, reconnect and retry against the updated diagnostics. Check storage-restricted sessions, public-only asset requests and that briefing text and clips do not persist after reload.
- [ ] Check light and dark modes, larger text sizes, portrait layout and keyboard access. Verify progress announcements, the timer and prevention of simultaneous requests.
- [ ] Verify native playback speed where available and record the media controls shown on the iPhone Lock Screen and in Control Centre. Background playback does not verify these controls.
- [ ] Record the browser and OS versions and repeat the applicable checks in the remaining target browsers.

**Performance baseline (Heart, q8, WASM):** Across three tests, generation averaged **43.5 s** for **18.2 s** of audio, a real-time factor of **about 2.39×**. One run reported approximately **6 s** of model preparation and **44.6 s** of generation (about **2.45×**). The preparation time was not verified as network download time.

## v0.1.2 manual verification checklist

**Local production-build smoke check (Chromium 150.0.7871.250 in Electron, macOS 26.6.2):** Generated audio with both narrators. Verified play, pause, replay after completion, skip boundaries, keyboard seeking and its accessible value, 1.75× speed retention across clip replacement, and in-page Media Session metadata and playback state. At a 320 CSS-pixel viewport in both colour schemes, the page did not scroll horizontally and the player controls measured at least 44 × 44 CSS pixels. This does not verify system media controls, VoiceOver, or any of the target browsers on their own.

Use the production artefact under `/downlink/` on a static host (the local Vite preview is fine for desktop smoke checks). Use the full sample or another briefing that generates more than 15 seconds of audio. Record the browser and OS versions and results separately for Chrome on iOS, Safari on iOS, and desktop Chrome, Safari and Firefox.

- [ ] **Playback:** Before generation and while replacing a clip, the controls are visibly disabled. Generate audio, confirm that playback never starts automatically, then play, pause and resume. Verify that elapsed and total time are readable and that generation time and audio duration still appear separately.
- [ ] **Seeking and completion:** Tap and drag the slider while paused and while playing. Try both skip buttons mid-clip and near the ends to check that they clamp to the start and end. Let playback finish, check that the slider is at the end and the control says Play, then press Play to confirm it starts again.
- [ ] **Speed and replacement:** Try all six speeds. While a clip is playing at a non-default speed, generate another clip with the other narrator. Check that the old audio stops, the new clip starts at zero without autoplay, and the selected speed carries over. Reload and check that the speed returns to 1×.
- [ ] **Layout:** Check light and dark modes on desktop and iPhone. Try a narrow portrait viewport and 200% browser zoom (also check reflow at 320 CSS pixels). Confirm the controls, times and labels do not overlap or require horizontal scrolling, and the slider and buttons are easy to touch.
- [ ] **Keyboard and VoiceOver:** Tab and Shift+Tab through enabled controls and verify visible focus, Space or Enter on buttons, arrows on the slider, and keyboard selection in the speed menu. With VoiceOver on iPhone and macOS where available, confirm that Play changes to Pause, the skip buttons announce their directions and seconds, the adjustable slider announces elapsed time relative to total time and responds to adjustment gestures, and playback does not produce repeated unsolicited time announcements.
- [ ] **iOS background and Media Session:** In Chrome and Safari separately, test silent mode, tab switching, backgrounding, and locking/unlocking with playback active. In Lock Screen and Control Centre controls (where exposed), check the briefing title and narrator and try play, pause and the skip actions. Return to the tab and verify that position and button state match. Also test interruption by another audio app and check that generating a new clip removes the previous clip's metadata and controls. Record any actions the OS does not expose; their appearance depends on the browser and OS.

Media Session integration is optional at runtime. iOS behaviour is not verified for v0.1.2 until tested on device. The app does not save playback speed or audio across reloads.

## Roadmap

### v0.1.1 — Cache diagnostics and performance instrumentation

### v0.1.2 — Accessible custom audio player

- Accessible playback controls, including 15-second skips, adjustable playback speed and basic Media Session integration where supported.

### v0.1.3 — Speech generation optimisation

### v0.2.0 — Long-form text chunking and generation queue

- Chapter-based briefings, progressive audio generation and playback buffering.

### v0.2.1 — Continuous playback and chapter navigation

- Automatic chapter advancement, previous and next chapter controls, transcript navigation and chapter-aware Media Session integration.

### v0.3 — Personal library

- Persistent briefing and audio storage using IndexedDB, with a previously generated briefing library.
- Resume playback position and persist voice and playback preferences.
- Model caching and storage management.

### v0.4 — Briefing integration

- Versioned JSON import format, plus plain-text and Markdown imports.
- Briefing title, date, chapters and source attribution.
- Convenient import of ChatGPT-generated content and shareable or downloadable briefing files.

### v1.0 — Progressive web application

- Web app manifest, service worker, offline functionality and home-screen installation where supported.
- Performance optimisation and WebGPU acceleration where practical.
- Comprehensive accessibility and cross-browser testing.

Downlink is MIT-licensed. Kokoro and its model are separately licensed under Apache 2.0.
