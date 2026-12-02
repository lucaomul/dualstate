# Security

This version is suitable for single-operator local development or a trusted private deployment. A network-bound API requires a bearer token. The frontend stores an entered token in session storage. The token grants access to the whole workspace. State owner labels carry no authorization authority. The browser keeps drafts in local IndexedDB. Use a private browser profile for sensitive source and discard drafts or clear site data when sharing a device.

- Fastify validates parameters and payloads, limits request sizes and rejects cross-site browser API requests. API responses use no-store caching, and errors omit Git commands, filesystem paths and stack traces.
- Project and state identifiers are server-generated. Source paths are relative and reject traversal, control characters, Git metadata segments and ambiguous separators. Source writes check parent and target file kinds. The editor reads committed regular blobs.
- ZIP extraction is in memory and accepts bounded, UTF-8 regular files. It rejects traversal, symbolic links, duplicate file names and invalid UTF-8. Limits include 8 MiB for the archive and total expanded source, 256 KiB per file, and 2,000 files.
- Git uses argument arrays, a constrained environment, disabled hooks and external diff execution disabled. The application creates all Git configurations itself. The internal push used when bootstrapping a project targets its freshly created local bare repository.
- Uploaded code is rendered as text and parsed in a bounded compiler worker. No repository code, dependencies, hooks, tests or build commands execute. The worktree isolates Git state. It provides no process or tenant isolation.

Keep the data directory private and inaccessible to untrusted OS users. Use high-entropy unique tokens and TLS on network paths. A public deployment needs individual identity and per-project authorization, audit logs, rate limits, disk quotas, backup/restore drills, and resource isolation for uploads and Git processing. Remote imports also require outbound host restrictions and transport credential controls. Test execution needs a dedicated restricted runner with ephemeral filesystems, no inherited secrets, restricted egress, and proven time and resource limits.

Report vulnerabilities privately to the repository maintainers. Avoid including real tokens or proprietary source in a report.
