// Checks the banner sentence "H.R. X failed in the House (Y-Z[, two-thirds needed])."
// against the stored bill records. Used by check-published-claims.js before a deploy.
//
// Deliberately shares no code with the banner (src/components/updateBannerMessage.js):
// it rebuilds, from the sentence alone, the exact action lines that would support it and
// looks for one in the data. A mistake in the banner's own reading of an action cannot
// pass itself here.

const OPENINGS = [
  'On passage',
  'On motion to suspend the rules and pass the bill',
  'On motion to suspend the rules and pass the bill, as amended',
  'On motion to suspend the rules and pass the resolution',
  'On motion to suspend the rules and pass the resolution, as amended',
  'On motion to suspend the rules and agree to the resolution',
  'On motion to suspend the rules and agree to the resolution, as amended',
];
const METHODS = ['the Yeas and Nays', 'recorded vote'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// { year, month, day } for a YYYY-MM-DD string naming a real day, else null.
function realDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const lengths = [31, (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= lengths[month - 1] ? { year, month, day } : null;
}

// Does this action line say exactly that vote, and nothing more?
function actionSupports(action, yeas, nays, twoThirds) {
  for (const opening of OPENINGS) {
    for (const method of METHODS) {
      const start = `${opening} Failed by ${method}: ${twoThirds ? '(2/3 required): ' : ''}${yeas} - ${nays} (Roll no. `;
      if (action.startsWith(start) && /^\d+\)\.?$/.test(action.slice(start.length))) return true;
    }
  }
  return false;
}

/**
 * @param {string} message   the banner's sentence
 * @param {string} bannerDate the banner's date label, e.g. "December 16, 2026"
 * @param {object[]} bills   stored bill entries
 * @param {Date} [now]
 * @returns {string[]|null} null when the sentence is not a failed-vote claim; otherwise
 *   the problems found (empty when the claim is supported).
 */
export function checkFailedVoteClaim(message, bannerDate, bills, now = new Date()) {
  const m = /^(.+?) failed in the House \((\d+)-(\d+)(, two-thirds needed)?\)\.$/.exec(message || '');
  if (!m) return null;
  const number = m[1];
  const yeas = Number(m[2]);
  const nays = Number(m[3]);
  const twoThirds = Boolean(m[4]);

  const problems = [];
  if (yeas + nays < 1 || yeas + nays > 435) problems.push(`${yeas}-${nays} is not a possible House tally`);
  if (twoThirds ? yeas * 3 >= (yeas + nays) * 2 : yeas > nays) {
    problems.push(`announces a failure of ${yeas}-${nays}, which would have carried`);
  }

  const entries = (bills || []).filter(b => (b.billNumbers || []).includes(number));
  if (entries.length === 0) return [...problems, `names ${number}, which is not in the bills list`];

  // One measure can be stored as several entries; the claim stands if any one of them
  // supports it in full. Otherwise report what is wrong with the first.
  const against = entry => {
    const found = [];
    const action = entry.status?.lastAction || '';
    const date = realDate(entry.status?.lastActionDate);
    if (entry.billNumbers.length !== 1) {
      found.push(`its entry also carries ${entry.billNumbers.filter(n => n !== number).join(', ')}; the action does not say which was voted on`);
    }
    if (entry.status?.stage) found.push(`it has stage "${entry.status.stage}"`);
    if (!actionSupports(action, yeas, nays, twoThirds)) found.push(`its last action does not say that ("${action}")`);
    if (!date) {
      found.push(`its last action date is not a real date ("${entry.status?.lastActionDate ?? ''}")`);
    } else {
      const age = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(date.year, date.month - 1, date.day)) / 86400000);
      if (age < 0 || age > 7) found.push(`the vote was ${age} days ago, outside the 7-day window`);
      const label = `${MONTHS[date.month - 1]} ${date.day}, ${date.year}`;
      if (bannerDate !== label) found.push(`the banner is dated ${bannerDate}; the last action is dated ${label}`);
    }
    return found;
  };
  const perEntry = entries.map(against);
  if (perEntry.some(found => found.length === 0)) return problems;
  return [...problems, ...perEntry[0].map(text => `${number}: ${text}`)];
}
