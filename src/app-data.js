import * as XLSX from 'xlsx'
import PdfWorker from 'pdfjs-dist/build/pdf.worker.mjs?worker'
import { validate } from './uic.js'

export const MAX = 70
export const MAX_WAGON_LOAD = 80
export const RAME_RESTORE_DELAY_MS = 24 * 60 * 60 * 1000
export const ADMIN_VISUAL_CLEAR_STORAGE_KEY = 'contrisson-admin-visual-clears'

export const EMPTY_ADMIN_VISUAL_CLEARS = { historyClearedAt: null, wagons: false, lists: false }
export const COILS_PER_PAGE = 50
export const NEW_COIL_LIST = '__new_coil_list__'
export const CLAIMED_DESSERTE_TAB_KEY = 'contrisson-open-claimed-desserte'
export const readAdminVisualClears = () => {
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
export const coilCollator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })
export const normalizeCoilReference = value => String(value ?? '').replace(/\s+/g, '').toLowerCase()
export const newCoilListId = () => `list-${Date.now()}-${Math.random().toString(36).slice(2)}`
export const newRameId = () => `rame-${Date.now()}-${Math.random().toString(36).slice(2)}`
export const nextRameName = rames => {
  const nextNumber = rames.filter(rame => !rame.archived).reduce((maximum, rame) => {
    const match = /^Rame (\d+)$/i.exec(rame.name)
    return match ? Math.max(maximum, Number(match[1])) : maximum
  }, 0) + 1
  return `Rame ${nextNumber}`
}
export const normalizeListText = value =>
  String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
export const isRameOne = rame => normalizeListText(rame?.name) === 'RAME 1'
export const isUserGeneratedRame = rame =>
  rame.desserteAvailable !== true &&
  rame.desserteAvailable !== false &&
  (rame.userGenerated === true ||
    /^RAME \d+$/.test(normalizeListText(rame.name)))
export const isUsedDesserte = rame => rame.desserteUsed === true || rame.desserteAvailable === false
export const isDesserteRame = rame =>
  rame.desserteAvailable === true || isUsedDesserte(rame) || isUserGeneratedRame(rame)
export const uniqueActiveDesserteNames = rames => {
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
export const coilLotBase = (lot, suffix) => {
  if (lot == null) return null
  const value = String(lot)
  return suffix && value.endsWith(suffix) ? value.slice(0, -suffix.length) : value
}
export const normalizeNewListName = value =>
  normalizeListText(value).replace(/[^A-Z0-9]/g, '')
export const initialActiveRameId = (rames, preferredId) => {
  const activeRames = rames.filter(rame => !rame.archived && !rame.desserteAvailable)
  if (!activeRames.some(rame => rame.id === preferredId)) {
    const rame1 = activeRames.find(rame => normalizeListText(rame.name) === 'RAME 1')
    if (rame1) return rame1.id
  }
  return activeRames.some(rame => rame.id === preferredId)
    ? preferredId
    : activeRames[0]?.id || ''
}
export const reorderSelectedWagons = (wagons, orderedNums) => {
  const selectedByNum = new Map(wagons.filter(w => w.selected === true).map(w => [w.num, w]))
  let index = 0
  return wagons.map(w => w.selected === true ? selectedByNum.get(orderedNums[index++]) : w)
}
export const captureRameSnapshot = (data, previousSnapshot = {}) => {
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
export const rameHasWagons = (rame, state) => {
  if (rame.id === state.activeRameId) return state.wagons.some(wagon => wagon.selected === true)
  return (Array.isArray(rame.snapshot?.wagons) && rame.snapshot.wagons.length > 0)
    || (Array.isArray(rame.snapshot?.coils) && rame.snapshot.coils.length > 0)
}
export const rameHasCoils = (rame, state) => {
  if (rame.id === state.activeRameId) {
    return state.wagons.some(wagon => wagon.selected === true && Array.isArray(wagon.coils) && wagon.coils.length > 0)
  }
  return (Array.isArray(rame.snapshot?.coils) && rame.snapshot.coils.length > 0)
    || (Array.isArray(rame.snapshot?.wagons)
      && rame.snapshot.wagons.some(wagon => Array.isArray(wagon.coils) && wagon.coils.length > 0))
}
export const rameLoadingStats = (rame, state, useActiveRame = true) => {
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
export const emptyActiveRames = state => state.rames.filter(rame =>
  !rame.archived && !rame.desserteAvailable && !rameHasWagons(rame, state)
)
export const removeEmptyActiveRames = (state, idsToRemove, preferredKeepId = '') => {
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
export const restoreRameSnapshot = (data, snapshot) => {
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
export const COIL_FIELDS = [
  { value: '', label: 'Aucun' },
  { value: 'rank', label: 'Rang' },
  { value: 'reference', label: 'Référence' },
  { value: 'weight', label: 'Poids' },
  { value: 'boat', label: 'Bateau / Groupe' },
  { value: 'width', label: 'Largeur' },
  { value: 'lot', label: 'Lot' }
]
export const r3 = n => Math.round(n * 1000) / 1000
export const toNum = v => {
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}
export const normalizeTonneInput = value =>
  String(value ?? '').trim().replace(/^(\d{2})T(\d{3})$/i, '$1.$2')
export const formatTonneInput = (value, parseInput) => {
  const tonnes = parseInput(normalizeTonneInput(value))
  return Number.isFinite(tonnes) ? tonnes.toFixed(3).replace('.', 'T') : String(value ?? '')
}
export const inputTonnesForFeedback = value => {
  const tonnes = toNum(value)
  return tonnes >= 1000 ? tonnes / 1000 : tonnes
}
export const focusAfterFiveDigits = (value, nextFieldRef) => {
  if (String(value ?? '').replace(/\D/g, '').length >= 5) nextFieldRef.current?.focus()
}
export const toTareTonnes = value => {
  let tare = toNum(value)
  if (tare >= 16000 && tare <= 24000) tare /= 1000
  return tare >= 16 && tare <= 24 ? r3(tare) : NaN
}
export const parseTareInput = value => {
  const input = String(value ?? '').trim()
  if (!/^(?:\d{2}[.,]\d{3}|\d{5})$/.test(input)) return NaN
  return toTareTonnes(input)
}
export const tareInputTonnesForFeedback = value => {
  const input = String(value ?? '').trim()
  if (!/^(?:\d{2}[.,]\d{3}|\d{5})$/.test(input)) return NaN
  return inputTonnesForFeedback(input)
}
export const toLoadTonnes = value => {
  let load = toNum(value)
  if (load >= 1000) load /= 1000
  return load > 0 && load <= MAX_WAGON_LOAD ? r3(load) : NaN
}
export const parseLoadInput = value => {
  const input = String(value ?? '').trim()
  if (!/^(?:\d{5}|\d{2}[.,]\d{3})$/.test(input)) return NaN
  return toLoadTonnes(input)
}
export const loadInputTonnesForFeedback = value => {
  const input = String(value ?? '').trim()
  if (!/^(?:\d{5}|\d{2}[.,]\d{3})$/.test(input)) return NaN
  return inputTonnesForFeedback(input)
}
export const toTonnes = (value, header) => {
  let weight = toNum(value)
  if (!(weight > 0)) return NaN
  if (/kg/i.test(String(header)) || weight > 1000) weight /= 1000
  return r3(weight)
}
export const findCol = (head, re, fallback) => {
  const i = head.findIndex(h => re.test(String(h)))
  return i >= 0 ? i : fallback
}
export const headersFor = (rows, rowIndex, columnCount) =>
  Array.from({ length: columnCount }, (_, i) => String(rows[rowIndex]?.[i] ?? '').trim() || `Colonne ${i + 1}`)
export const inferCoilFields = headers => {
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
export const compareValues = (a, b) => {
  if (a == null || a === '') return b == null || b === '' ? 0 : 1
  if (b == null || b === '') return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return coilCollator.compare(String(a), String(b))
}
export const hasCell = row => row.some(value => String(value ?? '').trim() !== '')
export const formatLoadedAt = value => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('fr-FR')
}
export const rameRestoreExpiresAt = rame => {
  const archivedAt = Date.parse(rame.archivedAt || '')
  return Number.isFinite(archivedAt) ? archivedAt + RAME_RESTORE_DELAY_MS : Infinity
}
export const previewRowsFromCsv = csv => {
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
export async function readRows(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
}

export const WAGON_IMPORT_FIELDS = [
  { value: '', label: 'Ignorer cette colonne' },
  { value: 'num', label: 'N° du Véhicule/UTI' },
  { value: 'rank', label: 'Rang (ZA)' },
  { value: 'tare', label: 'Masse brute (t)' }
]
export const normalizeImportHeader = value =>
  String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
export const inferWagonImportFields = headers => {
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
export const readPdfWagonRows = async file => {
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
