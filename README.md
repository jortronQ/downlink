# Downlink

**Your personal audio briefing.**

Downlink turns short written briefings into natural-sounding audio in your browser. Speech is generated on your device. Downlink does not upload your text, send analytics or save your briefings or audio.

[Open Downlink](https://jortronq.github.io/downlink/)

## Features

- Four English narrators: Isabella (British English, default), Heart (American English), Onyx (American English) and Daniel (British English).
- A Listening Deck with play and pause, a seek slider, 15-second skips and adjustable playback speed. If the custom player cannot start, Downlink shows the browser’s native controls instead.
- A collapsible transcript that matches the clip, even if you edit the draft while or after generating it.

## Browser requirements

Downlink targets Chrome and Safari on iOS, and Chrome, Safari and Firefox on desktop. It requires module workers, WebAssembly SIMD and native WAV playback. It does not require WebGPU.

**Settings → Speech inference** defaults to **Compatibility**. Supported desktops can opt into **Accelerated (experimental)**, which may require a separate 326 MB model download. iPhone uses Compatibility. Both options generate speech locally.

## Run locally

Use Node.js 24 LTS and pnpm 12.30.1 (pinned in [package.json](./package.json)). From the project directory, run:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://localhost:5173/downlink/](http://localhost:5173/downlink/).

## Use Downlink

1. In the **Briefing Studio**, edit the sample or paste a short English briefing of up to 350 characters.
2. Choose a narrator and select **Generate audio**. Downlink loads each narrator's voice data on first use; this and the initial model load may need an internet connection. Generation can take a minute or more on a phone; keep Downlink in the foreground on iPhone.
3. In the **Listening Deck**, select **Play audio** to listen or expand **Transcript** to read the text used for the clip.

Starting another generation leaves the current clip, transcript and narrator details available until the replacement is ready to play. A briefing with dense text, such as a long run of numbers, can be too long to speak in one go even under 350 characters. If Downlink asks you to shorten it, your draft and any previous audio remain available. The selected playback speed carries over to new clips, but closing or reloading the page discards the clip and resets playback speed. For troubleshooting, expand **Diagnostic log** after selecting **Generate audio**.

## Brand reference

See the [brand reference](./BRAND.md) for the approved assets, usage, and local preview.

## Development and licence

See the [development guide](./DEVELOPMENT.md) for the roadmap, progress, testing and deployment instructions.

Downlink is MIT-licensed. Kokoro and its model are separately licensed under Apache 2.0.
