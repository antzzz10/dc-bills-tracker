// Checks for House and Senate pairs kept as one entry (scripts/lib/companions.js, and the
// card lines in src/lib/measureStatus.js). Run: node scripts/test-companions.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isWholeMeasure, isFinal, companionNumbers, pickLead, companionRecord, mergeCompanions,
  otherChamberActed, reorderNumbers,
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
const status = { billNumber: 'H.R. 1421', passageInfo: { stage: null }, latestAction: 'Referred.', latestActionDate: '2025-02-18', cosponsorsCount: 53 };
const record = companionRecord(status);
eq(record, { billNumber: 'H.R. 1421', stage: null, lastAction: 'Referred.', lastActionDate: '2025-02-18', cosponsors: 53 }, 'record');
eq(companionRecord({ ...status, cosponsorsCount: null }).cosponsors, null, 'an unknown count stays unknown');
eq(Object.keys(record).some(k => /check|date$/i.test(k) && k !== 'lastActionDate'), false, 'no per-run date, so an unchanged pair writes nothing');

const merge = (fresh, stored) => mergeCompanions({ numbers: ['H.R. 1421'], fresh, stored, rank: RANK });
eq(merge([record], []), [record], 'first record');
eq(merge([], [record]), [record], 'a failed lookup keeps the last record');
eq(merge([], []), [], 'nothing known');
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

// One entry per pair is one counted measure, at the entry's own stage.
const split = progressSplit([pair({ status: { stage: 'passed-senate' }, companions: [record] }), { id: 'x', billNumbers: ['H.R. 2'], status: { stage: 'passed-house' } }]);
eq([split.total, split.moving, split.movingWhere], [2, 2, 'mixed'], 'counted once; chambers differ');
const both = progressSplit([pair({ status: { stage: 'passed-senate', bothChambersPassed: true } })]);
eq(both.movingWhere, 'mixed', 'not said to await the House when a House version has passed');

// The data itself: the two pairs that used to be four entries.
const data = JSON.parse(readFileSync(new URL('../src/data/bills.json', import.meta.url), 'utf-8'));
const ids = new Set(data.bills.map(b => b.id));
eq([ids.has('s900'), ids.has('hr1421'), ids.has('hr954'), ids.has('s3710')], [true, false, true, false], 'one entry per pair');
eq(data.bills.find(b => b.id === 's900').billNumbers, ['S. 900', 'H.R. 1421'], 'flag bill pair');
eq(data.bills.find(b => b.id === 'hr954').billNumbers, ['H.R. 954', 'S. 3710'], 'SOAR pair');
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
