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
