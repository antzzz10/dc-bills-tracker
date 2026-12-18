import { countUnits, describeKinds } from '../lib/measureCounts.js'
import { isConstitutionalAmendment } from '../lib/measureStatus.js'

// Message computation for UpdateBanner, extracted so App.jsx can ask "is the banner
// going to say anything?" without rendering it.
//
// PageSummary occupies the same slot and must yield to a real alert — but "is there an
// alert" is not the same as "is the banner mounted": the banner returns null whenever
// nothing is newsworthy. Keeping this a pure function is what lets both components read
// the same verdict instead of duplicating the rules and drifting apart. Same reason
// urgentAlertState.js exists.

// YYYY-MM-DD as a local date. new Date('2026-03-18') is UTC midnight, which renders as
// the previous day anywhere west of Greenwich.
const parseLocalDate = (dateString) => {
  const [year, month, day] = dateString.split('-').map(Number)
  return new Date(year, month - 1, day)
}

// Official introduction date. Older entries without one fall back to a last action that
// is itself the introduction.
export function introductionDate(bill) {
  if (bill.status?.introducedDate) return bill.status.introducedDate
  if (bill.status?.lastActionDate && /^Introduced/i.test(bill.status?.lastAction || '')) {
    return bill.status.lastActionDate
  }
  return null
}

// A House floor vote on passing the measure that failed, read from Congress.gov's own
// last-action text. On 2026-12-16 H.R. 11346 failed 217-206 under suspension of the rules
// and the banner went on announcing its introduction, because a failed vote sets no stage
// and nothing else here looked at it.
//
// Deliberately narrow, because the sentence it produces is published:
// - Only these openings, spelled out in full: "On passage", and "On motion to suspend
//   the rules and pass the bill / pass the resolution / agree to the resolution", each
//   optionally ", as amended". A failed amendment, a motion to recommit, or a motion
//   naming anything else is never announced as the measure failing.
// - The tally must itself be a failure (short of two-thirds, or not a majority). Text
//   that says "Failed" over a winning tally is a record to distrust, not to publish.
// - The entry must carry exactly one bill number. The action text does not say which
//   companion the House voted on, so an entry holding "S. 10" and "H.R. 10" is skipped
//   rather than guessed at.
// `status.hasFloorVote` is no help: the monitor sets it for any action text containing
// "vote" or "floor". Senate wording is not covered; no tracked bill has failed a Senate
// passage vote, so there is no real line to build the pattern from.
const HOUSE_FAILED_PASSAGE = /^On (?:passage|motion to suspend the rules and (?:pass the bill|pass the resolution|agree to the resolution)(?:, as amended)?) Failed by (?:the Yeas and Nays|recorded vote): (\(2\/3 required\): )?(\d{1,3}) - (\d{1,3}) \(Roll no\. (\d+)\)\.?$/

export function failedHouseVote(bill) {
  const date = bill.status?.lastActionDate
  const match = HOUSE_FAILED_PASSAGE.exec(bill.status?.lastAction || '')
  if (!isCalendarDate(date) || !match) return null
  if ((bill.billNumbers || []).length !== 1) return null
  const twoThirds = Boolean(match[1])
  const yeas = Number(match[2])
  const nays = Number(match[3])
  // 435 members vote on passage. A tally beyond that, or an empty one, is a damaged record.
  if (yeas + nays < 1 || yeas + nays > 435) return null
  const carried = twoThirds ? yeas * 3 >= (yeas + nays) * 2 : yeas > nays
  if (carried) return null
  return { date, twoThirds, yeas, nays, rollCall: Number(match[4]) }
}

// A YYYY-MM-DD string naming a day that exists. JavaScript quietly turns "2026-02-30"
// into March 2, which would then be published as the date of the vote.
export function isCalendarDate(dateString) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString || '')
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])
}

// Whole calendar days from a YYYY-MM-DD date to today, both read as local dates.
// Counted in days, not elapsed hours divided by 24: across a daylight-saving change a
// local day is 23 or 25 hours long, which let an eight-day-old vote pass as seven.
export function calendarDaysSince(dateString, now = new Date()) {
  const [year, month, day] = dateString.split('-').map(Number)
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((today - Date.UTC(year, month - 1, day)) / 86400000)
}

export function getUpdateBannerMessage({ passedBills = [], upcomingFloorVotes = [], allBills = [] }) {
  // Check for newly introduced bills (within last 7 days), keyed off the official
  // introduction date. Action text can't tell: "Referred to..." also describes a later
  // re-referral, which the old text match announced as a new bill.
  const recentlyIntroduced = allBills.filter(bill => {
    if (bill.status?.stage) return false
    const introduced = introductionDate(bill)
    if (!introduced) return false
    const daysSince = Math.floor((Date.now() - parseLocalDate(introduced)) / (1000 * 60 * 60 * 24))
    return daysSince >= 0 && daysSince <= 7
  }).sort((a, b) => introductionDate(b).localeCompare(introductionDate(a)))

  // A bill that failed a House passage vote in the last 7 days (the same window as a new
  // introduction). A bill that has reached a stage is left to the passage rules below;
  // that also skips a Senate-passed bill that then fails in the House, which is rare
  // enough to leave unannounced rather than risk a sentence that reads against its stage.
  const recentlyFailed = allBills
    .filter(bill => !bill.status?.stage)
    .map(bill => ({ bill, vote: failedHouseVote(bill) }))
    .filter(({ vote }) => vote && calendarDaysSince(vote.date) >= 0 && calendarDaysSince(vote.date) <= 7)
    .sort((a, b) => b.vote.date.localeCompare(a.vote.date))

  // This rule only ever steps in front of the rules below; it changes nothing about them.
  // It speaks when the failed vote is at least as new as the newest recent introduction
  // (a bill that has been voted on is no longer news for having been introduced) and newer
  // than every recorded passage. Otherwise it steps aside and the existing rules decide
  // exactly as they did before it existed. `latestPassage` takes every passage date as
  // stored, so a passage on the same day or later, however it is dated, means silence here.
  const latestPassage = passedBills
    .map(bill => [bill.passage?.house?.date, bill.passage?.senate?.date].filter(Boolean).sort().pop())
    .filter(Boolean).sort().pop() || ''
  if (recentlyFailed.length > 0 &&
      (recentlyIntroduced.length === 0 ||
       recentlyFailed[0].vote.date >= introductionDate(recentlyIntroduced[0])) &&
      recentlyFailed[0].vote.date > latestPassage) {
    const { bill, vote } = recentlyFailed[0]
    const formattedDate = parseLocalDate(vote.date).toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    })
    const tally = `${vote.yeas}-${vote.nays}${vote.twoThirds ? ', two-thirds needed' : ''}`
    return {
      icon: 'megaphone',
      date: formattedDate,
      message: `${bill.billNumbers[0]} failed in the House (${tally}).`
    }
  }

  // Prioritize showing newly introduced bills
  if (recentlyIntroduced.length > 0) {
    const newest = recentlyIntroduced[0]
    const actionDate = parseLocalDate(introductionDate(newest))
    const formattedDate = actionDate.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    })

    // Bill number when it exists (nearly always, provisional or not); the bare
    // fallback covers a bill announced before Congress.gov assigns a number.
    const billNumberText = newest.billNumbers?.length
      ? newest.billNumbers.join('/')
      : 'New bill'

    // Title only — it is Congress.gov's own text. The stored description is
    // pipeline metadata and has no business in reader-facing copy.
    return {
      icon: '🆕',
      date: formattedDate,
      message: `${billNumberText} introduced: ${newest.title}`
    }
  }

  // Check for recently passed bills (within last 30 days)
  const recentlyPassed = passedBills.filter(bill => {
    if (!bill.passage?.house?.date && !bill.passage?.senate?.date) return false

    // The latest chamber's date: a House date from last year must not hide a Senate
    // passage from last week.
    const dateString = [bill.passage.house?.date, bill.passage.senate?.date].filter(Boolean).sort().pop()
    // Parse as local date to avoid timezone issues
    const [year, month, day] = dateString.split('-').map(Number)
    const passageDate = new Date(year, month - 1, day)
    const daysSince = Math.floor((Date.now() - passageDate) / (1000 * 60 * 60 * 24))
    return daysSince <= 30
  })

  // Check for bills with upcoming floor votes
  // `highlight` is hand-set and nothing in the pipeline ever clears it, so it has no
  // expiry — the same shape of bug as the old HAS_URGENT_ALERT boolean. On 2026-08-03
  // all three flagged bills had long since moved: H.R. 5107 and H.R. 5214 passed the
  // House in November 2025 and H.J.Res.142 was signed into law, while the banner still
  // announced "3 bills scheduled for floor vote". A bill that has already reached a
  // stage cannot be awaiting one, so the stage overrules the flag.
  const floorVoteBills = upcomingFloorVotes.filter(bill =>
    bill.highlight === 'floor-vote' && !bill.status?.stage
  )

  // Prioritize showing passed bills. Counted as measures, not entries: a law stored as
  // three provision entries is one passage (src/lib/measureCounts.js). "Most recent" must
  // really be the latest passage, so sort by date rather than trusting data order.
  const passDate = bill => [bill.passage?.house?.date, bill.passage?.senate?.date].filter(Boolean).sort().pop() || ''
  recentlyPassed.sort((a, b) => passDate(b).localeCompare(passDate(a)))
  const recentUnits = countUnits(recentlyPassed)
  if (recentlyPassed.length > 0) {
    const mostRecent = recentlyPassed[0]
    const dateString = mostRecent.passage.senate?.date || mostRecent.passage.house?.date
    // Parse as local date to avoid timezone issues (YYYY-MM-DD format)
    const [year, month, day] = dateString.split('-').map(Number)
    const passageDate = new Date(year, month - 1, day) // month is 0-indexed
    const formattedDate = passageDate.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    })

    // Determine the most recent chamber passage
    const passedBoth = mostRecent.passage.house && mostRecent.passage.senate
    const chamber = passedBoth ? 'Senate' : (mostRecent.passage.house ? 'House' : 'Senate')
    const vote = passedBoth
      ? mostRecent.passage.senate.vote
      : (mostRecent.passage.house?.vote || mostRecent.passage.senate?.vote)

    // A voice vote has no tally; never print "undefined-undefined".
    const tally = vote ? ` (${vote.yeas}-${vote.nays})` : ''

    if (recentUnits.total === 1) {
      // The next step depends on the measure's path, not just on which chambers voted:
      // a constitutional amendment never goes to the President (2026-11-09).
      const stage = mostRecent.status?.stage
      const nextStep = stage === 'enacted'
        ? 'Signed into law.'
        : stage === 'sent-to-states'
          ? 'Sent to the states for ratification.'
          : passedBoth
            ? (isConstitutionalAmendment(mostRecent) ? '' : 'Awaiting presidential signature.')
            : `Now headed to the ${chamber === 'House' ? 'Senate' : 'House'}.`
      return {
        icon: 'siren',
        date: formattedDate,
        message: `${mostRecent.billNumbers[0]} passed the ${chamber}${tally}.${nextStep ? ` ${nextStep}` : ''}`
      }
    } else {
      return {
        icon: 'siren',
        date: formattedDate,
        message: `${describeKinds(recentUnits)} have passed! Most recent: ${mostRecent.billNumbers[0]} (${chamber}${vote ? `, ${vote.yeas}-${vote.nays}` : ''}). Details are in the passed sections below.`
      }
    }
  }

  // Show upcoming floor votes if no recent passages
  if (floorVoteBills.length > 0) {
    const billNumbers = floorVoteBills.slice(0, 3).map(b => b.billNumbers[0]).join(', ')
    return {
      icon: 'megaphone',
      date: 'Alert',
      message: `${floorVoteBills.length} bill${floorVoteBills.length > 1 ? 's' : ''} scheduled for floor vote: ${billNumbers}`
    }
  }

  // No important updates
  return null
}
