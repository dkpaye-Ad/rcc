import { DeviceModeIcon } from './AppIcons.jsx'

export const DEVICE_MODES = [
  { value: 'honeywell', label: 'Honeywell CN80' },
  { value: 'smartphone', label: 'Smartphone' },
  { value: 'tablet', label: 'Tablette' },
  { value: '3310', label: '3310' }
]

export default function DeviceModeDialog({ deviceMode, onChange, onConfirm, error }) {
  return (
    <div className="warning-modal-backdrop device-mode-backdrop">
      <section
        className="warning-modal device-mode-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="device-mode-title"
      >
        <h2 id="device-mode-title">Choisir l’appareil</h2>
        <div className="device-mode-options" role="group" aria-label="Type d’appareil">
          {DEVICE_MODES.map(mode => (
            <button
              key={mode.value}
              autoFocus={deviceMode === mode.value}
              type="button"
              className={`device-mode-choice-${mode.value}${deviceMode === mode.value ? ' primary' : ''}`}
              aria-label={mode.label}
              aria-pressed={deviceMode === mode.value}
              title={mode.label}
              onClick={() => onChange(mode.value)}
            >
              <DeviceModeIcon device={mode.value} />
            </button>
          ))}
        </div>
        {error && <p className="warning-modal-note" role="alert">{error}</p>}
        <div className="warning-modal-actions">
          <button className={`primary device-mode-continue-${deviceMode}`} type="button" onClick={onConfirm}>Continuer</button>
        </div>
      </section>
    </div>
  )
}
