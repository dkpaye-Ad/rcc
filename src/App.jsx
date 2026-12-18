import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import QRCode from 'qrcode'
import PdfWorker from 'pdfjs-dist/build/pdf.worker.mjs?worker'
import { validate, checkDigit, fmt, clean, isLoadableWagon, isLoadableWagonType, LOADABLE_WAGON_ERROR } from './uic.js'
import { findQrCoilMatches } from './qr-coil-search.js'

const API_BASE = `${import.meta.env.BASE_URL}api`
const DEPLOYMENT_TIMESTAMP = __DEPLOYMENT_TIMESTAMP__
const readAdminUsersResponse = async response => {
  const rawBody = await response.text()
  let result
  try {
    result = rawBody ? JSON.parse(rawBody) : null
  } catch {
    throw new Error(rawBody || `Réponse API invalide (${response.status}).`)
  }
  if (!response.ok) throw new Error(result?.error || `Requête impossible (${response.status}).`)
  return result
}
const MAX = 70
const MAX_WAGON_LOAD = 80
const WAGON_INACTIVITY_MS = 5 * 60 * 1000
const SESSION_IDLE_TIMEOUT_MS = 5 * 60 * 1000
const SESSION_ACTIVITY_THROTTLE_MS = 60 * 1000
const DUNKIRK_WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=51.0344&longitude=2.3768&current=weather_code,is_day&timezone=Europe%2FParis'
const RAIN_WEATHER_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82])
const SNOW_WEATHER_CODES = new Set([71, 73, 75, 77, 85, 86])
const weatherEffectForCode = code => SNOW_WEATHER_CODES.has(code)
  ? 'snow'
  : RAIN_WEATHER_CODES.has(code)
    ? 'rain'
    : null
const RAME_CONTROLS_INACTIVITY_MS = 60000
const RAME_RESTORE_DELAY_MS = 24 * 60 * 60 * 1000
const DEVICE_MODE_STORAGE_KEY = 'contrisson-device-mode'
const HONEYWELL_SEASONAL_PALETTE_STORAGE_KEY = 'contrisson-honeywell-seasonal-palette'
const SMARTPHONE_TYPOGRAPHY_STORAGE_KEY = 'contrisson-smartphone-typography'
const SMARTPHONE_FONT_SIZE_MIN = 16
const SMARTPHONE_FONT_SIZE_MAX = 72
const SMARTPHONE_FONT_SIZE_STEP = 2
const SMARTPHONE_FONT_WEIGHT_MIN = 400
const SMARTPHONE_FONT_WEIGHT_MAX = 2000
const SMARTPHONE_FONT_WEIGHT_STEP = 100
const DEFAULT_SMARTPHONE_TYPOGRAPHY = { fontSize: 20, fontWeight: 600 }
const USED_COIL_LIST_IDS_STORAGE_KEY = 'contrisson-used-coil-list-ids'
const PENDING_STATE_STORAGE_KEY = 'contrisson-pending-state'
const ADMIN_VISUAL_CLEAR_STORAGE_KEY = 'contrisson-admin-visual-clears'
const migrateLocalStorageKey = (legacyKey, currentKey) => {
  try {
    const legacyValue = window.localStorage.getItem(legacyKey)
    if (legacyValue === null) return
    if (window.localStorage.getItem(currentKey) === null) {
      window.localStorage.setItem(currentKey, legacyValue)
    }
    window.localStorage.removeItem(legacyKey)
  } catch (error) {
    console.error(`Impossible de migrer l’ancienne donnée locale ${legacyKey}.`, error)
  }
}
migrateLocalStorageKey('wagons-bobines-admin-visual-clears', ADMIN_VISUAL_CLEAR_STORAGE_KEY)
const DEVICE_MODES = [
  { value: 'honeywell', label: 'Honeywell CN80' },
  { value: 'smartphone', label: 'Smartphone' },
  { value: 'tablet', label: 'Tablette' },
  { value: '3310', label: '3310' }
]
const isHoneywellTerminal = () => /honeywell|cn80/i.test(window.navigator.userAgent || '')
const DeviceModeIcon = ({ device }) => device === 'honeywell'
  ? (
    <img
      className="device-mode-image device-mode-image-honeywell"
      src={`${import.meta.env.BASE_URL}icons/honeywell-scanner.png`}
      alt=""
      aria-hidden="true"
    />
  )
  : device === 'smartphone'
    ? (
      <img
        className="device-mode-image device-mode-image-smartphone"
        src={`${import.meta.env.BASE_URL}icons/smartphone.png`}
        alt=""
        aria-hidden="true"
      />
    )
    : device === 'tablet'
      ? (
      <svg className="device-mode-tablet" viewBox="0 0 32 18" aria-hidden="true" focusable="false">
        <rect x="1" y=".5" width="30" height="17" rx="2" />
        <path d="M3 2h26v14.625H3z" />
      </svg>
    )
      : (
      <img
        className="device-mode-image"
        src={`${import.meta.env.BASE_URL}icons/computer.png`}
        alt=""
        aria-hidden="true"
      />
      )
const readDeviceMode = () => {
  if (isHoneywellTerminal()) return 'honeywell'
  try {
    const savedMode = window.localStorage.getItem(DEVICE_MODE_STORAGE_KEY)
    return DEVICE_MODES.some(mode => mode.value === savedMode) ? savedMode : 'honeywell'
  } catch (error) {
    console.error('Impossible de lire le mode appareil enregistré.', error)
    return 'honeywell'
  }
}
const lockPortrait = () => {
  const orientation = window.screen?.orientation
  if (!orientation?.lock) return
  orientation.lock('portrait').catch(error => {
    console.warn('Impossible de verrouiller l’orientation portrait.', error)
  })
}
const readHoneywellSeasonalPalette = () => {
  try {
    return window.localStorage.getItem(HONEYWELL_SEASONAL_PALETTE_STORAGE_KEY) === 'true'
  } catch (error) {
    console.error('Impossible de lire la palette saisonnière.', error)
    return false
  }
}
const readSmartphoneTypography = () => {
  try {
    const stored = window.localStorage.getItem(SMARTPHONE_TYPOGRAPHY_STORAGE_KEY)
    if (!stored) return { ...DEFAULT_SMARTPHONE_TYPOGRAPHY }
    const value = JSON.parse(stored)
    const fontSize = Number(value?.fontSize)
    const fontWeight = Number(value?.fontWeight)
    return {
      fontSize: Number.isInteger(fontSize) && fontSize >= SMARTPHONE_FONT_SIZE_MIN && fontSize <= SMARTPHONE_FONT_SIZE_MAX
        ? fontSize
        : DEFAULT_SMARTPHONE_TYPOGRAPHY.fontSize,
      fontWeight: Number.isInteger(fontWeight) &&
        fontWeight >= SMARTPHONE_FONT_WEIGHT_MIN &&
        fontWeight <= SMARTPHONE_FONT_WEIGHT_MAX &&
        fontWeight % SMARTPHONE_FONT_WEIGHT_STEP === 0
        ? fontWeight
        : DEFAULT_SMARTPHONE_TYPOGRAPHY.fontWeight
    }
  } catch (error) {
    console.error('Impossible de lire les réglages de police Smartphone.', error)
    return { ...DEFAULT_SMARTPHONE_TYPOGRAPHY }
  }
}
const seasonForDate = date => {
  const month = date.getMonth()
  if (month >= 2 && month <= 4) return 'spring'
  if (month >= 5 && month <= 7) return 'summer'
  if (month >= 8 && month <= 10) return 'autumn'
  return 'winter'
}
const DeviceModeDialog = ({ deviceMode, onChange, onConfirm, error }) => (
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
const EMPTY_ADMIN_VISUAL_CLEARS = { historyClearedAt: null, wagons: false, lists: false }
const COILS_PER_PAGE = 50
const NEW_COIL_LIST = '__new_coil_list__'
const CLAIMED_DESSERTE_TAB_KEY = 'contrisson-open-claimed-desserte'
const readAdminVisualClears = () => {
  try {
    const saved = JSON.parse(window.localStorage.getItem(ADMIN_VISUAL_CLEAR_STORAGE_KEY) || '{}')
    const hasHistoryClearedAt = typeof saved.historyClearedAt === 'number'
      && Number.isFinite(saved.historyClearedAt)
    return {
      historyClearedAt: hasHistoryClearedAt ? saved.historyClearedAt : null,
      wagons: saved.wagons === true,
      lists: saved.lists === true,
      migrateLegacyHistoryClear: saved.history === true && !hasHistoryClearedAt
    }
  } catch {
    return { ...EMPTY_ADMIN_VISUAL_CLEARS, migrateLegacyHistoryClear: false }
  }
}
const coilCollator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })
const TrashIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5" />
  </svg>
)
const ClosedEyeIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" />
  </svg>
)
const PencilIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
  </svg>
)
const SaveIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 3h13l4 4v14H3V3h1Z" />
    <path d="M7 3v6h10V3M7 21v-8h10v8" />
  </svg>
)
const SavedIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12 2.5 2.5L16 9" />
  </svg>
)
const CoilListIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 5h16v14H4zM7 5v14m10-14v14M7 8h10M7 12h10M7 16h10" />
  </svg>
)
const ForkliftIcon = ({ weather, isNight }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 3v14m0-12h8l3 7m-6 0h8l2 3v3H6" />
    <path d="M16 8h4v10m-4-6h4M3 21h19" />
    <circle cx="7" cy="18" r="2" />
    <circle cx="16" cy="18" r="2" />
    {isNight && <path className="loading-moon" d="M20.5 1.5a3.5 3.5 0 1 0 1.2 6.8 4 4 0 0 1-1.2-6.8Z" />}
    {weather === 'rain' && (
      <g className="loading-weather-particles loading-weather-rain">
        <path className="loading-weather-particle" d="m15 1-.8 2" />
        <path className="loading-weather-particle loading-weather-particle-delay-1" d="m18.5 1-.8 2" />
        <path className="loading-weather-particle loading-weather-particle-delay-2" d="m22 1-.8 2" />
      </g>
    )}
    {weather === 'snow' && (
      <g className="loading-weather-particles loading-weather-snow">
        <path className="loading-weather-particle" d="M15.5 1v3m-1.5-1.5h3m-2.56-1.06 2.12 2.12m0-2.12-2.12 2.12" />
        <path className="loading-weather-particle loading-weather-particle-delay-1" d="M20 0v3m-1.5-1.5h3m-2.56-1.06 2.12 2.12m0-2.12-2.12 2.12" />
      </g>
    )}
  </svg>
)
const LocomotiveIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M3 17V9h3V5h3v4h5l5 4v4H3zM10 9v4h7M16 5h2v4" />
    <circle cx="7" cy="18" r="2" />
    <circle cx="17" cy="18" r="2" />
    <path d="M2 22h20" />
  </svg>
)
const NewRameIcon = () => (
  <svg viewBox="0 0 32 24" aria-hidden="true" focusable="false">
    <path d="M2 17V9h3V5h3v4h5l5 4v4H2zM8 9v4h7" />
    <circle cx="6" cy="18" r="2" />
    <circle cx="15" cy="18" r="2" />
    <path d="M25 5v8m-4-4h8" />
  </svg>
)
const CloseRameIcon = () => (
  <svg viewBox="0 0 32 24" aria-hidden="true" focusable="false">
    <path d="m2 8 9-5 9 5v2H2zM4 10v10m7-10v10m7-10v10M1 21h20" />
    <path d="M15 14h13m-4-4 4 4-4 4" />
  </svg>
)
const SeasonalPaletteIcon = ({ type }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {type === 'sun' && (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
      </>
    )}
    {type === 'cloud' && (
      <path d="M6 18h11a4 4 0 0 0 .4-8A5.5 5.5 0 0 0 7 8.5 4.75 4.75 0 0 0 6 18Z" />
    )}
    {type === 'snow' && (
      <>
        <path d="M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7" />
        <path d="m9 4 3 2 3-2m-6 16 3-2 3 2M4 10l3-1 1-3m12 11-3 1-1 3M4 14l3 1 1 3m12-8-3-1-1-3" />
      </>
    )}
    {type === 'leaf' && (
      <>
        <path d="M20 4C11 4 5 6 4 12c-1 5 4 8 8 6 5-2 7-8 8-14Z" />
        <path d="M4 20c3-5 7-8 12-11" />
      </>
    )}
  </svg>
)
const StationIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="m2 9 10-6 10 6M4 10h16v10H4zM2 22h20" />
    <path d="M7 13h4v4H7zm7 0h3v7h-3z" />
  </svg>
)
const HistoryScrollIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M7 3h12v17H7a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm0 0a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h12" />
    <path d="M9 7h7m-7 4h7" />
  </svg>
)
const LogoutIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M13 3H5v18h8M10 12h11m-4-4 4 4-4 4" />
  </svg>
)
const InstallIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4" />
  </svg>
)
const normalizeCoilReference = value => String(value ?? '').replace(/\s+/g, '').toLowerCase()
const newCoilListId = () => `list-${Date.now()}-${Math.random().toString(36).slice(2)}`
const newRameId = () => `rame-${Date.now()}-${Math.random().toString(36).slice(2)}`
const nextRameName = rames => {
  const nextNumber = rames.filter(rame => !rame.archived).reduce((maximum, rame) => {
    const match = /^Rame (\d+)$/i.exec(rame.name)
    return match ? Math.max(maximum, Number(match[1])) : maximum
  }, 0) + 1
  return `Rame ${nextNumber}`
}
const normalizeListText = value =>
  String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
const isRameOne = rame => normalizeListText(rame?.name) === 'RAME 1'
const isUserGeneratedRame = rame =>
  rame.desserteAvailable !== true &&
  rame.desserteAvailable !== false &&
  (rame.userGenerated === true ||
    /^RAME \d+$/.test(normalizeListText(rame.name)))
const isUsedDesserte = rame => rame.desserteUsed === true || rame.desserteAvailable === false
const isDesserteRame = rame =>
  rame.desserteAvailable === true || isUsedDesserte(rame) || isUserGeneratedRame(rame)
const uniqueActiveDesserteNames = rames => {
  const groups = new Map()
  rames.forEach((rame, index) => {
    if (rame.archived || !isDesserteRame(rame) || !rame.owner) return
    const baseName = String(rame.name ?? '').trim().replace(/@[a-z]+$/i, '').trim()
    const key = `${rame.owner}\u0000${normalizeListText(baseName)}`
    const group = groups.get(key) || []
    group.push({ id: rame.id, baseName, createdAt: Date.parse(rame.createdAt) || 0, index })
    groups.set(key, group)
  })
  const namesById = new Map()
  groups.forEach(group => {
    group.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id) || a.index - b.index)
    group.forEach((rame, index) => {
      const suffixIndex = index - 1
      if (suffixIndex < 0) {
        namesById.set(rame.id, rame.baseName)
        return
      }
      let value = suffixIndex + 1
      let suffix = ''
      while (value > 0) {
        value--
        suffix = String.fromCharCode(97 + value % 26) + suffix
        value = Math.floor(value / 26)
      }
      namesById.set(rame.id, `${rame.baseName}@${suffix}`)
    })
  })
  let changed = false
  const next = rames.map(rame => {
    const name = namesById.get(rame.id)
    if (!name || name === rame.name) return rame
    changed = true
    return { ...rame, name }
  })
  return changed ? next : rames
}
const coilLotBase = (lot, suffix) => {
  if (lot == null) return null
  const value = String(lot)
  return suffix && value.endsWith(suffix) ? value.slice(0, -suffix.length) : value
}
const normalizeNewListName = value =>
  normalizeListText(value).replace(/[^A-Z0-9]/g, '')
const initialActiveRameId = (rames, preferredId) => {
  const activeRames = rames.filter(rame => !rame.archived && !rame.desserteAvailable)
  if (!activeRames.some(rame => rame.id === preferredId)) {
    const rame1 = activeRames.find(rame => normalizeListText(rame.name) === 'RAME 1')
    if (rame1) return rame1.id
  }
  return activeRames.some(rame => rame.id === preferredId)
    ? preferredId
    : activeRames[0]?.id || ''
}
const reorderSelectedWagons = (wagons, orderedNums) => {
  const selectedByNum = new Map(wagons.filter(w => w.selected === true).map(w => [w.num, w]))
  let index = 0
  return wagons.map(w => w.selected === true ? selectedByNum.get(orderedNums[index++]) : w)
}
const captureRameSnapshot = (data, previousSnapshot = {}) => {
  const wagons = data.wagons.filter(wagon => wagon.selected === true)
  const wagonNums = new Set(wagons.map(wagon => wagon.num))
  return {
    wagons: wagons.map(wagon => ({ ...wagon, coils: [...wagon.coils] })),
    coils: data.coils.filter(coil => wagonNums.has(coil.wagonNum)).map(coil => ({ ...coil })),
    ...(previousSnapshot?.exportedAt ? { exportedAt: previousSnapshot.exportedAt } : {}),
    ...(Array.isArray(previousSnapshot?.exportedCoilIds)
      ? { exportedCoilIds: [...previousSnapshot.exportedCoilIds] }
      : {})
  }
}
const rameHasWagons = (rame, state) => {
  if (rame.id === state.activeRameId) return state.wagons.some(wagon => wagon.selected === true)
  return (Array.isArray(rame.snapshot?.wagons) && rame.snapshot.wagons.length > 0)
    || (Array.isArray(rame.snapshot?.coils) && rame.snapshot.coils.length > 0)
}
const rameHasCoils = (rame, state) => {
  if (rame.id === state.activeRameId) {
    return state.wagons.some(wagon => wagon.selected === true && Array.isArray(wagon.coils) && wagon.coils.length > 0)
  }
  return (Array.isArray(rame.snapshot?.coils) && rame.snapshot.coils.length > 0)
    || (Array.isArray(rame.snapshot?.wagons)
      && rame.snapshot.wagons.some(wagon => Array.isArray(wagon.coils) && wagon.coils.length > 0))
}
const rameLoadingStats = (rame, state, useActiveRame = true) => {
  const isActive = useActiveRame && rame.id === state.activeRameId
  const wagons = isActive
    ? state.wagons.filter(wagon => wagon.selected === true)
    : Array.isArray(rame.snapshot?.wagons) ? rame.snapshot.wagons : []
  const coilById = new Map(
    [...state.coils, ...(Array.isArray(rame.snapshot?.coils) ? rame.snapshot.coils : [])]
      .map(coil => [coil.id, coil])
  )
  let coilWeight = 0
  let coilWeightComplete = true
  let coilCount = 0
  wagons.forEach(wagon => {
    const coilIds = Array.isArray(wagon.coils) ? wagon.coils : []
    coilCount += coilIds.length
    coilIds.forEach(id => {
      const weight = Number(coilById.get(id)?.weight)
      if (!Number.isFinite(weight)) {
        coilWeightComplete = false
        return
      }
      coilWeight += weight
    })
  })
  const tareWeightComplete = wagons.every(wagon =>
    wagon.tare != null && Number.isFinite(Number(wagon.tare))
  )
  const tareWeight = wagons.reduce((sum, wagon) => sum + Number(wagon.tare), 0)
  const totalCoilWeight = coilWeightComplete ? r3(coilWeight) : null
  return {
    wagonCount: wagons.length,
    coilCount,
    coilWeight: totalCoilWeight,
    grossWeight: totalCoilWeight != null && tareWeightComplete
      ? r3(totalCoilWeight + tareWeight)
      : null
  }
}
const emptyActiveRames = state => state.rames.filter(rame =>
  !rame.archived && !rame.desserteAvailable && !rameHasWagons(rame, state)
)
const removeEmptyActiveRames = (state, idsToRemove, preferredKeepId = '') => {
  const removableIds = new Set(
    emptyActiveRames(state)
      .filter(rame => rame.id !== preferredKeepId && idsToRemove.has(rame.id))
      .map(rame => rame.id)
  )
  const activeRames = state.rames.filter(rame => !rame.archived && !rame.desserteAvailable)
  if (activeRames.every(rame => removableIds.has(rame.id))) {
    const fallbackRame = activeRames.find(rame => rame.id === preferredKeepId) || activeRames[0]
    if (fallbackRame) removableIds.delete(fallbackRame.id)
  }
  const remainingRames = state.rames.filter(rame => !removableIds.has(rame.id))
  const remainingActiveRames = remainingRames.filter(rame => !rame.archived)
  if (!remainingActiveRames.length) return state
  const activeRameId = remainingActiveRames.some(rame => rame.id === state.activeRameId)
    ? state.activeRameId
    : remainingActiveRames[0].id
  return { ...state, rames: remainingRames, activeRameId }
}
const restoreRameSnapshot = (data, snapshot) => {
  const savedWagons = Array.isArray(snapshot?.wagons) ? snapshot.wagons : []
  const savedCoils = Array.isArray(snapshot?.coils) ? snapshot.coils : []
  const savedWagonsByNum = new Map(savedWagons.map(wagon => [wagon.num, wagon]))
  const currentWagonNums = new Set(data.wagons.map(wagon => wagon.num))
  const wagons = data.wagons.map(wagon => {
    const saved = savedWagonsByNum.get(wagon.num)
    const savedTare = saved?.tare == null ? null : toTareTonnes(saved.tare)
    return saved
      ? {
          ...wagon,
          ...saved,
          tare: Number.isFinite(savedTare) ? savedTare : null,
          selected: true,
          coils: Array.isArray(saved.coils) ? [...saved.coils] : []
        }
      : { ...wagon, selected: false, coils: [] }
  })
  savedWagons.forEach(wagon => {
    if (!currentWagonNums.has(wagon.num)) {
      const tare = wagon.tare == null ? null : toTareTonnes(wagon.tare)
      wagons.push({
        ...wagon,
        tare: Number.isFinite(tare) ? tare : null,
        selected: true,
        coils: Array.isArray(wagon.coils) ? [...wagon.coils] : []
      })
    }
  })
  const savedCoilsById = new Map(savedCoils.map(coil => [coil.id, coil]))
  const savedWagonByCoilId = new Map(
    savedWagons.flatMap(wagon => (wagon.coils || []).map(id => [id, wagon.num]))
  )
  const currentCoilIds = new Set(data.coils.map(coil => coil.id))
  const validListIds = new Set([
    ...data.coilLists.map(list => list.id),
    ...(data.archivedCoilLists || []).map(list => list.id)
  ])
  const fallbackListId = data.coilLists.some(list => list.id === data.activeCoilListId)
    ? data.activeCoilListId
    : data.coilLists[0]?.id
  const restoredCoil = (saved, current = {}) => {
    const wagonNum = saved.wagonNum || savedWagonByCoilId.get(saved.id) || null
    return {
      ...current,
      ...saved,
      listId: validListIds.has(saved.listId) ? saved.listId : fallbackListId,
      wagonNum,
      loadedAt: wagonNum ? saved.loadedAt || new Date().toISOString() : null
    }
  }
  const coils = data.coils.map(coil => {
    const saved = savedCoilsById.get(coil.id)
    return saved ? restoredCoil(saved, coil) : { ...coil, loadedAt: null, wagonNum: null }
  })
  savedCoils.forEach(coil => {
    if (!currentCoilIds.has(coil.id)) coils.push(restoredCoil(coil))
  })
  return { wagons, coils }
}
const COIL_FIELDS = [
  { value: '', label: 'Aucun' },
  { value: 'rank', label: 'Rang' },
  { value: 'reference', label: 'Référence' },
  { value: 'weight', label: 'Poids' },
  { value: 'boat', label: 'Bateau / Groupe' },
  { value: 'width', label: 'Largeur' },
  { value: 'lot', label: 'Lot' }
]
const r3 = n => Math.round(n * 1000) / 1000
const toNum = v => {
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}
const normalizeTonneInput = value =>
  String(value ?? '').trim().replace(/^(\d{2})T(\d{3})$/i, '$1.$2')
const formatTonneInput = (value, parseInput) => {
  const tonnes = parseInput(normalizeTonneInput(value))
  return Number.isFinite(tonnes) ? tonnes.toFixed(3).replace('.', 'T') : String(value ?? '')
}
const inputTonnesForFeedback = value => {
  const tonnes = toNum(value)
  return tonnes >= 1000 ? tonnes / 1000 : tonnes
}
const focusAfterFiveDigits = (value, nextFieldRef) => {
  if (String(value ?? '').replace(/\D/g, '').length >= 5) nextFieldRef.current?.focus()
}
const toTareTonnes = value => {
  let tare = toNum(value)
  if (tare >= 16000 && tare <= 24000) tare /= 1000
  return tare >= 16 && tare <= 24 ? r3(tare) : NaN
}
const parseTareInput = value => {
  const input = String(value ?? '').trim()
  if (!/^(?:\d{2}[.,]\d{3}|\d{5})$/.test(input)) return NaN
  return toTareTonnes(input)
}
const tareInputTonnesForFeedback = value => {
  const input = String(value ?? '').trim()
  if (!/^(?:\d{2}[.,]\d{3}|\d{5})$/.test(input)) return NaN
  return inputTonnesForFeedback(input)
}
const toLoadTonnes = value => {
  let load = toNum(value)
  if (load >= 1000) load /= 1000
  return load > 0 && load <= MAX_WAGON_LOAD ? r3(load) : NaN
}
const parseLoadInput = value => {
  const input = String(value ?? '').trim()
  if (!/^(?:\d{5}|\d{2}[.,]\d{3})$/.test(input)) return NaN
  return toLoadTonnes(input)
}
const loadInputTonnesForFeedback = value => {
  const input = String(value ?? '').trim()
  if (!/^(?:\d{5}|\d{2}[.,]\d{3})$/.test(input)) return NaN
  return inputTonnesForFeedback(input)
}
const toTonnes = (value, header) => {
  let weight = toNum(value)
  if (!(weight > 0)) return NaN
  if (/kg/i.test(String(header)) || weight > 1000) weight /= 1000
  return r3(weight)
}
const findCol = (head, re, fallback) => {
  const i = head.findIndex(h => re.test(String(h)))
  return i >= 0 ? i : fallback
}
const headersFor = (rows, rowIndex, columnCount) =>
  Array.from({ length: columnCount }, (_, i) => String(rows[rowIndex]?.[i] ?? '').trim() || `Colonne ${i + 1}`)
const inferCoilFields = headers => {
  const used = new Set()
  return headers.map(header => {
    const h = String(header).toLowerCase()
    const field = /rang|rank|ordre/.test(h) ? 'rank'
      : /reference|référence|ref|bobine|coil|article|identifiant|\bid\b/.test(h) ? 'reference'
        : /poids|weight|masse|tonn|kg|net/.test(h) ? 'weight'
          : /bateau|boat|navire|vessel|groupe/.test(h) ? 'boat'
          : /largeur|width/.test(h) ? 'width'
            : /lot|batch/.test(h) ? 'lot' : ''
    if (!field || used.has(field)) return ''
    used.add(field)
    return field
  })
}
const compareValues = (a, b) => {
  if (a == null || a === '') return b == null || b === '' ? 0 : 1
  if (b == null || b === '') return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return coilCollator.compare(String(a), String(b))
}
const hasCell = row => row.some(value => String(value ?? '').trim() !== '')
const formatLoadedAt = value => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('fr-FR')
}
const rameRestoreExpiresAt = rame => {
  const archivedAt = Date.parse(rame.archivedAt || '')
  return Number.isFinite(archivedAt) ? archivedAt + RAME_RESTORE_DELAY_MS : Infinity
}
const previewRowsFromCsv = csv => {
  const workbook = csv.trim() ? XLSX.read(csv, { type: 'string', raw: true }) : { SheetNames: [] }
  const rows = workbook.SheetNames.length
    ? XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: '' })
    : [['']]
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const sourceRows = rows.map(row => Array.from({ length: columnCount }, (_, i) => row[i] ?? ''))
  const headers = headersFor(sourceRows, 0, columnCount)
  return {
    sourceRows,
    headers,
    reviewing: false,
    columnVisible: Array(columnCount).fill(false),
    showHiddenColumns: true,
    mappings: inferCoilFields(headers),
    includedRows: sourceRows.map((row, i) => i !== 0 && hasCell(row)),
    showHiddenRows: false,
    weightOverrides: {},
    sortColumn: null,
    sortDirection: 'asc'
  }
}
async function readRows(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
}

const WAGON_IMPORT_FIELDS = [
  { value: '', label: 'Ignorer cette colonne' },
  { value: 'num', label: 'N° du Véhicule/UTI' },
  { value: 'rank', label: 'Rang (ZA)' },
  { value: 'tare', label: 'Masse brute (t)' }
]
const normalizeImportHeader = value =>
  String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
const inferWagonImportFields = headers => {
  const used = new Set()
  return headers.map(header => {
    const normalized = normalizeImportHeader(header)
    const field = /vehicule|vehicle|uti|wagon|numero/.test(normalized) ? 'num'
      : /rang|za/.test(normalized) ? 'rank'
        : /massebrute|masse|poids|tare/.test(normalized) ? 'tare'
          : ''
    if (!field || used.has(field)) return ''
    used.add(field)
    return field
  })
}
const readPdfWagonRows = async file => {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerPort ??= new PdfWorker()
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const rows = []
  try {
    const document = await loadingTask.promise
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      const sourceItems = content.items.filter(item => typeof item.str === 'string' && item.str.trim())
      const items = sourceItems
        .map(item => ({ text: item.str.trim(), x: item.transform?.[4] || 0, y: item.transform?.[5] || 0 }))
        .sort((a, b) => b.y - a.y || a.x - b.x)
      const textLines = []
      let textLine = []
      sourceItems.forEach(sourceItem => {
        const item = {
          text: sourceItem.str.trim(),
          x: sourceItem.transform?.[4] || 0,
          y: sourceItem.transform?.[5] || 0
        }
        textLine.push(item)
        if (sourceItem.hasEOL) {
          textLine.sort((a, b) => a.x - b.x)
          textLines.push({ y: item.y, items: textLine })
          textLine = []
        }
      })
      if (textLine.length) {
        textLine.sort((a, b) => a.x - b.x)
        textLines.push({ y: textLine.at(-1).y, items: textLine })
      }
      const lines = []
      items.forEach(item => {
        const line = lines[lines.length - 1]
        if (line && Math.abs(line.y - item.y) <= 8) {
          line.items.push(item)
        } else {
          lines.push({ y: item.y, items: [item] })
        }
      })
      lines.forEach(line => line.items.sort((a, b) => a.x - b.x))
      const extractedRows = new Set()
      const candidateLines = lines.concat(textLines)
      candidateLines.forEach(line => {
        const parts = line.items
          .map(item => item.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
          .split(' ')
        for (let start = 0; start < parts.length; start++) {
          let vehicleEnd = -1
          let vehicle = ''
          for (let end = start; end < Math.min(parts.length, start + 5); end++) {
            const candidate = validate(parts.slice(start, end + 1).join(''))
            if (candidate.ok) {
              vehicleEnd = end
              vehicle = candidate.digits
              break
            }
          }
          if (vehicleEnd < 0 || start === 0) continue
          const rank = parts[start - 1]
          const statusIndex = parts.findIndex((part, index) =>
            index > vehicleEnd && index <= vehicleEnd + 8 && /^[VC]$/i.test(part)
          )
          const mass = statusIndex >= 0 ? parts[statusIndex + 1] || '' : ''
          if (/^\d{1,3}$/.test(rank) && /^\d+(?:[,.]\d+)?$/.test(mass)) {
            const rowKey = `${rank}|${vehicle}|${mass}`
            if (!extractedRows.has(rowKey)) {
              extractedRows.add(rowKey)
              rows.push([rank, vehicle, mass])
            }
            start = vehicleEnd
          }
        }
      })
      await page.cleanup()
    }
  } finally {
    await loadingTask.destroy()
  }
  if (!rows.length) throw new Error('Aucune ligne de wagon reconnue. Chaque ligne doit contenir le rang, le numéro UTI, l’état V/C et la tare.')
  return [['Rang', 'N° du Véhicule/UTI', 'Masse brute (t)'], ...rows]
}

function WagonInput({ value, onChange, onEnter, onValidKey, autoFocus = false, modalLayout = false }) {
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

export default function App() {
  const [currentUser, setCurrentUser] = useState('')
  const [deviceMode, setDeviceMode] = useState(readDeviceMode)
  const [deviceModeDraft, setDeviceModeDraft] = useState(deviceMode)
  const [devicePickerOpen, setDevicePickerOpen] = useState(() => !isHoneywellTerminal())
  const [deviceModeError, setDeviceModeError] = useState('')
  const isHoneywellDevice = deviceMode === 'honeywell'
  const isSmartphoneDevice = deviceMode === 'smartphone'
  const isSmartphoneLogin = isSmartphoneDevice && !currentUser
  const is3310Device = deviceMode === '3310'
  const isLoadingAddModal = isHoneywellDevice || isSmartphoneDevice
  const [honeywellWeatherEffect, setHoneywellWeatherEffect] = useState(null)
  const [honeywellIsNight, setHoneywellIsNight] = useState(false)
  const [seasonalPaletteEnabled, setSeasonalPaletteEnabled] = useState(readHoneywellSeasonalPalette)
  const [smartphoneTypography, setSmartphoneTypography] = useState(readSmartphoneTypography)
  const [smartphoneSettingsOpen, setSmartphoneSettingsOpen] = useState(false)
  const [smartphoneTypographyError, setSmartphoneTypographyError] = useState('')
  const smartphoneTypographyStyle = isSmartphoneDevice ? {
    zoom: smartphoneTypography.fontSize / DEFAULT_SMARTPHONE_TYPOGRAPHY.fontSize,
    '--smartphone-font-weight': Math.min(smartphoneTypography.fontWeight, 1000),
    '--smartphone-font-stroke': `${Math.max(0, smartphoneTypography.fontWeight - 1000) / 1000}px`
  } : undefined
  const [seasonalPaletteIcon] = useState(() => ['sun', 'cloud', 'snow', 'leaf'][Math.floor(Math.random() * 4)])
  const [authChecking, setAuthChecking] = useState(true)
  const [loginUsername, setLoginUsername] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [smartphoneKeyboardEnabled, setSmartphoneKeyboardEnabled] = useState(false)
  const loginUsernameRef = useRef(null)
  const loginPasswordRef = useRef(null)
  const appKeyboardRootRef = useRef(null)
  const [loginError, setLoginError] = useState('')
  const [loginWarning, setLoginWarning] = useState('')
  const [sessionEndedByServer, setSessionEndedByServer] = useState(false)
  const [sessionIdleCountdown, setSessionIdleCountdown] = useState(null)
  const [smartphoneKeyboardOpen, setSmartphoneKeyboardOpen] = useState(false)
  const smartphoneViewportHeightRef = useRef(Math.max(window.visualViewport?.height ?? 0, window.innerHeight))
  const stateRevisionsRef = useRef({})
  const inventoryRevisionRef = useRef(0)
  const pendingStateStorageKey = currentUser
    ? `${PENDING_STATE_STORAGE_KEY}-${currentUser}`
    : ''
  const usedCoilListIdsStorageKey = currentUser
    ? `${USED_COIL_LIST_IDS_STORAGE_KEY}-${currentUser}`
    : ''
  const [data, setData] = useState({
    wagons: [], archivedWagons: [], coils: [], archivedCoils: [], coilLists: [], archivedCoilLists: [], activeCoilListId: '',
    usedCoilListIds: [], rames: [], activeRameId: ''
  })
  const [availableDessertes, setAvailableDessertes] = useState([])
  const availableDessertesRefreshVersion = useRef(0)
  const availableDesserteNameOverridesRef = useRef(new Map())
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState('')
  const [tab, setTab] = useState(() => {
    try {
      const shouldOpenLoading = window.sessionStorage.getItem(CLAIMED_DESSERTE_TAB_KEY) === 'true'
      window.sessionStorage.removeItem(CLAIMED_DESSERTE_TAB_KEY)
      return shouldOpenLoading ? 'chargement' : 'bobines'
    } catch {
      return 'bobines'
    }
  })
  const [claimingDesserteId, setClaimingDesserteId] = useState('')
  const [selectedDesserteId, setSelectedDesserteId] = useState('')
  const [msg, setMsg] = useState('')
  const [adminVisualClears, setAdminVisualClears] = useState(readAdminVisualClears)
  const [adminAuthenticated, setAdminAuthenticated] = useState(false)
  const [adminUsers, setAdminUsers] = useState([])
  const [adminUsersLoading, setAdminUsersLoading] = useState(false)
  const [adminUsersError, setAdminUsersError] = useState('')
  const [adminUserSaving, setAdminUserSaving] = useState('')
  const [canInstallApp, setCanInstallApp] = useState(false)
  const [appInstalled, setAppInstalled] = useState(() =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true
  )
  const [showInstallHelp, setShowInstallHelp] = useState(false)
  const [selectedHistoryForDeletion, setSelectedHistoryForDeletion] = useState([])
  const [startupEmptyRameIds, setStartupEmptyRameIds] = useState([])
  const [newNum, setNewNum] = useState('')
  const [newTare, setNewTare] = useState('')
  const newTareRef = useRef(null)
  const [newMaxLoad, setNewMaxLoad] = useState('')
  const newMaxLoadRef = useRef(null)
  const newValidateRef = useRef(null)
  const [showCreate, setShowCreate] = useState(false)
  const [maxLoadDrafts, setMaxLoadDrafts] = useState({})
  const [tareDrafts, setTareDrafts] = useState({})
  const [editingWagons, setEditingWagons] = useState(() => new Set())
  const [pendingWagonMaxLoad, setPendingWagonMaxLoad] = useState(null)
  const [pendingConfirmation, setPendingConfirmation] = useState(null)
  const [collapsedWagons, setCollapsedWagons] = useState(() => new Set())
  const [loadingNum, setLoadingNum] = useState('')
  const [loadingTare, setLoadingTare] = useState('')
  const loadingTareRef = useRef(null)
  const focusLoadingTareAfterValidNumber = useRef(false)
  const [loadingMaxLoad, setLoadingMaxLoad] = useState('')
  const loadingMaxLoadRef = useRef(null)
  const loadingValidateRef = useRef(null)
  const [now, setNow] = useState(Date.now())
  const [coilImportProgress, setCoilImportProgress] = useState('')
  const [showLoadingAdd, setShowLoadingAdd] = useState(false)
  const [loadingAddPosition, setLoadingAddPosition] = useState('top')
  const [rameControlsExpanded, setRameControlsExpanded] = useState(false)
  const [q, setQ] = useState('')
  const [coilPage, setCoilPage] = useState(0)
  const [showNewCoilListForm, setShowNewCoilListForm] = useState(false)
  const [coilListFramesOpen, setCoilListFramesOpen] = useState({})
  const [showMergeCoilLists, setShowMergeCoilLists] = useState(false)
  const [mergeCoilListIds, setMergeCoilListIds] = useState([])
  const [mergeShipName, setMergeShipName] = useState('')
  const [mergeLotSuffix, setMergeLotSuffix] = useState('')
  const [newShipName, setNewShipName] = useState('')
  const [newLotSuffix, setNewLotSuffix] = useState('')
  const [editingRameId, setEditingRameId] = useState('')
  const [editedRameName, setEditedRameName] = useState('')
  const [rameRenameError, setRameRenameError] = useState('')
  const [editingCoilListId, setEditingCoilListId] = useState('')
  const [editedShipName, setEditedShipName] = useState('')
  const [editedLotSuffix, setEditedLotSuffix] = useState('')
  const [editedBoatGroups, setEditedBoatGroups] = useState([])
  const [wagonSearch, setWagonSearch] = useState('')
  const [coilSearch, setCoilSearch] = useState({})
  const [coilSearchFocused, setCoilSearchFocused] = useState({})
  const [historyQrEnabled, setHistoryQrEnabled] = useState(false)
  const [historyQrSearch, setHistoryQrSearch] = useState('')
  const [historyQrSelectedListIds, setHistoryQrSelectedListIds] = useState([])
  const [historyQrChosenCoilId, setHistoryQrChosenCoilId] = useState('')
  const [historyQrImage, setHistoryQrImage] = useState('')
  const [historyQrError, setHistoryQrError] = useState('')
  const [activeCoilSuggestion, setActiveCoilSuggestion] = useState({})
  const [wagonImport, setWagonImport] = useState(null)
  const [wagonImportProgress, setWagonImportProgress] = useState('')
  const [coilImport, setCoilImport] = useState(null)
  const [canUndoCoilImport, setCanUndoCoilImport] = useState(false)
  const [promptColumnIndex, setPromptColumnIndex] = useState(null)
  const [coilSort, setCoilSort] = useState({ key: 'id', direction: 'asc' })
  const coilRef = useRef()
  const historyQrSearchRef = useRef(null)
  const coilImportTargetListRef = useRef('')
  const activeCoilListFrameRef = useRef(null)
  const wagRef = useRef()
  const pdfWagRef = useRef()
  const coilWorkbookRef = useRef(null)
  const coilImportUndoRef = useRef(null)
  const coilImportHistoryOpen = useRef(false)
  const refreshAfterSave = useRef(false)
  const latestStateJson = useRef('')
  const latestDataRef = useRef(data)
  const usedCoilListOwnerRef = useRef('')
  const stateSaveQueueRef = useRef(Promise.resolve())
  const installPromptRef = useRef(null)
  const wagonInactivityTimers = useRef(new Map())
  const rameControlsTimer = useRef(null)
  const autoOpenedEmptyRameRef = useRef('')
  const hasSelectedActiveRame = data.rames.some(rame => {
    if (
      rame.id !== data.activeRameId ||
      rame.archived ||
      rame.desserteAvailable ||
      (currentUser !== 'bob0' && rame.owner !== currentUser)
    ) return false
    const isLoadable = !isUserGeneratedRame(rame) || rame.desserteUsed !== false
    if (isLoadable) return true
    return isRameOne(rame) && !data.rames.some(other =>
      other.id !== rame.id &&
      !other.archived &&
      !other.desserteAvailable &&
      other.owner === rame.owner &&
      (!isUserGeneratedRame(other) || other.desserteUsed !== false)
    )
  })

  useLayoutEffect(() => {
    const root = appKeyboardRootRef.current
    if (!root || authChecking || !isSmartphoneDevice) return

    const nonTextInputTypes = new Set([
      'button', 'checkbox', 'color', 'date', 'datetime-local', 'file', 'hidden',
      'image', 'month', 'radio', 'range', 'reset', 'submit', 'time', 'week'
    ])
    const originalInputModes = new Map()
    const updateInputModes = () => {
      root.querySelectorAll('input, textarea').forEach(input => {
        if (input instanceof HTMLInputElement && nonTextInputTypes.has(input.type)) return
        if (!originalInputModes.has(input)) {
          originalInputModes.set(input, input.getAttribute('inputmode'))
        }
        const isLoginField = Boolean(input.closest('.user-login'))
        const isWagonAddField = Boolean(input.closest('.loading-add-modal'))
        const inputMode = isWagonAddField
          ? originalInputModes.get(input)
          : isLoginField
          ? 'text'
          : !smartphoneKeyboardEnabled
          ? 'none'
          : 'numeric'
        if (inputMode == null) input.removeAttribute('inputmode')
        else input.setAttribute('inputmode', inputMode)
      })
    }

    updateInputModes()
    if (!currentUser && smartphoneKeyboardEnabled) loginUsernameRef.current?.focus()
    const observer = new MutationObserver(updateInputModes)
    observer.observe(root, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      originalInputModes.forEach((inputMode, input) => {
        if (!input.isConnected) return
        if (inputMode === null) input.removeAttribute('inputmode')
        else input.setAttribute('inputmode', inputMode)
      })
    }
  }, [authChecking, currentUser, isSmartphoneDevice, smartphoneKeyboardEnabled])

  useLayoutEffect(() => {
    const root = appKeyboardRootRef.current
    const viewport = window.visualViewport
    if (!root || !viewport || !isSmartphoneDevice || !showLoadingAdd) return
    const updateViewportSize = () => {
      root.style.setProperty('--smartphone-visual-viewport-height', `${viewport.height}px`)
      root.style.setProperty('--smartphone-visual-viewport-offset-top', `${viewport.offsetTop}px`)
      const referenceHeight = Math.max(smartphoneViewportHeightRef.current, window.innerHeight)
      setSmartphoneKeyboardOpen(referenceHeight - viewport.height > 120)
    }
    updateViewportSize()
    viewport.addEventListener('resize', updateViewportSize)
    viewport.addEventListener('scroll', updateViewportSize)
    return () => {
      viewport.removeEventListener('resize', updateViewportSize)
      viewport.removeEventListener('scroll', updateViewportSize)
      root.style.removeProperty('--smartphone-visual-viewport-height')
      root.style.removeProperty('--smartphone-visual-viewport-offset-top')
      setSmartphoneKeyboardOpen(false)
    }
  }, [isSmartphoneDevice, showLoadingAdd])

  useLayoutEffect(() => {
    const modal = appKeyboardRootRef.current?.querySelector('.loading-add-modal')
    if (!modal || !isSmartphoneDevice || !showLoadingAdd) return
    const fitInputFonts = () => {
      modal.querySelectorAll('input[class*="wagon-segment-"]').forEach(input => {
        const bounds = input.getBoundingClientRect()
        if (!bounds.width || !bounds.height) return
        const style = window.getComputedStyle(input)
        const horizontalSpace = bounds.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 4
        const verticalSpace = bounds.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 4
        const maxChars = input.maxLength > 0 ? input.maxLength : (input.value || input.placeholder).length
        const fittedFontSize = Math.min(
          verticalSpace * 0.85,
          horizontalSpace / (Math.max(1, maxChars) * 0.56)
        )
        const fontSize = Math.floor(fittedFontSize)
        if (fontSize > 0 && input.style.fontSize !== `${fontSize}px`) {
          input.style.fontSize = `${fontSize}px`
        }
      })
    }
    const resizeObserver = new ResizeObserver(fitInputFonts)
    const observeInputs = () => {
      modal.querySelectorAll('input[class*="wagon-segment-"]').forEach(input => {
        resizeObserver.observe(input)
      })
      fitInputFonts()
    }
    resizeObserver.observe(modal)
    const mutationObserver = new MutationObserver(observeInputs)
    mutationObserver.observe(modal, { childList: true, subtree: true })
    modal.addEventListener('input', fitInputFonts)
    observeInputs()
    return () => {
      mutationObserver.disconnect()
      resizeObserver.disconnect()
      modal.removeEventListener('input', fitInputFonts)
      modal.querySelectorAll('input[class*="wagon-segment-"]').forEach(input => {
        input.style.removeProperty('font-size')
      })
    }
  }, [isSmartphoneDevice, showLoadingAdd])

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('cn80-viewport', isHoneywellDevice)
    return () => document.documentElement.classList.remove('cn80-viewport')
  }, [isHoneywellDevice])

  useEffect(() => {
    const manifestLink = document.querySelector('link[rel="manifest"]')
    if (!manifestLink) return
    manifestLink.href = `${import.meta.env.BASE_URL}${isHoneywellDevice
      ? 'manifest-honeywell.webmanifest'
      : 'manifest.webmanifest'}`
  }, [isHoneywellDevice])

  useEffect(() => {
    const retryPortraitLock = () => {
      if (document.visibilityState === 'visible') lockPortrait()
    }
    lockPortrait()
    document.addEventListener('visibilitychange', retryPortraitLock)
    window.addEventListener('orientationchange', retryPortraitLock)

    return () => {
      document.removeEventListener('visibilitychange', retryPortraitLock)
      window.removeEventListener('orientationchange', retryPortraitLock)
    }
  }, [])

  useEffect(() => {
    if (!isHoneywellDevice || !currentUser) {
      setHoneywellWeatherEffect(null)
      return
    }

    let active = true
    let pendingRequest
    const refreshWeather = async () => {
      pendingRequest?.abort()
      const request = new AbortController()
      pendingRequest = request
      try {
        const response = await fetch(DUNKIRK_WEATHER_URL, {
          cache: 'no-store',
          signal: request.signal
        })
        if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`)
        const forecast = await response.json()
        const weatherCode = forecast?.current?.weather_code
        if (!Number.isInteger(weatherCode)) throw new Error('Current weather code is missing')
        const isDay = forecast?.current?.is_day
        if (isDay !== 0 && isDay !== 1) throw new Error('Current day/night status is missing')
        if (active) {
          setHoneywellWeatherEffect(weatherEffectForCode(weatherCode))
          setHoneywellIsNight(isDay === 0)
        }
      } catch (error) {
        if (request.signal.aborted) return
        console.error('Impossible de récupérer la météo de Dunkerque.', error)
        if (active) {
          setHoneywellWeatherEffect(null)
          setHoneywellIsNight(false)
        }
      }
    }
    refreshWeather()
    const refreshTimer = window.setInterval(refreshWeather, 15 * 60 * 1000)
    return () => {
      active = false
      clearInterval(refreshTimer)
      pendingRequest?.abort()
    }
  }, [isHoneywellDevice, currentUser])

  useEffect(() => {
    if (!isHoneywellDevice || !currentUser) return
    const wakeLockApi = navigator.wakeLock
    if (!wakeLockApi?.request) {
      const error = new Error('Screen Wake Lock API is unavailable')
      console.error('Impossible de désactiver la mise en veille.', error)
      setMsg('Ce navigateur ne prend pas en charge l’anti-veille. Réglez la mise en veille dans les paramètres de l’appareil Honeywell.')
      return
    }

    let active = true
    let requesting = false
    let wakeLock = null
    let warned = false
    const requestWakeLock = async () => {
      if (!active || document.visibilityState !== 'visible' || requesting || (wakeLock && !wakeLock.released)) return
      requesting = true
      try {
        const lock = await wakeLockApi.request('screen')
        if (!active) {
          await lock.release()
          return
        }
        wakeLock = lock
        lock.addEventListener('release', () => {
          if (wakeLock === lock) wakeLock = null
        }, { once: true })
      } catch (error) {
        console.error('Impossible de désactiver la mise en veille.', error)
        if (active && !warned) {
          warned = true
          setMsg('Impossible de bloquer la mise en veille. Vérifiez les autorisations de l’appareil Honeywell.')
        }
      } finally {
        requesting = false
      }
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') requestWakeLock()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    requestWakeLock()
    return () => {
      active = false
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (wakeLock && !wakeLock.released) {
        wakeLock.release().catch(error => {
          console.error('Impossible de réactiver la mise en veille.', error)
        })
      }
    }
  }, [isHoneywellDevice, currentUser])

  useEffect(() => {
    const editableSelector = 'input:not([type="checkbox"]):not([type="hidden"]):not([type="radio"]), textarea, [contenteditable="true"]'
    const originalInputModes = new WeakMap()

    const disableVirtualKeyboard = element => {
      if (element.closest('.app-smartphone .loading-add-modal')) return
      if (element.closest('.app-smartphone .user-login')) return
      if (!originalInputModes.has(element)) {
        originalInputModes.set(element, element.getAttribute('inputmode'))
      }
      if (element.getAttribute('inputmode') !== 'none') {
        element.setAttribute('inputmode', 'none')
      }
    }

    const disableInNode = node => {
      if (!(node instanceof Element)) return
      if (node.matches(editableSelector)) disableVirtualKeyboard(node)
      node.querySelectorAll(editableSelector).forEach(disableVirtualKeyboard)
    }

    disableInNode(document.documentElement)

    const observer = new MutationObserver(mutations => {
      mutations.forEach(mutation => {
        if (mutation.type === 'attributes' && mutation.target instanceof Element) {
          disableVirtualKeyboard(mutation.target)
        }
        if (mutation.type === 'childList') {
          mutation.addedNodes.forEach(disableInNode)
        }
      })
    })

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['inputmode']
    })

    return () => {
      observer.disconnect()
      document.querySelectorAll(editableSelector).forEach(element => {
        if (!originalInputModes.has(element)) return
        const originalInputMode = originalInputModes.get(element)
        if (originalInputMode == null) {
          element.removeAttribute('inputmode')
        } else {
          element.setAttribute('inputmode', originalInputMode)
        }
      })
    }
  }, [])

  useEffect(() => {
    const standaloneQuery = window.matchMedia('(display-mode: standalone)')
    const updateInstalledState = () => {
      setAppInstalled(standaloneQuery.matches || window.navigator.standalone === true)
    }
    const handleInstallPrompt = event => {
      event.preventDefault()
      installPromptRef.current = event
      setCanInstallApp(true)
    }
    const handleAppInstalled = () => {
      installPromptRef.current = null
      setCanInstallApp(false)
      setAppInstalled(true)
      setShowInstallHelp(false)
    }
    window.addEventListener('beforeinstallprompt', handleInstallPrompt)
    window.addEventListener('appinstalled', handleAppInstalled)
    standaloneQuery.addEventListener?.('change', updateInstalledState)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}service-worker.js`)
        .catch(error => console.error('Impossible d’activer l’installation de l’application.', error))
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt)
      window.removeEventListener('appinstalled', handleAppInstalled)
      standaloneQuery.removeEventListener?.('change', updateInstalledState)
    }
  }, [])

  useEffect(() => {
    let active = true
    fetch(`${API_BASE}/me`)
      .then(async response => {
        if (response.status === 401) return null
        if (!response.ok) throw new Error('Impossible de vérifier la session.')
        return response.json()
      })
      .then(profile => {
        if (!active) return
        if (profile?.username) {
          setCurrentUser(profile.username)
          setAdminAuthenticated(profile.isAdmin === true)
          setTab('bobines')
          if (profile.username === 'bob0') {
            migrateLocalStorageKey('wagons-bobines-pending-state', `${PENDING_STATE_STORAGE_KEY}-bob0`)
            migrateLocalStorageKey(PENDING_STATE_STORAGE_KEY, `${PENDING_STATE_STORAGE_KEY}-bob0`)
          }
        }
      })
      .catch(error => {
        if (active) setLoginError(error.message)
      })
      .finally(() => {
        if (active) setAuthChecking(false)
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
      if (tab !== 'admin' || !adminAuthenticated || currentUser !== 'bob0') {
        setAdminUsers([])
        setAdminUsersLoading(false)
        setAdminUsersError('')
        return
      }
      let active = true
      setAdminUsersLoading(true)
      setAdminUsersError('')
      fetch(`${API_BASE}/admin/users`, { cache: 'no-store' })
        .then(async response => {
          const result = await readAdminUsersResponse(response)
          if (!Array.isArray(result.users)) throw new Error('Réponse invalide pour la liste des comptes.')
          return result.users
        })
        .then(users => {
          if (active) setAdminUsers(users)
        })
        .catch(error => {
          if (active) setAdminUsersError(error.message || 'Impossible de charger les comptes.')
        })
        .finally(() => {
          if (active) setAdminUsersLoading(false)
        })
      return () => { active = false }
  }, [adminAuthenticated, currentUser, tab])

  useEffect(() => {
    if (!isHoneywellDevice || !historyQrEnabled) {
      setHistoryQrImage('')
      setHistoryQrError('')
      return
    }
    let active = true
    setHistoryQrError('')
    QRCode.toDataURL('winwin 2026', { errorCorrectionLevel: 'M', margin: 2, width: 200 })
      .then(image => {
        if (active) setHistoryQrImage(image)
      })
      .catch(error => {
        console.error('Impossible de générer le QR de test.', error)
        if (active) setHistoryQrError('Impossible de générer le QR de test.')
      })
    return () => { active = false }
  }, [historyQrEnabled, isHoneywellDevice])

  useEffect(() => {
    if (isHoneywellDevice && tab === 'historique' && historyQrEnabled) {
      historyQrSearchRef.current?.focus({ preventScroll: true })
    }
  }, [historyQrEnabled, isHoneywellDevice, tab])

  useEffect(() => {
    if (!currentUser) return
    let active = true
    let ended = false
    let lastActivitySentAt = 0
    let idleTimer
    let countdownInterval
    const sessionCheckTimer = window.setInterval(() => {
      fetch(`${API_BASE}/me`, { cache: 'no-store' })
        .then(async response => {
          if (!response.ok) throw new Error('Impossible de vérifier la session.')
          return response.json()
        })
        .then(profile => {
          if (active && profile?.username !== currentUser) endSession('server')
        })
        .catch(error => {
          if (active && !ended) console.error('Impossible de vérifier la session active.', error)
        })
    }, 10000)
    let lastActivityAt = Date.now()
    const activityChannel = typeof BroadcastChannel === 'undefined'
      ? null
      : new BroadcastChannel('contrisson-session-activity')
    const endSession = async (reason = 'idle') => {
      if (ended) return
      ended = true
      clearTimeout(idleTimer)
      clearInterval(countdownInterval)
      clearInterval(sessionCheckTimer)
      setSessionIdleCountdown(null)
      try {
        const response = await fetch(`${API_BASE}/logout`, { method: 'POST', keepalive: true })
        if (!response.ok) throw new Error('La déconnexion après inactivité a échoué.')
      } catch (error) {
        console.error('Impossible de fermer la session après inactivité.', error)
      }
      if (!active) return
      setCurrentUser('')
      setAdminAuthenticated(false)
      setData({
        wagons: [], archivedWagons: [], coils: [], archivedCoils: [], coilLists: [], archivedCoilLists: [], activeCoilListId: '',
        usedCoilListIds: [], rames: [], activeRameId: ''
      })
      setReady(false)
      setLoading(true)
      if (reason === 'server') {
        setLoginError('')
        setSessionEndedByServer(true)
      } else {
        setLoginError('Déconnexion après 5 minutes d’inactivité. Reconnectez-vous.')
      }
    }
    const updateIdleCountdown = () => {
      const idleDuration = Date.now() - lastActivityAt
      setSessionIdleCountdown(Math.max(
        0,
        Math.ceil((SESSION_IDLE_TIMEOUT_MS - idleDuration) / 1000)
      ))
    }
    const resetIdleTimer = () => {
      lastActivityAt = Date.now()
      clearTimeout(idleTimer)
      idleTimer = window.setTimeout(endSession, SESSION_IDLE_TIMEOUT_MS)
      clearInterval(countdownInterval)
      setSessionIdleCountdown(Math.ceil(SESSION_IDLE_TIMEOUT_MS / 1000))
      countdownInterval = window.setInterval(updateIdleCountdown, 1000)
    }
    const sendActivity = () => {
      resetIdleTimer()
      activityChannel?.postMessage(currentUser)
      if (Date.now() - lastActivitySentAt < SESSION_ACTIVITY_THROTTLE_MS) return
      lastActivitySentAt = Date.now()
      fetch(`${API_BASE}/activity`, { method: 'POST', keepalive: true })
        .then(response => {
          if (response.status === 401) return endSession('server')
          if (!response.ok) throw new Error('Impossible de prolonger la session.')
          return undefined
        })
        .catch(error => {
          lastActivitySentAt = 0
          console.error('Impossible d’actualiser l’activité de session.', error)
        })
    }
    const onActivity = event => {
      if (event.data === currentUser) resetIdleTimer()
    }
    const activityEvents = ['pointerdown', 'keydown', 'input', 'wheel']
    activityEvents.forEach(eventName => window.addEventListener(eventName, sendActivity, true))
    if (activityChannel) activityChannel.onmessage = onActivity
    sendActivity()
    return () => {
      active = false
      clearTimeout(idleTimer)
      clearInterval(countdownInterval)
      clearInterval(sessionCheckTimer)
      activityEvents.forEach(eventName => window.removeEventListener(eventName, sendActivity, true))
      activityChannel?.close()
    }
  }, [currentUser])

  useEffect(() => {
    const handlePopState = () => {
      if (!coilImportHistoryOpen.current) return
      coilImportHistoryOpen.current = false
      setCoilImport(null)
      setCoilImportProgress('')
      coilWorkbookRef.current = null
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  useEffect(() => {
    if (tab !== 'historique') return
    const nextAvailableAt = data.rames.reduce((nearest, rame) => {
      if (!rame.archived) return nearest
      const expiresAt = rameRestoreExpiresAt(rame)
      return expiresAt > now ? Math.min(nearest, expiresAt) : nearest
    }, Infinity)
    if (!Number.isFinite(nextAvailableAt)) return
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(0, nextAvailableAt - Date.now() + 1)
    )
    return () => window.clearTimeout(timer)
  }, [tab, data.rames, now])

  const closeCoilImport = () => {
    setCoilImport(null)
    setCoilImportProgress('')
    coilWorkbookRef.current = null
    coilImportUndoRef.current = null
    setCanUndoCoilImport(false)
    if (coilImportHistoryOpen.current) {
      coilImportHistoryOpen.current = false
      window.history.back()
    }
  }

  const coilListDetailOpen = Object.values(coilListFramesOpen).some(Boolean)
  useEffect(() => {
    if (tab !== 'bobines') setCoilListFramesOpen({})
  }, [tab])
  useEffect(() => {
    if (!wagonImport && !coilImport && !coilListDetailOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKeyDown = event => {
      if (event.key !== 'Escape') return
      if (coilImport) closeCoilImport()
      else if (wagonImport) setWagonImport(null)
      else setCoilListFramesOpen({})
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [Boolean(wagonImport), Boolean(coilImport), coilListDetailOpen])

  const updateCoilImport = update => {
    if (!coilImport) return
    coilImportUndoRef.current = coilImport
    setCanUndoCoilImport(true)
    setCoilImport(current => current ? update(current) : current)
  }
  const undoLastCoilImportAction = () => {
    const previous = coilImportUndoRef.current
    if (!previous) return
    coilImportUndoRef.current = null
    setCanUndoCoilImport(false)
    setCoilImport(current => current
      ? { ...previous, reviewing: current.reviewing }
      : current)
  }

  const requestConfirmation = (message, onConfirm, options = {}) => {
    setPendingConfirmation({ message, onConfirm, ...options })
  }
  const cancelConfirmation = () => setPendingConfirmation(null)
  const confirmPendingAction = () => {
    const confirmation = pendingConfirmation
    setPendingConfirmation(null)
    confirmation?.onConfirm()
  }
  const runPendingSecondaryAction = () => {
    const confirmation = pendingConfirmation
    setPendingConfirmation(null)
    confirmation?.onSecondaryAction?.()
  }
  const openDevicePicker = () => {
    setDeviceModeDraft(deviceMode)
    setDeviceModeError('')
    setDevicePickerOpen(true)
  }
  const previewDeviceMode = nextMode => {
    setDeviceModeDraft(nextMode)
    setDeviceMode(nextMode)
  }
  const saveDeviceMode = () => {
    lockPortrait()
    setDeviceMode(deviceModeDraft)
    try {
      window.localStorage.setItem(DEVICE_MODE_STORAGE_KEY, deviceModeDraft)
      setDevicePickerOpen(false)
      setDeviceModeError('')
    } catch (error) {
      console.error('Impossible d’enregistrer le mode appareil.', error)
      setDeviceModeError('Le mode est actif, mais ne pourra pas être mémorisé sur cet appareil.')
    }
  }
  const adjustSmartphoneTypography = (setting, change) => {
    const limits = setting === 'fontSize'
      ? { min: SMARTPHONE_FONT_SIZE_MIN, max: SMARTPHONE_FONT_SIZE_MAX, step: SMARTPHONE_FONT_SIZE_STEP }
      : { min: SMARTPHONE_FONT_WEIGHT_MIN, max: SMARTPHONE_FONT_WEIGHT_MAX, step: SMARTPHONE_FONT_WEIGHT_STEP }
    const nextValue = Math.min(limits.max, Math.max(limits.min, smartphoneTypography[setting] + change * limits.step))
    if (nextValue === smartphoneTypography[setting]) return
    const nextSettings = { ...smartphoneTypography, [setting]: nextValue }
    setSmartphoneTypographyError('')
    try {
      window.localStorage.setItem(SMARTPHONE_TYPOGRAPHY_STORAGE_KEY, JSON.stringify(nextSettings))
      setSmartphoneTypography(nextSettings)
    } catch (error) {
      console.error('Impossible d’enregistrer les réglages de police Smartphone.', error)
      setSmartphoneTypographyError('Impossible d’enregistrer les réglages sur cet appareil.')
      setMsg('Impossible d’enregistrer les réglages de police Smartphone.')
    }
  }
  const toggleSmartphoneKeyboard = () => {
    if (smartphoneKeyboardEnabled) {
      loginUsernameRef.current?.blur()
      loginPasswordRef.current?.blur()
    }
    setSmartphoneKeyboardEnabled(enabled => !enabled)
  }
  const submitUserLogin = async event => {
    event.preventDefault()
    setLoginError('')
    setLoginWarning('')
    try {
      const response = await fetch(`${API_BASE}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: loginUsername, password: loginPassword })
      })
      const result = await response.json()
      if (response.status === 409) {
        setLoginWarning(result.error || 'Ce compte est déjà connecté sur un autre appareil.')
        setLoginPassword('')
        return
      }
      if (!response.ok) throw new Error(result.error || 'Connexion impossible.')
      setCurrentUser(result.username)
      setAdminAuthenticated(result.username === 'bob0')
      setSessionEndedByServer(false)
      setTab('bobines')
      if (result.username === 'bob0') {
        migrateLocalStorageKey('wagons-bobines-pending-state', `${PENDING_STATE_STORAGE_KEY}-bob0`)
        migrateLocalStorageKey(PENDING_STATE_STORAGE_KEY, `${PENDING_STATE_STORAGE_KEY}-bob0`)
      }
      setLoginPassword('')
      setLoginUsername('')
      setReady(false)
      setLoading(true)
      setMsg('')
    } catch (error) {
      setLoginError(error.message)
      setLoginPassword('')
    }
  }
  const logoutUser = async () => {
    try {
      const response = await fetch(`${API_BASE}/logout`, { method: 'POST' })
      if (!response.ok) throw new Error('La déconnexion a échoué.')
      if (currentUser === 'test') {
        try {
          window.localStorage.removeItem(pendingStateStorageKey)
        } catch {
          setMsg('Impossible de supprimer la sauvegarde locale du compte test.')
        }
      }
      window.location.reload()
    } catch (error) {
      setMsg(error.message)
    }
  }
  const disconnectAdminUser = async username => {
    if (currentUser !== 'bob0' || adminUserSaving || username === 'bob0') return
    setAdminUserSaving(username)
    setAdminUsersError('')
    try {
      const response = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(username)}/disconnect`, {
        method: 'POST'
      })
      const result = await readAdminUsersResponse(response)
      if (!Array.isArray(result.users)) throw new Error('Réponse invalide après modification du compte.')
      setAdminUsers(result.users)
    } catch (error) {
      setAdminUsersError(error.message || 'Impossible de modifier ce compte.')
    } finally {
      setAdminUserSaving('')
    }
  }
  const installApp = async () => {
    const installPrompt = installPromptRef.current
    if (!installPrompt) {
      setShowInstallHelp(true)
      return
    }
    setShowInstallHelp(false)
    try {
      await installPrompt.prompt()
      const choice = await installPrompt.userChoice
      installPromptRef.current = null
      setCanInstallApp(false)
      if (choice.outcome === 'accepted') setMsg('Installation de l’application lancée.')
    } catch (error) {
      console.error('Impossible de lancer l’installation de l’application.', error)
      setMsg('Impossible de lancer l’installation. Utilisez le menu du navigateur.')
    }
  }
  const saveAdminVisualClears = next => {
    try {
      window.localStorage.setItem(ADMIN_VISUAL_CLEAR_STORAGE_KEY, JSON.stringify(next))
      setAdminVisualClears(next)
      setMsg('')
    } catch (error) {
      setMsg(`Impossible d’enregistrer le masquage visuel : ${error.message}`)
    }
  }
  const requestAdminVisualClear = section => {
    const isAll = section === 'all'
    const label = isAll
      ? 'l’historique, les wagons et les listes'
      : section === 'history' ? 'les historiques déjà constitués' : section === 'wagons' ? 'les wagons' : 'les listes de bobines'
    requestConfirmation(
      `Masquer visuellement ${label} ?`,
      () => {
        const next = isAll
          ? { historyClearedAt: Date.now(), wagons: true, lists: true }
          : section === 'history'
            ? { ...adminVisualClears, historyClearedAt: Date.now() }
            : { ...adminVisualClears, [section]: true }
        delete next.migrateLegacyHistoryClear
        saveAdminVisualClears(next)
      },
      {
        title: 'Confirmation d’effacement visuel',
        warning: 'L’historique masqué comprend uniquement les éléments déjà clôturés au moment de la confirmation. Aucune donnée ne sera supprimée ni modifiée dans la base de données; le masquage est conservé dans ce navigateur.',
        confirmLabel: 'Masquer'
      }
    )
  }
  const restoreAdminVisuals = () => saveAdminVisualClears({ ...EMPTY_ADMIN_VISUAL_CLEARS })
  const requestDeleteEmptyRame = rame => {
    if (!rame || isRameOne(rame)) return
    if (activeRames.length <= 1) {
      return setMsg('La dernière rame active doit être conservée.')
    }
    const isDesserte = isUsedDesserte(rame)
    requestConfirmation(
      `Supprimer la ${isDesserte ? 'desserte' : 'rame'} vide « ${rame.name} » ?`,
      () => {
        setData(current => {
          const rameOneId = current.rames.find(item =>
            !item.archived && !item.desserteAvailable && isRameOne(item)
          )?.id || ''
          const next = removeEmptyActiveRames(current, new Set([rame.id]), rameOneId)
          if (next === current || next.activeRameId === current.activeRameId) return next
          const target = next.rames.find(item => item.id === next.activeRameId)
          return target ? { ...next, ...restoreRameSnapshot(next, target.snapshot) } : next
        })
      },
      {
        title: `Suppression d’une ${isDesserte ? 'desserte' : 'rame'} vide`,
        warning: 'Seules les rames et dessertes actives sans wagon peuvent être supprimées. « Rame 1 » et les historiques sont conservés.',
        confirmLabel: 'Supprimer'
      }
    )
  }
  const requestDeleteStartupEmptyRames = () => {
    const startupIds = new Set(startupEmptyRameIds)
    if (startupIds.size < 2) return
    const rameOneId = data.rames.find(rame =>
      !rame.archived && normalizeListText(rame.name) === 'RAME 1'
    )?.id || ''
    requestConfirmation(
      'Supprimer les rames vides détectées au démarrage, sauf « Rame 1 » ?',
      () => setData(current => removeEmptyActiveRames(current, startupIds, rameOneId)),
      {
        title: 'Nettoyage des rames vides',
        warning: 'Une rame vide est une rame active sans wagon. « Rame 1 » sera conservée si elle existe. Si sa suppression laissait le système sans rame active, une rame sera gardée.',
        confirmLabel: 'Conserver Rame 1 et supprimer les autres'
      }
    )
  }

  const resetRameControlsTimer = () => {
    clearTimeout(rameControlsTimer.current)
    rameControlsTimer.current = setTimeout(() => {
      rameControlsTimer.current = null
      setRameControlsExpanded(false)
    }, RAME_CONTROLS_INACTIVITY_MS)
  }
  const collapseRameControls = () => {
    clearTimeout(rameControlsTimer.current)
    rameControlsTimer.current = null
    setRameControlsExpanded(false)
  }
  const resetWagonInactivityTimer = num => {
    clearTimeout(wagonInactivityTimers.current.get(num))
    const timer = setTimeout(() => {
      const activeWagons = latestDataRef.current.wagons.filter(wagon => wagon.selected === true)
      const wagon = activeWagons.find(item => item.num === num)
      const lastTwoWagons = new Set(activeWagons.slice(-2).map(item => item.num))
      if (wagon?.coils.length && !lastTwoWagons.has(num)) {
        setCollapsedWagons(current => new Set(current).add(num))
      }
      wagonInactivityTimers.current.delete(num)
    }, WAGON_INACTIVITY_MS)
    wagonInactivityTimers.current.set(num, timer)
  }

  useEffect(() => () => {
    wagonInactivityTimers.current.forEach(timer => clearTimeout(timer))
    wagonInactivityTimers.current.clear()
    clearTimeout(rameControlsTimer.current)
  }, [])

  useEffect(() => {
    if (!adminVisualClears.migrateLegacyHistoryClear) return
    saveAdminVisualClears({
      historyClearedAt: Date.now(),
      wagons: adminVisualClears.wagons,
      lists: adminVisualClears.lists
    })
  }, [adminVisualClears.migrateLegacyHistoryClear])

  useEffect(() => {
    if (!ready || !currentUser || currentUser === 'test' ||
      usedCoilListOwnerRef.current !== currentUser) return
    try {
      window.localStorage.setItem(
        usedCoilListIdsStorageKey,
        JSON.stringify(data.usedCoilListIds || [])
      )
    } catch (error) {
      console.error('Impossible d’enregistrer localement les listes de bobines sélectionnées.', error)
      setMsg('Impossible d’enregistrer localement les listes de bobines sélectionnées.')
    }
  }, [data.usedCoilListIds, ready, currentUser, usedCoilListIdsStorageKey])

  useLayoutEffect(() => {
    if (!ready || !currentUser) return
    latestDataRef.current = data
    const serialized = JSON.stringify({
      ...data,
      stateRevisions: stateRevisionsRef.current,
      inventoryRevision: inventoryRevisionRef.current
    })
    latestStateJson.current = serialized
    if (currentUser === 'test') return
    try {
      window.localStorage.setItem(pendingStateStorageKey, serialized)
    } catch {
      setMsg('Impossible de créer une sauvegarde locale de récupération')
    }
  }, [data, ready, currentUser, pendingStateStorageKey])

  useEffect(() => {
    if (!ready || tab !== 'chargement' || !rameControlsExpanded || !hasSelectedActiveRame) {
      clearTimeout(rameControlsTimer.current)
      rameControlsTimer.current = null
      return
    }
    resetRameControlsTimer()
    return () => clearTimeout(rameControlsTimer.current)
  }, [ready, tab, rameControlsExpanded, hasSelectedActiveRame])

  useEffect(() => {
    if (!currentUser) {
      setReady(false)
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    fetch(`${API_BASE}/state`, { cache: 'no-store' }).then(async response => {
      if (response.status === 401) {
        setCurrentUser('')
        setAdminAuthenticated(false)
        setLoginError('Votre session a expiré. Reconnectez-vous.')
        throw new Error('Authentification requise')
      }
      if (!response.ok) throw new Error(await response.text() || 'Impossible de charger les données.')
      return response.json()
    })
      .then(d => {
        if (!active) return
        stateRevisionsRef.current = d.stateRevisions || {}
        inventoryRevisionRef.current = Number(d.inventoryRevision) || 1
        setAvailableDessertes(Array.isArray(d.availableDessertes) ? d.availableDessertes : [])
        const deletedHistory = d.permanentlyDeletedHistory || []
        const deletedRameIds = new Set(deletedHistory.filter(item => item.kind === 'rame').map(item => item.id))
        const deletedCoilListIds = new Set(deletedHistory.filter(item => item.kind === 'coil-list').map(item => item.id))
        const coilLists = (d.coilLists || []).filter(list => !deletedCoilListIds.has(list.id))
        const rames = (d.rames || []).filter(rame => !deletedRameIds.has(rame.id))
        const activeCoilListId = coilLists.some(list => list.id === d.activeCoilListId)
          ? d.activeCoilListId
          : d.activeCoilListId === '' ? '' : coilLists[0]?.id || ''
        let initialData = {
          wagonSelectionInitialized: true,
          wagons: (d.wagons || []).map(w => ({
            ...w,
            maxLoad: Number.isFinite(Number(w.maxLoad)) && Number(w.maxLoad) > 15
              ? Number(w.maxLoad)
              : MAX,
            selected: d.wagonSelectionInitialized === true && w.selected === true
          })),
          archivedWagons: Array.isArray(d.archivedWagons) ? d.archivedWagons : [],
          coils: (d.coils || []).map(coil => ({ ...coil, listId: coil.listId || activeCoilListId })),
          archivedCoils: Array.isArray(d.archivedCoils) ? d.archivedCoils : [],
          coilLists,
          archivedCoilLists: (d.archivedCoilLists || []).filter(list => !deletedCoilListIds.has(list.id)),
          activeCoilListId,
          usedCoilListIds: (Array.isArray(d.usedCoilListIds) ? d.usedCoilListIds : [])
            .filter(id => coilLists.some(list => list.id === id)),
          rames,
          activeRameId: initialActiveRameId(rames, d.activeRameId)
        }
        try {
          const pendingState = currentUser === 'test'
            ? null
            : window.localStorage.getItem(pendingStateStorageKey)
          if (pendingState) {
            const recovered = JSON.parse(pendingState)
            if (!Array.isArray(recovered.wagons) || !Array.isArray(recovered.coils)) {
              throw new Error('Invalid local recovery data')
            }
            const staleRecovery = recovered.stateRevisions && (
              currentUser === 'bob0'
                ? ['bob0', 'bob1', 'bob2', 'bob3'].some(id =>
                    Number(recovered.stateRevisions[id]) !== Number(d.stateRevisions?.[id])
                  )
                : Number(recovered.stateRevisions[currentUser]) !== Number(d.stateRevisions?.[currentUser])
            )
            if (staleRecovery) {
              setMsg('La sauvegarde locale est plus ancienne que les données du serveur; les données serveur sont conservées.')
            } else {
            const recoveredData = { ...recovered }
            delete recoveredData.stateRevisions
            delete recoveredData.inventoryRevision
            const recoveredCoilLists = (Array.isArray(recovered.coilLists)
              ? recovered.coilLists
              : initialData.coilLists).filter(list => !deletedCoilListIds.has(list.id))
            const recoveredArchivedCoilLists = (Array.isArray(recovered.archivedCoilLists)
              ? recovered.archivedCoilLists
              : initialData.archivedCoilLists).filter(list => !deletedCoilListIds.has(list.id))
            const recoveredRames = (Array.isArray(recovered.rames) && recovered.rames.length
              ? recovered.rames
              : initialData.rames).filter(rame => !deletedRameIds.has(rame.id))
            const recoveredCoils = (Array.isArray(recovered.coils) ? recovered.coils : initialData.coils)
              .filter(coil => !deletedCoilListIds.has(coil.listId))
            const deletedCoilIds = new Set((Array.isArray(recovered.coils) ? recovered.coils : [])
              .filter(coil => deletedCoilListIds.has(coil.listId))
              .map(coil => coil.id))
            initialData = {
              ...initialData,
              ...recoveredData,
              wagons: (Array.isArray(recovered.wagons) ? recovered.wagons : initialData.wagons)
                .map(wagon => ({ ...wagon, coils: (wagon.coils || []).filter(id => !deletedCoilIds.has(id)) })),
              archivedWagons: [...new Map([
                ...initialData.archivedWagons,
                ...(Array.isArray(recovered.archivedWagons) ? recovered.archivedWagons : [])
              ].map(wagon => [wagon.num, wagon])).values()],
              archivedCoils: [...new Map([
                ...initialData.archivedCoils,
                ...(Array.isArray(recovered.archivedCoils) ? recovered.archivedCoils : [])
              ].map(coil => [coil.id, coil])).values()],
              coils: recoveredCoils,
              coilLists: recoveredCoilLists,
              archivedCoilLists: recoveredArchivedCoilLists,
              activeCoilListId: recoveredCoilLists.some(list => list.id === recovered.activeCoilListId)
                ? recovered.activeCoilListId
                : recovered.activeCoilListId === '' ? '' : recoveredCoilLists[0]?.id || '',
              usedCoilListIds: (Array.isArray(recovered.usedCoilListIds) ? recovered.usedCoilListIds : [])
                .filter(id => recoveredCoilLists.some(list => list.id === id)),
              rames: recoveredRames,
              activeRameId: initialActiveRameId(recoveredRames, recovered.activeRameId)
            }
            setMsg('Données locales restaurées')
            }
          }
        } catch {
          setMsg('La sauvegarde locale de récupération est illisible')
        }
        if (currentUser !== 'test') {
          try {
            const storedUsedCoilListIds = window.localStorage.getItem(usedCoilListIdsStorageKey)
            if (storedUsedCoilListIds !== null) {
              const parsedUsedCoilListIds = JSON.parse(storedUsedCoilListIds)
              if (!Array.isArray(parsedUsedCoilListIds)) {
                throw new Error('Invalid local coil list selection')
              }
              initialData.usedCoilListIds = parsedUsedCoilListIds
                .filter(id => typeof id === 'string')
                .filter(id => initialData.coilLists.some(list => list.id === id))
            }
          } catch (error) {
            console.error('Impossible de lire les listes de bobines sélectionnées localement.', error)
            setMsg('Impossible de lire les listes de bobines sélectionnées localement.')
          }
        }
        initialData.activeCoilListId = ''
        const emptyRamesAtStartup = emptyActiveRames(initialData)
        setStartupEmptyRameIds(emptyRamesAtStartup.map(rame => rame.id))
        if (emptyRamesAtStartup.length > 1) {
          setMsg(`${emptyRamesAtStartup.length} rames vides ont été détectées au démarrage. Vous pouvez les utiliser sans problème.`)
        }
        usedCoilListOwnerRef.current = currentUser
        setData(initialData)
        setReady(true)
      })
      .catch(error => {
        if (active && error.message !== 'Authentification requise') setMsg(error.message || 'Serveur injoignable')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [currentUser, pendingStateStorageKey])

  useEffect(() => {
    if (!ready || !currentUser) return
    let active = true
    const refreshAvailableDessertes = async () => {
      const refreshVersion = ++availableDessertesRefreshVersion.current
      try {
        const response = await fetch(`${API_BASE}/state`, { cache: 'no-store' })
        if (!response.ok) throw new Error(await response.text() || 'Impossible de charger les dessertes.')
        const state = await response.json()
        if (active && refreshVersion === availableDessertesRefreshVersion.current) {
          const serverDessertes = Array.isArray(state.availableDessertes) ? state.availableDessertes : []
          setAvailableDessertes(serverDessertes.map(desserte => {
            const nameOverride = availableDesserteNameOverridesRef.current.get(desserte.id)
            return nameOverride ? { ...desserte, name: nameOverride } : desserte
          }))
        }
      } catch (error) {
        if (active) setMsg(error.message || 'Impossible de charger les dessertes.')
      }
    }
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refreshAvailableDessertes()
    }
    const timer = window.setInterval(refreshWhenVisible, 30000)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [ready, currentUser])

  useEffect(() => {
    if (!ready || !currentUser) return
    setSaved('...')
    const t = setTimeout(() => {
      stateSaveQueueRef.current = stateSaveQueueRef.current
        .catch(() => {})
        .then(async () => {
          const payload = JSON.stringify({
            ...data,
            stateRevisions: stateRevisionsRef.current,
            inventoryRevision: inventoryRevisionRef.current
          })
          const isLatestData = () => latestDataRef.current === data
          const r = await fetch(`${API_BASE}/state`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: payload
          })
          if (r.ok) {
            const stateRevisions = r.headers.get('X-State-Revisions')
            if (stateRevisions) stateRevisionsRef.current = JSON.parse(stateRevisions)
            const inventoryRevision = r.headers.get('X-Inventory-Revision')
            if (inventoryRevision) inventoryRevisionRef.current = Number(inventoryRevision)
            const savedAvailableDessertes = data.rames
              .filter(rame => rame.desserteAvailable === true && !rame.archived)
              .map(rame => ({
                id: rame.id,
                name: rame.name,
                owner: rame.owner || currentUser,
                createdAt: rame.createdAt,
                wagonCount: Array.isArray(rame.snapshot?.wagons) ? rame.snapshot.wagons.length : 0
              }))
            if (savedAvailableDessertes.length) {
              availableDessertesRefreshVersion.current++
              savedAvailableDessertes.forEach(desserte => {
                if (availableDesserteNameOverridesRef.current.get(desserte.id) === desserte.name) {
                  availableDesserteNameOverridesRef.current.delete(desserte.id)
                }
              })
              setAvailableDessertes(current => {
                const byId = new Map(current.map(desserte => [desserte.id, desserte]))
                savedAvailableDessertes.forEach(desserte => byId.set(desserte.id, desserte))
                return [...byId.values()]
              })
            }
          } else {
            const body = await r.text()
            let errorMessage = body
            try { errorMessage = JSON.parse(body).error || body } catch {}
            setMsg(errorMessage || 'Enregistrement refusé.')
          }
          if (isLatestData()) setSaved(r.ok ? 'Enregistré' : 'Erreur')
          if (r.ok && isLatestData()) {
            try {
              window.localStorage.removeItem(pendingStateStorageKey)
            } catch {
              setMsg('Impossible de supprimer la sauvegarde locale après l’enregistrement')
            }
          }
          if (refreshAfterSave.current && isLatestData()) {
            refreshAfterSave.current = false
            if (r.ok) window.location.reload()
          }
        })
        .catch(() => {
          if (latestDataRef.current === data) {
            refreshAfterSave.current = false
            setSaved('Erreur')
            setMsg('Impossible de joindre le serveur pour enregistrer les données.')
          }
        })
    }, 400)
    return () => clearTimeout(t)
  }, [data, ready, currentUser, pendingStateStorageKey])

  const updateAndRefresh = update => {
    refreshAfterSave.current = true
    setData(update)
  }
  const refreshApp = async () => {
    const payload = JSON.stringify({
      ...data,
      stateRevisions: stateRevisionsRef.current,
      inventoryRevision: inventoryRevisionRef.current
    })
    setSaved('...')
    try {
      const response = await fetch(`${API_BASE}/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: payload
      })
      if (!response.ok) throw new Error(await response.text() || 'Enregistrement refusé')
      const stateRevisions = response.headers.get('X-State-Revisions')
      if (stateRevisions) stateRevisionsRef.current = JSON.parse(stateRevisions)
      const inventoryRevision = response.headers.get('X-Inventory-Revision')
      if (inventoryRevision) inventoryRevisionRef.current = Number(inventoryRevision)
      if (latestStateJson.current === payload) {
        try {
          window.localStorage.removeItem(pendingStateStorageKey)
        } catch {
          setMsg('Impossible de supprimer la sauvegarde locale après l’enregistrement')
        }
      }
      window.location.reload()
    } catch (error) {
      setSaved('Erreur')
      setMsg(`Actualisation annulée : ${error.message}`)
    }
  }

  const activeCoilList = data.coilLists.find(list => list.id === data.activeCoilListId)
  const activeCoilListId = activeCoilList?.id || ''
  const usedCoilListIds = data.usedCoilListIds || []
  const activeRames = data.rames.filter(rame => !rame.archived && !rame.desserteAvailable)
  const isLoadingRame = rame =>
    !isUserGeneratedRame(rame) || rame.desserteUsed !== false
  const isDefaultRameFallback = rame =>
    isRameOne(rame) &&
    !activeRames.some(other =>
      other.id !== rame.id &&
      other.owner === rame.owner &&
      isLoadingRame(other)
    )
  const loadingRames = activeRames
    .filter(rame =>
      (currentUser === 'bob0' || rame.owner === currentUser) &&
      (isLoadingRame(rame) || isDefaultRameFallback(rame))
    )
    .sort((a, b) => coilCollator.compare(a.name, b.name))
  const loadingRameIds = new Set(loadingRames.map(rame => rame.id))
  const dessertesInLoading = data.rames
    .filter(rame =>
      !rame.archived &&
      (isUsedDesserte(rame) || (isUserGeneratedRame(rame) && rame.desserteUsed !== false)) &&
      (currentUser === 'bob0' || rame.owner === currentUser)
    )
    .map(rame => ({
      ...rame,
      userGenerated: isUserGeneratedRame(rame),
      selected: rame.id === data.activeRameId,
      ...rameLoadingStats(rame, data)
    }))
  const generatedDessertes = data.rames
    .filter(rame =>
      !rame.archived &&
      !isUsedDesserte(rame) &&
      isUserGeneratedRame(rame) &&
      rame.desserteUsed === false &&
      !loadingRameIds.has(rame.id) &&
      (currentUser === 'bob0' || rame.owner === currentUser)
    )
    .map(rame => ({
      ...rame,
      userGenerated: true,
      selected: false,
      wagonCount: rame.id === data.activeRameId
        ? data.wagons.filter(wagon => wagon.selected === true).length
        : Array.isArray(rame.snapshot?.wagons) ? rame.snapshot.wagons.length : 0
    }))
  const availableDessertesForDisplay = [
    ...availableDessertes.map(desserte => ({
      ...desserte,
      name: data.rames.find(rame => rame.id === desserte.id)?.name || desserte.name,
      userGenerated: false
    })),
    ...generatedDessertes
  ]
  useEffect(() => {
    const rames = uniqueActiveDesserteNames(data.rames)
    if (rames === data.rames) return
    setData(current => {
      const nextRames = uniqueActiveDesserteNames(current.rames)
      return nextRames === current.rames ? current : { ...current, rames: nextRames }
    })
  }, [data.rames])
  const loadingRamesForSelector = loadingRames.filter(rame =>
    !isUsedDesserte(rame) || rame.owner === currentUser
  )
  const emptyRames = emptyActiveRames(data)
  const startupEmptyRamesStillEmpty = startupEmptyRameIds.filter(id =>
    emptyRames.some(rame => rame.id === id)
  )
  const isHistoryVisible = record => {
    if (adminVisualClears.historyClearedAt == null) return true
    const archivedAt = Date.parse(record.archivedAt)
    return Number.isFinite(archivedAt) && archivedAt >= adminVisualClears.historyClearedAt
  }
  const archivedDessertes = data.rames.filter(rame =>
    rame.archived && isDesserteRame(rame) && isHistoryVisible(rame)
  )
  const archivedClosedDessertes = archivedDessertes.filter(rame => rame.archivedReason === 'closed')
  const archivedDeletedDessertes = archivedDessertes.filter(rame => rame.archivedReason !== 'closed')
  const archivedRames = data.rames.filter(rame =>
    rame.archived && !isDesserteRame(rame) && isHistoryVisible(rame)
  )
  const archivedCoilLists = data.archivedCoilLists.filter(isHistoryVisible)
  const selectedHistoryQrLists = archivedCoilLists.filter(list =>
    historyQrSelectedListIds.includes(list.id)
  )
  const historyQrMatches = historyQrEnabled
    ? findQrCoilMatches(historyQrSearch, selectedHistoryQrLists.map(list => ({
      ...list,
      coils: Array.isArray(list.snapshotCoils)
        ? list.snapshotCoils
        : data.coils.filter(coil => coil.listId === list.id)
    })))
    : []
  const archivedWagons = (data.archivedWagons || []).filter(isHistoryVisible)
  const archivedCoils = (data.archivedCoils || []).filter(isHistoryVisible)
  const hasVisibleHistory = archivedRames.length > 0 || archivedDessertes.length > 0 || archivedCoilLists.length > 0 ||
    archivedWagons.length > 0 || archivedCoils.length > 0
  const activeRame = activeRames.find(rame => rame.id === data.activeRameId) || activeRames[0]
  const loadingActiveRame = loadingRames.find(rame => rame.id === data.activeRameId)
  useEffect(() => {
    if (!isHoneywellDevice || tab !== 'chargement' || !ready || loading ||
      devicePickerOpen || !loadingActiveRame) {
      autoOpenedEmptyRameRef.current = ''
      return
    }
    if (rameHasWagons(loadingActiveRame, data)) {
      autoOpenedEmptyRameRef.current = ''
      return
    }
    if (autoOpenedEmptyRameRef.current === loadingActiveRame.id) return
    autoOpenedEmptyRameRef.current = loadingActiveRame.id
    if (showLoadingAdd) return
    collapseRameControls()
    setLoadingAddPosition('top')
    setShowLoadingAdd(true)
  }, [
    isHoneywellDevice,
    tab,
    ready,
    loading,
    devicePickerOpen,
    loadingActiveRame?.id,
    data.activeRameId,
    data.wagons,
    showLoadingAdd
  ])
  useEffect(() => {
    if (!ready || tab !== 'chargement') return
    if (loadingRames.some(rame => rame.id === data.activeRameId)) return
    const defaultRame = loadingRames.find(rame => normalizeListText(rame.name) === 'RAME 1')
      || loadingRames[0]
    if (!defaultRame) return
    setData(current => {
      if (loadingRames.some(rame => rame.id === current.activeRameId)) return current
      const rames = current.rames.map(rame => rame.id === current.activeRameId
        ? { ...rame, snapshot: captureRameSnapshot(current, rame.snapshot) }
        : rame)
      const target = rames.find(rame => rame.id === defaultRame.id && !rame.archived)
      if (!target) return current
      const base = { ...current, rames, activeRameId: target.id }
      return { ...base, ...restoreRameSnapshot(base, target.snapshot) }
    })
  }, [ready, tab, currentUser, data.activeRameId, data.rames])
  const editingRame = data.rames.find(rame => rame.id === editingRameId && !rame.archived)
  const editingRameIsEmpty = editingRame ? !rameHasWagons(editingRame, data) : false
  const editingRameIsDesserte = Boolean(editingRame && (
    editingRame.desserteAvailable === true || isUsedDesserte(editingRame)
  ))
  const indexedColorStyle = index => {
    const hue = (Math.max(index, 0) * 137.508) % 360
    return {
      backgroundColor: `hsl(${hue} 75% 92%)`,
      borderColor: `hsl(${hue} 55% 62%)`
    }
  }
  const rameStyle = rame => indexedColorStyle(data.rames.findIndex(item => item.id === rame?.id))
  const rameNamesByWagon = useMemo(() => {
    const namesByWagon = new Map()
    data.rames.filter(rame =>
      !rame.archived && !rame.desserteAvailable && !isUsedDesserte(rame)
    ).forEach(rame => {
      const wagonNums = rame.id === activeRame?.id
        ? data.wagons.filter(wagon => wagon.selected === true).map(wagon => wagon.num)
        : (rame.snapshot?.wagons || []).map(wagon => wagon.num)
      new Set(wagonNums).forEach(num => {
        const names = namesByWagon.get(num) || []
        namesByWagon.set(num, [...names, { id: rame.id, name: rame.name, style: rameStyle(rame) }])
      })
    })
    return namesByWagon
  }, [data.rames, data.wagons, activeRame?.id])
  const previouslyLoadedCoilIds = useMemo(() => {
    const ids = new Set()
    data.rames.forEach(rame => {
      const snapshot = rame.snapshot || {}
      if (rame.id !== data.activeRameId) {
        const snapshotCoils = Array.isArray(snapshot.coils) ? snapshot.coils : []
        const snapshotWagons = Array.isArray(snapshot.wagons) ? snapshot.wagons : []
        snapshotCoils.forEach(coil => {
          if (coil.id) ids.add(String(coil.id))
        })
        snapshotWagons.forEach(wagon => {
          const wagonCoilIds = Array.isArray(wagon.coils) ? wagon.coils : []
          wagonCoilIds.forEach(id => ids.add(String(id)))
        })
      }
      const exportedCoilIds = Array.isArray(snapshot.exportedCoilIds) ? snapshot.exportedCoilIds : []
      exportedCoilIds
        .forEach(id => ids.add(String(id)))
    })
    return ids
  }, [data.rames, data.activeRameId])
  const activeCoils = useMemo(
    () => activeCoilListId ? data.coils.filter(coil => coil.listId === activeCoilListId) : [],
    [data.coils, activeCoilListId]
  )
  const usedCoils = useMemo(
    () => usedCoilListIds.length
      ? data.coils.filter(coil => usedCoilListIds.includes(coil.listId))
      : [],
    [data.coils, usedCoilListIds]
  )
  const listedCoils = useMemo(
    () => activeCoils.filter(coil => !previouslyLoadedCoilIds.has(coil.id)),
    [activeCoils, previouslyLoadedCoilIds]
  )
  const coilMap = useMemo(() => Object.fromEntries(data.coils.map(c => [c.id, c])), [data.coils])
  const coilListMap = useMemo(() => Object.fromEntries(data.coilLists.map(list => [list.id, list])), [data.coilLists])
  const sortedCoilLists = useMemo(() => [...data.coilLists].sort((a, b) => {
    const aLabel = [a.shipName, a.lotSuffix].filter(Boolean).join(' — ')
    const bLabel = [b.shipName, b.lotSuffix].filter(Boolean).join(' — ')
    return aLabel.localeCompare(bLabel, 'fr', { sensitivity: 'base', numeric: true })
  }), [data.coilLists])
  const coilOriginShipNameMap = useMemo(() => {
    const origins = new Map()
    ;(data.archivedCoilLists || []).forEach(list => {
      ;(Array.isArray(list.snapshotCoils) ? list.snapshotCoils : []).forEach(coil => {
        if (!origins.has(coil.id)) origins.set(coil.id, list.shipName)
      })
    })
    return origins
  }, [data.archivedCoilLists])
  const coilOriginLotSuffixMap = useMemo(() => {
    const origins = new Map()
    ;(data.archivedCoilLists || []).forEach(list => {
      ;(Array.isArray(list.snapshotCoils) ? list.snapshotCoils : []).forEach(coil => {
        if (!origins.has(coil.id)) origins.set(coil.id, coil.originLotSuffix ?? list.lotSuffix ?? '')
      })
    })
    return origins
  }, [data.archivedCoilLists])
  const coilOriginDetails = id => {
    const coil = coilMap[id]
    return {
      shipName: coil?.originShipName
        || coilOriginShipNameMap.get(id)
        || coilListMap[coil?.listId]?.shipName
        || '',
      alias: coil?.originLotSuffix
        ?? coilOriginLotSuffixMap.get(id)
        ?? coilListMap[coil?.listId]?.lotSuffix
        ?? ''
    }
  }
  const coilOriginKey = id => {
    const { shipName, alias } = coilOriginDetails(id)
    return [shipName, alias]
      .map(value => normalizeListText(String(value)).toLocaleLowerCase('fr'))
      .join('\u0000')
  }
  const coilOriginLabel = id => {
    const { shipName, alias } = coilOriginDetails(id)
    return [shipName, alias].filter(Boolean).join(' — ') || 'Origine inconnue'
  }
  const mergedCoilListIds = useMemo(() => {
    const liveCoilsById = new Map(data.coils.map(coil => [coil.id, coil]))
    const mergedIds = new Set()
    ;(data.archivedCoilLists || []).forEach(list => {
      ;(Array.isArray(list.snapshotCoils) ? list.snapshotCoils : []).forEach(snapshotCoil => {
        const liveCoil = liveCoilsById.get(snapshotCoil.id)
        if (liveCoil && liveCoil.listId !== list.id) mergedIds.add(liveCoil.listId)
      })
    })
    return mergedIds
  }, [data.coils, data.archivedCoilLists])
  const coilBoatColors = useMemo(() => {
    const boatNames = [...new Set(data.coils.map(coil =>
      coil.originShipName || coilOriginShipNameMap.get(coil.id) || coilListMap[coil.listId]?.shipName
    ).filter(Boolean))]
      .sort((a, b) => coilCollator.compare(a, b))
    return new Map(boatNames.map((name, index) => [
      name,
      `hsl(${index * 360 / boatNames.length} 70% 88%)`
    ]))
  }, [data.coils, coilListMap, coilOriginShipNameMap])
  const coilListCounts = useMemo(() => data.coils.reduce((counts, coil) => {
    counts[coil.listId] = (counts[coil.listId] || 0) + 1
    return counts
  }, {}), [data.coils])
  const lotColors = useMemo(() => {
    const lots = [...new Set(data.coils
      .map(coil => String(coil.lot ?? '').trim())
      .filter(Boolean))]
      .sort((a, b) => coilCollator.compare(a, b))
    return new Map(lots.map((lot, index) => [
      lot,
      `hsl(${index * 360 / lots.length} 70% 88%)`
    ]))
  }, [data.coils])
  const wagonLoads = useMemo(() => Object.fromEntries(
    data.wagons.map(w => [w.num, r3(w.coils.reduce((sum, id) => sum + (coilMap[id]?.weight || 0), 0))])
  ), [data.wagons, coilMap])
  const where = useMemo(() => {
    const m = {}
    data.wagons.forEach(w => w.coils.forEach(id => { m[id] = w.num }))
    return m
  }, [data.wagons])
  const load = w => wagonLoads[w.num] || 0
  const wagonMaxLoad = w => {
    const maxLoad = toLoadTonnes(w.maxLoad)
    return Number.isFinite(maxLoad) ? maxLoad : MAX
  }
  const isValidWagon = wagon => {
    const maxLoad = wagon.maxLoad == null ? MAX : toLoadTonnes(wagon.maxLoad)
    return validate(wagon.num).ok &&
      Number.isFinite(toTareTonnes(wagon.tare)) &&
      Number.isFinite(maxLoad) &&
      maxLoad > 15
  }
  const clearWagonMaxLoadDraft = num => setMaxLoadDrafts(d => {
    const next = { ...d }
    delete next[num]
    return next
  })
  const clearWagonEdit = num => {
    clearWagonMaxLoadDraft(num)
    setTareDrafts(d => {
      const next = { ...d }
      delete next[num]
      return next
    })
    setEditingWagons(current => {
      const next = new Set(current)
      next.delete(num)
      return next
    })
  }
  const beginWagonEdit = wagon => {
    setTareDrafts(d => ({ ...d, [wagon.num]: wagon.tare == null ? '' : Number(wagon.tare).toFixed(3) }))
    setMaxLoadDrafts(d => ({ ...d, [wagon.num]: wagonMaxLoad(wagon).toFixed(3) }))
    setEditingWagons(current => new Set(current).add(wagon.num))
  }
  const saveWagonEdit = num => {
    const wagon = data.wagons.find(item => item.num === num)
    if (!wagon) return
    const rawTare = String(tareDrafts[num] ?? '').trim()
    const tare = rawTare ? parseTareInput(rawTare) : wagon.tare == null ? null : Number(wagon.tare)
    if (tare != null && !Number.isFinite(tare)) return setMsg('La tare doit être au format xx.xxx (t) ou xxxxx (kg), entre 16 et 24 t')
    const maxLoad = toLoadTonnes(maxLoadDrafts[num])
    if (!(maxLoad > 15)) return setMsg('La charge utile doit être supérieure à 15 t et ne peut pas dépasser 80 t')
    const previousMaxLoad = wagonMaxLoad(wagon)
    const nextMaxLoad = r3(maxLoad)
    if (r3(previousMaxLoad) !== nextMaxLoad) {
      setPendingWagonMaxLoad({
        num,
        previousMaxLoad,
        nextMaxLoad,
        nextTare: tare == null ? null : r3(tare),
        closeEdit: true
      })
      return
    }
    if (tare != null) {
      setData(d => ({
        ...d,
        wagons: d.wagons.map(item => item.num === num ? { ...item, tare: r3(tare) } : item)
      }))
    }
    clearWagonEdit(num)
    setMsg('')
  }
  const commitWagonMaxLoad = num => {
    const draft = maxLoadDrafts[num]
    if (draft == null) return
    const maxLoad = toLoadTonnes(draft)
    if (!(maxLoad > 15)) return setMsg('La charge utile doit être supérieure à 15 t et ne peut pas dépasser 80 t')
    const wagon = data.wagons.find(w => w.num === num)
    if (!wagon) return
    const previousMaxLoad = wagonMaxLoad(wagon)
    const nextMaxLoad = r3(maxLoad)
    if (r3(previousMaxLoad) === nextMaxLoad) {
      clearWagonMaxLoadDraft(num)
      return
    }
    setPendingWagonMaxLoad({ num, previousMaxLoad, nextMaxLoad })
  }
  const confirmWagonMaxLoadChange = () => {
    if (!pendingWagonMaxLoad) return
    setData(d => ({
      ...d,
      wagons: d.wagons.map(w => w.num === pendingWagonMaxLoad.num
        ? {
            ...w,
            maxLoad: pendingWagonMaxLoad.nextMaxLoad,
            ...(pendingWagonMaxLoad.nextTare == null ? {} : { tare: pendingWagonMaxLoad.nextTare })
          }
        : w)
    }))
    if (pendingWagonMaxLoad.closeEdit) clearWagonEdit(pendingWagonMaxLoad.num)
    else clearWagonMaxLoadDraft(pendingWagonMaxLoad.num)
    setPendingWagonMaxLoad(null)
    setMsg('')
  }
  const cancelWagonMaxLoadChange = () => {
    if (!pendingWagonMaxLoad) return
    if (pendingWagonMaxLoad.closeEdit) clearWagonEdit(pendingWagonMaxLoad.num)
    else clearWagonMaxLoadDraft(pendingWagonMaxLoad.num)
    setPendingWagonMaxLoad(null)
  }
  const normalizeTonnesDraft = value => {
    const normalized = value.replace(/[^\d.,]/g, '')
    const separatorIndex = normalized.search(/[.,]/)
    const integerPart = normalized.slice(0, separatorIndex < 0 ? undefined : separatorIndex).slice(0, 6)
    const fraction = separatorIndex < 0
      ? ''
      : normalized.slice(separatorIndex + 1).replace(/[.,]/g, '')
    return separatorIndex < 0
      ? integerPart
      : `${integerPart}${normalized[separatorIndex]}${fraction.slice(0, 3)}`
  }
  const setWagonMaxLoadDraft = (num, value) => {
    const draft = normalizeTonnesDraft(value)
    setMaxLoadDrafts(d => ({ ...d, [num]: draft }))
  }
  const renderWagonMaxLoad = (w, { editing = true, deferCommit = false, maxLength = 5 } = {}) => (
    <label className="max-load-editor">
      <span className="max-load-label">Charge utile</span>
      <span className="max-load-current">
        <strong className="max-load-value">{wagonMaxLoad(w).toFixed(3)} t</strong>
        {editing && (
          <input
            type="text"
            inputMode="decimal"
            className="wagon-spec-input"
            maxLength={maxLength}
            placeholder="00.000"
            aria-label={`Nouvelle charge utile du wagon ${fmt(w.num)} en tonnes`}
            value={maxLoadDrafts[w.num] ?? ''}
            onChange={e => setWagonMaxLoadDraft(w.num, e.target.value)}
            onBlur={deferCommit ? undefined : () => commitWagonMaxLoad(w.num)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (deferCommit) saveWagonEdit(w.num)
                else e.currentTarget.blur()
              }
            }}
          />
        )}
      </span>
    </label>
  )

  const assign = (id, wnum, force = false, allowPreviousRameReload = false, allowOriginMismatch = false) => {
    const c = coilMap[id]
    const w = data.wagons.find(x => x.num === wnum)
    if (!c || !w) return
    const currentWagon = where[id]
    if (!usedCoilListIds.includes(c.listId) && !currentWagon) {
      return setMsg(`La liste de la bobine ${id} n’est pas cochée dans Liste bobines.`)
    }
    if (currentWagon && currentWagon !== wnum && !force) {
      return setMsg(`Bobine déjà chargée sur ${fmt(currentWagon)} : confirmez le forçage`)
    }
    const extra = w.coils.includes(id) ? 0 : c.weight
    const limit = wagonMaxLoad(w)
    if (load(w) + extra > limit) return setMsg(`Refusé : ${fmt(wnum)} dépasserait ${limit} t`)
    if (previouslyLoadedCoilIds.has(id) && !currentWagon && !allowPreviousRameReload) {
      return requestConfirmation(
        `La bobine ${id} a déjà été chargée dans une rame précédente. Autoriser son rechargement sur ${fmt(wnum)} ?`,
        () => assign(id, wnum, force, true),
        {
          title: 'Rechargement d’une bobine déjà chargée',
          warning: 'Cette bobine provient d’une rame précédente ou exportée.',
          confirmLabel: 'Recharger'
        }
      )
    }
    const existingOriginIds = w.coils.filter(existingId => existingId !== id)
    const existingOriginKeys = new Set(existingOriginIds.map(coilOriginKey))
    const originKey = coilOriginKey(id)
    if (!allowOriginMismatch && existingOriginKeys.size && !existingOriginKeys.has(originKey)) {
      return requestConfirmation(
        `La bobine ${id} est différente des bobines déjà présentes dans le wagon ${fmt(wnum)}. Voulez-vous continuer ?`,
        () => assign(id, wnum, force, allowPreviousRameReload, true),
        {
          title: 'Bobine différente',
          warning: 'Vérifiez les bobines déjà présentes dans le wagon avant de continuer.',
          confirmLabel: 'Ajouter quand même'
        }
      )
    }
    const loadedAt = currentWagon === wnum ? c.loadedAt || new Date().toISOString() : new Date().toISOString()
    setData(d => ({
      ...d,
      coils: d.coils.map(coil => coil.id === id ? { ...coil, loadedAt, wagonNum: wnum } : coil),
      wagons: d.wagons.map(x => ({
        ...x,
        coils: x.num === wnum ? [...x.coils.filter(i => i !== id), id] : x.coils.filter(i => i !== id)
      }))
    }))
    setMsg('')
  }
  const unassign = id =>
    setData(d => ({
      ...d,
      coils: d.coils.map(coil => coil.id === id ? { ...coil, loadedAt: null, wagonNum: null } : coil),
      wagons: d.wagons.map(x => ({ ...x, coils: x.coils.filter(i => i !== id) }))
    }))

  const addWagon = () => {
    const v = validate(newNum)
    if (!v.ok) return setMsg(v.msg)
    if (data.wagons.some(w => w.num === v.digits)) return setMsg('Ce wagon existe déjà')
    const tare = parseTareInput(newTare)
    if (!Number.isFinite(tare)) return setMsg('La tare doit être au format xx.xxx (t) ou xxxxx (kg), entre 16 et 24 t')
    const maxLoad = toLoadTonnes(newMaxLoad)
    if (!(maxLoad > 15)) return setMsg('La charge utile D4 doit être supérieure à 15 t et ne peut pas dépasser 80 t')
    const prefix = v.digits.slice(0, 8)
    const wagon = { num: v.digits, coils: [], selected: false, tare: r3(tare), maxLoad: r3(maxLoad) }
    setData(d => {
      const next = { ...d, wagons: [...d.wagons, wagon] }
      const activeRame = d.rames.find(rame => rame.id === d.activeRameId && !rame.archived)
        || d.rames.find(rame => !rame.archived)
      if (activeRame) return { ...next, activeRameId: activeRame.id }
      const rame = createBlankRame(d.rames)
      return {
        ...next,
        rames: [...d.rames, { ...rame, snapshot: captureRameSnapshot(next) }],
        activeRameId: rame.id
      }
    })
    setNewNum(prefix)
    setNewTare('')
    setNewMaxLoad('')
    setShowCreate(false)
    setMsg('')
  }
  const newWagonValidation = validate(newNum)
  const canCreateWagon = newWagonValidation.ok &&
    !data.wagons.some(wagon => wagon.num === newWagonValidation.digits) &&
    Number.isFinite(parseTareInput(newTare)) &&
    toLoadTonnes(newMaxLoad) > 15
  const delWagon = num => {
    const wagon = data.wagons.find(w => w.num === num)
    if (!wagon || !isValidWagon(wagon)) {
      return setMsg('Impossible de supprimer ce wagon : son numéro, sa tare ou sa charge utile est invalide.')
    }
    if (wagon?.coils.length) {
      return setMsg(`Impossible de supprimer ce wagon : il contient encore ${wagon.coils.length} bobine(s). Déchargez-les d’abord.`)
    }
    const activeRameBecomesEmpty = Boolean(
      activeRame?.id === data.activeRameId &&
      wagon?.selected === true &&
      !data.wagons.some(item => item.selected === true && item.num !== num)
    )
    requestConfirmation(`Supprimer le wagon ${fmt(num)} ?`, () => {
      clearTimeout(wagonInactivityTimers.current.get(num))
      wagonInactivityTimers.current.delete(num)
      setCollapsedWagons(current => {
        const next = new Set(current)
        next.delete(num)
        return next
      })
      setData(d => {
        const removedWagon = d.wagons.find(w => w.num === num)
        if (!removedWagon) return d
        const archivedWagon = {
          ...removedWagon,
          selected: false,
          coils: [],
          archivedAt: new Date().toISOString()
        }
        return {
          ...d,
          archivedWagons: [
            ...(d.archivedWagons || []).filter(wagon => wagon.num !== num),
            archivedWagon
          ],
          wagons: d.wagons.filter(w => w.num !== num)
        }
      })
      if (activeRameBecomesEmpty) requestDeleteEmptyRame(activeRame)
    })
  }
  const restoreArchivedWagon = num => {
    const archivedWagon = (data.archivedWagons || []).find(wagon => wagon.num === num)
    if (!archivedWagon) return
    if (data.wagons.some(wagon => wagon.num === num)) {
      return setMsg(`Le wagon ${fmt(num)} existe déjà dans la liste des wagons.`)
    }
    const restoredWagon = { ...archivedWagon }
    delete restoredWagon.archivedAt
    setData(current => ({
      ...current,
      wagons: [...current.wagons, {
        ...restoredWagon,
        selected: false,
        coils: []
      }],
      archivedWagons: (current.archivedWagons || []).filter(wagon => wagon.num !== num)
    }))
    setMsg('')
  }
  const removeWagonFromRame = num => {
    const wagon = data.wagons.find(w => w.num === num)
    if (!wagon) return
    if (wagon.coils.length) {
      return setMsg(`Impossible de retirer ce wagon de la rame : déchargez d’abord ses ${wagon.coils.length} bobine(s).`)
    }
    clearTimeout(wagonInactivityTimers.current.get(num))
    wagonInactivityTimers.current.delete(num)
    setCollapsedWagons(current => {
      const next = new Set(current)
      next.delete(num)
      return next
    })
    const activeRameBecomesEmpty = Boolean(
      activeRame?.id === data.activeRameId &&
      wagon.selected === true &&
      !data.wagons.some(item => item.selected === true && item.num !== num)
    )
    setData(current => ({
      ...current,
      wagons: current.wagons.map(item => item.num === num ? { ...item, selected: false } : item)
    }))
    if (activeRameBecomesEmpty) requestDeleteEmptyRame(activeRame)
    setMsg('')
  }
  const delCoil = id => {
    const coil = data.coils.find(item => item.id === id)
    if (!coil) return
    const list = data.coilLists.find(item => item.id === coil.listId)
    requestConfirmation(
      `Archiver la bobine ${id} ?`,
      () => setData(d => {
        const archivedCoil = d.coils.find(item => item.id === id)
        if (!archivedCoil) return d
        return {
          ...d,
          coils: d.coils.filter(item => item.id !== id),
          archivedCoils: [
            ...(d.archivedCoils || []).filter(item => item.id !== id),
            { ...archivedCoil, archivedAt: new Date().toISOString() }
          ],
          wagons: d.wagons.map(wagon => ({
            ...wagon,
            coils: wagon.coils.filter(coilId => coilId !== id)
          }))
        }
      }),
      {
        title: 'Archiver une bobine',
        warning: `La bobine sera retirée de ${list ? `la liste « ${list.shipName}${list.lotSuffix ? ` — ${list.lotSuffix}` : ''} »` : 'sa liste'} et ne sera plus proposée au chargement. Elle restera dans l’Historique et pourra être restaurée. Si elle est chargée dans un wagon, elle en sera retirée.`,
        confirmLabel: 'Archiver la bobine'
      }
    )
  }
  const restoreArchivedCoil = id => {
    const archivedCoil = (data.archivedCoils || []).find(coil => coil.id === id)
    if (!archivedCoil) return
    if (data.coils.some(coil => coil.id === id)) {
      return setMsg(`La bobine ${id} existe déjà dans la liste de bobines.`)
    }
    const availableListIds = new Set([
      ...data.coilLists.map(list => list.id),
      ...data.archivedCoilLists.map(list => list.id)
    ])
    const listId = availableListIds.has(archivedCoil.listId)
      ? archivedCoil.listId
      : data.activeCoilListId
    if (!listId) return setMsg('Restaurez ou sélectionnez une liste de bobines avant de restaurer cette bobine.')
    const restoredCoil = { ...archivedCoil, listId, loadedAt: null, wagonNum: null }
    delete restoredCoil.archivedAt
    setData(current => ({
      ...current,
      coils: [...current.coils, restoredCoil],
      archivedCoils: (current.archivedCoils || []).filter(coil => coil.id !== id)
    }))
    setMsg('')
  }

  const createBlankRame = rames => ({
    id: newRameId(),
    name: nextRameName(rames),
    owner: currentUser,
    userGenerated: true,
    archived: false,
    createdAt: new Date().toISOString(),
    archivedAt: null,
    snapshot: { wagons: [], coils: [] }
  })
  const clearRameAssignments = current => ({
    wagons: current.wagons.map(wagon => ({ ...wagon, selected: false, coils: [] })),
    coils: current.coils.map(coil => ({ ...coil, loadedAt: null, wagonNum: null }))
  })
  const createNewRame = () => {
    const rames = data.rames.map(rame => rame.id === data.activeRameId
      ? { ...rame, snapshot: captureRameSnapshot(data, rame.snapshot) }
      : rame)
    const rame = createBlankRame(rames)
    setData({
      ...data,
      ...clearRameAssignments(data),
      rames: [...rames, rame],
      activeRameId: rame.id
    })
    setMsg('')
    if (coilRef.current) coilRef.current.value = ''
  }
  const switchRame = id => {
    const target = data.rames.find(rame => rame.id === id && !rame.archived)
    if (!target || target.id === data.activeRameId) return
    if ((target.snapshot?.wagons || []).some(wagon => !isLoadableWagon(wagon.num))) {
      return setMsg(LOADABLE_WAGON_ERROR)
    }
    const rames = data.rames.map(rame => rame.id === data.activeRameId
      ? { ...rame, snapshot: captureRameSnapshot(data, rame.snapshot) }
      : rame)
    const base = { ...data, rames }
    setData({
      ...base,
      ...restoreRameSnapshot(base, target.snapshot),
      activeRameId: target.id
    })
    setMsg('')
  }
  const moveWagonToRame = (num, sourceRameIds) => {
    const sourceRameIdSet = new Set(sourceRameIds)
    const movedAt = new Date().toISOString()
    setData(current => {
      const sourceRames = current.rames.filter(rame =>
        rame.id !== current.activeRameId &&
        sourceRameIdSet.has(rame.id) &&
        !rame.archived
      )
      const sourceWagons = sourceRames.flatMap(rame =>
        (Array.isArray(rame.snapshot?.wagons) ? rame.snapshot.wagons : [])
          .filter(wagon => wagon.num === num)
      )
      const sourceCoils = sourceRames.flatMap(rame =>
        Array.isArray(rame.snapshot?.coils) ? rame.snapshot.coils : []
      )
      const transferredCoilIds = new Set([
        ...sourceWagons.flatMap(wagon => Array.isArray(wagon.coils) ? wagon.coils : []),
        ...sourceCoils.filter(coil => coil.wagonNum === num).map(coil => coil.id)
      ])
      const sourceCoilsById = new Map(sourceCoils.map(coil => [coil.id, coil]))
      const sourceWagon = sourceWagons[0]
      const wagonExists = current.wagons.some(wagon => wagon.num === num)
      if (!wagonExists && !sourceWagon) return current

      const wagons = current.wagons.map(wagon => {
        const wagonCoils = Array.isArray(wagon.coils) ? wagon.coils : []
        const coils = wagonCoils.filter(id => !transferredCoilIds.has(id))
        if (wagon.num === num) {
          return {
            ...wagon,
            selected: true,
            coils: [...new Set([...coils, ...transferredCoilIds])]
          }
        }
        return coils.length === wagonCoils.length ? wagon : { ...wagon, coils }
      })
      if (!wagonExists && sourceWagon) {
        wagons.push({
          ...sourceWagon,
          selected: true,
          coils: [...new Set([
            ...(Array.isArray(sourceWagon.coils) ? sourceWagon.coils : []),
            ...transferredCoilIds
          ])]
        })
      }

      const currentCoilIds = new Set(current.coils.map(coil => coil.id))
      const coils = current.coils.map(coil => {
        if (!transferredCoilIds.has(coil.id)) return coil
        const source = sourceCoilsById.get(coil.id)
        return {
          ...source,
          ...coil,
          wagonNum: num,
          loadedAt: source?.loadedAt || coil.loadedAt || movedAt
        }
      })
      sourceCoilsById.forEach((coil, id) => {
        if (transferredCoilIds.has(id) && !currentCoilIds.has(id)) {
          coils.push({ ...coil, wagonNum: num, loadedAt: coil.loadedAt || movedAt })
        }
      })

      const rames = current.rames.map(rame => {
        if (!sourceRameIdSet.has(rame.id) || rame.id === current.activeRameId) return rame
        const snapshotWagons = Array.isArray(rame.snapshot?.wagons) ? rame.snapshot.wagons : []
        const snapshotCoils = Array.isArray(rame.snapshot?.coils) ? rame.snapshot.coils : []
        return {
          ...rame,
          snapshot: {
            ...rame.snapshot,
            wagons: snapshotWagons.filter(wagon => wagon.num !== num),
            coils: snapshotCoils.filter(coil => !transferredCoilIds.has(coil.id))
          }
        }
      })
      return { ...current, rames, wagons, coils }
    })
    setMsg('')
  }
  const handleWagonRameChange = (num, checked) => {
    if (!checked) {
      setData(current => ({
        ...current,
        wagons: current.wagons.map(wagon => wagon.num === num ? { ...wagon, selected: false } : wagon)
      }))
      return
    }
    if (!isLoadableWagon(num)) return setMsg(LOADABLE_WAGON_ERROR)
    const targetRame = data.rames.find(rame =>
      rame.id === data.activeRameId && !rame.archived && !rame.desserteAvailable
    )
    const sourceRames = data.rames.filter(rame =>
      rame.id !== data.activeRameId &&
      !rame.archived &&
      !rame.desserteAvailable &&
      (Array.isArray(rame.snapshot?.wagons) ? rame.snapshot.wagons : [])
        .some(wagon => wagon.num === num)
    )
    if (!sourceRames.length || !targetRame) {
      setData(current => ({
        ...current,
        wagons: current.wagons.map(wagon => wagon.num === num ? { ...wagon, selected: true } : wagon)
      }))
      return
    }
    const sourceNames = sourceRames.map(rame => `« ${rame.name} »`).join(', ')
    requestConfirmation(
      `Déplacer le wagon ${fmt(num)} de ${sourceNames} vers « ${targetRame.name} » ?`,
      () => moveWagonToRame(num, sourceRames.map(rame => rame.id)),
      {
        title: 'Changer le wagon de rame',
        warning: 'Le wagon et les bobines chargées dessus seront retirés de l’ancienne rame et transférés dans la rame active.',
        confirmLabel: 'Déplacer',
        cancelLabel: 'Annuler'
      }
    )
  }
  const openRameRename = rame => {
    setEditingRameId(rame.id)
    setEditedRameName(rame.name)
    setRameRenameError('')
  }
  const closeRameRename = () => {
    setEditingRameId('')
    setEditedRameName('')
    setRameRenameError('')
  }
  const saveRameRename = () => {
    if (!editingRame) return closeRameRename()
    const name = editedRameName.trim()
    if (!name) {
      if (editingRameIsEmpty) return deleteRameFromRename()
      return setRameRenameError('Le nom de la rame ne peut pas être vide.')
    }
    if (data.rames.some(item =>
      item.id !== editingRame.id &&
      !item.archived &&
      item.owner === editingRame.owner &&
      normalizeListText(item.name) === normalizeListText(name) &&
      !(isDesserteRame(item) && isDesserteRame(editingRame))
    )) {
      return setRameRenameError('Ce nom de rame est déjà utilisé.')
    }
    const renamedRame = editingRame
    setData(current => ({
      ...current,
      rames: current.rames.map(item => item.id === renamedRame.id
        ? { ...item, name, ...(isUserGeneratedRame(item) ? { userGenerated: true } : {}) }
        : item)
    }))
    if (renamedRame.desserteAvailable === true) {
      availableDessertesRefreshVersion.current++
      availableDesserteNameOverridesRef.current.set(renamedRame.id, name)
      setAvailableDessertes(current => {
        let updated = false
        const next = current.map(item => {
          if (item.id !== renamedRame.id) return item
          updated = true
          return { ...item, name }
        })
        if (!updated) {
          next.push({
            id: renamedRame.id,
            name,
            owner: renamedRame.owner || currentUser,
            createdAt: renamedRame.createdAt,
            wagonCount: Array.isArray(renamedRame.snapshot?.wagons)
              ? renamedRame.snapshot.wagons.length
              : 0
          })
        }
        return next
      })
    }
    closeRameRename()
    setMsg('')
  }
  const deleteRameFromRename = () => {
    if (!editingRame || !editingRameIsEmpty) return
    if (isRameOne(editingRame)) {
      return setRameRenameError('La rame 1 doit être conservée.')
    }
    if (activeRames.length <= 1) {
      return setRameRenameError('Au moins une rame active doit être conservée.')
    }
    const rame = editingRame
    closeRameRename()
    requestDeleteEmptyRame(rame)
  }
  const handleRameDeleteClick = () => {
    if (!editingRame) return
    if (isRameOne(editingRame)) {
      return setRameRenameError('La rame 1 doit être conservée.')
    }
    if (!editingRameIsEmpty) {
      return requestConfirmation(
        `La rame « ${editingRame.name} » contient encore des wagons et ne peut pas être supprimée.`,
        () => {},
        {
          title: 'Rame non vide',
          warning: 'Retirez ou déplacez tous les wagons avant de supprimer cette rame.',
          confirmLabel: 'Compris'
        }
      )
    }
    if (activeRames.length <= 1) {
      return requestConfirmation(
        'La dernière rame active ne peut pas être supprimée.',
        () => {},
        {
          title: 'Suppression impossible',
          warning: 'Au moins une rame active doit être conservée.',
          confirmLabel: 'Compris'
        }
      )
    }
    deleteRameFromRename()
  }
  const renameAvailableDesserte = desserte => {
    const rame = data.rames.find(item =>
      item.id === desserte.id &&
      !item.archived &&
      (item.desserteAvailable === true || isUserGeneratedRame(item))
    )
    if (!rame) return setMsg('Cette desserte n’est plus disponible. Actualisez les données.')
    if (currentUser !== 'bob0' && rame.owner !== currentUser) {
      return setMsg('Vous ne pouvez modifier que vos propres dessertes.')
    }
    openRameRename(rame)
  }
  const deleteAvailableDesserte = desserte => {
    const rame = data.rames.find(item =>
      item.id === desserte.id &&
      !item.archived &&
      (item.desserteAvailable === true || isUserGeneratedRame(item))
    )
    if (!rame) return setMsg('Cette desserte n’est plus disponible. Actualisez les données.')
    if (currentUser !== 'bob0' && rame.owner !== currentUser) {
      return setMsg('Vous ne pouvez supprimer que vos propres dessertes disponibles.')
    }
    if (isRameOne(rame)) {
      return setMsg('La rame 1 doit être conservée.')
    }
    if (isUserGeneratedRame(rame) && !rameHasWagons(rame, data)) {
      return setMsg('Une rame vide ne peut pas être envoyée dans l’Historique.')
    }
    requestConfirmation(
      `Supprimer la desserte « ${rame.name} » ?`,
      () => {
        availableDessertesRefreshVersion.current++
        const archivedAt = new Date().toISOString()
        let rames = data.rames.map(item => item.id === rame.id
          ? { ...item, archived: true, archivedAt, archivedReason: 'deleted' }
          : item)
        if (!rames.some(item => !item.archived && !item.desserteAvailable)) {
          rames = [...rames, createBlankRame(rames)]
        }
        const nextActiveRame = rames.find(item =>
          item.id === data.activeRameId && !item.archived && !item.desserteAvailable
        ) || rames.find(item => !item.archived && !item.desserteAvailable)
        if (!nextActiveRame) {
          setMsg('Impossible de supprimer la dernière rame active.')
          return
        }
        const next = { ...data, rames, activeRameId: nextActiveRame.id }
        setData(nextActiveRame.id === data.activeRameId
          ? next
          : { ...next, ...restoreRameSnapshot(next, nextActiveRame.snapshot) })
        setAvailableDessertes(current => current.filter(item => item.id !== rame.id))
        setMsg('Desserte supprimée et conservée dans l’Historique.')
      },
      {
        title: 'Suppression d’une desserte disponible',
        warning: 'Cette desserte sera retirée du menu et conservée dans l’historique.',
        confirmLabel: 'Supprimer'
      }
    )
  }
  const archiveRame = rameToArchive => {
    if (!rameToArchive || rameToArchive.archived) return setMsg('Cette rame n’est plus active.')
    if (!rameHasWagons(rameToArchive, data)) {
      return setMsg('Une rame vide ne peut pas être clôturée ni envoyée dans l’Historique.')
    }
    if (currentUser !== 'bob0' && rameToArchive.owner !== currentUser) {
      return setMsg('Vous ne pouvez clôturer que vos propres rames.')
    }
    requestConfirmation(
      `Clôturer la rame « ${rameToArchive.name} » ? Elle sera conservée dans l’historique et pourra être restaurée.`,
      () => {
        const archivedAt = new Date().toISOString()
        let rames = data.rames.map(rame => rame.id === rameToArchive.id
          ? {
              ...rame,
              archived: true,
              archivedAt,
              archivedReason: 'closed',
              snapshot: rame.id === data.activeRameId
                ? captureRameSnapshot(data, rame.snapshot)
                : rame.snapshot
            }
          : rame)
        const owner = rameToArchive.owner || currentUser
        let ownerRames = rames.filter(rame =>
          rame.owner === owner && !rame.archived && !rame.desserteAvailable
        )
        if (!ownerRames.length) {
          const fallback = {
            ...createBlankRame(rames.filter(rame => rame.owner === owner)),
            owner
          }
          rames = [...rames, fallback]
          ownerRames = [fallback]
        }
        if (rameToArchive.id === data.activeRameId) {
          const target = ownerRames[0]
          const base = { ...data, rames, activeRameId: target.id }
          setData({ ...base, ...restoreRameSnapshot(base, target.snapshot) })
        } else {
          setData({ ...data, rames })
        }
        setMsg('')
      }
    )
  }
  const restoreArchivedRame = id => {
    const target = data.rames.find(rame => rame.id === id && rame.archived)
    if (!target) return
    const expiresAt = rameRestoreExpiresAt(target)
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) {
      return setMsg(Number.isFinite(expiresAt)
        ? 'Cette rame n’est plus restaurable : le délai de 24 h est écoulé'
        : 'La date de clôture de cette rame est invalide : restauration impossible')
    }
    if ((target.snapshot?.wagons || []).some(wagon => !isLoadableWagon(wagon.num))) {
      return setMsg(LOADABLE_WAGON_ERROR)
    }
    const hasActiveName = name => data.rames.some(rame =>
      rame.id !== id &&
      !rame.archived &&
      !rame.desserteAvailable &&
      normalizeListText(rame.name) === normalizeListText(name)
    )
    let restoredName = target.name
    if (hasActiveName(restoredName)) {
      restoredName = `${target.name} RESTAUREE`
      let suffix = 2
      while (hasActiveName(restoredName)) {
        restoredName = `${target.name} RESTAUREE (${suffix++})`
      }
    }
    const rames = data.rames.map(rame => {
      if (rame.id === data.activeRameId) {
        return { ...rame, snapshot: captureRameSnapshot(data, rame.snapshot) }
      }
      if (rame.id === id) return { ...rame, name: restoredName, archived: false, archivedAt: null }
      return rame
    })
    const base = { ...data, rames, activeRameId: id }
    setData({ ...base, ...restoreRameSnapshot(base, target.snapshot) })
    setTab('chargement')
    setMsg('')
  }
  const restoreArchivedDesserte = id => {
    const target = data.rames.find(rame =>
      rame.id === id && rame.archived && rame.desserteAvailable === true
    )
    if (!target) return
    const expiresAt = rameRestoreExpiresAt(target)
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) {
      return setMsg(Number.isFinite(expiresAt)
        ? 'Cette desserte n’est plus restaurable : le délai de 24 h est écoulé'
        : 'La date de suppression de cette desserte est invalide : restauration impossible')
    }
    const hasActiveName = name => data.rames.some(rame =>
      rame.id !== id &&
      !rame.archived &&
      normalizeListText(rame.name) === normalizeListText(name)
    )
    let restoredName = target.name
    if (hasActiveName(restoredName)) {
      restoredName = `${target.name} RESTAUREE`
      let suffix = 2
      while (hasActiveName(restoredName)) {
        restoredName = `${target.name} RESTAUREE (${suffix++})`
      }
    }
    const restoredDesserte = {
      ...target,
      name: restoredName,
      archived: false,
      archivedAt: null
    }
    setData(current => ({
      ...current,
      rames: current.rames.map(rame => rame.id === id ? restoredDesserte : rame)
    }))
    availableDessertesRefreshVersion.current++
    setAvailableDessertes(current => [
      ...current.filter(desserte => desserte.id !== id),
      {
        id,
        name: restoredName,
        owner: target.owner || currentUser,
        createdAt: target.createdAt,
        wagonCount: Array.isArray(target.snapshot?.wagons) ? target.snapshot.wagons.length : 0
      }
    ])
    setTab('dessertes')
    setMsg('Desserte restaurée dans les dessertes disponibles.')
  }

  const isCoilListDuplicate = (shipName, lotSuffix, exceptId = '', { includeArchived = true } = {}) =>
    [...data.coilLists, ...(includeArchived ? data.archivedCoilLists || [] : [])].some(list =>
      list.id !== exceptId &&
      normalizeListText(list.shipName) === shipName &&
      normalizeListText(list.lotSuffix) === lotSuffix
    )

  const createCoilList = () => {
    const shipName = normalizeNewListName(newShipName)
    const lotSuffix = normalizeListText(newLotSuffix) || '-'
    if (!shipName) return setMsg('Saisissez le nom du bateau')
    if (isCoilListDuplicate(shipName, lotSuffix)) return setMsg('Une liste avec ce nom et ce N° de Lot existe déjà')
    const list = { id: newCoilListId(), shipName, lotSuffix, importSources: [], locked: false }
    setData(d => ({
      ...d,
      coilLists: [...d.coilLists, list],
      activeCoilListId: list.id,
      usedCoilListIds: [...new Set([...(d.usedCoilListIds || []), list.id])]
    }))
    setNewShipName('')
    setNewLotSuffix('')
    setShowNewCoilListForm(false)
    setShowMergeCoilLists(false)
    setMsg('')
  }

  const mergeCoilLists = () => {
    const sourceLists = data.coilLists.filter(list => mergeCoilListIds.includes(list.id))
    const shipName = normalizeNewListName(mergeShipName)
    if (sourceLists.length < 2) return setMsg('Sélectionnez au moins deux listes à fusionner')
    if (!shipName) return setMsg('Saisissez le nom de la nouvelle liste')
    const lotSuffix = normalizeListText(mergeLotSuffix) || '-'
    if (isCoilListDuplicate(shipName, lotSuffix)) return setMsg('Une liste avec ce nom et ce N° de Lot existe déjà')
    const destinationList = {
      id: newCoilListId(),
      shipName,
      lotSuffix,
      importSources: sourceLists.flatMap(list => list.importSources || []),
      locked: false
    }
    const sourceIds = new Set(sourceLists.map(list => list.id))
    const sourceShipNames = new Map(sourceLists.map(list => [list.id, list.shipName]))
    const sourceLotSuffixes = new Map(sourceLists.map(list => [list.id, list.lotSuffix || '']))
    const originByCoilId = new Map()
    const listsByOrigin = new Map()
    sourceLists.forEach(list => {
      const origins = new Map()
      data.coils.filter(coil => coil.listId === list.id).forEach(coil => {
        const name = coil.originShipName || coilOriginShipNameMap.get(coil.id) || sourceShipNames.get(list.id) || ''
        originByCoilId.set(coil.id, name)
        if (name) origins.set(normalizeListText(name), name)
      })
      origins.forEach((_, name) => {
        const listIds = listsByOrigin.get(name) || []
        listIds.push(list.id)
        listsByOrigin.set(name, listIds)
      })
    })
    const originOrdinalByList = new Map()
    listsByOrigin.forEach((listIds, name) => {
      if (listIds.length < 2) return
      listIds.forEach((listId, index) => {
        const ordinals = originOrdinalByList.get(listId) || new Map()
        ordinals.set(name, index + 1)
        originOrdinalByList.set(listId, ordinals)
      })
    })
    const archivedAt = new Date().toISOString()
    const archivedSources = sourceLists.map(list => ({
      ...list,
      archivedAt,
      snapshotCoils: data.coils.filter(coil => coil.listId === list.id).map(coil => ({ ...coil }))
    }))
    setData(d => ({
      ...d,
      coilLists: [...d.coilLists.filter(list => !sourceIds.has(list.id)), destinationList],
      archivedCoilLists: [...(d.archivedCoilLists || []), ...archivedSources],
      coils: d.coils.map(coil => {
        if (!sourceIds.has(coil.listId)) return coil
        const originShipName = originByCoilId.get(coil.id) || sourceShipNames.get(coil.listId) || ''
        const ordinal = originOrdinalByList.get(coil.listId)?.get(normalizeListText(originShipName))
        return {
          ...coil,
          originShipName: ordinal ? `${originShipName}-${ordinal}` : originShipName,
          originLotSuffix: coil.originLotSuffix
            ?? coilOriginLotSuffixMap.get(coil.id)
            ?? sourceLotSuffixes.get(coil.listId)
            ?? '',
          listId: destinationList.id
        }
      }),
      activeCoilListId: destinationList.id,
      usedCoilListIds: [
        ...(d.usedCoilListIds || []).filter(id => !sourceIds.has(id)),
        ...((d.usedCoilListIds || []).some(id => sourceIds.has(id)) ? [destinationList.id] : [])
      ]
    }))
    setShowMergeCoilLists(false)
    setMergeCoilListIds([])
    setMergeShipName('')
    setMergeLotSuffix('')
    setMsg('')
  }

  const editCoilListName = id => {
    const list = data.coilLists.find(item => item.id === id)
    if (!list) return
    setShowMergeCoilLists(false)
    setEditingCoilListId(list.id)
    setEditedShipName(list.shipName)
    setEditedLotSuffix(list.lotSuffix)
    setEditedBoatGroups(mergedCoilListIds.has(list.id)
      ? [...new Set(data.coils
          .filter(coil => coil.listId === list.id)
          .map(coil => coil.originShipName || coilOriginShipNameMap.get(coil.id))
          .filter(Boolean))].map(name => ({ originalName: name, name }))
      : [])
  }

  const saveCoilListName = () => {
    const shipName = normalizeListText(editedShipName)
    const lotSuffix = normalizeListText(editedLotSuffix)
    const groupNames = editedBoatGroups.map(group => normalizeListText(group.name) || '-')
    if (!shipName || !editingCoilListId) return setMsg('Saisissez un nom de bateau')
    if (isCoilListDuplicate(shipName, lotSuffix, editingCoilListId)) {
      return setMsg('Une liste avec ce nom et ce N° de Lot existe déjà')
    }
    if (new Set(groupNames).size !== groupNames.length) {
      return setMsg('Les noms des bateaux d’origine doivent être distincts')
    }
    const list = data.coilLists.find(item => item.id === editingCoilListId)
    const boatNames = new Map(editedBoatGroups.map((group, index) => [
      group.originalName,
      groupNames[index]
    ]))
    setData(d => ({
      ...d,
      coilLists: d.coilLists.map(list =>
        list.id === editingCoilListId ? { ...list, shipName, lotSuffix } : list
      ),
      coils: d.coils.map(coil => {
        if (coil.listId !== editingCoilListId) return coil
        const oldOriginName = coil.originShipName || coilOriginShipNameMap.get(coil.id)
        const newOriginName = oldOriginName ? boatNames.get(oldOriginName) || oldOriginName : undefined
        const isMergedList = mergedCoilListIds.has(editingCoilListId)
        const listSuffix = list?.lotSuffix ?? ''
        const lotValue = coil.lot == null ? null : String(coil.lot)
        const listSuffixIsPresent = Boolean(listSuffix && lotValue?.endsWith(listSuffix))
        const oldSuffix = listSuffixIsPresent
          ? listSuffix
          : isMergedList
          ? coil.originLotSuffix
            ?? coilOriginLotSuffixMap.get(coil.id)
            ?? listSuffix
            ?? ''
          : listSuffix
        const lotBase = lotValue == null
          ? coil.lotBase ?? null
          : listSuffixIsPresent
            ? coilLotBase(lotValue, listSuffix)
            : coil.lotBase ?? coilLotBase(lotValue, oldSuffix)
        return {
          ...coil,
          ...(newOriginName ? { originShipName: newOriginName } : {}),
          ...(lotBase != null ? { lotBase, lot: `${lotBase}${lotSuffix}` } : {}),
          originLotSuffix: lotSuffix
        }
      })
    }))
    setEditingCoilListId('')
    setEditedShipName('')
    setEditedLotSuffix('')
    setEditedBoatGroups([])
    setMsg('')
  }

  const delCoilList = id => {
    const list = data.coilLists.find(item => item.id === id)
    if (!list) return
    const listCoils = data.coils.filter(coil => coil.listId === list.id)
    const isEmpty = listCoils.length === 0
    const loadedCoils = listCoils.filter(coil => coil.wagonNum || coil.loadedAt).length
    requestConfirmation(
      `Supprimer la liste « ${list.shipName} » ?`,
      () => {
        const listToArchive = { ...list, archivedAt: new Date().toISOString() }
        setData(d => ({
          ...d,
          coilLists: d.coilLists.filter(item => item.id !== list.id),
          archivedCoilLists: isEmpty
            ? d.archivedCoilLists || []
            : [...(d.archivedCoilLists || []), listToArchive],
          usedCoilListIds: (d.usedCoilListIds || []).filter(id => id !== list.id),
          activeCoilListId: d.activeCoilListId === list.id
            ? d.coilLists.find(item => item.id !== list.id)?.id || ''
            : d.activeCoilListId
        }))
        setCoilPage(0)
        setEditingCoilListId(current => current === list.id ? '' : current)
        setEditedShipName('')
        setEditedLotSuffix('')
        setMsg('')
      },
      {
        title: isEmpty ? 'Suppression définitive de la liste vide' : 'Suppression de la liste',
        warning: isEmpty
          ? 'La liste est vide : sa suppression sera définitive et elle ne sera pas conservée dans l’Historique.'
          : `${listCoils.length} bobine(s), dont ${loadedCoils} chargée(s), seront conservées avec la liste dans l’Historique. Rien ne sera effacé et la liste pourra être restaurée.`,
        confirmLabel: isEmpty ? 'Supprimer définitivement' : 'Supprimer et archiver'
      }
    )
  }
  const restoreCoilList = id => {
    const archivedList = data.archivedCoilLists.find(list => list.id === id)
    if (!archivedList) return
    const list = { ...archivedList, archivedAt: null }
    const snapshotCoilIds = new Set((archivedList.snapshotCoils || []).map(coil => coil.id))
    setData(d => ({
      ...d,
      coilLists: [...d.coilLists, list],
      archivedCoilLists: d.archivedCoilLists.filter(item => item.id !== id),
      coils: d.coils.map(coil => snapshotCoilIds.has(coil.id) ? { ...coil, listId: id } : coil),
      activeCoilListId: list.id,
      usedCoilListIds: [...new Set([...(d.usedCoilListIds || []), list.id])]
    }))
    setMsg('')
  }

  const toggleHistoryDeletion = key => {
    setSelectedHistoryForDeletion(selected =>
      selected.includes(key) ? selected.filter(item => item !== key) : [...selected, key]
    )
  }
  const permanentlyDeleteSelectedHistory = () => {
    const rameIds = selectedHistoryForDeletion
      .filter(key => key.startsWith('rame:'))
      .map(key => key.slice('rame:'.length))
    const coilListIds = selectedHistoryForDeletion
      .filter(key => key.startsWith('list:'))
      .map(key => key.slice('list:'.length))
    const wagonNums = selectedHistoryForDeletion
      .filter(key => key.startsWith('wagon:'))
      .map(key => key.slice('wagon:'.length))
    const coilIds = selectedHistoryForDeletion
      .filter(key => key.startsWith('coil:'))
      .map(key => key.slice('coil:'.length))
    if (!rameIds.length && !coilListIds.length && !wagonNums.length && !coilIds.length) return
    requestConfirmation(
      `Supprimer définitivement ${rameIds.length + coilListIds.length + wagonNums.length + coilIds.length} historique(s) sélectionné(s) ?`,
      async () => {
        try {
          const response = await fetch(`${API_BASE}/history`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rames: rameIds, coilLists: coilListIds, wagons: wagonNums, coils: coilIds })
          })
          if (!response.ok) throw new Error(await response.text() || 'Suppression refusée')
          const deletedListIds = new Set(coilListIds)
          setData(d => {
            const deletedCoilIds = new Set(d.coils
              .filter(coil => deletedListIds.has(coil.listId))
              .map(coil => coil.id))
            return {
              ...d,
              rames: d.rames.filter(rame => !rame.archived || !rameIds.includes(rame.id)),
              archivedCoilLists: d.archivedCoilLists.filter(list => !deletedListIds.has(list.id)),
              archivedWagons: (d.archivedWagons || []).filter(wagon => !wagonNums.includes(wagon.num)),
              archivedCoils: (d.archivedCoils || []).filter(coil => !coilIds.includes(coil.id)),
              coils: d.coils.filter(coil => !deletedListIds.has(coil.listId)),
              wagons: d.wagons.map(wagon => ({
                ...wagon,
                coils: wagon.coils.filter(id => !deletedCoilIds.has(id))
              }))
            }
          })
          setSelectedHistoryForDeletion([])
          setMsg('Les historiques sélectionnés ont été supprimés définitivement')
        } catch (error) {
          console.error('Échec de suppression définitive des historiques :', error)
          setMsg('Impossible de supprimer définitivement les historiques sélectionnés')
        }
      },
      {
        title: 'Suppression définitive des historiques',
        warning: 'Attention : cette suppression est définitive et irréversible. Les historiques supprimés ne pourront pas être restaurés.',
        confirmLabel: 'Supprimer définitivement'
      }
    )
  }

  const startCoilImport = async (file, targetListId = activeCoilListId) => {
    if (!file) return
    const targetList = data.coilLists.find(list => list.id === targetListId)
    if (targetList?.locked) return setMsg('Cette liste est verrouillée. Déverrouillez-la pour importer des bobines.')
    coilImportUndoRef.current = null
    setCanUndoCoilImport(false)
    setShowMergeCoilLists(false)
    setShowNewCoilListForm(false)
    setCoilImportProgress('Ouverture du fichier Excel…')
    let workbook
    let contents
    try {
      await new Promise(resolve => window.requestAnimationFrame(resolve))
      contents = await file.arrayBuffer()
      setCoilImportProgress('Analyse du fichier Excel…')
      await new Promise(resolve => window.requestAnimationFrame(resolve))
      workbook = XLSX.read(contents, { type: 'array' })
      const sheets = workbook.SheetNames
      if (!sheets.length) throw new Error('Empty workbook')
      coilWorkbookRef.current = workbook
      const selectedSheet = sheets.length === 1 ? sheets[0] : ''
      setCoilImportProgress('Préparation de l’aperçu…')
      await new Promise(resolve => window.requestAnimationFrame(resolve))
      if (!coilImportHistoryOpen.current) {
        window.history.pushState({ coilImportPreview: true }, '', window.location.href)
        coilImportHistoryOpen.current = true
      }
      setCoilImport({
        ...previewRowsFromCsv(selectedSheet ? XLSX.utils.sheet_to_csv(workbook.Sheets[selectedSheet]) : ''),
        sheets,
        selectedSheet,
        archivedFileName: '',
        archivePending: true,
        sourceFileName: file.name,
        targetListId: targetListId || NEW_COIL_LIST,
        newShipName: '',
        newLotSuffix: ''
      })
      setNewShipName('')
      setNewLotSuffix('')
      setCoilImportProgress('')
      setMsg('')
    } catch (error) {
      setCoilImport(null)
      setCoilImportProgress('')
      coilWorkbookRef.current = null
      console.error('Échec de lecture du fichier Excel des bobines :', error)
      const reason = error instanceof Error ? error.message : String(error)
      setMsg(`Fichier Excel illisible : ${reason}`)
      if (coilRef.current) coilRef.current.value = ''
      return
    }

    try {
      const archive = await fetch(`${API_BASE}/imports?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: contents
      })
      if (!archive.ok) throw new Error('archive')
      const { fileName: archivedFileName } = await archive.json()
      if (coilWorkbookRef.current === workbook) {
        setCoilImport(current => current ? { ...current, archivedFileName, archivePending: false } : current)
      }
    } catch (error) {
      console.error('Échec de sauvegarde du fichier Excel des bobines :', error)
      if (coilWorkbookRef.current === workbook) {
        setCoilImport(null)
        coilWorkbookRef.current = null
        setMsg('Impossible de sauvegarder le fichier Excel')
      }
    }
  }
  const selectCoilImportSheet = async selectedSheet => {
    const workbook = coilWorkbookRef.current
    if (!workbook) return
    if (coilImport) {
      coilImportUndoRef.current = coilImport
      setCanUndoCoilImport(true)
    }
    setCoilImportProgress('Lecture de la feuille…')
    try {
      await new Promise(resolve => window.requestAnimationFrame(resolve))
      if (coilWorkbookRef.current !== workbook) return
      const sheet = workbook.Sheets[selectedSheet]
      const preview = previewRowsFromCsv(sheet ? XLSX.utils.sheet_to_csv(sheet) : '')
      setCoilImport(current => current
        ? { ...current, ...preview, sheets: current.sheets, selectedSheet }
        : current)
    } catch (error) {
      console.error('Échec de lecture de la feuille Excel des bobines :', error)
      setMsg('Impossible de préparer l’aperçu de cette feuille')
    } finally {
      if (coilWorkbookRef.current === workbook) setCoilImportProgress('')
    }
  }
  const openCoilImport = listId => {
    if (data.coilLists.find(list => list.id === listId)?.locked) {
      return setMsg('Cette liste est verrouillée. Déverrouillez-la pour importer des bobines.')
    }
    coilImportTargetListRef.current = listId
    setCoilListFramesOpen(current => ({ ...current, [listId]: false }))
    coilRef.current?.click()
  }

  const importSelectedCoils = () => {
    if (!coilImport) return
    const referenceColumn = coilImport.mappings.findIndex((field, i) => field === 'reference' && coilImport.columnVisible[i])
    const weightColumn = coilImport.mappings.findIndex((field, i) => field === 'weight' && coilImport.columnVisible[i])
    if (referenceColumn < 0 || weightColumn < 0) {
      return setMsg('Affichez et identifiez les colonnes Référence et Poids pour importer')
    }
    const newList = coilImport.targetListId === NEW_COIL_LIST
      ? {
          id: newCoilListId(),
          shipName: normalizeNewListName(coilImport.newShipName),
          lotSuffix: normalizeListText(coilImport.newLotSuffix),
          locked: false
        }
      : null
    if (newList && !newList.shipName) {
      return setMsg('Saisissez le nom du bateau')
    }
    if (newList && !newList.lotSuffix) newList.lotSuffix = '-'
    if (newList && isCoilListDuplicate(newList.shipName, newList.lotSuffix, '', { includeArchived: false })) {
      return setMsg('Une liste avec ce nom et ce N° de Lot existe déjà')
    }
    const destinationList = newList || data.coilLists.find(list => list.id === coilImport.targetListId)
    if (!destinationList) return setMsg('Sélectionnez une liste de destination valide')
    if (destinationList.locked) {
      return setMsg('Cette liste est verrouillée. Déverrouillez-la pour importer des bobines.')
    }
    const importSource = {
      fileName: coilImport.sourceFileName || coilImport.archivedFileName,
      sheets: coilImport.sheets
    }
    const map = new Map(data.coils.map(c => [c.id, c]))
    const archivedListIds = new Set((data.archivedCoilLists || []).map(list => list.id))
    const archivedCoilSnapshots = new Map((data.archivedCoilLists || []).map(list => [
      list.id,
      Array.isArray(list.snapshotCoils)
        ? list.snapshotCoils
        : data.coils.filter(coil => coil.listId === list.id).map(coil => ({ ...coil }))
    ]))
    const reactivatedCoilIds = new Set()
    const archivedListsWithReactivatedCoils = new Set()
    const importedReferences = new Set()
    const duplicateDetails = []
    let ok = 0, bad = 0, duplicates = 0
    const optionalColumns = [
      ['rank', 'rank'],
      ['width', 'width'],
      ['lot', 'lot'],
      ['boat', 'originShipName']
    ].map(([field, key]) => ({
      column: coilImport.mappings.findIndex((value, i) => value === field && coilImport.columnVisible[i]),
      key
    }))
    coilImport.sourceRows.forEach((row, i) => {
      if (i === 0 || !coilImport.includedRows[i] || !hasCell(row)) return
      const id = String(row[referenceColumn] ?? '').trim()
      const hasWeightOverride = Object.prototype.hasOwnProperty.call(coilImport.weightOverrides, i)
      const weight = hasWeightOverride
        ? toNum(coilImport.weightOverrides[i])
        : toTonnes(row[weightColumn], coilImport.headers[weightColumn])
      if (!id || !(weight > 0)) { bad++; return }
      if (importedReferences.has(id)) { duplicates++; return }
      const existing = map.get(id)
      const fromArchivedList = existing && archivedListIds.has(existing.listId)
      if (existing && !fromArchivedList) {
        duplicates++
        if (duplicateDetails.length < 3) {
          const existingList = data.coilLists.find(list => list.id === existing.listId)
          const listName = existingList
            ? `${existingList.shipName}${existingList.lotSuffix ? ` — ${existingList.lotSuffix}` : ''}`
            : 'liste inconnue'
          const lot = existing.lot == null || String(existing.lot).trim() === ''
            ? 'lot non renseigné'
            : `lot ${String(existing.lot).trim()}`
          duplicateDetails.push(`${id} : ${listName}, ${lot}`)
        }
        return
      }
      importedReferences.add(id)
      const existingList = existing && (
        data.coilLists.find(list => list.id === existing.listId)
        || (data.archivedCoilLists || []).find(list => list.id === existing.listId)
      )
      const oldSuffix = existing?.originLotSuffix
        ?? coilOriginLotSuffixMap.get(id)
        ?? existingList?.lotSuffix
        ?? ''
      const existingLotBase = existing?.lotBase ?? coilLotBase(existing?.lot, oldSuffix)
      const destinationLotSuffix = destinationList.lotSuffix || ''
      const coil = {
        ...existing,
        id,
        weight: r3(weight),
        listId: destinationList.id,
        ...(existingLotBase != null
          ? { lotBase: existingLotBase, lot: `${existingLotBase}${destinationLotSuffix}` }
          : {}),
        originLotSuffix: destinationLotSuffix,
        ...(fromArchivedList ? { wagonNum: null, loadedAt: null } : {})
      }
      optionalColumns.forEach(({ column, key }) => {
        if (column < 0 || String(row[column] ?? '').trim() === '') return
        const value = String(row[column]).trim()
        const numeric = toNum(value)
        if (key === 'lot') {
          coil.lotBase = value
          coil.lot = `${value}${destinationLotSuffix}`
          coil.originLotSuffix = destinationLotSuffix
        } else {
          coil[key] = key === 'originShipName'
            ? normalizeListText(value)
            : Number.isFinite(numeric) ? numeric : value
        }
      })
      map.set(id, coil)
      if (fromArchivedList) {
        reactivatedCoilIds.add(id)
        archivedListsWithReactivatedCoils.add(existing.listId)
      }
      ok++
    })
    setData(d => ({
      ...d,
      coils: [...map.values()],
      wagons: reactivatedCoilIds.size
        ? d.wagons.map(wagon => ({
            ...wagon,
            coils: wagon.coils.filter(id => !reactivatedCoilIds.has(id))
          }))
        : d.wagons,
      archivedCoilLists: (d.archivedCoilLists || []).map(list =>
        archivedListsWithReactivatedCoils.has(list.id) && !Array.isArray(list.snapshotCoils)
          ? { ...list, snapshotCoils: archivedCoilSnapshots.get(list.id) || [] }
          : list
      ),
      coilLists: newList
        ? [...d.coilLists, { ...newList, importSources: ok ? [importSource] : [] }]
        : d.coilLists.map(list =>
            list.id === destinationList.id && ok
              ? { ...list, importSources: [...(list.importSources || []), importSource] }
              : list
          ),
      activeCoilListId: destinationList.id,
      usedCoilListIds: [...new Set([...(d.usedCoilListIds || []), destinationList.id])]
    }))
    setCoilPage(0)
    closeCoilImport()
    setShowNewCoilListForm(false)
    setNewShipName('')
    setNewLotSuffix('')
    setCoilListFramesOpen(current => ({ ...current, [destinationList.id]: false }))
    const duplicateMessage = duplicates
      ? `, ${duplicates} référence(s) déjà présente(s) ignorée(s)${duplicateDetails.length
        ? ` (déjà dans : ${duplicateDetails.join('; ')}${duplicates > duplicateDetails.length ? '; autres…' : ''})`
        : ''}`
      : ''
    setMsg(`${ok} bobine(s) importée(s) dans « ${destinationList.shipName} »${duplicateMessage}${bad ? `, ${bad} ligne(s) ignorée(s)` : ''}`)
  }

  const prepareWagonImport = async (file, sourceType) => {
    if (!file) return
    setWagonImport(null)
    setWagonImportProgress(sourceType === 'pdf' ? 'Lecture du PDF…' : 'Lecture du fichier Excel…')
    try {
      const rows = sourceType === 'pdf' ? await readPdfWagonRows(file) : await readRows(file)
      const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0)
      if (!columnCount) throw new Error('Le fichier ne contient aucune colonne.')
      const sourceRows = rows.map(row =>
        Array.from({ length: columnCount }, (_, index) => row[index] ?? '')
      )
      const detectedHeaders = headersFor(sourceRows, 0, columnCount)
      const detectedMappings = inferWagonImportFields(detectedHeaders)
      const dataStart = detectedMappings.some(Boolean) ? 1 : 0
      const headers = dataStart ? detectedHeaders : Array.from(
        { length: columnCount },
        (_, index) => `Colonne ${index + 1}`
      )
      const mappings = dataStart ? detectedMappings : Array(columnCount).fill('')
      setWagonImport({
        sourceType,
        sourceFileName: file.name,
        sourceRows,
        headers,
        dataStart,
        mappings,
        columnVisible: mappings.map(Boolean),
        includedRows: sourceRows.map((row, index) =>
          index >= dataStart && row.some(value => String(value ?? '').trim())
        ),
        reviewing: false
      })
      setMsg('')
    } catch (error) {
      console.error(`Échec de lecture du fichier ${sourceType === 'pdf' ? 'PDF' : 'Excel'} des wagons :`, error)
      const reason = error instanceof Error ? error.message : String(error)
      setMsg(`Impossible de préparer l’import : ${reason}`)
    } finally {
      setWagonImportProgress('')
      if (wagRef.current) wagRef.current.value = ''
      if (pdfWagRef.current) pdfWagRef.current.value = ''
    }
  }
  const importWagons = () => {
    if (!wagonImport) return
    const isPdfImport = wagonImport.sourceType === 'pdf'
    const numberColumn = wagonImport.mappings.findIndex((field, index) =>
      field === 'num' && wagonImport.columnVisible[index]
    )
    if (numberColumn < 0) return setMsg('Sélectionnez et affichez la colonne N° du Véhicule/UTI.')
    const rankColumn = wagonImport.mappings.findIndex((field, index) =>
      field === 'rank' && wagonImport.columnVisible[index]
    )
    const tareColumn = wagonImport.mappings.findIndex((field, index) =>
      field === 'tare' && wagonImport.columnVisible[index]
    )
    const rows = wagonImport.sourceRows
      .map((row, index) => ({
        row,
        index,
        rank: rankColumn >= 0 ? String(row[rankColumn] ?? '').trim() : ''
      }))
      .filter(({ row, index }) =>
        index >= wagonImport.dataStart && wagonImport.includedRows[index] && row.some(value => String(value ?? '').trim())
      )
    if (rankColumn >= 0) {
      rows.sort((a, b) => {
        if (!a.rank && b.rank) return 1
        if (a.rank && !b.rank) return -1
        return coilCollator.compare(a.rank, b.rank) || a.index - b.index
      })
    }
    const wagonsByNum = new Map(data.wagons.map(wagon => [wagon.num, { ...wagon }]))
    const add = []
    const bad = []
    const importedOrder = []
    const importedNums = new Set()
    let updatedTares = 0
    let badTares = 0
    rows.forEach(({ row }) => {
      const raw = String(row[numberColumn] ?? '').trim()
      if (!raw) return
      const validated = validate(raw)
      if (!validated.ok) return bad.push(raw)
      let tare
      const rawTare = tareColumn >= 0
        ? String(row[tareColumn] ?? '').trim().replace(/\s*(?:kg|tonnes?|t)$/i, '')
        : ''
      if (rawTare) {
        tare = toTareTonnes(rawTare)
        if (!Number.isFinite(tare)) {
          badTares++
          tare = undefined
        }
      }
      const existing = wagonsByNum.get(validated.digits)
      if (existing) {
        if (tare !== undefined) {
          existing.tare = tare
          updatedTares++
        }
        if (isPdfImport && !importedNums.has(validated.digits)) {
          importedNums.add(validated.digits)
          importedOrder.push(validated.digits)
        }
        return
      }
      const wagon = {
        num: validated.digits,
        coils: [],
        selected: false,
        maxLoad: MAX,
        ...(tare !== undefined ? { tare } : {})
      }
      wagonsByNum.set(validated.digits, wagon)
      add.push(wagon)
      if (isPdfImport && !importedNums.has(validated.digits)) {
        importedNums.add(validated.digits)
        importedOrder.push(validated.digits)
      }
    })
    if (isPdfImport && !importedOrder.length) {
      setWagonImport(null)
      setMsg('Aucun wagon valide à importer dans la rame.')
      return
    }
    let importedRame = null
    if (isPdfImport) {
      const date = new Date()
      const baseName = `Desserte du ${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}${currentUser === 'bob0' ? '' : ` — ${currentUser}`}`
      let name = baseName
      let suffix = 2
      while (data.rames.some(rame =>
        !rame.archived && rame.name.trim().toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr')
      )) {
        name = `${baseName} (${suffix++})`
      }
      importedRame = {
        ...createBlankRame(data.rames),
        name,
        desserteAvailable: true
      }
    }
    const availableDesserteRame = importedRame?.desserteAvailable
      ? {
          ...importedRame,
          snapshot: {
            wagons: importedOrder
              .map(num => wagonsByNum.get(num))
              .filter(Boolean)
              .map(wagon => ({ ...wagon, selected: true, coils: [] })),
            coils: []
          }
        }
      : null
    if (availableDesserteRame) {
      availableDessertesRefreshVersion.current++
      setAvailableDessertes(currentDessertes => [
        ...currentDessertes.filter(desserte => desserte.id !== availableDesserteRame.id),
        {
          id: availableDesserteRame.id,
          name: availableDesserteRame.name,
          createdAt: availableDesserteRame.createdAt,
          wagonCount: availableDesserteRame.snapshot.wagons.length
        }
      ])
    }
    setData(current => {
      if (!importedRame) {
        return {
          ...current,
          wagons: [...current.wagons.map(wagon => wagonsByNum.get(wagon.num) || wagon), ...add]
        }
      }
      const rames = current.rames.map(rame => rame.id === current.activeRameId
        ? { ...rame, snapshot: captureRameSnapshot(current, rame.snapshot) }
        : rame)
      const cleared = clearRameAssignments(current)
      const allWagons = [
        ...current.wagons.map(wagon => wagonsByNum.get(wagon.num) || wagon),
        ...add
      ]
      const allWagonsByNum = new Map(allWagons.map(wagon => [wagon.num, wagon]))
      const importedSet = new Set(importedOrder)
      const otherWagons = allWagons
        .filter(wagon => !importedSet.has(wagon.num))
        .map(wagon => ({ ...wagon, selected: false, coils: [] }))
      const importedWagons = importedOrder
        .map(num => allWagonsByNum.get(num))
        .filter(Boolean)
        .map(wagon => ({ ...wagon, selected: true, coils: [] }))
      if (availableDesserteRame) return { ...current, rames: [...rames, availableDesserteRame] }
      const next = {
        ...current,
        ...cleared,
        wagons: [...otherWagons, ...importedWagons],
        rames: [...rames, importedRame],
        activeRameId: importedRame.id
      }
      return {
        ...next,
        rames: [...rames, { ...importedRame, snapshot: captureRameSnapshot(next) }]
      }
    })
    setWagonImport(null)
    if (isPdfImport) {
      setSelectedDesserteId('')
      setTab('dessertes')
    }
    const successMessage = isPdfImport
      ? `${importedOrder.length} wagon(s) importé(s) dans « ${importedRame.name} » ; sélectionnez la desserte dans « Dessertes disponibles » pour l’afficher dans Chargement.`
      : `${add.length} wagon(s) importé(s)`
    setMsg(`${successMessage}${updatedTares ? `, tare mise à jour pour ${updatedTares} wagon(s)` : ''}${bad.length ? `, ${bad.length} numéro(s) invalide(s) : ${bad.slice(0, 5).join(', ')}` : ''}${badTares ? `, masse(s) invalide(s) ignorée(s) : ${badTares}` : ''}`)
  }

  const applyDesserteState = (claimedState, stateRevisions) => {
    stateRevisionsRef.current = stateRevisions || claimedState.stateRevisions || {}
    inventoryRevisionRef.current = Number(claimedState.inventoryRevision) || inventoryRevisionRef.current
    const deletedHistory = claimedState.permanentlyDeletedHistory || []
    const deletedRameIds = new Set(deletedHistory.filter(item => item.kind === 'rame').map(item => item.id))
    const deletedCoilListIds = new Set(deletedHistory.filter(item => item.kind === 'coil-list').map(item => item.id))
    const coilLists = (claimedState.coilLists || []).filter(list => !deletedCoilListIds.has(list.id))
    const rames = (claimedState.rames || []).filter(rame => !deletedRameIds.has(rame.id))
    const activeCoilListId = coilLists.some(list => list.id === claimedState.activeCoilListId)
      ? claimedState.activeCoilListId
      : claimedState.activeCoilListId === '' ? '' : coilLists[0]?.id || ''
    refreshAfterSave.current = false
    setData({
      wagonSelectionInitialized: true,
      wagons: (claimedState.wagons || []).map(wagon => ({
        ...wagon,
        maxLoad: Number.isFinite(Number(wagon.maxLoad)) && Number(wagon.maxLoad) > 15
          ? Number(wagon.maxLoad)
          : MAX
      })),
      archivedWagons: claimedState.archivedWagons || [],
      coils: claimedState.coils || [],
      archivedCoils: claimedState.archivedCoils || [],
      coilLists,
      archivedCoilLists: (claimedState.archivedCoilLists || [])
        .filter(list => !deletedCoilListIds.has(list.id)),
      activeCoilListId,
      usedCoilListIds: (Array.isArray(claimedState.usedCoilListIds) ? claimedState.usedCoilListIds : [])
        .filter(id => coilLists.some(list => list.id === id)),
      rames,
      activeRameId: initialActiveRameId(rames, claimedState.activeRameId)
    })
    setAvailableDessertes(Array.isArray(claimedState.availableDessertes) ? claimedState.availableDessertes : [])
  }

  const setGeneratedDesserteUsed = (desserte, used) => {
    if (saved !== 'Enregistré') {
      setMsg('Attendez la fin de l’enregistrement avant de modifier cette desserte.')
      return
    }
    setData(current => {
      const rame = current.rames.find(item =>
        item.id === desserte.id && !item.archived && isUserGeneratedRame(item)
      )
      if (!rame || (currentUser !== 'bob0' && rame.owner !== currentUser)) return current
      return {
        ...current,
        rames: current.rames.map(item => item.id === rame.id
          ? { ...item, userGenerated: true, desserteUsed: used }
          : item)
      }
    })
    setMsg(used
      ? `« ${desserte.name} » est maintenant signalée comme desserte.`
      : `« ${desserte.name} » n’est plus signalée comme desserte.`)
  }

  const claimDesserte = async desserte => {
    if (saved !== 'Enregistré') {
      setMsg('Attendez la fin de l’enregistrement avant de réserver une desserte.')
      return
    }
    setClaimingDesserteId(desserte.id)
    setSelectedDesserteId(desserte.id)
    try {
      const response = await fetch(`${API_BASE}/dessertes/${encodeURIComponent(desserte.id)}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stateRevisions: stateRevisionsRef.current })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Impossible de réserver cette desserte.')
      try {
        window.localStorage.removeItem(pendingStateStorageKey)
      } catch {
        setMsg('Desserte réservée ; la sauvegarde locale de récupération n’a pas pu être effacée.')
      }
      if (!result.state) throw new Error('Desserte réservée, mais le serveur n’a pas renvoyé les données à afficher.')
      applyDesserteState(result.state, result.stateRevisions)
      setSelectedDesserteId('')
      setTab('chargement')
      setMsg('Desserte réservée et affichée dans Chargement.')
    } catch (error) {
      setSelectedDesserteId('')
      setMsg(error.message || 'Impossible de réserver cette desserte.')
    } finally {
      setClaimingDesserteId('')
    }
  }

  const releaseDesserte = async desserte => {
    if (desserte.userGenerated || isUserGeneratedRame(desserte)) {
      setGeneratedDesserteUsed(desserte, false)
      return
    }
    if (saved !== 'Enregistré') {
      setMsg('Attendez la fin de l’enregistrement avant de libérer cette desserte.')
      return
    }
    setClaimingDesserteId(desserte.id)
    try {
      const response = await fetch(`${API_BASE}/dessertes/${encodeURIComponent(desserte.id)}/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stateRevisions: stateRevisionsRef.current })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Impossible de libérer cette desserte.')
      try {
        window.localStorage.removeItem(pendingStateStorageKey)
      } catch {
        setMsg('Desserte libérée ; la sauvegarde locale de récupération n’a pas pu être effacée.')
      }
      if (!result.state) throw new Error('Desserte libérée, mais le serveur n’a pas renvoyé les données à afficher.')
      applyDesserteState(result.state, result.stateRevisions)
      setSelectedDesserteId('')
      setMsg('Desserte remise parmi les dessertes disponibles.')
    } catch (error) {
      setMsg(error.message || 'Impossible de libérer cette desserte.')
    } finally {
      setClaimingDesserteId('')
    }
  }

  const exportPlan = rameToExport => {
    if (!rameToExport?.archived) {
      requestConfirmation(
        `La rame « ${rameToExport?.name || activeRame?.name || ''} » doit être clôturée avant l’export.`,
        () => {},
        {
          title: 'Export impossible pour une rame active',
          warning: 'Clôturez la rame, puis utilisez le bouton « Exporter » dans son encadré de l’Historique.',
          confirmLabel: 'Compris'
        }
      )
      return
    }
    const exportDate = new Date()
    const dateLabel = exportDate.toLocaleDateString('fr-FR')
    const fileDate = [
      exportDate.getFullYear(),
      String(exportDate.getMonth() + 1).padStart(2, '0'),
      String(exportDate.getDate()).padStart(2, '0')
    ].join('-')
    const snapshot = rameToExport.snapshot || { wagons: [], coils: [] }
    const exportWagons = Array.isArray(snapshot.wagons) ? snapshot.wagons : []
    const exportCoilMap = {
      ...coilMap,
      ...Object.fromEntries((Array.isArray(snapshot.coils) ? snapshot.coils : []).map(coil => [coil.id, coil]))
    }
    const exportCoilLists = {
      ...Object.fromEntries(data.archivedCoilLists.map(list => [list.id, list])),
      ...coilListMap
    }
    const wagonCoilWeight = wagon => r3((Array.isArray(wagon.coils) ? wagon.coils : []).reduce(
      (sum, id) => sum + (exportCoilMap[id]?.weight || 0),
      0
    ))
    const exportCoils = exportWagons.flatMap(wagon =>
      (Array.isArray(wagon.coils) ? wagon.coils : []).map(id => exportCoilMap[id]).filter(Boolean)
    )
    const includeShipName = exportCoils.some(coil => String(exportCoilLists[coil.listId]?.shipName ?? '').trim())
    const includeLot = exportCoils.some(coil => String(coil.lot ?? '').trim())
    const extraHeaders = [
      ...(includeShipName ? ['Bateau'] : []),
      ...(includeLot ? ['Lot'] : [])
    ]
    const totalCoilWeight = r3(exportWagons.reduce((sum, wagon) => sum + wagonCoilWeight(wagon), 0))
    const hasMissingTare = exportWagons.some(wagon => wagon.tare == null || !Number.isFinite(Number(wagon.tare)))
    const totalTare = hasMissingTare
      ? null
      : r3(exportWagons.reduce((sum, wagon) => sum + Number(wagon.tare), 0))
    const totalGrossWeight = totalTare == null ? null : r3(totalCoilWeight + totalTare)
    const rows = [
      ['Date d’export', dateLabel],
      [],
      ['Wagon', 'Bobine', 'Poids bobine (t)', 'Tare wagon (t)', 'Total bobines wagon (t)', 'Bobines + tare (t)', ...extraHeaders]
    ]
    exportWagons.forEach(w => {
      const tareValue = w.tare == null ? null : Number(w.tare)
      const tare = tareValue != null && Number.isFinite(tareValue) ? r3(tareValue) : ''
      const coilWeight = wagonCoilWeight(w)
      const grossWeight = tare === '' ? '' : r3(coilWeight + tare)
      if (!Array.isArray(w.coils) || !w.coils.length) {
        rows.push([fmt(w.num), '', '', tare, coilWeight, grossWeight, ...extraHeaders.map(() => '')])
        return
      }
      w.coils.forEach((id, i) => {
        const coil = exportCoilMap[id]
        rows.push([
          i === 0 ? fmt(w.num) : '',
          id,
          coil?.weight ?? '',
          i === 0 ? tare : '',
          i === 0 ? coilWeight : '',
          i === 0 ? grossWeight : '',
          ...(includeShipName ? [exportCoilLists[coil?.listId]?.shipName ?? ''] : []),
          ...(includeLot ? [coil?.lot ?? ''] : [])
        ])
      })
    })
    rows.push([])
    const totalCoilCount = exportWagons.reduce(
      (count, wagon) => count + (Array.isArray(wagon.coils) ? wagon.coils.length : 0),
      0
    )
    rows.push([
      'TOTAL RAME',
      totalCoilCount,
      totalCoilWeight,
      totalTare ?? '',
      totalCoilWeight,
      totalGrossWeight ?? '',
      ...extraHeaders.map(() => '')
    ])
    const coilTotalsByClientLot = new Map()
    exportWagons.forEach(wagon => {
      const wagonCoils = Array.isArray(wagon.coils) ? wagon.coils : []
      wagonCoils.forEach(id => {
        const coil = exportCoilMap[id]
        const client = coil ? exportCoilLists[coil.listId]?.shipName ?? '' : ''
        const lot = coil?.lot ?? ''
        const key = JSON.stringify([client, lot])
        const total = coilTotalsByClientLot.get(key) ?? { client, lot, count: 0, weight: 0 }
        const weight = coil ? Number(coil.weight) : 0
        total.count += 1
        total.weight = r3(total.weight + (Number.isFinite(weight) ? weight : 0))
        coilTotalsByClientLot.set(key, total)
      })
    })
    rows.push([])
    rows.push(['RÉCAPITULATIF CLIENT / LOT'])
    rows.push(['Client', 'Lot', 'Nombre de bobines', 'Poids total bobines (t)'])
    const clientLotTotals = [...coilTotalsByClientLot.values()]
      .sort((a, b) => a.client.localeCompare(b.client) || String(a.lot).localeCompare(String(b.lot)))
    clientLotTotals.forEach(({ client, lot, count, weight }) => rows.push([client, lot, count, weight]))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Plan')
    XLSX.writeFile(wb, `relevage-${normalizeListText(rameToExport.name).replace(/\s+/g, '-')}-${fileDate}.xlsx`)
    const exportedCoilIds = [...new Set([
      ...(snapshot.exportedCoilIds || []),
      ...(Array.isArray(snapshot.coils) ? snapshot.coils.map(coil => coil.id) : []),
      ...exportWagons.flatMap(wagon => Array.isArray(wagon.coils) ? wagon.coils : [])
    ])]
    setData(d => ({
      ...d,
      rames: d.rames.map(rame => rame.id === rameToExport.id
        ? {
            ...rame,
            snapshot: {
              ...snapshot,
              exportedAt: new Date().toISOString(),
              exportedCoilIds
            }
          }
        : rame)
    }))
  }

  const loadingCoils = usedCoils.filter(coil => !previouslyLoadedCoilIds.has(coil.id))
  const free = loadingCoils.filter(coil => !where[coil.id])
  const noCoilLists = data.coilLists.length === 0
  const promptImportForActiveList = tab === 'bobines' && !adminVisualClears.lists && !coilImport &&
    !activeCoilList?.locked &&
    Boolean(activeCoilListId) && !activeCoilList?.importSources?.length &&
    coilListFramesOpen[activeCoilListId] === true
  const promptCoilListTab = tab !== 'bobines' && !promptImportForActiveList &&
    !adminVisualClears.lists && !coilImport && (noCoilLists || free.length === 0)
  useEffect(() => {
    if (!promptImportForActiveList) return
    const frame = window.requestAnimationFrame(() => {
      activeCoilListFrameRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [promptImportForActiveList, activeCoilListId])
  const filtered = useMemo(() => {
    const query = normalizeCoilReference(q)
    return listedCoils.filter(c => normalizeCoilReference(c.id).includes(query))
  }, [listedCoils, q])
  const chargedCoils = adminVisualClears.wagons ? 0 : data.coils.filter(coil => where[coil.id]).length
  const activeCoilListIsMerged = mergedCoilListIds.has(activeCoilListId)
  const groupColumnHasValues = listedCoils.some(coil => {
    const group = coil.originShipName || coilOriginShipNameMap.get(coil.id) || ''
    const normalizedGroup = normalizeListText(group)
    return normalizedGroup !== '' && normalizedGroup !== '-' && normalizedGroup !== '—'
  })
  const hideGroupAndRankColumns = activeCoilListIsMerged && !groupColumnHasValues
  const showShipNameColumn = activeCoilListIsMerged
    ? groupColumnHasValues
    : Boolean(activeCoilList?.shipName)
  const coilColumns = [
    ...(!hideGroupAndRankColumns && listedCoils.some(c => c.rank != null && c.rank !== '')
      ? [{ key: 'rank', label: 'Rang' }]
      : []),
    { key: 'id', label: 'Référence' },
    ...(showShipNameColumn && !hideGroupAndRankColumns ? [{
      key: 'shipName',
      label: activeCoilListIsMerged ? 'Groupe' : 'Bateau'
    }] : []),
    { key: 'weight', label: 'Poids' },
    ...(listedCoils.some(c => c.width != null && c.width !== '') ? [{ key: 'width', label: 'Largeur' }] : []),
    ...(listedCoils.some(c => c.lot != null && c.lot !== '') ? [{ key: 'lot', label: 'Lot' }] : []),
    { key: 'loadedAt', label: 'Chargée le' },
    { key: 'wagonNum', label: 'Wagon chargé' }
  ]
  const sortedCoils = useMemo(() => [...filtered].sort((a, b) => {
    const sortValue = coil => {
      if (coilSort.key === 'shipName') {
        return coil.originShipName || coilOriginShipNameMap.get(coil.id) || coilListMap[coil.listId]?.shipName
      }
      if (coilSort.key === 'wagonNum') return where[coil.id]
      return coil[coilSort.key]
    }
    const aValue = sortValue(a)
    const bValue = sortValue(b)
    const result = compareValues(aValue, bValue)
    return coilSort.direction === 'asc' ? result : -result
  }), [filtered, coilSort, coilListMap, coilOriginShipNameMap, where])
  const coilPageCount = Math.max(1, Math.ceil(sortedCoils.length / COILS_PER_PAGE))
  const currentCoilPage = Math.min(coilPage, coilPageCount - 1)
  const visibleCoils = sortedCoils.slice(
    currentCoilPage * COILS_PER_PAGE,
    (currentCoilPage + 1) * COILS_PER_PAGE
  )
  const previewColumns = coilImport
    ? coilImport.columnVisible.map((visible, index) =>
      coilImport.reviewing ? visible ? index : -1
        : coilImport.showHiddenColumns || visible ? index : -1
    ).filter(index => index >= 0)
    : []
  const pendingSelectionColumns = coilImport
    ? coilImport.mappings.map((mapping, index) => !mapping || !coilImport.columnVisible[index] ? index : -1).filter(index => index >= 0)
    : []
  const pendingSelectionKey = pendingSelectionColumns.join(',')
  useEffect(() => {
    if (!pendingSelectionColumns.length) {
      setPromptColumnIndex(null)
      return
    }
    setPromptColumnIndex(pendingSelectionColumns[0])
    const timer = window.setInterval(() => {
      setPromptColumnIndex(current => {
        const currentIndex = pendingSelectionColumns.indexOf(current)
        return pendingSelectionColumns[(currentIndex + 1) % pendingSelectionColumns.length]
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [pendingSelectionKey])
  const coilImportColumnsValid = !!coilImport?.selectedSheet &&
    !coilImport.archivePending &&
    !coilImportProgress &&
    coilImport.mappings.some((field, index) => field === 'reference' && coilImport.columnVisible[index]) &&
    coilImport.mappings.some((field, index) => field === 'weight' && coilImport.columnVisible[index])
  const coilImportReadyForSavePrompt = coilImportColumnsValid &&
    coilImport.mappings.some((field, index) => field === 'rank' && coilImport.columnVisible[index])
  const previewRows = coilImport
    ? coilImport.sourceRows.map((_, index) => index)
      .filter(index =>
        index !== 0
        && hasCell(coilImport.sourceRows[index])
        && (coilImport.reviewing
          ? coilImport.includedRows[index]
          : coilImport.showHiddenRows || coilImport.includedRows[index])
      )
      .sort((a, b) => {
        if (coilImport.sortColumn == null) return a - b
        const result = compareValues(
          coilImport.sourceRows[a][coilImport.sortColumn],
          coilImport.sourceRows[b][coilImport.sortColumn]
        )
        return (coilImport.sortDirection === 'asc' ? result : -result) || a - b
      })
    : []
  const coilImportColumnWidths = coilImport
    ? Object.fromEntries(previewColumns.map(column => {
      const longestCell = previewRows.reduce((longest, rowIndex) =>
        Math.max(longest, String(coilImport.sourceRows[rowIndex][column] ?? '').length),
      String(coilImport.headers[column] ?? '').length)
      return [column, Math.max(76, Math.min(180, Math.ceil(longestCell * 7 + 24)))]
    }))
    : {}
  const coilImportReview = coilImport ? (() => {
    const destinationList = data.coilLists.find(list => list.id === coilImport.targetListId)
    const destinationName = coilImport.targetListId === NEW_COIL_LIST
      ? [normalizeNewListName(coilImport.newShipName), normalizeListText(coilImport.newLotSuffix || '-')]
        .filter(Boolean).join(' — ')
      : destinationList
        ? `${destinationList.shipName}${destinationList.lotSuffix ? ` — ${destinationList.lotSuffix}` : ''}`
        : 'Liste non sélectionnée'
    const preservedColumns = coilImport.mappings
      .map((field, index) => field && coilImport.columnVisible[index] ? coilImport.headers[index] : '')
      .filter(Boolean)
    const preservedRows = coilImport.includedRows.filter((included, index) =>
      index !== 0 && included && hasCell(coilImport.sourceRows[index])
    ).length
    return { destinationName, preservedColumns, preservedRows }
  })() : null
  const selectedWagons = adminVisualClears.wagons || !loadingRames.some(rame => rame.id === data.activeRameId)
    ? []
    : data.wagons.filter(w => w.selected === true)
  let cumulativeCoilCount = 0
  let cumulativeCoilWeight = 0
  let cumulativeTareWeight = 0
  let cumulativeTareComplete = true
  const cumulativeLoadingTotals = selectedWagons.map(wagon => {
    const wagonCoils = wagon.coils.map(id => coilMap[id]).filter(Boolean)
    cumulativeCoilCount += wagonCoils.length
    cumulativeCoilWeight = r3(cumulativeCoilWeight + wagonCoils.reduce((sum, coil) => sum + coil.weight, 0))
    const tare = wagon.tare == null ? NaN : Number(wagon.tare)
    if (!Number.isFinite(tare)) {
      cumulativeTareComplete = false
    } else {
      cumulativeTareWeight = r3(cumulativeTareWeight + tare)
    }
    return {
      coilCount: cumulativeCoilCount,
      coilWeight: cumulativeCoilWeight,
      grossWeight: cumulativeTareComplete ? r3(cumulativeCoilWeight + cumulativeTareWeight) : null
    }
  })
  const selectedWagonKey = selectedWagons.map(w => w.num).join('|')
  const loadedWagonKey = selectedWagons.filter(w => w.coils.length > 0).map(w => w.num).join('|')
  const chargedWagons = selectedWagons.filter(w => w.coils.length > 0).length
  useEffect(() => {
    const activeWagons = new Set(selectedWagons.map(w => w.num))
    const lastTwoWagons = new Set(selectedWagons.slice(-2).map(w => w.num))
    wagonInactivityTimers.current.forEach((timer, num) => {
      if (activeWagons.has(num)) return
      clearTimeout(timer)
      wagonInactivityTimers.current.delete(num)
    })
    setCollapsedWagons(current => new Set(
      [...current].filter(num => activeWagons.has(num) && !lastTwoWagons.has(num))
    ))
    activeWagons.forEach(num => {
      clearTimeout(wagonInactivityTimers.current.get(num))
      resetWagonInactivityTimer(num)
    })
  }, [selectedWagonKey, loadedWagonKey])
  useEffect(() => {
    if (!isHoneywellDevice || tab !== 'chargement' || loading || !ready ||
      devicePickerOpen || pendingConfirmation || pendingWagonMaxLoad) return
    const scanWagon = selectedWagons.find(wagon => !editingWagons.has(wagon.num))
    if (!scanWagon) return
    setCollapsedWagons(current => {
      if (!current.has(scanWagon.num)) return current
      const next = new Set(current)
      next.delete(scanWagon.num)
      return next
    })
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(`coil-search-${scanWagon.num}`)?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [
    isHoneywellDevice,
    tab,
    loading,
    ready,
    devicePickerOpen,
    pendingConfirmation,
    pendingWagonMaxLoad,
    selectedWagonKey,
    editingWagons
  ])
  const loadingValidation = validate(loadingNum)
  const loadingNumberComplete = loadingValidation.digits.length === 12
  const loadingWagonTypeValid = isLoadableWagon(loadingValidation.digits)
  const loadingWagonNumberValid = loadingValidation.ok && loadingWagonTypeValid
  useEffect(() => {
    if (tab !== 'chargement' || !showLoadingAdd) {
      focusLoadingTareAfterValidNumber.current = false
      return
    }
    if (focusLoadingTareAfterValidNumber.current && loadingWagonNumberValid) {
      focusLoadingTareAfterValidNumber.current = false
      loadingTareRef.current?.focus()
    }
  }, [loadingNum, loadingWagonNumberValid, tab, showLoadingAdd])
  const existingLoadingWagon = loadingWagonNumberValid
    ? data.wagons.find(w => w.num === loadingValidation.digits)
    : null
  const loadingTareInputValue = normalizeTonneInput(loadingTare)
  const loadingMaxLoadInputValue = normalizeTonneInput(loadingMaxLoad)
  const loadingTareComplete = existingLoadingWagon?.tare != null
    ? Number.isFinite(toTareTonnes(existingLoadingWagon.tare))
    : Number.isFinite(parseTareInput(loadingTareInputValue))
  const loadingMaxLoadValue = existingLoadingWagon
    ? existingLoadingWagon.maxLoad == null ? MAX : toLoadTonnes(existingLoadingWagon.maxLoad)
    : parseLoadInput(loadingMaxLoadInputValue)
  const loadingTareRangeValue = existingLoadingWagon?.tare != null
    ? inputTonnesForFeedback(existingLoadingWagon.tare)
    : tareInputTonnesForFeedback(loadingTareInputValue)
  const loadingMaxLoadRangeValue = existingLoadingWagon
    ? existingLoadingWagon.maxLoad == null
      ? MAX
      : inputTonnesForFeedback(existingLoadingWagon.maxLoad)
    : loadInputTonnesForFeedback(loadingMaxLoadInputValue)
  const loadingMaxLoadComplete = Number.isFinite(loadingMaxLoadValue) && loadingMaxLoadValue > 15
  const loadingTareFeedbackClass = Number.isFinite(loadingTareRangeValue)
    ? loadingTareRangeValue < 16
      ? ' wagon-spec-input-too-low'
      : loadingTareRangeValue > 24
        ? ' wagon-spec-input-too-high'
        : loadingTareComplete
          ? ' wagon-spec-input-valid'
          : ''
    : ''
  const loadingMaxLoadFeedbackClass = Number.isFinite(loadingMaxLoadRangeValue)
    ? loadingMaxLoadRangeValue <= 15
      ? ' wagon-spec-input-too-low'
      : loadingMaxLoadRangeValue > MAX_WAGON_LOAD
        ? ' wagon-spec-input-too-high'
        : loadingMaxLoadComplete
          ? ' wagon-spec-input-valid'
          : ''
    : ''
  const canAddLoadingWagon = loadingWagonNumberValid && loadingTareComplete && loadingMaxLoadComplete
  useEffect(() => {
    if (showLoadingAdd && loadingWagonNumberValid && loadingTareComplete) {
      loadingMaxLoadRef.current?.focus()
    }
  }, [showLoadingAdd, loadingWagonNumberValid, loadingTareComplete])
  useEffect(() => {
    if (showLoadingAdd && !isSmartphoneDevice && (!existingLoadingWagon || isLoadingAddModal) && loadingMaxLoadComplete) {
      loadingValidateRef.current?.focus()
    }
  }, [showLoadingAdd, existingLoadingWagon, loadingMaxLoadComplete, isLoadingAddModal, isSmartphoneDevice])
  useEffect(() => {
    if (showCreate && Number.isFinite(parseTareInput(newTare))) {
      newMaxLoadRef.current?.focus()
    }
  }, [showCreate, newTare])
  const wagonQuery = wagonSearch.trim().toLowerCase()
  const wagonDigits = wagonSearch.replace(/\D/g, '')
  const filteredWagons = adminVisualClears.wagons
    ? []
    : data.wagons.filter(w =>
      !wagonQuery || fmt(w.num).toLowerCase().includes(wagonQuery) || (wagonDigits && w.num.includes(wagonDigits))
    ).sort((a, b) => a.num.localeCompare(b.num, 'fr', { numeric: true }))
  const toggleCoilSort = key => {
    setCoilPage(0)
    setCoilSort(current => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc'
    }))
  }
  const moveWagon = (num, direction) => {
    const currentOrder = selectedWagons.map(w => w.num)
    const currentIndex = currentOrder.indexOf(num)
    if (currentIndex < 0 || currentIndex + direction < 0 || currentIndex + direction >= currentOrder.length) return
    setData(d => {
      const orderedNums = d.wagons.filter(w => w.selected === true).map(w => w.num)
      const index = orderedNums.indexOf(num)
      const target = index + direction
      if (index < 0 || target < 0 || target >= orderedNums.length) return d
      ;[orderedNums[index], orderedNums[target]] = [orderedNums[target], orderedNums[index]]
      return { ...d, wagons: reorderSelectedWagons(d.wagons, orderedNums) }
    })
  }
  const reverseTrain = () => setData(d => {
    const orderedNums = d.wagons.filter(w => w.selected === true).map(w => w.num).reverse()
    return { ...d, wagons: reorderSelectedWagons(d.wagons, orderedNums) }
  })
  useEffect(() => {
    const handleKeyDown = event => {
      if (event.key.toLowerCase() !== 'i' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
      if (tab !== 'chargement' || !ready || loading || selectedWagons.length < 2) return
      if (pendingConfirmation || pendingWagonMaxLoad || editingRameId) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return
      event.preventDefault()
      reverseTrain()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [tab, ready, loading, selectedWagons.length, pendingConfirmation, pendingWagonMaxLoad, editingRameId])
  const addWagonToLoading = (forceInvalidKey = false) => {
    const v = validate(loadingNum)
    if (v.digits.length !== 12) return setMsg(v.msg)
    if (!isLoadableWagon(v.digits)) return setMsg(LOADABLE_WAGON_ERROR)
    const existing = data.wagons.find(w => w.num === v.digits)
    if (existing?.selected) return setMsg('Ce wagon est déjà dans le chargement')
    const tare = parseTareInput(normalizeTonneInput(loadingTare))
    if ((existing?.tare == null && !Number.isFinite(tare))) {
      return setMsg('La tare doit être au format xx.xxx (t) ou xxxxx (kg), entre 16 et 24 t')
    }
    const maxLoad = existing ? wagonMaxLoad(existing) : parseLoadInput(normalizeTonneInput(loadingMaxLoad))
    if (!(maxLoad > 15)) return setMsg('La charge utile D4 doit être supérieure à 15 t et ne peut pas dépasser 80 t')
    if (!v.ok && !forceInvalidKey) {
      return requestConfirmation(
        `La clé du wagon ${fmt(v.digits)} est invalide. Voulez-vous forcer son ajout au chargement ?`,
        () => addWagonToLoading(true),
        {
          title: 'Clé de contrôle invalide',
          warning: v.msg,
          confirmLabel: 'Forcer l’ajout',
          secondaryActionLabel: 'Corriger',
          onSecondaryAction: () => {
            const numberWithoutCheckDigit = v.digits.slice(0, 11)
            setLoadingNum(`${numberWithoutCheckDigit}${checkDigit(numberWithoutCheckDigit)}`)
          }
        }
      )
    }
    const prefix = v.digits.slice(0, 8)
    refreshAfterSave.current = false
    setData(d => {
      const wagon = d.wagons.find(w => w.num === v.digits)
      const rest = d.wagons.filter(w => w.num !== v.digits)
      const added = wagon
        ? {
            ...wagon,
            selected: true,
            ...(wagon.tare == null ? { tare: r3(tare) } : {})
          }
        : { num: v.digits, coils: [], selected: true, tare: r3(tare), maxLoad: r3(maxLoad) }
      return { ...d, wagons: [...rest, added] }
    })
    setLoadingNum(prefix)
    setLoadingTare('')
    setLoadingMaxLoad('')
    setShowLoadingAdd(false)
    setMsg('')
  }
  const cancelLoadingAdd = () => {
    setShowLoadingAdd(false)
    setLoadingNum('')
    setLoadingTare('')
    setLoadingMaxLoad('')
    setMsg('')
    if (activeRame && !rameHasWagons(activeRame, data)) {
      requestDeleteEmptyRame(activeRame)
    }
  }
  const openLoadingAddAt = position => {
    if (showLoadingAdd && loadingAddPosition === position) {
      cancelLoadingAdd()
      return
    }
    setLoadingAddPosition(position)
    setShowLoadingAdd(true)
  }
  const loadingValidateButton = canAddLoadingWagon && (
    <button
      ref={loadingValidateRef}
      className="wagon-validate-button"
      title="Ajouter ce wagon à la rame"
      onClick={() => addWagonToLoading()}
    >Valider Wagon</button>
  )
  const loadingAddFormContent = (
    <>
      <div className={`row wagon-add-form${existingLoadingWagon ? ' wagon-add-form-existing' : ''}${isLoadingAddModal ? ' wagon-add-form-fullscreen' : ''}`}>
        <div className="wagon-number-block">
          <WagonInput
            value={loadingNum}
            onChange={setLoadingNum}
            onEnter={() => loadingTareRef.current?.focus()}
            onValidKey={() => { focusLoadingTareAfterValidNumber.current = true }}
            autoFocus={isLoadingAddModal}
            modalLayout={isLoadingAddModal}
          />
        </div>
        <div className="wagon-specs-block">
          {(loadingWagonNumberValid || isSmartphoneDevice) && (
            <input
              ref={loadingTareRef}
              inputMode="decimal"
              className={`wagon-spec-input wagon-tare-input${loadingTareFeedbackClass}`}
              autoFocus={isLoadingAddModal && !loadingTareComplete}
              disabled={isSmartphoneDevice && !loadingWagonNumberValid}
              maxLength={6}
              placeholder="tare"
              title="Saisissez xx.xxx (t) ou xxxxx (kg), entre 16 et 24 t"
              value={existingLoadingWagon?.tare != null
                ? isSmartphoneDevice
                  ? existingLoadingWagon.tare.toFixed(3).replace('.', 'T')
                  : existingLoadingWagon.tare.toFixed(3)
                : isSmartphoneDevice && loadingTareComplete
                  ? formatTonneInput(loadingTare, parseTareInput)
                  : loadingTare}
              readOnly={existingLoadingWagon?.tare != null}
              onFocus={() => {
                if (isSmartphoneDevice) setLoadingTare(normalizeTonneInput)
              }}
              onChange={e => setLoadingTare(e.target.value)}
              onBlur={e => {
                if (isSmartphoneDevice) setLoadingTare(formatTonneInput(e.target.value, parseTareInput))
              }}
              onKeyDown={e => e.key === 'Enter' && loadingMaxLoadRef.current?.focus()}
            />
          )}
          {((loadingWagonNumberValid && loadingTareComplete) || isSmartphoneDevice) && (
            <input
              ref={loadingMaxLoadRef}
              inputMode="decimal"
              className={`wagon-spec-input wagon-max-load-input${loadingMaxLoadFeedbackClass}`}
              disabled={isSmartphoneDevice && (!loadingWagonNumberValid || !loadingTareComplete)}
              maxLength={6}
              aria-label="Charge utile D4 en tonnes ou kilogrammes"
              placeholder="maxi"
              title="Saisissez 5 chiffres en kg (ex. 70000) ou xx.xxx en t (ex. 70.000), maximum 80 t."
              value={existingLoadingWagon
                ? isSmartphoneDevice
                  ? wagonMaxLoad(existingLoadingWagon).toFixed(3).replace('.', 'T')
                  : wagonMaxLoad(existingLoadingWagon).toFixed(3)
                : isSmartphoneDevice && loadingMaxLoadComplete
                  ? formatTonneInput(loadingMaxLoad, parseLoadInput)
                  : loadingMaxLoad}
              readOnly={Boolean(existingLoadingWagon)}
              onFocus={() => {
                if (isSmartphoneDevice) setLoadingMaxLoad(normalizeTonneInput)
              }}
              onChange={e => {
                setLoadingMaxLoad(e.target.value)
              }}
              onBlur={e => {
                if (isSmartphoneDevice) setLoadingMaxLoad(formatTonneInput(e.target.value, parseLoadInput))
              }}
              onKeyDown={e => e.key === 'Enter' && addWagonToLoading()}
            />
          )}
          <div className="wagon-action-row">
            {isSmartphoneDevice ? (
              <>
                <button type="button" className="wagon-cancel-button" onClick={cancelLoadingAdd}>Refuser</button>
                {loadingValidateButton}
              </>
            ) : (
              <>
                {isHoneywellDevice && isLoadingAddModal ? null : loadingValidateButton}
                {!isLoadingAddModal && (
                  <button type="button" className="x" aria-label="Annuler" title="Annuler" onClick={cancelLoadingAdd}>×</button>
                )}
              </>
            )}
          </div>
        </div>
        {isHoneywellDevice && isLoadingAddModal && loadingValidateButton}
      </div>
      {loadingValidation.ok && !loadingWagonTypeValid && (
        <div className="wagon-match-status" role="alert">{LOADABLE_WAGON_ERROR}</div>
      )}
      {existingLoadingWagon && (
        <div className="wagon-match-status" role="status">
          Wagon déjà enregistré — tare {existingLoadingWagon.tare != null
            ? `reprise : ${existingLoadingWagon.tare.toFixed(3)} t`
            : 'non renseignée'} — charge utile : {wagonMaxLoad(existingLoadingWagon).toFixed(3)} t
        </div>
      )}
    </>
  )
  const loadingAddForm = showLoadingAdd && (
    isLoadingAddModal ? (
      <div className="loading-add-modal-backdrop">
        <section
          className="loading-add-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="loading-add-modal-title"
        >
          <div className="loading-add-modal-header">
            <h2 id="loading-add-modal-title">Ajouter wagon</h2>
            {!isSmartphoneDevice && (
              <button type="button" className="x" aria-label="Annuler" title="Annuler" onClick={cancelLoadingAdd}>×</button>
            )}
          </div>
          {loadingAddFormContent}
        </section>
      </div>
    ) : loadingAddFormContent
  )
  const barClass = (l, limit) => (l > limit ? 'red' : l >= limit * 0.9 ? 'orange' : 'green')
  const pageLabel = tab === 'chargement' ? 'Relevage Coils Contrisson'
    : tab === 'liste' ? 'Liste wagons'
      : tab === 'dessertes' ? 'Dessertes'
        : tab === 'bobines' ? 'Liste bobines' : tab === 'historique' ? 'Historique' : 'Admin'
  const showCoilListLoadHint = tab === 'bobines' && !coilImport &&
    usedCoilListIds.includes(activeCoilListId) &&
    Boolean(activeCoilList?.importSources?.length)
  const showInstallButton = !appInstalled || isHoneywellDevice
  const seasonalPaletteClass = isHoneywellDevice && seasonalPaletteEnabled
    ? ` app-honeywell-season-${seasonForDate(new Date())}`
    : ''
  const deviceModeLabel = DEVICE_MODES.find(mode => mode.value === deviceMode)?.label || 'Honeywell CN80'
  const installHelpText = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    ? 'Pour installer : touchez Partager, puis « Sur l’écran d’accueil ».'
    : 'Pour installer : ouvrez le menu du navigateur et choisissez « Installer l’application » ou « Ajouter à l’écran d’accueil ».'
  const sessionCountdownSeconds = sessionIdleCountdown ?? Math.ceil(SESSION_IDLE_TIMEOUT_MS / 1000)
  const sessionCountdownText = `${String(Math.floor(sessionCountdownSeconds / 60)).padStart(2, '0')}:${String(sessionCountdownSeconds % 60).padStart(2, '0')}`
  const sessionUserLabel = <span>Connecté : <strong>{currentUser}</strong></span>
  const sessionIdleTimer = currentUser && (
    <span className="session-idle-timer" role="timer" aria-label={`Déconnexion dans ${sessionCountdownText}`} title="Temps restant avant déconnexion après inactivité">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
      <span>{sessionCountdownText}</span>
    </span>
  )
  const sessionSavedStatus = (
    <span
      className={`saved${saved === 'Enregistré' ? ' saved-success' : ''}`}
      role="status"
      aria-label={saved || undefined}
      title={saved || undefined}
    >
      {saved === 'Enregistré' ? <SavedIcon /> : saved}
    </span>
  )
  const renderArchivedDesserteCard = desserte => {
    const wagons = desserte.snapshot?.wagons || []
    const stats = rameLoadingStats(desserte, data, false)
    const restoreExpiresAt = rameRestoreExpiresAt(desserte)
    const canRestore = Number.isFinite(restoreExpiresAt) && now < restoreExpiresAt
    return (
      <div className="card history-rame" style={rameStyle(desserte)} key={desserte.id}>
        <div className="card-head">
          <strong>{desserte.name}</strong>
          {currentUser === 'bob0' && <small>{desserte.owner}</small>}
        </div>
        <div className="tare">
          {desserte.archivedReason === 'closed' ? 'Clôturée' : 'Supprimée'} le {formatLoadedAt(desserte.archivedAt)}
          {isUsedDesserte(desserte) ? ' — desserte utilisée' : ' — desserte disponible'}
        </div>
        <div className="tare">{stats.wagonCount} wagon(s) — {stats.coilCount} bobine(s)</div>
        <div className="tare">
          Poids total des bobines : {stats.coilWeight == null ? 'indisponible' : `${stats.coilWeight.toFixed(3)} t`}
        </div>
        <div className="tare">
          Poids total de la rame (bobines + tares) : {stats.grossWeight == null ? 'indisponible (tare ou poids manquant)' : `${stats.grossWeight.toFixed(3)} t`}
        </div>
        <div className="history-rame-actions">
          <button className="primary" title="Exporter cette desserte" onClick={() => exportPlan(desserte)}>Exporter</button>
          <button
            className="primary"
            disabled={!canRestore}
            title={canRestore ? 'Restaurer cette desserte' : 'Le délai de restauration de 24 h est écoulé'}
            onClick={() => desserte.desserteAvailable === true
              ? restoreArchivedDesserte(desserte.id)
              : restoreArchivedRame(desserte.id)}
          >Restaurer la desserte</button>
        </div>
        {canRestore ? (
          <div className="tare">
            Restaurable jusqu’au {formatLoadedAt(restoreExpiresAt)}
          </div>
        ) : (
          <div className="tare">
            {Number.isFinite(restoreExpiresAt)
              ? 'Restauration impossible : délai de 24 h écoulé'
              : 'Date de suppression invalide : restauration impossible'}
          </div>
        )}
      </div>
    )
  }

  if (authChecking) {
    return <div className={`app${isHoneywellDevice ? ' app-honeywell' : ''}${is3310Device ? ' app-3310' : ''}`}><div className="page-loading">Vérification de la session…</div></div>
  }
  if (!currentUser) {
    return (
      <main
        ref={appKeyboardRootRef}
        className={`app auth-page${isHoneywellDevice ? ' app-honeywell' : ''}${isSmartphoneDevice ? ' app-smartphone' : ''}${is3310Device ? ' app-3310' : ''}`}
        style={smartphoneTypographyStyle}
      >
        <div className="auth-device-controls">
          <button
            className={`device-mode-button device-mode-button-${deviceMode}`}
            type="button"
            aria-label={`Appareil sélectionné : ${deviceModeLabel}`}
            aria-haspopup="dialog"
            title={`Appareil sélectionné : ${deviceModeLabel}`}
            onClick={openDevicePicker}
          >
            {isHoneywellDevice ? (
              <img
                className="device-mode-image device-mode-image-honeywell"
                src={`${import.meta.env.BASE_URL}icons/honeywell-scanner.png`}
                alt=""
                aria-hidden="true"
              />
            ) : (
              <DeviceModeIcon device={deviceMode} />
            )}
          </button>
          {isSmartphoneDevice && (
            <button
              className="smartphone-settings-trigger"
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                setSmartphoneTypographyError('')
                setSmartphoneSettingsOpen(true)
              }}
            >
              Réglages de l’écran
            </button>
          )}
          {isSmartphoneDevice && (
            <button
              className="smartphone-keyboard-toggle"
              type="button"
              aria-pressed={isSmartphoneLogin || smartphoneKeyboardEnabled}
              aria-label={isSmartphoneLogin || smartphoneKeyboardEnabled ? 'Clavier activé' : 'Activer le clavier'}
              title={isSmartphoneLogin || smartphoneKeyboardEnabled ? 'Clavier activé' : 'Activer le clavier'}
              disabled={isSmartphoneLogin}
              onClick={toggleSmartphoneKeyboard}
            >
              {isSmartphoneLogin || smartphoneKeyboardEnabled ? 'Clavier activé' : 'Activer le clavier'}
            </button>
          )}
        </div>
        {showInstallHelp && (
          <div className="install-help-banner" role="status">
            <span>{installHelpText}</span>
            <button type="button" aria-label="Fermer les instructions d’installation" onClick={() => setShowInstallHelp(false)}>
              Fermer
            </button>
          </div>
        )}
        <form className="user-login" onSubmit={submitUserLogin}>
          <h1>Relevage Coils Contrisson</h1>
          <p>Connectez-vous avec votre identifiant bob.</p>
          <label>
            Identifiant
            <input
              ref={loginUsernameRef}
              inputMode={isSmartphoneDevice ? 'text' : 'none'}
              autoComplete="username"
              value={loginUsername}
              onChange={event => setLoginUsername(event.target.value)}
              required
            />
          </label>
          <label>
            Mot de passe
            <input
              ref={loginPasswordRef}
              type="password"
              inputMode={isSmartphoneDevice ? 'text' : 'none'}
              autoComplete="current-password"
              value={loginPassword}
              onChange={event => setLoginPassword(event.target.value)}
              required
            />
          </label>
          {loginError && <p className="login-error" role="alert">{loginError}</p>}
          <button className="primary" type="submit" title="Se connecter">Connexion</button>
        </form>
        {(loginWarning || sessionEndedByServer) && (
          <div className="warning-modal-backdrop">
            <div
              className="warning-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="login-warning-title"
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  setLoginWarning('')
                  setSessionEndedByServer(false)
                }
              }}
            >
              <h2 id="login-warning-title">{sessionEndedByServer ? 'Session fermée' : 'Connexion refusée'}</h2>
              <p className="warning-modal-note" role="alert">
                {sessionEndedByServer
                  ? 'Votre session n’est plus active sur le serveur. Votre compte reste actif; reconnectez-vous.'
                  : loginWarning}
              </p>
              {!sessionEndedByServer && (
                <p>Un compte ne peut être connecté que sur un seul appareil. La session active se ferme après 5 minutes sans activité.</p>
              )}
              <div className="warning-modal-actions">
                <button
                  className="primary"
                  autoFocus
                  onClick={() => {
                    setLoginWarning('')
                    setSessionEndedByServer(false)
                  }}
                >Compris</button>
              </div>
            </div>
          </div>
        )}
        <details className="login-resources">
          <summary>Aide et procédures</summary>
          <div className="login-resource-links">
            <a
              className="login-gamma-link"
              href="https://gamma.app/embed/fqe6g76ptb6waof"
              target="_blank"
              rel="noopener noreferrer"
            >
              Voir la présentation « RCC : Relevage Coils Contrisson » sur Gamma
            </a>
            <a
              className="login-procedure-link"
              href={`${import.meta.env.BASE_URL}procedure-chargement.html`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Consulter la procédure de chargement — Niveau débutant
            </a>
            <a
              className="login-procedure-link login-procedure-intermediate-link"
              href={`${import.meta.env.BASE_URL}procedure-liste-bobines.html`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Créer une liste de bobines — Niveau intermédiaire
            </a>
          </div>
        </details>
        <small className="deployment-stamp">Déploiement : {DEPLOYMENT_TIMESTAMP}</small>
        {devicePickerOpen && (
          <DeviceModeDialog
            deviceMode={deviceModeDraft}
            onChange={value => {
              setDeviceModeDraft(value)
              setDeviceMode(value)
            }}
            onConfirm={saveDeviceMode}
            error={deviceModeError}
          />
        )}
        {smartphoneSettingsOpen && isSmartphoneDevice && (
          <div
            className="warning-modal-backdrop smartphone-settings-backdrop"
            onClick={event => {
              if (event.target === event.currentTarget) setSmartphoneSettingsOpen(false)
            }}
          >
            <section
              className="warning-modal smartphone-settings-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="smartphone-settings-title"
              onKeyDown={event => {
                if (event.key === 'Escape') setSmartphoneSettingsOpen(false)
              }}
            >
              <h2 id="smartphone-settings-title">Réglages de l’écran</h2>
              <p>Les réglages sont conservés dans le stockage local de cet appareil.</p>
              <div className="smartphone-typography-controls" role="group" aria-label="Zoom et texte">
                <div className="smartphone-typography-setting">
                  <span>Taille</span>
                  <button
                    type="button"
                    aria-label="Réduire le zoom"
                    title="Réduire le zoom"
                    disabled={smartphoneTypography.fontSize <= SMARTPHONE_FONT_SIZE_MIN}
                    onClick={() => adjustSmartphoneTypography('fontSize', -1)}
                  >−</button>
                  <output aria-live="polite">{smartphoneTypography.fontSize}px</output>
                  <button
                    type="button"
                    aria-label="Augmenter le zoom"
                    title="Augmenter le zoom"
                    disabled={smartphoneTypography.fontSize >= SMARTPHONE_FONT_SIZE_MAX}
                    onClick={() => adjustSmartphoneTypography('fontSize', 1)}
                  >+</button>
                </div>
                <div className="smartphone-typography-setting" title="Au-delà de 1000, graisse simulée par contour de texte.">
                  <span>Graisse</span>
                  <button
                    type="button"
                    aria-label="Réduire la graisse de police"
                    title="Réduire la graisse de police"
                    disabled={smartphoneTypography.fontWeight <= SMARTPHONE_FONT_WEIGHT_MIN}
                    onClick={() => adjustSmartphoneTypography('fontWeight', -1)}
                  >−</button>
                  <output aria-live="polite">{smartphoneTypography.fontWeight}</output>
                  <button
                    type="button"
                    aria-label="Augmenter la graisse de police"
                    title="Augmenter la graisse de police"
                    disabled={smartphoneTypography.fontWeight >= SMARTPHONE_FONT_WEIGHT_MAX}
                    onClick={() => adjustSmartphoneTypography('fontWeight', 1)}
                  >+</button>
                </div>
              </div>
              {smartphoneTypographyError && <p className="login-error" role="alert">{smartphoneTypographyError}</p>}
              <div className="warning-modal-actions">
                <button
                  className="primary"
                  type="button"
                  autoFocus
                  onClick={() => setSmartphoneSettingsOpen(false)}
                >
                  Fermer
                </button>
              </div>
            </section>
          </div>
        )}
      </main>
    )
  }

  return (
    <div
      ref={appKeyboardRootRef}
      className={`app${currentUser === 'test' ? ' app-test' : ''}${isHoneywellDevice ? ' app-honeywell' : ''}${isSmartphoneDevice ? ' app-smartphone' : ''}${isSmartphoneDevice && tab === 'chargement' ? ' app-smartphone-loading' : ''}${smartphoneKeyboardOpen ? ' app-smartphone-keyboard-open' : ''}${is3310Device ? ' app-3310' : ''}${seasonalPaletteClass}`}
      style={smartphoneTypographyStyle}
    >
      <div className="honeywell-chrome">
      <header>
        <div className="brand-session">
          <h1 className={`brand-title brand-title-${currentUser}`}>Relevage Coils Contrisson</h1>
          {!isSmartphoneDevice && <div className="session-user-status">{sessionUserLabel}{sessionIdleTimer}{sessionSavedStatus}</div>}
        </div>
        <div className="session-controls">
          {!isHoneywellDevice && (
            <button
              className={`device-mode-button device-mode-button-${deviceMode}`}
              type="button"
              aria-label={`Appareil sélectionné : ${deviceModeLabel}`}
              aria-haspopup="dialog"
              title={`Appareil sélectionné : ${deviceModeLabel}`}
              onClick={openDevicePicker}
            >
              <DeviceModeIcon device={deviceMode} />
            </button>
          )}
          {!isHoneywellDevice && (
            <button
              className="session-refresh-icon"
              type="button"
              aria-label="Actualiser la page"
              title="Actualiser la page"
              onClick={refreshApp}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M20 11a8 8 0 0 0-14.9-4L3 10" />
                <path d="M3 4v6h6" />
                <path d="M4 13a8 8 0 0 0 14.9 4L21 14" />
                <path d="M21 20v-6h-6" />
              </svg>
            </button>
          )}
          {isSmartphoneDevice && <>{sessionUserLabel}{sessionIdleTimer}</>}
          {currentUser === 'test' && (
            <span className="test-user-notice">Mode test pas de conservations</span>
          )}
          <div className="session-exit-status">
            <button
              className={isHoneywellDevice ? 'session-logout-icon' : ''}
              type="button"
              aria-label="Déconnexion"
              title="Fermer votre session"
              onClick={logoutUser}
            >
              {isHoneywellDevice ? <LogoutIcon /> : 'Déconnexion'}
            </button>
          </div>
          {isSmartphoneDevice && sessionSavedStatus}
        </div>
      </header>
      {showInstallHelp && tab !== 'historique' && (
        <div className="install-help-banner" role="status">
          <span>{installHelpText}</span>
          <button type="button" aria-label="Fermer les instructions d’installation" onClick={() => setShowInstallHelp(false)}>
            Fermer
          </button>
        </div>
      )}
      <nav>
        <button
          className={`${tab === 'chargement' ? 'on' : ''}${!usedCoilListIds.length || free.length === 0 || adminVisualClears.lists ? ' ghosted' : ''}${showCoilListLoadHint ? ' loading-attention' : ''}`}
          aria-label={isHoneywellDevice
            ? `Chargement, ${chargedWagons} sur ${selectedWagons.length} wagons, ${chargedCoils} bobines`
            : undefined}
          disabled={usedCoilListIds.length > 0 && (free.length === 0 || adminVisualClears.lists)}
          title={!usedCoilListIds.length
            ? 'Aucune liste utilisée : sélectionnez une liste de bobines'
            : free.length === 0 || adminVisualClears.lists
              ? 'Importer ou créer une liste de bobines'
            : 'Commencez ici'}
          onClick={() => {
            if (!usedCoilListIds.length) {
              requestConfirmation(
                'Sélectionnez une liste de bobines avant d’ouvrir le chargement.',
                () => setTab('bobines'),
                {
                  title: 'Aucune liste utilisée',
                  warning: 'Aucune liste de bobines n’est actuellement sélectionnée.',
                  confirmLabel: 'Choisir une liste'
                }
              )
              return
            }
            setTab('chargement')
          }}
        >
          {isHoneywellDevice
            ? <ForkliftIcon weather={honeywellWeatherEffect} isNight={honeywellIsNight} />
            : <>Chargement<br /><small>({chargedWagons}/{selectedWagons.length} wagons — {chargedCoils} bobines)</small></>}
        </button>
        <button
          className={`${tab === 'bobines' ? 'on' : ''}${promptCoilListTab ? ' coil-list-empty-attention' : ''}`}
          aria-label={isHoneywellDevice
            ? `Liste bobines, ${adminVisualClears.lists ? 0 : free.length} restantes`
            : undefined}
          title="Votre/vos catalogue pour le chargement de cette Rame"
          onClick={() => setTab('bobines')}
        >
          {isHoneywellDevice
            ? <CoilListIcon />
            : `Liste bobines (${adminVisualClears.lists ? 0 : free.length} restantes)`}
        </button>
        <button
          className={tab === 'dessertes' ? 'on' : ''}
          aria-label={isHoneywellDevice ? `Dessertes, ${availableDessertes.length} disponibles` : undefined}
          title="Dessertes disponibles à réserver"
          onClick={() => setTab('dessertes')}
        >
          {isHoneywellDevice
            ? <StationIcon />
            : `Dessertes (${availableDessertes.length})`}
        </button>
        <button
          className={`${tab === 'liste' ? 'on' : ''}${noCoilLists ? ' ghosted' : ''}`}
          aria-label={isHoneywellDevice
            ? `Liste wagons, ${adminVisualClears.wagons ? 0 : data.wagons.length}`
            : undefined}
          disabled={noCoilLists}
          title={noCoilLists
            ? 'Importer ou créer une liste de bobines'
            : 'Des wagons existent, mais vous pouvez en créer d’autres.'}
          onClick={() => setTab('liste')}
        >
          {isHoneywellDevice
            ? <LocomotiveIcon />
            : `Liste wagons (${adminVisualClears.wagons ? 0 : data.wagons.length})`}
        </button>
        <button
          className={tab === 'historique' ? 'on' : ''}
          aria-label={isHoneywellDevice
            ? `Historique, ${archivedRames.length + archivedDessertes.length + archivedCoilLists.length + archivedWagons.length + archivedCoils.length} éléments`
            : undefined}
          title="Précédentes sauvegardes"
          onClick={() => setTab('historique')}
        >
          {isHoneywellDevice
            ? <HistoryScrollIcon />
            : `Historique (${archivedRames.length + archivedDessertes.length + archivedCoilLists.length + archivedWagons.length + archivedCoils.length})`}
        </button>
        {currentUser === 'bob0' && (
          <button
            className={`nav-admin-icon${tab === 'admin' ? ' on' : ''}`}
            aria-label="Administration"
            title="Administration"
            onClick={() => setTab('admin')}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />
              <path d="M4.5 21a7.5 7.5 0 0 1 15 0" />
            </svg>
          </button>
        )}
      </nav>
      </div>
      {devicePickerOpen && (
        <DeviceModeDialog
          deviceMode={deviceModeDraft}
          onChange={value => {
            setDeviceModeDraft(value)
            setDeviceMode(value)
          }}
          onConfirm={saveDeviceMode}
          error={deviceModeError}
        />
      )}

      <input
        ref={wagRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        hidden
        onChange={event => {
          const file = event.target.files?.[0]
          if (file) {
            setTab('liste')
            prepareWagonImport(file, 'excel')
          }
        }}
      />
      <input
        ref={pdfWagRef}
        type="file"
        accept=".pdf,application/pdf"
        hidden
        onChange={event => {
          const file = event.target.files?.[0]
          if (file) {
            setTab('liste')
            prepareWagonImport(file, 'pdf')
          }
        }}
      />
      {msg && <div className="msg" onClick={() => setMsg('')}>{msg}</div>}
      {coilImportProgress && (
        <div className="page-loading" role="status">
          <span>{coilImportProgress}</span>
          <div className="page-progress" role="progressbar" aria-label={coilImportProgress}>
            <div />
          </div>
        </div>
      )}
      {loading && (
        <div className="page-loading">
          <span>Chargement de « {pageLabel} »…</span>
          <div className="page-progress" role="progressbar" aria-label={`Chargement de ${pageLabel}`}>
            <div />
          </div>
        </div>
      )}

      {!loading && tab === 'chargement' && (
        <section>
          {adminVisualClears.wagons ? (
            <p className="empty">Affichage des wagons masqué par l’administrateur. La base de données est intacte.</p>
          ) : <>
          <div className="row loading-page-toolbar">
            <div
              className="loading-page-toolbar-group rame-controls"
              onPointerDownCapture={resetRameControlsTimer}
              onKeyDownCapture={resetRameControlsTimer}
            >
              <div className="rame-select-buttons" role="group" aria-label="Sélectionner une rame">
                {loadingRamesForSelector.map(rame => (
                  <div className="rame-select-item" key={rame.id}>
                    <button
                      type="button"
                      className={`rame-select-button${!hasSelectedActiveRame ? ' rame-selection-attention' : ''}`}
                      style={rameStyle(rame)}
                      aria-pressed={rame.id === data.activeRameId}
                      title={rameHasWagons(rame, data)
                        ? 'Cliquer pour sélectionner, double-cliquer pour renommer'
                        : 'Cliquer pour sélectionner, double-cliquer pour renommer ou supprimer si vide'}
                      onClick={() => {
                        switchRame(rame.id)
                        collapseRameControls()
                      }}
                      onDoubleClick={event => {
                        event.preventDefault()
                        event.stopPropagation()
                        openRameRename(rame)
                      }}
                    >{rame.name}{currentUser === 'bob0' ? ` (${rame.owner})` : ''}</button>
                  </div>
                ))}
              </div>
              <button
                className={`new-rame-button${!hasSelectedActiveRame && !activeRames.length ? ' rame-selection-attention' : ''}`}
                aria-label="Nouvelle rame"
                title="Créer une nouvelle rame"
                onClick={() => {
                  requestConfirmation(
                    `Créer une nouvelle rame après « ${loadingActiveRame?.name || 'la rame active'} » ?`,
                    () => {
                      createNewRame()
                      collapseRameControls()
                    },
                    {
                      title: 'Créer une nouvelle rame',
                      warning: 'Les wagons et bobines resteront enregistrés dans la rame actuelle. Le chargement actif sera vidé pour commencer la nouvelle rame.',
                      confirmLabel: 'Créer la rame',
                      cancelLabel: 'Annuler'
                    }
                  )
                }}
              ><NewRameIcon /></button>
              {!loadingRamesForSelector.length && (
                <button
                  type="button"
                  className="primary wagon-add-button"
                  style={loadingActiveRame ? rameStyle(loadingActiveRame) : undefined}
                  title="Ajouter un wagon à la rame"
                  onClick={() => {
                    collapseRameControls()
                    openLoadingAddAt('top')
                  }}
                >Ajouter wagon</button>
              )}
              {!rameControlsExpanded && loadingActiveRame && selectedWagons.length >= 2 && (
                <button
                  style={rameStyle(loadingActiveRame)}
                  aria-keyshortcuts="I"
                  aria-label="Inverser le sens"
                  title="Inverser le sens (raccourci : I)"
                  onClick={reverseTrain}
                >i</button>
              )}
            </div>
          </div>
          {!loadingRames.length && activeRames.length > 0 && (
            <p className="empty">Aucune rame cochée dans Dessertes.</p>
          )}
          {!hasSelectedActiveRame && (
            <div className="coil-list-load-hint rame-selection-hint" role="status">
              Sélectionnez une rame
            </div>
          )}
          {loadingAddPosition === 'top' && loadingAddForm}

          {selectedWagons.map((w, index) => {
            const cumulative = cumulativeLoadingTotals[index]
            const l = load(w)
            const limit = wagonMaxLoad(w)
            const isEditing = editingWagons.has(w.num)
            const isCollapsed = collapsedWagons.has(w.num)
            const options = usedCoils.filter(c => where[c.id] !== w.num)
            const search = (coilSearch[w.num] || '').trim()
            const normalizedSearch = normalizeCoilReference(search)
            const suggestions = search
              ? options.filter(c => normalizeCoilReference(c.id).includes(normalizedSearch))
              : []
            const selectedCoil = normalizedSearch
              ? options.find(c => normalizeCoilReference(c.id) === normalizedSearch)
              : undefined
            const selectedCoilTooHeavy = Boolean(selectedCoil && l + selectedCoil.weight > limit)
            const selectedAlreadyLoaded = selectedCoil && !!where[selectedCoil.id]
            const selectedCoilPreviouslyLoaded = Boolean(selectedCoil && previouslyLoadedCoilIds.has(selectedCoil.id))
            const selectedCoilWasLoaded = Boolean(selectedAlreadyLoaded || selectedCoilPreviouslyLoaded)
            const activeSuggestionIndex = activeCoilSuggestion[w.num] ?? -1
            const showCoilSuggestions = Boolean(coilSearchFocused[w.num] && suggestions.length)
            const coilListboxId = `coil-options-${w.num}`
            const fittingWagons = selectedCoilTooHeavy
              ? selectedWagons.filter(candidate =>
                candidate.num !== w.num &&
                candidate.num !== where[selectedCoil.id] &&
                load(candidate) + selectedCoil.weight <= wagonMaxLoad(candidate)
              )
              : []
            return (
              <Fragment key={w.num}>
              <div
                className={`card wagon-loading-card${isCollapsed ? ' wagon-card-collapsed' : ''}`}
                style={rameStyle(loadingActiveRame)}
                onPointerDown={() => resetWagonInactivityTimer(w.num)}
                onKeyDown={() => resetWagonInactivityTimer(w.num)}
                onFocusCapture={() => resetWagonInactivityTimer(w.num)}
                onInput={() => resetWagonInactivityTimer(w.num)}
                onWheel={() => resetWagonInactivityTimer(w.num)}
              >
                <div className="card-head">
                  <div className="wagon-loading-heading">
                    <strong className="wagon-number">
                      <span className="train-order">{index + 1}</span>
                      <span className="loading-wagon-number">{fmt(w.num)}</span>
                      {(rameNamesByWagon.get(w.num) || []).map(rame => (
                        <span className="wagon-rame-name" style={rame.style} key={rame.id}>{rame.name}</span>
                      ))}
                    </strong>
                  </div>
                  <div className="order-controls">
                    <button
                      className="wagon-collapse-toggle"
                      aria-label={isCollapsed ? 'Déplier le wagon' : 'Replier le wagon'}
                      aria-expanded={!isCollapsed}
                      title={isCollapsed ? 'Déplier le wagon' : 'Replier le wagon'}
                      onClick={() => setCollapsedWagons(current => {
                        const next = new Set(current)
                        if (next.has(w.num)) next.delete(w.num)
                        else next.add(w.num)
                        return next
                      })}
                    >{isCollapsed ? '›' : '⌄'}</button>
                    <button aria-label="Déplacer vers le haut" title="Déplacer le wagon vers le haut" disabled={index === 0} onClick={() => moveWagon(w.num, -1)}>↑</button>
                    <button aria-label="Déplacer vers le bas" title="Déplacer le wagon vers le bas" disabled={index === selectedWagons.length - 1} onClick={() => moveWagon(w.num, 1)}>↓</button>
                    {!isEditing && (
                      <button
                        className="coil-action-icon coil-action-edit wagon-loading-edit-button"
                        aria-label={`Éditer le wagon ${fmt(w.num)}`}
                        title="Éditer le wagon"
                        onClick={() => {
                          setCollapsedWagons(current => {
                            const next = new Set(current)
                            next.delete(w.num)
                            return next
                          })
                          beginWagonEdit(w)
                        }}
                      ><PencilIcon /></button>
                    )}
                    {isValidWagon(w) && (
                      <button
                        className="x"
                        aria-label="Retirer de la rame"
                        title="Retirer de la rame active; le wagon reste dans la liste des wagons"
                        onClick={() => removeWagonFromRame(w.num)}
                      >×</button>
                    )}
                  </div>
                  <div className="wagon-loading-details-row">
                    {isEditing ? (
                      <div className="wagon-entry-specs loading-wagon-edit">
                        <label className="wagon-entry-tare wagon-entry-tare-edit">
                          <span>Tare (t)</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            className="wagon-spec-input"
                            maxLength={6}
                            placeholder="00.000"
                            aria-label={`Nouvelle tare du wagon ${fmt(w.num)} en tonnes`}
                            title="Saisissez xx.xxx (t) ou xxxxx (kg), entre 16 et 24 t"
                            value={tareDrafts[w.num] ?? ''}
                            onChange={event => setTareDrafts(d => ({
                              ...d,
                              [w.num]: normalizeTonnesDraft(event.target.value)
                            }))}
                            onKeyDown={event => {
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                saveWagonEdit(w.num)
                              }
                            }}
                          />
                        </label>
                        {renderWagonMaxLoad(w, { editing: true, deferCommit: true })}
                        <div className="wagon-entry-edit-actions">
                          <button className="coil-action-icon coil-action-save" aria-label="Enregistrer les modifications du wagon" title="Enregistrer les modifications du wagon" onClick={() => saveWagonEdit(w.num)}><SaveIcon /></button>
                          <button className="x" aria-label="Annuler" title="Annuler" onClick={() => clearWagonEdit(w.num)}>×</button>
                        </div>
                      </div>
                    ) : (
                      <div className="wagon-entry-specs">
                        <div className="tare wagon-spec-display">Tare: {w.tare != null ? w.tare.toFixed(3).replace('.', 'T') : '—'}</div>
                        <div className="max-load-editor">
                          <span className="max-load-label">Maxi:</span>
                          <span className="max-load-current">
                            <strong className="max-load-value">{wagonMaxLoad(w).toFixed(3).replace('.', 'T')}</strong>
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <div className="bar"><div
                  className={barClass(l, limit)}
                  style={{ width: `${Math.min(100, (l / limit) * 100)}%` }}
                /></div>
                {!isEditing && (
                  <div className="load">
                    <span className="load-used">{l.toFixed(3)} / {limit.toFixed(3)} t</span>
                    <span className={`load-remaining${free.length > 0 ? ' load-remaining-stock' : ''}`}>
                      reste {r3(limit - l).toFixed(3)} t
                    </span>
                  </div>
                )}
                {w.coils.map(id => {
                  const coil = coilMap[id]
                  const { shipName, alias } = coilOriginDetails(id)
                  const originLabel = [shipName, alias].filter(Boolean).join(' — ')
                  const lot = coil?.lot == null ? '' : String(coil.lot).trim()
                  const backgroundColor = lot ? lotColors.get(lot) : undefined
                  return (
                    <div className="line" key={id} style={backgroundColor ? { backgroundColor } : undefined}>
                      <span>{id}</span>
                      {originLabel && <span
                        className="line-lot coil-boat-name"
                        style={{ backgroundColor: coilBoatColors.get(shipName) }}
                      >{originLabel}</span>}
                      {lot && <span className="line-lot">{lot}</span>}
                      <span>{coil?.weight.toFixed(3)} t</span>
                      <button
                        className="x delete-icon"
                        aria-label={`Retirer la bobine ${id} du wagon ${fmt(w.num)}`}
                        title="Retirer la bobine du wagon"
                        onClick={() => unassign(id)}
                      ><TrashIcon /></button>
                    </div>
                  )
                })}
                {!isEditing && (
                  <div className="row">
                    <div className="coil-search-wrap">
                      <input
                        id={`coil-search-${w.num}`}
                        className={`coil-search${selectedCoilWasLoaded ? ' coil-search-already-loaded' : ''}`}
                        type="text"
                        inputMode="none"
                        role="combobox"
                        aria-label={`Rechercher une bobine pour le wagon ${fmt(w.num)}`}
                        aria-autocomplete="list"
                        aria-expanded={showCoilSuggestions}
                        aria-controls={coilListboxId}
                        aria-activedescendant={showCoilSuggestions && activeSuggestionIndex >= 0
                          ? `coil-option-${w.num}-${activeSuggestionIndex}`
                          : undefined}
                        placeholder="Rechercher une bobine"
                        value={coilSearch[w.num] || ''}
                        onFocus={() => setCoilSearchFocused(current => ({ ...current, [w.num]: true }))}
                        onBlur={() => window.setTimeout(() => {
                          setCoilSearchFocused(current => ({ ...current, [w.num]: false }))
                          setActiveCoilSuggestion(current => ({ ...current, [w.num]: -1 }))
                        }, 120)}
                        onChange={event => {
                          setCoilSearch(current => ({ ...current, [w.num]: event.target.value }))
                          setCoilSearchFocused(current => ({ ...current, [w.num]: true }))
                          setActiveCoilSuggestion(current => ({ ...current, [w.num]: -1 }))
                        }}
                        onKeyDown={event => {
                          if (event.key === 'Enter' && isHoneywellDevice) {
                            const scannedCoil = options.find(coil =>
                              normalizeCoilReference(coil.id) === normalizedSearch
                            )
                            if (scannedCoil) {
                              event.preventDefault()
                              if (l + scannedCoil.weight > limit) {
                                setMsg(`Refusé : ${fmt(w.num)} dépasserait ${limit} t`)
                                return
                              }
                              if (where[scannedCoil.id]) {
                                const currentWagon = where[scannedCoil.id]
                                requestConfirmation(
                                  `Cette bobine est déjà chargée sur ${fmt(currentWagon)}. Êtes-vous certain de vouloir la déplacer ?`,
                                  () => {
                                    assign(scannedCoil.id, w.num, true)
                                    setCoilSearch(current => ({ ...current, [w.num]: '' }))
                                  },
                                  {
                                    title: 'Bobine déjà chargée',
                                    warning: 'Le déplacement retirera cette bobine de son wagon actuel.',
                                    confirmLabel: 'Oui',
                                    cancelLabel: 'Non'
                                  }
                                )
                              } else {
                                assign(scannedCoil.id, w.num)
                                setCoilSearch(current => ({ ...current, [w.num]: '' }))
                              }
                              setActiveCoilSuggestion(current => ({ ...current, [w.num]: -1 }))
                              return
                            }
                            if (normalizedSearch && activeSuggestionIndex < 0) {
                              event.preventDefault()
                              setMsg(`Bobine ${search} introuvable dans les listes utilisées.`)
                              return
                            }
                          }
                          if (!suggestions.length) {
                            if (event.key === 'Escape') {
                              setCoilSearchFocused(current => ({ ...current, [w.num]: false }))
                            }
                            return
                          }
                          if (event.key === 'ArrowDown') {
                            event.preventDefault()
                            setCoilSearchFocused(current => ({ ...current, [w.num]: true }))
                            setActiveCoilSuggestion(current => ({
                              ...current,
                              [w.num]: Math.min((current[w.num] ?? -1) + 1, suggestions.length - 1)
                            }))
                          } else if (event.key === 'ArrowUp') {
                            event.preventDefault()
                            setActiveCoilSuggestion(current => ({
                              ...current,
                              [w.num]: Math.max((current[w.num] ?? suggestions.length) - 1, 0)
                            }))
                          } else if (event.key === 'Enter' && activeSuggestionIndex >= 0) {
                            event.preventDefault()
                            const suggestion = suggestions[activeSuggestionIndex]
                            if (suggestion) setCoilSearch(current => ({ ...current, [w.num]: suggestion.id }))
                            setActiveCoilSuggestion(current => ({ ...current, [w.num]: -1 }))
                          } else if (event.key === 'Escape') {
                            setCoilSearchFocused(current => ({ ...current, [w.num]: false }))
                            setActiveCoilSuggestion(current => ({ ...current, [w.num]: -1 }))
                          }
                        }}
                      />
                      {showCoilSuggestions && (
                        <div className="coil-search-suggestions" id={coilListboxId} role="listbox">
                          {suggestions.map((coil, suggestionIndex) => {
                            const loadedWagonNum = where[coil.id]
                            const loadedPreviously = previouslyLoadedCoilIds.has(coil.id)
                            const isAlreadyLoaded = Boolean(loadedWagonNum || loadedPreviously)
                            const tooHeavy = l + coil.weight > limit
                            return (
                              <button
                                type="button"
                                id={`coil-option-${w.num}-${suggestionIndex}`}
                                className={`coil-search-suggestion${isAlreadyLoaded ? ' coil-search-suggestion-loaded' : ''}${suggestionIndex === activeSuggestionIndex ? ' active' : ''}`}
                                role="option"
                                aria-selected={suggestionIndex === activeSuggestionIndex}
                                key={coil.id}
                                onClick={() => {
                                  setCoilSearch(current => ({ ...current, [w.num]: coil.id }))
                                  setActiveCoilSuggestion(current => ({ ...current, [w.num]: -1 }))
                                }}
                              >
                                <span>{coil.id}</span>
                                <span className="coil-search-suggestion-details">
                                  {coil.weight.toFixed(3)} t
                                  {loadedWagonNum
                                    ? ` · déjà chargée sur ${fmt(loadedWagonNum)}`
                                    : loadedPreviously ? ' · déjà chargée précédemment' : ''}
                                  {tooHeavy ? ' · trop lourde' : ''}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                    {selectedCoilTooHeavy && (
                      <span className="coil-too-heavy" role="status">
                        Trop lourde pour ce wagon : {selectedCoil.weight.toFixed(3)} t, capacité restante {r3(limit - l).toFixed(3)} t.{' '}
                        {fittingWagons.length
                          ? `${selectedAlreadyLoaded ? 'Peut être transférée vers' : 'Peut être chargée dans'} le wagon${fittingWagons.length === 1 ? '' : 's'} ${fittingWagons.map(candidate => fmt(candidate.num)).join(', ')}.`
                          : 'Aucun autre wagon sélectionné ne peut la recevoir.'}
                      </span>
                    )}
                    <button
                      className={`primary${selectedAlreadyLoaded ? ' force-load-button' : ''}${selectedCoil && !selectedCoilTooHeavy ? ' coil-add-ready' : ''}`}
                      disabled={!selectedCoil || selectedCoilTooHeavy}
                      title={selectedCoilTooHeavy
                        ? 'La bobine dépasserait la capacité du wagon'
                        : selectedAlreadyLoaded ? 'Forcer le déplacement de la bobine' : 'Ajouter la bobine au wagon'}
                      onClick={() => {
                        if (!selectedCoil) return
                        if (selectedAlreadyLoaded) {
                          const currentWagon = where[selectedCoil.id]
                          requestConfirmation(
                            `Cette bobine est déjà chargée sur ${fmt(currentWagon)}. Êtes-vous certain de vouloir la déplacer ?`,
                            () => {
                              assign(selectedCoil.id, w.num, true)
                              setCoilSearch(p => ({ ...p, [w.num]: '' }))
                            },
                            {
                              title: 'Bobine déjà chargée',
                              warning: 'Le déplacement retirera cette bobine de son wagon actuel.',
                              confirmLabel: 'Oui',
                              cancelLabel: 'Non'
                            }
                          )
                          return
                        }
                        assign(selectedCoil.id, w.num)
                        setCoilSearch(p => ({ ...p, [w.num]: '' }))
                      }}
                    >{selectedAlreadyLoaded ? 'Forcer' : 'Ajouter'}</button>
                  </div>
                )}
              </div>
              <div className="loading-cumulative">
                Cumul : {cumulative.coilCount} bobine{cumulative.coilCount === 1 ? '' : 's'} · poids bobines {cumulative.coilWeight.toFixed(3)} t · poids bobines + tares {cumulative.grossWeight == null ? '—' : `${cumulative.grossWeight.toFixed(3)} t`}
              </div>
              </Fragment>
            )
          })}
          {!rameControlsExpanded && loadingActiveRame && loadingRamesForSelector.length > 0 && (
            <div className="row wagon-add-bottom">
              <button className="primary wagon-add-button" style={rameStyle(loadingActiveRame)} title="Ajouter un wagon à la rame" onClick={() => {
                collapseRameControls()
                openLoadingAddAt('bottom')
              }}>Ajouter wagon</button>
            </div>
          )}
          {loadingAddPosition === 'bottom' && loadingAddForm}
          {!activeRames.length && (
            <p className="empty">Créez au moins une rame pour pouvoir y ajouter des wagons.</p>
          )}
          </>}
        </section>
      )}

      {!loading && tab === 'liste' && (
        <section>
          {adminVisualClears.wagons ? (
            <p className="empty">Affichage des wagons masqué par l’administrateur. La base de données est intacte.</p>
          ) : <>
          <div className="row wagon-toolbar">
            <button className="primary" title={showCreate ? 'Masquer le formulaire de création' : 'Créer un wagon'} onClick={() => setShowCreate(show => !show)}>Créer</button>
            <input
              className="search"
              inputMode="numeric"
              placeholder="Rechercher"
              value={wagonSearch}
              onChange={e => setWagonSearch(e.target.value)}
            />
            <button title="Importer des wagons depuis un fichier Excel" disabled={Boolean(wagonImport || wagonImportProgress)} onClick={() => wagRef.current.click()}>Importer Excel</button>
            <button title="Importer des wagons depuis un fichier PDF" disabled={Boolean(wagonImport || wagonImportProgress)} onClick={() => pdfWagRef.current.click()}>Importer PDF</button>
          </div>
          {wagonImportProgress && <p role="status">{wagonImportProgress}</p>}
          {wagonImport && (
            <div className="import-modal-backdrop">
            <div className="import-preview" role="dialog" aria-modal="true" aria-labelledby="wagon-import-dialog-title">
              <div className={`card-head${wagonImport.reviewing ? ' import-review-heading' : ''}`}>
                <strong id="wagon-import-dialog-title">{wagonImport.reviewing ? 'Vérifier l’import' : 'Préparer l’import'}</strong>
                <div className="row import-preview-actions">
                  {!wagonImport.reviewing ? (
                    <>
                      <button
                        title="Vérifier les colonnes avant l’import"
                        disabled={!wagonImport.mappings.some((field, index) => field === 'num' && wagonImport.columnVisible[index])}
                        onClick={() => setWagonImport(current =>
                          current ? { ...current, reviewing: true } : current
                        )}
                      >Vérifié</button>
                      <button className="x" aria-label="Annuler" title="Annuler" onClick={() => setWagonImport(null)}>×</button>
                    </>
                  ) : (
                    <>
                      <button className="import-back-to-preparation" title="Revenir à la préparation des wagons" onClick={() => setWagonImport(current =>
                        current ? { ...current, reviewing: false } : current
                      )}>Retour à la préparation</button>
                      <button className="link import-do-not-import" title="Annuler l’import des wagons" onClick={() => setWagonImport(null)}>Ne pas importer</button>
                      <button className="primary" title="Importer les wagons sélectionnés" onClick={importWagons}>Importer</button>
                    </>
                  )}
                </div>
              </div>
              <div className="import-meta">
                <span>{wagonImport.sourceType === 'pdf' ? 'PDF' : 'Excel'} : {wagonImport.sourceFileName}</span>
              </div>
              {!wagonImport.reviewing && (
                <p>
                  {wagonImport.sourceType === 'pdf'
                    ? 'Toutes les lignes sont extraites automatiquement : rang du wagon, numéro UTI et tare.'
                    : 'Sélectionnez les lignes à importer, puis associez les colonnes au numéro du véhicule, au rang et à la masse brute.'}
                </p>
              )}
              <div className="import-table-scroll table-scroll">
                <table>
                  <thead>
                    <tr>
                      {wagonImport.sourceType !== 'pdf' && <th>Ligne</th>}
                      {wagonImport.headers.map((header, column) => (
                        !wagonImport.reviewing || wagonImport.columnVisible[column]
                          ? (
                            <th key={column}>
                              {!wagonImport.reviewing && wagonImport.sourceType !== 'pdf' ? (
                                <>
                                  <label className="import-column-controls">
                                    <input
                                      type="checkbox"
                                      checked={wagonImport.columnVisible[column]}
                                      aria-label={`Afficher la colonne ${header}`}
                                      onChange={event => setWagonImport(current => current ? {
                                        ...current,
                                        columnVisible: current.columnVisible.map((visible, index) =>
                                          index === column ? event.target.checked : visible
                                        )
                                      } : current)}
                                    />
                                    <span>{header}</span>
                                  </label>
                                  <select
                                    aria-label={`Associer la colonne ${header}`}
                                    value={wagonImport.mappings[column]}
                                    onChange={event => setWagonImport(current => {
                                      if (!current) return current
                                      const mappings = current.mappings.map((mapping, index) =>
                                        index === column ? event.target.value : mapping === event.target.value ? '' : mapping
                                      )
                                      return {
                                        ...current,
                                        mappings,
                                        columnVisible: current.columnVisible.map((visible, index) =>
                                          index === column ? Boolean(mappings[index]) : visible && Boolean(mappings[index])
                                        )
                                      }
                                    })}
                                  >
                                    {WAGON_IMPORT_FIELDS
                                      .filter(option =>
                                        !option.value ||
                                        option.value === wagonImport.mappings[column] ||
                                        !wagonImport.mappings.some((field, index) => index !== column && field === option.value)
                                      )
                                      .map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                                  </select>
                                </>
                              ) : (
                                <>
                                  <span>{header}</span>
                                  {!wagonImport.reviewing && (
                                    <small>{WAGON_IMPORT_FIELDS.find(option => option.value === wagonImport.mappings[column])?.label}</small>
                                  )}
                                </>
                              )}
                            </th>
                          )
                          : null
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {wagonImport.sourceRows.map((row, rowIndex) => {
                      if (rowIndex < wagonImport.dataStart || !row.some(value => String(value ?? '').trim())) return null
                      if (wagonImport.reviewing && !wagonImport.includedRows[rowIndex]) return null
                      return (
                        <tr key={rowIndex}>
                          {wagonImport.sourceType !== 'pdf' && (
                            <td>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={wagonImport.includedRows[rowIndex]}
                                  disabled={wagonImport.reviewing}
                                  aria-label={`Inclure la ligne ${rowIndex + 1}`}
                                  onChange={event => setWagonImport(current => current ? {
                                    ...current,
                                    includedRows: current.includedRows.map((included, index) =>
                                      index === rowIndex ? event.target.checked : included
                                    )
                                  } : current)}
                                />
                                {rowIndex + 1}
                              </label>
                            </td>
                          )}
                          {wagonImport.headers.map((_, column) => {
                            if (wagonImport.reviewing && !wagonImport.columnVisible[column]) return null
                            const value = String(row[column] ?? '')
                            const displayedValue = wagonImport.mappings[column] === 'num'
                              ? fmt(clean(value))
                              : value
                            return <td key={column}>{displayedValue}</td>
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            </div>
          )}
          {showCreate && (
            <div className="row">
              <WagonInput
                value={newNum}
                onChange={value => {
                  setNewNum(value)
                  if (validate(value).ok) newTareRef.current?.focus()
                }}
                onEnter={() => newTareRef.current?.focus()}
              />
              <input
                ref={newTareRef}
                inputMode="decimal"
                className="wagon-spec-input"
                maxLength={6}
                placeholder="Tare (16–24 t ou kg)"
                title="Saisissez xx.xxx (t) ou xxxxx (kg), entre 16 et 24 t"
                value={newTare}
                onChange={e => setNewTare(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && newMaxLoadRef.current?.focus()}
              />
              <input
                ref={newMaxLoadRef}
                inputMode="decimal"
                className="wagon-spec-input"
                maxLength={5}
                aria-label="Charge utile D4 en tonnes ou kilogrammes"
                placeholder="Charge utile D4 (t ou kg)"
                title="Maximum 80 t. Les valeurs à partir de 1 000 sont interprétées en kg."
                value={newMaxLoad}
                onChange={e => {
                  setNewMaxLoad(e.target.value)
                  focusAfterFiveDigits(e.target.value, newValidateRef)
                }}
                onKeyDown={e => e.key === 'Enter' && addWagon()}
              />
              {canCreateWagon && (
                <button ref={newValidateRef} className="wagon-validate-button" title="Ajouter le wagon à la liste" onClick={addWagon}>Valider Wagon</button>
              )}
              <button className="x" aria-label="Annuler" title="Annuler" onClick={() => { setShowCreate(false); setMsg('') }}>×</button>
            </div>
          )}
          {filteredWagons.map(w => (
            <div
              className={`card wagon-entry${w.selected === true ? ' selected-for-loading' : ''}${editingWagons.has(w.num) ? ' wagon-entry-editing' : ''}`}
              style={editingWagons.has(w.num) && loadingActiveRame ? rameStyle(loadingActiveRame) : undefined}
              key={w.num}
            >
              <div className="wagon-entry-header">
                <label className="wagon-entry-number">
                  <input
                    type="checkbox"
                    checked={w.selected === true}
                    onChange={e => handleWagonRameChange(w.num, e.target.checked)}
                  />
                  <strong>
                    {fmt(w.num)}
                    {(rameNamesByWagon.get(w.num) || []).map(rame => (
                      <span className="wagon-rame-name" style={rame.style} key={rame.id}>{rame.name}</span>
                    ))}
                  </strong>
                </label>
              </div>
              <div className="wagon-entry-info">
                {editingWagons.has(w.num) ? (
                  <>
                    <div className="wagon-entry-specs wagon-entry-edit-fields">
                      <label className="wagon-entry-tare wagon-entry-tare-edit">
                        <span>Tare (t)</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          className="wagon-spec-input"
                          maxLength={6}
                          placeholder="00.000"
                          aria-label={`Nouvelle tare du wagon ${fmt(w.num)} en tonnes`}
                          title="Saisissez xx.xxx (t) ou xxxxx (kg), entre 16 et 24 t"
                          value={tareDrafts[w.num] ?? ''}
                          onChange={e => setTareDrafts(d => ({
                            ...d,
                            [w.num]: normalizeTonnesDraft(e.target.value)
                          }))}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              saveWagonEdit(w.num)
                            }
                          }}
                        />
                      </label>
                      {renderWagonMaxLoad(w, { editing: true, deferCommit: true, maxLength: 6 })}
                    </div>
                    <div className="wagon-entry-edit-actions wagon-entry-list-edit-actions">
                      <button className="coil-action-icon coil-action-save" aria-label="Enregistrer les modifications du wagon" title="Enregistrer les modifications du wagon" onClick={() => saveWagonEdit(w.num)}><SaveIcon /></button>
                      <button className="x" aria-label="Annuler" title="Annuler" onClick={() => clearWagonEdit(w.num)}>×</button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="wagon-entry-specs">
                      <div className="wagon-entry-tare">
                        <span>Tare</span>
                        <strong>{w.tare != null ? `${w.tare.toFixed(3)} t` : '—'}</strong>
                      </div>
                      {renderWagonMaxLoad(w, { editing: false, deferCommit: true })}
                    </div>
                  </>
                )}
              </div>
              <div className="wagon-entry-actions">
                {!editingWagons.has(w.num) && (
                  <button
                    className="coil-action-icon coil-action-edit"
                    aria-label={`Éditer le wagon ${fmt(w.num)}`}
                    title="Éditer le wagon"
                    onClick={() => beginWagonEdit(w)}
                  ><PencilIcon /></button>
                )}
                {isValidWagon(w) && (
                  <button
                    className="coil-action-icon coil-action-delete"
                    aria-label={`Supprimer le wagon ${fmt(w.num)}`}
                    title="Supprimer le wagon"
                    onClick={() => delWagon(w.num)}
                  ><TrashIcon /></button>
                )}
              </div>
            </div>
          ))}
          {!filteredWagons.length && (
            <p className="empty">
              {data.wagons.length ? 'Aucun wagon correspondant à la recherche.' : 'Aucun wagon : créez les directement avec Chargement sur le site ou importez votre deserte.'}
            </p>
          )}
          </>}
        </section>
      )}

      {!loading && tab === 'bobines' && (
        <section>
          {adminVisualClears.lists ? (
            <p className="empty">Affichage des listes de bobines masqué par l’administrateur. La base de données est intacte.</p>
          ) : <>
          <div className="coil-list-usage-summary" role="status">
            <span className="coil-list-usage-label">
              {usedCoilListIds.length === 0
                ? 'Aucune liste utilisée'
                : `${usedCoilListIds.length} liste${usedCoilListIds.length === 1 ? '' : 's'} utilisée${usedCoilListIds.length === 1 ? '' : 's'} pour le chargement`}
            </span>
            <div className="coil-list-usage-actions">
              {data.coilLists.length >= 2 && (
                <button
                  className="coil-list-merge-icon"
                  aria-label={showMergeCoilLists ? 'Retour aux listes de bobines' : 'Fusionner des listes'}
                  aria-expanded={showMergeCoilLists}
                  title={coilImport
                    ? 'Fermez l’import en cours avant de fusionner des listes'
                    : showMergeCoilLists ? 'Retour aux listes de bobines' : 'Fusionner des listes'}
                  disabled={Boolean(coilImport)}
                  onClick={() => {
                    setShowMergeCoilLists(show => !show)
                    setShowNewCoilListForm(false)
                    setMergeCoilListIds([])
                    setMergeShipName('')
                    setMergeLotSuffix('')
                    setCoilListFramesOpen(current => ({
                      ...current,
                      ...Object.fromEntries(data.coilLists.map(list => [list.id, false]))
                    }))
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M9 3h6M10 3v6l-5.2 9a2 2 0 0 0 1.7 3h10.9a2 2 0 0 0 1.7-3L14 9V3" />
                    <path d="M7.5 15h9" />
                  </svg>
                </button>
              )}
              <button
                className="coil-list-add-icon"
                aria-label={showNewCoilListForm ? 'Fermer le formulaire de nouvelle liste' : 'Ajouter une autre liste'}
                aria-expanded={showNewCoilListForm}
                title={coilImport
                  ? 'Fermez l’import en cours avant d’ajouter une liste'
                  : showNewCoilListForm ? 'Fermer le formulaire de nouvelle liste' : 'Ajouter une autre liste'}
                disabled={Boolean(coilImport)}
                onClick={() => {
                  if (showNewCoilListForm) {
                    setShowNewCoilListForm(false)
                    setNewShipName('')
                    setNewLotSuffix('')
                    setMsg('')
                    return
                  }
                  setShowMergeCoilLists(false)
                  setEditingCoilListId('')
                  setNewShipName('')
                  setNewLotSuffix('')
                  setCoilListFramesOpen(current => ({
                    ...current,
                    ...Object.fromEntries(data.coilLists.map(list => [list.id, false]))
                  }))
                  setShowNewCoilListForm(true)
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            </div>
          </div>
          {!data.coilLists.length ? (
            <>
              <div className="row coil-list-addbar">
                {!showNewCoilListForm && (
                  <button
                    className={`coil-list-add-button coil-list-add-button-${currentUser}`}
                    aria-expanded="false"
                    title="Créer une première liste de bobines"
                    onClick={() => setShowNewCoilListForm(true)}
                  >Ajouter</button>
                )}
              </div>
              {showNewCoilListForm && (
                <div className="card coil-list-frame coil-list-add-frame">
                  <strong>Nouvelle liste de bobines</strong>
                  <div className="row coil-list-create-form">
                    <input
                      placeholder="Nom du bateau d'origine"
                      value={newShipName}
                      onChange={e => setNewShipName(normalizeNewListName(e.target.value))}
                    />
                    <input
                      placeholder="Alias"
                      title="Cet alias sera ajouté aux valeurs de Lot. S’il n’est pas renseigné, « - » sera inséré automatiquement."
                      value={newLotSuffix}
                      onChange={e => setNewLotSuffix(normalizeListText(e.target.value))}
                    />
                    <button
                      className="coil-list-confirm"
                      aria-label="Créer la liste"
                      title="Créer la liste"
                      onClick={createCoilList}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="m5 12 4 4L19 6" />
                      </svg>
                    </button>
                    <button className="x" aria-label="Annuler" title="Annuler" onClick={() => {
                      setShowNewCoilListForm(false)
                      setNewShipName('')
                      setNewLotSuffix('')
                      setMsg('')
                    }}>×</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="row coil-list-addbar">
                <div className="coil-list-addbar-actions">
                  <input
                    ref={coilRef}
                    type="file"
                    accept=".xlsx,.xls"
                    hidden
                    onChange={e => startCoilImport(e.target.files[0], coilImportTargetListRef.current)}
                  />
                </div>
              </div>
              {showNewCoilListForm && (
                <div className="card coil-list-frame coil-list-add-frame">
                  <strong>Nouvelle liste de bobines</strong>
                  <div className="row coil-list-create-form">
                    <input
                      placeholder="Nom du bateau d'origine"
                      value={newShipName}
                      onChange={e => setNewShipName(normalizeNewListName(e.target.value))}
                    />
                    <input
                      placeholder="Alias"
                      title="Cet alias sera ajouté aux valeurs de Lot. S’il n’est pas renseigné, « - » sera inséré automatiquement."
                      value={newLotSuffix}
                      onChange={e => setNewLotSuffix(normalizeListText(e.target.value))}
                    />
                    <button
                      className="coil-list-confirm"
                      aria-label="Créer la liste"
                      title="Créer la liste"
                      onClick={createCoilList}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="m5 12 4 4L19 6" />
                      </svg>
                    </button>
                    <button className="x" aria-label="Annuler" title="Annuler" onClick={() => {
                      setShowNewCoilListForm(false)
                      setNewShipName('')
                      setNewLotSuffix('')
                      setMsg('')
                    }}>×</button>
                  </div>
                </div>
              )}
              {showMergeCoilLists && !coilImport && (
                <div className="coil-list-merge">
                  <div className="coil-list-merge-heading">
                    <strong className="coil-list-merge-instruction">Sélectionnez au moins deux listes à fusionner</strong>
                    <button
                      className="coil-list-merge-close"
                      aria-label="Retour aux listes de bobines"
                      title="Retour aux listes de bobines"
                      onClick={() => {
                        setShowMergeCoilLists(false)
                        setShowNewCoilListForm(false)
                        setMergeCoilListIds([])
                        setMergeShipName('')
                        setMergeLotSuffix('')
                        setCoilListFramesOpen(current => ({
                          ...current,
                          ...Object.fromEntries(data.coilLists.map(list => [list.id, false]))
                        }))
                      }}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="m6 6 12 12M18 6 6 18" />
                      </svg>
                    </button>
                  </div>
                  <div className="coil-list-merge-options">
                    {sortedCoilLists.map(list => (
                      <label
                        className={`coil-list-merge-option${mergeCoilListIds.includes(list.id) ? ' selected' : ''}`}
                        key={list.id}
                      >
                        <input
                          type="checkbox"
                          checked={mergeCoilListIds.includes(list.id)}
                          onChange={e => setMergeCoilListIds(ids =>
                            e.target.checked
                              ? [...ids, list.id]
                              : ids.filter(id => id !== list.id)
                          )}
                        />
                        {list.shipName}{list.lotSuffix ? ` — ${list.lotSuffix}` : ''}
                      </label>
                    ))}
                  </div>
                  <div className="row coil-list-create-form">
                    <input
                      className={mergeCoilListIds.length >= 2 && !mergeShipName.trim() ? 'coil-list-merge-name-attention' : ''}
                      placeholder="Nom de la nouvelle liste"
                      value={mergeShipName}
                      onChange={e => setMergeShipName(normalizeNewListName(e.target.value))}
                    />
                    <input
                      placeholder="N° de Lot"
                      title="Ce N° de Lot sera ajouté aux valeurs de Lot. S’il n’est pas renseigné, « - » sera inséré automatiquement."
                      value={mergeLotSuffix}
                      onChange={e => setMergeLotSuffix(normalizeListText(e.target.value))}
                    />
                    <button
                      className={`primary${mergeCoilListIds.length >= 2 && mergeShipName.trim() ? ' coil-list-merge-submit-attention' : ''}`}
                      title="Fusionner les listes sélectionnées"
                      disabled={mergeCoilListIds.length < 2 || !mergeShipName.trim()}
                      onClick={mergeCoilLists}
                    >Fusionner</button>
                  </div>
                </div>
              )}
              {!showMergeCoilLists && !showNewCoilListForm && sortedCoilLists.map((list, listIndex) => {
                const frameOpen = !showMergeCoilLists && coilListFramesOpen[list.id] === true
                const listSelectedForLoading = usedCoilListIds.includes(list.id)
                return (
                  <Fragment key={list.id}>
                  {frameOpen && (
                    <div
                      className="coil-list-detail-backdrop"
                      role="presentation"
                      onClick={() => setCoilListFramesOpen(current => ({ ...current, [list.id]: false }))}
                    />
                  )}
                  <div
                    className={`card coil-list-frame${list.id === activeCoilListId ? ' coil-list-frame-active' : ''}${frameOpen ? ' coil-list-detail-modal' : ''}`}
                    style={{
                      ...indexedColorStyle(listIndex),
                      ...(list.id === activeCoilListId ? { borderColor: 'var(--brand)' } : {})
                    }}
                    ref={list.id === activeCoilListId ? activeCoilListFrameRef : null}
                    role={frameOpen ? 'dialog' : undefined}
                    aria-modal={frameOpen ? 'true' : undefined}
                    aria-label={frameOpen ? `Détails de la liste ${list.shipName}` : undefined}
                    tabIndex={frameOpen ? -1 : undefined}
                  >
                    <div className="coil-list-frame-header">
                      <label className="coil-list-used">
                        <input
                          type="checkbox"
                          checked={usedCoilListIds.includes(list.id)}
                          onChange={event => {
                            const checked = event.target.checked
                            setData(d => {
                              const selected = new Set(d.usedCoilListIds || [])
                              if (checked) selected.add(list.id)
                              else selected.delete(list.id)
                              const nextUsedCoilListIds = [...selected]
                              const nextActiveCoilListId = checked
                                ? list.id
                                : d.activeCoilListId === list.id && nextUsedCoilListIds.length
                                  ? nextUsedCoilListIds[0]
                                  : d.activeCoilListId
                              return {
                                ...d,
                                usedCoilListIds: nextUsedCoilListIds,
                                activeCoilListId: nextActiveCoilListId
                              }
                            })
                          }}
                        />
                        <span>Pour le chargement</span>
                        <strong>{list.shipName}{list.lotSuffix ? ` — ${list.lotSuffix}` : ''}</strong>
                        <span className="coil-list-count">({coilListCounts[list.id] || 0} éléments)</span>
                      </label>
                      {frameOpen && (
                        <button
                          className="coil-list-view-button"
                          disabled={!listSelectedForLoading && list.id !== activeCoilListId}
                          title={!listSelectedForLoading && list.id !== activeCoilListId
                            ? 'Cochez « Pour le chargement » pour afficher cette liste'
                            : list.id === activeCoilListId ? 'Masquer les bobines de cette liste' : 'Afficher les bobines de cette liste'}
                          onClick={() => setData(d => ({
                            ...d,
                            activeCoilListId: d.activeCoilListId === list.id ? '' : list.id
                          }))}
                        >{list.id === activeCoilListId ? 'Masquer' : 'Détails'}</button>
                      )}
                      {frameOpen ? (
                        <button
                          className="coil-action-icon coil-list-collapse"
                          aria-label={`Rétracter la liste ${list.shipName}`}
                          title="Rétracter la liste"
                          onClick={() => setCoilListFramesOpen(current => ({ ...current, [list.id]: false }))}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                            <path d="M6 6 18 18M18 6 6 18" />
                          </svg>
                        </button>
                      ) : !showMergeCoilLists && (
                        <button
                          className="coil-list-view-button"
                          disabled={!listSelectedForLoading}
                          title={listSelectedForLoading
                            ? 'Afficher les détails de cette liste'
                            : 'Cochez « Pour le chargement » pour afficher les détails'}
                          onClick={() => {
                            setData(current => ({ ...current, activeCoilListId: list.id }))
                            setCoilListFramesOpen(Object.fromEntries(data.coilLists.map(item => [
                              item.id,
                              item.id === list.id
                            ])))
                          }}
                        >Détails</button>
                      )}
                    </div>
                    {frameOpen && (
                      <>
                        <div className="row coil-list-actions">
                          {!coilImport && (
                            <button
                              className={`coil-action-import${promptImportForActiveList && list.id === activeCoilListId ? ' coil-action-import-attention' : ''}`}
                              disabled={list.locked === true}
                              title={list.locked
                                ? 'Liste verrouillée : déverrouillez-la pour importer des bobines'
                                : `Importer des bobines dans ${list.shipName}`}
                              onClick={() => openCoilImport(list.id)}
                            >Importer</button>
                          )}
                          <button
                            className="coil-action-icon coil-action-edit"
                            aria-label={`Modifier ${list.shipName}`}
                            title="Modifier le nom et l’alias"
                            onClick={() => editCoilListName(list.id)}
                          >
                            <PencilIcon />
                          </button>
                          {currentUser === 'bob0' && (
                            <button
                              className={`coil-action-icon coil-list-lock-toggle${list.locked ? ' is-locked' : ''}`}
                              aria-label={`${list.locked ? 'Déverrouiller' : 'Verrouiller'} la liste ${list.shipName}`}
                              aria-pressed={list.locked === true}
                              title={`${list.locked ? 'Déverrouiller' : 'Verrouiller'} la liste`}
                              onClick={() => setData(current => ({
                                ...current,
                                coilLists: current.coilLists.map(item =>
                                  item.id === list.id ? { ...item, locked: !item.locked } : item
                                )
                              }))}
                            >
                              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                                <path d="M5 10h14v11H5z" />
                                <path d={list.locked
                                  ? 'M8 10V7a4 4 0 0 1 8 0v3'
                                  : 'M8 10V7a4 4 0 0 1 7.5-2'}
                                />
                              </svg>
                            </button>
                          )}
                          <button
                            className="coil-action-icon coil-action-delete"
                            aria-label={`Supprimer ${list.shipName}`}
                            title="Supprimer la liste"
                            onClick={() => delCoilList(list.id)}
                          >
                            <TrashIcon />
                          </button>
                        </div>
                        {list.id === activeCoilListId && listedCoils.length > 0 && (
                          <input
                            className="search"
                            inputMode="none"
                            placeholder="Rechercher une bobine"
                            value={q}
                            onChange={e => {
                              setQ(e.target.value)
                              setCoilPage(0)
                            }}
                          />
                        )}
                        {!!list.importSources?.length && (
                          <div className="coil-list-import-sources">
                            {list.importSources.map((source, index) => (
                              <div className="coil-list-import-source" key={`${source.fileName}-${index}`}>
                                <span><strong>Fichier Excel :</strong> {source.fileName}</span>
                                {!!source.sheets?.length && (
                                  <span><strong>Feuilles :</strong> {source.sheets.join(', ')}</span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        {editingCoilListId === list.id && (
                          <div className="row coil-list-create-form">
                            <input
                              placeholder="Nom du bateau d'origine"
                              value={editedShipName}
                              onChange={e => setEditedShipName(normalizeListText(e.target.value))}
                            />
                            <input
                              placeholder="Alias"
                              title="Effacez l’alias pour le retirer des valeurs de Lot."
                              value={editedLotSuffix}
                              onChange={e => setEditedLotSuffix(normalizeListText(e.target.value))}
                            />
                            <button className="coil-action-icon coil-action-save" aria-label="Enregistrer le nom et l’alias de la liste" title="Enregistrer le nom et l’alias de la liste" onClick={saveCoilListName}><SaveIcon /></button>
                            <button className="x" aria-label="Annuler" title="Annuler" onClick={() => {
                              setEditingCoilListId('')
                              setEditedShipName('')
                              setEditedLotSuffix('')
                              setEditedBoatGroups([])
                            }}>×</button>
                          </div>
                        )}
                        {editingCoilListId === list.id && editedBoatGroups.length > 0 && (
                          <div className="coil-list-origin-groups">
                            <strong>Bateaux d’origine des bobines</strong>
                            {editedBoatGroups.map((group, index) => (
                              <label className="row coil-list-origin-group" key={group.originalName}>
                                <span>Groupe {index + 1}</span>
                                <input
                                  aria-label={`Nom du bateau d’origine ${index + 1}`}
                                  placeholder={`Bateau d’origine ${index + 1}`}
                                  value={group.name}
                                  onChange={e => setEditedBoatGroups(current =>
                                    current.map(item => item.originalName === group.originalName
                                      ? { ...item, name: normalizeListText(e.target.value) }
                                      : item
                                    )
                                  )}
                                />
                              </label>
                            ))}
                          </div>
                        )}
                        {list.id === activeCoilListId && sortedCoils.length > 0 && (
                          <div className="table-scroll">
                            <table className="coil-table">
                              <thead>
                                <tr>
                                  {coilColumns.map(column => (
                                    <th key={column.key}>
                                      <button className="sort-button" title={`Trier par ${column.label}`} onClick={() => toggleCoilSort(column.key)}>
                                        {column.label} {coilSort.key === column.key ? (coilSort.direction === 'asc' ? '▲' : '▼') : '↕'}
                                      </button>
                                    </th>
                                  ))}
                                  <th>Wagons</th>
                                  <th></th>
                                </tr>
                              </thead>
                              <tbody>
                                {visibleCoils.map(c => {
                                  const wn = where[c.id]
                                  const assignedWagonSelected = selectedWagons.some(w => w.num === wn)
                                  const boatName = c.originShipName
                                    || coilOriginShipNameMap.get(c.id)
                                    || coilListMap[c.listId]?.shipName
                                  const assignmentValue = wn
                                    ? assignedWagonSelected ? wn : '__unselected__'
                                    : ''
                                  const canAssignFromList = usedCoilListIds.includes(c.listId) || Boolean(wn)
                                  return (
                                    <tr
                                      className={wn ? 'assigned-row' : ''}
                                      key={c.id}
                                      style={boatName ? { backgroundColor: coilBoatColors.get(boatName) } : undefined}
                                    >
                                      {coilColumns.map(column => (
                                        <td key={column.key}>
                                          {column.key === 'weight'
                                            ? c.weight.toFixed(3)
                                            : column.key === 'loadedAt'
                                              ? formatLoadedAt(c.loadedAt)
                                              : column.key === 'wagonNum'
                                                ? (where[c.id] ? fmt(where[c.id]) : '—')
                                                : column.key === 'shipName'
                                                  ? c.originShipName || coilOriginShipNameMap.get(c.id) || coilListMap[c.listId]?.shipName || '—'
                                                  : c[column.key] ?? '—'}
                                        </td>
                                      ))}
                                      <td>
                                        <select
                                          value={assignmentValue}
                                          title={!canAssignFromList ? 'Cochez cette liste pour affecter la bobine.' : undefined}
                                          onChange={e => {
                                            const target = e.target.value
                                            if (!target) return unassign(c.id)
                                            const force = !!wn && wn !== target
                                            if (force) {
                                              requestConfirmation(
                                                `Cette bobine est déjà chargée sur ${fmt(wn)}. Forcer son déplacement ?`,
                                                () => assign(c.id, target, true)
                                              )
                                              return
                                            }
                                            assign(c.id, target, false)
                                          }}
                                        >
                                          <option value="">{wn ? '— retirer —' : 'Choisir'}</option>
                                          {wn && !assignedWagonSelected && (
                                            <option value="__unselected__" disabled>
                                              Déjà chargée sur {fmt(wn)} (wagon non sélectionné)
                                            </option>
                                          )}
                                          {selectedWagons.map((w, index) => {
                                            const fits = w.num === wn || load(w) + c.weight <= wagonMaxLoad(w)
                                            return (
                                              <option key={w.num} value={w.num} disabled={!fits || !canAssignFromList}>
                                                [{index + 1}] {fmt(w.num)} ({load(w).toFixed(1)} t)
                                                {!canAssignFromList ? ' — liste non cochée' : fits ? '' : ' — complet'}
                                              </option>
                                            )
                                          })}
                                        </select>
                                      </td>
                                      <td>
                                        <button
                                          className="x delete-icon coil-archive-icon"
                                          aria-label={`Archiver la bobine ${c.id}`}
                                          title="Archiver la bobine"
                                          onClick={() => delCoil(c.id)}
                                        ><ClosedEyeIcon /></button>
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {list.id === activeCoilListId && sortedCoils.length > COILS_PER_PAGE && (
                          <div className="row coil-pagination">
                            <button title="Afficher la page précédente" disabled={currentCoilPage === 0} onClick={() => setCoilPage(currentCoilPage - 1)}>Précédent</button>
                            <span>
                              {currentCoilPage * COILS_PER_PAGE + 1}–{Math.min((currentCoilPage + 1) * COILS_PER_PAGE, sortedCoils.length)}
                              {' sur '}{sortedCoils.length} bobines
                            </span>
                            <button title="Afficher la page suivante" disabled={currentCoilPage >= coilPageCount - 1} onClick={() => setCoilPage(currentCoilPage + 1)}>Suivant</button>
                          </div>
                        )}
                        {list.id === activeCoilListId && !listedCoils.length && !coilImport && (
                          <p className="empty">
                            {activeCoils.length ? 'Aucune bobine à afficher.' : 'Cette liste est vide : importez un fichier Excel ou fusionnez-en un.'}
                          </p>
                        )}
                        {list.id === activeCoilListId && listedCoils.length > 0 && !sortedCoils.length && (
                          <p className="empty">Aucune bobine correspondante.</p>
                        )}
                      </>
                    )}
                  </div>
                  </Fragment>
                )
              })}
            </>
          )}
          {coilImport && (
            <div className="import-modal-backdrop">
            <div className="import-preview" role="dialog" aria-modal="true" aria-labelledby="coil-import-dialog-title">
              <div className={`card-head${coilImport.reviewing ? ' import-review-heading' : ''}`}>
                <strong id="coil-import-dialog-title">{coilImport.reviewing ? 'Vérifier l’import' : 'Préparer l’import'}</strong>
                <div className="row import-preview-actions">
                  {!coilImport.reviewing && (
                    <button
                      className="coil-action-icon"
                      aria-label="Annuler la dernière action"
                      title="Annuler la dernière action"
                      disabled={!canUndoCoilImport || Boolean(coilImportProgress)}
                      onClick={undoLastCoilImportAction}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="M3 11a9 9 0 1 1 2.64 6.36" />
                        <path d="M3 4v7h7" />
                      </svg>
                    </button>
                  )}
                  {!coilImport.reviewing && coilImport.selectedSheet && (
                    <button
                      title="Vérifier les colonnes avant l’import"
                      className={`${coilImportColumnsValid ? 'coil-import-save' : ''}${coilImportReadyForSavePrompt ? ' coil-import-save-attention' : ''}`}
                      disabled={!coilImportColumnsValid}
                      onClick={() => setCoilImport(current =>
                        current ? { ...current, reviewing: true } : current
                      )}
                    >Vérifié</button>
                  )}
                  {coilImport.reviewing && (
                    <>
                      <button className="import-back-to-preparation" title="Revenir à la préparation de l’import" onClick={() => setCoilImport(current =>
                        current ? { ...current, reviewing: false } : current
                      )}>Retour à la préparation</button>
                      <button className="link import-do-not-import" title="Annuler l’import des bobines" onClick={closeCoilImport}>Refuser préparation</button>
                      <button
                        className="coil-import-save"
                        title="Importer les bobines conservées"
                        disabled={!coilImportColumnsValid}
                        onClick={importSelectedCoils}
                      >Accepter préparation</button>
                    </>
                  )}
                  {!coilImport.reviewing && (
                    <button className="x" aria-label="Annuler" title="Annuler" onClick={closeCoilImport}>×</button>
                  )}
                </div>
              </div>
              {coilImport.reviewing ? (
                <div className="import-review-summary">
                  <p>
                    {coilImport.sourceFileName} — feuille « {coilImport.selectedSheet} » → liste « {coilImportReview.destinationName} »
                  </p>
                  <p>
                    {coilImportReview.preservedRows} ligne{coilImportReview.preservedRows === 1 ? '' : 's'} conservée{coilImportReview.preservedRows === 1 ? '' : 's'}
                    {' · '}{coilImportReview.preservedColumns.length} colonne{coilImportReview.preservedColumns.length === 1 ? '' : 's'} conservée{coilImportReview.preservedColumns.length === 1 ? '' : 's'}
                    {coilImportReview.preservedColumns.length
                      ? ` : ${coilImportReview.preservedColumns.join(', ')}`
                      : ''}
                  </p>
                  {previewRows.length ? (
                    <div className="table-scroll import-table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Ligne</th>
                            {previewColumns.map(column => (
                              coilImport.mappings[column] && (
                                <th key={column}>{coilImport.headers[column]}</th>
                              )
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {previewRows.map(rowIndex => (
                            <tr key={rowIndex}>
                              <td>{rowIndex + 1}</td>
                              {previewColumns.map(column => {
                                const field = coilImport.mappings[column]
                                if (!field) return null
                                const rawValue = String(coilImport.sourceRows[rowIndex][column] ?? '')
                                if (field !== 'weight') return <td key={column}>{rawValue}</td>
                                const hasOverride = Object.prototype.hasOwnProperty.call(coilImport.weightOverrides, rowIndex)
                                const weight = hasOverride
                                  ? toNum(coilImport.weightOverrides[rowIndex])
                                  : toTonnes(rawValue, coilImport.headers[column])
                                return (
                                  <td key={column}>
                                    {Number.isFinite(weight) ? weight.toFixed(3) : rawValue}
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <p className="empty">Aucune ligne conservée.</p>}
                </div>
              ) : (
                <>
              <div className="import-meta">
                <label>
                  Feuille
                  <select
                    className={!coilImport.selectedSheet && coilImport.sheets.length > 1 ? 'coil-sheet-choice-attention' : ''}
                    value={coilImport.selectedSheet}
                    disabled={Boolean(coilImportProgress)}
                    onChange={e => selectCoilImportSheet(e.target.value)}
                  >
                    {coilImport.sheets.length > 1 && <option value="">— Choisir une feuille —</option>}
                    {coilImport.sheets.map(sheet => <option key={sheet} value={sheet}>{sheet}</option>)}
                  </select>
                </label>
                <label>
                  Importer dans
                  <select
                    value={coilImport.targetListId}
                    onChange={e => {
                      const targetListId = e.target.value
                      updateCoilImport(p => ({ ...p, targetListId }))
                      if (targetListId !== NEW_COIL_LIST) {
                        setCoilListFramesOpen(current => ({ ...current, [targetListId]: true }))
                      }
                    }}
                  >
                    {sortedCoilLists.map(list => (
                      <option key={list.id} value={list.id} disabled={list.locked === true}>
                        {list.shipName}{list.lotSuffix ? ` — ${list.lotSuffix}` : ''}{list.locked ? ' (verrouillée)' : ''}
                      </option>
                    ))}
                    <option value={NEW_COIL_LIST}>Créer une nouvelle liste</option>
                  </select>
                </label>
                <span>{coilImport.archivePending
                  ? 'Sauvegarde du fichier Excel…'
                  : `Excel archivé : ${coilImport.archivedFileName}`}
                </span>
              </div>
              {coilImport.targetListId === NEW_COIL_LIST ? (
                <div className="row">
                  <input
                    placeholder="Nom du bateau d'origine"
                    value={coilImport.newShipName}
                    onChange={e => updateCoilImport(p => ({ ...p, newShipName: normalizeNewListName(e.target.value) }))}
                  />
                  <input
                    placeholder="N° de Lot"
                    title="Ce N° de Lot sera ajouté aux valeurs de Lot. S’il n’est pas renseigné, « - » sera inséré automatiquement."
                    value={coilImport.newLotSuffix}
                    onChange={e => updateCoilImport(p => ({ ...p, newLotSuffix: normalizeListText(e.target.value) }))}
                  />
                </div>
              ) : coilImport.selectedSheet ? (
                !data.coilLists.find(list => list.id === coilImport.targetListId)?.lotSuffix && (
                  <p>Aucun N° de Lot ne sera ajouté aux valeurs de Lot.</p>
                )
              ) : null}
              {coilImport.sheets.length > 1 && !coilImport.selectedSheet && (
                <p>Sélectionnez la feuille à importer pour continuer.</p>
              )}
              {!(coilImport.sheets.length > 1 && !coilImport.selectedSheet) && (
                <>
                  {!coilImport.reviewing && (
                    <div className="import-visibility-controls">
                    <label>
                      <input
                        type="checkbox"
                        checked={coilImport.showHiddenColumns}
                        onChange={e => updateCoilImport(p => ({ ...p, showHiddenColumns: e.target.checked }))}
                      />
                      Afficher les colonnes masquées
                    </label>
                    <label>
                      <input
                        className="import-show-hidden-rows"
                        type="checkbox"
                        checked={coilImport.showHiddenRows}
                        onChange={e => updateCoilImport(p => ({ ...p, showHiddenRows: e.target.checked }))}
                      />
                      Afficher les lignes masquées
                    </label>
                    </div>
                  )}
                  <p>
                    {coilImport.includedRows.filter((included, i) =>
                      i !== 0 && included && hasCell(coilImport.sourceRows[i])
                    ).length} ligne(s) sélectionnée(s)
                  </p>
                  <div className="table-scroll import-table-scroll">
                    <table
                      className="coil-import-preparation-table"
                      style={{
                        width: `${54 + previewColumns.reduce((total, column) =>
                          total + coilImportColumnWidths[column], 0)}px`
                      }}
                    >
                      <colgroup>
                        <col style={{ width: '54px' }} />
                        {previewColumns.map(column => (
                          <col
                            key={column}
                            style={{ width: `${coilImportColumnWidths[column]}px` }}
                          />
                        ))}
                      </colgroup>
                  <thead>
                    <tr>
                      <th aria-label="Sélection"></th>
                      {previewColumns.map(column => {
                        const field = coilImport.mappings[column]
                        const direction = coilImport.sortColumn === column ? coilImport.sortDirection : ''
                        return (
                          <th className={coilImport.reviewing || coilImport.columnVisible[column] ? '' : 'hidden-column'} key={column}>
                            <div className={`import-column-controls${promptColumnIndex === column ? ' coil-column-selection-attention' : ''}`}>
                              <input
                                type="checkbox"
                                aria-label={`Afficher la colonne ${coilImport.headers[column]}`}
                                checked={coilImport.columnVisible[column]}
                                disabled={coilImport.reviewing || !field}
                                title={!field
                                  ? 'Choisissez une correspondance autre que « Aucun »'
                                  : `Correspondance de la colonne ${coilImport.headers[column]}`}
                                onChange={e => updateCoilImport(p => ({
                                  ...p,
                                  columnVisible: p.columnVisible.map((visible, i) =>
                                    i === column ? Boolean(p.mappings[i]) && e.target.checked : visible
                                  )
                                }))}
                              />
                              <select
                                aria-label={`Identifiant de ${coilImport.headers[column]}`}
                                value={field}
                                disabled={coilImport.reviewing}
                                onChange={e => updateCoilImport(p => {
                                  const mappings = p.mappings.map((value, i) =>
                                    i === column ? e.target.value
                                      : value === e.target.value && e.target.value ? '' : value
                                  )
                                  return {
                                    ...p,
                                    mappings,
                                    columnVisible: p.columnVisible.map((visible, i) =>
                                      i === column ? Boolean(mappings[i]) : visible && Boolean(mappings[i])
                                    ),
                                    weightOverrides: {}
                                  }
                                })}
                              >
                                {COIL_FIELDS.filter(option =>
                                  !option.value || option.value === field ||
                                  !coilImport.mappings.some((value, i) => i !== column && value === option.value)
                                ).map(option => (
                                  <option key={option.value} value={option.value}>{option.label}</option>
                                ))}
                              </select>
                              {coilImport.columnVisible[column] && (
                                <button
                                  className="sort-button"
                                  aria-label={`Trier par ${coilImport.headers[column]}`}
                                  title={`Trier par ${coilImport.headers[column]}`}
                                  disabled={coilImport.reviewing}
                                  onClick={() => updateCoilImport(p => ({
                                    ...p,
                                    sortColumn: column,
                                    sortDirection: p.sortColumn === column && p.sortDirection === 'asc' ? 'desc' : 'asc'
                                  }))}
                                >{direction ? (direction === 'asc' ? '▲' : '▼') : '↕'}</button>
                              )}
                            </div>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map(rowIndex => (
                      <tr className={coilImport.reviewing || coilImport.includedRows[rowIndex] ? '' : 'hidden-row'} key={rowIndex}>
                        <td>
                          <label>
                            <input
                              type="checkbox"
                              checked={coilImport.includedRows[rowIndex]}
                              disabled={coilImport.reviewing}
                              onChange={e => updateCoilImport(p => ({
                                ...p,
                                includedRows: p.includedRows.map((included, i) => i === rowIndex ? e.target.checked : included)
                              }))}
                            />
                            {rowIndex + 1}
                          </label>
                        </td>
                        {previewColumns.map(column => {
                          const isWeight = coilImport.mappings[column] === 'weight' && coilImport.columnVisible[column]
                          const hasOverride = Object.prototype.hasOwnProperty.call(coilImport.weightOverrides, rowIndex)
                          const tonnes = toTonnes(coilImport.sourceRows[rowIndex][column], coilImport.headers[column])
                          const value = hasOverride
                            ? coilImport.weightOverrides[rowIndex]
                            : Number.isFinite(tonnes) ? tonnes.toFixed(3) : ''
                          return (
                            <td
                              className={coilImport.reviewing || coilImport.columnVisible[column] ? '' : 'hidden-column'}
                              key={column}
                              title={String(coilImport.sourceRows[rowIndex][column] ?? '')}
                            >
                              {isWeight ? (
                                <label className="weight-editor">
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.001"
                                    aria-label={`Poids en tonnes ligne ${rowIndex + 1}`}
                                    disabled={coilImport.reviewing}
                                    value={value}
                                    onChange={e => updateCoilImport(p => ({
                                      ...p,
                                      weightOverrides: { ...p.weightOverrides, [rowIndex]: e.target.value }
                                    }))}
                                  />
                                </label>
                              ) : String(coilImport.sourceRows[rowIndex][column] ?? '')}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                    </table>
                  </div>
                </>
              )}
                </>
              )}
            </div>
            </div>
          )}
          </>}
        </section>
      )}
      {!loading && tab === 'dessertes' && (
        <section>
          <div className="desserte-panel">
          <h2>Dessertes</h2>
          <div className="row desserte-import-actions">
            <button
              title="Importer des wagons depuis un fichier Excel"
              disabled={Boolean(wagonImport || wagonImportProgress)}
              onClick={() => wagRef.current.click()}
            >Importer Excel</button>
            <button
              title="Importer des wagons depuis un fichier PDF"
              disabled={Boolean(wagonImport || wagonImportProgress)}
              onClick={() => pdfWagRef.current.click()}
            >Importer PDF</button>
          </div>
          </div>
          <div className="desserte-panel">
          <h3>Dessertes préparées</h3>
          {availableDessertesForDisplay.map(desserte => {
            const createdAt = Date.parse(desserte.createdAt)
            return (
              <div className="card" key={desserte.id}>
                <div className="card-head">
                  <strong>{desserte.name}</strong>
                  {(currentUser === 'bob0' || desserte.owner === currentUser) && (
                    <div className="desserte-actions desserte-actions-vertical">
                      {desserte.userGenerated && rameHasWagons(desserte, data) && (
                        <button
                          className="rame-close-button rame-close-icon-button"
                          aria-label={`Clôturer la rame ${desserte.name}`}
                          title={`Clôturer la rame ${desserte.name}`}
                          onClick={() => archiveRame(desserte)}
                        ><CloseRameIcon /></button>
                      )}
                      <button
                        className="coil-action-icon coil-action-edit"
                        aria-label={`Renommer la desserte ${desserte.name}`}
                        title="Renommer cette desserte"
                        onClick={() => renameAvailableDesserte(desserte)}
                      ><PencilIcon /></button>
                      <button
                        className="coil-action-icon coil-action-delete"
                        disabled={isRameOne(desserte)}
                        aria-label={`Supprimer la desserte ${desserte.name}`}
                        title={isRameOne(desserte) ? 'La rame 1 doit être conservée' : 'Supprimer cette desserte disponible'}
                        onClick={() => deleteAvailableDesserte(desserte)}
                      ><TrashIcon /></button>
                    </div>
                  )}
                </div>
                <div className="tare">
                  {desserte.wagonCount} wagon(s)
                  {Number.isFinite(createdAt) ? ` — créée le ${new Date(createdAt).toLocaleDateString('fr-FR')}` : ''}
                </div>
                <label className="desserte-use-choice">
                  <input
                    type="checkbox"
                    checked={desserte.userGenerated
                      ? desserte.selected
                      : selectedDesserteId === desserte.id}
                    disabled={Boolean(claimingDesserteId) || saved !== 'Enregistré'}
                    onChange={event => {
                      if (!event.target.checked) return
                      if (desserte.userGenerated) setGeneratedDesserteUsed(desserte, true)
                      else claimDesserte(desserte)
                    }}
                  />
                  {claimingDesserteId === desserte.id
                    ? 'Réservation…'
                    : 'Utiliser cette desserte'}
                </label>
              </div>
            )
          })}
          {!availableDessertesForDisplay.length && <p className="empty">Aucune desserte disponible pour le moment.</p>}
          </div>
          <div className="desserte-panel">
          <h3>Desserte(s) en cours de chargements</h3>
          {dessertesInLoading.map(desserte => {
            const createdAt = Date.parse(desserte.createdAt)
            return (
              <div className="card" key={desserte.id}>
                <div className="card-head">
                  <strong>
                    {desserte.name}
                    {currentUser === 'bob0' && desserte.owner ? ` (${desserte.owner})` : ''}
                  </strong>
                  {(currentUser === 'bob0' || desserte.owner === currentUser) && (
                    <button
                      className="rame-close-button rame-close-icon-button"
                      aria-label={`Clôturer la rame ${desserte.name}`}
                      title={rameHasWagons(desserte, data)
                        ? `Clôturer la rame ${desserte.name}`
                        : 'Une rame vide ne peut pas être clôturée'}
                      disabled={!rameHasWagons(desserte, data)}
                      onClick={() => archiveRame(desserte)}
                    ><CloseRameIcon /></button>
                  )}
                </div>
                <div className="tare">
                  {desserte.wagonCount} wagon(s) — {desserte.coilCount} bobine(s)
                  {Number.isFinite(createdAt) ? ` — créée le ${new Date(createdAt).toLocaleDateString('fr-FR')}` : ''}
                </div>
                <div className="tare">
                  Poids des bobines : {desserte.coilWeight == null ? 'indisponible' : `${desserte.coilWeight.toFixed(3)} t`}
                </div>
                <div className="tare">
                  Poids rame (bobines + tares) : {desserte.grossWeight == null ? 'indisponible (tare ou poids manquant)' : `${desserte.grossWeight.toFixed(3)} t`}
                </div>
                <div className="tare">
                  {desserte.selected ? 'Actuellement sélectionnée dans Chargement' : 'Réservée dans Chargement'}
                </div>
                <label className="desserte-use-choice">
                  <input
                    type="checkbox"
                    checked
                    aria-label={`Libérer la desserte ${desserte.name}`}
                    disabled={Boolean(claimingDesserteId) || saved !== 'Enregistré'}
                    onChange={event => {
                      if (!event.target.checked) releaseDesserte(desserte)
                    }}
                  />
                  Dans Chargement
                </label>
              </div>
            )
          })}
          {!dessertesInLoading.length && <p className="empty">Aucune desserte dans Chargement.</p>}
          </div>
        </section>
      )}
      {!loading && tab === 'historique' && (
        <section>
          <h2>Historique</h2>
          {isHoneywellDevice && (
            <div className="history-qr-panel">
              <label className="history-qr-toggle">
                <input
                  type="checkbox"
                  checked={historyQrEnabled}
                  onChange={event => {
                    setHistoryQrEnabled(event.target.checked)
                    setHistoryQrSearch('')
                    setHistoryQrChosenCoilId('')
                  }}
                />
                <span>Activer la recherche par QR</span>
              </label>
              {historyQrEnabled && (
                <div className="history-qr-content">
                  <div className="history-qr-test">
                    <span>QR de test « winwin 2026 »</span>
                    {historyQrImage
                      ? <img src={historyQrImage} alt="QR de test contenant le texte winwin 2026" />
                      : historyQrError
                        ? <span className="error" role="alert">{historyQrError}</span>
                        : <span>Génération du QR…</span>}
                  </div>
                  <label className="history-qr-search-field">
                    Rechercher une bobine
                    <input
                      ref={historyQrSearchRef}
                      inputMode="none"
                      autoComplete="off"
                      value={historyQrSearch}
                      onChange={event => {
                        setHistoryQrSearch(event.target.value)
                        setHistoryQrChosenCoilId('')
                      }}
                      placeholder="Scanner le QR d’une bobine"
                    />
                  </label>
                  <fieldset className="history-qr-list-picker">
                    <legend>Listes de bobines à rechercher</legend>
                    {archivedCoilLists.map(list => (
                      <label key={list.id}>
                        <input
                          type="checkbox"
                          checked={historyQrSelectedListIds.includes(list.id)}
                          onChange={event => {
                            setHistoryQrSelectedListIds(current => event.target.checked
                              ? [...new Set([...current, list.id])]
                              : current.filter(id => id !== list.id))
                            setHistoryQrChosenCoilId('')
                          }}
                        />
                        <span>{list.shipName}{list.lotSuffix ? ` — ${list.lotSuffix}` : ''}</span>
                      </label>
                    ))}
                    {!archivedCoilLists.length && <p className="empty">Aucune liste clôturée à rechercher.</p>}
                  </fieldset>
                  {historyQrSearch.trim() && !selectedHistoryQrLists.length && (
                    <p className="warning-modal-note" role="status">Sélectionnez une ou plusieurs listes.</p>
                  )}
                  {historyQrSearch.trim() && selectedHistoryQrLists.length > 0 && !historyQrMatches.length && (
                    <p className="empty" role="status">Aucune bobine ne correspond à cette lecture.</p>
                  )}
                  {historyQrMatches.length === 1 && (
                    <p className="history-qr-result" role="status">
                      Bobine proposée : <strong>{historyQrMatches[0].id}</strong>
                      {' — '}{historyQrMatches[0].listNames.join(', ')}
                    </p>
                  )}
                  {historyQrMatches.length > 1 && (
                    <div className="history-qr-ambiguous" role="alert">
                      <p className="warning-modal-note">
                        Plusieurs bobines correspondent à cette lecture. Choisissez la bonne référence.
                      </p>
                      <div className="history-qr-match-options">
                        {historyQrMatches.map(coil => (
                          <button
                            key={coil.id}
                            type="button"
                            className={historyQrChosenCoilId === coil.id ? 'primary' : ''}
                            aria-pressed={historyQrChosenCoilId === coil.id}
                            onClick={() => setHistoryQrChosenCoilId(coil.id)}
                          >
                            {coil.id} — {coil.listNames.join(', ')}
                          </button>
                        ))}
                      </div>
                      {historyQrChosenCoilId && (
                        <p className="history-qr-result" role="status">
                          Bobine retenue : <strong>{historyQrChosenCoilId}</strong>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {(archivedRames.length > 0 || archivedClosedDessertes.length > 0) && (
          <details className="history-section">
            <summary>Rames et dessertes clôturées ({archivedRames.length + archivedClosedDessertes.length})</summary>
          {archivedRames.length > 0 && <h4>Rames clôturées</h4>}
          {archivedRames.map(rame => {
            const coilsById = Object.fromEntries((rame.snapshot?.coils || []).map(coil => [coil.id, coil]))
            const wagons = rame.snapshot?.wagons || []
            const stats = rameLoadingStats(rame, data, false)
            const restoreExpiresAt = rameRestoreExpiresAt(rame)
            const canRestore = Number.isFinite(restoreExpiresAt) && now < restoreExpiresAt
            return (
              <div className="card history-rame" style={rameStyle(rame)} key={rame.id}>
                <div className="card-head">
                  <strong>{rame.archivedAt
                    ? `${new Date(rame.archivedAt).toLocaleDateString('fr-FR')} — ${rame.name}`
                    : rame.name}</strong>
                  {currentUser === 'bob0' && <small>{rame.owner}</small>}
                </div>
                <div className="tare">Clôturée le {formatLoadedAt(rame.archivedAt)}</div>
                <div className="tare">{stats.wagonCount} wagon(s) — {stats.coilCount} bobine(s)</div>
                <div className="tare">
                  Poids total des bobines : {stats.coilWeight == null ? 'indisponible' : `${stats.coilWeight.toFixed(3)} t`}
                </div>
                <div className="tare">
                  Poids total de la rame (bobines + tares) : {stats.grossWeight == null ? 'indisponible (tare ou poids manquant)' : `${stats.grossWeight.toFixed(3)} t`}
                </div>
                {wagons.length
                  ? wagons.map(wagon => {
                      const total = wagon.coils.reduce((sum, id) => sum + (coilsById[id]?.weight || 0), 0)
                      return (
                        <div className="line" key={wagon.num}>
                          <span>{fmt(wagon.num)}</span>
                          <span>{wagon.coils.length} bobine(s)</span>
                          <span>{total.toFixed(3)} t</span>
                        </div>
                      )
                    })
                  : <p className="empty">Cette rame ne contenait aucun wagon.</p>}
                <div className="history-rame-actions">
                  <button className="primary" title="Exporter le chargement de cette rame" onClick={() => exportPlan(rame)}>Exporter</button>
                  <button
                    className="primary"
                    disabled={!canRestore}
                    title={canRestore ? 'Restaurer cette rame' : 'Le délai de restauration de 24 h est écoulé'}
                    onClick={() => restoreArchivedRame(rame.id)}
                  >Restaurer</button>
                </div>
                {canRestore ? (
                  <div className="tare">
                    Restaurable jusqu’au {formatLoadedAt(restoreExpiresAt)}
                  </div>
                ) : (
                  <div className="tare">
                    {Number.isFinite(restoreExpiresAt)
                      ? 'Restauration impossible : délai de 24 h écoulé'
                      : 'Date de clôture invalide : restauration impossible'}
                  </div>
                )}
              </div>
            )
          })}
          {archivedClosedDessertes.length > 0 && <h4>Dessertes clôturées</h4>}
          {archivedClosedDessertes.map(renderArchivedDesserteCard)}
          </details>
          )}
          <details className="history-section">
            <summary>Dessertes supprimées ({archivedDeletedDessertes.length})</summary>
          {archivedDeletedDessertes.map(renderArchivedDesserteCard)}
          {!archivedDeletedDessertes.length && <p className="empty">Aucune desserte supprimée.</p>}
          </details>
          <details className="history-section">
            <summary>Wagons supprimés ({archivedWagons.length})</summary>
          {archivedWagons.map(wagon => (
            <div className="card history-rame" key={wagon.num}>
              <div className="card-head">
                <strong>Wagon {fmt(wagon.num)}</strong>
              </div>
              <div className="tare">
                Supprimé le {formatLoadedAt(wagon.archivedAt)}
                {wagon.tare != null ? ` — tare ${Number(wagon.tare).toFixed(3)} t` : ' — tare non renseignée'}
                {wagon.maxLoad != null ? ` — charge utile ${Number(wagon.maxLoad).toFixed(3)} t` : ''}
              </div>
              <button
                className="primary"
                title={`Restaurer le wagon ${fmt(wagon.num)}`}
                onClick={() => restoreArchivedWagon(wagon.num)}
              >Restaurer le wagon</button>
            </div>
          ))}
          {!archivedWagons.length && <p className="empty">Aucun wagon supprimé.</p>}
          </details>
          <details className="history-section">
            <summary>Bobines supprimées ({archivedCoils.length})</summary>
          {archivedCoils.map(coil => {
            const list = [...data.coilLists, ...data.archivedCoilLists]
              .find(item => item.id === coil.listId)
            return (
              <div className="card history-rame" key={coil.id}>
                <div className="card-head">
                  <strong>Bobine {coil.id}</strong>
                </div>
                <div className="tare">
                  Supprimée le {formatLoadedAt(coil.archivedAt)}
                  {list ? ` — ${list.shipName}${list.lotSuffix ? ` — ${list.lotSuffix}` : ''}` : ''}
                  {Number.isFinite(Number(coil.weight)) ? ` — ${Number(coil.weight).toFixed(3)} t` : ''}
                  {coil.lot ? ` — ${coil.lot}` : ''}
                </div>
                <button
                  className="primary"
                  title={`Restaurer la bobine ${coil.id}`}
                  onClick={() => restoreArchivedCoil(coil.id)}
                >Restaurer la bobine</button>
              </div>
            )
          })}
          {!archivedCoils.length && <p className="empty">Aucune bobine supprimée.</p>}
          </details>
          <details className="history-section">
            <summary>Listes de bobines clôturées ({archivedCoilLists.length})</summary>
          {archivedCoilLists.map(list => {
            const coils = list.snapshotCoils || data.coils.filter(coil => coil.listId === list.id)
            const totalWeight = coils.reduce((sum, coil) => sum + coil.weight, 0)
            return (
              <div className="card history-rame" key={list.id}>
                <div className="card-head">
                  <strong>{list.shipName}{list.lotSuffix ? ` — ${list.lotSuffix}` : ''}</strong>
                </div>
                <div className="tare">Clôturée le {formatLoadedAt(list.archivedAt)}</div>
                <div>{coils.length} bobine(s) — {totalWeight.toFixed(3)} t</div>
                <button className="primary" title="Restaurer cette liste de bobines" onClick={() => restoreCoilList(list.id)}>Restaurer la liste</button>
              </div>
            )
          })}
          {!archivedCoilLists.length && <p className="empty">Aucune liste de bobines clôturée.</p>}
          </details>
          <div className="history-footer-controls">
            {isSmartphoneDevice && (
              <div className="smartphone-typography-controls" role="group" aria-label="Réglages de police">
                <div className="smartphone-typography-setting">
                  <span>Taille</span>
                  <button
                    type="button"
                    aria-label="Réduire la taille de police"
                    title="Réduire la taille de police"
                    disabled={smartphoneTypography.fontSize <= SMARTPHONE_FONT_SIZE_MIN}
                    onClick={() => adjustSmartphoneTypography('fontSize', -1)}
                  >−</button>
                  <output aria-live="polite">{smartphoneTypography.fontSize}px</output>
                  <button
                    type="button"
                    aria-label="Augmenter la taille de police"
                    title="Augmenter la taille de police"
                    disabled={smartphoneTypography.fontSize >= SMARTPHONE_FONT_SIZE_MAX}
                    onClick={() => adjustSmartphoneTypography('fontSize', 1)}
                  >+</button>
                </div>
                <div className="smartphone-typography-setting" title="Au-delà de 1000, graisse simulée par contour de texte.">
                  <span>Graisse</span>
                  <button
                    type="button"
                    aria-label="Réduire la graisse de police"
                    title="Réduire la graisse de police"
                    disabled={smartphoneTypography.fontWeight <= SMARTPHONE_FONT_WEIGHT_MIN}
                    onClick={() => adjustSmartphoneTypography('fontWeight', -1)}
                  >−</button>
                  <output aria-live="polite">{smartphoneTypography.fontWeight}</output>
                  <button
                    type="button"
                    aria-label="Augmenter la graisse de police"
                    title="Augmenter la graisse de police"
                    disabled={smartphoneTypography.fontWeight >= SMARTPHONE_FONT_WEIGHT_MAX}
                    onClick={() => adjustSmartphoneTypography('fontWeight', 1)}
                  >+</button>
                </div>
              </div>
            )}
            {isHoneywellDevice && (
              <label className="seasonal-palette-toggle">
                <input
                  type="checkbox"
                  aria-label="Activer la palette saisonnière automatique"
                  checked={seasonalPaletteEnabled}
                  onChange={event => {
                    const enabled = event.target.checked
                    try {
                      window.localStorage.setItem(HONEYWELL_SEASONAL_PALETTE_STORAGE_KEY, String(enabled))
                      setSeasonalPaletteEnabled(enabled)
                    } catch (error) {
                      console.error('Impossible d’enregistrer la palette saisonnière.', error)
                      setMsg('Impossible d’enregistrer la palette saisonnière.')
                    }
                  }}
                />
                <SeasonalPaletteIcon type={seasonalPaletteIcon} />
              </label>
            )}
            {showInstallButton && (
              <button
                className="session-install-icon history-install-button"
                type="button"
                aria-label="Installer l’application"
                title={canInstallApp ? 'Installer l’application' : 'Afficher les options d’installation'}
                onClick={installApp}
              >
                <InstallIcon />
                Installer l’application
              </button>
            )}
          </div>
          {showInstallHelp && (
            <div className="install-help-banner" role="status">
              <span>{installHelpText}</span>
              <button type="button" aria-label="Fermer les instructions d’installation" onClick={() => setShowInstallHelp(false)}>
                Fermer
              </button>
            </div>
          )}
        </section>
      )}
      {!loading && tab === 'admin' && (
        <section>
          <div className="admin-page-heading">
            <h2>Administration</h2>
            {adminAuthenticated && startupEmptyRameIds.length > 1 && startupEmptyRamesStillEmpty.length > 1 && (
              <div className="admin-startup-warning" role="status">
                <span>Au démarrage, {startupEmptyRameIds.length} rames vides ont été détectées. Vous pouvez conserver « Rame 1 » et supprimer les autres.</span>
                <button className="primary" title="Conserver Rame 1 et supprimer les autres rames vides" onClick={requestDeleteStartupEmptyRames}>
                  Conserver Rame 1 et supprimer les autres
                </button>
              </div>
            )}
          </div>
          {!adminAuthenticated ? (
            <p className="warning-modal-note">Accès réservé à bob0.</p>
          ) : (
            <>
              <div className="admin-panel">
                <div className="row admin-toolbar">
                  <strong>Connecté en tant qu’administrateur</strong>
                  <button
                    className={isHoneywellDevice ? 'session-logout-icon' : ''}
                    type="button"
                    aria-label="Déconnexion"
                    title="Fermer votre session administrateur"
                    onClick={logoutUser}
                  >
                    {isHoneywellDevice ? <LogoutIcon /> : 'Déconnexion'}
                  </button>
                </div>
              </div>
              <details className="admin-panel admin-collapsible-panel">
                <summary>Effacements visuels</summary>
                <p className="warning-modal-note">
                  Les effacements visuels masquent uniquement l’affichage dans ce navigateur.
                </p>
                <div className="row admin-actions">
                  <button title="Masquer ou réafficher l’historique dans ce navigateur" disabled={!hasVisibleHistory} onClick={() => requestAdminVisualClear('history')}>
                    Effacer visuellement l’historique
                  </button>
                  <button title="Masquer ou réafficher les wagons dans ce navigateur" disabled={adminVisualClears.wagons} onClick={() => requestAdminVisualClear('wagons')}>
                    Effacer visuellement les wagons
                  </button>
                  <button title="Masquer ou réafficher les listes dans ce navigateur" disabled={adminVisualClears.lists} onClick={() => requestAdminVisualClear('lists')}>
                    Effacer visuellement les listes
                  </button>
                  <button
                    className="primary"
                    title="Masquer visuellement l’historique, les wagons et les listes"
                    disabled={adminVisualClears.wagons && adminVisualClears.lists && !hasVisibleHistory}
                    onClick={() => requestAdminVisualClear('all')}
                  >Tout effacer visuellement</button>
                  <button
                    disabled={adminVisualClears.historyClearedAt == null && !adminVisualClears.wagons && !adminVisualClears.lists}
                    title="Réafficher tous les éléments masqués"
                    onClick={restoreAdminVisuals}
                  >Réafficher tout</button>
                </div>
              </details>
              <details className="admin-panel admin-collapsible-panel">
                <summary>Comptes utilisateurs</summary>
                <p className="warning-modal-note">
                  Déconnecter ferme la session active du compte. Le compte reste actif et peut se reconnecter.
                </p>
                {adminUsersError && <p className="error" role="alert">{adminUsersError}</p>}
                {adminUsersLoading ? (
                  <p>Chargement des comptes…</p>
                ) : (
                  <div className="admin-user-list">
                    {adminUsers.map(adminUser => (
                      <div className="admin-user-row" key={adminUser.username}>
                        <div className="admin-user-details">
                          <strong>{adminUser.username}</strong>
                          <span>{adminUser.isAdmin ? 'Administrateur' : adminUser.username === 'test' ? 'Compte de test' : 'Utilisateur'}</span>
                          <span className={adminUser.connected ? 'admin-user-connected' : 'admin-user-disconnected'}>
                            {adminUser.connected ? 'Connecté' : 'Déconnecté'}
                          </span>
                        </div>
                        <div className="admin-user-controls">
                          {adminUserSaving === adminUser.username ? (
                            <span>Mise à jour…</span>
                          ) : (
                            <button
                              type="button"
                              disabled={!adminUser.connected || adminUser.username === currentUser || Boolean(adminUserSaving)}
                              title={`Déconnecter ${adminUser.username} du serveur`}
                              onClick={() => disconnectAdminUser(adminUser.username)}
                            >
                              Déconnecter
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                    {!adminUsers.length && !adminUsersLoading && !adminUsersError && (
                      <p className="empty">Aucun compte utilisateur.</p>
                    )}
                  </div>
                )}
              </details>
              <details className="admin-panel admin-collapsible-panel">
                <summary>Suppression définitive des historiques</summary>
                <p className="warning-modal-note">La suppression définitive des historiques sélectionnés ci-dessous est irréversible.</p>
                <p className="warning-modal-note">Sélectionnez les historiques à supprimer. Cette action est irréversible.</p>
                <div className="admin-history-group">
                  <h4>Rames clôturées</h4>
                  {data.rames.filter(rame => rame.archived && !isDesserteRame(rame)).map(rame => (
                    <label className="admin-history-selection" key={`rame:${rame.id}`}>
                      <input
                        type="checkbox"
                        checked={selectedHistoryForDeletion.includes(`rame:${rame.id}`)}
                        onChange={() => toggleHistoryDeletion(`rame:${rame.id}`)}
                      />
                      Rame — {rame.name}{rame.owner ? ` (${rame.owner})` : ''} ({formatLoadedAt(rame.archivedAt)})
                    </label>
                  ))}
                  {!data.rames.some(rame => rame.archived && !isDesserteRame(rame)) && <p className="empty">Aucune rame clôturée.</p>}
                </div>
                <div className="admin-history-group">
                  <h4>Dessertes clôturées ou supprimées</h4>
                  {data.rames.filter(rame => rame.archived && isDesserteRame(rame)).map(desserte => (
                    <label className="admin-history-selection" key={`rame:${desserte.id}`}>
                      <input
                        type="checkbox"
                        checked={selectedHistoryForDeletion.includes(`rame:${desserte.id}`)}
                        onChange={() => toggleHistoryDeletion(`rame:${desserte.id}`)}
                      />
                      Desserte — {desserte.name}{desserte.owner ? ` (${desserte.owner})` : ''} ({formatLoadedAt(desserte.archivedAt)})
                    </label>
                  ))}
                  {!data.rames.some(rame => rame.archived && isDesserteRame(rame)) && <p className="empty">Aucune desserte clôturée ou supprimée.</p>}
                </div>
                <div className="admin-history-group">
                  <h4>Wagons supprimés</h4>
                  {(data.archivedWagons || []).map(wagon => (
                    <label className="admin-history-selection" key={`wagon:${wagon.num}`}>
                      <input
                        type="checkbox"
                        checked={selectedHistoryForDeletion.includes(`wagon:${wagon.num}`)}
                        onChange={() => toggleHistoryDeletion(`wagon:${wagon.num}`)}
                      />
                      Wagon — {fmt(wagon.num)} ({formatLoadedAt(wagon.archivedAt)})
                    </label>
                  ))}
                  {!(data.archivedWagons || []).length && <p className="empty">Aucun wagon supprimé.</p>}
                </div>
                <div className="admin-history-group">
                  <h4>Bobines supprimées</h4>
                  {(data.archivedCoils || []).map(coil => (
                    <label className="admin-history-selection" key={`coil:${coil.id}`}>
                      <input
                        type="checkbox"
                        checked={selectedHistoryForDeletion.includes(`coil:${coil.id}`)}
                        onChange={() => toggleHistoryDeletion(`coil:${coil.id}`)}
                      />
                      Bobine — {coil.id} ({formatLoadedAt(coil.archivedAt)})
                    </label>
                  ))}
                  {!(data.archivedCoils || []).length && <p className="empty">Aucune bobine supprimée.</p>}
                </div>
                <div className="admin-history-group">
                  <h4>Listes de bobines clôturées</h4>
                  {data.archivedCoilLists.map(list => (
                    <label className="admin-history-selection" key={`list:${list.id}`}>
                      <input
                        type="checkbox"
                        checked={selectedHistoryForDeletion.includes(`list:${list.id}`)}
                        onChange={() => toggleHistoryDeletion(`list:${list.id}`)}
                      />
                      Liste — {list.shipName}{list.lotSuffix ? ` — ${list.lotSuffix}` : ''} ({formatLoadedAt(list.archivedAt)})
                    </label>
                  ))}
                  {!data.archivedCoilLists.length && <p className="empty">Aucune liste de bobines clôturée.</p>}
                </div>
                <div className="row admin-history-delete-row">
                  <button
                    className="primary admin-history-delete-button"
                    disabled={!selectedHistoryForDeletion.length}
                    aria-label="Supprimer définitivement la sélection"
                    title="Supprimer définitivement la sélection"
                    onClick={permanentlyDeleteSelectedHistory}
                  >Supprimer définitivement la sélection</button>
                </div>
              </details>
              <details className="admin-panel admin-collapsible-panel">
                <summary>Rames vides</summary>
                {emptyRames.length ? emptyRames.map(rame => (
                  <div className="row admin-toolbar" key={rame.id}>
                    <span>{rame.name}{currentUser === 'bob0' ? ` (${rame.owner})` : ''}</span>
                    <button
                      className="coil-action-icon coil-action-delete"
                      disabled={activeRames.length <= 1 || isRameOne(rame)}
                      aria-label={`Supprimer la rame vide ${rame.name}`}
                      title={isRameOne(rame) ? 'Rame 1 doit être conservée' : 'Supprimer la rame vide'}
                      onClick={() => requestDeleteEmptyRame(rame)}
                    ><TrashIcon /></button>
                  </div>
                )) : <p className="empty">Aucune rame vide.</p>}
              </details>
            </>
          )}
        </section>
      )}
      {editingRame && (
        <div className="warning-modal-backdrop">
          <div
            className="warning-modal rame-rename-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rame-rename-title"
            onKeyDown={event => {
              if (event.key === 'Escape') closeRameRename()
            }}
          >
            <div className="rame-rename-heading">
              <h2 id="rame-rename-title">
                {editingRameIsDesserte ? 'Renommer la desserte' : 'Renommer la rame'}
              </h2>
              <button
                className="x"
                type="button"
                aria-label="Fermer"
                title="Fermer"
                onClick={closeRameRename}
              >×</button>
            </div>
            <label className="rame-rename-field">
              {editingRameIsDesserte
                ? 'Nouveau nom de la desserte :'
                : 'Nouveau nom de la rame (laisser vide pour supprimer la rame vide) :'}
              <input
                autoFocus
                value={editedRameName}
                onChange={event => {
                  setEditedRameName(event.target.value)
                  setRameRenameError('')
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    saveRameRename()
                  }
                }}
              />
            </label>
            {rameRenameError && <p className="warning-modal-note" role="alert">{rameRenameError}</p>}
            <div className="warning-modal-actions">
              {!editingRameIsDesserte && (
                <button
                  className={`coil-action-icon coil-action-delete${!editingRameIsEmpty || activeRames.length <= 1 || isRameOne(editingRame) ? ' rame-rename-delete-ghosted' : ''}`}
                  type="button"
                  aria-label="Supprimer la rame"
                  aria-disabled={!editingRameIsEmpty || activeRames.length <= 1 || isRameOne(editingRame)}
                  title={isRameOne(editingRame) ? 'Rame 1 doit être conservée' : 'Supprimer'}
                  onClick={handleRameDeleteClick}
                ><TrashIcon /></button>
              )}
              <button
                className={editingRameIsEmpty && !editedRameName.trim()
                  ? 'coil-action-icon coil-action-delete'
                  : 'primary'}
                aria-label={editingRameIsEmpty && !editedRameName.trim() ? 'Supprimer la rame' : undefined}
                title={editingRameIsEmpty && !editedRameName.trim() ? 'Supprimer la rame' : undefined}
                onClick={saveRameRename}
              >
                {editingRameIsEmpty && !editedRameName.trim()
                  ? <TrashIcon />
                  : 'Renommer'}
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingConfirmation && (
        <div className="warning-modal-backdrop">
          <div
            className="warning-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirmation-title"
            onKeyDown={e => {
              if (e.key === 'Escape') cancelConfirmation()
            }}
          >
            <h2 id="confirmation-title">{pendingConfirmation.title || 'Confirmer l’action'}</h2>
            {pendingConfirmation.warning && (
              <p className="warning-modal-note" role="alert">{pendingConfirmation.warning}</p>
            )}
            <p>{pendingConfirmation.message}</p>
            <div className="warning-modal-actions">
              {pendingConfirmation.cancelLabel
                ? (
                  <button autoFocus title={pendingConfirmation.cancelLabel} onClick={cancelConfirmation}>
                    {pendingConfirmation.cancelLabel}
                  </button>
                )
                : (
                  <button className="x" autoFocus aria-label="Annuler" title="Annuler" onClick={cancelConfirmation}>×</button>
                )}
              {pendingConfirmation.secondaryActionLabel && (
                <button title={pendingConfirmation.secondaryActionLabel} onClick={runPendingSecondaryAction}>
                  {pendingConfirmation.secondaryActionLabel}
                </button>
              )}
              <button
                className="primary"
                title={pendingConfirmation.confirmLabel || 'Confirmer l’action'}
                onClick={confirmPendingAction}
              >
                {pendingConfirmation.confirmLabel || 'Confirmer'}
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingWagonMaxLoad && (
        <div className="warning-modal-backdrop">
          <div
            className="warning-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wagon-max-load-title"
            onKeyDown={e => {
              if (e.key === 'Escape') cancelWagonMaxLoadChange()
            }}
          >
            <h2 id="wagon-max-load-title">Confirmer la charge utile</h2>
            <p className="warning-modal-note">La charge utile par défaut est de 70 t.</p>
            <p>
              Pour le wagon {fmt(pendingWagonMaxLoad.num)}, remplacer {r3(pendingWagonMaxLoad.previousMaxLoad)} t
              par {pendingWagonMaxLoad.nextMaxLoad} t ?
            </p>
            <div className="warning-modal-actions">
              <button className="x" autoFocus aria-label="Annuler" title="Annuler" onClick={cancelWagonMaxLoadChange}>×</button>
              <button className="primary" title="Confirmer la nouvelle charge utile" onClick={confirmWagonMaxLoadChange}>Confirmer</button>
            </div>
          </div>
        </div>
      )}
      <footer className="app-footer">
        <a href="https://stepe.click/">https://stepe.click/</a>
      </footer>
    </div>
  )
}
