// House and Senate versions of one measure, kept as one entry.
//
// Rule (Andria, 2026-12-06): "pairs stay bundled for display purposes (because that's how
// a user will track the issue) but not for lookup purposes. They only get comprehensively
// bundled after passage when in theory they won't change anymore."
//
// So an entry that lists two bill numbers is one card and one counted measure, and the
// monitor looks up each number on its own. The entry's status belongs to its first
// number, the lead. The lead is whichever version has got furthest: if the other version
// overtakes it, the monitor moves that number to the front and the entry's status becomes
// that bill's. What the other number is doing is kept beside it in `companions`, so the
// card can say which bill did what. Once the measure is final (law, or sent to the
// states), the pair is looked up as one again and `companions` is dropped.
//
// Before this, a companion had its own second entry so that it would be looked up. The
// two entries were still one measure for counting, so when S. 900 passed the Senate on
// 2026-12-03 and H.R. 1421 had not moved, the entries disagreed and the claims check
// stopped every daily update for three days.
//
// Pure functions: scripts/test-companions.js.

import { isProvision } from '../../src/lib/measureStatus.js';

const squash = number => String(number).replace(/\s+/g, '').toUpperCase();

// A whole bill or resolution, never an amendment: S.Amdt. 2195 is a provision of the
// measure listed beside it, with no status of its own to look up.
const WHOLE_MEASURE = /^(H\.R\.|S\.|H\.J\.RES\.|S\.J\.RES\.|H\.CON\.RES\.|S\.CON\.RES\.|H\.RES\.|S\.RES\.)\d+$/;
export const isWholeMeasure = number => WHOLE_MEASURE.test(squash(number));

// Nothing further can happen to the measure in Congress.
const FINAL_STAGES = new Set(['enacted', 'sent-to-states']);
export const isFinal = entry => FINAL_STAGES.has(entry?.status?.stage);

/**
 * The other numbers on an entry that get their own lookup: none for a single-number
 * entry, a provision, a hand-locked entry or one with a verified outcome (the monitor
 * does not write to those), or a measure that is final.
 */
export function companionNumbers(entry) {
  const numbers = entry?.billNumbers || [];
  if (numbers.length < 2 || !isWholeMeasure(numbers[0])) return [];
  if (entry.manualOverride || entry.outcome || isProvision(entry) || isFinal(entry)) return [];
  const lead = squash(numbers[0]);
  const seen = new Set([lead]);
  return numbers.slice(1).filter(n => {
    const key = squash(n);
    if (!isWholeMeasure(n) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Which number leads the entry after this run's lookups.
 *   rank          stage → number (the monitor's STAGE_RANK; a missing stage ranks 0)
 *   lead          { number, stage } as read this run; stage undefined when its lookup failed
 *   storedStage   the stage the entry already records, which the lead is never ranked below
 *   others        [{ number, stage }] for the companions whose lookups succeeded
 * A companion takes over only when it is strictly further along than the lead has ever
 * been recorded. Ties stay with the lead: a House bill that passed the House is not
 * overtaken by its Senate version passing the Senate.
 */
export function pickLead({ rank, lead, storedStage, others }) {
  const rankOf = stage => rank[stage] || 0;
  let best = { number: lead.number, rank: Math.max(rankOf(lead.stage), rankOf(storedStage)) };
  for (const other of others) {
    if (rankOf(other.stage) > best.rank) best = { number: other.number, rank: rankOf(other.stage) };
  }
  return best.number;
}

/** What is kept about a companion: enough for the card to say what that bill has done. */
// No per-record check date: bills.json is committed on every run, and re-dating every
// pair daily would bury real changes. The file's own lastChecked says when the sweep ran.
export function companionRecord(status) {
  return {
    billNumber: status.billNumber,
    stage: status.passageInfo?.stage || null,
    lastAction: status.latestAction || null,
    lastActionDate: status.latestActionDate || null,
    cosponsors: Number.isInteger(status.cosponsorsCount) ? status.cosponsorsCount : null,
  };
}

/**
 * The `companions` list to store: this run's records, in the entry's own order, with the
 * last stored record kept for a number whose lookup failed. A companion's stage never
 * moves backwards, for the monitor's own reason: an action list that arrives short would
 * otherwise erase a real passage.
 */
export function mergeCompanions({ numbers, fresh, stored = [], rank }) {
  const rankOf = stage => rank[stage] || 0;
  const byNumber = list => new Map((list || []).filter(r => r && r.billNumber).map(r => [squash(r.billNumber), r]));
  const now = byNumber(fresh);
  const before = byNumber(stored);
  return numbers.map(number => {
    const key = squash(number);
    const next = now.get(key);
    const prev = before.get(key);
    if (!next) return prev || null;
    if (prev && rankOf(prev.stage) > rankOf(next.stage)) return { ...next, stage: prev.stage };
    return next;
  }).filter(Boolean);
}

const PASSED_HOUSE = new Set(['passed-house', 'agreed-house']);
const PASSED_SENATE = new Set(['passed-senate', 'agreed-senate']);

/**
 * True when the lead has passed one chamber and a companion has passed the other. Each
 * chamber has then passed a version, though not the same bill, so the entry may not be
 * described as waiting on the other chamber (status.bothChambersPassed).
 */
export function otherChamberActed(leadStage, companions = []) {
  const stages = companions.map(c => c.stage);
  if (PASSED_HOUSE.has(leadStage)) return stages.some(s => PASSED_SENATE.has(s));
  if (PASSED_SENATE.has(leadStage)) return stages.some(s => PASSED_HOUSE.has(s));
  return false;
}

/** The entry's numbers with `leadNumber` moved to the front; the rest keep their order. */
export function reorderNumbers(numbers, leadNumber) {
  const key = squash(leadNumber);
  const lead = numbers.find(n => squash(n) === key);
  if (!lead) return numbers;
  return [lead, ...numbers.filter(n => squash(n) !== key)];
}
