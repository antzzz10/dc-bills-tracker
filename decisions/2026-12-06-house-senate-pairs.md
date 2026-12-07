# Decision: a House and Senate pair is one entry, and each bill is looked up on its own

**Date:** 2026-12-06
**Decided by:** Andria

## What happened

S. 900 (Make American Flags in America Act) passed the Senate by unanimous consent on
2026-12-03. The tracker held that measure twice: an entry listing "S. 900 / H.R. 1421"
and a separate entry for "H.R. 1421", there so the House bill would get its own lookup.
Published counts treat entries that share a bill number as one measure. When the daily
check marked the first entry as passed and the second had not moved, one measure recorded
two stages, the claims check refused to publish, and no update went out for three days.

The same shape existed for H.R. 954 and S. 3710 and would have failed the same way.

## Decision

In Andria's words: "pairs stay bundled for display purposes (because that's how a user
will track the issue) but not for lookup purposes. They only get comprehensively bundled
after passage when in theory they won't change anymore."

- **One entry per pair.** It is one card and one counted measure.
- **Every number on the entry is looked up each day.** Before, only the first was.
- **The entry's status is its first number's, and the first number is whichever version
  has got furthest.** If the other version overtakes it, the monitor moves that number to
  the front, in the same write as its status, and says so in the email. A tie stays put.
- **What the other number is doing is stored beside it** (`companions`), and the card
  says which bill did what: "S. 900: Passed Senate. H.R. 1421: Has not passed either
  chamber."
- **When each chamber has passed its own version**, the entry is flagged the way a single
  bill is when both chambers pass different text, so it is never described as waiting on
  the other chamber.
- **Once the measure is law, or sent to the states, the pair is looked up as one** and
  `companions` is dropped. "After passage" is read here as final passage.

Rules and tests: `scripts/lib/companions.js`, `scripts/test-companions.js`.

## Data changes

- `hr1421` is folded into `s900`, with both sponsors.
- `s3710` is folded into `hr954`, with both sponsors. The description joins the two
  earlier ones: the House text, then what the Senate version adds.
- The headline count does not change: both pairs were already counted once each.

## Guard

`scripts/lint-bills.js` now fails when a bill number is listed by two separate entries
(check 7c), which is the shape that caused this, and checks the `companions` field (7d).

## Rejected

- **Folding the duplicate in and changing nothing else.** It restores updates, but the
  second bill of every pair is then never looked up (Codex review, 2026-12-06).
- **Splitting each pair into two measures.** Each bill would be tracked, but the headline
  would count one issue twice and 24 other pairs would need the same treatment.

## Not covered

- An entry that is hand-locked, has a verified outcome, or lists an amendment is left as
  it was: its other numbers are not looked up.
- An old link to `#hr1421` or `#s3710` no longer opens a card.
