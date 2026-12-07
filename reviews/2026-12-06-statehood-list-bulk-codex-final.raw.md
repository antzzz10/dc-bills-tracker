**No remaining BLOCKER or MATERIAL finding.** The fix addresses the reported endpoint-failure case.

**NOTE — [scripts/monitor-bills.js:601](<scripts/monitor-bills.js:601>):** If the API returns a complete cosponsor list whose count disagrees with the bill record, the later count-agreement check marks it incomplete after the opportunity to try GovInfo has passed. The stored list and its date remain as before, even if the bulk file could confirm them.

I traced the requested paths:

- With an API bill and a complete bulk list, the entry count comes from the API bill record, not the bulk rows. A missing count is handled as unknown; an absent cosponsor block is treated as zero.
- A bulk list is marked `govinfo` and reaches the entry loop’s comparison path. Agreement stamps the existing list; a difference keeps it and records an error. I found no monitor path that stores or publishes the bulk rows.
- If the bulk load fails or its rows are incomplete, the API failure reason remains in place and the cosponsor list is recorded as a missing part.
- The earlier API bill/list count-agreement check still rejects a mismatch.

The offline suites passed: 44 bulk-list checks, 111 bill-source checks, and 16 statehood tests. The new monitor fallback check is a source-pattern assertion, so those tests do not execute the complete monitor path end to end; that conclusion comes from tracing the code. This copy has no Git metadata, so I could not verify branch or working-tree status.

SHIP