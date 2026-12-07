// Checks for the statehood bill's cosponsor list when it is read from GovInfo's bulk file
// (scripts/lib/statehood.js: cosponsorListFromBulk, acceptBulkList, and the stored and
// published records). Offline: scripts/fixtures/BILLSTATUS-119s51.xml is the real file
// for S. 51, saved 2026-12-06. Run: node scripts/test-statehood-bulk.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBillStatus, guardBulkStatus, GOVINFO } from './lib/bill-source.js';
import { cosponsorListFromBulk, acceptBulkList, nextStoreRecord, buildStatehoodPayload, sponsorRecord } from './lib/statehood.js';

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

// ---- May a bulk list replace the stored one? ------------------------------------------
// The stored list is the API's: the same 43, with the API's spelling of one name.
const storedRows = list.cosponsors.map(c => (c.bioguideId === 'L000570' ? { ...c, name: 'Ben R. Luján' } : c));
const previous = { complete: true, checkedAt: '2026-12-03T16:23:04.124Z', cosponsors: storedRows };

{
  const { list: taken, problem } = acceptBulkList(list, previous);
  eq(problem, undefined, 'the same members: accepted');
  eq(taken.cosponsors.find(c => c.bioguideId === 'L000570').name, 'Ben R. Luján', 'a stored member keeps the stored spelling, accent and all');
  eq(JSON.stringify(taken.cosponsors), JSON.stringify(storedRows), 'an unchanged list is stored unchanged');
}
// A new sign-on in the bulk file is added, as the bulk file gives it.
{
  const more = cosponsorListFromBulk([...rows, { ...rows[0], bioguideId: 'X000001', firstName: 'Made', middleName: null, lastName: 'Up', suffixName: null, sponsorshipDate: '2026-12-01', isOriginalCosponsor: false }]);
  const { list: taken } = acceptBulkList(more, previous);
  eq([taken.cosponsors.length, taken.cosponsors.at(-1).bioguideId, taken.cosponsors.at(-1).name, taken.cosponsors.at(-1).isOriginalCosponsor], [44, 'X000001', 'Made Up', false], 'a new member is added, last by sign-on date');
  eq(taken.cosponsors.find(c => c.bioguideId === 'L000570').name, 'Ben R. Luján', 'and the stored ones keep their records');
}
// A bulk file that is behind (someone stored is missing) is not taken.
{
  const behind = cosponsorListFromBulk(rows.filter(r => r.bioguideId !== 'L000570'));
  const { list: taken, problem } = acceptBulkList(behind, previous);
  eq([taken, /does not list Ben R\. Luján \(L000570\), who is in the stored list/.test(problem)], [undefined, true], 'a list missing a stored member');
}
// Nor one that re-dates a stored member.
{
  const redated = cosponsorListFromBulk(rows.map(r => (r.bioguideId === 'L000570' ? { ...r, sponsorshipDate: '2025-02-01' } : r)));
  eq(/dates Ben R\. Luján \(L000570\) differently/.test(acceptBulkList(redated, previous).problem), true, 'a re-dated member');
}
// A withdrawal in the bulk file drops a stored member, so it waits for the API.
{
  const withdrawal = cosponsorListFromBulk(rows.map(r => (r.bioguideId === 'L000570' ? { ...r, sponsorshipWithdrawnDate: '2026-12-01' } : r)));
  eq(withdrawal.count, 42, 'the bulk list itself is whole');
  eq(/does not list Ben R\. Luján/.test(acceptBulkList(withdrawal, previous).problem), true, 'a withdrawal is not taken from a bulk file');
}
eq(acceptBulkList({ complete: false, reason: 'x' }, previous).problem, 'x', 'an incomplete list');
eq(acceptBulkList(null, previous).problem, 'no list', 'no list');
eq(acceptBulkList(list, null).list.cosponsors.length, 43, 'nothing stored yet: the bulk list is the first');
eq(acceptBulkList(list, { complete: false, cosponsors: [] }).list.cosponsors.length, 43, 'nor a complete one stored');
eq(storedRows.find(c => c.bioguideId === 'L000570').name, 'Ben R. Luján', 'the stored list is not changed by asking');

// ---- The stored and published records -------------------------------------------------
const entry = { id: 's51', congress: 119, billNumbers: ['S. 51'], title: 'Washington, D.C. Admission Act', flagship: true };
const billMeta = { title: parsed.bill.title, sponsor: sponsorRecord(parsed.bill.sponsors[0]), introducedDate: parsed.bill.introducedDate, latestAction: parsed.bill.latestAction, congressGovUrl: 'https://www.congress.gov/bill/119th-congress/senate-bill/51' };
const fromBulk = nextStoreRecord({ previous, entry, billMeta, fetchResult: acceptBulkList(list, previous).list, now: '2026-12-07T04:00:00.000Z' });
eq([fromBulk.complete, fromBulk.checkedAt, fromBulk.listSource, fromBulk.cosponsors.length], [true, '2026-12-07T04:00:00.000Z', 'govinfo', 43], 'a bulk list is stamped as checked, and marked');
const fromApi = nextStoreRecord({ previous, entry, billMeta, fetchResult: { ...list, source: undefined }, now: '2026-12-07T04:00:00.000Z' });
eq('listSource' in fromApi, false, 'a list from the API is stored as before, with no mark');
// A rejected bulk list leaves the stored record and its date alone.
const kept = nextStoreRecord({ previous, entry, billMeta, fetchResult: { complete: false, reason: 'behind' }, now: '2026-12-07T04:00:00.000Z' });
eq([kept.checkedAt, kept.cosponsors.length, kept.lastFailure.reason], ['2026-12-03T16:23:04.124Z', 43, 'behind'], 'a rejected list keeps the stored one and its date');
// When the API answers again, the mark goes.
const back = nextStoreRecord({ previous: fromBulk, entry, billMeta, fetchResult: { ...list, source: undefined }, now: '2026-12-08T04:00:00.000Z' });
eq('listSource' in back, false, 'the mark does not outlive the bulk read');

const payload = store => buildStatehoodPayload({ store: { bills: { s51: store } }, billsData: { supportBills: [entry] }, currentCongress: 119, generatedAt: '2026-12-07T04:00:05.000Z' });
eq([payload(fromBulk).bills[0].listSource, /GovInfo's bulk bill-status file/.test(payload(fromBulk).source)], ['govinfo', true], 'the published file says where the list came from');
eq(['listSource' in payload(fromApi).bills[0], payload(fromApi).source], [false, 'Congress.gov API, bill cosponsors endpoint (withdrawn cosponsors excluded), checked daily by the bill tracker'], 'and is unchanged for an API list');
eq(payload(fromBulk).bills[0].totals.cosponsors, 43, 'totals are computed from the list');

// ---- The entry's count follows an accepted list ---------------------------------------
{
  const status = { source: GOVINFO, actionsSource: GOVINFO, cosponsorsCount: 44, latestAction: 'x', latestActionDate: '2025-01-09', passageInfo: { stage: null } };
  const stored = { cosponsors: 43, lastAction: 'x', lastActionDate: '2025-01-09' };
  eq(guardBulkStatus(status, stored, {}, {}, { countFromList: true }).status.cosponsorsCount, 44, 'with an accepted list, the count is the list\'s');
  eq(guardBulkStatus(status, stored, {}, {}).status.cosponsorsCount, 43, 'without one, the stored count is held');
  eq(guardBulkStatus(status, stored, {}, {}, { countFromList: false }).held, ['cosponsors'], 'and reported as held');
}

console.log(`✅ ${checks} statehood bulk-list checks passed`);
