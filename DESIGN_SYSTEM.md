# DualState design system

## Identity

Executive Monochrome Dark is the default. Executive Monochrome Light uses the same components, with contrast-adjusted borders, foregrounds, focus states, and code highlighting. Status colors are reserved for semantic feedback and paired with visible text. The application uses system interface fonts and monospace code fonts.

The approved wordmark is the only brand artwork. Place its exact original at `apps/web/src/assets/dualstate-wordmark.png` or use the corresponding JPEG or WebP extension. `Brand.tsx` picks up the file at build time and uses it at its native aspect ratio in the header and startup view. This checkout uses the plain-text fallback because no original image file was available to copy. There is no monogram or custom favicon.

## Navigation and workflow

The primary navigation is Home, Projects, Workspace, Code Studio, Impact Analysis, Integration, Activity, and Settings. Project tools group independent states, imports, and the Alignment Room. Existing deep links retain their route names. The compact navigation opens as a dismissible menu on phones.

Home lists projects from the authenticated catalog. Workspace puts state selection next to current impact and live collaborators. Code Studio presents local drafts, shared editing, HTML preview, and state checks as focused views. Use native dialogs for full-screen preview and important confirmations. The editor and graph load on demand.

The startup indicator tracks access and project readiness. Later operations report status in context. Support for reduced motion applies to startup and interface transitions.
