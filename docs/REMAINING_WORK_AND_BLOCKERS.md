# Remaining work and blockers

1. Confirm Shay's frontend branch or repository and integrate the typed endpoints against its design system. The published backend remote had no Shay branch.
2. Run a small staging pilot using real Supabase sign-in and a scoped GitHub App installation. Verify identity revocation, provider access withdrawal, protected-branch behavior and external checks with two staging users.
3. Stage the isolated React renderer and live Chromium/Vite worker on an operator-managed gVisor host. Validate capacity, hardening and additional project dependency profiles. The current workers run offline and the live profile streams browser frames through the authenticated API.
4. Validate the new organization/team grants and GitHub App device onboarding with independent staging tenants. Account lifecycle, organization-wide channels, billing and tenant quotas remain open.
5. Exercise the four BYOK adapters with staging credentials and test account-specific model support, provider billing and key rotation. Keep Pip Core and candidate validation available on their own.
6. Extend the review workflow with formal intent gates, source-mapped visual impact, historical preview retention and bounded candidate combinations. Add production monitoring, quotas and recovery drills before billing.

The reference UI may be built locally with `npm run build` and started with the existing API or development scripts. No production service or paid integration was configured. [Setup](SUPABASE_BACKEND_PREFLIGHT.md)
