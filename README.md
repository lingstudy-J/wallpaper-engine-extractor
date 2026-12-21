<div align="center">
  <img src="electron/assets/icon.png" width="88" alt="">
  <h1>Wallpaper Engine Extractor</h1>
  <p>Turn a Wallpaper Engine scene, video frame, or texture into a still image at its native resolution.</p>
  <p>
    <a href="https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest"><img src="https://img.shields.io/github/v/release/lingstudy-J/wallpaper-engine-extractor?color=2563eb" alt="Latest release"></a>
    <a href="https://github.com/lingstudy-J/wallpaper-engine-extractor/releases"><img src="https://img.shields.io/github/downloads/lingstudy-J/wallpaper-engine-extractor/total?color=0f766e" alt="Total downloads"></a>
    <a href="#license"><img src="https://img.shields.io/badge/license-MIT-475569" alt="MIT license"></a>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-475569" alt="Windows, macOS, Linux">
  </p>
  <p>
    <a href="https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest/download/wallpaper-engine-extractor-win-x64.zip"><img src="https://img.shields.io/badge/Download-Windows%20x64%20ZIP-2563eb?style=for-the-badge" alt="Download Windows x64 ZIP"></a>
    <a href="https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest/download/wallpaper-engine-extractor.html"><img src="https://img.shields.io/badge/Download-Standalone%20HTML-0f766e?style=for-the-badge" alt="Download standalone HTML"></a>
  </p>
  <p><a href="#export-your-first-image">Quick start</a> · <a href="#supported-formats">Supported formats</a> · <a href="#faq">FAQ</a> · <a href="https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest">Release notes &amp; checksums</a></p>
</div>

![Wallpaper selection, scene preview, and export controls in the English interface](docs/screenshot.png)

## Features

- **English and Simplified Chinese** — Switch languages without reopening your collection.

- **Local processing** — Open files directly from your computer. No upload or account is required.
- **Scene and texture export** — Save the composed scene or browse individual layers to find the original artwork.
- **Frame selection** — Scrub through a video and capture the frame you want at its original dimensions.
- **Batch export** — Save a collection or all candidates as a ZIP. Track progress or cancel while it runs.

## Download

| Edition | Platform | How to run |
| --- | --- | --- |
| [Portable ZIP](https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest/download/wallpaper-engine-extractor-win-x64.zip) | Windows x64 | Extract the entire ZIP and run the unsigned executable. Keep the other files beside it. |
| [Standalone HTML](https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest/download/wallpaper-engine-extractor.html) | Windows, macOS, Linux | Save the file and open it locally in Chrome or Edge. No web server is required. |

## Wallpaper usage

> **Extracted wallpapers are for personal use only.** Respect the original creators. Do not misappropriate Wallpaper Engine artwork or use extracted images commercially without permission from the original wallpaper creator.

The MIT license applies to the software source code only. It grants no rights to the wallpapers you extract.

## Export your first image

Choose **English** or **简体中文** in the top bar. The app follows your browser language on first launch and remembers your selection when local storage is available. To try it without a Steam library, choose the **Try demo** button on the welcome screen.

1. **Open a folder.** Drag in a single wallpaper folder or use the top-right folder button. To browse your entire collection, select `steamapps/workshop/content/431960` inside your Steam library.
2. **Pick a view.** Select a wallpaper on the left. Check the preview dimensions, switch textures, or scrub the video timeline.
3. **Save the result.** Choose **PNG** for transparency or **JPG** for a dark background. Filenames include the dimensions, such as `Sunset_3840x2160.png`. Use **ZIP** at the bottom left to export the collection.

## Supported formats

| Input | What you can save | Output dimensions |
| --- | --- | --- |
| Scene (`scene.pkg`, `scene.json`) | Composite of supported visible layers | Scene projection size |
| Texture (`.tex`) | Individual image | Texture dimensions |
| Video (MP4, WebM) | Selected frame | Native video dimensions |
| Web wallpaper | Largest image asset by pixel area | Asset dimensions |

## FAQ

<details>
<summary><strong>Why is my image smaller than expected?</strong></summary>

A Workshop preview is often a thumbnail. Select the scene composite or show all textures and check their dimensions before exporting. A web wallpaper may draw parts of its image with scripts or canvas, so its largest asset may show only part of the design.

</details>

<details>
<summary><strong>Why does the scene look different from Wallpaper Engine?</strong></summary>

The renderer follows layer order, parent transforms, visibility, tint, opacity, and supported blend modes. It draws supported skeletal meshes in their rest pose. If a mesh cannot be reconstructed, try exporting its textures.

Particles, shader effects, physics, audio reactions, and cursor parallax are omitted. Solid layers with effects are skipped to avoid covering the artwork. Scene composites omit recognized live clocks and calendars, including matching dial and emoticon layers on supported widgets. Time displays baked into an image or video remain visible. Missing fonts may be substituted, and video textures use an early frame.

</details>

<details>
<summary><strong>Why is a video or wallpaper missing from my export?</strong></summary>

Video decoding depends on the codecs available in your browser or Electron. Batch export also skips presets and dependencies because they do not provide a standalone wallpaper.

</details>

<details>
<summary><strong>Can I use the app offline?</strong></summary>

Yes. Once downloaded, either edition processes local files without a server. Only open wallpapers you trust because scenes can include scripted text.

</details>

## Development

<details>
<summary><strong>Build from source, run checks, and explore the renderer</strong></summary>

Use Node.js 22 or later. Run commands from the repository root.

```sh
node tools/build.mjs
```

Open the generated HTML file in `dist/`. The browser build requires no npm install.

For the Windows x64 app, install the pinned Electron dependencies and package the app. The last step requires Python 3 and is only needed for the distribution ZIP.

```sh
npm ci --prefix electron
node tools/pack-win.mjs
python tools/make-dist-zip.py
```

### Source and checks

- [Core decoder](src/core.js) reads PKGV packages and TEX textures, including LZ4, DXT1/3/5, raw pixels, and embedded images.
- [Scene analysis](src/analyze.js) ranks candidates. The [renderer](src/render.js) assembles the composite. See the [format notes](docs/rea-analysis.md) (in Chinese) for details.
- Run `node tools/test-core.mjs` with Python 3 on PATH to check decoding and ZIP generation. Run `node tools/e2e/test-demo.mjs` after building to exercise the browser flow. Check the local Chrome path in the [E2E scripts](tools/e2e/) first.

</details>

## Contact

Email the author at [sir.lingstudy@gmail.com](mailto:sir.lingstudy@gmail.com) or [open an issue](https://github.com/lingstudy-J/wallpaper-engine-extractor/issues). For rendering problems, include your platform, wallpaper type, and expected and actual image dimensions.

## License

MIT. Wallpaper artwork belongs to its respective owners.
