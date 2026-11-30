# BREAK2LEARN web build

This folder is a static-site copy of the current BREAK2LEARN project. Keep `index.html` at the site root. Relative asset paths support GitHub Pages project sites at `/BREAK2LEARN/`.

The application uses Three.js files included under `vendor/`. Hand tracking keeps the current pinned MediaPipe Tasks Vision 0.10.35 CDN fallbacks and Google-hosted Hand Landmarker model URL in `app.js`; those are loaded by the browser at runtime and are not mirrored in this folder because network access was unavailable while preparing it. Camera-based tracking therefore requires an internet connection. Built-in assemblies and mouse interaction are local.

For GitHub Pages, place the contents of this folder at the root of a repository named `BREAK2LEARN`. Do not put `index.html` in an additional nested directory.
