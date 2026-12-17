# Review: one `npm test` that gates every deploy (2026-12-09)

**Tier 2** (scheduled automation that publishes the public site). Codex passes on a code-only copy: medium, high and an attack frame in parallel (round 1), then one focused high re-check of the fixes (round 2). Every prompt asked: "Is there a simpler design that removes the need for this?"

| Round | Passes | BLOCKER | MATERIAL | Verdict |
|---|---|---|---|---|
| 1 | medium, high, attack | 0 | 4 distinct (some raised by more than one pass) | ship after fixes ×3 |
| 2 | high re-check | 0 | 0 | ship |

## Dispositions (round 1 MATERIAL)

| Finding | Passes | Disposition |
|---|---|---|
| `test-bluesky-posts.js` assumes H.R. 6578 has exactly 2 cosponsors in live data; an ordinary change fails the gate and blocks the monitor's save | attack | **Accepted.** Reproduced (3 checks fail with live counts shifted). Pinned the value in the test's in-memory copy; suite passes with every count shifted by 3. |
| A red `npm test` in the monitor skips the report upload and email | medium, high, attack | **Accepted.** Step continues on error; commit/deploy key on its outcome; subject names the failure; final step fails the run. |
| Discovery's push-retry loop pushes a rebased tree without re-running the gate | medium, high, attack | **Accepted.** `npm test` after rebase, as the monitor loop does. |
| `npm test` ran lint-bills (stats.json count check) before the build regenerates stats.json | high | **Accepted.** Build now runs before lint-bills. The old workflows had the same order. |

NOTEs: staging deploy ungated (accepted: `deploy-staging.js` runs `npm test`); a discovery deploy failure after a successful save isn't named in its email (not changed: the job fails, and with the post-rebase test the deployed tree is the tested tree); a test glob matching no files exits 0 (not changed: no realistic route to zero `scripts/test-*.js` files).

Raw output is kept outside the repository: it carries the reviewer's copy of private working instructions, and this repository is public.
