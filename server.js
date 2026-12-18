import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { isLoadableWagon, LOADABLE_WAGON_ERROR } from './src/uic.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, 'dist')
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data')
const DATA_FILE = path.join(DATA_DIR, 'state.json')
const DB_FILE = path.join(DATA_DIR, 'wagons.db')
const IMPORT_DIR = path.join(DATA_DIR, 'imports')
const HOST = process.env.HOST || '127.0.0.1'
const PORT = process.env.PORT || 7677
const DEFAULT_WAGON_MAX_LOAD = 70
const MAX_WAGON_MAX_LOAD = 80
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.mjs': 'text/javascript',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
}
const normalizeListText = value =>
  String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
const normalizeNewListName = value =>
  normalizeListText(value).replace(/[^A-Z0-9]/g, '')
const normalizeTareTonnes = value => {
  if (value == null || String(value).trim() === '') return null
  let tare = Number(String(value).replace(/\s/g, '').replace(',', '.'))
  if (!Number.isFinite(tare)) return NaN
  if (tare >= 16000 && tare <= 24000) tare /= 1000
  return tare >= 16 && tare <= 24 ? Math.round(tare * 1000) / 1000 : NaN
}
const normalizeMaxLoadTonnes = value => {
  let maxLoad = Number(value)
  if (!Number.isFinite(maxLoad)) return NaN
  if (maxLoad >= 1000) maxLoad /= 1000
  return maxLoad <= MAX_WAGON_MAX_LOAD ? Math.round(maxLoad * 1000) / 1000 : NaN
}
const normalizeStoredWagon = wagon => {
  const maxLoad = normalizeMaxLoadTonnes(wagon.maxLoad)
  return {
    ...wagon,
    maxLoad: Number.isFinite(maxLoad) && maxLoad > 15 ? maxLoad : DEFAULT_WAGON_MAX_LOAD
  }
}
const normalizeRameSnapshot = snapshot => ({
  ...snapshot,
  wagons: snapshot.wagons.map(normalizeStoredWagon)
})

fs.mkdirSync(DATA_DIR, { recursive: true })
fs.mkdirSync(IMPORT_DIR, { recursive: true })

const db = new Database(DB_FILE)
db.pragma('foreign_keys = ON')
db.exec(`
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS permanently_deleted_history (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    PRIMARY KEY (kind, id)
  );
  CREATE TABLE IF NOT EXISTS rames (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    archived_at TEXT,
    snapshot_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS wagons (
    num TEXT PRIMARY KEY,
    tare REAL,
    max_load REAL NOT NULL DEFAULT 70,
    selected INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS archived_wagons (
    num TEXT PRIMARY KEY,
    wagon_json TEXT NOT NULL,
    archived_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS archived_coils (
    id TEXT PRIMARY KEY,
    coil_json TEXT NOT NULL,
    archived_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coil_lists (
    id TEXT PRIMARY KEY,
    ship_name TEXT NOT NULL,
    lot_suffix TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    import_sources_json TEXT,
    locked INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS coils (
    id TEXT PRIMARY KEY,
    weight REAL NOT NULL,
    coil_rank TEXT,
    width TEXT,
    lot TEXT,
    lot_base TEXT,
    list_id TEXT,
    imported_at TEXT NOT NULL,
    loaded_at TEXT,
    wagon_num TEXT,
    FOREIGN KEY (wagon_num) REFERENCES wagons(num) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS user_states (
    user_id TEXT PRIMARY KEY,
    state_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS active_sessions (
    username TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS user_accounts (
    username TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
  );
  CREATE TABLE IF NOT EXISTS coil_locks (
    coil_id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    rame_id TEXT NOT NULL,
    wagon_num TEXT,
    loaded_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS coils_imported_at_idx ON coils(imported_at);
  CREATE INDEX IF NOT EXISTS coils_wagon_num_idx ON coils(wagon_num);
`)

if (!db.prepare('PRAGMA table_info(wagons)').all().some(column => column.name === 'max_load')) {
  db.exec('ALTER TABLE wagons ADD COLUMN max_load REAL NOT NULL DEFAULT 70')
}
if (!db.prepare('PRAGMA table_info(coils)').all().some(column => column.name === 'list_id')) {
  db.exec('ALTER TABLE coils ADD COLUMN list_id TEXT')
}
if (!db.prepare('PRAGMA table_info(coils)').all().some(column => column.name === 'lot_base')) {
  db.exec('ALTER TABLE coils ADD COLUMN lot_base TEXT')
}
if (!db.prepare('PRAGMA table_info(coil_lists)').all().some(column => column.name === 'archived')) {
  db.exec('ALTER TABLE coil_lists ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
}
if (!db.prepare('PRAGMA table_info(coil_lists)').all().some(column => column.name === 'archived_at')) {
  db.exec('ALTER TABLE coil_lists ADD COLUMN archived_at TEXT')
}
if (!db.prepare('PRAGMA table_info(coil_lists)').all().some(column => column.name === 'archive_snapshot_json')) {
  db.exec('ALTER TABLE coil_lists ADD COLUMN archive_snapshot_json TEXT')
}
if (!db.prepare('PRAGMA table_info(coil_lists)').all().some(column => column.name === 'import_sources_json')) {
  db.exec('ALTER TABLE coil_lists ADD COLUMN import_sources_json TEXT')
}
if (!db.prepare('PRAGMA table_info(coil_lists)').all().some(column => column.name === 'locked')) {
  db.exec('ALTER TABLE coil_lists ADD COLUMN locked INTEGER NOT NULL DEFAULT 0')
}
db.exec('CREATE INDEX IF NOT EXISTS coils_list_id_idx ON coils(list_id)')
const hasUnassignedCoils = db.prepare("SELECT 1 FROM coils WHERE list_id IS NULL OR list_id = '' LIMIT 1").get()
const ensureDefaultList = db.prepare(`
  INSERT INTO coil_lists(id, ship_name, lot_suffix, position, archived, archived_at)
  VALUES ('default', 'Liste existante', '', 0, 0, NULL)
  ON CONFLICT(id) DO UPDATE SET archived = 0, archived_at = NULL
`)
if (hasUnassignedCoils) ensureDefaultList.run()
db.prepare("UPDATE coils SET list_id = 'default' WHERE list_id IS NULL OR list_id = ''").run()
const updateCoilListText = db.prepare('UPDATE coil_lists SET ship_name = ?, lot_suffix = ? WHERE id = ?')
db.prepare('SELECT id, ship_name, lot_suffix FROM coil_lists').all().forEach(list => {
  updateCoilListText.run(normalizeListText(list.ship_name), normalizeListText(list.lot_suffix), list.id)
})

const now = () => new Date().toISOString()
const nullableText = value => value == null || value === '' ? null : String(value)
const getMeta = db.prepare('SELECT value FROM app_meta WHERE key = ?')
const setMeta = db.prepare(`
  INSERT INTO app_meta(key, value) VALUES (?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value
`)
const selectCoilLists = db.prepare('SELECT id, ship_name, lot_suffix, import_sources_json, locked FROM coil_lists WHERE archived = 0 ORDER BY position, id')
const selectArchivedCoilLists = db.prepare('SELECT id, ship_name, lot_suffix, archived_at, archive_snapshot_json, import_sources_json, locked FROM coil_lists WHERE archived = 1 ORDER BY position, id')
const selectAllCoilLists = db.prepare('SELECT id, ship_name, lot_suffix, archived, archived_at, archive_snapshot_json, import_sources_json, locked FROM coil_lists ORDER BY position, id')
const selectDeletedHistory = db.prepare('SELECT kind, id FROM permanently_deleted_history')
const wagonUpsert = db.prepare(`
  INSERT INTO wagons(num, tare, max_load, selected, position) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(num) DO UPDATE SET
    tare = excluded.tare,
    max_load = excluded.max_load,
    selected = excluded.selected,
    position = excluded.position
`)
const coilUpsert = db.prepare(`
  INSERT INTO coils(id, weight, coil_rank, width, lot, lot_base, list_id, imported_at, loaded_at, wagon_num)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    weight = excluded.weight,
    coil_rank = excluded.coil_rank,
    width = excluded.width,
    lot = excluded.lot,
    lot_base = COALESCE(excluded.lot_base, coils.lot_base),
    list_id = excluded.list_id,
    loaded_at = excluded.loaded_at,
    wagon_num = excluded.wagon_num
`)
const getCoil = db.prepare('SELECT imported_at, loaded_at, wagon_num, list_id FROM coils WHERE id = ?')
const getWagonMaxLoad = db.prepare('SELECT max_load FROM wagons WHERE num = ?')
const selectWagons = db.prepare('SELECT num, tare, max_load, selected FROM wagons ORDER BY position, num')
const selectArchivedWagons = db.prepare('SELECT wagon_json FROM archived_wagons ORDER BY archived_at DESC, num')
const updateWagonTare = db.prepare('UPDATE wagons SET tare = ? WHERE num = ?')
const archivedWagonUpsert = db.prepare(`
  INSERT INTO archived_wagons(num, wagon_json, archived_at) VALUES (?, ?, ?)
  ON CONFLICT(num) DO UPDATE SET wagon_json = excluded.wagon_json, archived_at = excluded.archived_at
`)
const selectArchivedCoils = db.prepare('SELECT coil_json FROM archived_coils ORDER BY archived_at DESC, id')
const archivedCoilUpsert = db.prepare(`
  INSERT INTO archived_coils(id, coil_json, archived_at) VALUES (?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET coil_json = excluded.coil_json, archived_at = excluded.archived_at
`)
selectWagons.all().forEach(wagon => {
  const tare = normalizeTareTonnes(wagon.tare)
  if (tare !== wagon.tare) updateWagonTare.run(Number.isFinite(tare) ? tare : null, wagon.num)
})
const selectCoils = db.prepare(`
  SELECT id, weight, coil_rank, width, lot, lot_base, list_id, imported_at, loaded_at, wagon_num
  FROM coils ORDER BY id
`)
const selectRames = db.prepare(`
  SELECT id, name, archived, position, created_at, archived_at, snapshot_json
  FROM rames ORDER BY position, id
`)
const insertRame = db.prepare(`
  INSERT INTO rames(id, name, archived, position, created_at, archived_at, snapshot_json)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    archived = excluded.archived,
    position = excluded.position,
    created_at = excluded.created_at,
    archived_at = excluded.archived_at,
    snapshot_json = excluded.snapshot_json
`)
const rameSnapshotFromState = (state, previousSnapshot = {}) => {
  const wagons = state.wagons.filter(wagon => wagon.selected === true)
  const wagonNums = new Set(wagons.map(wagon => String(wagon.num)))
  return {
    wagons: wagons.map(wagon => ({
      ...wagon,
      coils: Array.isArray(wagon.coils) ? wagon.coils.map(String) : []
    })),
    coils: state.coils
      .filter(coil => wagonNums.has(String(coil.wagonNum)))
      .map(coil => ({ ...coil })),
    ...(previousSnapshot?.exportedAt ? { exportedAt: previousSnapshot.exportedAt } : {}),
    ...(Array.isArray(previousSnapshot?.exportedCoilIds)
      ? { exportedCoilIds: [...previousSnapshot.exportedCoilIds] }
      : {})
  }
}
const parseRameSnapshot = value => {
  const snapshot = JSON.parse(value)
  if (!snapshot || !Array.isArray(snapshot.wagons) || !Array.isArray(snapshot.coils)) {
    throw new Error('Invalid rame snapshot')
  }
  return normalizeRameSnapshot(snapshot)
}

function readState() {
  const wagons = selectWagons.all().map(row => ({
    num: row.num,
    tare: row.tare,
    maxLoad: normalizeStoredWagon({ maxLoad: row.max_load }).maxLoad,
    selected: row.selected === 1,
    coils: []
  }))
  const wagonByNum = new Map(wagons.map(wagon => [wagon.num, wagon]))
  const coils = selectCoils.all().map(row => {
    if (row.wagon_num) wagonByNum.get(row.wagon_num)?.coils.push(row.id)
    return {
      id: row.id,
      weight: row.weight,
      ...(row.coil_rank != null ? { rank: row.coil_rank } : {}),
      ...(row.width != null ? { width: row.width } : {}),
      ...(row.lot != null ? { lot: row.lot } : {}),
      ...(row.lot_base != null ? { lotBase: row.lot_base } : {}),
      listId: row.list_id,
      importedAt: row.imported_at,
      loadedAt: row.loaded_at,
      wagonNum: row.wagon_num
    }
  })
  const coilLists = selectCoilLists.all().map(row => ({
    id: row.id,
    shipName: row.ship_name,
    lotSuffix: row.lot_suffix,
    locked: row.locked === 1,
    importSources: row.import_sources_json ? JSON.parse(row.import_sources_json) : []
  }))
  const archivedCoilLists = selectArchivedCoilLists.all().map(row => ({
    id: row.id,
    shipName: row.ship_name,
    lotSuffix: row.lot_suffix,
    archivedAt: row.archived_at,
    locked: row.locked === 1,
    importSources: row.import_sources_json ? JSON.parse(row.import_sources_json) : [],
    ...(row.archive_snapshot_json ? { snapshotCoils: JSON.parse(row.archive_snapshot_json) } : {})
  }))
  const archivedWagons = selectArchivedWagons.all()
    .map(row => normalizeStoredWagon(JSON.parse(row.wagon_json)))
  const archivedCoils = selectArchivedCoils.all().map(row => JSON.parse(row.coil_json))
  const storedActiveListId = getMeta.get('active_coil_list_id')?.value
  const activeCoilListId = coilLists.some(list => list.id === storedActiveListId)
    ? storedActiveListId
    : coilLists[0]?.id
  if (activeCoilListId && activeCoilListId !== storedActiveListId) {
    setMeta.run('active_coil_list_id', activeCoilListId)
  }
  const rames = selectRames.all().map(row => ({
    id: row.id,
    name: row.name,
    archived: row.archived === 1,
    createdAt: row.created_at,
    archivedAt: row.archived_at,
    snapshot: parseRameSnapshot(row.snapshot_json)
  }))
  const storedActiveRameId = getMeta.get('active_rame_id')?.value
  const activeRameId = rames.some(rame => rame.id === storedActiveRameId && !rame.archived)
    ? storedActiveRameId
    : rames.find(rame => !rame.archived)?.id
  if (activeRameId && activeRameId !== storedActiveRameId) {
    setMeta.run('active_rame_id', activeRameId)
  }
  return {
    wagonSelectionInitialized: true,
    wagons,
    archivedWagons,
    archivedCoils,
    coils,
    coilLists,
    archivedCoilLists,
    activeCoilListId,
    rames,
    activeRameId,
    permanentlyDeletedHistory: selectDeletedHistory.all()
  }
}

function importLegacyState() {
  if (db.prepare('SELECT value FROM app_meta WHERE key = ?').get('legacy_state_imported')) return
  const legacy = fs.existsSync(DATA_FILE)
    ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
    : { wagons: [], coils: [] }
  const wagons = Array.isArray(legacy.wagons) ? legacy.wagons : []
  const coils = Array.isArray(legacy.coils) ? legacy.coils : []
  if (coils.length && !selectCoilLists.all().length) ensureDefaultList.run()
  const legacyCoilListId = selectCoilLists.all()[0]?.id || 'default'
  const assignments = new Map()
  wagons.forEach(wagon => (wagon.coils || []).forEach(id => assignments.set(String(id), String(wagon.num))))
  const inserted = db.transaction(() => {
    wagons.forEach((wagon, position) => {
      const tare = normalizeTareTonnes(wagon.tare)
      wagonUpsert.run(
        String(wagon.num),
        Number.isFinite(tare) ? tare : null,
        Number.isFinite(normalizeMaxLoadTonnes(wagon.maxLoad)) && normalizeMaxLoadTonnes(wagon.maxLoad) > 0
          ? normalizeMaxLoadTonnes(wagon.maxLoad)
          : DEFAULT_WAGON_MAX_LOAD,
        wagon.selected === true ? 1 : 0,
        position
      )
    })
    coils.forEach(coil => {
      const id = String(coil.id ?? '').trim()
      const weight = Number(coil.weight)
      if (!id || !(weight > 0) || !Number.isFinite(weight)) return
      const wagonNum = assignments.get(id) || coil.wagonNum || null
      coilUpsert.run(
        id,
        weight,
        nullableText(coil.rank),
        nullableText(coil.width),
        nullableText(coil.lot),
        nullableText(coil.lotBase),
        legacyCoilListId,
        coil.importedAt || now(),
        wagonNum ? (coil.loadedAt || now()) : null,
        wagonNum
      )
    })
    db.prepare('INSERT INTO app_meta(key, value) VALUES (?, ?)').run('legacy_state_imported', '1')
  })
  inserted()
}

function nextRameName(rames) {
  const nextNumber = rames.filter(rame => !rame.archived).reduce((maximum, rame) => {
    const match = /^Rame (\d+)$/i.exec(rame.name)
    return match ? Math.max(maximum, Number(match[1])) : maximum
  }, 0) + 1
  return `Rame ${nextNumber}`
}

function ensureRames() {
  const rames = selectRames.all()
  if (!rames.length) {
    const state = readState()
    const id = `rame-${Date.now()}-${Math.random().toString(36).slice(2)}`
    insertRame.run(id, 'Rame 1', 0, 0, now(), null, JSON.stringify(rameSnapshotFromState(state)))
    setMeta.run('active_rame_id', id)
    return
  }
  const activeId = getMeta.get('active_rame_id')?.value
  if (rames.some(rame => rame.id === activeId && rame.archived === 0)) return
  const nextActive = rames.find(rame => rame.archived === 0)
  if (nextActive) {
    setMeta.run('active_rame_id', nextActive.id)
    return
  }
  const id = `rame-${Date.now()}-${Math.random().toString(36).slice(2)}`
  insertRame.run(id, nextRameName(rames), 0, rames.length, now(), null, JSON.stringify({ wagons: [], coils: [] }))
  setMeta.run('active_rame_id', id)
}

function saveState(state) {
  if (!state || !Array.isArray(state.wagons) || !Array.isArray(state.coils)) {
    throw new Error('Invalid state payload')
  }
  const deletedHistory = selectDeletedHistory.all()
  const deletedRameIds = new Set(deletedHistory.filter(item => item.kind === 'rame').map(item => item.id))
  const deletedCoilListIds = new Set(deletedHistory.filter(item => item.kind === 'coil-list').map(item => item.id))
  const suppliedCoilLists = Array.isArray(state.coilLists)
  const suppliedArchivedCoilLists = Array.isArray(state.archivedCoilLists)
  const suppliedArchivedWagons = Array.isArray(state.archivedWagons)
  const suppliedArchivedCoils = Array.isArray(state.archivedCoils)
  const archivedWagonInputs = suppliedArchivedWagons
    ? state.archivedWagons
    : selectArchivedWagons.all().map(row => JSON.parse(row.wagon_json))
  const archivedCoilInputs = suppliedArchivedCoils
    ? state.archivedCoils
    : selectArchivedCoils.all().map(row => JSON.parse(row.coil_json))
  const activeListInputs = (suppliedCoilLists
    ? state.coilLists
    : selectCoilLists.all().map(row => ({
        id: row.id,
        shipName: row.ship_name,
        lotSuffix: row.lot_suffix,
        locked: row.locked === 1,
        importSources: row.import_sources_json ? JSON.parse(row.import_sources_json) : []
      })))
    .filter(list => !deletedCoilListIds.has(String(list?.id ?? '').trim()))
  const archivedListInputs = (suppliedArchivedCoilLists
    ? state.archivedCoilLists
    : selectArchivedCoilLists.all().map(row => ({
        id: row.id,
        shipName: row.ship_name,
        lotSuffix: row.lot_suffix,
        archivedAt: row.archived_at,
        locked: row.locked === 1,
        importSources: row.import_sources_json ? JSON.parse(row.import_sources_json) : [],
        ...(row.archive_snapshot_json ? { snapshotCoils: JSON.parse(row.archive_snapshot_json) } : {})
      })))
    .filter(list => !deletedCoilListIds.has(String(list?.id ?? '').trim()))
  const providedListIds = new Set([...activeListInputs, ...archivedListInputs].map(list => String(list?.id ?? '').trim()))
  const missingLists = selectAllCoilLists.all()
    .filter(list => !providedListIds.has(list.id) && !deletedCoilListIds.has(list.id))
    .map(list => ({
      id: list.id,
      shipName: list.ship_name,
      lotSuffix: list.lot_suffix,
      archivedAt: list.archived_at,
      locked: list.locked === 1,
      importSources: list.import_sources_json ? JSON.parse(list.import_sources_json) : [],
      ...(list.archive_snapshot_json ? { snapshotCoils: JSON.parse(list.archive_snapshot_json) } : {})
    }))
  const existingCoilListIds = new Set(selectAllCoilLists.all().map(list => list.id))
  const normalizeCoilListName = list => existingCoilListIds.has(String(list?.id ?? '').trim())
    ? normalizeListText(list?.shipName)
    : normalizeNewListName(list?.shipName)
  const coilLists = [
    ...activeListInputs.map(list => ({
      id: String(list?.id ?? '').trim(),
      shipName: normalizeCoilListName(list),
      lotSuffix: normalizeListText(list?.lotSuffix),
      archived: false,
      archivedAt: null,
      snapshotCoils: null,
      importSources: Array.isArray(list?.importSources) ? list.importSources : [],
      locked: list?.locked === true
    })),
    ...archivedListInputs.map(list => ({
      id: String(list?.id ?? '').trim(),
      shipName: normalizeCoilListName(list),
      lotSuffix: normalizeListText(list?.lotSuffix),
      archived: true,
      archivedAt: String(list?.archivedAt || now()),
      snapshotCoils: Array.isArray(list?.snapshotCoils) ? list.snapshotCoils : null,
      importSources: Array.isArray(list?.importSources) ? list.importSources : [],
      locked: list?.locked === true
    })),
    ...missingLists.map(list => ({
      id: list.id,
      shipName: normalizeListText(list.shipName),
      lotSuffix: normalizeListText(list.lotSuffix),
      archived: true,
      archivedAt: String(list.archivedAt || now()),
      snapshotCoils: Array.isArray(list.snapshotCoils) ? list.snapshotCoils : null,
      importSources: Array.isArray(list.importSources) ? list.importSources : [],
      locked: list.locked === true
    }))
  ]
  const activeCoilListIds = new Set(activeListInputs.map(list => String(list?.id ?? '').trim()))
  const coilListIds = new Set()
  coilLists.forEach(list => {
    const { id, shipName } = list
    if (!id || !shipName || coilListIds.has(id)) throw new Error('Invalid coil list')
    coilListIds.add(id)
  })
  const requestedActiveListId = state.activeCoilListId || getMeta.get('active_coil_list_id')?.value
  const activeCoilListId = activeCoilListIds.has(requestedActiveListId)
    ? requestedActiveListId
    : activeListInputs[0]?.id
  const suppliedRames = (Array.isArray(state.rames)
    ? state.rames
    : selectRames.all().map(row => ({
        id: row.id,
        name: row.name,
        archived: row.archived === 1,
        createdAt: row.created_at,
        archivedAt: row.archived_at,
        snapshot: parseRameSnapshot(row.snapshot_json)
      })))
    .filter(rame => !deletedRameIds.has(String(rame?.id ?? '').trim()))
  const rameIds = new Set()
  const rames = suppliedRames.map(rame => {
    const id = String(rame?.id ?? '').trim()
    const name = String(rame?.name ?? '').trim()
    const archived = rame?.archived === true
    if (!id || !name || rameIds.has(id)) throw new Error('Invalid rame')
    if (!rame.snapshot || !Array.isArray(rame.snapshot.wagons) || !Array.isArray(rame.snapshot.coils)) {
      throw new Error(`Invalid snapshot for ${name}`)
    }
    rameIds.add(id)
    return {
      id,
      name,
      archived,
      createdAt: String(rame.createdAt || now()),
      archivedAt: archived ? String(rame.archivedAt || now()) : null,
      snapshot: rame.snapshot
    }
  })
  const requestedActiveRameId = state.activeRameId || getMeta.get('active_rame_id')?.value
  const activeRame = rames.find(rame => rame.id === requestedActiveRameId && !rame.archived)
    || rames.find(rame => !rame.archived)
  if (!activeRame) throw new Error('At least one active rame is required')
  const activeRameId = activeRame.id
  activeRame.snapshot = rameSnapshotFromState(state, activeRame.snapshot)
  const assignments = new Map()
  state.wagons.forEach(wagon => (wagon.coils || []).forEach(id => assignments.set(String(id), String(wagon.num))))
  const transaction = db.transaction(() => {
    const coilListUpsert = db.prepare(`
      INSERT INTO coil_lists(id, ship_name, lot_suffix, position, archived, archived_at, archive_snapshot_json, import_sources_json, locked)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        ship_name = excluded.ship_name,
        lot_suffix = excluded.lot_suffix,
        position = excluded.position,
        archived = excluded.archived,
        archived_at = excluded.archived_at,
        archive_snapshot_json = excluded.archive_snapshot_json,
        import_sources_json = excluded.import_sources_json,
        locked = excluded.locked
    `)
    coilLists.forEach((list, position) => {
      coilListUpsert.run(
        list.id,
        list.shipName,
        list.lotSuffix,
        position,
        list.archived ? 1 : 0,
        list.archivedAt,
        list.snapshotCoils ? JSON.stringify(list.snapshotCoils) : null,
        JSON.stringify(list.importSources),
        list.locked ? 1 : 0
      )
    })
    const activeWagons = new Set()
    state.wagons.forEach((wagon, position) => {
      const num = String(wagon.num ?? '').trim()
      if (!num) throw new Error('Wagon number is required')
      activeWagons.add(num)
      const tare = normalizeTareTonnes(wagon.tare)
      const hasTare = wagon.tare != null && String(wagon.tare).trim() !== ''
      if (hasTare && !Number.isFinite(tare)) {
        throw new Error('La tare du wagon doit être comprise entre 16 et 24 tonnes, ou entre 16 000 et 24 000 kg.')
      }
      const requestedMaxLoad = wagon.maxLoad == null
        ? getWagonMaxLoad.get(num)?.max_load ?? DEFAULT_WAGON_MAX_LOAD
        : wagon.maxLoad
      const maxLoad = normalizeMaxLoadTonnes(requestedMaxLoad)
      if (!Number.isFinite(maxLoad) || maxLoad <= 15) {
        throw new Error('La charge utile du wagon doit être supérieure à 15 t et ne peut pas dépasser 80 t.')
      }
      wagonUpsert.run(
        num,
        tare,
        maxLoad,
        wagon.selected === true ? 1 : 0,
        position
      )
    })
    db.prepare('SELECT num FROM wagons').all().forEach(({ num }) => {
      if (activeWagons.has(num)) return
      db.prepare('UPDATE coils SET wagon_num = NULL, loaded_at = NULL WHERE wagon_num = ?').run(num)
      db.prepare('DELETE FROM wagons WHERE num = ?').run(num)
    })
    if (suppliedArchivedWagons) {
      const archivedWagonNums = new Set()
      archivedWagonInputs.forEach(wagon => {
        const num = String(wagon?.num ?? '').trim()
        if (!num || archivedWagonNums.has(num)) throw new Error('Invalid archived wagon')
        archivedWagonNums.add(num)
        const archivedAt = String(wagon.archivedAt || now())
        archivedWagonUpsert.run(
          num,
          JSON.stringify({ ...normalizeStoredWagon(wagon), num, archivedAt }),
          archivedAt
        )
      })
      db.prepare('SELECT num FROM archived_wagons').all().forEach(({ num }) => {
        if (!archivedWagonNums.has(num)) db.prepare('DELETE FROM archived_wagons WHERE num = ?').run(num)
      })
    }

    const archivedCoilIds = new Set(archivedCoilInputs.map(coil => String(coil?.id ?? '').trim()).filter(Boolean))
    const activeCoils = new Set()
    state.coils.forEach(coil => {
      const id = String(coil.id ?? '').trim()
      const weight = Number(coil.weight)
      if (!id || archivedCoilIds.has(id) || !(weight > 0) || !Number.isFinite(weight)) return
      const existing = getCoil.get(id)
      const requestedListId = String(coil.listId || existing?.list_id || '')
      if (deletedCoilListIds.has(requestedListId)) return
      activeCoils.add(id)
      const assignedWagon = assignments.get(id) || null
      const listId = String(coil.listId || existing?.list_id || activeCoilListId || '')
      if (!coilListIds.has(listId)) throw new Error(`Unknown coil list ${listId}`)
      if (assignedWagon && !activeWagons.has(assignedWagon)) throw new Error(`Unknown wagon ${assignedWagon}`)
      const loadedAt = assignedWagon
        ? (existing?.wagon_num === assignedWagon
          ? existing.loaded_at || coil.loadedAt || now()
          : coil.loadedAt || now())
        : null
      coilUpsert.run(
        id,
        weight,
        nullableText(coil.rank),
        nullableText(coil.width),
        nullableText(coil.lot),
        nullableText(coil.lotBase),
        listId,
        existing?.imported_at || coil.importedAt || now(),
        loadedAt,
        assignedWagon
      )
    })
    db.prepare('SELECT id FROM coils WHERE list_id IN (SELECT id FROM coil_lists WHERE archived = 1)')
      .all()
      .forEach(({ id }) => {
        if (!archivedCoilIds.has(id)) activeCoils.add(id)
      })
    db.prepare('SELECT id FROM coils').all().forEach(({ id }) => {
      if (!activeCoils.has(id)) db.prepare('DELETE FROM coils WHERE id = ?').run(id)
    })
    if (suppliedArchivedCoils) {
      const savedArchivedCoilIds = new Set()
      archivedCoilInputs.forEach(coil => {
        const id = String(coil?.id ?? '').trim()
        if (!id || savedArchivedCoilIds.has(id)) throw new Error('Invalid archived coil')
        if (activeCoils.has(id)) return
        savedArchivedCoilIds.add(id)
        const archivedAt = String(coil.archivedAt || now())
        archivedCoilUpsert.run(id, JSON.stringify({ ...coil, id, archivedAt }), archivedAt)
      })
      db.prepare('SELECT id FROM archived_coils').all().forEach(({ id }) => {
        if (!savedArchivedCoilIds.has(id)) db.prepare('DELETE FROM archived_coils WHERE id = ?').run(id)
      })
    }
    rames.forEach((rame, position) => {
      insertRame.run(
        rame.id,
        rame.name,
        rame.archived ? 1 : 0,
        position,
        rame.createdAt,
        rame.archivedAt,
        JSON.stringify(rame.snapshot)
      )
    })
    db.prepare('SELECT id FROM rames').all().forEach(({ id }) => {
      if (!rameIds.has(id)) db.prepare('DELETE FROM rames WHERE id = ?').run(id)
    })
    setMeta.run('active_coil_list_id', activeCoilListId || '')
    setMeta.run('active_rame_id', activeRameId)
  })
  transaction()
}

importLegacyState()
ensureRames()

function purgeExpiredCoils() {
  const cutoff = new Date()
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2)
  db.prepare(`
    DELETE FROM coils
    WHERE imported_at < ?
      AND list_id NOT IN (SELECT id FROM coil_lists WHERE archived = 1)
      AND id NOT IN (SELECT coil_id FROM coil_locks)
  `).run(cutoff.toISOString())
}
purgeExpiredCoils()
const retentionTimer = setInterval(purgeExpiredCoils, 24 * 60 * 60 * 1000)
retentionTimer.unref()

const PDA_USER_IDS = Array.from({ length: 10 }, (_, index) =>
  `pda${String(index + 1).padStart(2, '0')}`
)
const USER_IDS = ['bob0', 'bob1', 'bob2', 'bob3', ...PDA_USER_IDS]
const LOGIN_USER_IDS = [...USER_IDS, 'test']
const userAccountInsert = db.prepare('INSERT OR IGNORE INTO user_accounts(username, enabled) VALUES (?, 1)')
const userAccountsEnableAll = db.prepare('UPDATE user_accounts SET enabled = 1 WHERE username = ?')
LOGIN_USER_IDS.forEach(username => userAccountInsert.run(username))
LOGIN_USER_IDS.forEach(username => userAccountsEnableAll.run(username))
const userStateSelect = db.prepare('SELECT state_json, revision FROM user_states WHERE user_id = ?')
const allUserStateSelect = db.prepare('SELECT user_id, state_json, revision FROM user_states')
const userStateUpsert = db.prepare(`
  INSERT INTO user_states(user_id, state_json, revision) VALUES (?, ?, ?)
  ON CONFLICT(user_id) DO UPDATE SET state_json = excluded.state_json, revision = excluded.revision
`)
const coilLockSelect = db.prepare('SELECT owner_id, rame_id, wagon_num, loaded_at FROM coil_locks WHERE coil_id = ?')
const insertCoilLock = db.prepare(`
  INSERT INTO coil_locks(coil_id, owner_id, rame_id, wagon_num, loaded_at) VALUES (?, ?, ?, ?, ?)
`)
const insertRameId = () => `rame-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`
const makeEmptyUserState = () => {
  const rame = {
    id: insertRameId(),
    name: 'Rame 1',
    archived: false,
    createdAt: now(),
    archivedAt: null,
    snapshot: { wagons: [], coils: [] }
  }
  return {
    wagons: [],
    rames: [rame],
    usedDessertes: [],
    activeRameId: rame.id,
    selectedRameId: rame.id,
    activeCoilListId: '',
    usedCoilListIds: []
  }
}
const makeDormantUserState = () => ({
  wagons: [],
  rames: [],
  activeRameId: '',
  selectedRameId: '',
  activeCoilListId: '',
  usedCoilListIds: []
})
const parseUserState = row => {
  const state = JSON.parse(row.state_json)
  return {
    ...state,
    ...(Array.isArray(state.wagons) ? { wagons: state.wagons.map(normalizeStoredWagon) } : {}),
    ...(Array.isArray(state.rames)
      ? {
          rames: state.rames.map(rame => ({
            ...rame,
            ...(rame.snapshot ? { snapshot: normalizeRameSnapshot(rame.snapshot) } : {})
          }))
        }
      : {})
  }
}

function initializeUserStates() {
  if (!getMeta.get('inventory_revision')) setMeta.run('inventory_revision', '1')
  const existingUsers = new Set(allUserStateSelect.all().map(row => row.user_id))
  if (!existingUsers.has('bob0')) {
    const legacy = readState()
    const rames = legacy.rames.map(rame => ({ ...rame, owner: 'bob0' }))
    const activeRame = rames.find(rame => rame.id === legacy.activeRameId)
    if (activeRame) {
      activeRame.snapshot = rameSnapshotFromState(legacy, activeRame.snapshot)
    }
    const bob0State = {
      wagons: legacy.wagons,
      rames,
      activeRameId: legacy.activeRameId || rames.find(rame => !rame.archived)?.id,
      selectedRameId: legacy.activeRameId || rames.find(rame => !rame.archived)?.id,
      activeCoilListId: legacy.activeCoilListId || '',
      usedCoilListIds: []
    }
    userStateUpsert.run('bob0', JSON.stringify(bob0State), 1)
  }
  USER_IDS.forEach(userId => {
    if (!existingUsers.has(userId) && userId !== 'bob0') {
      userStateUpsert.run(userId, JSON.stringify(makeDormantUserState()), 1)
    }
  })
  rebuildCoilLocks()
}

function ensureUserHasRame(userId) {
  const row = userStateSelect.get(userId)
  if (!row) throw new Error(`Unknown user ${userId}`)
  const state = parseUserState(row)
  if ((state.rames || []).some(rame => !rame.archived && !rame.desserteAvailable)) return
  const initial = makeEmptyUserState()
  const defaultRame = initial.rames[0]
  userStateUpsert.run(userId, JSON.stringify({
    ...state,
    wagons: [],
    rames: [...(state.rames || []), defaultRame],
    activeRameId: defaultRame.id,
    selectedRameId: defaultRame.id
  }), row.revision + 1)
}

function readAllUserStates() {
  return Object.fromEntries(allUserStateSelect.all().map(row => [
    row.user_id,
    { ...parseUserState(row), revision: row.revision }
  ]))
}

function collectCoilLocks(userStates) {
  const locks = new Map()
  Object.entries(userStates).forEach(([ownerId, state]) => {
    const rames = Array.isArray(state.rames) ? state.rames : []
    rames.forEach(rame => {
      const snapshot = rame.id === state.activeRameId
        ? { wagons: state.wagons || [], coils: rame.snapshot?.coils || [] }
        : rame.snapshot || { wagons: [], coils: [] }
      const coilDetails = new Map((snapshot.coils || []).map(coil => [String(coil.id), coil]))
      ;(snapshot.wagons || []).forEach(wagon => {
        if (wagon.selected === false) return
        ;(wagon.coils || []).forEach(coilId => {
          const id = String(coilId)
          const current = locks.get(id)
          if (current && current.ownerId !== ownerId) {
            throw new Error(`Bobine ${id} déjà chargée par ${current.ownerId}`)
          }
          const detail = coilDetails.get(id)
          locks.set(id, {
            ownerId,
            rameId: rame.id,
            wagonNum: String(wagon.num),
            loadedAt: detail?.loadedAt || now()
          })
        })
      })
    })
  })
  return locks
}

function rebuildCoilLocks() {
  const locks = collectCoilLocks(readAllUserStates())
  const update = db.transaction(() => {
    db.prepare('DELETE FROM coil_locks').run()
    locks.forEach((lock, coilId) => {
      insertCoilLock.run(coilId, lock.ownerId, lock.rameId, lock.wagonNum, lock.loadedAt)
    })
  })
  update()
}

function readStateForUser(userId) {
  ensureUserHasRame(userId)
  const shared = readState()
  const states = readAllUserStates()
  const ownState = states[userId]
  const allRames = USER_IDS.flatMap(ownerId =>
    (states[ownerId]?.rames || []).map(rame => {
      return { ...rame, owner: ownerId }
    })
  )
  const requestedRameId = userId === 'bob0'
    ? ownState.selectedRameId || ownState.activeRameId
    : ownState.activeRameId
  const activeRame = allRames.find(rame =>
    rame.id === requestedRameId && !rame.archived && !rame.desserteAvailable
  )
    || allRames.find(rame =>
      rame.owner === userId && !rame.archived && !rame.desserteAvailable
    )
    || allRames.find(rame => !rame.archived && !rame.desserteAvailable)
  const activeOwner = activeRame?.owner || userId
  const activeOwnerState = states[activeOwner] || ownState
  const activeSnapshot = activeRame?.id === activeOwnerState.activeRameId
    ? { wagons: activeOwnerState.wagons || [], coils: activeRame.snapshot?.coils || [] }
    : activeRame?.snapshot || { wagons: [], coils: [] }
  const activeWagons = activeSnapshot.wagons || []
  const activeLocks = db.prepare('SELECT coil_id, owner_id, rame_id, wagon_num, loaded_at FROM coil_locks').all()
  const lockByCoil = new Map(activeLocks.map(lock => [lock.coil_id, lock]))
  const coils = shared.coils
    .filter(coil => {
      const lock = lockByCoil.get(coil.id)
      return !lock || lock.owner_id === activeOwner
    })
    .map(coil => {
      const lock = lockByCoil.get(coil.id)
      return lock
        ? { ...coil, loadedAt: lock.loaded_at, wagonNum: lock.wagon_num, owner: lock.owner_id }
        : { ...coil, loadedAt: null, wagonNum: null, owner: null }
    })
  const rames = userId === 'bob0'
    ? allRames
    : allRames.filter(rame => rame.owner === userId)
  const availableDessertes = allRames
    .filter(rame => rame.desserteAvailable === true && !rame.archived)
    .map(rame => ({
      id: rame.id,
      name: rame.name,
      owner: rame.owner,
      createdAt: rame.createdAt,
      wagonCount: Array.isArray(rame.snapshot?.wagons) ? rame.snapshot.wagons.length : 0
    }))
  const usedDessertes = rames
    .filter(rame => (rame.desserteUsed === true || rame.desserteAvailable === false) && !rame.archived)
    .map(rame => ({
      id: rame.id,
      name: rame.name,
      owner: rame.owner,
      createdAt: rame.createdAt,
      wagonCount: Array.isArray(rame.snapshot?.wagons) ? rame.snapshot.wagons.length : 0,
      selected: rame.id === activeRame?.id
    }))
  const inventoryRevision = Number(getMeta.get('inventory_revision')?.value || 1)
  const stateRevisions = Object.fromEntries(
    USER_IDS.map(id => [id, states[id]?.revision || 1])
  )
  return {
    ...shared,
    wagons: activeWagons,
    coils,
    rames,
    availableDessertes,
    usedDessertes,
    activeRameId: activeRame?.id || '',
    activeCoilListId: ownState.activeCoilListId ?? shared.activeCoilListId,
    usedCoilListIds: (Array.isArray(ownState.usedCoilListIds) ? ownState.usedCoilListIds : [])
      .filter(id => shared.coilLists.some(list => list.id === id)),
    currentUser: userId,
    inventoryRevision,
    stateRevisions
  }
}

function createTestSessionState() {
  const state = readStateForUser('bob0')
  const rame = {
    id: `test-rame-${crypto.randomBytes(8).toString('hex')}`,
    name: 'Rame 1',
    archived: false,
    createdAt: now(),
    archivedAt: null,
    owner: 'test',
    snapshot: { wagons: [], coils: [] }
  }
  return {
    ...state,
    wagons: [],
    rames: [rame],
    activeRameId: rame.id,
    activeCoilListId: '',
    usedCoilListIds: [],
    currentUser: 'test',
    stateRevisions: { ...state.stateRevisions, test: 1 }
  }
}

function claimDesserteForTestSession(session, desserteId, expectedRevisions = {}) {
  const state = session.testState ||= createTestSessionState()
  const revision = Number(session.testRevision || 1)
  if (Number(expectedRevisions.test) !== revision) {
    const error = new Error('Vos données ont changé. Actualisez avant de réserver cette desserte.')
    error.statusCode = 409
    throw error
  }
  const states = readAllUserStates()
  const sourceOwner = USER_IDS.find(ownerId =>
    (states[ownerId]?.rames || []).some(rame =>
      rame.id === desserteId && rame.desserteAvailable === true && !rame.archived
    )
  )
  const sourceRame = sourceOwner
    ? states[sourceOwner].rames.find(rame => rame.id === desserteId)
    : null
  if (!sourceRame) {
    const error = new Error('Cette desserte n’est plus disponible.')
    error.statusCode = 409
    throw error
  }
  const snapshot = sourceRame.snapshot
  if (!snapshot || !Array.isArray(snapshot.wagons) || !Array.isArray(snapshot.coils)) {
    throw new Error('Desserte invalide : son contenu ne peut pas être transféré.')
  }

  let name = `${sourceRame.name} — test`
  let suffix = 2
  while (state.rames.some(rame =>
    rame.id !== desserteId &&
    !rame.archived &&
    rame.name.trim().toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr')
  )) {
    name = `${sourceRame.name} — test (${suffix++})`
  }
  const claimedRame = {
    ...sourceRame,
    name,
    owner: 'test',
    desserteSourceOwner: sourceOwner,
    desserteSourceName: sourceRame.name,
    desserteSourceSnapshot: sourceRame.snapshot,
    desserteAvailable: false,
    desserteUsed: true,
    snapshot: {
      ...snapshot,
      wagons: snapshot.wagons.map(wagon => ({
        ...wagon,
        selected: true,
        coils: Array.isArray(wagon.coils) ? [...wagon.coils] : []
      })),
      coils: snapshot.coils.map(coil => ({ ...coil }))
    }
  }
  const rames = state.rames.map(rame => rame.id === state.activeRameId
    ? { ...rame, snapshot: rameSnapshotFromState(state, rame.snapshot || {}) }
    : rame)
  session.testRevision = revision + 1
  session.testState = {
    ...state,
    rames: [...rames, claimedRame],
    wagons: claimedRame.snapshot.wagons,
    activeRameId: claimedRame.id,
    selectedRameId: claimedRame.id,
    availableDessertes: (state.availableDessertes || []).filter(desserte => desserte.id !== desserteId),
    usedDessertes: [
      ...(state.usedDessertes || []).map(desserte => ({ ...desserte, selected: false })),
      {
        id: claimedRame.id,
        name: claimedRame.name,
        owner: 'test',
        createdAt: claimedRame.createdAt,
        wagonCount: claimedRame.snapshot.wagons.length,
        selected: true
      }
    ],
    stateRevisions: { ...(state.stateRevisions || {}), test: session.testRevision }
  }
  return {
    stateRevisions: session.testState.stateRevisions,
    state: session.testState
  }
}

function claimDesserteForUser(desserteId, userId, expectedRevisions = {}) {
  ensureUserHasRame(userId)
  const states = readAllUserStates()
  if (Number(expectedRevisions[userId]) !== Number(states[userId]?.revision)) {
    const error = new Error('Vos données ont changé. Actualisez avant de réserver cette desserte.')
    error.statusCode = 409
    throw error
  }
  const sourceOwner = USER_IDS.find(ownerId =>
    (states[ownerId]?.rames || []).some(rame =>
      rame.id === desserteId && rame.desserteAvailable === true && !rame.archived
    )
  )
  if (!sourceOwner) {
    const error = new Error('Cette desserte n’est plus disponible.')
    error.statusCode = 409
    throw error
  }

  const sourceState = states[sourceOwner]
  const sourceRame = sourceState.rames.find(rame => rame.id === desserteId)
  const claimantState = states[userId]
  let name = `${sourceRame.name} — ${userId}`
  let suffix = 2
  while (claimantState.rames.some(rame =>
    rame.id !== desserteId &&
    !rame.archived &&
    rame.name.trim().toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr')
  )) {
    name = `${sourceRame.name} — ${userId} (${suffix++})`
  }
  const snapshot = sourceRame.snapshot
  if (!snapshot || !Array.isArray(snapshot.wagons) || !Array.isArray(snapshot.coils)) {
    throw new Error('Desserte invalide : son contenu ne peut pas être transféré.')
  }
  const claimedRame = {
    ...sourceRame,
    name,
    owner: userId,
    desserteSourceOwner: sourceOwner,
    desserteSourceName: sourceRame.name,
    desserteSourceSnapshot: sourceRame.snapshot,
    desserteAvailable: false,
    desserteUsed: true,
    snapshot: {
      ...snapshot,
      wagons: snapshot.wagons.map(wagon => ({
        ...wagon,
        selected: true,
        coils: Array.isArray(wagon.coils) ? [...wagon.coils] : []
      })),
      coils: snapshot.coils.map(coil => ({ ...coil }))
    }
  }
  const saveActiveRameSnapshot = state => {
    const activeRame = state.rames.find(rame => rame.id === state.activeRameId)
    if (!activeRame) return state.rames
    const previousSnapshot = activeRame.snapshot || { wagons: [], coils: [] }
    const snapshotState = { ...state, coils: previousSnapshot.coils || [] }
    const savedSnapshot = rameSnapshotFromState(snapshotState, previousSnapshot)
    return state.rames.map(rame => rame.id === activeRame.id
      ? { ...rame, snapshot: savedSnapshot }
      : rame
    )
  }

  const updatedStates = { ...states }
  if (sourceOwner === userId) {
    const rames = saveActiveRameSnapshot(sourceState)
      .map(rame => rame.id === desserteId ? claimedRame : rame)
    updatedStates[userId] = {
      ...sourceState,
      rames,
      wagons: claimedRame.snapshot.wagons,
      activeRameId: desserteId,
      selectedRameId: desserteId
    }
  } else {
    const sourceRames = saveActiveRameSnapshot(sourceState)
      .filter(rame => rame.id !== desserteId)
    let sourceActiveRameId = sourceState.activeRameId
    let sourceSelectedRameId = sourceState.selectedRameId
    let sourceWagons = sourceState.wagons
    if (sourceActiveRameId === desserteId || sourceSelectedRameId === desserteId) {
      let fallback = sourceRames.find(rame => !rame.archived && !rame.desserteAvailable)
      if (!fallback) {
        fallback = {
          id: insertRameId(),
          name: nextRameName(sourceRames),
          archived: false,
          createdAt: now(),
          archivedAt: null,
          owner: sourceOwner,
          snapshot: { wagons: [], coils: [] }
        }
        sourceRames.push(fallback)
      }
      if (sourceActiveRameId === desserteId) {
        sourceActiveRameId = fallback.id
        sourceWagons = fallback.snapshot.wagons || []
      }
      if (sourceSelectedRameId === desserteId) sourceSelectedRameId = fallback.id
    }
    updatedStates[sourceOwner] = {
      ...sourceState,
      rames: sourceRames,
      activeRameId: sourceActiveRameId,
      selectedRameId: sourceSelectedRameId,
      wagons: sourceWagons
    }

    const claimantRames = saveActiveRameSnapshot(claimantState)
    updatedStates[userId] = {
      ...claimantState,
      rames: [...claimantRames, claimedRame],
      wagons: claimedRame.snapshot.wagons,
      activeRameId: desserteId,
      selectedRameId: desserteId
    }
  }

  const locks = collectCoilLocks(updatedStates)
  const updatedOwners = [...new Set([sourceOwner, userId])]
  const stateRevisionsRefresher = new Map()
  const transaction = db.transaction(() => {
    updatedOwners.forEach(ownerId => {
      const state = updatedStates[ownerId]
      const revision = Number(states[ownerId].revision || 0) + 1
      const storedState = { ...state }
      delete storedState.revision
      userStateUpsert.run(ownerId, JSON.stringify(storedState), revision)
      stateRevisionsRefresher.set(ownerId, revision)
    })
    db.prepare('DELETE FROM coil_locks').run()
    locks.forEach((lock, coilId) => {
      insertCoilLock.run(coilId, lock.ownerId, lock.rameId, lock.wagonNum, lock.loadedAt)
    })
  })
  transaction()
  const stateRevisions = Object.fromEntries(USER_IDS.map(ownerId => [
    ownerId,
    stateRevisionsRefresher.get(ownerId) ?? states[ownerId]?.revision ?? 1
  ]))
  return {
    stateRevisions,
    state: readStateForUser(userId)
  }
}

function releasedDesserteFromClaim(rame, fallbackOwner) {
  const {
    desserteSourceOwner,
    desserteSourceName,
    desserteSourceSnapshot,
    ...releasedRame
  } = rame
  return {
    ...releasedRame,
    name: desserteSourceName || rame.name,
    owner: USER_IDS.includes(desserteSourceOwner) ? desserteSourceOwner : fallbackOwner,
    archived: false,
    archivedAt: null,
    desserteAvailable: true,
    desserteUsed: false,
    snapshot: desserteSourceSnapshot || rame.snapshot
  }
}

function releaseDesserteForTestSession(session, desserteId, expectedRevisions = {}) {
  const state = session.testState ||= createTestSessionState()
  const revision = Number(session.testRevision || 1)
  if (Number(expectedRevisions.test) !== revision) {
    const error = new Error('Vos données ont changé. Actualisez avant de libérer cette desserte.')
    error.statusCode = 409
    throw error
  }
  const claimedRame = state.rames.find(rame =>
    rame.id === desserteId && !rame.archived &&
    (rame.desserteUsed === true || rame.desserteAvailable === false)
  )
  if (!claimedRame) {
    const error = new Error('Cette desserte n’est plus utilisée.')
    error.statusCode = 409
    throw error
  }
  const rames = state.rames.map(rame => rame.id === state.activeRameId
    ? { ...rame, snapshot: rameSnapshotFromState(state, rame.snapshot || {}) }
    : rame).filter(rame => rame.id !== desserteId)
  let activeRameId = state.activeRameId
  let wagons = state.wagons
  if (activeRameId === desserteId) {
    const fallback = rames.find(rame => !rame.archived && !rame.desserteAvailable)
    if (!fallback) {
      const error = new Error('Impossible de libérer la dernière rame active.')
      error.statusCode = 409
      throw error
    }
    activeRameId = fallback.id
    wagons = fallback.snapshot?.wagons || []
  }
  const availableDesserte = releasedDesserteFromClaim(claimedRame, 'test')
  const availableDessertes = (state.availableDessertes || []).filter(item => item.id !== desserteId)
  availableDessertes.push({
    id: availableDesserte.id,
    name: availableDesserte.name,
    owner: availableDesserte.owner,
    createdAt: availableDesserte.createdAt,
    wagonCount: Array.isArray(availableDesserte.snapshot?.wagons)
      ? availableDesserte.snapshot.wagons.length
      : 0
  })
  session.testRevision = revision + 1
  session.testState = {
    ...state,
    rames,
    wagons,
    activeRameId,
    selectedRameId: activeRameId,
    availableDessertes,
    usedDessertes: (state.usedDessertes || []).filter(item => item.id !== desserteId),
    stateRevisions: { ...(state.stateRevisions || {}), test: session.testRevision }
  }
  return {
    stateRevisions: session.testState.stateRevisions,
    state: session.testState
  }
}

function releaseDesserteForUser(desserteId, userId, expectedRevisions = {}) {
  const states = readAllUserStates()
  const claimantState = states[userId]
  if (Number(expectedRevisions[userId]) !== Number(claimantState?.revision)) {
    const error = new Error('Vos données ont changé. Actualisez avant de libérer cette desserte.')
    error.statusCode = 409
    throw error
  }
  const claimedRame = (claimantState?.rames || []).find(rame =>
    rame.id === desserteId && !rame.archived &&
    (rame.desserteUsed === true || rame.desserteAvailable === false)
  )
  if (!claimedRame) {
    const error = new Error('Cette desserte n’est plus utilisée.')
    error.statusCode = 409
    throw error
  }
  const sourceOwner = USER_IDS.includes(claimedRame.desserteSourceOwner)
    ? claimedRame.desserteSourceOwner
    : userId
  if (sourceOwner !== userId &&
      Number(expectedRevisions[sourceOwner]) !== Number(states[sourceOwner]?.revision)) {
    const error = new Error('Les données de la desserte ont changé. Actualisez avant de la libérer.')
    error.statusCode = 409
    throw error
  }
  const sourceState = states[sourceOwner]
  if (sourceOwner !== userId && sourceState.rames.some(rame => rame.id === desserteId)) {
    const error = new Error('Cette desserte est déjà présente chez son propriétaire.')
    error.statusCode = 409
    throw error
  }

  const saveActiveRameSnapshot = state => {
    const activeRame = state.rames.find(rame => rame.id === state.activeRameId)
    if (!activeRame) return state.rames
    const previousSnapshot = activeRame.snapshot || { wagons: [], coils: [] }
    const snapshotState = { ...state, coils: previousSnapshot.coils || [] }
    const savedSnapshot = rameSnapshotFromState(snapshotState, previousSnapshot)
    return state.rames.map(rame => rame.id === activeRame.id
      ? { ...rame, snapshot: savedSnapshot }
      : rame
    )
  }
  const claimantRames = saveActiveRameSnapshot(claimantState)
    .filter(rame => rame.id !== desserteId)
  const updatedStates = { ...states }
  let activeRameId = claimantState.activeRameId
  let selectedRameId = claimantState.selectedRameId
  let wagons = claimantState.wagons
  if (activeRameId === desserteId || selectedRameId === desserteId) {
    let fallback = claimantRames.find(rame => !rame.archived && !rame.desserteAvailable)
    if (!fallback) {
      fallback = {
        id: insertRameId(),
        name: nextRameName(claimantRames),
        archived: false,
        createdAt: now(),
        archivedAt: null,
        owner: userId,
        snapshot: { wagons: [], coils: [] }
      }
      claimantRames.push(fallback)
    }
    if (activeRameId === desserteId) {
      activeRameId = fallback.id
      wagons = fallback.snapshot?.wagons || []
    }
    if (selectedRameId === desserteId) selectedRameId = fallback.id
  }
  updatedStates[userId] = {
    ...claimantState,
    rames: sourceOwner === userId
      ? [...claimantRames, releasedDesserteFromClaim(claimedRame, userId)]
      : claimantRames,
    activeRameId,
    selectedRameId,
    wagons
  }
  if (sourceOwner !== userId) {
    updatedStates[sourceOwner] = {
      ...sourceState,
      rames: [...sourceState.rames, releasedDesserteFromClaim(claimedRame, sourceOwner)]
    }
  }

  const updatedOwners = [...new Set([sourceOwner, userId])]
  const stateRevisionsRefresher = new Map()
  const transaction = db.transaction(() => {
    updatedOwners.forEach(ownerId => {
      const state = updatedStates[ownerId]
      const revision = Number(states[ownerId].revision || 0) + 1
      const storedState = { ...state }
      delete storedState.revision
      userStateUpsert.run(ownerId, JSON.stringify(storedState), revision)
      stateRevisionsRefresher.set(ownerId, revision)
    })
    const locks = collectCoilLocks(updatedStates)
    db.prepare('DELETE FROM coil_locks').run()
    locks.forEach((lock, coilId) => {
      insertCoilLock.run(coilId, lock.ownerId, lock.rameId, lock.wagonNum, lock.loadedAt)
    })
  })
  transaction()
  const stateRevisions = Object.fromEntries(USER_IDS.map(ownerId => [
    ownerId,
    stateRevisionsRefresher.get(ownerId) ?? states[ownerId]?.revision ?? 1
  ]))
  return {
    stateRevisions,
    state: readStateForUser(userId)
  }
}

function inventorySignature(state) {
  const lists = [
    ...(Array.isArray(state.coilLists) ? state.coilLists.map(list => ({ ...list, archived: false })) : []),
    ...(Array.isArray(state.archivedCoilLists) ? state.archivedCoilLists.map(list => ({ ...list, archived: true })) : [])
  ].map(list => ({
    id: String(list.id || ''),
    shipName: normalizeListText(list.shipName),
    lotSuffix: normalizeListText(list.lotSuffix),
    archived: list.archived,
    archivedAt: list.archived ? String(list.archivedAt || '') : '',
    locked: list.locked === true,
    importSources: Array.isArray(list.importSources) ? list.importSources : []
  })).sort((a, b) => a.id.localeCompare(b.id))
  const archivedWagons = (Array.isArray(state.archivedWagons) ? state.archivedWagons : [])
    .map(wagon => ({
      num: String(wagon.num || ''),
      tare: wagon.tare ?? null,
      maxLoad: wagon.maxLoad ?? null,
      archivedAt: String(wagon.archivedAt || '')
    }))
    .sort((a, b) => a.num.localeCompare(b.num))
  const archivedCoils = (Array.isArray(state.archivedCoils) ? state.archivedCoils : [])
    .map(coil => ({
      id: String(coil.id || ''),
      weight: Number(coil.weight),
      rank: nullableText(coil.rank),
      width: nullableText(coil.width),
      lot: nullableText(coil.lot),
      lotBase: nullableText(coil.lotBase),
      listId: String(coil.listId || ''),
      importedAt: String(coil.importedAt || ''),
      archivedAt: String(coil.archivedAt || '')
    }))
    .sort((a, b) => a.id.localeCompare(b.id))
  return JSON.stringify({ lists, archivedWagons, archivedCoils })
}

function updateSharedInventory(state, shared) {
  const currentCoils = new Map(shared.coils.map(coil => [coil.id, coil]))
  const submittedCoils = Array.isArray(state.coils) ? state.coils : []
  const archivedCoilInputs = Array.isArray(state.archivedCoils) ? state.archivedCoils : shared.archivedCoils
  const archivedCoilIds = new Set(archivedCoilInputs.map(coil => String(coil.id || '')))
  let changed = inventorySignature(state) !== inventorySignature(shared)
  submittedCoils.forEach(coil => {
    const id = String(coil?.id || '').trim()
    if (!id) return
    const current = currentCoils.get(id)
    const details = [
      Number(coil.weight),
      nullableText(coil.rank),
      nullableText(coil.width),
      nullableText(coil.lot),
      nullableText(coil.lotBase ?? current?.lotBase),
      String(coil.listId || current?.listId || ''),
      String(coil.importedAt || current?.importedAt || '')
    ]
    const existing = current && [
      Number(current.weight),
      nullableText(current.rank),
      nullableText(current.width),
      nullableText(current.lot),
      nullableText(current.lotBase),
      String(current.listId || ''),
      String(current.importedAt || '')
    ]
    if (!current || JSON.stringify(details) !== JSON.stringify(existing)) changed = true
  })
  const revision = Number(getMeta.get('inventory_revision')?.value || 1)
  if (!changed) return revision
  if (Number(state.inventoryRevision) !== revision) {
    const error = new Error('Le stock partagé a changé. Actualisez les données avant de réessayer.')
    error.statusCode = 409
    throw error
  }
  const submittedById = new Map(submittedCoils.map(coil => [String(coil.id), coil]))
  const mergedCoils = shared.coils.filter(coil => !archivedCoilIds.has(coil.id)).map(coil => {
    const incoming = submittedById.get(coil.id)
    return incoming
      ? { ...coil, ...incoming, loadedAt: coil.loadedAt, wagonNum: coil.wagonNum }
      : coil
  })
  const knownIds = new Set(mergedCoils.map(coil => coil.id))
  submittedCoils.forEach(coil => {
    const id = String(coil?.id || '').trim()
    if (!id || archivedCoilIds.has(id) || knownIds.has(id)) return
    mergedCoils.push({ ...coil, id, loadedAt: null, wagonNum: null })
    knownIds.add(id)
  })
  saveState({
    ...shared,
    coils: mergedCoils,
    coilLists: Array.isArray(state.coilLists) ? state.coilLists : shared.coilLists,
    archivedCoilLists: Array.isArray(state.archivedCoilLists) ? state.archivedCoilLists : shared.archivedCoilLists,
    archivedWagons: Array.isArray(state.archivedWagons) ? state.archivedWagons : shared.archivedWagons,
    archivedCoils: archivedCoilInputs,
    activeCoilListId: shared.activeCoilListId
  })
  const nextRevision = revision + 1
  setMeta.run('inventory_revision', String(nextRevision))
  return nextRevision
}

function saveStateForUser(state, userId) {
  if (!state || !Array.isArray(state.wagons) || !Array.isArray(state.coils) || !Array.isArray(state.rames)) {
    throw new Error('Invalid state payload')
  }
  const currentStates = readAllUserStates()
  const submittedRevisions = state.stateRevisions || {}
  const checkedUsers = userId === 'bob0' ? USER_IDS : [userId]
  checkedUsers.forEach(id => {
    if (Number(submittedRevisions[id]) !== currentStates[id]?.revision) {
      const error = new Error(`Les données de ${id} ont changé. Actualisez avant de réessayer.`)
      error.statusCode = 409
      throw error
    }
  })
  const ownerByRame = new Map()
  USER_IDS.forEach(ownerId => {
    (currentStates[ownerId]?.rames || []).forEach(rame => ownerByRame.set(rame.id, ownerId))
  })
  const incomingRames = state.rames.map(rame => {
    const id = String(rame?.id || '').trim()
    const name = String(rame?.name || '').trim()
    const ownerId = ownerByRame.get(id) || userId
    if (!id || !name || !rame.snapshot || !Array.isArray(rame.snapshot.wagons) || !Array.isArray(rame.snapshot.coils)) {
      throw new Error('Invalid rame')
    }
    if (userId !== 'bob0' && ownerId !== userId) {
      const error = new Error('Accès interdit à cette rame')
      error.statusCode = 403
      throw error
    }
    return {
      ...rame,
      id,
      name,
      owner: ownerId,
      snapshot: normalizeRameSnapshot(rame.snapshot)
    }
  })
  if (new Set(incomingRames.map(rame => rame.id)).size !== incomingRames.length) {
    throw new Error('Duplicate rame id')
  }
  const targetRame = incomingRames.find(rame => rame.id === String(state.activeRameId || '') && !rame.archived)
  if (!targetRame) throw new Error('At least one active rame is required')
  if (targetRame.desserteAvailable) {
    const error = new Error('Réservez cette desserte avant de l’utiliser.')
    error.statusCode = 409
    throw error
  }
  const targetOwner = targetRame.owner
  if (userId !== 'bob0' && targetOwner !== userId) {
    const error = new Error('Accès interdit à cette rame')
    error.statusCode = 403
    throw error
  }
  const savedOwnerState = currentStates[targetOwner]
  const savedRame = savedOwnerState?.rames?.find(rame => rame.id === targetRame.id)
  const savedWagons = targetRame.id === savedOwnerState?.activeRameId
    ? savedOwnerState.wagons || []
    : savedRame?.snapshot?.wagons || []
  const savedWagonsByNumber = new Map(savedWagons.map(wagon => [String(wagon.num), wagon]))
  const shared = readState()
  const currentCoilListsById = new Map(
    [...shared.coilLists, ...shared.archivedCoilLists].map(list => [list.id, list])
  )
  const lockedCoilListIds = new Set(
    [...shared.coilLists, ...shared.archivedCoilLists]
      .filter(list => list.locked === true)
      .map(list => list.id)
  )
  const sharedCoilsById = new Map(shared.coils.map(coil => [coil.id, coil]))
  state.coils.forEach(coil => {
    const id = String(coil?.id || '').trim()
    const existing = sharedCoilsById.get(id)
    const listId = String(coil?.listId || existing?.listId || state.activeCoilListId || '')
    if (lockedCoilListIds.has(listId) && (!existing || existing.listId !== listId)) {
      throw new Error('Cette liste est verrouillée. Déverrouillez-la avant d’ajouter des bobines.')
    }
  })
  const submittedCoilLists = [
    ...(Array.isArray(state.coilLists) ? state.coilLists : shared.coilLists),
    ...(Array.isArray(state.archivedCoilLists) ? state.archivedCoilLists : shared.archivedCoilLists)
  ]
  const submittedCoilListsById = new Map(submittedCoilLists.map(list => [String(list.id), list]))
  lockedCoilListIds.forEach(id => {
    const current = currentCoilListsById.get(id)
    const submitted = submittedCoilListsById.get(id)
    if (submitted && JSON.stringify(submitted.importSources || []) !== JSON.stringify(current?.importSources || [])) {
      throw new Error('Cette liste est verrouillée. Déverrouillez-la avant d’ajouter des sources.')
    }
  })
  const preserveCoilListLocks = lists => lists.map(list => {
    const id = String(list?.id || '')
    const current = currentCoilListsById.get(id)
    const locked = userId === 'bob0' && typeof list?.locked === 'boolean'
      ? list.locked
      : current?.locked === true
    return { ...list, locked }
  })
  const inventoryState = {
    ...state,
    coilLists: preserveCoilListLocks(
      Array.isArray(state.coilLists) ? state.coilLists : shared.coilLists
    ),
    archivedCoilLists: preserveCoilListLocks(
      Array.isArray(state.archivedCoilLists) ? state.archivedCoilLists : shared.archivedCoilLists
    )
  }
  const requestedUsedCoilListIds = Array.isArray(state.usedCoilListIds)
    ? state.usedCoilListIds.map(id => String(id || '').trim())
    : state.activeCoilListId ? [String(state.activeCoilListId)] : []
  const availableUsedCoilListIds = new Set(
    (Array.isArray(state.coilLists) ? state.coilLists : shared.coilLists)
      .map(list => String(list?.id || '').trim())
  )
  if (
    new Set(requestedUsedCoilListIds).size !== requestedUsedCoilListIds.length ||
    requestedUsedCoilListIds.some(id => !id || !availableUsedCoilListIds.has(id))
  ) {
    throw new Error('Invalid used coil lists')
  }
  const availableListIds = new Set([
    ...(state.coilLists || []).map(list => String(list.id || '')),
    ...(state.archivedCoilLists || []).map(list => String(list.id || '')),
    ...shared.coilLists.map(list => String(list.id || '')),
    ...shared.archivedCoilLists.map(list => String(list.id || ''))
  ])
  const submittedCoilsById = new Map()
  state.coils.forEach(coil => {
    const id = String(coil?.id || '').trim()
    const weight = Number(coil?.weight)
    if (!id || submittedCoilsById.has(id) || !(weight > 0) || !Number.isFinite(weight)) {
      throw new Error('Invalid coil')
    }
    const existing = shared.coils.find(item => item.id === id)
    const listId = String(coil.listId || existing?.listId || state.activeCoilListId || '')
    if (!existing && (!listId || !availableListIds.has(listId))) {
      throw new Error(`Unknown coil list ${listId}`)
    }
    submittedCoilsById.set(id, coil)
  })
  const seenWagonNumbers = new Set()
  const assignedCoils = new Set()
  state.wagons = state.wagons.map(wagon => {
    const num = String(wagon?.num || '').trim()
    if (!num || seenWagonNumbers.has(num)) throw new Error('Wagon number is required and must be unique')
    seenWagonNumbers.add(num)
    const tare = normalizeTareTonnes(wagon.tare)
    const hasTare = wagon.tare != null && String(wagon.tare).trim() !== ''
    const savedWagon = savedWagonsByNumber.get(num)
    if (wagon.selected === true && !isLoadableWagon(num) && savedWagon?.selected !== true) {
      const error = new Error(LOADABLE_WAGON_ERROR)
      error.statusCode = 400
      throw error
    }
    const unchangedLegacyTare = hasTare &&
      !Number.isFinite(tare) &&
      savedWagon?.tare != null &&
      String(savedWagon.tare).trim() === String(wagon.tare).trim()
    if (hasTare && !Number.isFinite(tare) && !unchangedLegacyTare) {
      throw new Error('La tare du wagon doit être comprise entre 16 et 24 tonnes, ou entre 16 000 et 24 000 kg.')
    }
    const maxLoad = normalizeMaxLoadTonnes(wagon.maxLoad ?? DEFAULT_WAGON_MAX_LOAD)
    if (!Number.isFinite(maxLoad) || maxLoad <= 15) {
      throw new Error('La charge utile du wagon doit être supérieure à 15 t et ne peut pas dépasser 80 t.')
    }
    if (!Array.isArray(wagon.coils)) throw new Error(`Invalid coil assignments for wagon ${num}`)
    const coils = wagon.coils.map(value => String(value || '').trim())
    if (coils.some(id => !id) || (wagon.selected === false && coils.length)) {
      throw new Error(`Invalid coil assignments for wagon ${num}`)
    }
    coils.forEach(id => {
      if (assignedCoils.has(id)) throw new Error(`Bobine ${id} affectée à plusieurs wagons`)
      if (!getCoil.get(id) && !submittedCoilsById.has(id)) throw new Error(`Unknown coil ${id}`)
      assignedCoils.add(id)
    })
    return {
      ...wagon,
      num,
      tare: hasTare ? (Number.isFinite(tare) ? tare : Number(wagon.tare)) : null,
      maxLoad,
      selected: wagon.selected === true,
      coils
    }
  })
  const updatedStates = Object.fromEntries(USER_IDS.map(id => [
    id,
    { ...currentStates[id], rames: (currentStates[id]?.rames || []).map(rame => ({ ...rame, owner: id })) }
  ]))
  if (userId === 'bob0') {
    USER_IDS.forEach(id => {
      updatedStates[id].rames = incomingRames.filter(rame => rame.owner === id)
    })
  } else {
    updatedStates[userId].rames = incomingRames
  }
  const snapshot = rameSnapshotFromState(state, targetRame.snapshot)
  for (const id of USER_IDS) {
    const ownerState = updatedStates[id]
    if (!ownerState.rames.length && !(currentStates[id]?.rames || []).length) continue
    if (!ownerState.rames.some(rame => !rame.archived)) {
      const error = new Error(`Chaque utilisateur doit conserver au moins une rame active (${id}).`)
      error.statusCode = 409
      throw error
    }
    const activeForOwner = ownerState.rames.find(rame => rame.id === ownerState.activeRameId && !rame.archived)
    if (!activeForOwner) {
      const fallback = ownerState.rames.find(rame => !rame.archived)
      ownerState.activeRameId = fallback.id
      ownerState.wagons = fallback.snapshot?.wagons || []
    }
  }
  const targetOwnerState = updatedStates[targetOwner]
  const rameIndex = targetOwnerState.rames.findIndex(rame => rame.id === targetRame.id)
  targetOwnerState.rames[rameIndex] = { ...targetRame, snapshot, owner: targetOwner }
  updatedStates[userId].activeCoilListId = String(state.activeCoilListId || '')
  updatedStates[userId].usedCoilListIds = requestedUsedCoilListIds
  if (userId === 'bob0') {
    updatedStates.bob0.selectedRameId = targetRame.id
  }
  if (targetOwnerState.activeRameId === targetRame.id) {
    targetOwnerState.wagons = state.wagons
  }
  if (userId !== 'bob0') {
    targetOwnerState.activeRameId = targetRame.id
    targetOwnerState.wagons = state.wagons
  }
  const activeAssignments = new Set(state.wagons.flatMap(wagon =>
    wagon.selected === false ? [] : wagon.coils || []
  ).map(String))
  const submittedCoilIds = new Set(submittedCoilsById.keys())
  activeAssignments.forEach(id => {
    if (!getCoil.get(id) && !submittedCoilIds.has(id)) throw new Error(`Unknown coil ${id}`)
    const existing = coilLockSelect.get(id)
    if (existing && existing.owner_id !== targetOwner) {
      const error = new Error(`Bobine ${id} déjà chargée par ${existing.owner_id}.`)
      error.statusCode = 409
      throw error
    }
  })
  const nextLocks = collectCoilLocks(updatedStates)
  nextLocks.forEach((lock, coilId) => {
    if (!getCoil.get(coilId) && !submittedCoilIds.has(coilId) && !coilLockSelect.get(coilId)) {
      throw new Error(`Unknown coil ${coilId}`)
    }
  })
  const transaction = db.transaction(() => {
    const inventoryRevision = updateSharedInventory(inventoryState, shared)
    nextLocks.forEach((lock, coilId) => {
      const existing = coilLockSelect.get(coilId)
      if (existing && existing.owner_id !== lock.ownerId) {
        const error = new Error(`Bobine ${coilId} déjà chargée par ${existing.owner_id}.`)
        error.statusCode = 409
        throw error
      }
    })
    db.prepare('DELETE FROM coil_locks').run()
    nextLocks.forEach((lock, coilId) => {
      insertCoilLock.run(coilId, lock.ownerId, lock.rameId, lock.wagonNum, lock.loadedAt)
    })
    USER_IDS.forEach(id => {
      const oldState = currentStates[id]
      const nextState = { ...updatedStates[id] }
      delete nextState.revision
      const oldJson = JSON.stringify(Object.fromEntries(
        Object.entries(oldState).filter(([key]) => key !== 'revision')
      ))
      const nextJson = JSON.stringify(nextState)
      if (oldJson !== nextJson) {
        userStateUpsert.run(id, nextJson, oldState.revision + 1)
      }
    })
    return inventoryRevision
  })
  const inventoryRevision = transaction()
  return {
    inventoryRevision,
    stateRevisions: Object.fromEntries(USER_IDS.map(id => [
      id,
      userStateSelect.get(id).revision
    ]))
  }
}

initializeUserStates()

function deleteWinwinListsOnLogin() {
  const listIds = db.prepare(
    "SELECT id FROM coil_lists WHERE UPPER(TRIM(ship_name)) = 'WINWIN'"
  ).all().map(row => row.id)
  if (!listIds.length) return 0
  const listIdSet = new Set(listIds)
  const listPlaceholders = listIds.map(() => '?').join(', ')
  const activeCoilIds = db.prepare(
    `SELECT id FROM coils WHERE list_id IN (${listPlaceholders})`
  ).all(...listIds).map(row => row.id)
  const archivedCoilIds = selectArchivedCoils.all()
    .map(row => JSON.parse(row.coil_json))
    .filter(coil => listIdSet.has(String(coil.listId || '')))
    .map(coil => String(coil.id))
  const deletedCoilIds = new Set([...activeCoilIds, ...archivedCoilIds])
  const archivedCoilPlaceholders = archivedCoilIds.map(() => '?').join(', ')
  const cleanWagons = wagons => wagons.map(wagon => ({
    ...wagon,
    coils: (wagon.coils || []).filter(id => !deletedCoilIds.has(String(id)))
  }))
  const cleanSnapshot = snapshot => snapshot && ({
    ...snapshot,
    wagons: cleanWagons(snapshot.wagons || []),
    coils: (snapshot.coils || []).filter(coil => !deletedCoilIds.has(String(coil.id)))
  })
  const remove = db.transaction(() => {
    const tombstone = db.prepare(
      "INSERT OR IGNORE INTO permanently_deleted_history(kind, id) VALUES ('coil-list', ?)"
    )
    listIds.forEach(id => tombstone.run(id))
    db.prepare(`DELETE FROM coils WHERE list_id IN (${listPlaceholders})`).run(...listIds)
    if (archivedCoilIds.length) {
      db.prepare(`DELETE FROM archived_coils WHERE id IN (${archivedCoilPlaceholders})`)
        .run(...archivedCoilIds)
    }
    db.prepare(`DELETE FROM coil_lists WHERE id IN (${listPlaceholders})`).run(...listIds)

    USER_IDS.forEach(userId => {
      const row = userStateSelect.get(userId)
      if (!row) return
      const state = parseUserState(row)
      const previousState = JSON.stringify(state)
      if (listIdSet.has(String(state.activeCoilListId || ''))) state.activeCoilListId = ''
      state.usedCoilListIds = (state.usedCoilListIds || []).filter(id => !listIdSet.has(String(id)))
      state.wagons = cleanWagons(state.wagons || [])
      state.rames = (state.rames || []).map(rame => ({
        ...rame,
        snapshot: cleanSnapshot(rame.snapshot)
      }))
      if (JSON.stringify(state) !== previousState) {
        userStateUpsert.run(userId, JSON.stringify(state), row.revision + 1)
      }
    })

    db.prepare('SELECT id, snapshot_json FROM rames').all().forEach(rame => {
      const snapshot = cleanSnapshot(parseRameSnapshot(rame.snapshot_json))
      const snapshotJson = JSON.stringify(snapshot)
      if (snapshotJson !== rame.snapshot_json) {
        db.prepare('UPDATE rames SET snapshot_json = ? WHERE id = ?').run(snapshotJson, rame.id)
      }
    })

    const activeListId = getMeta.get('active_coil_list_id')?.value
    if (listIdSet.has(String(activeListId || ''))) {
      setMeta.run('active_coil_list_id', selectCoilLists.get()?.id || '')
    }
    setMeta.run('inventory_revision', String(Number(getMeta.get('inventory_revision')?.value || 1) + 1))
  })
  remove()
  rebuildCoilLocks()
  return listIds.length
}

function permanentlyDeleteHistory({ rames, coilLists, wagons = [], coils = [] }) {
  const remove = db.transaction(() => {
    if (rames.length) {
      const requestedIds = new Set(rames)
      const archivedIds = [...new Set(Object.values(readAllUserStates())
        .flatMap(state => state.rames || [])
        .filter(rame => rame.archived && requestedIds.has(rame.id))
        .map(rame => rame.id))]
      const tombstone = db.prepare('INSERT OR IGNORE INTO permanently_deleted_history(kind, id) VALUES (?, ?)')
      archivedIds.forEach(id => tombstone.run('rame', id))
      if (archivedIds.length) {
        const deletedIds = new Set(archivedIds)
        USER_IDS.forEach(userId => {
          const row = userStateSelect.get(userId)
          if (!row) return
          const state = parseUserState(row)
          const oldLength = state.rames.length
          state.rames = state.rames.filter(rame => !deletedIds.has(rame.id))
          if (!state.rames.some(rame => rame.id === state.activeRameId && !rame.archived)) {
            const fallback = state.rames.find(rame => !rame.archived)
            if (fallback) {
              state.activeRameId = fallback.id
              state.wagons = fallback.snapshot?.wagons || []
            }
          }
          if (deletedIds.has(state.selectedRameId)) state.selectedRameId = state.activeRameId
          if (state.rames.length !== oldLength) {
            userStateUpsert.run(userId, JSON.stringify(state), row.revision + 1)
          }
        })
        db.prepare(`DELETE FROM rames WHERE archived = 1 AND id IN (${archivedIds.map(() => '?').join(', ')})`)
          .run(...archivedIds)
      }
    }
    if (coilLists.length) {
      const placeholders = coilLists.map(() => '?').join(', ')
      const archivedIds = db.prepare(
        `SELECT id FROM coil_lists WHERE archived = 1 AND id IN (${placeholders})`
      ).all(...coilLists).map(row => row.id)
      const tombstone = db.prepare('INSERT OR IGNORE INTO permanently_deleted_history(kind, id) VALUES (?, ?)')
      archivedIds.forEach(id => tombstone.run('coil-list', id))
      if (archivedIds.length) {
        const archivedPlaceholders = archivedIds.map(() => '?').join(', ')
        db.prepare(`DELETE FROM coils WHERE list_id IN (${archivedPlaceholders})`).run(...archivedIds)
        db.prepare(`DELETE FROM coil_lists WHERE archived = 1 AND id IN (${archivedPlaceholders})`).run(...archivedIds)
        const revision = Number(getMeta.get('inventory_revision')?.value || 1) + 1
        setMeta.run('inventory_revision', String(revision))
      }
    }
    if (wagons.length) {
      const placeholders = wagons.map(() => '?').join(', ')
      const result = db.prepare(`DELETE FROM archived_wagons WHERE num IN (${placeholders})`).run(...wagons)
      if (result.changes) {
        const revision = Number(getMeta.get('inventory_revision')?.value || 1) + 1
        setMeta.run('inventory_revision', String(revision))
      }
    }
    if (coils.length) {
      const placeholders = coils.map(() => '?').join(', ')
      const result = db.prepare(`DELETE FROM archived_coils WHERE id IN (${placeholders})`).run(...coils)
      if (result.changes) {
        const revision = Number(getMeta.get('inventory_revision')?.value || 1) + 1
        setMeta.run('inventory_revision', String(revision))
      }
    }
  })
  remove()
  rebuildCoilLocks()
}

const sessions = new Map()
const failedLogins = new Map()
const SESSION_COOKIE = 'contrisson_session'
const SESSION_IDLE_TIMEOUT_MS = 5 * 60 * 1000
const hashSessionToken = token => crypto.createHash('sha256').update(token).digest('hex')
const activeSessionSelect = db.prepare(
  'SELECT username, expires_at FROM active_sessions WHERE token_hash = ?'
)
const activeSessionInsert = db.prepare(
  'INSERT OR IGNORE INTO active_sessions(username, token_hash, expires_at) VALUES (?, ?, ?)'
)
const expiredActiveSessionsDelete = db.prepare('DELETE FROM active_sessions WHERE expires_at <= ?')
const activeSessionDelete = db.prepare(
  'DELETE FROM active_sessions WHERE username = ? AND token_hash = ?'
)
const activeSessionRefresh = db.prepare(
  'UPDATE active_sessions SET expires_at = ? WHERE username = ? AND token_hash = ?'
)
const activeSessionDeleteByUsername = db.prepare(
  'DELETE FROM active_sessions WHERE username = ?'
)
const activeSessionUsersSelect = db.prepare(
  'SELECT DISTINCT username FROM active_sessions WHERE expires_at > ?'
)
function getAdminUserList() {
  const now = Date.now()
  expiredActiveSessionsDelete.run(now)
  const connectedUsers = new Set(activeSessionUsersSelect.all(now).map(row => row.username))
  return LOGIN_USER_IDS.map(username => ({
    username,
    connected: connectedUsers.has(username),
    isAdmin: username === 'bob0'
  }))
}
function disconnectUser(username) {
  activeSessionDeleteByUsername.run(username)
  clearUserSessions(username)
}
function clearUserSessions(username) {
  for (const [token, session] of sessions) {
    if (session.username !== username) continue
    session.testState = null
    sessions.delete(token)
  }
}
const claimActiveSession = db.transaction((username, tokenHash, expiresAt) => {
  expiredActiveSessionsDelete.run(Date.now())
  activeSessionDeleteByUsername.run(username)
  return activeSessionInsert.run(username, tokenHash, expiresAt).changes === 1
})
const LOGIN_WINDOW_MS = 10 * 60 * 1000
const LOGIN_MAX_ATTEMPTS = 5
const passwordDigest = (username, password) =>
  crypto.scryptSync(password, `contrisson:${username}`, 64)
const passwordHashFile = path.join(DATA_DIR, 'password-hashes.json')
const configuredPasswordHashes = fs.existsSync(passwordHashFile)
  ? JSON.parse(fs.readFileSync(passwordHashFile, 'utf8'))
  : {}
if (!configuredPasswordHashes || Array.isArray(configuredPasswordHashes) || typeof configuredPasswordHashes !== 'object') {
  throw new Error('Invalid password hash configuration')
}
const safePasswords = new Map(USER_IDS
  .filter(username => !PDA_USER_IDS.includes(username))
  .map(username => {
    const configuredHash = configuredPasswordHashes[username]
    if (configuredHash == null) return [username, passwordDigest(username, username)]
    if (typeof configuredHash !== 'string' || !/^[a-f0-9]{128}$/i.test(configuredHash)) {
      throw new Error(`Invalid password hash for ${username}`)
    }
    return [username, Buffer.from(configuredHash, 'hex')]
  }))
PDA_USER_IDS.forEach(username => safePasswords.set(username, passwordDigest(username, 'pda')))
safePasswords.set('test', passwordDigest('test', 'bob'))

function requestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', chunk => {
      size += chunk.length
      if (size > maxBytes) tooLarge = true
      else chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) {
        const error = new Error('Request body too large')
        error.statusCode = 413
        reject(error)
        return
      }
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', reject)
  })
}

function getSessionUser(req) {
  const cookies = String(req.headers.cookie || '').split(';')
  const cookie = cookies.map(item => item.trim()).find(item => item.startsWith(`${SESSION_COOKIE}=`))
  const token = cookie?.slice(SESSION_COOKIE.length + 1)
  if (!token) return null
  const tokenHash = hashSessionToken(token)
  const storedSession = activeSessionSelect.get(tokenHash)
  if (!storedSession) {
    sessions.delete(token)
    return null
  }
  if (storedSession.expires_at <= Date.now()) {
    activeSessionDelete.run(storedSession.username, tokenHash)
    sessions.delete(token)
    return null
  }
  const session = sessions.get(token) || { username: storedSession.username }
  session.username = storedSession.username
  session.expiresAt = storedSession.expires_at
  sessions.set(token, session)
  return { username: session.username, token, session }
}

function sendJson(res, statusCode, value) {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  const requestPath = url.pathname.replace(/^\/contrisson(?=\/|$)/, '') || '/'
  if (requestPath === '/api/login' && req.method === 'POST') {
    requestBody(req, 4096).then(body => {
      const payload = JSON.parse(body)
      const username = String(payload?.username || '').trim().toLowerCase()
      const password = String(payload?.password || '')
      const forwardedAddresses = String(req.headers['x-forwarded-for'] || '')
        .split(',').map(value => value.trim()).filter(Boolean)
      const address = String(req.headers['x-real-ip'] || forwardedAddresses.at(-1) || req.socket.remoteAddress || '')
      const attempts = failedLogins.get(address)
      if (attempts && attempts.expiresAt <= Date.now()) failedLogins.delete(address)
      const currentAttempts = failedLogins.get(address)
      if (currentAttempts?.count >= LOGIN_MAX_ATTEMPTS) {
        return sendJson(res, 429, { error: 'Trop de tentatives. Réessayez dans quelques minutes.' })
      }
      const expected = safePasswords.get(username)
      const actual = expected && passwordDigest(username, password)
      const authenticated = Boolean(expected && actual && crypto.timingSafeEqual(expected, actual))
      if (!authenticated) {
        const next = currentAttempts && currentAttempts.expiresAt > Date.now()
          ? { ...currentAttempts, count: currentAttempts.count + 1 }
          : { count: 1, expiresAt: Date.now() + LOGIN_WINDOW_MS }
        failedLogins.set(address, next)
        return sendJson(res, 401, { error: 'Identifiant ou mot de passe incorrect.' })
      }
      failedLogins.delete(address)
      const token = crypto.randomBytes(32).toString('base64url')
      const tokenHash = hashSessionToken(token)
      const expiresAt = Date.now() + SESSION_IDLE_TIMEOUT_MS
      if (!claimActiveSession(username, tokenHash, expiresAt)) {
        return sendJson(res, 409, { error: 'Ce compte est déjà connecté sur un autre appareil.' })
      }
      clearUserSessions(username)
      if (username !== 'test' && !PDA_USER_IDS.includes(username)) {
        try {
          deleteWinwinListsOnLogin()
        } catch (error) {
          activeSessionDelete.run(username, tokenHash)
          console.error('Échec de suppression des listes WINWIN à la connexion :', error)
          return sendJson(res, 500, { error: 'Impossible d’actualiser les listes WINWIN avant la connexion.' })
        }
      }
      sessions.set(token, {
        username,
        expiresAt,
        ...(username === 'test' ? { testState: null, testRevision: 1 } : {})
      })
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/contrisson; HttpOnly; Secure; SameSite=Strict`)
      return sendJson(res, 200, { username })
    }).catch(error => {
      sendJson(res, error.statusCode || 400, {
        error: error.statusCode === 413 ? error.message : 'Requête de connexion invalide.'
      })
    })
    return
  }
  if (requestPath === '/api/me' && req.method === 'GET') {
    const user = getSessionUser(req)
    if (!user) return sendJson(res, 200, { username: null, isAdmin: false })
    return sendJson(res, 200, { username: user.username, isAdmin: user.username === 'bob0' })
  }
  if (requestPath === '/api/activity' && req.method === 'POST') {
    const user = getSessionUser(req)
    if (!user) return sendJson(res, 401, { error: 'Session expirée. Reconnectez-vous.' })
    const expiresAt = Date.now() + SESSION_IDLE_TIMEOUT_MS
    const refreshed = activeSessionRefresh.run(
      expiresAt,
      user.username,
      hashSessionToken(user.token)
    )
    if (!refreshed.changes) {
      sessions.delete(user.token)
      return sendJson(res, 401, { error: 'Session expirée. Reconnectez-vous.' })
    }
    user.session.expiresAt = expiresAt
    res.statusCode = 204
    return res.end()
  }
  if (requestPath === '/api/logout' && req.method === 'POST') {
    const user = getSessionUser(req)
    if (user) {
      user.session.testState = null
      sessions.delete(user.token)
      activeSessionDelete.run(user.username, hashSessionToken(user.token))
    }
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/contrisson; HttpOnly; Secure; SameSite=Strict; Max-Age=0`)
    res.statusCode = 204
    return res.end()
  }
  const user = requestPath.startsWith('/api/') ? getSessionUser(req) : null
  if (
    requestPath.startsWith('/api/') &&
    !['/api/login', '/api/me', '/api/logout'].includes(requestPath) &&
    !user
  ) {
    return sendJson(res, 401, { error: 'Authentification requise.' })
  }
  if (requestPath === '/api/admin/users' && req.method === 'GET') {
    if (user.username !== 'bob0') return sendJson(res, 403, { error: 'Accès réservé à bob0.' })
    return sendJson(res, 200, { users: getAdminUserList() })
  }
  const adminUserDisconnectMatch = requestPath.match(/^\/api\/admin\/users\/([^/]+)\/disconnect$/)
  if (adminUserDisconnectMatch && req.method === 'POST') {
    if (user.username !== 'bob0') return sendJson(res, 403, { error: 'Accès réservé à bob0.' })
    let username
    try {
      username = decodeURIComponent(adminUserDisconnectMatch[1])
    } catch {
      return sendJson(res, 400, { error: 'Identifiant utilisateur invalide.' })
    }
    if (!LOGIN_USER_IDS.includes(username)) {
      return sendJson(res, 404, { error: 'Compte utilisateur introuvable.' })
    }
    if (username === 'bob0') {
      return sendJson(res, 409, { error: 'Vous ne pouvez pas déconnecter le compte bob0.' })
    }
    try {
      disconnectUser(username)
      return sendJson(res, 200, { users: getAdminUserList() })
    } catch (error) {
      console.error('Échec de déconnexion du compte utilisateur :', error)
      return sendJson(res, 500, { error: 'Impossible de déconnecter ce compte utilisateur.' })
    }
  }
  if (requestPath === '/api/history' && req.method === 'DELETE') {
    if (user.username !== 'bob0') return sendJson(res, 403, { error: 'Accès réservé à bob0.' })
    requestBody(req, 1e6).then(body => {
      try {
        const payload = JSON.parse(body)
        const validIds = ids => Array.isArray(ids) &&
          ids.every(id => typeof id === 'string' && id.trim()) &&
          new Set(ids).size === ids.length &&
          ids.length <= 1000
        if (
          !payload ||
          !validIds(payload.rames) ||
          !validIds(payload.coilLists) ||
          (payload.wagons != null && !validIds(payload.wagons)) ||
          (payload.coils != null && !validIds(payload.coils))
        ) {
          throw new Error('Invalid history selection')
        }
        permanentlyDeleteHistory(payload)
        res.statusCode = 204
        res.end()
      } catch (error) {
        sendJson(res, error.statusCode || 400, { error: error.message })
      }
    }).catch(error => sendJson(res, error.statusCode || 400, { error: error.message }))
    return
  }
  if (requestPath === '/api/state') {
    if (req.method === 'GET') {
      if (user.username === 'test') {
        user.session.testState ||= createTestSessionState()
        user.session.testState.stateRevisions = {
          ...user.session.testState.stateRevisions,
          test: user.session.testRevision
        }
        return sendJson(res, 200, user.session.testState)
      }
      return sendJson(res, 200, readStateForUser(user.username))
    }
    if (req.method === 'PUT') {
      requestBody(req, 20e6).then(body => {
        try {
          const state = JSON.parse(body)
          if (user.username === 'test') {
            if (!state || !Array.isArray(state.wagons) || !Array.isArray(state.coils) || !Array.isArray(state.rames)) {
              throw new Error('Invalid state payload')
            }
            user.session.testRevision += 1
            user.session.testState = {
              ...state,
              currentUser: 'test',
              stateRevisions: { ...(state.stateRevisions || {}), test: user.session.testRevision }
            }
            res.setHeader('X-State-Revisions', JSON.stringify(user.session.testState.stateRevisions))
            res.setHeader('X-Inventory-Revision', String(state.inventoryRevision || 1))
          } else {
            const result = saveStateForUser(state, user.username)
            res.setHeader('X-State-Revisions', JSON.stringify(result.stateRevisions))
            res.setHeader('X-Inventory-Revision', String(result.inventoryRevision))
          }
          res.statusCode = 204
        } catch (error) {
          sendJson(res, error.statusCode || 400, { error: error.message })
          return
        }
        res.end()
      }).catch(error => sendJson(res, error.statusCode || 400, { error: error.message }))
      return
    }
  }
  const desserteClaimMatch = requestPath.match(/^\/api\/dessertes\/([^/]+)\/claim$/)
  if (desserteClaimMatch && req.method === 'POST') {
    requestBody(req, 1e6).then(body => {
      try {
        const payload = JSON.parse(body)
        const desserteId = decodeURIComponent(desserteClaimMatch[1])
        const result = user.username === 'test'
          ? claimDesserteForTestSession(user.session, desserteId, payload.stateRevisions)
          : claimDesserteForUser(desserteId, user.username, payload.stateRevisions)
        return sendJson(res, 200, result)
      } catch (error) {
        return sendJson(res, error.statusCode || 400, { error: error.message })
      }
    }).catch(error => sendJson(res, error.statusCode || 400, { error: error.message }))
    return
  }
  const desserteReleaseMatch = requestPath.match(/^\/api\/dessertes\/([^/]+)\/release$/)
  if (desserteReleaseMatch && req.method === 'POST') {
    requestBody(req, 1e6).then(body => {
      try {
        const payload = JSON.parse(body)
        const desserteId = decodeURIComponent(desserteReleaseMatch[1])
        const result = user.username === 'test'
          ? releaseDesserteForTestSession(user.session, desserteId, payload.stateRevisions)
          : releaseDesserteForUser(desserteId, user.username, payload.stateRevisions)
        return sendJson(res, 200, result)
      } catch (error) {
        return sendJson(res, error.statusCode || 400, { error: error.message })
      }
    }).catch(error => sendJson(res, error.statusCode || 400, { error: error.message }))
    return
  }
  if (requestPath === '/api/imports' && req.method === 'POST') {
    const originalName = path.basename(url.searchParams.get('name') || 'bobines.xlsx')
    const extension = path.extname(originalName).toLowerCase()
    if (!['.xlsx', '.xls'].includes(extension)) {
      res.statusCode = 400
      return res.end('Only Excel files can be archived')
    }
    const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_')
    const storedName = `${Date.now()}-${safeName}`
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size <= 100e6) chunks.push(chunk)
    })
    req.on('end', () => {
      if (size > 100e6) {
        res.statusCode = 413
        return res.end('Excel file exceeds 100 MB')
      }
      try {
        if (user.username !== 'test') {
          fs.writeFileSync(path.join(IMPORT_DIR, storedName), Buffer.concat(chunks), { flag: 'wx' })
        }
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ fileName: storedName }))
      } catch {
        res.statusCode = 500
        res.end('Unable to archive Excel file')
      }
    })
    return
  }
  if (requestPath.startsWith('/api/')) {
    res.statusCode = 404
    return res.end('API route not found')
  }
  const decodedPath = decodeURIComponent(requestPath)
  let file = path.normalize(path.join(DIST, decodedPath))
  if (!file.startsWith(DIST)) { res.statusCode = 403; return res.end() }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html')
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream')
  fs.createReadStream(file).pipe(res)
})

server.listen(PORT, HOST, () => console.log(`Contrisson sur http://${HOST}:${PORT}`))
