**No BLOCKER or MATERIAL findings** in the two fixes.

- **NOTE — A real cosponsor jump can be omitted on a switch** ([monitor-bills.js](scripts/monitor-bills.js:1464)). If the incoming lead had 10 stored cosponsors and now has 20, the whole diff is skipped because yesterday’s history row describes the old lead. The switch and passage are reported separately, but the jump is not; the next history row starts at 20, so it will not be reported later. This avoids the false comparison but sacrifices that real notification.

The promotion fix holds for the requested boundaries: incomplete readings and readings below the companion’s stored rank cannot lead; equal or higher complete readings can be considered, and a companion with no stored record can lead if it overtakes the current lead. Stored-number matching ignores case and whitespace. A tie with the current lead stays put.

The email comparison also ignores case and whitespace, so formatting differences alone do not trigger the skip. After a switch, history records the new lead’s number and fresh values, making the next comparison between the same bill. The passage announcement and switch note use separate paths. I traced these paths but did not run an end-to-end monitor or email delivery; the existing companion suite passed 92 checks, and the offline monitor test ran successfully.

I agree the third issue is acceptable **as a continuation of the site’s existing empty-stage convention**. The qualification is that an empty stage does not itself prove a successful earlier check: it can also mean no stage was ever recorded. The card therefore inherits that existing uncertainty.

This is a code copy without Git metadata, so I could not verify repository status or history.

SHIP