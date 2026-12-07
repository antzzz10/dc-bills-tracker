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

- The API gets 10 seconds per request. With no answer for the bill, the whole record is
  read from the bulk file. When the bill arrived and only its actions did not, the API's
  bill is kept, and the bulk action list is used beside it only if it reaches the same
  latest action in the same words.
- When three of the last six API requests got no answer, the API is left alone. It is
  tried again every twentieth lookup, and one answer brings it back. (Counting failures
  in a row was not enough: cached bill requests answered at once while every actions
  request stalled.)
- A 404 from the API is an answer (a wrong number), and the bulk files are not asked.
- Nothing read from a bulk file may show less than an earlier run stored from the API:
  a hearing, markup or floor flag is not cleared, the latest action is not replaced by
  an earlier one, a stage is not swapped for another of the same rank, and a chamber
  whose passage is already recorded (by tally or by voice vote) takes no vote from a
  bulk file. A stored cosponsor count is not changed at all from a bulk
  file, up or down: it waits for the API. The bulk copy is published in batches and can
  be behind. The same rule covers the spending bills that riders sit on.
- A file must be whole and well formed, be for the bill asked for, and hold its own
  latest action in its action list with nothing dated after it. Otherwise the lookup
  fails.
- A bulk file does not count as confirming a bill number on Congress.gov.
- The email says how many records came from the bulk files and which values were held.

Checked on 2026-12-06 against all 138 bill numbers the tracker follows: every bulk file
was read, none was behind the stored record, and the cosponsor counts matched the stored
ones except for one hand-locked entry.

Rules and tests: `scripts/lib/bill-source.js`, `scripts/test-bill-source.js`.

## What the bulk files do not cover

Kept as "did not arrive this run", so the stored values stay:

- **House roll-call tallies.** They come from the API's house-vote endpoint.
- **Cosponsor counts** on bills other than the statehood bill: a stored count is not
  changed from a bulk file.

**Changed 2026-12-06, later the same day (Andria: "I don't understand why the date
can't be today if we did check today just from a backup source"):** when the API does
not answer, the statehood bill's full cosponsor list (H.R. 51 and S. 51) is read from
the bulk file and compared with the stored list.

- **The bulk list is never published.** A first version let it add members; Codex's
  review showed why not: the bulk copy can be behind by an unknown amount, so a member
  it adds may since have withdrawn, one it lacks may since have signed on, and it spells
  some names without their accents ("Lujan" for "Luján").
- **It can confirm.** When it holds exactly the stored members, each with the same
  sign-on date, the stored list is stamped as checked now. Nothing else about the stored
  record changes: not a name, the order, the sponsor or the bill's facts.
- **Any difference waits for the API.** The stored list and its date stay, and the
  difference is counted as an error in the run, so it is seen in the email.
- A list confirmed this way is marked `listSource: "govinfo"` in the store and the
  published file, whose `source` line explains the mark. The mark goes on the next API
  read.
- The entry's cosponsor count is never taken from a bulk list.
- The same check runs when the bill and its actions answered and only the API's
  cosponsors endpoint did not: the bulk file is fetched for its rows alone.

What "checked" then means: the stored list agreed with a second copy of the record
today. That copy can be some hours behind, the same lag the tracker's other figures
have on a fallback day. The statehood page's statements that depend on a recent check
("no new cosponsors since", who has not yet signed on) come back on that basis.

Checked against the live files that day: H.R. 51's 209 members and S. 51's 43 matched
the stored lists member for member. Tests: `scripts/test-statehood-bulk.js`.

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

## Review

Seven Codex passes on 2026-12-06 (`reviews/2026-12-06-govinfo-fallback-codex-*.raw.md`).
The first six each found ways an older bulk record could show less than was stored, or
be taken for a whole one; each was fixed, which is where the "never shows less" rules
above come from. The final pass found no fault in the code. Its two findings were that
the lock file and the test fixtures were missing: they were left out of the copy given
to it to keep the diff short, and are on the branch (`package-lock.json`,
`scripts/fixtures/`). The dry runs on GitHub installed from that lock file and ran the
fixture tests.

Three dry runs of the daily workflow on the branch passed end to end on 2026-12-06, in
four to six minutes each, where the scheduled runs of December 5 and 6 had stalled for
45.

## Follow-ups outside this change

- `src/components/PassedBillsSection.jsx` and the House-vote update in
  `scripts/monitor-bills.js` read a stored vote's yeas without checking that a tally is
  there. A passage stored as a voice vote (a date, no tally) on an anti-DC measure would
  trip both. No such entry exists today.
