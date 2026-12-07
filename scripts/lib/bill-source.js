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
// It is used only when the API does not answer, and the caller is told which source a
// record came from so a bulk file older than what is already stored is never written
// over it (see `olderThanStored`).
//
// Everything here takes its `fetch` as an argument so it can be tested offline
// (scripts/test-bill-source.js).

import { XMLParser } from 'fast-xml-parser';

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
 *   updateDate  when the Library of Congress last changed the record
 * Throws when the file is not the bill that was asked for, or lacks what a status needs:
 * a wrong or half-formed file must fail the lookup, never fill a card.
 */
export function parseBillStatus(xml, { congress, billType, number }) {
  if (typeof xml !== 'string' || !xml.includes('<billStatus>')) throw new Error('not a bill-status file');
  let b;
  try {
    b = parser.parse(xml)?.billStatus?.bill;
  } catch (error) {
    // A file cut off in transit: the parser's own error names its internals, not the cause.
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
  // The record's own latest action must be in its list, or the list is not the whole of it.
  if (!actions.some(a => a.actionDate === latest.actionDate)) throw new Error('latest action is not in the action list');

  const cosponsorRows = items(b.cosponsors);
  const active = cosponsorRows.filter(c => !text(c.sponsorshipWithdrawnDate)).length;
  const bill = {
    title,
    introducedDate,
    latestAction: latest,
    sponsors: items(b.sponsors).map(s => ({ fullName: text(s.fullName) })).filter(s => s.fullName),
  };
  if (cosponsorRows.length > 0) bill.cosponsors = { count: active };
  return { bill, actions, updateDate: text(b.updateDate) };
}

/**
 * True when a record read from the bulk file shows less than is already stored: its
 * latest action is dated before the stored one. The API had the newer record on an
 * earlier day; the bulk copy has not caught up, and writing it would move the entry back.
 */
export function olderThanStored(status, stored = {}) {
  if (status?.source !== GOVINFO) return false;
  const have = stored.lastActionDate;
  const got = status.latestActionDate;
  return DATE.test(have || '') && DATE.test(got || '') && got < have;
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
  let failuresInARow = 0;
  const counts = { api: 0, bulk: 0, apiFailures: 0 };
  const apiDown = () => failuresInARow >= breakerAfter;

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
      failuresInARow = 0;
      return data;
    } catch (error) {
      const answered = error instanceof HttpError && error.status < 500 && error.status !== 429;
      if (answered) failuresInARow = 0;
      else {
        failuresInARow += 1;
        counts.apiFailures += 1;
        if (apiDown()) log(`  ⚠️  Congress.gov has not answered ${failuresInARow} requests in a row: using GovInfo's bulk files for the rest of this run`);
      }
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

    if (!apiDown()) {
      try {
        bill = (await fromApi(`${base}?api_key=${apiKey}`)).bill;
        if (!bill) throw new Error('no bill in the answer');
      } catch (error) {
        bill = null;
        if (error instanceof HttpError && error.status === 404) apiSaid404 = true;
        else log(`  ↪️  Congress.gov did not return the bill (${error.message}); trying GovInfo`);
      }
    }
    // A 404 from the API is its answer, not a failure: the number does not exist there.
    // The bulk files are not asked to overrule it.
    if (apiSaid404) throw new Error(`HTTP 404 — not found in the ${congress}th Congress`);

    if (bill) {
      // limit=250: the API defaults to 20 actions per page, and the busiest tracked
      // measure already has 53. A truncated list can hide a passage action.
      if (!apiDown()) {
        try {
          const data = await fromApi(`${base}/actions?api_key=${apiKey}&limit=250`);
          counts.api += 1;
          return { bill, actions: data.actions || [], actionsError: null, source: CONGRESS_GOV };
        } catch (error) {
          log(`  ↪️  Congress.gov did not return the actions (${error.message}); trying GovInfo`);
          try {
            // The whole record from one source: a bill from the API beside actions from
            // an older copy could disagree about the latest action.
            const bulk = await fromBulk(congress, billType, number);
            counts.bulk += 1;
            return { bill: bulk.bill, actions: bulk.actions, actionsError: null, source: GOVINFO, updateDate: bulk.updateDate };
          } catch (bulkError) {
            // The bill did arrive from the API. Keep it, as before this change, and
            // report the actions as the missing part.
            counts.api += 1;
            return { bill, actions: null, actionsError: `${error.message}; GovInfo: ${bulkError.message}`, source: CONGRESS_GOV };
          }
        }
      }
    }

    try {
      const bulk = await fromBulk(congress, billType, number);
      counts.bulk += 1;
      return { bill: bulk.bill, actions: bulk.actions, actionsError: null, source: GOVINFO, updateDate: bulk.updateDate };
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        throw new Error(`Congress.gov did not answer, and GovInfo has no file for this number (HTTP 404)`);
      }
      throw new Error(`Congress.gov did not answer; GovInfo: ${error.message}`);
    }
  }

  return { load, apiDown, counts };
}
