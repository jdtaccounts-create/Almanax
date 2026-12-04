import type { AlmanaxData } from './almanaxLogic'

const DB_NAME = 'almanax-quasar'
const DB_VERSION = 2
const STORE_NAME = 'json'
const DATA_KEY = 'almanax-data'
const IMAGE_STORE_NAME = 'images'

type SharedImageRow = {
  item_id: number
  bytes: number[]
}

export interface SharedSyncLock {
  app: string
  pid: number
  started_at: number
  heartbeat_at: number
  phase: string
}


function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

async function invokeShared<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

function bytesToBlob(bytes: number[]): Blob {
  return new Blob([new Uint8Array(bytes)], { type: 'image/png' })
}

export async function readSharedSyncLock(): Promise<SharedSyncLock | null> {
  if (!isTauriRuntime()) return null
  return invokeShared<SharedSyncLock | null>('read_shared_sync_lock')
}


function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME)
      }
      if (!database.objectStoreNames.contains(IMAGE_STORE_NAME)) {
        database.createObjectStore(IMAGE_STORE_NAME)
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function loadJson<T>(key: string): Promise<T | null> {
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly')
    const request = transaction.objectStore(STORE_NAME).get(key)
    request.onsuccess = () => resolve((request.result as T | undefined) ?? null)
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => database.close()
    transaction.onerror = () => reject(transaction.error)
  })
}

async function saveJson<T>(key: string, value: T): Promise<void> {
  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(value, key)
    transaction.oncomplete = () => {
      database.close()
      resolve()
    }
    transaction.onerror = () => reject(transaction.error)
  })
}

export async function loadSharedCatalog<T>(): Promise<T | null> {
  if (isTauriRuntime()) {
    const text = await invokeShared<string | null>('read_shared_catalog')
    return text ? JSON.parse(text) as T : null
  }
  // Browser development and smoke runs seed this same key with a small fixture.
  return loadJson<T>('catalog')
}

export async function loadStoredAlmanaxData(): Promise<Partial<AlmanaxData> | null> {
  return loadJson<Partial<AlmanaxData>>(DATA_KEY)
}

export async function saveStoredAlmanaxData(data: Partial<AlmanaxData>): Promise<void> {
  const metadata: Record<string, unknown> = { almanax_source: 'dofusdude' }
  const lastSync = data.metadata?.last_almanax_sync
  if (typeof lastSync === 'string') metadata.last_almanax_sync = lastSync

  // This IndexedDB record is an app cache. Never retain a copy of the shared catalog here.
  await saveJson(DATA_KEY, {
    almanax: data.almanax || {},
    metadata,
  })
}

export async function loadCachedImagesForIds(itemIds: Iterable<number>): Promise<Array<{ itemId: number; blob: Blob }>> {
  const ids = [...new Set([...itemIds].map(Number).filter(Number.isFinite))]
  if (!ids.length) return []
  if (isTauriRuntime()) {
    const rows = await invokeShared<SharedImageRow[]>('read_shared_images', { itemIds: ids })
    return rows.map((row) => ({ itemId: row.item_id, blob: bytesToBlob(row.bytes) }))
  }

  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(IMAGE_STORE_NAME, 'readonly')
    const store = transaction.objectStore(IMAGE_STORE_NAME)
    const rows: Array<{ itemId: number; blob: Blob }> = []
    let pending = ids.length
    for (const itemId of ids) {
      const request = store.get(itemId)
      request.onsuccess = () => {
        if (request.result instanceof Blob) rows.push({ itemId, blob: request.result })
        pending -= 1
        if (pending === 0) resolve(rows)
      }
      request.onerror = () => reject(request.error)
    }
    transaction.oncomplete = () => database.close()
    transaction.onerror = () => reject(transaction.error)
  })
}
