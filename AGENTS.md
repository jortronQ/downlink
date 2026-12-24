# Downlink development conventions

## Scope and architecture

- Downlink is a static, privacy-first text-to-speech app. Use semantic HTML, modern CSS and vanilla JavaScript ES modules. Do not add a framework, backend, telemetry or paid API.
- Keep presentation in the HTML and CSS, UI state and browser media ownership in the main module, and speech synthesis in the module worker. Text is only passed to the same-origin worker; network requests may fetch public speech assets but must never include user text.
- Keep Kokoro.js with the q8 v1.0 ONNX model and single-threaded WebAssembly as the known-good baseline and fallback. Do not require cross-origin isolation or WebGPU. Any change to the production default requires the owner's explicit approval based on benchmark evidence. Keep the ONNX runtime JS and WASM from the same locked Transformers.js release and serve them from the same origin as the worker.
- Load the model on demand and reuse it within a live worker. Only one request may be active. The page owns generated audio object URLs and releases replaced clips and resources on non-cached navigation.
- Keep v0.1 focused on generating and playing one short English briefing at a time. Refer to the [development roadmap](./DEVELOPMENT.md#roadmap) for future milestones; do not introduce persistence, queuing or progressive playback before those milestones.
- The Vite base is `/downlink/`. Use Vite-managed asset URLs for the app, worker and runtime. Do not assume site-root paths or development-only server behaviour.
- Before creating or modifying visual assets, follow the [written branding guide](./BRAND.md) for approved sources, colour, sizing and raster exports. Keep the branding exploration and reference pages development-only.
- Use Australian English and descriptive naming. Comment on constraints or decisions that are not obvious from the code.

## Accessibility and compatibility

- Target WCAG 2.2 AA. Keep meaningful labels, visible focus indicators, keyboard operation and native controls. Announce milestones and errors without announcing every timer tick or download update.
- Support system light and dark modes, narrow screens and zoom. Keep touch targets comfortable and never make colour the sole indicator of state.
- The primary target is Chrome on iOS; Safari on iOS is the secondary mobile target. The desktop targets are Chrome, Safari and Firefox. Verify Chrome and Safari separately on iPhone: shared WebKit foundations do not guarantee identical behaviour.
- Use feature detection and handle runtime failures instead of branching on browser names or user-agent strings. Keep playback user-initiated.
- Test audio playback, WebAssembly inference, module workers, public asset caching and Media Session behaviour on each target using the production build without a development server or cross-origin isolation. In v0.1, verify basic playback and Media Session actions; chapter controls and the IndexedDB library are later milestones.
- Record results by browser and OS version. Do not mark iPhone tests complete without the owner's verification.

## Development commands

- Use Node.js 24 LTS, pnpm 12.30.1 and `pnpm install --frozen-lockfile` with the committed lockfile.
- `pnpm dev`: local development.
- `pnpm lint`, `pnpm format:check`, `pnpm test`: check source and worker behaviour.
- `pnpm format`: apply Prettier formatting.
- `pnpm build` and `pnpm preview`: build and preview the Pages artefact under `/downlink/`.

Distinguish automated checks, local production checks and outstanding device or deployment checks in handoffs.

## Agent collaboration

- For issue-led work shared by ChatGPT, Codex and the owner, follow the [Downlink collaboration pilot](./COLLABORATION.md).

## GitHub operations

- Explicitly target `jortronQ/downlink` on GitHub.com and use the personal `jortronQ` account, not the work account. Before any remote mutation, verify the repository and authenticated identity; for Git pushes, also verify the push remote and its SSH identity or HTTPS credentials.
- Use a command-scoped authentication context without changing the globally active GitHub CLI account. Never print, log or otherwise expose authentication tokens.
- Do not create or modify a remote repository, push or deploy without the owner's authorisation.
