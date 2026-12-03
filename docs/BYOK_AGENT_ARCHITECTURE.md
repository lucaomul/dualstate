# Optional BYOK and agent architecture

The existing `ProposalProvider` interface accepts an explicit prompt, proposal mode, exact revision and allowed source files. `requestProposal` bounds source context, validates output, handles cancellation and returns only a review note or a draft for an allowed path. A controlled provider is exercised in tests and the team smoke workflow. The smoke applies the proposed text by explicitly calling the same authenticated save operation as a developer.

There is no deployed provider endpoint or provider key storage. The next design step is a tenant-scoped credential vault with deletion and rotation, per-provider capability discovery, outbound allowlists, bounded usage, cancellation and auditable sessions. Repository text and installed skill definitions should remain untrusted inputs. Any future tool permission must be granted by the runtime. Stable approval remains a human operation and uses the existing candidate workflow.

Pip Core and the rest of the verified workflow require no AI credentials. [Pip companion](PIP_COMPANION_DESIGN.md)
