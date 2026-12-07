# Decision: read bill records from GovInfo's bulk files when Congress.gov does not answer

**Date:** 2026-12-06
**Decided by:** Andria ("getting the connection to congress.gov fixed is the top priority";
"Yes, build it")

## What happened

From 2026-12-05 the Congress.gov API took 60 to 120 seconds to answer any bill request it
did not already have cached. Two developers reported it on the Library of Congress's
tracker (LibraryOfCongress/api.congress.gov issue 505); there was no official statement.
The daily check gives each request 30 seconds, so nearly every lookup failed and the
scheduled runs of December 5 and 6 were cancelled at the 45-minute limit. Nothing was
published.

A separate fault stopped the one run that did get through: a duplicate entry for the
flag bill, fixed in the same change (below).

## Decision

The daily check keeps the Congress.gov API as its first source and falls back, per bill,
to the Government Publishing Office's bulk bill-status files on GovInfo:

    https://www.govinfo.gov/bulkdata/BILLSTATUS/119/s/BILLSTATUS-119s900.xml

They are built from the same Library of Congress record, need no key, and answered in
about a second or less when tested. For S. 900 the file and the API agreed on every field
the check reads: title, dates, latest action, cosponsor count and all six actions.

- The API gets 10 seconds per request. With no answer, the bill's whole record is read
  from the bulk file, never half from each.
- After three API requests in a row with no answer, the API is left alone for the rest
  of the run.
- A 404 from the API is an answer (a wrong number), and the bulk files are not asked.
- A bulk file whose latest action is older than the stored one is not written: the bulk
  copy is published in batches and can be some hours behind.
- A file for another bill, a cut-off file, or one with no actions fails the lookup.
- The email says how many records came from the bulk files.

Rules and tests: `scripts/lib/bill-source.js`, `scripts/test-bill-source.js`.

## What the bulk files do not cover

Kept as "did not arrive this run", so the stored values stay:

- **House roll-call tallies.** They come from the API's house-vote endpoint.
- **The statehood bill's full cosponsor list** (H.R. 51 and S. 51). The stored list stays
  with the date it was last complete, so the statehood page's "Last checked" goes stale
  while the API is down.

The weekly bill search and the member roster also use the API and are unchanged.

## The duplicate entry

S. 900 passed the Senate on 2026-12-03. It was stored twice ("S. 900 / H.R. 1421" and a
separate "H.R. 1421"), counted as one measure, so the two disagreed and the claims check
refused to publish. `hr1421` is folded into `s900`, as the tracker's other House and
Senate pairs are written. The fuller change, looking up each bill of a pair on its own,
is on the branch `fix/s900-companion-stage` and is not part of this.

## Rejected

- **Longer waits and parallel requests.** One source, but the run time depends on how
  slow the API is that day and could still pass the limit.
- **Waiting for the Library of Congress.** No control over when.

## Open

- The site says bill status is checked "on Congress.gov". On a day the bulk files are
  used that is the same record by another route, and possibly some hours older. Whether
  the page should say so is Andria's call.
- New dependency: `fast-xml-parser` (dev), already used by representdc-data to read the
  same files.
