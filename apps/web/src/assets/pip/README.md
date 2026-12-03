# Approved Pip poses

Keep the original design reference in the project’s design archive as `pip-reference.png`. Use a layered character master or individually approved transparent stills to produce the in-app assets. The reference board contains labels, other poses and backdrop graphics and should stay in the archive.

Export twenty-four-bit RGB with alpha on identical 256 × 256 canvases. Center the body on each canvas and use the same head and foot anchors for every expression. Use transparent WebP at 256 px and inspect the alpha edges against both Executive Monochrome themes. Keep the original masters lossless. An artwork editor can export the layers directly. ImageMagick can produce the final WebP from an approved transparent square master.

```sh
magick idle.png -strip -define webp:alpha-quality=100 -quality 88 idle.webp
```

Name the files `idle.webp`, `happy.webp`, `focused.webp`, `curious.webp`, `concerned.webp`, `excited.webp`, `warning.webp`, `sad.webp`, `thinking.webp`, `proud.webp`, and `sleepy.webp`. Put only approved files beside this README. Vite discovers and fingerprints them automatically. Missing poses use the approved idle pose when available, otherwise a text-only Pip label. The approved DUALSTATE wordmark lives separately.
