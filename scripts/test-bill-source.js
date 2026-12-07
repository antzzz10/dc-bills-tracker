// Checks for where the daily check reads a bill from (scripts/lib/bill-source.js): the
// GovInfo bulk-file reader, and the switch to it when Congress.gov does not answer.
// Offline: the three files in scripts/fixtures/ are real GovInfo files saved 2026-12-06.
// Run: node scripts/test-bill-source.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBillStatus, createBillSource, olderThanStored, billStatusUrl, GOVINFO, CONGRESS_GOV } from './lib/bill-source.js';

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
// A file cut off part-way, or with its nesting broken, fails cleanly.
throws(() => parseBillStatus(xml.slice(0, 5000), { congress: 119, billType: 's', number: 900 }), /malformed XML|no latest action|no actions|no title|no introduction date/, 'cut off');
throws(() => parseBillStatus(xml.replace(/<item>\s*<actionDate>2026-12-03<\/actionDate>[\s\S]*?<\/item>/g, ''), { congress: 119, billType: 's', number: 900 }), /malformed XML|latest action is not in the action list/, 'broken nesting');
// A withdrawn cosponsor is left out of the count, as in the API.
const withdrawn = xml.replace('<sponsorshipDate>', '<sponsorshipWithdrawnDate>2025-06-01</sponsorshipWithdrawnDate><sponsorshipDate>');
eq(parseBillStatus(withdrawn, { congress: 119, billType: 's', number: 900 }).bill.cosponsors.count, 6, 'withdrawn left out');

// ---- A bulk record older than what is stored -----------------------------------------
eq(olderThanStored({ source: GOVINFO, latestActionDate: '2026-12-01' }, { lastActionDate: '2026-12-03' }), true, 'older');
eq(olderThanStored({ source: GOVINFO, latestActionDate: '2026-12-03' }, { lastActionDate: '2026-12-03' }), false, 'same day');
eq(olderThanStored({ source: GOVINFO, latestActionDate: '2026-12-04' }, { lastActionDate: '2026-12-03' }), false, 'newer');
eq(olderThanStored({ source: CONGRESS_GOV, latestActionDate: '2026-12-01' }, { lastActionDate: '2026-12-03' }), false, 'the API is taken as it is');
eq(olderThanStored({ source: GOVINFO, latestActionDate: '2026-12-01' }, {}), false, 'nothing stored');
eq(olderThanStored({ source: GOVINFO, latestActionDate: null }, { lastActionDate: '2026-12-03' }), false, 'no date read');
eq(olderThanStored(null, { lastActionDate: '2026-12-03' }), false, 'no status');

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
  eq(s.counts, { api: 1, bulk: 0, apiFailures: 0 }, 'counts');
}
// The API stalls on the bill: the whole record comes from GovInfo.
{
  const s = source({ api: stall, bulk: bulkS900 });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.bill.latestAction.actionDate, r.actions.length], [GOVINFO, '2026-12-03', 6], 'fallback');
  eq(s.calls, ['api:bill', 'bulk'], 'one API attempt, then GovInfo');
}
// The API returns the bill and stalls on the actions: both parts come from GovInfo, so a
// newer bill is never paired with an older action list.
{
  const s = source({ api: url => (url.includes('/actions') ? stall() : ok(apiBill)), bulk: bulkS900 });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.bill.title, r.actions.length], [GOVINFO, 'Make American Flags in America Act of 2025', 6], 'one source for the whole record');
}
// ...and when GovInfo fails too, the API's bill is kept and the actions are the missing part.
{
  const s = source({ api: url => (url.includes('/actions') ? http(503) : ok(apiBill)), bulk: () => http(500) });
  const r = await s.load(119, 's', 900);
  eq([r.source, r.bill.title, r.actions], [CONGRESS_GOV, 'From the API', null], 'bill kept, actions missing');
  eq(/HTTP 503; GovInfo: HTTP 500/.test(r.actionsError), true, 'both causes named');
}
// After three API requests in a row with no answer, the API is left alone.
{
  const s = source({ api: stall, bulk: bulkS900 });
  for (let i = 0; i < 5; i++) await s.load(119, 's', 900);
  eq(s.calls.filter(c => c.startsWith('api')).length, 3, 'three attempts, then none');
  eq(s.calls.filter(c => c === 'bulk').length, 5, 'every lookup still answered');
  eq(s.apiDown(), true, 'marked down');
  eq(s.counts, { api: 0, bulk: 5, apiFailures: 3 }, 'counts');
}
// An answer in between resets the count: two stalls, a success, two stalls is not "down".
{
  let n = 0;
  const api = url => { n += 1; return [1, 2, 5, 6].includes(n) ? stall() : apiUp(url); };
  const s = source({ api, bulk: bulkS900 });
  for (let i = 0; i < 4; i++) await s.load(119, 's', 900);
  eq(s.apiDown(), false, 'not down');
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
// The key never appears in an error.
{
  const s = source({ api: stall, bulk: () => http(500) });
  await s.load(119, 's', 900).catch(error => { eq(/KEY/.test(error.message), false, 'no key in the message'); });
}

console.log(`✅ ${checks} bill-source checks passed`);
