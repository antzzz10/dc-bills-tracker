**MATERIAL — [scripts/monitor-bills.js:589](<scripts/monitor-bills.js:589>):** If the bill and actions endpoints answer but the cosponsors endpoint times out, the monitor records an incomplete list without trying GovInfo. The stored list remains stale even if the bulk file could confirm it, so the statehood page’s recent-check statements stay unavailable. The fallback decision is made before the cosponsor request, and that request does not update the bill-source circuit breaker.

The prior count issue is fixed in the traced code: an API integer count is used, an absent block gives zero, a block without an integer produces `null` and a missing-part error, and a bulk bill produces `null`. The update path preserves a stored count when the result is `null`.

The offline statehood-bulk, bill-source, and statehood tests passed. The count-branch tests inspect source text; I did not run a live API or end-to-end monitor check. This is a code copy without Git metadata, so I could not verify branch or working-tree state.

DO NOT SHIP