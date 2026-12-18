#!/usr/bin/env node

/**
 * Published-claims check — asserts the *sentences* the site shows, not the shape of the
 * data behind them.
 *
 * Why this exists as a separate gate from lint-bills.js: every wrong thing this site has
 * published came from well-formed data. `highlight: "floor-vote"` was a valid string on a
 * real bill; the banner turned it into "3 bills scheduled for floor vote" about one that
 * had been law since February. A vote of 211-215 was two valid integers; the page turned
 * it into "passed the House". Schema validation cannot see any of that. The only way to
 * catch a claim is to render it and check it.
 *
 * So this imports the same pure modules the components render from — no duplicated logic,
 * no DOM — and asserts each claim against bills.json. Offline, no API key. Runs beside
 * lint-bills.js in CI, before anything is committed or deployed.
 */

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { CURRENT_CONGRESS } from './config.js';

import { getUpdateBannerMessage, introductionDate } from '../src/components/updateBannerMessage.js';
import { checkFailedVoteClaim } from './lib/failed-vote-claim.js';
import {
  getPageSummaryFacts,
  headlineNoun,
  splitSentences,
} from '../src/components/pageSummaryFacts.js';
import { listHeading, progressSplit } from '../src/lib/progressSplit.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(__dirname, '../src/data/bills.json'), 'utf-8'));

const failures = [];
const claims = [];
const fail = (claim, why) => failures.push(`${claim}\n     → ${why}`);

// Archived entries (final, with an official outcome) are outside every published count.
// Written here independently of src/lib/measureStatus.js, so a bug there can't pass its
// own check.
const isArchivedHere = item => item.outcome?.archived === true;
const reviewed = list => (data[list] || []).filter(item => !item.provisional && !isArchivedHere(item));
const archivedEntries = ['bills', 'riders', 'routineBills', 'statehoodBarriers']
  .flatMap(list => (data[list] || []).filter(item => !item.provisional && isArchivedHere(item)));
// Cleared at least one chamber, per stage. Independent of the module's list.
const ADVANCED_HERE = ['passed-house', 'passed-senate', 'passed-both', 'enacted',
  'agreed-house', 'agreed-senate', 'agreed-both', 'sent-to-states'];
const hasAdvanced = item => ADVANCED_HERE.includes(item.status?.stage);
const bills = reviewed('bills');
const riders = reviewed('riders');
const routineBills = reviewed('routineBills');
const statehoodBarriers = reviewed('statehoodBarriers');
const opposeById = new Map(
  [...bills, ...riders, ...routineBills].map(b => [(b.billNumbers || [])[0], b])
);

// Counting units, implemented here independently of src/lib/measureCounts.js so a bug
// there can't pass its own check. One per official measure (entries sharing any bill
// number, spacing ignored, are one measure); one per budget rider. Counting entries said
// "14 ... 4 are now law" when the truth was 12 and 2.
function independentCount(items) {
  const parent = new Map();
  const find = x => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  const union = (a, b) => parent.set(find(a), find(b));
  for (const item of items) {
    const keys = item.type === 'rider'
      ? [`rider:${item.id}`]
      : (item.billNumbers?.length ? item.billNumbers : [item.id]).map(n => String(n).replace(/\s+/g, '').toUpperCase());
    keys.forEach(k => { if (!parent.has(k)) parent.set(k, k); });
    keys.slice(1).forEach(k => union(k, keys[0]));
  }
  return new Set(items.map(item => find(item.type === 'rider'
    ? `rider:${item.id}`
    : String((item.billNumbers?.length ? item.billNumbers : [item.id])[0]).replace(/\s+/g, '').toUpperCase()))).size;
}

// The three groups under the headline, worked out here apart from src/lib/progressSplit.js
// (same union-find as independentCount). Each official measure lands in one group, by the
// furthest stage any of its entries records. `where` names a chamber only when every
// measure that cleared one is a bill or joint resolution sitting at the plain
// passed-house (or passed-senate) stage with no record of the other chamber passing it.
const ADVANCED = ['passed-house', 'passed-senate', 'passed-both', 'enacted', 'agreed-house', 'agreed-senate', 'agreed-both', 'sent-to-states'];
function independentSplit(items) {
  const keyOf = n => String(n).replace(/\s+/g, '').toUpperCase();
  const keysOf = item => item.type === 'rider'
    ? [`rider:${item.id}`]
    : (item.billNumbers?.length ? item.billNumbers : [item.id]).map(keyOf);
  const parent = new Map();
  const find = x => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  for (const item of items) {
    const keys = keysOf(item);
    keys.forEach(k => { if (!parent.has(k)) parent.set(k, k); });
    keys.slice(1).forEach(k => parent.set(find(k), find(keys[0])));
  }
  const measures = new Map();
  for (const item of items) {
    const root = find(keysOf(item)[0]);
    if (!measures.has(root)) measures.set(root, []);
    measures.get(root).push(item);
  }
  const out = { law: 0, moving: 0, notPassed: 0, where: null, conflicts: [] };
  const movingOk = { house: true, senate: true };
  for (const entries of measures.values()) {
    const stages = [...new Set(entries.map(e => e.status?.stage || ''))];
    if (stages.length > 1) out.conflicts.push(`${entries[0].billNumbers?.[0] || entries[0].id}: ${stages.map(st => st || 'none').join(' / ')}`);
    if (stages.includes('enacted')) { out.law += 1; continue; }
    if (!stages.some(st => ADVANCED.includes(st))) { out.notPassed += 1; continue; }
    out.moving += 1;
    const number = keyOf(entries[0].billNumbers?.[0] || '');
    const needsBoth = /^(H\.R\.|S\.|H\.J\.RES\.|S\.J\.RES\.)\d/.test(number);
    const flagged = entries.some(e => e.status?.bothChambersPassed);
    const only = stage => needsBoth && !flagged && stages.length === 1 && stages[0] === stage;
    if (!only('passed-house')) movingOk.house = false;
    if (!only('passed-senate')) movingOk.senate = false;
  }
  if (out.moving > 0) out.where = movingOk.house ? 'house' : movingOk.senate ? 'senate' : 'mixed';
  return out;
}

const is1 = n => n === 1;
const expectedMovingPhrase = ({ moving, where }) =>
  where === 'house' ? `passed the House and ${is1(moving) ? 'awaits' : 'await'} the Senate`
    : where === 'senate' ? `passed the Senate and ${is1(moving) ? 'awaits' : 'await'} the House`
      : `cleared at least one chamber and ${is1(moving) ? 'is' : 'are'} not law`;

/** The summary's sentences, written out again from the independent counts. */
function expectedSentences(x, lawKinds) {
  return [
    x.law > 0 && `${x.law} ${is1(x.law) ? 'is' : 'are'} law${lawKinds}.`,
    x.moving > 0 && `${x.moving} ${expectedMovingPhrase(x)}.`,
    x.notPassed > 0 && `${x.notPassed} ${is1(x.notPassed) ? 'has' : 'have'} not passed either chamber.`,
  ].filter(Boolean);
}

/** The list heading's bracket, written out again from the independent counts. */
function expectedShort(x) {
  return [
    x.law > 0 && `${x.law} law`,
    x.moving > 0 && `${x.moving} ${x.where === 'house' ? 'passed the House' : x.where === 'senate' ? 'passed the Senate' : 'cleared a chamber, not law'}`,
    x.notPassed > 0 && `${x.notPassed} not passed either chamber`,
  ].filter(Boolean);
}

/** "1 bill, 1 resolution and 2 budget riders" for the enacted measures, counted here. */
function describeKindsIndependently(items) {
  const law = items.filter(b => b.status?.stage === 'enacted');
  const riders = law.filter(b => b.type === 'rider').length;
  const resolutions = independentCount(law.filter(b => b.type !== 'rider' && /RES\./i.test((b.billNumbers || [])[0] || '')));
  const billCount = independentCount(law) - riders - resolutions;
  const parts = [
    billCount && `${billCount} ${is1(billCount) ? 'bill' : 'bills'}`,
    resolutions && `${resolutions} ${is1(resolutions) ? 'resolution' : 'resolutions'}`,
    riders && `${riders} ${is1(riders) ? 'budget rider' : 'budget riders'}`,
  ].filter(Boolean);
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

// ---------------------------------------------------------------------------
// 1. The top banner
// ---------------------------------------------------------------------------
const passedBills = bills.filter(hasAdvanced);
const banner = getUpdateBannerMessage({
  passedBills,
  upcomingFloorVotes: bills.filter(b => b.highlight === 'floor-vote'),
  allBills: data.bills || [],
});

if (banner) {
  claims.push(`banner: "${banner.message}"`);
  const message = banner.message;

  // "N bills scheduled for floor vote: ..." — none of the named bills may have advanced.
  const floorMatch = message.match(/scheduled for floor vote:\s*(.+)$/);
  if (floorMatch) {
    for (const number of floorMatch[1].split(',').map(s => s.trim())) {
      const bill = opposeById.get(number);
      if (!bill) {
        fail(message, `names ${number}, which is not an oppose-side bill`);
      } else if (bill.status?.stage) {
        fail(message, `${number} has stage "${bill.status.stage}" — it cannot be awaiting a floor vote`);
      }
    }
  }

  // "H.R. X passed the House (Y-Z)" — the bill must actually hold that stage and tally,
  // and a passing vote cannot be a losing one.
  const passMatch = message.match(/^(\S+)\s+passed the (House|Senate)\s+\((\d+)-(\d+)\)/);
  if (passMatch) {
    const [, number, chamber, yeasRaw, naysRaw] = passMatch;
    const yeas = Number(yeasRaw);
    const nays = Number(naysRaw);
    const bill = opposeById.get(number);
    if (!bill) {
      fail(message, `names ${number}, which is not an oppose-side bill`);
    } else {
      if (!hasAdvanced(bill)) {
        fail(message, `${number} has no passage stage recorded`);
      }
      if (yeas <= nays) {
        fail(message, `announces a passage of ${yeas}-${nays}, which did not carry`);
      }
      const record = bill.passage?.[chamber.toLowerCase()]?.vote;
      if (record && (record.yeas !== yeas || record.nays !== nays)) {
        fail(message, `says ${yeas}-${nays} but bills.json records ${record.yeas}-${record.nays}`);
      }
    }
  }

  // "N bills and M resolutions have passed!" — the number must be measures, not entries.
  const manyMatch = message.match(/^(.+?) have passed!/);
  if (manyMatch) {
    const claimed = [...manyMatch[1].matchAll(/(\d+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
    const latest = b => [b.passage?.house?.date, b.passage?.senate?.date].filter(Boolean).sort().pop();
    const recent = passedBills.filter(b => {
      const d = latest(b);
      return d && Math.floor((Date.now() - new Date(`${d}T00:00:00`)) / 86400000) <= 30;
    });
    if (claimed !== independentCount(recent)) {
      fail(message, `claims ${claimed} passed; data holds ${independentCount(recent)} measures passed in the last 30 days`);
    }
  }

  // "H.R. X failed in the House (Y-Z[, two-thirds needed])." — checked against the stored
  // record by code that shares nothing with the banner (scripts/lib/failed-vote-claim.js).
  for (const problem of checkFailedVoteClaim(message, banner.date, data.bills || []) || []) {
    fail(message, problem);
  }

  // "X introduced: <title>" — must correspond to a real introduction within the last week.
  // The banner joins companion numbers with "/" and numbers contain spaces ("H.R. 7068"),
  // so match up to " introduced:". (This used to look for "just introduced", which the
  // banner never says, so the claim was never checked.) Provisional bills count: the
  // banner announces them on purpose.
  const introMatch = message.match(/^(.+?) introduced:/);
  if (introMatch) {
    const firstNumber = introMatch[1].split('/')[0].trim();
    const bill = (data.bills || []).find(b => (b.billNumbers || [])[0] === firstNumber);
    const introduced = bill && introductionDate(bill);
    const ageDays = introduced
      ? Math.floor((Date.now() - new Date(`${introduced}T00:00:00`)) / 86400000)
      : null;
    if (!bill) {
      fail(message, `names ${firstNumber}, which is not in the bills list`);
    } else if (bill.status?.stage) {
      fail(message, `${firstNumber} has stage "${bill.status.stage}" — it is past introduction`);
    } else if (ageDays === null || ageDays < 0 || ageDays > 7) {
      fail(message, `${firstNumber} was not introduced in the last 7 days (${introduced || 'no date'})`);
    }
  }
} else {
  claims.push('banner: (silent)');
}

// ---------------------------------------------------------------------------
// 2. The page summary
// ---------------------------------------------------------------------------
const facts = getPageSummaryFacts({ bills, riders, routineBills });
if (facts) {
  const sentences = splitSentences(facts);
  const detail = sentences.join(' ');
  const sentence =
    `${facts.trackedCount} ${headlineNoun(facts.trackedCount)} in the ${CURRENT_CONGRESS}th Congress: ${facts.scopeNoun} ... ` +
    `${detail} ` +
    (facts.showMovement ? `Latest movement: ${facts.latest.billNumbers[0]}.` : '');
  claims.push(`summary: "${sentence}"`);

  // Counted here independently of src/lib/measureCounts.js, so a bug there can't pass its
  // own check. One per official measure (first bill number, spacing ignored); one per
  // budget rider. Counting entries said "14 ... 4 are now law" when the truth was 12 and 2.
  // Anti-DC only: routine measures are counted apart (2026-11-09).
  const all = [...bills, ...riders];

  const expectedTracked = independentCount(all);
  if (facts.trackedCount !== expectedTracked) {
    fail(sentence, `claims ${facts.trackedCount} tracked, data holds ${expectedTracked} measures`);
  }

  const expectedAdvanced = independentCount(all.filter(hasAdvanced));
  if (facts.advancedCount !== expectedAdvanced) {
    fail(sentence, `claims ${facts.advancedCount} advanced, data holds ${expectedAdvanced} measures`);
  }
  const expectedEnacted = independentCount(all.filter(b => b.status?.stage === 'enacted'));
  if (facts.enactedCount !== expectedEnacted) {
    fail(sentence, `claims ${facts.enactedCount} now law, data holds ${expectedEnacted} measures`);
  }
  const advancedRiders = all.filter(hasAdvanced).filter(b => b.type === 'rider').length;
  const advancedResolutions = independentCount(all.filter(hasAdvanced).filter(b => b.type !== 'rider' && /RES\./i.test((b.billNumbers || [])[0] || '')));
  const advancedBills = expectedAdvanced - advancedResolutions - advancedRiders;
  if (facts.advancedKinds.resolutions !== advancedResolutions ||
      facts.advancedKinds.riders !== advancedRiders ||
      facts.advancedKinds.bills !== advancedBills) {
    fail(sentence, `splits advanced into ${facts.advancedKinds.bills} bills, ${facts.advancedKinds.resolutions} resolutions and ${facts.advancedKinds.riders} riders; data holds ${advancedBills}, ${advancedResolutions} and ${advancedRiders}`);
  }
  // Riders enacted in one funding law are provisions, not laws. If any are among the
  // enacted, the sentence must name the kinds, or "4 are now law" reads as four laws.
  const enactedRiders = all.filter(b => b.type === 'rider' && b.status?.stage === 'enacted').length;
  if (enactedRiders > 0 && !/budget rider/.test(detail)) {
    fail(sentence, `${enactedRiders} enacted budget rider(s) counted in "now law" without naming them as riders`);
  }
  // The three groups under the headline, counted here apart from src/lib/progressSplit.js:
  // one per official measure, by the furthest stage any of its entries records. Then the
  // printed sentences and the list heading are rebuilt from these counts and compared
  // word for word, so a wrong numeral or a wrong chamber fails even when the fields
  // behind it are right (Codex, 2026-11-15).
  const expected = independentSplit(all);
  const split = facts.split;
  if (expected.conflicts.length > 0) {
    fail(sentence, `entries of one measure record different stages: ${expected.conflicts.join('; ')}`);
  }
  if (expected.law + expected.moving + expected.notPassed !== expectedTracked) {
    fail(sentence, `independent groups ${expected.law} + ${expected.moving} + ${expected.notPassed} do not add up to ${expectedTracked} tracked`);
  }
  if (split.law + split.moving + split.notPassed !== facts.trackedCount) {
    fail(sentence, `groups ${split.law} + ${split.moving} + ${split.notPassed} do not add up to the headline ${facts.trackedCount}`);
  }
  const printed = splitSentences(facts).join(' ');
  const wanted = expectedSentences(expected, enactedRiders > 0 ? ` (${describeKindsIndependently(all)})` : '').join(' ');
  if (printed !== wanted) {
    fail(sentence, `summary prints "${printed}"; the data supports "${wanted}"`);
  }
  // The list heading: the same function App.jsx prints from, given what the page gives it
  // with no search or filter on, compared with words written out from the independent counts.
  const archivedCount = independentCount(archivedEntries);
  const routineCount = independentCount(routineBills);
  const barrierCount = independentCount(statehoodBarriers);
  const heading = listHeading({
    overall: progressSplit(all), archived: archivedCount, routine: routineCount, barriers: barrierCount,
  });
  const headingPrinted = `${heading.headline} (${heading.breakdown}) ${heading.also}`.trim();
  const alsoWanted = [
    archivedCount > 0 && `${archivedCount} archived`,
    routineCount > 0 && `${routineCount} routine`,
    barrierCount > 0 && `${barrierCount} ${barrierCount === 1 ? 'barrier' : 'barriers'} to statehood`,
  ].filter(Boolean).join(', ');
  const headingWanted = `${expectedTracked} ${expectedTracked === 1 ? 'threat' : 'threats'} to D.C. home rule (${expectedShort(expected).join(', ')})${alsoWanted ? ` Also listed: ${alsoWanted}` : ''}`;
  claims.push(`list heading: "${headingPrinted}"`);
  if (headingPrinted !== headingWanted) {
    fail(headingPrinted, `the data supports "${headingWanted}"`);
  }
  if (/\bpending\b/i.test(`${sentence} ${headingPrinted}`)) {
    fail(sentence, `uses "pending": a measure that passed one chamber is pending too (2026-11-15)`);
  }
  if (facts.advancedCount > facts.trackedCount) {
    fail(sentence, `claims more advanced (${facts.advancedCount}) than tracked (${facts.trackedCount})`);
  }

  // The summary and the published stats must agree — representdc-main renders the same
  // number from stats.json, and these two derivations diverged once already (93 vs 96).
  try {
    const stats = JSON.parse(readFileSync(join(__dirname, '../public/api/stats.json'), 'utf-8'));
    if (stats.totalBills !== facts.trackedCount) {
      fail(sentence, `summary says ${facts.trackedCount} but stats.json publishes ${stats.totalBills}`);
    }
    if (stats.passedBills !== facts.advancedCount) {
      fail(sentence, `summary says ${facts.advancedCount} advanced but stats.json publishes ${stats.passedBills}`);
    }
    if (stats.pendingBills + stats.passedBills !== stats.totalBills) {
      fail(sentence, `stats.json pending (${stats.pendingBills}) + passed (${stats.passedBills}) ≠ total (${stats.totalBills})`);
    }
    const pb = stats.passedBreakdown || {};
    if (pb.bills !== advancedBills || pb.resolutions !== advancedResolutions || (pb.riders || 0) !== advancedRiders) {
      fail(sentence, `stats.json passedBreakdown is ${pb.bills} bills / ${pb.resolutions} resolutions / ${pb.riders} riders; data holds ${advancedBills} / ${advancedResolutions} / ${advancedRiders}`);
    }
    if ((stats.archived?.total ?? 0) !== independentCount(archivedEntries)) {
      fail(sentence, `stats.json archived.total is ${stats.archived?.total}; data holds ${independentCount(archivedEntries)}`);
    }
    const bd = stats.breakdown || {};
    if ((bd.bills + bd.resolutions + bd.riders) !== stats.totalBills) {
      fail(sentence, `stats.json breakdown (${bd.bills}+${bd.resolutions}+${bd.riders}) does not add up to totalBills ${stats.totalBills}`);
    }
    if ((stats.passed || []).length !== stats.passedBills) {
      fail(sentence, `stats.json lists ${(stats.passed || []).length} passed rows but passedBills is ${stats.passedBills}`);
    }
    if (stats.routine?.total !== independentCount(routineBills)) {
      fail(sentence, `stats.json routine.total is ${stats.routine?.total}; data holds ${independentCount(routineBills)}`);
    }
  } catch {
    // generate-stats.js has not run; lint-bills.js check 7 already warns about this.
  }

  // "Latest movement" must genuinely be the most recent action we hold.
  if (facts.showMovement) {
    const newest = [...bills, ...riders]
      .filter(b => b.status?.lastActionDate)
      .reduce((a, b) => (a.status.lastActionDate >= b.status.lastActionDate ? a : b));
    if (newest.status.lastActionDate !== facts.latest.status.lastActionDate) {
      fail(sentence, `calls ${facts.latest.billNumbers[0]} the latest movement, but ${(newest.billNumbers || [])[0]} is newer`);
    }
    if (facts.latest.status.lastActionDate > new Date().toISOString().slice(0, 10)) {
      fail(sentence, `latest movement is dated in the future`);
    }
  }
}

// ---------------------------------------------------------------------------
// 2b. stats.json numbers, checked whether or not the summary renders. The summary block
//     above is skipped when nothing is tracked (as on the first days of a new Congress),
//     and its stats checks with it; these run regardless, with zero as a real expectation
//     (Codex PRD review finding 8; re-raised by Codex medium + high, 2026-11-10).
// ---------------------------------------------------------------------------
{
  let stats = null;
  try {
    stats = JSON.parse(readFileSync(join(__dirname, '../public/api/stats.json'), 'utf-8'));
  } catch (e) {
    fail('stats.json', `not readable (${e.message}); run scripts/generate-stats.js`);
  }
  if (stats) {
    const all = [...bills, ...riders];
    const expected = {
      totalBills: independentCount(all),
      passedBills: independentCount(all.filter(hasAdvanced)),
      pendingBills: independentCount(all.filter(b => !hasAdvanced(b)))
    };
    claims.push(`stats.json: ${expected.totalBills} total, ${expected.pendingBills} pending, ${expected.passedBills} passed`);
    for (const [key, value] of Object.entries(expected)) {
      if (stats[key] !== value) fail(`stats.json ${key}`, `publishes ${stats[key]}; data holds ${value}`);
    }
    // The split the main site shows under the headline. Zero is a real expectation: with
    // nothing tracked, a leftover nonzero block must fail (Codex, 2026-11-15).
    const wantSplit = independentSplit(all);
    const wantProgress = {
      law: wantSplit.law,
      clearedChamber: wantSplit.moving,
      clearedChamberWhere: wantSplit.where,
      notPassedEitherChamber: wantSplit.notPassed
    };
    claims.push(`stats.json progress: ${wantProgress.law} law, ${wantProgress.clearedChamber} cleared a chamber (${wantProgress.clearedChamberWhere}), ${wantProgress.notPassedEitherChamber} not passed either chamber`);
    for (const [key, value] of Object.entries(wantProgress)) {
      if ((stats.progress || {})[key] !== value) {
        fail(`stats.json progress.${key}`, `publishes ${(stats.progress || {})[key]}; data holds ${value}`);
      }
    }
    if (wantProgress.law + wantProgress.clearedChamber + wantProgress.notPassedEitherChamber !== expected.totalBills) {
      fail('stats.json progress', `groups do not add up to totalBills ${expected.totalBills}`);
    }
    if ((stats.routine?.total ?? null) !== independentCount(routineBills)) {
      fail('stats.json routine.total', `publishes ${stats.routine?.total}; data holds ${independentCount(routineBills)}`);
    }
    // Every other number stats.json publishes, recounted here too (Codex recheck, 2026-11-10).
    const isRes = b => b.type !== 'rider' && /RES\./i.test((b.billNumbers || [])[0] || '');
    const advanced = all.filter(hasAdvanced);
    const more = {
      introducedThisCongress: independentCount([...all, ...archivedEntries.filter(b => b.position === 'oppose')]),
      'routine.advanced': independentCount(routineBills.filter(hasAdvanced)),
      // Barriers to statehood are counted apart from the anti-DC totals (2026-11-12).
      'statehoodBarriers.total': independentCount(statehoodBarriers),
      'statehoodBarriers.advanced': independentCount(statehoodBarriers.filter(hasAdvanced)),
      'archived.total': independentCount(archivedEntries),
      'archived.riders': archivedEntries.filter(b => b.type === 'rider').length,
      'archived.resolutions': independentCount(archivedEntries.filter(isRes)),
      'archived.bills': independentCount(archivedEntries.filter(b => b.type !== 'rider')) - independentCount(archivedEntries.filter(isRes)),
      'breakdown.riders': riders.length,
      'breakdown.resolutions': independentCount(bills.filter(isRes)),
      'breakdown.bills': independentCount(bills) - independentCount(bills.filter(isRes)),
      'passedBreakdown.riders': advanced.filter(b => b.type === 'rider').length,
      'passedBreakdown.resolutions': independentCount(advanced.filter(isRes)),
      'passedBreakdown.bills': expected.passedBills - independentCount(advanced.filter(isRes)) - advanced.filter(b => b.type === 'rider').length,
      'passed.length': expected.passedBills,
      provisionalAwaitingReview: ['bills', 'riders', 'routineBills', 'statehoodBarriers'].flatMap(l => data[l] || []).filter(b => b.provisional).length
    };
    const read = path => path === 'passed.length'
      ? (Array.isArray(stats.passed) ? stats.passed.length : null)
      : path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), stats) ?? 0;
    for (const [path, value] of Object.entries(more)) {
      if (read(path) !== value) fail(`stats.json ${path}`, `publishes ${read(path)}; data holds ${value}`);
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Outcomes (archived cards and enacted riders): each states a checked fact with a source
// ---------------------------------------------------------------------------
// An outcome is hand-verified, so the gate can't recompute it. It can require that each
// one says what it is, where it was checked and when, and that it agrees with the stage.
for (const item of ['bills', 'riders', 'routineBills', 'statehoodBarriers'].flatMap(list => data[list] || [])) {
  const o = item.outcome;
  if (!o) continue;
  const claim = `outcome ${item.id}: "${o.summary || ''}"`;
  claims.push(claim);
  if (!o.summary || !o.source || !o.verifiedOn || !o.result || !o.date) {
    fail(claim, 'an outcome needs result, date, summary, source and verifiedOn');
  }
  if (o.source && !/^https:\/\/(www\.)?(congress\.gov|govinfo\.gov|clerk\.house\.gov|senate\.gov)\//.test(o.source)) {
    fail(claim, `source ${o.source} is not an official record`);
  }
  if (o.result === 'became-law' && (o.archived || item.status?.stage !== 'enacted')) {
    fail(claim, 'became law, so it must be active with stage "enacted"');
  }
  if (o.result !== 'became-law' && !o.archived) {
    fail(claim, `result "${o.result}" is final but the entry is not archived`);
  }
  // An archived entry may keep its furthest progress (a measure that passed the House and
  // was later withdrawn): progress and outcome are separate facts. It is never counted.
}

// ---------------------------------------------------------------------------
// 4. The statehood-bill files (representdc.org/statehood-bill)
// ---------------------------------------------------------------------------
// Every total is recomputed here from the published rows, independently of
// scripts/lib/statehood.js, and the published rows must be exactly the stored list. A
// missing file is a failure, not a skip: generate-stats.js always writes it, and an empty
// dataset that skips its checks is how a wrong number ships (Codex PRD review, finding 8).
{
  const NON_VOTING_HERE = ['DC', 'PR', 'GU', 'VI', 'AS', 'MP'];
  const readPublished = rel => JSON.parse(readFileSync(join(__dirname, rel), 'utf-8'));
  let payload = null;
  try {
    payload = readPublished('../public/api/statehood-cosponsors.json');
  } catch (e) {
    fail('statehood-cosponsors.json', `not readable (${e.message}); run scripts/generate-stats.js`);
  }
  let store = { bills: {} };
  try {
    store = readPublished('../src/data/statehood-cosponsors.json');
  } catch (e) {
    // The store is tracked and written by every monitor run. Its loss is never a quiet
    // "no data": it would publish every row as unavailable (Codex attack review).
    fail('src/data/statehood-cosponsors.json', `not readable (${e.message})`);
  }
  const currentCongress = CURRENT_CONGRESS;
  const flagshipEntries = (data.supportBills || []).filter(b => b.flagship === true);
  // The page needs a House and a Senate bill. Removing the flags would publish an empty
  // file that every other check accepts.
  for (const chamber of ['house', 'senate']) {
    if (!flagshipEntries.some(e => (/^H/i.test(e.billNumbers[0]) ? 'house' : 'senate') === chamber)) {
      fail('statehood-cosponsors.json', `no flagship ${chamber} bill in bills.json`);
    }
  }
  if (payload) {
    const rows = Array.isArray(payload.bills) ? payload.bills : [];
    const published = new Set(rows.map(r => r.id));
    for (const entry of flagshipEntries) {
      if (!published.has(entry.id)) fail(`statehood-cosponsors.json`, `flagship ${entry.id} is not published`);
    }
    for (const row of rows) {
      const list = Array.isArray(row.cosponsors) ? row.cosponsors : [];
      const t = row.totals || {};
      const claim = `statehood ${row.billNumber} (${row.congress}th): "${t.cosponsors} cosponsors (including ${t.nonVoting} non-voting), ${t.original} original"`;
      claims.push(claim);
      const entry = flagshipEntries.find(e => e.id === row.id);
      if (!entry) { fail(claim, `${row.id} is not a flagship entry in bills.json`); continue; }
      if (row.congress !== entry.congress || row.billNumber !== entry.billNumbers[0]) {
        fail(claim, `published as ${row.congress} ${row.billNumber}; bills.json has ${entry.congress} ${entry.billNumbers[0]}`);
      }
      if (row.current !== (row.congress === currentCongress)) {
        fail(claim, `current is ${row.current} for a ${row.congress}th-Congress bill while the tracker checks the ${currentCongress}th`);
      }
      const expectedChamber = /^H/i.test(row.billNumber) ? 'house' : 'senate';
      if (row.chamber !== expectedChamber) fail(claim, `chamber "${row.chamber}" for ${row.billNumber}`);

      if (row.complete !== true) {
        // Unavailable is not zero: an incomplete row publishes no totals at all.
        if (row.totals !== null) fail(claim, 'incomplete list published with totals; they must be null');
        if (row.checkedAt !== undefined) fail(claim, `incomplete list published with checkedAt ${row.checkedAt}`);
        if (list.length) fail(claim, `incomplete list published with ${list.length} rows`);
        continue;
      }
      if (t.cosponsors !== list.length) fail(claim, `total says ${t.cosponsors}, list holds ${list.length}`);
      // Every key and value, recounted here: a breakdown that only sums right can still
      // name the wrong states (Codex high + medium, 2026-11-10).
      const tally = key => {
        const out = {};
        for (const c of list) out[c[key]] = (out[c[key]] || 0) + 1;
        return out;
      };
      const sameCounts = (a, b) => {
        const ka = Object.keys(a || {}).sort();
        const kb = Object.keys(b || {}).sort();
        return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
      };
      if (!sameCounts(t.byParty, tally('party'))) fail(claim, `party breakdown ${JSON.stringify(t.byParty)} ≠ list ${JSON.stringify(tally('party'))}`);
      if (!sameCounts(t.byState, tally('state'))) fail(claim, `state breakdown does not match the list's states`);
      const original = list.filter(c => c.isOriginalCosponsor === true).length;
      if (t.original !== original) fail(claim, `original says ${t.original}, list holds ${original}`);
      const nonVoting = row.chamber === 'house' ? list.filter(c => NON_VOTING_HERE.includes(c.state)).length : 0;
      if (t.nonVoting !== nonVoting) fail(claim, `non-voting says ${t.nonVoting}, list holds ${nonVoting}`);

      const rec = store.bills?.[row.id];
      if (!rec || rec.complete !== true) { fail(claim, 'published as complete, but no complete list is stored'); continue; }
      if (row.checkedAt !== rec.checkedAt) fail(claim, `checkedAt ${row.checkedAt} ≠ stored ${rec.checkedAt}`);
      // Field by field, not IDs only: a changed name or signing date is a false claim.
      const FIELDS = ['bioguideId', 'name', 'party', 'state', 'district', 'sponsorshipDate', 'isOriginalCosponsor'];
      const rowKey = c => JSON.stringify(FIELDS.map(f => c[f] ?? null));
      if (list.length !== rec.cosponsors.length || list.some((c, i) => rowKey(c) !== rowKey(rec.cosponsors[i]))) {
        fail(claim, 'published cosponsor rows differ from the stored list');
      }
      for (const key of ['sponsor', 'introducedDate', 'latestAction', 'congressGovUrl']) {
        if (JSON.stringify(row[key]) !== JSON.stringify(rec[key])) fail(claim, `${key} differs from the stored record`);
      }
      const today = new Date().toISOString().slice(0, 10);
      if (list.some(c => c.sponsorshipDate < (rec.introducedDate || '') || c.sponsorshipDate > today)) {
        fail(claim, 'a sponsorship date falls before introduction or in the future');
      }
      // bills.json's count drives the tracker's own card; the two must agree.
      if (entry.status?.cosponsors !== list.length) {
        fail(claim, `bills.json shows ${entry.status?.cosponsors} cosponsors on the tracker card`);
      }
    }
  }

  // The history table is republished verbatim from the export lint-bills.js pins.
  try {
    const src = JSON.stringify(readPublished('../src/data/statehood-bill-history.json'));
    const pub = JSON.stringify(readPublished('../public/api/statehood-bill-history.json'));
    claims.push('statehood-bill-history.json: republished export');
    if (src !== pub) fail('statehood-bill-history.json', 'published file differs from src/data/statehood-bill-history.json');
  } catch (e) {
    fail('statehood-bill-history.json', `not readable (${e.message})`);
  }

  // stats.json keeps every field the main site reads, with the same meaning (PRD § 6): the
  // statehood data lives in its own files and adds nothing to these totals.
  try {
    const stats = readPublished('../public/api/stats.json');
    const KEEP = ['lastUpdated', 'lastChecked', 'totalBills', 'introducedThisCongress', 'pendingBills',
      'passedBills', 'passedBreakdown', 'breakdown', 'routine', 'archived', 'provisionalAwaitingReview', 'passed'];
    const missing = KEEP.filter(k => !(k in stats));
    if (missing.length) fail('stats.json', `missing field(s) the main site reads: ${missing.join(', ')}`);
  } catch (e) {
    fail('stats.json', `not readable (${e.message})`);
  }
}

// ---------------------------------------------------------------------------
console.log(`Checked ${claims.length} published claim(s):`);
claims.forEach(c => console.log(`  • ${c}`));

if (failures.length) {
  console.error('');
  failures.forEach(f => console.error(`❌ ${f}`));
  console.error(`\n${failures.length} false or unsupported claim(s).`);
  process.exit(1);
}
console.log('\n✅ All published claims are supported by bills.json.');
