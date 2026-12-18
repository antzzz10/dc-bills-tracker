// Checks for the top banner's message (src/components/updateBannerMessage.js).
// Run: node scripts/test-update-banner.js
import assert from 'node:assert/strict';
import { getUpdateBannerMessage, failedHouseVote, calendarDaysSince, isCalendarDate } from '../src/components/updateBannerMessage.js';
import { checkFailedVoteClaim } from './lib/failed-vote-claim.js';

let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };

// Dates are relative to today, as local YYYY-MM-DD, because the rules are "in the last N days".
const daysAgo = n => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const bill = (number, status, extra = {}) => ({ id: number, billNumbers: [number], title: `Title of ${number}`, status, ...extra });
const banner = allBills => getUpdateBannerMessage({ passedBills: allBills.filter(b => b.passage), allBills });

// The real line: H.R. 11346, Roll no. 374, December 16, 2026 (Congress.gov).
const SUSPENSION = 'On motion to suspend the rules and pass the bill Failed by the Yeas and Nays: (2/3 required): 217 - 206 (Roll no. 374).';
const failed = (introducedAgo, votedAgo, lastAction = SUSPENSION) =>
  bill('H.R. 11346', { stage: null, introducedDate: daysAgo(introducedAgo), lastActionDate: daysAgo(votedAgo), lastAction });

// --- reading the last action ---
eq(failedHouseVote(failed(7, 1)), { date: daysAgo(1), twoThirds: true, yeas: 217, nays: 206, rollCall: 374 }, 'suspension vote');
eq(failedHouseVote(failed(7, 1, 'On motion to suspend the rules and pass the bill, as amended Failed by the Yeas and Nays: (2/3 required): 250 - 170 (Roll no. 12).')).yeas, 250, 'as amended');
eq(failedHouseVote(failed(7, 1, 'On passage Failed by the Yeas and Nays: 205 - 220 (Roll no. 88).')),
  { date: daysAgo(1), twoThirds: false, yeas: 205, nays: 220, rollCall: 88 }, 'ordinary passage vote');
eq(failedHouseVote(failed(7, 1, 'On passage Failed by recorded vote: 199 - 230 (Roll no. 5).')).nays, 230, 'recorded vote');
eq(failedHouseVote(failed(7, 1, 'On motion to suspend the rules and agree to the resolution, as amended Failed by the Yeas and Nays: (2/3 required): 240 - 180 (Roll no. 7).')).yeas, 240, 'resolution');
// Not the bill failing: a passed vote, an amendment, a procedural motion, a referral.
for (const text of [
  'On passage Passed by the Yeas and Nays: 217 - 213 (Roll no. 70).',
  'On motion to suspend the rules and pass the bill Agreed to by the Yeas and Nays: (2/3 required): 300 - 120 (Roll no. 9).',
  'On agreeing to the Norton amendment (A001) Failed by recorded vote: 190 - 230 (Roll no. 41).',
  'On motion to recommit Failed by the Yeas and Nays: 200 - 215 (Roll no. 42).',
  // A suspension motion about something other than this measure (Codex, 2026-12-17).
  'On motion to suspend the rules and pass the amendment Failed by recorded vote: 200 - 220 (Roll no. 12).',
  'On motion to suspend the rules and pass H.R. 2 Failed by the Yeas and Nays: (2/3 required): 250 - 170 (Roll no. 13).',
  'On motion to suspend the rules and pass the bill and agree to the amendment Failed by recorded vote: 200 - 220 (Roll no. 14).',
  // "Failed" over a tally that carried is a record to distrust.
  'On passage Failed by the Yeas and Nays: 300 - 100 (Roll no. 15).',
  'On motion to suspend the rules and pass the bill Failed by the Yeas and Nays: (2/3 required): 290 - 140 (Roll no. 16).',
  // Trailing text after the roll number is not the line we know.
  'On passage Failed by the Yeas and Nays: 205 - 220 (Roll no. 88). Motion to reconsider laid on the table.',
  'Referred to the House Committee on Oversight and Government Reform.',
  '',
]) eq(failedHouseVote(failed(7, 1, text)), null, `not a failed passage: ${text.slice(0, 40)}`);
eq(failedHouseVote(bill('H.R. 1', { lastAction: SUSPENSION })), null, 'no date, no claim');
eq(failedHouseVote(bill('H.R. 1', { lastAction: SUSPENSION, lastActionDate: 'December 16' })), null, 'malformed date, no claim');
// A date that does not exist is not quietly moved to one that does (Feb 30 -> Mar 2).
eq(failedHouseVote(bill('H.R. 1', { lastAction: SUSPENSION, lastActionDate: '2026-02-30' })), null, 'impossible date, no claim');
eq([isCalendarDate('2026-02-28'), isCalendarDate('2028-02-29'), isCalendarDate('2026-02-29'), isCalendarDate('2026-13-01'), isCalendarDate('2026-12-16T00:00'), isCalendarDate(undefined)],
  [true, true, false, false, false, false], 'real dates only');
// More votes than the House has members, or none, is a damaged record.
eq(failedHouseVote(failed(7, 1, 'On passage Failed by the Yeas and Nays: 500 - 500 (Roll no. 3).')), null, 'impossible tally');
eq(failedHouseVote(failed(7, 1, 'On passage Failed by the Yeas and Nays: 0 - 0 (Roll no. 3).')), null, 'empty tally');
eq(failedHouseVote(failed(7, 1, 'On passage Failed by the Yeas and Nays: 217 - 218 (Roll no. 3).')).nays, 218, 'full House');
// The action does not say which companion was voted on, so a two-number entry is skipped.
eq(failedHouseVote({ ...failed(7, 1), billNumbers: ['S. 10', 'H.R. 10'] }), null, 'companions: no guess');
eq(failedHouseVote({ ...failed(7, 1), billNumbers: [] }), null, 'no number, no claim');
// Exactly two-thirds carries (280 of 420); one short does not.
eq(failedHouseVote(failed(7, 1, SUSPENSION.replace('217 - 206', '280 - 140'))), null, 'exactly two-thirds carried');
eq(failedHouseVote(failed(7, 1, SUSPENSION.replace('217 - 206', '279 - 141'))).yeas, 279, 'one short of two-thirds');
eq(failedHouseVote(failed(7, 1, 'On passage Failed by the Yeas and Nays: 210 - 210 (Roll no. 3).')).yeas, 210, 'a tie fails');

// --- counting days ---
// Calendar days, not hours/24: at 12:15am on March 16, 2026 a March 8 vote is 8 days old,
// though the spring clock change makes it under 8 x 24 hours (Codex, 2026-12-17).
eq(calendarDaysSince('2026-03-08', new Date(2026, 2, 16, 0, 15)), 8, 'spring forward');
eq(calendarDaysSince('2026-03-08', new Date(2026, 2, 15, 23, 59)), 7, 'day 7, late evening');
eq(calendarDaysSince('2026-10-28', new Date(2026, 10, 4, 0, 5)), 7, 'fall back');
eq(calendarDaysSince('2026-12-16', new Date(2026, 11, 16, 0, 0)), 0, 'same day');
eq(calendarDaysSince('2026-12-17', new Date(2026, 11, 16, 23, 0)), -1, 'tomorrow');
eq(calendarDaysSince('2026-12-28', new Date(2027, 0, 3, 9, 0)), 6, 'across a year end');

// --- the banner ---
// The case that went wrong: introduced 6 days ago, failed yesterday. The vote is the news.
const voted = banner([failed(6, 1)]);
eq(voted.message, 'H.R. 11346 failed in the House (217-206, two-thirds needed).', 'failed vote outranks its own introduction');
eq(voted.icon, 'megaphone', 'icon');
eq(banner([failed(30, 2, 'On passage Failed by the Yeas and Nays: 205 - 220 (Roll no. 88).')]).message,
  'H.R. 11346 failed in the House (205-220).', 'no two-thirds note on an ordinary vote');
// A different bill introduced after the vote is newer news; one introduced before it is not.
const newer = bill('H.R. 9999', { stage: null, introducedDate: daysAgo(1), lastActionDate: daysAgo(1), lastAction: 'Referred to committee.' });
const older = bill('H.R. 8888', { stage: null, introducedDate: daysAgo(5), lastActionDate: daysAgo(5), lastAction: 'Referred to committee.' });
eq(banner([failed(10, 3), newer]).message, 'H.R. 9999 introduced: Title of H.R. 9999', 'a newer introduction wins');
eq(banner([failed(10, 3), older]).message, 'H.R. 11346 failed in the House (217-206, two-thirds needed).', 'an older introduction does not');
eq(banner([failed(10, 2), { ...newer, status: { ...newer.status, introducedDate: daysAgo(2) } }]).message,
  'H.R. 11346 failed in the House (217-206, two-thirds needed).', 'same day: the vote');
// The window: day 7 still shows, day 8 does not, a future date never does.
eq(banner([failed(30, 7)]).message, 'H.R. 11346 failed in the House (217-206, two-thirds needed).', 'day 7');
eq(banner([failed(30, 8)]), null, 'day 8: nothing to say');
eq(banner([failed(30, -1)]), null, 'future date ignored');
// A bill that later passed is told by the passage rule, not as a failure.
const passedLater = { ...failed(30, 1), status: { ...failed(30, 1).status, stage: 'passed-house' },
  passage: { house: { date: daysAgo(1), vote: { yeas: 220, nays: 205 } } } };
eq(banner([passedLater]).message, 'H.R. 11346 passed the House (220-205). Now headed to the Senate.', 'a stage overrules');
// Another bill's passage on the same day or later is the bigger news; an older one is not.
const passedBill = ago => bill('H.R. 7777', { stage: 'passed-house', introducedDate: daysAgo(90), lastActionDate: daysAgo(ago), lastAction: 'Received in the Senate.' },
  { passage: { house: { date: daysAgo(ago), vote: { yeas: 220, nays: 205 } } } });
eq(banner([failed(30, 6), passedBill(0)]).message, 'H.R. 7777 passed the House (220-205). Now headed to the Senate.', 'a newer passage wins');
eq(banner([failed(30, 2), passedBill(2)]).message, 'H.R. 7777 passed the House (220-205). Now headed to the Senate.', 'same day: the passage');
eq(banner([failed(30, 1), passedBill(20)]).message, 'H.R. 11346 failed in the House (217-206, two-thirds needed).', 'an older passage does not');
// When the failed-vote rule steps aside, the rules that were already there decide, in the
// order they always had (introductions before passages). This change leaves that alone.
eq(banner([older, failed(30, 2), passedBill(1)]).message, 'H.R. 8888 introduced: Title of H.R. 8888', 'newer passage: the existing rules decide');
eq(banner([older, passedBill(1)]).message, 'H.R. 8888 introduced: Title of H.R. 8888', 'existing order unchanged, no failed vote');
eq(banner([newer, failed(30, 3), passedBill(5)]).message, 'H.R. 9999 introduced: Title of H.R. 9999', 'newer introduction wins');
eq(banner([older, failed(30, 2), passedBill(4)]).message, 'H.R. 11346 failed in the House (217-206, two-thirds needed).', 'intro 5, passed 4, failed 2: the failed vote');
// A passage stored with a date in the future also silences this rule.
eq(banner([failed(30, 1), passedBill(-2)]).message.includes('failed in the House'), false, 'future-dated passage: not this rule');
// Two failed votes: the later one.
const second = { ...failed(30, 1, 'On passage Failed by the Yeas and Nays: 205 - 220 (Roll no. 88).'), id: 'x', billNumbers: ['H.R. 4444'] };
eq(banner([failed(30, 3), second]).message, 'H.R. 4444 failed in the House (205-220).', 'latest failed vote');
// A two-number entry says nothing rather than guess; its introduction rule still applies.
eq(banner([{ ...failed(30, 1), billNumbers: ['S. 10', 'H.R. 10'] }]), null, 'companions: silent');
// Unchanged behaviour with no failed vote in the data.
eq(banner([older]).message, 'H.R. 8888 introduced: Title of H.R. 8888', 'introduction as before');
eq(banner([]), null, 'empty');

// --- the deploy check, which shares no code with the banner ---
const label = ago => { const d = new Date(); d.setDate(d.getDate() - ago); return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }); };
const GOOD = 'H.R. 11346 failed in the House (217-206, two-thirds needed).';
const claim = (message, bills, dateLabel = label(1)) => checkFailedVoteClaim(message, dateLabel, bills);
eq(claim(GOOD, [failed(6, 1)]), [], 'supported claim');
eq(claim('H.R. 9999 introduced: Title', [failed(6, 1)]), null, 'not a failed-vote sentence');
// What the banner says and what the checker accepts agree on the real case.
eq(claim(voted.message, [failed(6, 1)], voted.date), [], 'banner output passes the check');
const bad = (message, bills, dateLabel) => claim(message, bills, dateLabel).length > 0;
eq(bad('H.R. 11346 failed in the House (217-207, two-thirds needed).', [failed(6, 1)]), true, 'wrong tally');
eq(bad('H.R. 11346 failed in the House (217-206).', [failed(6, 1)]), true, 'two-thirds dropped');
eq(bad('H.R. 5 failed in the House (217-206, two-thirds needed).', [failed(6, 1)]), true, 'unknown bill');
eq(bad(GOOD, [failed(6, 1)], label(2)), true, 'wrong date on the banner');
eq(bad(GOOD, [failed(30, 8)], label(8)), true, 'stale vote');
eq(bad(GOOD, [{ ...failed(6, 1), status: { ...failed(6, 1).status, stage: 'passed-senate' } }]), true, 'bill has a stage');
eq(bad(GOOD, [{ ...failed(6, 1), billNumbers: ['H.R. 11346', 'S. 10'] }]), true, 'companion entry');
eq(bad(GOOD, [{ ...failed(6, 1), status: { ...failed(6, 1).status, lastActionDate: '2026-02-30' } }]), true, 'impossible date');
eq(bad('H.R. 11346 failed in the House (300-100).', [failed(6, 1, 'On passage Failed by the Yeas and Nays: 300 - 100 (Roll no. 15).')]), true, 'a tally that carried');
eq(bad('H.R. 11346 failed in the House (500-500).', [failed(6, 1, 'On passage Failed by the Yeas and Nays: 500 - 500 (Roll no. 15).')]), true, 'impossible tally');
for (const text of [
  'On motion to suspend the rules and pass the amendment Failed by the Yeas and Nays: (2/3 required): 217 - 206 (Roll no. 374).',
  'On motion to recommit Failed by the Yeas and Nays: (2/3 required): 217 - 206 (Roll no. 374).',
  'On motion to suspend the rules and pass the bill Agreed to by the Yeas and Nays: (2/3 required): 217 - 206 (Roll no. 374).',
  `${SUSPENSION} Motion to reconsider laid on the table.`,
  'On motion to suspend the rules and pass the bill Failed by the Yeas and Nays: (2/3 required): 1217 - 206 (Roll no. 374).',
  'Referred to the House Committee on Oversight and Government Reform.',
]) eq(bad(GOOD, [failed(6, 1, text)]), true, `action does not support it: ${text.slice(0, 44)}`);
// One measure stored as several entries: supported if any one entry supports it in full.
eq(claim(GOOD, [{ ...failed(6, 1), id: 'a', status: { ...failed(6, 1).status, lastAction: 'Referred to committee.' } }, { ...failed(6, 1), id: 'b' }]), [], 'second entry supports it');
// A Senate-numbered measure can be voted on in the House.
eq(claim('S. 10 failed in the House (205-220).', [{ ...failed(6, 1, 'On passage Failed by the Yeas and Nays: 205 - 220 (Roll no. 88).'), billNumbers: ['S. 10'] }]), [], 'Senate measure, House vote');

console.log(`✅ update banner: ${checks} checks passed`);
