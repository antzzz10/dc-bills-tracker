**DO NOT SHIP: 1 MATERIAL finding and 2 NOTEs.**

- **MATERIAL — A stored voice-vote record suppresses a later first roll-call tally.** [bill-source.js:148](scripts/lib/bill-source.js:148) treats any `passage.senate` object as a stored tally. The supplied data has exactly this shape for S. 1077: a Senate voice-vote record with no `vote` field. If a later Senate passage has a roll call and the actions come from GovInfo, the guard drops its fresh tally, so it cannot be written or included in the passage announcement. The first-vote case works when the chamber property is absent, but not when a voice-vote record exists.

- **NOTE — Rider-parent latest actions can still move backwards.** [monitor-bills.js:1289](scripts/monitor-bills.js:1289) passes prior flags and cosponsors to the guard, but omits the previous history record’s latest action and date. An older bulk record therefore enters history and the detailed report with its older action; recovery also counts as another routine update. This falls short of the decision’s rider-parent rule.

- **NOTE — A held cosponsor count is passed to the post planner as fresh.** [monitor-bills.js:1235](scripts/monitor-bills.js:1235) adds the held stored value to `freshCosponsors`. If a manual correction leaves the stored count at 15 while the ledger still says 10, a bulk lookup can produce a shadow post claiming a rise from 10 to 15 without a fresh API observation. The same issue applies when the bulk count happens to equal the stored count. Posting is currently in shadow mode.

The remaining paths checked out: nulling a held Senate vote and `senateLatestWithoutRoll` makes the superseded-vote check return no conflict and skips the merge, so neither a false conflict nor a false vote gap results. A roll-call fetch failure can still mark the lookup incomplete because it is recorded **before** the guard; nulling the vote itself does not cause that failure. Stage detection remains intact, and a stage advance still produces a passage announcement, though a held tally is omitted. A first fresh vote is written when there is no chamber record at all.

The rider guard accepts its partial stored shape without throwing, and `status` is defined after the null check. Held counts feed priority and history rather than the bulk value; the planner exception is above. The mixed-source check rejects actions dated after the API latest action, and the email includes mixed reads.

All 106 bill-source checks passed, as did the Senate-vote and Bluesky planner suites. These are unit checks and code traces; I did not run the writing monitor end to end or verify live sources. The supplied copy has no Git metadata.

DO NOT SHIP.