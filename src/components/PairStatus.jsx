import { pairStatusLines } from '../lib/measureStatus'

// Which bill of a House and Senate pair has done what. Renders nothing for a single bill.
function PairStatus({ bill, className = '' }) {
  const lines = pairStatusLines(bill)
  if (lines.length === 0) return null
  return (
    <p className={`${className} pair-status`}>
      {lines.map((line, index) => (
        <span key={line.billNumber}>
          {index > 0 && ' '}
          <strong>{line.billNumber}:</strong> {line.text}.
        </span>
      ))}
    </p>
  )
}

export default PairStatus
