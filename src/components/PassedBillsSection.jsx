import { useState } from 'react'
import './PassedBillsSection.css'
import sponsorsData from '../data/sponsors.json'
import { stateAbbreviations } from '../data/stateAbbreviations'
import Icon from './Icon'
import { countUnits } from '../lib/measureCounts'
import { stageLabel, isConstitutionalAmendment } from '../lib/measureStatus'
import { getCongressGovUrl } from './congressLink'
import PairStatus from './PairStatus'

// Update this date to control which enacted bills appear in the "Enacted into law" section
const ENACTED_SINCE = new Date('2025-01-20')

// The bill numbers link through the shared helper (one parser for the whole site).
const getCongressLink = num => getCongressGovUrl(num)

function getRelevantVote(bill) {
  const stage = bill.status?.stage
  if ((stage === 'enacted' || stage === 'passed-both' || stage === 'passed-senate') && bill.passage?.senate) {
    return { chamber: 'Senate', ...bill.passage.senate }
  }
  if (bill.passage?.house) return { chamber: 'House', ...bill.passage.house }
  return null
}

function parseLocalDate(dateString) {
  const [year, month, day] = dateString.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function BillCard({ bill }) {
  const getSponsorInfo = (name) => sponsorsData[name] || null
  const getStateAbbr = (state) => stateAbbreviations[state] || state
  const vote = getRelevantVote(bill)
  const stage = bill.status?.stage

  return (
    <div className="passed-bill-card">
      <div className="passed-bill-header">
        <div className="passed-bill-info">
          <div className="passed-bill-numbers-row">
            <div className="passed-bill-numbers">
              {bill.billNumbers.map((num, idx) => {
                const url = getCongressLink(num)
                return url ? (
                  <a key={idx} href={url} target="_blank" rel="noopener noreferrer"
                     className="bill-number-link" onClick={e => e.stopPropagation()}>
                    {num}
                  </a>
                ) : (
                  <span key={idx} className="bill-number">{num}</span>
                )
              })}
            </div>
            <div className="bill-status-tags">
              {stage !== 'enacted' && stageLabel(bill) && (
                <span className={`bill-status-tag tag-${stage}`}>{stageLabel(bill)}</span>
              )}
              {bill.disputedByDC && <span className="bill-status-tag tag-disputed">Disputed by DC</span>}
            </div>
          </div>

          <h3 className="passed-bill-title">{bill.fullTitle || bill.title}</h3>
          <p className="passed-bill-description">{bill.description}</p>
          <PairStatus bill={bill} className="passed-bill-description" />
          {/* A rider enacted in a funding law: its own checked outcome, since the bill
              number above is the bill it was proposed in, not the law it is in. */}
          {bill.outcome?.summary && (
            <p className="passed-bill-description">
              <strong>{bill.outcome.summary}</strong>{' '}
              {bill.outcome.source && (
                <a href={bill.outcome.source} target="_blank" rel="noopener noreferrer"
                   className="vote-source-link" onClick={e => e.stopPropagation()}>
                  Official record ↗
                </a>
              )}
            </p>
          )}

          <div className="passed-bill-sponsors">
            <strong>Sponsor{bill.sponsors.length > 1 ? 's' : ''}:</strong>
            <div className="sponsors-list">
              {bill.sponsors.map((sponsorName, idx) => {
                const info = getSponsorInfo(sponsorName)
                return (
                  <div key={idx} className="sponsor-item">
                    <span className="sponsor-name">{sponsorName}</span>
                    {info && (
                      <span className={`sponsor-badge party-${info.party.toLowerCase()}`}>
                        {info.party}-{getStateAbbr(info.state)}{info.district && ` ${info.district}`}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {vote && (
          <div className="vote-info">
            <div className="vote-date">
              {vote.chamber} vote: {parseLocalDate(vote.date).toLocaleDateString('en-US', {
                month: 'short', day: 'numeric', year: 'numeric'
              })}
            </div>
            <div className="vote-total">
              <span className="vote-yeas">{vote.vote.yeas}</span>
              {' - '}
              <span className="vote-nays">{vote.vote.nays}</span>
            </div>
            {vote.source && (
              <a href={vote.source} target="_blank" rel="noopener noreferrer"
                 className="vote-source-link" onClick={e => e.stopPropagation()}>
                Official roll call record ↗
              </a>
            )}
            {vote.vote.byParty && (
              <div className="vote-breakdown">
                {/* Rendered from whichever caucuses are present, and only when
                    present. Independents are rare but real: on H.R. 5103 an
                    independent yea is the difference between the party rows
                    summing to the displayed total and being one vote short. */}
                {[
                  ['republican', 'R'],
                  ['democrat', 'D'],
                  ['independent', 'I'],
                ].map(([key, label]) => {
                  const tally = vote.vote.byParty[key]
                  if (!tally) return null
                  return (
                    <div key={key} className={`party-vote ${key}`}>
                      <span className="party-label">{label}:</span>
                      <span className="party-votes">
                        {tally.yeas}-{tally.nays}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function AccordionSection({ title, count, bills, intro, expanded, onToggle, className }) {
  return (
    <div className={`passed-bills-section ${className || ''}`}>
      <div className="passed-bills-header" onClick={onToggle}>
        <div className="passed-bills-title">
          <Icon name="alert-triangle" size={20} />
          <h2>{title}</h2>
          <span className="bill-count-passed">{count}</span>
        </div>
        <span className="expand-icon-large">
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} />
        </span>
      </div>
      {expanded && (
        <div className="passed-bills-content">
          <p className="passed-bills-intro">{intro}</p>
          <div className="passed-bills-list">
            {bills.map(bill => <BillCard key={bill.id} bill={bill} />)}
          </div>
        </div>
      )}
    </div>
  )
}

function PassedBillsSection({ passedBills }) {
  const [enactedExpanded, setEnactedExpanded] = useState(false)
  const [advancedExpanded, setAdvancedExpanded] = useState(false)

  const enactedBills = passedBills.filter(b => {
    if (b.status?.stage !== 'enacted') return false
    const d = b.passage?.senate?.date || b.passage?.house?.date || b.status?.lastActionDate
    return !d || new Date(d) >= ENACTED_SINCE
  })

  const advancedBills = passedBills.filter(b => b.status?.stage !== 'enacted')

  if (passedBills.length === 0) return null

  return (
    <>
      {enactedBills.length > 0 && (
        <AccordionSection
          title="Enacted into law"
          count={countUnits(enactedBills).total}
          bills={enactedBills}
          intro={`These anti-DC measures have become law since January 20, 2025.${enactedBills.length > countUnits(enactedBills).total ? ' A law with several anti-DC provisions is listed once for each provision.' : ''} Review each for ongoing legal challenges or DC government responses.`}
          expanded={enactedExpanded}
          onToggle={() => setEnactedExpanded(e => !e)}
          className="enacted-section"
        />
      )}
      {advancedBills.length > 0 && (
        <AccordionSection
          title="Bills that have advanced"
          count={countUnits(advancedBills).total}
          bills={advancedBills}
          intro={`These anti-DC measures have cleared at least one chamber of Congress.${advancedBills.some(b => b.status?.stage === 'passed-both' && !isConstitutionalAmendment(b)) ? ' Those marked “Passed both chambers” are headed to the President for signature.' : ''}`}
          expanded={advancedExpanded}
          onToggle={() => setAdvancedExpanded(e => !e)}
        />
      )}
    </>
  )
}

export default PassedBillsSection
