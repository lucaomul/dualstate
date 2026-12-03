# DualState design system

## Identity

Executive Monochrome Dark is the default. Executive Monochrome Light uses the same components, with contrast-adjusted borders, foregrounds, focus states, and code highlighting. Status colors are reserved for semantic feedback and paired with visible text. The application uses system interface fonts and monospace code fonts.

The supplied 1380 × 72 transparent PNG at `apps/web/src/assets/dualstate-wordmark.png` is the app wordmark. `Brand.tsx` uses it at its original aspect ratio in the header and startup view. The Light header renders the same wordmark in graphite for contrast. The supplied [SVG trace](design/brand/dualstate-logo-vector.svg) is available in the design archive.

## Navigation and workflow

The primary navigation is Home, Projects, Workspace, Code Studio, Impact Analysis, Integration, Activity, and Settings. Project tools group independent states, imports, and the Alignment Room. Existing deep links retain their route names. The compact navigation opens as a dismissible menu on phones.

The first-run Home screen explains the build, impact and review workflow and gives creation, import and invitations separate actions. The project catalog lets users search names and Git origins. Sources & Imports opens on a specific source method. Integration links carry the selected report identifier, including reports older than the recent list. Workspace puts state selection next to current impact and live collaborators. Code Studio presents local drafts, shared editing, HTML preview, and state checks as focused views. Use native dialogs for full-screen preview and important confirmations. The editor and graph load on demand.

The startup indicator tracks access and project readiness. Later operations report status in context. Support for reduced motion applies to startup and interface transitions.
