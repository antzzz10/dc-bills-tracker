// Where the daily check reads a bill's record from.
//
// First choice is the Congress.gov API. On 2026-12-05 its bill requests began taking 60
// to 120 seconds whenever the answer was not already cached (LibraryOfCongress/
// api.congress.gov issue 505), the daily check timed out on almost every lookup, and no
// update was published for days. So there is now a second source: the Government
// Publishing Office's bulk bill-status files on GovInfo, one XML file per bill, built
// from the same Library of Congress record and needing no key.
//
//   https://www.govinfo.gov/bulkdata/BILLSTATUS/119/s/BILLSTATUS-119s900.xml
//
// The bulk file is a copy, published in batches, so it can be some hours behind the API.
// It is used only when the API does not answer, and nothing read from it may show less
// than an earlier run already stored from the API (see `guardBulkStatus`).
//
// Everything here takes its `fetch` as an argument so it can be tested offline
// (scripts/test-bill-source.js).

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { redactKey } from './congress-api.js';

export const GOVINFO = 'govinfo';
export const CONGRESS_GOV = 'congress.gov';

export const billStatusUrl = (congress, billType, number) =>
  `https://www.govinfo.gov/bulkdata/BILLSTATUS/${congress}/${billType}/BILLSTATUS-${congress}${billType}${number}.xml`;

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false, // keep numbers and dates as the strings the file holds
  trimValues: true,
  isArray: name => name === 'item',
});

const items = node => (node && Array.isArray(node.item) ? node.item : []);
const text = value => (value === undefined || value === null || value === '' ? null : String(value));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A bulk bill-status file, as the two Congress.gov API answers the monitor reads:
 *   bill     { title, introducedDate, latestAction: { actionDate, text }, sponsors: [{ fullName }],
 *              cosponsors: { count } }   count leaves out withdrawn cosponsors, as the API's does;
 *              the block is absent for a bill with none, as in the API
 *   actions  [{ actionDate, text, type }]
 *   cosponsorRows  every cosponsor row, withdrawn ones included, with the fields the
 *              API's cosponsors endpoint gives (scripts/lib/statehood.js reads them for
 *              the statehood bill's full list)
 *   updateDate  when the Library of Congress last changed the record
 * Throws when the file is not the bill that was asked for, or lacks what a status needs:
 * a wrong or half-formed file must fail the lookup, never fill a card.
 */
export function parseBillStatus(xml, { congress, billType, number }) {
  if (typeof xml !== 'string' || !xml.includes('<billStatus>')) throw new Error('not a bill-status file');
  // The whole file, well formed. The parser alone accepts a file cut off part-way and
  // returns what it had read so far, which would pass for a bill with fewer actions.
  if (!xml.trimEnd().endsWith('</billStatus>')) throw new Error('file is cut off');
  if (XMLValidator.validate(xml) !== true) throw new Error('malformed XML');
  let b;
  try {
    b = parser.parse(xml)?.billStatus?.bill;
  } catch (error) {
    throw new Error('malformed XML');
  }
  if (!b) throw new Error('no <bill> element');
  const got = `${text(b.congress)}/${String(text(b.type) || '').toLowerCase()}/${text(b.number)}`;
  const want = `${congress}/${String(billType).toLowerCase()}/${number}`;
  if (got !== want) throw new Error(`file is for ${got}, expected ${want}`);

  const title = text(b.title);
  const introducedDate = text(b.introducedDate);
  const latest = { actionDate: text(b.latestAction?.actionDate), text: text(b.latestAction?.text) };
  if (!title) throw new Error('no title');
  if (!DATE.test(introducedDate || '')) throw new Error('no introduction date');
  if (!DATE.test(latest.actionDate || '') || !latest.text) throw new Error('no latest action');

  const actions = items(b.actions).map(a => ({
    actionDate: text(a.actionDate),
    text: text(a.text),
    type: text(a.type),
  }));
  // Every bill has at least its introduction, and every action a date and words. The
  // stage is read from this list, so an empty or broken one must not pass for "nothing
  // has happened".
  if (actions.length === 0) throw new Error('no actions');
  if (actions.some(a => !DATE.test(a.actionDate || '') || !a.text)) throw new Error('an action has no date or text');
  // The record's own latest action must be in its list, in the same words, and nothing
  // in the list may be dated after it: otherwise the list and the record are not the
  // same moment, and a stage read from one beside a date from the other could be wrong.
  if (!actions.some(a => a.actionDate === latest.actionDate && a.text === latest.text)) throw new Error('latest action is not in the action list');
  if (actions.some(a => a.actionDate > latest.actionDate)) throw new Error('an action is dated after the latest action');

  // A member, with the API's field names. `district` is a whole number or absent (a
  // senator, or a delegate, has none), as the API gives it.
  const member = m => {
    const out = {
      bioguideId: text(m.bioguideId),
      fullName: text(m.fullName),
      firstName: text(m.firstName),
      middleName: text(m.middleName),
      lastName: text(m.lastName),
      suffixName: text(m.suffixName),
      party: text(m.party),
      state: text(m.state),
    };
    if (/^\d+$/.test(text(m.district) || '')) out.district = Number(m.district);
    return out;
  };
  const cosponsorRows = items(b.cosponsors).map(c => ({
    ...member(c),
    sponsorshipDate: text(c.sponsorshipDate),
    sponsorshipWithdrawnDate: text(c.sponsorshipWithdrawnDate),
    isOriginalCosponsor: text(c.isOriginalCosponsor) === 'True',
  }));
  const active = cosponsorRows.filter(c => !c.sponsorshipWithdrawnDate).length;
  const bill = {
    title,
    introducedDate,
    latestAction: latest,
    sponsors: items(b.sponsors).map(member).filter(s => s.fullName),
  };
  if (cosponsorRows.length > 0) bill.cosponsors = { count: active };
  return { bill, actions, cosponsorRows, updateDate: text(b.updateDate) };
}

const BULK_FLAGS = ['hasFloorVote', 'hasCommitteeHearing', 'hasCommitteeMarkup'];

/**
 * A status read wholly or partly from a bulk file, with every field held at what is
 * already stored wherever the bulk copy shows less. The API had the fuller record on an
 * earlier day and the bulk copy may not have caught up, so from a bulk file a field may
 * stay or move forward, never back:
 *   - a hearing, markup or floor flag already true stays true;
 *   - a stage of the same rank as the stored one is not swapped for it (the monitor's
 *     own guard already refuses a lower rank), so one chamber's passage is not
 *     re-announced as the other's;
 *   - a chamber whose passage is already recorded, by tally or by voice vote, takes no
 *     vote from a bulk list: one that stops short of the latest passage would put an
 *     earlier tally on the card;
 * and, when the bill record itself came from the bulk file:
 *   - a stored cosponsor count is not changed at all, up or down. A copy that is behind
 *     can be higher (before a withdrawal) as well as lower, and either would be a false
 *     figure and, at five or more, a false "cosponsor jump" in the email. The count
 *     waits for the API;
 *   - the latest action is not replaced by an earlier one, or by different words on the
 *     same date.
 * Returns { status, held }: a copy (the caller's object may be shared by several
 * entries), and the names of the fields that were held, for the run's notes. A status
 * from the API alone is returned as it is.
 *   stored         the entry's stored `status` block
 *   rank           stage → number (the monitor's STAGE_RANK)
 *   storedPassage  the entry's stored `passage` block ({ house, senate }), when it has one
 */
export function guardBulkStatus(status, stored = {}, rank = {}, storedPassage = {}) {
  const billFromBulk = status?.source === GOVINFO;
  const actionsFromBulk = billFromBulk || status?.actionsSource === GOVINFO;
  if (!status || !actionsFromBulk) return { status, held: [] };
  const next = { ...status };
  const held = [];

  for (const flag of BULK_FLAGS) {
    if (stored[flag] === true && next[flag] === false) {
      next[flag] = true;
      held.push(flag);
    }
  }
  const freshStage = next.passageInfo?.stage || null;
  const storedStage = stored.stage || null;
  if (freshStage && storedStage && freshStage !== storedStage && (rank[freshStage] || 0) === (rank[storedStage] || 0)) {
    next.passageInfo = { ...next.passageInfo, stage: storedStage };
    held.push('stage');
  }

  // Any stored record of that chamber's passage, a voice vote (a date, no tally) included.
  // A bulk list cannot be shown to end at the same passage the record describes, so a
  // tally read from it could be an earlier vote put beside a later passage. With a
  // record stored, the vote waits for the API; with none, the first one read is taken.
  const hasTally = side => Boolean(storedPassage?.[side]);
  if (next.passageInfo && ((hasTally('house') && next.passageInfo.houseVote) || (hasTally('senate') && (next.passageInfo.senateVote || next.passageInfo.senateLatestWithoutRoll)))) {
    const passage = { ...next.passageInfo };
    if (hasTally('house') && passage.houseVote) {
      passage.houseVote = null;
      held.push('House vote');
    }
    if (hasTally('senate') && (passage.senateVote || passage.senateLatestWithoutRoll)) {
      // Neither a tally nor "the latest passage had no roll call": both are read from
      // the action list, and either could describe an earlier passage.
      passage.senateVote = null;
      passage.senateLatestWithoutRoll = null;
      held.push('Senate vote');
    }
    next.passageInfo = passage;
  }

  if (billFromBulk) {
    if (Number.isInteger(stored.cosponsors) && Number.isInteger(next.cosponsorsCount) && next.cosponsorsCount !== stored.cosponsors) {
      next.cosponsorsCount = stored.cosponsors;
      held.push('cosponsors');
    }
    const have = stored.lastActionDate;
    const got = next.latestActionDate;
    if (DATE.test(have || '') && stored.lastAction && DATE.test(got || '') &&
        (got < have || (got === have && next.latestAction !== stored.lastAction))) {
      next.latestAction = stored.lastAction;
      next.latestActionDate = have;
      held.push('latest action');
    }
  }
  return { status: next, held };
}

class HttpError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

/**
 * Makes the loader the monitor uses for every bill.
 *   fetch          a fetch that takes (url, { signal })
 *   apiBase/apiKey the Congress.gov API
 *   apiTimeoutMs   how long the API gets before the bulk file is used instead. Short on
 *                  purpose: a healthy answer takes half a second.
 *   bulkTimeoutMs  the same for GovInfo
 *   breakerAfter   after this many API requests in a row that did not answer, the API is
 *                  left alone for the rest of the run. Without it a bad day costs
 *                  apiTimeoutMs on every one of some 300 requests.
 *   log            console.log, or a stub
 *
 * load(congress, billType, number) resolves to
 *   { bill, actions, actionsError, source }
 * `actions` is null and `actionsError` set when the bill arrived and its actions did not
 * from either source. It rejects when the bill itself could not be read: "HTTP 404 — not
 * found …" when both sources say the number does not exist.
 */
export function createBillSource({
  fetch, apiBase, apiKey, apiTimeoutMs = 10000, bulkTimeoutMs = 20000, breakerAfter = 3, log = () => {},
}) {
  // The last few API requests, true for one that got no answer. Judged over a window,
  // not as an unbroken run: on 2026-12-06 cached bill requests answered at once while
  // every actions request stalled, and a count reset by each success would never trip.
  const WINDOW = breakerAfter * 2;
  const recent = [];
  let open = false;
  let loadsSinceOpen = 0;
  // api: both parts from the API; bulk: both from the bulk file; mixed: the API's bill
  // with the bulk file's actions.
  const counts = { api: 0, bulk: 0, mixed: 0, apiFailures: 0 };
  const apiDown = () => open;
  const note = failed => {
    recent.push(failed);
    if (recent.length > WINDOW) recent.shift();
    if (failed) counts.apiFailures += 1;
    if (!open && recent.filter(Boolean).length >= breakerAfter) {
      open = true;
      loadsSinceOpen = 0;
      log(`  ⚠️  Congress.gov left ${breakerAfter} of its last ${recent.length} requests unanswered: using GovInfo's bulk files`);
    }
  };
  // Once the API is being left alone, it is tried again every so often. A request that
  // answers closes the gap and clears the window, so a short outage does not cost the
  // rest of the run its first source.
  const PROBE_EVERY = 20;
  const shouldProbe = () => open && loadsSinceOpen > 0 && loadsSinceOpen % PROBE_EVERY === 0;
  const recovered = () => {
    open = false;
    recent.length = 0;
    log('  ✓ Congress.gov is answering again');
  };

  async function getJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(apiTimeoutMs) });
    if (!response.ok) throw new HttpError(response.status);
    return response.json();
  }

  // An answer of any kind, a 404 included, shows the API is up. Only a request that got
  // no usable answer (a timeout, a network error, a 5xx, a 429, a body that is not JSON)
  // counts towards leaving it alone.
  async function fromApi(url) {
    try {
      const data = await getJson(url);
      if (open) recovered();
      else note(false);
      return data;
    } catch (error) {
      const answered = error instanceof HttpError && error.status < 500 && error.status !== 429;
      if (answered && open) recovered();
      else if (!open) note(!answered);
      throw error;
    }
  }

  async function fromBulk(congress, billType, number) {
    const response = await fetch(billStatusUrl(congress, billType, number), {
      signal: AbortSignal.timeout(bulkTimeoutMs),
      headers: { Accept: 'application/xml' },
    });
    if (!response.ok) throw new HttpError(response.status);
    return parseBillStatus(await response.text(), { congress, billType, number });
  }

  async function load(congress, billType, number) {
    const base = `${apiBase}/bill/${congress}/${billType}/${number}`;
    let bill = null;
    let apiSaid404 = false;
    if (open) loadsSinceOpen += 1;
    const tryApi = !open || shouldProbe();

    if (tryApi) {
      try {
        bill = (await fromApi(`${base}?api_key=${apiKey}`)).bill;
        if (!bill) throw new Error('no bill in the answer');
      } catch (error) {
        bill = null;
        if (error instanceof HttpError && error.status === 404) apiSaid404 = true;
        else log(`  ↪️  Congress.gov did not return the bill (${redactKey(error.message)}); trying GovInfo`);
      }
    }
    // A 404 from the API is its answer, not a failure: the number does not exist there.
    // The bulk files are not asked to overrule it.
    if (apiSaid404) throw new Error(`HTTP 404 — not found in the ${congress}th Congress`);

    if (bill) {
      // limit=250: the API defaults to 20 actions per page, and the busiest tracked
      // measure already has 53. A truncated list can hide a passage action.
      let apiError = 'Congress.gov is not answering';
      if (!open) {
        try {
          const data = await fromApi(`${base}/actions?api_key=${apiKey}&limit=250`);
          counts.api += 1;
          return { bill, actions: data.actions || [], actionsError: null, source: CONGRESS_GOV };
        } catch (error) {
          apiError = redactKey(error.message);
          log(`  ↪️  Congress.gov did not return the actions (${apiError}); trying GovInfo`);
        }
      }
      // The bill arrived from the API, so it is kept. The bulk file's action list is used
      // beside it only when the two describe the same moment: the list holds the bill's
      // latest action in the same words, and nothing dated after it. A list that stops
      // short would give a stage older than the bill's latest action; one that runs
      // ahead (the API served an older cached bill) would put a newer stage under an
      // older date.
      try {
        const bulk = await fromBulk(congress, billType, number);
        const latest = bill.latestAction || {};
        const reaches = bulk.actions.some(a => a.actionDate === latest.actionDate && a.text === latest.text);
        const ahead = bulk.actions.some(a => a.actionDate > latest.actionDate);
        if (reaches && !ahead) {
          counts.mixed += 1;
          return { bill, actions: bulk.actions, actionsError: null, source: CONGRESS_GOV, actionsSource: GOVINFO, updateDate: bulk.updateDate, cosponsorRows: bulk.cosponsorRows };
        }
        counts.api += 1;
        return { bill, actions: null, actionsError: `${apiError}; GovInfo's file ${ahead ? 'runs ahead of' : 'does not reach'} the bill's latest action`, source: CONGRESS_GOV };
      } catch (bulkError) {
        counts.api += 1;
        return { bill, actions: null, actionsError: `${apiError}; GovInfo: ${redactKey(bulkError.message)}`, source: CONGRESS_GOV };
      }
    }

    try {
      const bulk = await fromBulk(congress, billType, number);
      counts.bulk += 1;
      return { bill: bulk.bill, actions: bulk.actions, actionsError: null, source: GOVINFO, updateDate: bulk.updateDate, cosponsorRows: bulk.cosponsorRows };
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        throw new Error(`Congress.gov did not answer, and GovInfo has no file for this number (HTTP 404)`);
      }
      throw new Error(`Congress.gov did not answer; GovInfo: ${redactKey(error.message)}`);
    }
  }

  /**
   * The bulk file alone, for a caller that already has the bill from the API and needs
   * only what the file holds beside it (the statehood bill's cosponsor rows, when the
   * API's cosponsors endpoint did not answer). Resolves to parseBillStatus's result, or
   * rejects with the reason, key removed. Not counted as a bill read.
   */
  async function loadBulk(congress, billType, number) {
    try {
      return await fromBulk(congress, billType, number);
    } catch (error) {
      throw new Error(`GovInfo: ${redactKey(error.message)}`);
    }
  }

  return { load, loadBulk, apiDown, counts };
}
