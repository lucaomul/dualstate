# Batch 05 authorized development integration

PR [#8](https://github.com/lucaomul/dualstate/pull/8) was merged normally into `feat/dualstate-account-controls`, preserving both histories. This is a development consolidation, not a production release. PR #7 and default/release/production branches were not merged or deployed.

| Revision | SHA |
| --- | --- |
| Original A | `72733125b72a7939ea664f01b48bbb770b023413` |
| Original B | `e5af173b0897d1577c0298bb0843db67ca3bf4fd` |
| Tested synthetic candidate | `ed6ddd699d035b3c65b15291d64ddfc48de0e124` |
| Actual merge | `86448a2d626e30e8db6781bf651eb502dcd5abf0` |
| Candidate and merge tree | `760462408566655ae95e1f3557e927e6b58c74e8` |

Both original heads had two successful hosted `verify` checks. GitHub's branch collection reported target `protected:false`; repository rulesets were empty. The connector rejected slash-encoded individual branch/protection URLs, so the supported branch collection and ruleset reads supplied protection evidence. No protection or required check was changed or bypassed. The normal merge API also enforced its normal merge conditions and the exact B head. The resulting first/second parents and tree were checked locally against the tested candidate.

The complete changed-file lists were saved. The workstreams have zero overlapping changed paths. The scoped private-key/vendor-key/access-key pattern scan found no matches; manual compatibility review covered additive migrations, current authorization, provider usage, retained-render integrity/legacy sanitization and runtime message contracts. No unrelated or destructive migration was found. Pause recurring series before rollback to an older worker; legacy render integrity fails closed on subsequent payload changes.

Both the exact candidate and clean actual merge passed `validate:light`: **165 Vitest tests / 42 files, 45 Chromium journeys**, lint, TypeScript, production build, permission/concurrency regressions, static team passport, existing-image default/structured runners and SSR. No selected check failed. The JSON summaries deliberately retain overall PENDING because the heavy workflows were not executed.

Combined interactive React, Vue, Svelte and simultaneous-preview gVisor workflows remain **PENDING — ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER**. Their tests/profiles remain intact. No oversized images were rebuilt. The [Luca/Shay runbook](../LOCAL_VERIFICATION_LUCA_SHAY.md) remains the executable full-validation handoff. Estimate at least 20 GiB usable total, 25 GiB preferred and 16 GiB free before full builds; the full peak is not measured.

Recovery tags are pushed: `recovery/pre-integration-a-7273312` and `recovery/pre-integration-b-e5af173`. `/workspace/dualstate-integration05` preserves pre-integration/verified-candidate bundles, patches, changed-file lists, audit and pre/post logs. Previous Batch 03/04 bundles and archives are unchanged. Git history retains both original heads as merge parents. Subsequent Batch 05 commits require their own feature and final regression evidence.
