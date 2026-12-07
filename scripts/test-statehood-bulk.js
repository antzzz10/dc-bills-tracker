// Checks for the statehood bill's cosponsor list when it is read from GovInfo's bulk file
// (scripts/lib/statehood.js: cosponsorListFromBulk, bulkDiffersFromStored, confirmedByBulk,
// and the stored and published records). The bulk list is never published: it can only
// confirm that the stored list is unchanged. Offline: scripts/fixtures/BILLSTATUS-119s51.xml is the real file
// for S. 51, saved 2026-12-06. Run: node scripts/test-statehood-bulk.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBillStatus, guardBulkStatus, GOVINFO } from './lib/bill-source.js';
import { cosponsorListFromBulk, bulkDiffersFromStored, confirmedByBulk, nextStoreRecord, buildStatehoodPayload, sponsorRecord } from './lib/statehood.js';

let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };

const xml = readFileSync(new URL('./fixtures/BILLSTATUS-119s51.xml', import.meta.url), 'utf-8');
const parsed = parseBillStatus(xml, { congress: 119, billType: 's', number: 51 });

// The rows carry the API's field names.
eq(parsed.cosponsorRows.length, 43, 'every row');
const lujan = parsed.cosponsorRows.find(r => r.bioguideId === 'L000570');
eq([lujan.firstName, lujan.middleName, lujan.lastName, lujan.party, lujan.state, lujan.sponsorshipDate, lujan.isOriginalCosponsor, 'district' in lujan],
  ['Ben', 'R.', 'Lujan', 'D', 'NM', '2025-01-09', true, false], 'a senator\'s row');
eq(sponsorRecord(parsed.bill.sponsors[0]), { bioguideId: 'V000128', name: 'Chris Van Hollen', party: 'D', state: 'MD', district: null }, 'the sponsor, as the API path records him');

// The list, in the shape the API path returns.
const list = cosponsorListFromBulk(parsed.cosponsorRows, { billCount: parsed.bill.cosponsors.count });
eq([list.complete, list.source, list.count, list.withdrawnCount, list.pages, list.cosponsors.length], [true, 'govinfo', 43, 0, 0, 43], 'list');
eq(Object.keys(list.cosponsors[0]), ['bioguideId', 'name', 'party', 'state', 'district', 'sponsorshipDate', 'isOriginalCosponsor'], 'the stored row shape');
eq(list.cosponsors.every((c, i, all) => i === 0 || all[i - 1].sponsorshipDate <= c.sponsorshipDate), true, 'in sign-on order');
eq(list.cosponsors.filter(c => c.isOriginalCosponsor).length, 40, 'original cosponsors');

// The same checks as the API list.
const rows = parsed.cosponsorRows;
eq(cosponsorListFromBulk(null).complete, false, 'no rows at all');
eq(cosponsorListFromBulk(rows, { billCount: 42 }).reason, 'bulk list has 43, its bill record says 42', 'list and bill record must agree');
eq(/duplicate row L000570/.test(cosponsorListFromBulk([...rows, lujan]).reason), true, 'a member twice');
eq(/row missing required fields/.test(cosponsorListFromBulk([...rows.slice(1), { ...rows[0], party: null }]).reason), true, 'a row without a party');
eq(/row missing required fields/.test(cosponsorListFromBulk([...rows.slice(1), { ...rows[0], sponsorshipDate: 'January 9' }]).reason), true, 'a row without a real date');
{
  const withdrawn = cosponsorListFromBulk([{ ...rows[0], sponsorshipWithdrawnDate: '2025-06-01' }, ...rows.slice(1)]);
  eq([withdrawn.count, withdrawn.withdrawnCount], [42, 1], 'a withdrawn cosponsor is left out and counted');
}
eq(cosponsorListFromBulk([]).count, 0, 'a bill with no cosponsors');

// ---- Does the bulk list say what the stored list says? --------------------------------
// The stored list is the API's: the same 43, with the API's spelling of one name, and in
// the API's order (reversed here, to show order plays no part).
const storedRows = list.cosponsors.map(c => (c.bioguideId === 'L000570' ? { ...c, name: 'Ben R. Luján' } : c)).reverse();
const sponsor = { bioguideId: 'V000128', name: 'Chris Van Hollen', party: 'D', state: 'MD', district: null };
const previous = {
  id: 's51', congress: 119, billNumber: 'S. 51', chamber: 'senate', title: 'Washington, D.C. Admission Act', sponsor,
  introducedDate: '2025-01-09', latestAction: { actionDate: '2025-01-09', text: 'Read twice and referred.' },
  congressGovUrl: 'https://www.congress.gov/bill/119th-congress/senate-bill/51',
  complete: true, checkedAt: '2026-12-03T16:23:04.124Z', withdrawnCount: 0, cosponsors: storedRows,
  lastFailure: { at: '2026-12-06T03:00:00.000Z', reason: 'Congress.gov is not answering; the list was not refreshed' },
};
const snapshot = JSON.stringify(previous);

eq(bulkDiffersFromStored(list, previous), null, 'the same members and dates: no difference, whatever the spelling or order');

// A sign-on the stored list lacks: not published from a bulk file. It may be real, or a
// member who has since withdrawn; the bulk copy cannot say which.
{
  const more = cosponsorListFromBulk([...rows, { ...rows[0], bioguideId: 'X000001', firstName: 'Made', middleName: null, lastName: 'Up', suffixName: null, sponsorshipDate: '2026-12-01', isOriginalCosponsor: false }]);
  eq(more.count, 44, 'the bulk list itself is whole');
  eq(bulkDiffersFromStored(more, previous), 'the bulk file lists Made Up (X000001), who is not in the stored list', 'a member the stored list lacks');
}
// A stored member missing from the bulk file: the file is behind, or records a withdrawal.
{
  const behind = cosponsorListFromBulk(rows.filter(r => r.bioguideId !== 'L000570'));
  eq(bulkDiffersFromStored(behind, previous), 'the bulk file does not list Ben R. Luján (L000570), who is in the stored list', 'a stored member missing');
  const withdrawal = cosponsorListFromBulk(rows.map(r => (r.bioguideId === 'L000570' ? { ...r, sponsorshipWithdrawnDate: '2026-12-01' } : r)));
  eq([withdrawal.count, /does not list Ben R\. Luján/.test(bulkDiffersFromStored(withdrawal, previous))], [42, true], 'a withdrawal');
}
// A stored member with another sign-on date.
{
  const redated = cosponsorListFromBulk(rows.map(r => (r.bioguideId === 'L000570' ? { ...r, sponsorshipDate: '2025-02-01' } : r)));
  eq(bulkDiffersFromStored(redated, previous), 'the bulk file dates Ben R. Luján (L000570) differently from the stored list', 'a re-dated member');
}
// One member swapped for another: same count, different list.
{
  const swapped = cosponsorListFromBulk(rows.map(r => (r.bioguideId === 'L000570' ? { ...r, bioguideId: 'X000002' } : r)));
  eq([swapped.count, bulkDiffersFromStored(swapped, previous) !== null], [43, true], 'the same count is not the same list');
}
eq(bulkDiffersFromStored({ complete: false, reason: 'x' }, previous), 'x', 'an incomplete bulk list');
eq(bulkDiffersFromStored(null, previous), 'no list', 'no bulk list');
// Nothing to confirm: a first list must come from the API.
eq(bulkDiffersFromStored(list, null), 'there is no complete stored list for the bulk file to confirm', 'no stored list');
eq(bulkDiffersFromStored(list, { complete: false, cosponsors: [] }), 'there is no complete stored list for the bulk file to confirm', 'no complete stored list');
eq(/does not list/.test(bulkDiffersFromStored(cosponsorListFromBulk([]), previous)), true, 'an empty bulk list confirms nothing');

// ---- The stored and published records -------------------------------------------------
// Confirmed: the same record with a new date and the mark. Nothing else moves: not the
// members, their spelling, their order, the sponsor, or the bill's facts.
const confirmed = confirmedByBulk(previous, '2026-12-07T04:00:00.000Z');
eq([confirmed.checkedAt, confirmed.listSource, 'lastFailure' in confirmed], ['2026-12-07T04:00:00.000Z', 'govinfo', false], 'a new date, the mark, no stale failure note');
{
  const { checkedAt, listSource, ...rest } = confirmed;
  const { checkedAt: was, lastFailure, ...before } = previous;
  eq(JSON.stringify(rest), JSON.stringify(before), 'everything else is the stored record, byte for byte');
}
eq(JSON.stringify(previous), snapshot, 'the stored record is not changed by any of this');

// Not confirmed: the stored record and its date stay, with the reason noted.
const entry = { id: 's51', congress: 119, billNumbers: ['S. 51'], title: 'Washington, D.C. Admission Act', flagship: true };
const kept = nextStoreRecord({ previous, entry, billMeta: null, fetchResult: { complete: false, reason: 'the bulk file lists Made Up (X000001), who is not in the stored list' }, now: '2026-12-07T04:00:00.000Z' });
eq([kept.checkedAt, kept.cosponsors.length, kept.lastFailure.reason, 'listSource' in kept], ['2026-12-03T16:23:04.124Z', 43, 'the bulk file lists Made Up (X000001), who is not in the stored list', false], 'a list that differs changes nothing but the note');

// When the API answers again, its list is stored as it always was, and the mark goes.
const billMeta = { title: parsed.bill.title, sponsor, introducedDate: parsed.bill.introducedDate, latestAction: parsed.bill.latestAction, congressGovUrl: previous.congressGovUrl };
const back = nextStoreRecord({ previous: confirmed, entry, billMeta, fetchResult: { complete: true, cosponsors: storedRows, count: 43, withdrawnCount: 0, pages: 1 }, now: '2026-12-08T04:00:00.000Z' });
eq(['listSource' in back, back.checkedAt, back.cosponsors.length], [false, '2026-12-08T04:00:00.000Z', 43], 'the mark does not outlive the bulk check');
// A bulk list handed to nextStoreRecord by mistake is still stored without the mark's
// meaning changing: only confirmedByBulk writes it.
eq('listSource' in nextStoreRecord({ previous, entry, billMeta, fetchResult: list, now: '2026-12-08T04:00:00.000Z' }), false, 'only a confirmation carries the mark');

const payload = store => buildStatehoodPayload({ store: { bills: { s51: store } }, billsData: { supportBills: [entry] }, currentCongress: 119, generatedAt: '2026-12-07T04:00:05.000Z' });
{
  const p = payload(confirmed);
  eq([p.bills[0].listSource, p.bills[0].checkedAt, p.bills[0].totals.cosponsors, /confirmed unchanged against GovInfo's bulk bill-status file/.test(p.source)], ['govinfo', '2026-12-07T04:00:00.000Z', 43, true], 'the published file says the last check was against the bulk copy');
  eq(p.bills[0].cosponsors.find(c => c.bioguideId === 'L000570').name, 'Ben R. Luján', 'and publishes the stored names');
}
{
  const p = payload(previous);
  eq(['listSource' in p.bills[0], p.source], [false, 'Congress.gov API, bill cosponsors endpoint (withdrawn cosponsors excluded), checked daily by the bill tracker'], 'unchanged for a list last checked against the API');
}

// ---- The entry's cosponsor count is never taken from a bulk list ----------------------
{
  const status = { source: GOVINFO, actionsSource: GOVINFO, cosponsorsCount: 44, latestAction: 'x', latestActionDate: '2025-01-09', passageInfo: { stage: null } };
  const g = guardBulkStatus(status, { cosponsors: 43, lastAction: 'x', lastActionDate: '2025-01-09' }, {}, {});
  eq([g.status.cosponsorsCount, g.held], [43, ['cosponsors']], 'the stored count is held');
  const monitor = readFileSync(new URL('./monitor-bills.js', import.meta.url), 'utf-8');
  // With the bill from the bulk file too, the count is left unknown (null), so even an
  // entry with no stored count gets none from bulk rows; from the API bill, it is the API's.
  {
    const branch = monitor.slice(monitor.indexOf("if (fetchResult.complete && fetchResult.source === 'govinfo') {"), monitor.indexOf('} else if (fetchResult.complete) {'));
    eq(/if \(record\.source === GOVINFO\) \{\s+cosponsorsCount = null;/.test(branch), true, 'a bulk bill: the count is unknown, never the bulk rows counted');
    eq(/\} else if \(Number\.isInteger\(bill\.cosponsors\?\.count\)\) \{\s+cosponsorsCount = bill\.cosponsors\.count;/.test(branch), true, 'an API bill: its own count');
    eq(/\} else if \(bill\.cosponsors === undefined\) \{\s+cosponsorsCount = 0;/.test(branch), true, 'an API bill with no cosponsor block has none');
    eq(/\} else \{\s+cosponsorsCount = null;\s+missingParts\.push\('cosponsors \(no count in the bill record\)'\);/.test(branch), true, 'an API block without a count is unknown, not zero');
    eq(/fetchResult\.count/.test(branch.replace(/console\.log\([^\n]*\n/g, '')), false, 'the bulk list\'s own count sets nothing in this branch');
  }
  eq(guardBulkStatus({ ...status, cosponsorsCount: null }, {}, {}, {}).status.cosponsorsCount, null, 'an unknown count stays unknown with nothing stored');
  // When the API answered for the bill but not for its cosponsors, the bulk file is
  // fetched for its rows so the stored list can still be confirmed.
  eq(/if \(apiAnswering && !fetchResult\.complete\) \{\s+try \{\s+const bulk = await billSource\.loadBulk\(congress, billType, number\);\s+const fromBulk = cosponsorListFromBulk\(bulk\.cosponsorRows\);\s+if \(fromBulk\.complete\) \{/.test(monitor), true, 'a failed cosponsors request alone also falls back to the bulk rows');
  // A list that differs is an error, counted once per lookup.
  eq(/const difference = bulkDiffersFromStored\(fetchResult, previous\);[\s\S]{0,900}const already = errors\.find\(e => e\.billNumber === billNumber && e\.section === section\);\s+if \(already\) already\.reason = `\$\{already\.reason\}; \$\{reason\}`;\s+else errors\.push\(\{ billNumber, section, reason \}\);/.test(monitor), true, 'a list that differs is an error, joined to the lookup\'s own error if it has one');
}

console.log(`✅ ${checks} statehood bulk-list checks passed`);
