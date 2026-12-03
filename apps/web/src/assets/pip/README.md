# Pip starter expressions

The approved [reference board](../../../../../design/pip/pip-approved-reference.png) is preserved byte-for-byte in the design archive alongside the [starter pack notes](../../../../../design/pip/starter-pack-notes.md).

The ten square 260 px WebP files in `poses/` are derivative head crops from the supplied transparent PNGs. They preserve the source proportions and alpha channel. Some original mask edges and clipped decorative details remain visible. The set totals about 81 KiB before HTTP compression, and the browser fetches poses as they are displayed. Vite fingerprints the files through the typed `pip-assets.ts` manifest.

Idle uses the happy crop, with a brief swap to the sleepy crop for blinking. The remaining expressions use their matching crops. Motion respects the OS setting and both the in-app reduction and quiet preferences.

Future renders can replace these files with the same names. Keep the same square transparent canvas and align the antenna, face opening and eyes across poses. Inspect edges against the portrait plate and both application themes. The original board stays in the design archive. Full-body movement, original 3D geometry and dedicated eyelid frames need approved production assets.

To reproduce the web copies from the supplied transparent PNGs, run this command for each pose and preserve its name.

```sh
magick happy.png -strip -define webp:alpha-quality=100 -define webp:method=6 -quality 88 poses/happy.webp
```
