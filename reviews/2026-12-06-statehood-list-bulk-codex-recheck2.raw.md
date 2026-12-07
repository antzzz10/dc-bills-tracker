**MATERIAL — [scripts/monitor-bills.js](scripts/monitor-bills.js:612):** If the API bill arrives with a `cosponsors` block that has no valid integer `count`, and the full list comes from GovInfo, this new branch treats the count as **0**. For a flagship bill with a stored count of 209, the monitor can overwrite it with 0, lower its calculated priority, record a false count change, and treat 0 as fresh API data for the post planner. The existing non-flagship path explicitly treats a block without a count as unknown.

The two reported fixes otherwise trace through as intended:

- A wholly bulk-derived flagship record returns a null count. `guardBulkStatus` leaves it null; priority uses the stored count or zero for calculation; `updateBillsJson` preserves the stored field; `changeRecord` records the stored value or null; and `freshCosponsors` excludes it.
- For the current flagship lookups, the lookup and `errors.find` use the same bill number and section, so a missing roll-call result and a differing bulk list produce one error with both reasons. A differing list with no existing error produces one new error.

The offline statehood and bill-source tests passed: 39 and 107 checks respectively. The tests for these two fixes partly inspect source text; I did not run the full daily monitor or verify a live API response. This copy has no Git metadata, so I could not independently verify its branch or worktree status.

DO NOT SHIP