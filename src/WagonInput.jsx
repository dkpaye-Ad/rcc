import { Fragment, useRef, useState } from 'react'
import { checkDigit, isLoadableWagonType } from './uic.js'

export default function WagonInput({ value, onChange, onEnter, onValidKey, autoFocus = false, modalLayout = false }) {
  const refs = [useRef(), useRef(), useRef(), useRef(), useRef()]
  const lengths = [2, 2, 4, 3, 1]
  const [keyAdded, setKeyAdded] = useState(false)
  const rawValue = String(value || '')
  const digits = rawValue.length === 12 && /\D/.test(rawValue)
    ? rawValue
    : rawValue.replace(/\D/g, '').padEnd(12, ' ')
  const segments = [
    digits.slice(0, 2),
    digits.slice(2, 4),
    digits.slice(4, 8),
    digits.slice(8, 11),
    digits.slice(11, 12)
  ]
  const firstIncompleteSegmentIndex = segments.findIndex(
    (segment, index) => segment.trim().length < lengths[index]
  )

  const handleChange = (i, val) => {
    const v = val.replace(/\D/g, '').slice(0, lengths[i])
    const newSegments = [...segments]
    newSegments[i] = v
    let generatedValidKey = false
    if (i < 4 && keyAdded) newSegments[4] = ''
    setKeyAdded(false)
    if (
      i === 3 &&
      v.length === lengths[i] &&
      newSegments.slice(0, 3).every((segment, index) => segment.length === lengths[index])
    ) {
      newSegments[4] = String(checkDigit(newSegments.slice(0, 4).join('')))
      setKeyAdded(true)
      generatedValidKey = true
    }
    const newValue = newSegments
      .map((segment, index) => segment.padEnd(lengths[index], ' '))
      .join('')
    onChange(newValue)
    if (generatedValidKey || (
      i === 4 &&
      newSegments.every((segment, index) => segment.length === lengths[index]) &&
      newSegments[4] === String(checkDigit(newSegments.slice(0, 4).join('')))
    )) {
      onValidKey?.()
    }
    if (v.length === lengths[i] && i < 4) {
      refs[i + 1].current.focus()
      refs[i + 1].current.select()
    }
  }

  const handleKeyDown = (i, e) => {
    if (e.key === 'Backspace' && !segments[i] && i > 0) {
      refs[i - 1].current.focus()
    } else if (e.key === 'Enter') {
      onEnter?.()
    }
  }

  const segmentComplete = i => segments[i].trim().length === lengths[i]
  const segmentIsValid = i => {
    if (!segmentComplete(i)) return false
    if (i === 2) return isLoadableWagonType(segments[i])
    if (i === 4) {
      const precedingDigits = segments.slice(0, 4).join('')
      return precedingDigits.length === 11 && segments[i] === String(checkDigit(precedingDigits))
    }
    return true
  }
  const renderSegment = i => (
    <Fragment key={i}>
      {i === 4 && <span className="wagon-input-dash">-</span>}
      <input
        ref={refs[i]}
        autoFocus={autoFocus && i === (modalLayout ? firstIncompleteSegmentIndex : 0)}
        inputMode="numeric"
        value={segments[i].trim()}
        onChange={event => handleChange(i, event.target.value)}
        onKeyDown={e => handleKeyDown(i, e)}
        onFocus={e => e.target.select()}
        placeholder={'0'.repeat(lengths[i])}
        aria-label={i === 4 ? 'Clé de contrôle' : `Partie ${i + 1} du numéro de wagon`}
        className={`wagon-segment-${lengths[i]}${segmentComplete(i) ? segmentIsValid(i) ? ' wagon-segment-valid' : ' wagon-segment-invalid' : ''}${i === 4 && keyAdded ? ' wagon-key-added' : ''}`}
      />
    </Fragment>
  )

  return (
    <div className={`wagon-input-group${modalLayout ? ' wagon-input-group-modal' : ''}`}>
      {modalLayout ? (
        <>
          <div className="wagon-input-row">{[0, 1].map(renderSegment)}</div>
          <div className="wagon-input-row">{[2].map(renderSegment)}</div>
          <div className="wagon-input-row">{[3, 4].map(renderSegment)}</div>
        </>
      ) : (
        segments.map((_, i) => renderSegment(i))
      )}
    </div>
  )
}
