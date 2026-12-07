**DO NOT SHIP.** The recheck found two MATERIAL issues in the tally fix. The rider-action and cosponsor fixes trace through to their intended consumers.

- **MATERIAL — A first House tally can fail to save.** [monitor-bills.js](scripts/monitor-bills.js:925) assumes an existing House passage has `vote.yeas`. If it contains a voice-vote date but no `vote`, the revised guard lets a later roll-call tally through, then this access throws. The update function catches the error and returns without saving the tally or other changes for that bill; the run continues without adding this failure to its lookup errors.

- **MATERIAL — An older Senate tally can replace a later voice-vote record.** [bill-source.js](scripts/lib/bill-source.js:150) permits a tally whenever the stored passage has no `vote`, without comparing dates. If the stored Senate passage records a December 3 voice vote and a stale bulk list ends at an earlier December 1 roll call, `mergeSenateVote` accepts and saves the older tally, making it appear to be the current passage vote.

I verified that the rider loop passes the prior history action and date to the guard, and that bulk counts no longer enter `freshCosponsors` while API counts can. The bill-source suite passed all 107 checks. I also reproduced the House exception and Senate merge behavior with synthetic inputs; I did not run an end-to-end monitor or make live requests. This is a code copy without Git metadata, so I could not verify repository history or working-tree status.

DO NOT SHIP