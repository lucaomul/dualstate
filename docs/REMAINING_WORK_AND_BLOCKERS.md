# Remaining work and blockers

1. Confirm Shay's frontend branch or repository and integrate the typed endpoints against its design system. The published backend remote had no Shay branch.
2. Run a small staging pilot using real Supabase sign-in and a scoped GitHub App installation. Verify identity revocation, provider access withdrawal, protected-branch behavior and provider check/review results with two staging users. GitHub check-run and review reads are implemented and covered with provider fixtures.
3. Stage the isolated React renderer and live Chromium/Vite worker on an operator-managed gVisor host. Validate capacity, hardening and additional project dependency profiles. The current workers run offline and the live profile streams browser frames through the authenticated API.
4. Validate the new organization/team grants and GitHub App device onboarding with independent staging tenants. Workspace-local account closure and personal summary download are implemented. Upstream identity erasure, backup lifecycle, full data portability, billing and tenant-wide quotas remain open. Cross-project aggregation needs an explicit sharing policy.
5. Exercise the four BYOK adapters with staging credentials and test account-specific model support, provider billing and key rotation. Keep Pip Core and candidate validation available on their own.
6. Extend candidate file-preservation requirements to organization-wide policies, and JSX source inspection to more runtime profiles. Historical review currently retains sanitized renders for up to seven days. Broader replay, tenant-level resource accounting, monitoring and recovery drills remain open.

The reference UI may be built locally with `npm run build` and started with the existing API or development scripts. The review workbench can be exercised with local accounts and two Git states. [Walkthrough](REVIEW_WORKBENCH.md) [Setup](SUPABASE_BACKEND_PREFLIGHT.md)
