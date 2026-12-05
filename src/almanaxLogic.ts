import {
  loadSharedCatalog,
  loadStoredAlmanaxData,
  saveStoredAlmanaxData,
} from './almanaxStorage'

const DOFUSDUDE_API_URL = 'https://api.dofusdu.de'
const DEV_DOFUSDUDE_PROXY = '/dofusdude-api'
const ALMANAX_ENTRY_CONCURRENCY = 4

export const CATEGORIES = ['Equipement', 'Consommable', 'Ressource'] as const
export type Category = typeof CATEGORIES[number]

export interface CachedItem {
  id: number
  name: string
  level?: number | null
  raw_type: string
  category: Category
  type_name?: string
  type_id?: number | null
  item_type_category_id?: number | null
  item_set_id?: number | null
  slot_positions?: number[]
  effects?: ItemEffect[]
  possible_effects?: unknown[]
  criterions?: string
  quests_that_use?: number[]
  quests_that_reward?: number[]
  image_url: string
  image_path: string
}

export interface HarvestableResource {
  item_id: number
  job: string
  rarity: 'normal' | 'rare' | 'meat'
  source_item_id?: number
  source_monster_id?: number
  source_monster_name?: string
  order: number
}

export interface ResourceOrigin {
  item_id: number
  origins: Array<{
    monster_id: number
    monster_name: string
    race_id: number | null
    race_name: string
    super_race_id: number | null
    super_race_name: string
    min_level: number | null
    max_level: number | null
    drop_rate: number
    has_criterions: boolean
  }>
}

export interface SortMetadata {
  harvestables: Record<string, HarvestableResource>
  resourceOrigins: Record<string, ResourceOrigin>
}

export interface Recipe {
  result_id: number
  ingredient_ids: number[]
  quantities: number[]
}

export interface ItemSet {
  id: number
  name: string
  name_norm: string
  compact: string
  item_ids: number[]
  effects?: ItemEffect[][]
}

export interface ItemEffect {
  from: number
  to: number
  characteristic: number
  category: number
  elementId: number
  effectId: number
}

export interface AlmanaxCacheEntry {
  item_id: number
  quantity: number
  checked_at?: string
}

interface DofusdudeAlmanax {
  date: string
  tribute?: {
    quantity?: number
    item?: {
      ankama_id?: number
      name?: string
      subtype?: string
      image_urls?: {
        icon?: string
        sd?: string
        hq?: string
        hd?: string
      }
    }
  }
}

export interface AlmanaxData {
  items: Record<string, CachedItem>
  recipes: Record<string, Recipe | null>
  almanax: Record<string, AlmanaxCacheEntry>
  metadata: Record<string, unknown>
  sortMetadata?: SortMetadata
  itemSets?: Record<string, ItemSet>
}

interface SharedCatalogData {
  items?: Record<string, CachedItem>
  recipes?: Record<string, Recipe>
  itemSets?: Record<string, ItemSet>
  metadata?: Record<string, unknown>
  sortMetadata?: SortMetadata
}

function isCompleteSharedCatalog(shared: SharedCatalogData | null): boolean {
  return Boolean(
    shared?.metadata?.shared_sync_state === 'complete'
    && Object.keys(shared.items || {}).length > 0
    && Object.keys(shared.recipes || {}).length > 0,
  )
}

export interface ItemEntry {
  item_id: number
  quantity: number
  date: string
  name: string
  category: Category
  raw_type: string
  image_url: string
  image_path: string
  order: number
  from_cache: boolean
}

export interface CraftLine {
  line_key: string
  item_id: number
  quantity: number
  name: string
  raw_type: string
  category: Category
  image_path: string
  meta: string
}

export interface CraftPlan {
  direct_crafts: CraftLine[]
  sub_crafts: CraftLine[]
  ingredients: CraftLine[]
  obtain_directly: CraftLine[]
  excluded: CraftLine[]
  dependencies: Record<string, Record<string, number>>
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

function browserProxyUrl(url: URL, proxyBase: string): string {
  const localProxy =
    typeof window !== 'undefined'
    && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)
  return localProxy ? `${proxyBase}${url.pathname}${url.search}` : url.toString()
}

async function dofusdudeGet(path: string, params: Record<string, string | number> = {}): Promise<any> {
  const url = new URL(`${DOFUSDUDE_API_URL}${path}`)
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)))

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    const text = await invoke<string>('http_get', { url: url.toString() })
    return JSON.parse(text)
  }

  const browserUrl = browserProxyUrl(url, DEV_DOFUSDUDE_PROXY)
  const response = await fetch(browserUrl)
  if (!response.ok) throw new Error(`Dofusdude ${response.status} ${response.statusText}`)
  return response.json()
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0

  async function runNext(): Promise<void> {
    const index = cursor
    cursor += 1
    if (index >= items.length) return
    results[index] = await worker(items[index], index)
    await runNext()
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runNext()))
  return results
}

function normalizeItemCategory(rawType: string): Category {
  if (rawType === 'Ressource' || rawType === 'Consommable') return rawType
  return 'Equipement'
}

function dofusdudeAlmanaxCache(previous: Partial<AlmanaxData> = {}): Record<string, AlmanaxCacheEntry> {
  return previous.almanax || {}
}

function apiDate(day: Date): string {
  return `${String(day.getMonth() + 1).padStart(2, '0')}/${String(day.getDate()).padStart(2, '0')}/${day.getFullYear()}`
}

function dofusdudeDate(day: Date): string {
  return localIsoDate(day)
}

function localIsoDate(day: Date): string {
  const year = day.getFullYear()
  const month = String(day.getMonth() + 1).padStart(2, '0')
  const date = String(day.getDate()).padStart(2, '0')
  return `${year}-${month}-${date}`
}

function displayDate(date: string): string {
  const [month, day, year] = date.split('/')
  return `${day}/${month}/${year}`
}

function parseApiDate(value: string): Date {
  const [month, day, year] = value.split('/').map(Number)
  return new Date(year, month - 1, day)
}

function addDays(day: Date, count: number): Date {
  const next = new Date(day)
  next.setDate(next.getDate() + count)
  return next
}

async function fetchDofusdudeAlmanax(day: Date): Promise<DofusdudeAlmanax> {
  return dofusdudeGet(`/dofus3/v1/fr/almanax/${dofusdudeDate(day)}`)
}

async function refreshAlmanaxDay(data: AlmanaxData, date: string): Promise<void> {
  const day = parseApiDate(date)
  const almanax = await fetchDofusdudeAlmanax(day)
  const itemId = Number(almanax.tribute?.item?.ankama_id)
  const quantity = Number(almanax.tribute?.quantity)
  if (!Number.isFinite(itemId) || !Number.isFinite(quantity)) {
    throw new Error(`Offrande Dofusdude invalide pour ${dofusdudeDate(day)}`)
  }

  data.almanax[date] = {
    item_id: itemId,
    quantity,
    checked_at: new Date().toISOString(),
  }
}

function dateRange(start: string, end: string): string[] {
  const startDate = new Date(`${start}T00:00:00`)
  const endDate = new Date(`${end}T00:00:00`)
  if (endDate < startDate) return []
  const dates: string[] = []
  for (let day = startDate; day <= endDate; day = addDays(day, 1)) {
    dates.push(apiDate(day))
  }
  return dates
}

function currentMonthRange(): { start: string; end: string } {
  const today = new Date()
  const endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0)
  return { start: localIsoDate(today), end: localIsoDate(endDate) }
}

function makeEntry(data: AlmanaxData, date: string, cached: AlmanaxCacheEntry, order: number, fromCache: boolean): ItemEntry | null {
  const item = data.items[String(cached.item_id)]
  if (!item) return null
  const displayType = item.type_name || item.raw_type
  return {
    item_id: cached.item_id,
    quantity: cached.quantity,
    date,
    name: item.name,
    category: item.category,
    raw_type: displayType,
    image_url: item.image_url,
    image_path: item.image_path,
    order,
    from_cache: fromCache,
  }
}

async function loadBundledAlmanaxData(previous: Partial<AlmanaxData> = {}): Promise<AlmanaxData> {
  const [bundledAlmanax, sortMetadata] = await Promise.all([
    fetch('/data/almanax.json').then((response) => response.json()).catch(() => ({})) as Promise<Record<string, AlmanaxCacheEntry>>,
    loadSortMetadata(),
  ])

  return {
    items: {},
    recipes: {},
    itemSets: {},
    almanax: { ...bundledAlmanax, ...dofusdudeAlmanaxCache(previous) },
    metadata: {
      almanax_source: 'dofusdude',
      ...(typeof previous.metadata?.last_almanax_sync === 'string'
        ? { last_almanax_sync: previous.metadata.last_almanax_sync }
        : {}),
    },
    ...sortMetadata,
  }
}

async function loadSortMetadata(): Promise<Pick<AlmanaxData, 'sortMetadata'>> {
  const [harvestables, resourceOrigins] = await Promise.all([
    fetch('/data/harvestable_resources.json').then((response) => response.json()).catch(() => ({})) as Promise<Record<string, HarvestableResource>>,
    fetch('/data/resource_origins.json').then((response) => response.json()).catch(() => ({})) as Promise<Record<string, ResourceOrigin>>,
  ])
  return { sortMetadata: { harvestables, resourceOrigins } }
}

function normalizeSharedItems(items: Record<string, CachedItem> | undefined): Record<string, CachedItem> | null {
  if (!items || !Object.keys(items).length) return null
  return Object.fromEntries(Object.entries(items).map(([id, item]) => {
    const rawType = item.raw_type || 'Equipement'
    return [id, {
      ...item,
      id: Number(item.id ?? id),
      name: item.name || `Item ${id}`,
      raw_type: rawType,
      category: item.category || normalizeItemCategory(rawType),
      type_name: item.type_name || '',
      image_url: item.image_url || '',
      image_path: item.image_path?.startsWith('http') ? item.image_path : '',
    }]
  }))
}

function applySharedCatalog(data: AlmanaxData, shared: SharedCatalogData | null): AlmanaxData {
  const items = normalizeSharedItems(shared?.items)
  if (!isCompleteSharedCatalog(shared) || !items || !shared?.recipes) return {
    ...data,
    items: {},
    recipes: {},
    itemSets: {},
    metadata: {
      ...data.metadata,
      shared_sync_state: 'bootstrap',
    },
  }
  return {
    ...data,
    items,
    recipes: shared.recipes,
    itemSets: shared.itemSets || data.itemSets,
    metadata: {
      ...data.metadata,
      ...(shared.metadata || {}),
      almanax_source: data.metadata?.almanax_source || 'dofusdude',
    },
    sortMetadata: shared.sortMetadata || data.sortMetadata,
  }
}

export function hasSharedCatalog(data: AlmanaxData | null | undefined): data is AlmanaxData {
  return Boolean(
    data
    && data.metadata?.shared_sync_state === 'complete'
    && Object.keys(data.items || {}).length > 0
    && Object.keys(data.recipes || {}).length > 0,
  )
}

export async function isSharedCatalogAvailable(): Promise<boolean> {
  const shared = await loadSharedCatalog<SharedCatalogData>().catch(() => null)
  return isCompleteSharedCatalog(shared)
}

export async function loadAlmanaxData(): Promise<AlmanaxData> {
  const stored = await loadStoredAlmanaxData().catch(() => null)
  const sharedCatalog = await loadSharedCatalog<SharedCatalogData>().catch(() => null)
  const sortMetadata = await loadSortMetadata()
  const bundled = await loadBundledAlmanaxData(stored || {})
  const appData: AlmanaxData = {
    ...bundled,
    items: {},
    recipes: {},
    itemSets: {},
    almanax: { ...bundled.almanax, ...dofusdudeAlmanaxCache(stored || {}) },
    metadata: { ...bundled.metadata },
    ...sortMetadata,
  }
  const data = applySharedCatalog(appData, sharedCatalog)

  // Old Almanax versions stored a full copy of the common catalog. Prune that
  // copy only after DofusCompanion has confirmed its replacement is complete.
  const hadDuplicateCatalog = Boolean(
    stored
    && (Object.keys(stored.items || {}).length > 0
      || Object.keys(stored.recipes || {}).length > 0
      || Object.keys(stored.itemSets || {}).length > 0),
  )
  if (hasSharedCatalog(data) && (hadDuplicateCatalog || !stored)) {
    void saveStoredAlmanaxData(data).catch(() => {})
  }

  return data
}

export function selectedApiDates(start: string, end: string): string[] {
  return dateRange(start, end)
}

export function defaultPeriod(): { start: string; end: string } {
  return currentMonthRange()
}

export function loadCachedEntries(data: AlmanaxData, dates: string[]): ItemEntry[] {
  return dates
    .map((date, order) => {
      const [month, day] = date.split('/')
      const cached = data.almanax[date] || data.almanax[`${month}/${day}/*`]
      return cached ? makeEntry(data, date, cached, order, true) : null
    })
    .filter((entry): entry is ItemEntry => Boolean(entry))
}

export async function refreshAlmanaxEntries(data: AlmanaxData, dates: string[], progress?: (message: string) => void): Promise<ItemEntry[]> {
  await mapWithConcurrency(dates, ALMANAX_ENTRY_CONCURRENCY, async (date, index) => {
    progress?.(`Almanax ${index + 1}/${dates.length}`)
    await refreshAlmanaxDay(data, date)
  })
  data.metadata = { ...data.metadata, last_almanax_sync: new Date().toISOString(), almanax_source: 'dofusdude' }
  await saveStoredAlmanaxData(data)
  return loadCachedEntries(data, dates)
}

function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function isRecipeExcluded(item: CachedItem | undefined): boolean {
  return normalizeText(item?.name || '').includes('eklame')
}

function mergeQuantity(target: Map<number, number>, itemId: number, quantity: number): void {
  target.set(itemId, (target.get(itemId) || 0) + quantity)
}

function lineFor(data: AlmanaxData, kind: string, itemId: number, quantity: number, meta: string): CraftLine {
  const item = data.items[String(itemId)]
  return {
    line_key: `${kind}:${itemId}`,
    item_id: itemId,
    quantity,
    name: item?.name || `Item ${itemId}`,
    raw_type: item?.type_name || item?.raw_type || 'Item',
    category: item?.category || 'Ressource',
    image_path: item?.image_path || '',
    meta,
  }
}

function linesFromMap(data: AlmanaxData, kind: string, values: Map<number, number>, meta: string): CraftLine[] {
  return Array.from(values.entries()).map(([itemId, quantity]) => lineFor(data, kind, itemId, quantity, meta))
}

export function buildCraftPlan(data: AlmanaxData, entries: ItemEntry[]): CraftPlan {
  const directCrafts = new Map<number, number>()
  const subCrafts = new Map<number, number>()
  const ingredients = new Map<number, number>()
  const obtainDirectly = new Map<number, number>()
  const excluded = new Map<number, number>()
  const dependencies: Record<string, Record<string, number>> = {}

  const mergeDeps = (target: Record<string, number>, source: Record<string, number>, skipItemId?: number) => {
    Object.entries(source).forEach(([itemId, quantity]) => {
      if (skipItemId != null && Number(itemId) === skipItemId) return
      target[itemId] = (target[itemId] || 0) + Number(quantity)
    })
  }

  function expand(itemId: number, quantity: number, depth = 0, stack = new Set<number>()): Record<string, number> {
    const item = data.items[String(itemId)]
    const recipe = data.recipes[String(itemId)]
    if (isRecipeExcluded(item)) {
      mergeQuantity(excluded, itemId, quantity)
      return { [String(itemId)]: quantity }
    }

    if (stack.has(itemId)) {
      mergeQuantity(obtainDirectly, itemId, quantity)
      return { [String(itemId)]: quantity }
    }

    if (!recipe) {
      mergeQuantity(depth === 0 ? obtainDirectly : ingredients, itemId, quantity)
      return { [String(itemId)]: quantity }
    }

    const isDirectCraft = depth === 0
    mergeQuantity(isDirectCraft ? directCrafts : subCrafts, itemId, quantity)
    const lineKey = `${isDirectCraft ? 'direct_crafts' : 'sub_crafts'}:${itemId}`
    dependencies[lineKey] ||= {}

    const nextStack = new Set(stack)
    nextStack.add(itemId)

    recipe.ingredient_ids.forEach((ingredientId, index) => {
      const needed = quantity * Number(recipe.quantities[index] || 1)
      dependencies[lineKey][String(ingredientId)] = (dependencies[lineKey][String(ingredientId)] || 0) + needed
      mergeDeps(dependencies[lineKey], expand(ingredientId, needed, depth + 1, nextStack), ingredientId)
    })

    return { ...dependencies[lineKey] }
  }

  entries.forEach((entry) => expand(entry.item_id, entry.quantity))

  return {
    direct_crafts: linesFromMap(data, 'direct_crafts', directCrafts, 'Offrande craftable'),
    sub_crafts: linesFromMap(data, 'sub_crafts', subCrafts, 'Sous-craft'),
    ingredients: linesFromMap(data, 'ingredients', ingredients, 'Ressource utile aux crafts'),
    obtain_directly: linesFromMap(data, 'obtain_directly', obtainDirectly, 'A obtenir directement'),
    excluded: linesFromMap(data, 'excluded', excluded, 'Recette exclue'),
    dependencies,
  }
}

export { displayDate, saveStoredAlmanaxData }


