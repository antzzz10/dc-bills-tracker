// Checks for House and Senate pairs kept as one entry (scripts/lib/companions.js, and the
// card lines in src/lib/measureStatus.js). Run: node scripts/test-companions.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isWholeMeasure, isFinal, companionNumbers, pickLead, companionRecord, mergeCompanions,
  otherChamberActed, reorderNumbers, readActions, isComplete, demotedLeadRecord, switchedEntryFields, eligibleLeads,
} from './lib/companions.js';
import { pairStatusLines } from '../src/lib/measureStatus.js';
import { progressSplit } from '../src/lib/progressSplit.js';

let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };

// The monitor's ranks: a bill in one chamber has not got further than a bill in the other.
const RANK = { 'passed-house': 1, 'passed-senate': 1, 'agreed-house': 1, 'agreed-senate': 1, 'passed-both': 2, 'agreed-both': 2, enacted: 3, 'sent-to-states': 3 };
const pair = (extra = {}) => ({ id: 's900', billNumbers: ['S. 900', 'H.R. 1421'], status: {}, ...extra });

// Which numbers are bills with a status of their own.
for (const n of ['H.R. 1421', 'S. 900', 'H.J.Res. 142', 'S.J.Res.102', 'H.Con.Res. 14', 'S.Con.Res. 7', 'H.Res. 5', 'S.Res. 9']) eq(isWholeMeasure(n), true, n);
for (const n of ['S.Amdt. 2195', 'H.Amdt. 3', 'TBD', '', 'S. 900a', 'P.L. 119-75']) eq(isWholeMeasure(n), false, n);

// Which other numbers get their own lookup.
eq(companionNumbers(pair()), ['H.R. 1421'], 'a pair');
eq(companionNumbers({ billNumbers: ['H.R. 5242'] }), [], 'a single bill');
eq(companionNumbers({ billNumbers: ['H.Con.Res. 14', 'S.Amdt. 2195'], status: {} }), [], 'an amendment is a provision, not a companion');
eq(companionNumbers(pair({ manualOverride: true })), [], 'hand-locked');
eq(companionNumbers(pair({ outcome: { summary: 'x' } })), [], 'verified outcome');
eq(companionNumbers(pair({ type: 'rider' })), [], 'rider');
eq(companionNumbers(pair({ billNumbers: ['S. 900', 'H.R. 1421', 'h.r.1421', 'S. 900'] })), ['H.R. 1421'], 'repeats dropped');
eq(companionNumbers({}), [], 'no numbers');

// Bundled completely once final: no separate lookups.
eq(isFinal(pair({ status: { stage: 'enacted' } })), true, 'law is final');
eq(isFinal(pair({ status: { stage: 'sent-to-states' } })), true, 'sent to the states is final');
eq(isFinal(pair({ status: { stage: 'passed-both' } })), false, 'passed both is not yet final');
eq(companionNumbers(pair({ status: { stage: 'enacted' } })), [], 'no lookups after it is law');
eq(companionNumbers(pair({ status: { stage: 'passed-senate' } })), ['H.R. 1421'], 'still looked up after one chamber');

// Which number leads.
const lead = (leadStage, storedStage, others) => pickLead({ rank: RANK, lead: { number: 'S. 900', stage: leadStage }, storedStage, others });
eq(lead('passed-senate', null, [{ number: 'H.R. 1421', stage: null }]), 'S. 900', 'the 2026-12-03 case: the lead moved, the companion did not');
eq(lead(null, null, [{ number: 'H.R. 1421', stage: 'passed-house' }]), 'H.R. 1421', 'a companion that moves first takes the lead');
eq(lead('passed-senate', 'passed-senate', [{ number: 'H.R. 1421', stage: 'passed-house' }]), 'S. 900', 'a tie stays with the lead');
eq(lead('passed-senate', 'passed-senate', [{ number: 'H.R. 1421', stage: 'enacted' }]), 'H.R. 1421', 'the version that became law leads');
eq(lead(undefined, 'passed-senate', [{ number: 'H.R. 1421', stage: 'passed-house' }]), 'S. 900', 'a failed lead lookup keeps its stored stage');
eq(lead(undefined, null, [{ number: 'H.R. 1421', stage: 'passed-house' }]), 'H.R. 1421', 'a failed lead lookup does not hide a companion that moved');
eq(lead(null, 'passed-senate', [{ number: 'H.R. 1421', stage: 'passed-house' }]), 'S. 900', 'a short action list does not demote the lead');
eq(lead(null, null, []), 'S. 900', 'no companion read');
eq(lead(null, null, [{ number: 'H.R. 1421', stage: 'nonsense' }]), 'S. 900', 'an unknown stage ranks nothing');
eq(reorderNumbers(['S. 900', 'H.R. 1421'], 'h.r.1421'), ['H.R. 1421', 'S. 900'], 'reorder');
eq(reorderNumbers(['S. 900', 'H.R. 1421'], 'S. 900'), ['S. 900', 'H.R. 1421'], 'already first');
eq(reorderNumbers(['S. 900', 'H.R. 1421'], 'H.R. 7'), ['S. 900', 'H.R. 1421'], 'a number the entry does not list changes nothing');

// What is stored about the companion.
const status = { billNumber: 'H.R. 1421', passageInfo: { stage: null }, latestAction: 'Referred.', latestActionDate: '2025-02-18', cosponsorsCount: 53, missingParts: [] };
const record = companionRecord(status);
eq(record, { billNumber: 'H.R. 1421', stage: null, lastAction: 'Referred.', lastActionDate: '2025-02-18', cosponsors: 53 }, 'record');
eq(companionRecord({ ...status, cosponsorsCount: null }).cosponsors, null, 'an unknown count stays unknown');
eq(Object.keys(record).some(k => /check|date$/i.test(k) && k !== 'lastActionDate'), false, 'no per-run date, so an unchanged pair writes nothing');

// A lookup whose actions did not arrive knows nothing about the stage.
const noActions = { ...status, passageInfo: { stage: null }, missingParts: ['actions (HTTP 503)'] };
eq(readActions(status), true, 'actions read');
eq(readActions(noActions), false, 'actions missing');
eq(readActions({ ...status, missingParts: ['cosponsors (no count in the bill record)'] }), true, 'a missing count is not missing actions');
eq(companionRecord(noActions), null, 'no record from a lookup without actions');
eq(isComplete(status), true, 'complete');
eq(isComplete(noActions), false, 'incomplete');
eq(isComplete({ ...status, missingParts: ['roll-call vote'] }), false, 'a missing vote is incomplete too');
eq(isComplete(null), false, 'no lookup');

// Which companions may be considered for the lead.
const reading = (stage, missingParts = []) => ({ billNumber: 'S. 2', passageInfo: { stage }, missingParts });
eq(eligibleLeads([reading('passed-senate')], [], RANK), [{ number: 'S. 2', stage: 'passed-senate' }], 'a full reading');
eq(eligibleLeads([reading('passed-both', ['roll-call vote'])], [], RANK), [], 'a reading missing a part cannot lead');
eq(eligibleLeads([reading('passed-senate')], [{ billNumber: 'S. 2', stage: 'passed-both' }], RANK), [], 'a reading that shows less than is stored cannot lead');
eq(eligibleLeads([reading('passed-both')], [{ billNumber: 's.2', stage: 'passed-both' }], RANK).length, 1, 'one that confirms the stored stage can');
eq(eligibleLeads([reading('enacted')], [{ billNumber: 'S. 2', stage: 'passed-both' }], RANK).length, 1, 'and one that is further');
eq(eligibleLeads([], [{ billNumber: 'S. 2', stage: 'passed-both' }], RANK), [], 'nothing read');
eq(eligibleLeads([reading(null)], null, RANK), [{ number: 'S. 2', stage: null }], 'no stored records');

// A lead being overtaken keeps the furthest stage the entry recorded for it.
const storedLead = { stage: 'passed-house', lastAction: 'Received in the Senate.', lastActionDate: '2026-03-01', cosponsors: 12, hasFloorVote: true };
const short = { billNumber: 'H.R. 2056', passageInfo: { stage: null }, latestAction: 'Received in the Senate.', latestActionDate: '2026-03-01', cosponsorsCount: 13, missingParts: [] };
eq(demotedLeadRecord({ number: 'H.R. 2056', stored: storedLead, status: short, rank: RANK }),
  { billNumber: 'H.R. 2056', stage: 'passed-house', lastAction: 'Received in the Senate.', lastActionDate: '2026-03-01', cosponsors: 13 },
  'a short action list this run does not erase a stored passage');
eq(demotedLeadRecord({ number: 'H.R. 2056', stored: storedLead, status: null, rank: RANK }).stage, 'passed-house', 'nor does a failed lookup');
eq(demotedLeadRecord({ number: 'H.R. 2056', stored: storedLead, status: { ...short, missingParts: ['actions (timeout)'], passageInfo: { stage: 'passed-both' } }, rank: RANK }).stage, 'passed-house', 'a stage read without actions is not used');
eq(demotedLeadRecord({ number: 'H.R. 2056', stored: {}, status: { ...short, passageInfo: { stage: 'passed-house' } }, rank: RANK }).stage, 'passed-house', 'a fresh stage is used when it is further');
eq(demotedLeadRecord({ number: 'H.R. 2056', stored: {}, status: null, rank: RANK }),
  { billNumber: 'H.R. 2056', stage: null, lastAction: null, lastActionDate: null, cosponsors: null }, 'nothing known');

// On a switch the entry keeps nothing that described the old lead: not its stage, dates,
// counts, flags, the both-chambers flag or its recorded votes.
const before = { id: 'hr2056-s1522', billNumbers: ['H.R. 2056', 'S. 1522'], title: 'T', sponsors: ['A', 'B'],
  status: { ...storedLead, bothChambersPassed: true, introducedDate: '2025-03-11', committees: ['Judiciary'] },
  passage: { house: { date: '2025-06-12', vote: { yeas: 224, nays: 194 } } } };
eq(switchedEntryFields(before, 'S. 1522'), { billNumbers: ['S. 1522', 'H.R. 2056'], status: {}, passage: {} }, 'switch');
eq(switchedEntryFields(before, 'H.R. 2056').billNumbers, ['H.R. 2056', 'S. 1522'], 'no switch leaves the order');
eq(before.passage.house.vote.yeas, 224, 'the entry itself is not changed by asking');

const merge = (fresh, stored) => mergeCompanions({ numbers: ['H.R. 1421'], fresh, stored, rank: RANK });
eq(merge([record], []), [record], 'first record');
eq(merge([], [record]), [record], 'a failed lookup keeps the last record');
eq(merge([], []), [], 'nothing known');
eq(merge([companionRecord(noActions)].filter(Boolean), [{ ...record, stage: 'passed-house' }])[0].stage, 'passed-house', 'a lookup without actions keeps the stored record');
eq(merge([{ ...record, stage: null }], [{ ...record, stage: 'passed-house' }])[0].stage, 'passed-house', 'a stage never moves backwards');
eq(merge([{ ...record, stage: 'passed-house' }], [record])[0].stage, 'passed-house', 'and does move forwards');
eq(mergeCompanions({ numbers: ['S. 900'], fresh: [], stored: [record], rank: RANK }), [], 'a record for a number no longer a companion is dropped');
eq(JSON.stringify(merge([record], [record])), JSON.stringify([record]), 'unchanged data serializes the same');

// Each chamber has passed a version.
eq(otherChamberActed('passed-senate', [{ stage: 'passed-house' }]), true, 'Senate bill and House bill each passed');
eq(otherChamberActed('passed-house', [{ stage: 'passed-senate' }]), true, 'the other way round');
eq(otherChamberActed('passed-senate', [{ stage: null }]), false, 'only one chamber');
eq(otherChamberActed('passed-senate', [{ stage: 'passed-senate' }]), false, 'same chamber');
eq(otherChamberActed(null, [{ stage: 'passed-house' }]), false, 'the lead has not passed');
eq(otherChamberActed('passed-senate'), false, 'no companions');

// The card says which bill did what.
eq(pairStatusLines(pair({ status: { stage: 'passed-senate' }, companions: [record] })), [
  { billNumber: 'S. 900', text: 'Passed Senate' },
  { billNumber: 'H.R. 1421', text: 'Has not passed either chamber' },
], 'card lines');
eq(pairStatusLines(pair()), [], 'no lines without a companion record');
eq(pairStatusLines({ billNumbers: ['H.R. 5242'], status: {} }), [], 'no lines for a single bill');
eq(pairStatusLines(pair({ companions: 'x' })), [], 'a malformed field shows nothing');
eq(pairStatusLines(pair({ companions: [null, {}] })), [], 'empty records show nothing');
eq(pairStatusLines({ billNumbers: ['H.Con.Res. 9', 'S.Con.Res. 4'], status: {}, companions: [{ billNumber: 'S.Con.Res. 4', stage: null }] }).map(l => l.text),
  ['Has not been agreed to in either chamber', 'Has not been agreed to in either chamber'], 'a concurrent resolution is agreed to, not passed');
eq(pairStatusLines({ billNumbers: ['H.J.Res. 192', 'S.J.Res. 195'], status: {}, companions: [{ billNumber: 'S.J.Res. 195', stage: 'passed-senate' }] }).map(l => l.text),
  ['Has not passed either chamber', 'Passed Senate'], 'a joint resolution passes');

// One entry per pair is one counted measure, at the entry's own stage.
const split = progressSplit([pair({ status: { stage: 'passed-senate' }, companions: [record] }), { id: 'x', billNumbers: ['H.R. 2'], status: { stage: 'passed-house' } }]);
eq([split.total, split.moving, split.movingWhere], [2, 2, 'mixed'], 'counted once; chambers differ');
const both = progressSplit([pair({ status: { stage: 'passed-senate', bothChambersPassed: true } })]);
eq(both.movingWhere, 'mixed', 'not said to await the House when a House version has passed');

// The data itself: the two pairs that used to be four entries.
const data = JSON.parse(readFileSync(new URL('../src/data/bills.json', import.meta.url), 'utf-8'));
const ids = new Set(data.bills.map(b => b.id));
eq([ids.has('s900'), ids.has('hr1421'), ids.has('hr954'), ids.has('s3710')], [true, false, true, false], 'one entry per pair');
// In either order: the monitor moves whichever version has got furthest to the front.
const sorted = id => [...data.bills.find(b => b.id === id).billNumbers].sort();
eq(sorted('s900'), ['H.R. 1421', 'S. 900'], 'flag bill pair');
eq(sorted('hr954'), ['H.R. 954', 'S. 3710'], 'SOAR pair');
// No whole-measure number sits on two entries with different first numbers.
const owner = new Map();
for (const entry of [...data.bills, ...data.supportBills, ...(data.routineBills || []), ...(data.statehoodBarriers || [])]) {
  if (entry.type === 'rider' || entry.billNumbers.some(n => /AMDT\./i.test(n.replace(/\s+/g, '')))) continue;
  const first = entry.billNumbers[0].replace(/\s+/g, '').toUpperCase();
  for (const n of entry.billNumbers) {
    const key = `${entry.congress}:${n.replace(/\s+/g, '').toUpperCase()}`;
    assert.ok(!owner.has(key) || owner.get(key) === first, `${n} is listed by two separate entries`);
    owner.set(key, first);
  }
}
checks += 1;

console.log(`✅ ${checks} companion checks passed`);
