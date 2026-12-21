# Wallpaper Engine Extractor

Save a Wallpaper Engine scene as a still image, capture a video frame, or extract an individual texture. Files are processed locally. You can try the built-in demo without a Steam library.

## Download

| Platform | Download | How to run |
| --- | --- | --- |
| Windows x64 | [Portable ZIP](https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest/download/wallpaper-engine-extractor-win-x64.zip) | Extract the entire archive and run the executable inside. Keep the adjacent files together. The executable is unsigned. |
| Windows, macOS, Linux | [Standalone HTML](https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest/download/wallpaper-engine-extractor.html) | Save the file and open it locally in Chrome or Edge. No web server or installation is required. |

[Release notes and checksums](https://github.com/lingstudy-J/wallpaper-engine-extractor/releases/latest)

## Export your first image

The interface is in Chinese. Use the button positions below to get started.

1. Drag a wallpaper folder into the window, or use the folder button at the top right. To scan your entire collection, select `steamapps/workshop/content/431960` under your Steam library. To try sample wallpapers, use the demo button on the empty screen.
2. Choose a wallpaper in the left panel. Check the dimensions above or alongside the preview. For scenes, switch between the composite and individual textures. For videos, scrub to the frame you want.
3. Choose **PNG** to preserve transparency or **JPG** for a smaller file with a dark background. The filename includes the dimensions, for example `Sunset_3840x2160.png`.
4. To export the collection, use **ZIP** at the bottom left. Presets and dependencies are skipped. You can cancel a batch while it runs.

![Wallpaper list, scene preview, and image export controls](docs/screenshot.png)

## What gets exported?

| Wallpaper | Output | Resolution |
| --- | --- | --- |
| Scene (`scene.pkg` or `scene.json`) | A composite of supported visible layers or a selected texture | Scene projection size for composites, texture dimensions for individual images |
| Video (MP4 or WebM) | The selected frame | Native video dimensions |
| Web | The largest image asset by pixel area | Original image dimensions |

A Workshop preview can be a small thumbnail. If the dimensions look too small, switch to the composite or show all textures. Web wallpapers can also contain scripts and canvas animations that have no equivalent image file.

### Why a scene may look different

The renderer follows layer order, parent transforms, visibility, tint, opacity, and supported blend modes. It can draw embedded fonts, text, solid layers, video textures, and supported skeletal meshes in their rest pose.

- Particles, shader effects, physics, audio reactions, and cursor parallax are omitted. Effect-driven solid layers are skipped to avoid covering the artwork.
- Clocks use local time. Missing fonts may be substituted. Video textures use an early frame, and codec support depends on the browser or Electron.
- If a mesh cannot be reconstructed, try exporting its source textures. Only open trusted wallpapers because scenes can include scripted text.

## Build from source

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

### Development

- [Core decoder](src/core.js) reads PKGV packages and TEX textures, including LZ4, DXT1/3/5, raw pixels, and embedded images.
- [Scene analysis](src/analyze.js) ranks candidates. The [renderer](src/render.js) assembles the composite. See the [format notes](docs/rea-analysis.md) (in Chinese) for details.
- Run `node tools/test-core.mjs` with Python 3 on PATH to check decoding and ZIP generation. Run `node tools/e2e/test-demo.mjs` after building to exercise the browser flow. Check the local Chrome path in the [E2E scripts](tools/e2e/) first.

## Contact

Email the author at [sir.lingstudy@gmail.com](mailto:sir.lingstudy@gmail.com) or [open an issue](https://github.com/lingstudy-J/wallpaper-engine-extractor/issues). For rendering problems, include your platform, wallpaper type, and expected and actual image dimensions.

## License

MIT. Wallpaper artwork belongs to its respective owners.
