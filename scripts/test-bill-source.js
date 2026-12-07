// Checks for where the daily check reads a bill from (scripts/lib/bill-source.js): the
// GovInfo bulk-file reader, and the switch to it when Congress.gov does not answer.
// Offline: the three files in scripts/fixtures/ are real GovInfo files saved 2026-12-06.
// Run: node scripts/test-bill-source.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBillStatus, createBillSource, guardBulkStatus, billStatusUrl, GOVINFO, CONGRESS_GOV } from './lib/bill-source.js';

let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };
const throws = (fn, pattern, label) => { assert.throws(fn, pattern, label); checks += 1; };
const fixture = name => readFileSync(new URL(`./fixtures/${name}.xml`, import.meta.url), 'utf-8');

// ---- Reading a bulk file -------------------------------------------------------------
eq(billStatusUrl(119, 's', 900), 'https://www.govinfo.gov/bulkdata/BILLSTATUS/119/s/BILLSTATUS-119s900.xml', 'url');

const s900 = parseBillStatus(fixture('BILLSTATUS-119s900'), { congress: 119, billType: 's', number: 900 });
eq(s900.bill.title, 'Make American Flags in America Act of 2025', 'title');
eq(s900.bill.introducedDate, '2025-03-06', 'introduced');
// The file also holds the House companion's latest action, nested under relatedBills.
// The bill's own is the Senate passage, not the companion's 2025 referral.
eq(s900.bill.latestAction.actionDate, '2026-12-03', 'the bill\'s own latest action, not a related bill\'s');
eq(/^Passed Senate without amendment by Unanimous Consent/.test(s900.bill.latestAction.text), true, 'latest action text');
eq(s900.bill.sponsors.length, 1, 'one sponsor');
eq(/Cruz/.test(s900.bill.sponsors[0].fullName), true, 'sponsor name');
eq(s900.bill.cosponsors, { count: 7 }, 'cosponsor count');
eq(s900.actions.length, 6, 'actions');
eq(s900.actions.every(a => /^\d{4}-\d{2}-\d{2}$/.test(a.actionDate) && a.text), true, 'every action has a date and text');
// The marker the monitor's passage detector looks for is in the list, in Congress.gov's words.
eq(s900.actions.some(a => a.text.startsWith('Passed/agreed to in Senate')), true, 'Senate passage marker');
eq(s900.actions.some(a => /Passed\/agreed to in House/.test(a.text)), false, 'no House passage');
eq(s900.updateDate, '2026-12-04T16:21:47Z', 'record date');

const hr2056 = parseBillStatus(fixture('BILLSTATUS-119hr2056'), { congress: 119, billType: 'hr', number: 2056 });
eq(hr2056.actions.some(a => a.text.startsWith('Passed/agreed to in House')), true, 'House passage marker');
eq(hr2056.bill.cosponsors.count, 1, 'count');
const hjres142 = parseBillStatus(fixture('BILLSTATUS-119hjres142'), { congress: 119, billType: 'hjres', number: 142 });
eq(/^Became Public Law No: 119-78/.test(hjres142.bill.latestAction.text), true, 'a law');

// A file for another bill, or half a file, fails the lookup.
const xml = fixture('BILLSTATUS-119s900');
throws(() => parseBillStatus(xml, { congress: 119, billType: 's', number: 901 }), /file is for 119\/s\/900, expected 119\/s\/901/, 'wrong number');
throws(() => parseBillStatus(xml, { congress: 118, billType: 's', number: 900 }), /expected 118\/s\/900/, 'wrong Congress');
throws(() => parseBillStatus(xml, { congress: 119, billType: 'hr', number: 900 }), /expected 119\/hr\/900/, 'wrong chamber');
throws(() => parseBillStatus('<html>Service unavailable</html>', { congress: 119, billType: 's', number: 900 }), /not a bill-status file/, 'an error page');
throws(() => parseBillStatus('', { congress: 119, billType: 's', number: 900 }), /not a bill-status file/, 'empty');
throws(() => parseBillStatus(null, { congress: 119, billType: 's', number: 900 }), /not a bill-status file/, 'not text');
const without = (pattern, replacement = '') => xml.replace(pattern, replacement);
throws(() => parseBillStatus(without(/<actions>[\s\S]*?<\/actions>/), { congress: 119, billType: 's', number: 900 }), /no actions/, 'no action list');
throws(() => parseBillStatus(without(/<introducedDate>[^<]*<\/introducedDate>/), { congress: 119, billType: 's', number: 900 }), /no introduction date/, 'no introduction date');
// The bill's own title is the one just before <titles>; a related bill's is not it.
throws(() => parseBillStatus(without(/<title>[^<]*<\/title>(\s*<titles>)/, '$1'), { congress: 119, billType: 's', number: 900 }), /no title/, 'no title');
// A list that does not reach the record's own latest action is not the whole list. The
// bill's own <latestAction> is the last one in the file (a related bill's comes first).
const at = xml.lastIndexOf('<latestAction>');
const ahead = xml.slice(0, at) + xml.slice(at).replace('<actionDate>2026-12-03</actionDate>', '<actionDate>2026-12-09</actionDate>');
throws(() => parseBillStatus(ahead, { congress: 119, billType: 's', number: 900 }), /latest action is not in the action list/, 'action list behind the record');
// ...or names the latest action in other words, or holds an action dated after it.
const reworded = xml.slice(0, at) + xml.slice(at).replace(/<text>Passed Senate without amendment[^<]*<\/text>/, '<text>Something else.</text>');
throws(() => parseBillStatus(reworded, { congress: 119, billType: 's', number: 900 }), /latest action is not in the action list/, 'latest action in other words');
const behind = xml.slice(0, at) + xml.slice(at).replace('<actionDate>2026-12-03</actionDate>', '<actionDate>2025-03-06</actionDate>').replace(/<text>Passed Senate without amendment[^<]*<\/text>/, '<text>Introduced in Senate</text>');
throws(() => parseBillStatus(behind, { congress: 119, billType: 's', number: 900 }), /an action is dated after the latest action/, 'record behind its own list');
// A file cut off anywhere fails: at every tenth of its length, and just before its end.
for (let i = 1; i < 10; i++) {
  throws(() => parseBillStatus(xml.slice(0, Math.floor(xml.length * i / 10)), { congress: 119, billType: 's', number: 900 }), /file is cut off|not a bill-status file/, `cut at ${i}/10`);
}
throws(() => parseBillStatus(xml.slice(0, xml.lastIndexOf('</bill>')), { congress: 119, billType: 's', number: 900 }), /file is cut off/, 'cut before </bill>');
throws(() => parseBillStatus(xml.slice(0, xml.lastIndexOf('</bill>')) + '</billStatus>', { congress: 119, billType: 's', number: 900 }), /malformed XML/, 'closing tag pasted on a cut file');
// Broken nesting inside an otherwise whole file.
throws(() => parseBillStatus(xml.replace(/<item>\s*<actionDate>2026-12-03<\/actionDate>[\s\S]*?<\/item>/g, ''), { congress: 119, billType: 's', number: 900 }), /malformed XML/, 'broken nesting');
throws(() => parseBillStatus(xml.replace('</cosponsors>', ''), { congress: 119, billType: 's', number: 900 }), /malformed XML/, 'an unclosed cosponsor block is not "no cosponsors"');
// Text with an entity is decoded, as the API returns it.
const amp = xml.replace(/Read twice and referred to the Committee on Homeland Security and Governmental Affairs\./g, 'Referred to Homeland Security &amp; Governmental Affairs.');
eq(parseBillStatus(amp, { congress: 119, billType: 's', number: 900 }).actions.some(a => a.text === 'Referred to Homeland Security & Governmental Affairs.'), true, 'entities decoded');
// A withdrawn cosponsor is left out of the count, as in the API.
const withdrawn = xml.replace('<sponsorshipDate>', '<sponsorshipWithdrawnDate>2025-06-01</sponsorshipWithdrawnDate><sponsorshipDate>');
eq(parseBillStatus(withdrawn, { congress: 119, billType: 's', number: 900 }).bill.cosponsors.count, 6, 'withdrawn left out');

// ---- Nothing from a bulk file may show less than is stored ---------------------------
const RANK = { 'passed-house': 1, 'passed-senate': 1, 'passed-both': 2, enacted: 3 };
const stored = { stage: 'passed-house', lastAction: 'Received in the Senate.', lastActionDate: '2026-12-03', cosponsors: 20, hasFloorVote: true, hasCommitteeHearing: true, hasCommitteeMarkup: false };
const bulkStatus = (extra = {}) => ({
  source: GOVINFO, actionsSource: GOVINFO, billNumber: 'H.R. 1', latestAction: 'Received in the Senate.', latestActionDate: '2026-12-03',
  cosponsorsCount: 20, hasFloorVote: true, hasCommitteeHearing: true, hasCommitteeMarkup: false, passageInfo: { stage: 'passed-house' }, ...extra,
});
eq(guardBulkStatus(bulkStatus(), stored, RANK).held, [], 'an equal record holds nothing');
// Codex's cases: a count or a flag can fall behind while the latest action date is unchanged.
{
  const g = guardBulkStatus(bulkStatus({ cosponsorsCount: 18 }), stored, RANK);
  eq([g.status.cosponsorsCount, g.held], [20, ['cosponsors']], 'a lower count is not written');
}
// Nor a higher one: a copy that is behind can predate a withdrawal, and a false rise of
// five would be announced as a cosponsor jump. The count waits for the API.
{
  const g = guardBulkStatus(bulkStatus({ cosponsorsCount: 26 }), stored, RANK);
  eq([g.status.cosponsorsCount, g.held], [20, ['cosponsors']], 'a higher count is not written either');
}
// A vote already stored for a chamber is not replaced from a bulk action list, which may
// stop at an earlier passage. A chamber with no stored vote takes the one that was read.
{
  const votes = { stage: 'passed-house', houseVote: { yeas: 220, nays: 200 }, senateVote: { yeas: 51, nays: 49 }, senateLatestWithoutRoll: false };
  const both = guardBulkStatus(bulkStatus({ passageInfo: votes }), stored, RANK, { house: { vote: { yeas: 224, nays: 194 } }, senate: { vote: { yeas: 52, nays: 48 } } });
  eq([both.status.passageInfo.houseVote, both.status.passageInfo.senateVote, both.status.passageInfo.senateLatestWithoutRoll, both.held], [null, null, null, ['House vote', 'Senate vote']], 'stored votes kept');
  const houseOnly = guardBulkStatus(bulkStatus({ passageInfo: votes }), stored, RANK, { house: { vote: { yeas: 224, nays: 194 } } });
  eq([houseOnly.status.passageInfo.houseVote, houseOnly.status.passageInfo.senateVote.yeas, houseOnly.held], [null, 51, ['House vote']], 'a first Senate vote is taken');
  const none = guardBulkStatus(bulkStatus({ passageInfo: votes }), stored, RANK, {});
  eq([none.status.passageInfo.houseVote.yeas, none.held], [220, []], 'no stored votes, nothing held');
  const noRoll = guardBulkStatus(bulkStatus({ passageInfo: { stage: 'passed-house', senateVote: null, senateLatestWithoutRoll: true } }), stored, RANK, { senate: { vote: { yeas: 52, nays: 48 } } });
  eq([noRoll.status.passageInfo.senateLatestWithoutRoll, noRoll.held], [null, ['Senate vote']], '"no roll call" from a bulk list does not retire a stored tally');
  eq(votes.houseVote.yeas, 220, 'the caller\'s passage object is not changed');
  // A stored voice vote (a date, no tally) is a record of that chamber's passage too: a
  // tally from a bulk list could be an earlier vote, so it waits for the API.
  const voice = guardBulkStatus(bulkStatus({ passageInfo: votes }), stored, RANK, { senate: { date: '2026-12-03' }, house: { date: '2025-02-01', vote: null } });
  eq([voice.status.passageInfo.senateVote, voice.status.passageInfo.houseVote, voice.held], [null, null, ['House vote', 'Senate vote']], 'a voice-vote record also holds the vote');
}
{
  const g = guardBulkStatus(bulkStatus({ hasFloorVote: false, hasCommitteeHearing: false }), stored, RANK);
  eq([g.status.hasFloorVote, g.status.hasCommitteeHearing, g.status.hasCommitteeMarkup, g.held], [true, true, false, ['hasFloorVote', 'hasCommitteeHearing']], 'a flag already true stays true');
}
{
  const g = guardBulkStatus(bulkStatus({ latestAction: 'Referred to committee.', latestActionDate: '2026-11-20' }), stored, RANK);
  eq([g.status.latestAction, g.status.latestActionDate, g.held], ['Received in the Senate.', '2026-12-03', ['latest action']], 'an earlier latest action is not written');
}
{
  const g = guardBulkStatus(bulkStatus({ latestAction: 'Passed House.' }), stored, RANK);
  eq([g.status.latestAction, g.held], ['Received in the Senate.', ['latest action']], 'nor different words on the same date');
}
{
  const g = guardBulkStatus(bulkStatus({ passageInfo: { stage: 'passed-senate', hasPassedSenate: true } }), stored, RANK);
  eq([g.status.passageInfo.stage, g.status.passageInfo.hasPassedSenate, g.held], ['passed-house', true, ['stage']], 'a stage of the same rank is not swapped');
}
// Forward movement is written.
{
  const fresh = bulkStatus({ cosponsorsCount: 25, hasCommitteeMarkup: true, latestAction: 'Became Public Law.', latestActionDate: '2026-12-05', passageInfo: { stage: 'enacted' } });
  const g = guardBulkStatus(fresh, stored, RANK);
  eq([g.status.cosponsorsCount, g.status.hasCommitteeMarkup, g.status.latestActionDate, g.status.passageInfo.stage, g.held], [20, true, '2026-12-05', 'enacted', ['cosponsors']], 'newer actions and a further stage pass; the count waits');
}
// A lower-ranked stage is left for the monitor's own guard, which keeps the stored one.
eq(guardBulkStatus(bulkStatus({ passageInfo: { stage: null } }), stored, RANK).held, [], 'no stage read');
// The caller's object may be shared by several entries: it is never changed.
{
  const original = bulkStatus({ cosponsorsCount: 18 });
  guardBulkStatus(original, stored, RANK);
  eq(original.cosponsorsCount, 18, 'a copy is returned');
}
// The bill from the API with only its actions from the bulk file: the bill's own fields
// are the API's and are taken as they are; the action-derived ones are still held.
{
  const mixed = bulkStatus({ source: CONGRESS_GOV, actionsSource: GOVINFO, cosponsorsCount: 18, hasFloorVote: false });
  const g = guardBulkStatus(mixed, stored, RANK);
  eq([g.status.cosponsorsCount, g.status.hasFloorVote, g.held], [18, true, ['hasFloorVote']], 'mixed record');
}
// A status from the API alone is returned untouched, lower or not.
{
  const api = bulkStatus({ source: CONGRESS_GOV, actionsSource: CONGRESS_GOV, cosponsorsCount: 18, hasFloorVote: false });
  const g = guardBulkStatus(api, stored, RANK);
  eq([g.status === api, g.held], [true, []], 'API as it is');
}
eq(guardBulkStatus(null, stored, RANK), { status: null, held: [] }, 'no status');
{
  const g = guardBulkStatus(bulkStatus({ cosponsorsCount: 18 }), {}, RANK);
  eq([g.status.cosponsorsCount, g.held], [18, []], 'nothing stored: the bulk count is the first one');
}
eq(guardBulkStatus(bulkStatus({ cosponsorsCount: null }), stored, RANK).status.cosponsorsCount, null, 'an unknown count stays unknown');

// ---- Choosing the source --------------------------------------------------------------
const ok = body => ({ ok: true, status: 200, json: async () => body, text: async () => body });
const http = status => ({ ok: false, status, json: async () => ({}), text: async () => '' });
const stall = () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); };
const apiBill = { bill: { title: 'From the API', latestAction: { actionDate: '2026-12-03', text: 'x' } } };
const apiActions = { actions: [{ actionDate: '2026-12-03', text: 'x', type: 'Floor' }] };

/** A source over a scripted fetch. `api` and `bulk` decide each answer; calls are logged. */
function source({ api, bulk, breakerAfter = 3 }) {
  const calls = [];
  const fetch = async url => {
    const isBulk = url.startsWith('https://www.govinfo.gov/');
    calls.push(isBulk ? 'bulk' : url.includes('/actions') ? 'api:actions' : 'api:bill');
    return isBulk ? bulk(url) : api(url);
  };
  const s = createBillSource({ fetch, apiBase: 'https://api.congress.gov/v3', apiKey: 'KEY', breakerAfter });
  return { ...s, calls };
}
const bulkS900 = () => ok(fixture('BILLSTATUS-119s900'));
const apiUp = url => ok(url.includes('/actions') ? apiActions : apiBill);

// The API answers: it is the only source asked.
{
  const s = source({ api: apiUp, bulk: bulkS900 });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.bill.title, r.actions.length, r.actionsError], [CONGRESS_GOV, 'From the API', 1, null], 'API first');
  eq(s.calls, ['api:bill', 'api:actions'], 'GovInfo not asked');
  eq(s.counts, { api: 1, bulk: 0, mixed: 0, apiFailures: 0 }, 'counts');
}
// The API stalls on the bill: the whole record comes from GovInfo.
{
  const s = source({ api: stall, bulk: bulkS900 });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.bill.latestAction.actionDate, r.actions.length], [GOVINFO, '2026-12-03', 6], 'fallback');
  eq(s.calls, ['api:bill', 'bulk'], 'one API attempt, then GovInfo');
}
// The API returns the bill and stalls on the actions. The API's bill is the newer record
// and is kept; the bulk action list is used beside it only when it reaches the same
// latest action in the same words.
{
  const same = { bill: { title: 'From the API', latestAction: { actionDate: s900.bill.latestAction.actionDate, text: s900.bill.latestAction.text }, cosponsors: { count: 9 } } };
  const s = source({ api: url => (url.includes('/actions') ? stall() : ok(same)), bulk: bulkS900 });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.actionsSource, r.bill.title, r.bill.cosponsors.count, r.actions.length], [CONGRESS_GOV, GOVINFO, 'From the API', 9, 6], 'API bill, bulk actions');
  eq(s.counts, { api: 0, bulk: 0, mixed: 1, apiFailures: 1 }, 'counted as a mixed read');
}
{
  // The API served an older bill (its latest action is the 2025 referral, which the bulk
  // list also holds) while the bulk list runs on to the 2026 passage. Not the same moment.
  const older = { bill: { title: 'From the API', latestAction: { actionDate: '2025-03-06', text: s900.actions.find(a => a.actionDate === '2025-03-06' && /^Read twice/.test(a.text)).text } } };
  const s = source({ api: url => (url.includes('/actions') ? stall() : ok(older)), bulk: bulkS900 });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.actions], [CONGRESS_GOV, null], 'a bulk list that runs ahead of the API bill is not used');
  eq(/GovInfo's file runs ahead of the bill's latest action/.test(r.actionsError), true, 'and the reason is given');
  eq(s.counts.mixed, 0, 'not a mixed read');
}
{
  // The API's bill is ahead of the bulk file: the bulk list would give an older stage.
  const ahead = { bill: { title: 'From the API', latestAction: { actionDate: '2026-12-05', text: 'Held at the desk.' } } };
  const s = source({ api: url => (url.includes('/actions') ? stall() : ok(ahead)), bulk: bulkS900 });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.bill.title, r.actions], [CONGRESS_GOV, 'From the API', null], 'a bulk list that stops short is not used');
  eq(/GovInfo's file does not reach the bill's latest action/.test(r.actionsError), true, 'and the reason is given');
}
// ...and when GovInfo fails too, the API's bill is kept and the actions are the missing part.
{
  const s = source({ api: url => (url.includes('/actions') ? http(503) : ok(apiBill)), bulk: () => http(500) });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.bill.title, r.actions], [CONGRESS_GOV, 'From the API', null], 'bill kept, actions missing');
  eq(/HTTP 503; GovInfo: HTTP 500/.test(r.actionsError), true, 'both causes named');
}
// When three of the last six API requests got no answer, the API is left alone.
{
  const s = source({ api: stall, bulk: bulkS900 });
  for (let i = 0; i < 5; i++) await s.load(119, 's', 900);
  eq(s.calls.filter(c => c.startsWith('api')).length, 3, 'three attempts, then none');
  eq(s.calls.filter(c => c === 'bulk').length, 5, 'every lookup still answered');
  eq(s.apiDown(), true, 'marked down');
  eq(s.counts, { api: 0, bulk: 5, mixed: 0, apiFailures: 3 }, 'counts');
}
// The 2026-12-06 pattern: every bill request answers (cached) and every actions request
// stalls. A count that each success reset would never trip; this does, on the third bill.
{
  const s = source({ api: url => (url.includes('/actions') ? stall() : ok(apiBill)), bulk: bulkS900 });
  for (let i = 0; i < 10; i++) await s.load(119, 's', 900);
  eq(s.apiDown(), true, 'an actions-only outage is an outage');
  eq(s.calls.filter(c => c === 'api:actions').length, 3, 'three stalled actions requests, not ten');
}
// Failures spread thin do not trip it: one request in four unanswered.
{
  let n = 0;
  const api = url => { n += 1; return n % 4 === 0 ? stall() : apiUp(url); };
  const s = source({ api, bulk: bulkS900 });
  for (let i = 0; i < 12; i++) await s.load(119, 's', 900);
  eq(s.apiDown(), false, 'an occasional miss is not an outage');
}
// Once down, the API is tried again every twentieth lookup, and one answer brings it back.
{
  let up = false;
  const s = source({ api: url => (up ? apiUp(url) : stall()), bulk: bulkS900 });
  for (let i = 0; i < 3; i++) await s.load(119, 's', 900);
  eq(s.apiDown(), true, 'down');
  const before = s.calls.filter(c => c.startsWith('api')).length;
  for (let i = 0; i < 19; i++) await s.load(119, 's', 900);
  eq(s.calls.filter(c => c.startsWith('api')).length, before, 'left alone for nineteen lookups');
  await s.load(119, 's', 900);
  eq(s.calls.filter(c => c.startsWith('api')).length, before + 1, 'one probe on the twentieth');
  eq(s.apiDown(), true, 'still down after a probe with no answer');
  up = true;
  for (let i = 0; i < 19; i++) await s.load(119, 's', 900);
  const r = await s.load(119, 's', 900);
  eq([s.apiDown(), r.source], [false, CONGRESS_GOV], 'an answered probe brings the API back for that lookup');
  const next = await s.load(119, 's', 900);
  eq(next.source, CONGRESS_GOV, 'and for the ones after');
}
// A 404 from the API is an answer: the number is wrong, GovInfo is not asked, and it does
// not count towards leaving the API alone.
{
  const s = source({ api: () => http(404), bulk: bulkS900 });
  for (let i = 0; i < 4; i++) await assert.rejects(s.load(119, 's', 999999), /HTTP 404 — not found in the 119th Congress/);
  checks += 1;
  eq(s.calls.includes('bulk'), false, 'GovInfo not asked');
  eq(s.apiDown(), false, 'a 404 is not an outage');
}
// A 500 or a 429 is not an answer.
for (const status of [500, 502, 429]) {
  const s = source({ api: () => http(status), bulk: bulkS900 });
  const r = await s.load(119, 's', 900);
  eq(r.source, GOVINFO, `HTTP ${status} falls back`);
  eq(s.counts.apiFailures, 1, `HTTP ${status} counts as no answer`);
}
// Neither source: the lookup fails, and says which.
{
  const s = source({ api: stall, bulk: () => http(404) });
  await assert.rejects(s.load(119, 's', 900), /Congress\.gov did not answer, and GovInfo has no file for this number \(HTTP 404\)/);
  const t = source({ api: stall, bulk: () => ok('<html>down</html>') });
  await assert.rejects(t.load(119, 's', 900), /Congress\.gov did not answer; GovInfo: not a bill-status file/);
  const u = source({ api: stall, bulk: stall });
  await assert.rejects(u.load(119, 's', 900), /Congress\.gov did not answer; GovInfo: The operation was aborted/);
  checks += 3;
}
// GovInfo returning another bill's file fails the lookup.
{
  const s = source({ api: stall, bulk: bulkS900 });
  await assert.rejects(s.load(119, 's', 901), /file is for 119\/s\/900, expected 119\/s\/901/);
  checks += 1;
}
// The key never appears in a log line or an error, even when the failure names the URL.
{
  const lines = [];
  const leaky = url => { throw new Error(`request to ${url} failed`); };
  const s = createBillSource({ fetch: async url => (url.startsWith('https://www.govinfo.gov/') ? http(500) : leaky(url)), apiBase: 'https://api.congress.gov/v3', apiKey: 'SECRETKEY', log: line => lines.push(line) });
  const error = await s.load(119, 's', 900).catch(e => e);
  eq(/SECRETKEY/.test(error.message) || lines.some(l => /SECRETKEY/.test(l)), false, 'no key in errors or logs');
  eq(lines.some(l => /api_key=REDACTED/.test(l)), true, 'the URL is logged with the key removed');
  const t = createBillSource({ fetch: async url => (url.startsWith('https://www.govinfo.gov/') ? http(500) : url.includes('/actions') ? leaky(url) : ok(apiBill)), apiBase: 'https://api.congress.gov/v3', apiKey: 'SECRETKEY', log: line => lines.push(line) });
  const r = await t.load(119, 's', 900);
  eq(/SECRETKEY/.test(r.actionsError) || lines.some(l => /SECRETKEY/.test(l)), false, 'no key in the missing-part reason');
}

// The bulk file alone, for a caller that has the bill from the API already.
{
  const s = source({ api: apiUp, bulk: bulkS900 });
  const r = await s.loadBulk(119, 's', 900);
  eq([r.bill.title, r.actions.length, r.cosponsorRows.length], ['Make American Flags in America Act of 2025', 6, 7], 'the parsed file, rows included');
  eq([s.calls, s.counts], [['bulk'], { api: 0, bulk: 0, mixed: 0, apiFailures: 0 }], 'one request, not counted as a bill read');
  const down = source({ api: apiUp, bulk: () => http(503) });
  await assert.rejects(down.loadBulk(119, 's', 900), /^Error: GovInfo: HTTP 503$/);
  const wrong = source({ api: apiUp, bulk: bulkS900 });
  await assert.rejects(wrong.loadBulk(119, 's', 901), /GovInfo: file is for 119\/s\/900, expected 119\/s\/901/);
  checks += 2;
}

console.log(`✅ ${checks} bill-source checks passed`);
