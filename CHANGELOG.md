# Changelog

## v0.1.3 — Unreleased

- Added Onyx (American English) and Daniel (British English). Heart and Isabella remain available; Isabella is still the default.
- Added Downlink branding and Signal Tile artwork for supported system media controls.
- Over-budget briefings now show accessible shortening guidance instead of being silently truncated. The draft and previous clip stay available, and a successful replacement does not autoplay.
- Added **Accelerated (experimental)**, an opt-in fp32 WebGPU/CPU mode for narrowly validated desktop Mac configurations. An uncached model may require a separate download of about 326 MB, with confirmation. Single-threaded q8 WASM remains the default and fallback on all platforms; iPhone uses Compatibility only.

**Known limitations:** Warmed offline synthesis worked with cached speech assets in the tested previews. Fresh-worker startup while offline failed in the tested iPhone Chrome and Safari previews, and full offline page reload failed in the tested preview environments. Recovery from simulated GPU failure was verified; real GPU device loss and broader desktop coverage were not. See the [production verification record](./benchmark-results/webgpu-production.md) for the tested configurations and evidence.

## Earlier releases

- [v0.1.2 prerelease](https://github.com/jortronQ/downlink/releases/tag/v0.1.2) — Listening Deck and accessibility improvements.
