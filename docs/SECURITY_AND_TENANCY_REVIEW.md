# Security and tenancy

The continuation from `139f504` adds team-owned projects, GitHub device authorization, private Builder conversations, scoped BYOK, reviewed proposals and constrained candidates. [Current setup, access rules and API changes](TEAM_WORKSPACES.md)


This branch preserves the preflight identity model and project access. Added authenticated reads recheck authorization before returning evidence gathered from Git or the provider. Provider status uses the configured installation and repository-scoped read permission. It rejects changed head SHAs or changed refs and does not initiate publication. Passport exports omit runner leases, credentials and conflict blob bodies. The evidence still contains private source paths, diagnostics and reviewer names, so keep downloads within the project trust boundary.

The approval check snapshot is persisted before stable is updated. A recovery still requires matching approval intent. Unavailable checks remain distinguishable from any recorded result. Repository discovery inspects bounded root manifest text and does not execute project code or return its dependency versions.

The isolated smoke uses a purpose-built fixture and the existing gVisor check profile. The profile's existence does not establish safety for a public preview service. Keep separate operational credentials, tenant-scoped runner routing and a separate preview origin as deployment work. The current single-installation and SQLite workspaces constrain tenant onboarding. [Existing controls](BACKEND_SECURITY_REVIEW.md)
