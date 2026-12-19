# December 17, 2026: outcome recovery and candidate release checklist

Investigation anchors: data-ci run 50103991699; selflearning-outcomes run
50103991625; repeat failures on data refresh 6834980b5cf6f852dc0ed60648a3480a7f9897bb
(runs 50202383150 and 50202383260). The regression fixes do not change model
weights, production feeds, labels, point-in-time source identity or model
adoption authorization.

## Original outcome recovery

The 29 original game pointer locators in config/outcome_recovery_holds.json
were identified from trusted main workflow history and verified against the
original downloaded GitHub archive bytes (size and SHA-256). No registration
or application completion is asserted by this file. An independent private
preservation copy contains all 29 pointer archives and 9 associated source
capture archives. Existing archive expiry is unchanged; new workflow
retention is 60 days, subject to repository retention policy.

1. Restore the original hosted database and verify config/schema, authorized
   registration/status endpoints and migration inventory against live
   deployment. Do not substitute databases or reset credentials.
2. Run the trusted single-game probe for an available original and check exact
   scope, identity, watermarks, full group/batch terminal report and counts.
   For any expired artifact, require reviewed recovery tooling to verify the
   retained original archive bytes against pinned provenance; never invent a
   replacement or mark unknown as absent. The registry protects the original
   even when GitHub listing history or its 14-day window disappears.
3. After one verified idempotent scoped recovery and owner approval, process
   other originals with the existing authorized dispatcher. Audit duplicates,
   accepted vs held counts, source IDs and full terminal receipts. A summary
   marked processed is not enough to clear an out-of-window hold. Remove
   incident registry records only in a separately reviewed change with
   verified full result evidence, including read-only checks of terminal
   group/batch reports. Do not commit private archives, tokens or raw receipts.
4. Keep recovery and publication health red while unresolved. Daily data
   publishing can continue independently; it is not evidence of hosted
   collection completion. Model adoption remains explicitly unapproved.

Known limitation: the incident registry is scoped to these 29 originals.
A general append-only trusted pointer inventory, retrievable independently of
GitHub retention, requires a separately reviewed storage/authorization
design. New retention is not a retroactive extension of expired artifacts.

## Exact candidate CI and promotion (proposed control)

The existing ci workflow runs separate full fast and browser gates on the
exact synthetic PR merge commit with contents-read permissions, no persisted
checkout credentials, explicit SHA checks, and without production writes.
It is a **candidate** check, not a guarantee of live deployment approval;
main data-ci still verifies the exact publisher run/attempt receipt.

Before any merge, require both checks green at the exact reviewed SHA, compare
main head for concurrent data refreshes, then re-run on a rebased candidate if
needed. Do not reuse green checks on a different merge SHA. Owner approval
and rollback plan precede any main push (which triggers Netlify). Verify
actual deployed commit separately and roll back by reviewed revert.

To fully prevent a data-only cron push from auto-publishing before regression:
- prepare candidate data on an isolated candidate ref with immutable
  run/attempt + SHA receipt; verify existing data and grading guards.
- run the same full regression and browser workflows on that exact SHA,
  verify all checks and retain candidate receipt/approval.
- promote only the identical vetted commit/bytes to a protected production
  ref, fail closed on mismatched SHA, concurrent main, missing receipt or red
  checks; require approval before production deploy/model adoption.
- keep scheduled source capture/valid data generation independent of hosted
  recovery health; never re-grade locked facts to force green.

Production branch protection, Netlify configuration and daily-publisher
promotion topology are intentionally not mutated by the candidate PR. They
need a separately approved operational change and a race-safe migration;
until then the existing post-publish gate is not a deploy barrier.
