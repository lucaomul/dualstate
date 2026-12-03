# Live preview runtime

The runtime currently renders sanitized static HTML, CSS and bounded raster images from an exact state or candidate revision. The reference UI displays the result in a sandboxed frame with scripts disabled. The preview adapter detects Vite or React with Vite based on root package metadata and reports the isolated worker unavailable.

The team smoke checks both independent states and the combined candidate with actual committed HTML and CSS. Chromium also renders state and candidate previews. No React/Vite development server, HMR, application console or DOM-to-source mapping has been verified.

Active preview hosting needs a separate worker lifecycle with pinned profiles, bounded startup and idle leases, locked-down dependencies, CPU and memory quotas, and dedicated credential-free preview origins. Keep the existing gVisor check worker separate from preview ingress. Require explicit browser and runner validation before advertising an active runtime. [Deployment gaps](REMAINING_WORK_AND_BLOCKERS.md)
