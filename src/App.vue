<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  buildCraftPlan,
  CATEGORIES,
  defaultPeriod,
  displayDate,
  hasSharedCatalog,
  isSharedCatalogAvailable,
  loadAlmanaxData,
  loadCachedEntries,
  refreshAlmanaxEntries,
  selectedApiDates,
  type AlmanaxData,
  type CraftLine,
  type CraftPlan,
  type ItemEntry,
} from './almanaxLogic'
import { allocateOwned, setCraftLineAllocation, type OwnedQuantities } from './possession'
import { compareItemIds } from './resourceSort'
import { DcAction, DcCompactControl, DcField, DcFrostPanel, DcScrollArea } from '@dofus-companion/ui'
import { DcCheckControl, DcItemAction } from '@dofus-companion/ui/experimental'
import {
  loadCachedImagesForIds,
  readSharedSyncLock,
  type SharedSyncLock,
} from './almanaxStorage'

type ThemeMode = 'dark' | 'light'
type CalendarDay = {
  key: string
  iso: string
  label: number
  muted: boolean
  inRange: boolean
  selected: boolean
  today: boolean
}
const data = ref<AlmanaxData | null>(null)
const entries = ref<ItemEntry[]>([])
const loading = ref(true)
const working = ref(false)
const status = ref('Chargement des donnees locales...')
const waitingForCatalog = ref(true)
const sharedCatalogMessage = ref('Vérification de la base commune...')
const craftOpen = ref(false)
const craftPlan = ref<CraftPlan | null>(null)
const checkedEntries = ref<Set<string>>(new Set())
const checkedCraftLines = ref<Set<string>>(new Set())
const ownedQuantities = ref<OwnedQuantities>({})
const cachedImageUrls = ref<Map<number, string>>(new Map())
const themeMode = ref<ThemeMode>('dark')
const period = defaultPeriod()
const startDate = ref(period.start)
const endDate = ref(period.end)
const calendarMonth = ref(startOfMonth(parseIsoDate(period.start)))
let autoRefreshTimer: number | undefined
let sharedCatalogPollTimer: number | undefined
let overflowUpdateFrame: number | undefined
let wheelQuantityLockUntil = 0
let catalogCheckRunning = false
let catalogReady = false
const WHEEL_QUANTITY_LOCK_MS = 650
const quantityFormatter = new Intl.NumberFormat('fr-FR')

const selectedDates = computed(() => selectedApiDates(startDate.value, endDate.value))

const groupedEntries = computed(() => {
  const groups = Object.fromEntries(CATEGORIES.map((category) => [category, [] as ItemEntry[]]))
  entries.value.forEach((entry) => groups[entry.category].push(entry))
  CATEGORIES.forEach((category) => groups[category].sort(compareEntries))
  return groups
})

const remainingEntries = computed(() => entries.value.filter((entry) => !entryDone(entry)))

const craftSections = computed(() => {
  const plan = craftPlan.value
  if (!plan) return []
  return [
    { key: 'direct_crafts', title: 'Base a craft', lines: sortLines(plan.direct_crafts) },
    { key: 'sub_crafts', title: 'Sous-crafts', lines: sortLines(plan.sub_crafts) },
    { key: 'ingredients', title: 'Ingredients', lines: sortLines(mergeLines([...plan.ingredients, ...plan.obtain_directly, ...plan.excluded])) },
  ]
})

const rawCraftLines = computed(() => {
  const plan = craftPlan.value
  if (!plan) return []
  return [
    ...plan.direct_crafts,
    ...plan.sub_crafts,
    ...mergeLines([...plan.ingredients, ...plan.obtain_directly, ...plan.excluded]),
  ]
})
const craftLines = computed(() => craftSections.value.flatMap((section) => section.lines))
const craftDoneCount = computed(() => craftLines.value.filter((line) => craftLineDone(line)).length)
const entryLines = computed(() => entries.value.map(entryToCraftLine))
const allocatableLines = computed(() => {
  if (!rawCraftLines.value.length) return entryLines.value
  const lines = [...rawCraftLines.value]
  entryLines.value.forEach((entryLine) => {
    if (!lines.some((line) => line.item_id === entryLine.item_id && lineCompletesEntry(line))) {
      lines.unshift(entryLine)
    }
  })
  return lines
})
const ownedAllocations = computed(() => allocateOwned(allocatableLines.value, ownedQuantities.value))

function addCoveredDependencies(covered: Map<number, number>, line: CraftLine, progress: number): void {
  const plan = craftPlan.value
  if (!plan || progress <= 0 || line.quantity <= 0) return
  Object.entries(plan.dependencies[line.line_key] || {}).forEach(([itemId, quantity]) => {
    const coveredQuantity = Math.round((Number(quantity) * progress) / line.quantity)
    if (!coveredQuantity) return
    covered.set(Number(itemId), (covered.get(Number(itemId)) || 0) + coveredQuantity)
  })
}

const coveredByItemId = computed(() => {
  const covered = new Map<number, number>()
  const plan = craftPlan.value
  if (!plan) return covered
  craftLines.value.forEach((line) => {
    if (!craftLineCanCoverDependencies(line)) return
    addCoveredDependencies(covered, line, ownedAllocations.value[line.line_key] || 0)
  })
  return covered
})

const calendarTitle = computed(() => {
  const month = new Intl.DateTimeFormat('fr-FR', { month: 'long' }).format(calendarMonth.value)
  return `${month} ${calendarMonth.value.getFullYear()}`
})

const calendarDays = computed<CalendarDay[]>(() => {
  const first = startOfMonth(calendarMonth.value)
  const startOffset = (first.getDay() + 6) % 7
  const gridStart = addDays(first, -startOffset)
  const rangeStart = parseIsoDate(startDate.value)
  const rangeEnd = parseIsoDate(endDate.value)
  const today = isoDate(new Date())
  return Array.from({ length: 42 }, (_, index) => {
    const day = addDays(gridStart, index)
    const iso = isoDate(day)
    return {
      key: `${calendarMonth.value.getFullYear()}-${calendarMonth.value.getMonth()}-${index}`,
      iso,
      label: day.getDate(),
      muted: day.getMonth() !== calendarMonth.value.getMonth(),
      inRange: day >= rangeStart && day <= rangeEnd,
      selected: iso === startDate.value || iso === endDate.value,
      today: iso === today,
    }
  })
})

function parseIsoDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function isoDate(day: Date): string {
  const year = day.getFullYear()
  const month = String(day.getMonth() + 1).padStart(2, '0')
  const date = String(day.getDate()).padStart(2, '0')
  return `${year}-${month}-${date}`
}

function addDays(day: Date, count: number): Date {
  const next = new Date(day)
  next.setDate(next.getDate() + count)
  return next
}

function startOfMonth(day: Date): Date {
  return new Date(day.getFullYear(), day.getMonth(), 1)
}

function entryKey(entry: ItemEntry): string {
  return `${entry.date}:${entry.item_id}`
}

function lineKey(line: CraftLine): string {
  return line.line_key
}

function sortKey(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr')
}

function compareText(a: string, b: string): number {
  return sortKey(a).localeCompare(sortKey(b), 'fr')
}

function entryDone(entry: ItemEntry): boolean {
  return entryOwned(entry) >= entry.quantity
}

function lineCompletesEntry(line: CraftLine): boolean {
  return line.line_key.startsWith('direct_crafts:')
    || line.line_key.startsWith('obtain_directly:')
    || line.line_key.startsWith('excluded:')
    || line.line_key.startsWith('entry:')
}

function craftLineDone(line: CraftLine): boolean {
  return craftLineProgress(line) >= line.quantity
}

function compareEntries(a: ItemEntry, b: ItemEntry): number {
  return Number(entryDone(a)) - Number(entryDone(b))
    || (data.value ? compareItemIds(data.value, a.item_id, b.item_id) : 0)
    || a.order - b.order
    || compareText(a.raw_type, b.raw_type)
    || compareText(a.name, b.name)
    || a.item_id - b.item_id
}

function compareLines(a: CraftLine, b: CraftLine): number {
  return Number(craftLineDone(a)) - Number(craftLineDone(b))
    || (data.value ? compareItemIds(data.value, a.item_id, b.item_id) : 0)
    || compareText(a.raw_type, b.raw_type)
    || compareText(a.name, b.name)
    || a.item_id - b.item_id
}

function sortLines(lines: CraftLine[]): CraftLine[] {
  return [...lines].sort(compareLines)
}

function mergeLines(lines: CraftLine[]): CraftLine[] {
  const merged = new Map<number, CraftLine>()
  lines.forEach((line) => {
    const existing = merged.get(line.item_id)
    if (existing) existing.quantity += line.quantity
    else merged.set(line.item_id, { ...line, line_key: `ingredients:${line.item_id}` })
  })
  return Array.from(merged.values())
}

function categoryTitle(category: string): string {
  if (category === 'Equipement') return 'Equipements'
  return `${category}s`
}

function categoryProgress(category: string): string {
  const rows = groupedEntries.value[category] || []
  return `${formatQuantity(rows.filter(entryDone).length)}/${formatQuantity(rows.length)}`
}

function formatQuantity(value: number): string {
  return quantityFormatter.format(Math.max(0, Math.floor(Number(value) || 0)))
}

function quantityTotalWidth(category: string): string {
  const rows = groupedEntries.value[category] || []
  const chars = rows.reduce((maximum, entry) => Math.max(maximum, formatQuantity(entry.quantity).length), 1)
  return `${10 + chars * 8}px`
}

function quantityInputWidthForValues(values: number[]): string {
  const chars = values.reduce((maximum, value) => Math.max(maximum, String(Math.max(0, Math.floor(value))).length), 1)
  return `${Math.max(42, 14 + chars * 8)}px`
}

function quantityInputWidth(category: string): string {
  const rows = groupedEntries.value[category] || []
  return quantityInputWidthForValues(rows.map((entry) => entry.quantity))
}

function craftQuantityTotalWidth(lines: CraftLine[]): string {
  const chars = lines.reduce((maximum, line) => Math.max(maximum, formatQuantity(line.quantity).length), 1)
  return `${10 + chars * 8}px`
}

function craftQuantityInputWidth(lines: CraftLine[]): string {
  return quantityInputWidthForValues(lines.map((line) => line.quantity))
}

function shortDisplayDate(value: string): string {
  return displayDate(value).slice(0, 5)
}

function entrySourceLabel(entry: ItemEntry): string {
  return entry.raw_type
}

function todayEntryDate(): string {
  const today = new Date()
  const month = String(today.getMonth() + 1).padStart(2, '0')
  const day = String(today.getDate()).padStart(2, '0')
  return `${month}/${day}/${today.getFullYear()}`
}

function isTodayEntry(entry: ItemEntry): boolean {
  return entry.date === todayEntryDate()
}

function setEntryChecked(entry: ItemEntry, checked: boolean): void {
  const next = new Set(checkedEntries.value)
  if (checked) next.add(entryKey(entry))
  else next.delete(entryKey(entry))
  checkedEntries.value = next
  changeEntryOwned(entry, checked ? entry.quantity : 0)

  if (!craftPlan.value) return
  const nextCraft = new Set(checkedCraftLines.value)
  craftLines.value
    .filter((line) => line.item_id === entry.item_id && lineCompletesEntry(line))
    .forEach((line) => {
      if (checked) nextCraft.add(lineKey(line))
      else nextCraft.delete(lineKey(line))
    })
  checkedCraftLines.value = nextCraft
  scheduleScrollableListUpdate()
}

function setCraftChecked(line: CraftLine, checked: boolean): void {
  const next = new Set(checkedCraftLines.value)
  if (checked && craftLineCanCoverDependencies(line)) next.add(lineKey(line))
  else next.delete(lineKey(line))
  checkedCraftLines.value = next

  const desiredOwned = checked ? line.quantity : 0
  ownedQuantities.value = setCraftLineAllocation(ownedQuantities.value, allocatableLines.value, line.line_key, desiredOwned)

  if (!lineCompletesEntry(line)) return
  const linkedEntries = entries.value.filter((entry) => entry.item_id === line.item_id)
  const nextEntries = new Set(checkedEntries.value)
  linkedEntries.forEach((entry) => {
    if (checked) nextEntries.add(entryKey(entry))
    else nextEntries.delete(entryKey(entry))
  })
  checkedEntries.value = nextEntries
  scheduleScrollableListUpdate()
}

function craftLineCanCoverDependencies(line: CraftLine): boolean {
  return line.line_key.startsWith('direct_crafts:') || line.line_key.startsWith('sub_crafts:')
}

function entryToCraftLine(entry: ItemEntry): CraftLine {
  return {
    line_key: `entry:${entryKey(entry)}`,
    item_id: entry.item_id,
    quantity: entry.quantity,
    name: entry.name,
    raw_type: entry.raw_type,
    category: entry.category,
    image_path: entry.image_path,
    meta: shortDisplayDate(entry.date),
  }
}

function allocationLineForEntry(entry: ItemEntry): CraftLine {
  return allocatableLines.value.find((line) => line.item_id === entry.item_id && lineCompletesEntry(line))
    || entryToCraftLine(entry)
}

function entryOwned(entry: ItemEntry): number {
  return Math.min(ownedAllocations.value[allocationLineForEntry(entry).line_key] || 0, entry.quantity)
}

function changeEntryOwned(entry: ItemEntry, quantity: number): void {
  const line = allocationLineForEntry(entry)
  ownedQuantities.value = setCraftLineAllocation(ownedQuantities.value, allocatableLines.value, line.line_key, quantity)
  const next = new Set(checkedEntries.value)
  if (quantity >= entry.quantity) next.add(entryKey(entry))
  else next.delete(entryKey(entry))
  checkedEntries.value = next
}

function craftLineOwned(line: CraftLine): number {
  return ownedAllocations.value[line.line_key] || 0
}

function craftLineCovered(line: CraftLine): number {
  return Math.min(coveredByItemId.value.get(line.item_id) || 0, line.quantity)
}

function craftLineProgress(line: CraftLine): number {
  if (checkedCraftLines.value.has(line.line_key)) return line.quantity
  return Math.min(line.quantity, craftLineOwned(line) + craftLineCovered(line))
}

function craftLineChecked(line: CraftLine): boolean {
  return craftLineProgress(line) >= line.quantity
}

function changeCraftOwned(line: CraftLine, quantity: number): void {
  const desiredProgress = Math.max(0, Math.min(Math.floor(Number(quantity) || 0), line.quantity))
  const desiredOwned = Math.max(0, desiredProgress - craftLineCovered(line))
  const nextOwned = setCraftLineAllocation(ownedQuantities.value, allocatableLines.value, line.line_key, desiredOwned)
  const nextAllocation = allocateOwned(allocatableLines.value, nextOwned)[line.line_key] || 0
  const nextProgress = Math.min(line.quantity, nextAllocation + craftLineCovered(line))
  ownedQuantities.value = nextOwned
  const nextCraft = new Set(checkedCraftLines.value)
  if (craftLineCanCoverDependencies(line) && nextProgress >= line.quantity) {
    nextCraft.add(line.line_key)
  } else {
    nextCraft.delete(line.line_key)
  }
  checkedCraftLines.value = nextCraft

  if (!lineCompletesEntry(line)) return
  const linkedEntries = entries.value.filter((entry) => entry.item_id === line.item_id)
  const nextEntries = new Set(checkedEntries.value)
  linkedEntries.forEach((entry) => {
    if (nextProgress >= line.quantity) nextEntries.add(entryKey(entry))
    else nextEntries.delete(entryKey(entry))
  })
  checkedEntries.value = nextEntries
}

function handleOwnedInputWheel(event: WheelEvent): void {
  const input = (event.target as HTMLElement | null)?.closest<HTMLInputElement>('.owned-input[data-wheel-kind]')
  if (!input) return
  event.preventDefault()
  event.stopPropagation()
  if (Date.now() < wheelQuantityLockUntil) return
  const delta = event.deltaY < 0 ? 1 : -1
  if (input.dataset.wheelKind === 'entry') {
    const key = input.dataset.entryKey
    const entry = entries.value.find((candidate) => entryKey(candidate) === key)
    if (entry) {
      const wasDone = entryDone(entry)
      changeEntryOwned(entry, entryOwned(entry) + delta)
      if (wasDone !== entryDone(entry)) wheelQuantityLockUntil = Date.now() + WHEEL_QUANTITY_LOCK_MS
    }
    return
  }
  if (input.dataset.wheelKind === 'craft') {
    const lineKey = input.dataset.lineKey
    const line = craftLines.value.find((candidate) => candidate.line_key === lineKey)
    if (line) {
      const wasDone = craftLineChecked(line)
      changeCraftOwned(line, craftLineProgress(line) + delta)
      if (wasDone !== craftLineChecked(line)) wheelQuantityLockUntil = Date.now() + WHEEL_QUANTITY_LOCK_MS
    }
  }
}

function imageUrl(path: string, itemId?: number): string {
  if (itemId) {
    const cachedUrl = cachedImageUrls.value.get(itemId)
    if (cachedUrl) return cachedUrl
  }
  if (!path) return ''
  if (path.startsWith('http://') || path.startsWith('https://')) return ''
  return `/${path.replace(/\\/g, '/')}`
}

function visibleImageIds(): number[] {
  const ids = [
    ...entries.value.map((entry) => entry.item_id),
    ...craftLines.value.map((line) => line.item_id),
  ]
  return ids.filter((id): id is number => Number.isFinite(id))
}

async function ensureCachedImageUrlsForIds(itemIds: Iterable<number>): Promise<void> {
  const source = data.value
  if (!source) return
  const ids = [...new Set([...itemIds].map((id) => Number(id)).filter(Number.isFinite))]
    .filter((itemId) => !cachedImageUrls.value.has(itemId))
    .filter((itemId) => {
      const item = source.items[String(itemId)]
      return item && !item.image_path && item.image_url
    })
  if (!ids.length) return
  const cached = await loadCachedImagesForIds(ids).catch(() => [])
  if (!cached.length) return
  const next = new Map(cachedImageUrls.value)
  cached.forEach(({ itemId, blob }) => {
    if (!next.has(itemId)) next.set(itemId, URL.createObjectURL(blob))
  })
  cachedImageUrls.value = next
}

async function ensureVisibleCachedImageUrls(): Promise<void> {
  await ensureCachedImageUrlsForIds(visibleImageIds())
}

function isTauriRuntime(): boolean {
  return '__TAURI_INTERNALS__' in window
}

async function openItem(itemId: number): Promise<void> {
  const url = `https://dofusdb.fr/database/object/${itemId}`
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('open_external_url', { url })
      return
    } catch {
      // Fallback navigateur pendant le dev.
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

function loadCached(): void {
  if (!data.value) return
  entries.value = loadCachedEntries(data.value, selectedDates.value)
  void ensureVisibleCachedImageUrls()
  scheduleScrollableListUpdate()
}

function scheduleRefresh(): void {
  if (!data.value || loading.value) return
  if (autoRefreshTimer) window.clearTimeout(autoRefreshTimer)
  autoRefreshTimer = window.setTimeout(() => {
    autoRefreshTimer = undefined
    if (working.value) {
      scheduleRefresh()
      return
    }
    void refresh()
  }, 180)
}

async function refresh(): Promise<void> {
  if (!data.value) return
  if (!hasSharedCatalog(data.value)) {
    waitingForCatalog.value = true
    sharedCatalogMessage.value = 'La base commune est absente ou incomplète. Lance DofusCompanion pour la synchroniser.'
    return
  }
  if (!selectedDates.value.length) {
    status.value = 'Erreur : la date de debut est apres la date de fin'
    return
  }
  working.value = true
  status.value = 'Synchronisation Almanax...'
  try {
    entries.value = await refreshAlmanaxEntries(data.value, selectedDates.value, (message) => { status.value = message })
    checkedEntries.value = new Set()
    checkedCraftLines.value = new Set()
    ownedQuantities.value = {}
    craftPlan.value = null
    craftOpen.value = false
    status.value = `${formatQuantity(entries.value.length)} offrandes chargees`
    await ensureVisibleCachedImageUrls()
    scheduleScrollableListUpdate()
  } catch (error) {
    loadCached()
    status.value = entries.value.length ? `Mode cache local : ${String(error)}` : `Erreur : ${String(error)}`
  } finally {
    working.value = false
  }
}

function externalSyncMessage(lock: SharedSyncLock): string {
  if (lock.phase === 'app-update') {
    return 'DofusCompanion installe ou met à jour une application. Almanax attend la fin de l’opération.'
  }
  const phase = lock.phase ? ` (${lock.phase})` : ''
  return `${lock.app} met à jour la base Dofus commune${phase}...`
}

async function checkSharedCatalog(): Promise<void> {
  if (catalogCheckRunning || catalogReady) return
  catalogCheckRunning = true
  try {
    const lock = await readSharedSyncLock().catch(() => null)
    if (lock) {
      waitingForCatalog.value = true
      sharedCatalogMessage.value = externalSyncMessage(lock)
      return
    }

    if (!await isSharedCatalogAvailable()) {
      waitingForCatalog.value = true
      sharedCatalogMessage.value = 'La base commune est absente ou incomplète. Lance DofusCompanion pour la synchroniser.'
      return
    }

    const loaded = await loadAlmanaxData()
    if (!hasSharedCatalog(loaded)) {
      waitingForCatalog.value = true
      sharedCatalogMessage.value = 'La base commune est absente ou incomplète. Lance DofusCompanion pour la synchroniser.'
      return
    }

    data.value = loaded
    catalogReady = true
    waitingForCatalog.value = false
    sharedCatalogMessage.value = ''
    if (sharedCatalogPollTimer) {
      window.clearInterval(sharedCatalogPollTimer)
      sharedCatalogPollTimer = undefined
    }
    loadCached()
    loading.value = false
    await refresh()
  } catch (error) {
    waitingForCatalog.value = true
    sharedCatalogMessage.value = `Lecture de la base commune impossible : ${String(error)}`
  } finally {
    catalogCheckRunning = false
  }
}

function startSharedCatalogPolling(): void {
  if (sharedCatalogPollTimer) return
  sharedCatalogPollTimer = window.setInterval(() => {
    void checkSharedCatalog()
  }, 5000)
}

function setToday(): void {
  const today = isoDate(new Date())
  startDate.value = today
  endDate.value = today
  calendarMonth.value = startOfMonth(parseIsoDate(today))
}

function resetCurrentMonth(): void {
  const next = defaultPeriod()
  startDate.value = next.start
  endDate.value = next.end
  calendarMonth.value = startOfMonth(parseIsoDate(next.start))
}

function shiftCalendarMonth(delta: number): void {
  const next = new Date(calendarMonth.value)
  next.setMonth(next.getMonth() + delta)
  calendarMonth.value = startOfMonth(next)
}

function selectCalendarDay(iso: string): void {
  const clicked = parseIsoDate(iso)
  const start = parseIsoDate(startDate.value)
  const end = parseIsoDate(endDate.value)
  if (clicked < start || startDate.value !== endDate.value) {
    startDate.value = iso
    endDate.value = iso
    return
  }
  endDate.value = iso
  if (clicked < end) endDate.value = iso
}

async function prepareCraftPlan(): Promise<void> {
  if (!data.value) return
  const base = remainingEntries.value
  if (!base.length) {
    status.value = 'Plan craft : aucune offrande restante'
    return
  }
  working.value = true
  try {
    const plan = buildCraftPlan(data.value, base)
    craftPlan.value = plan
    checkedCraftLines.value = new Set()
    craftOpen.value = true
    status.value = `Plan craft pret : ${formatQuantity(craftLines.value.length)} lignes`
    scheduleScrollableListUpdate()
  } catch {
    craftPlan.value = buildCraftPlan(data.value, base)
    checkedCraftLines.value = new Set()
    craftOpen.value = true
    status.value = `Plan craft pret : ${formatQuantity(craftLines.value.length)} lignes`
    scheduleScrollableListUpdate()
  } finally {
    working.value = false
  }
}

function applyTheme(mode: ThemeMode): void {
  themeMode.value = mode
  document.documentElement.dataset.theme = mode
  localStorage.setItem('almanax-theme', mode)
}

function toggleTheme(): void {
  applyTheme(themeMode.value === 'dark' ? 'light' : 'dark')
}

function updateScrollableListClasses(): void {
  document.querySelectorAll<HTMLElement>('.item-list, .craft-list').forEach((list) => {
    const hasScroll = list.scrollHeight > list.clientHeight + 1
    list.classList.toggle('has-scroll', hasScroll)
  })
}

function scheduleScrollableListUpdate(): void {
  if (overflowUpdateFrame) window.cancelAnimationFrame(overflowUpdateFrame)
  void nextTick(() => {
    overflowUpdateFrame = window.requestAnimationFrame(() => {
      overflowUpdateFrame = undefined
      updateScrollableListClasses()
    })
  })
}

watch([startDate, endDate], ([nextStart]) => {
  if (isIsoDate(nextStart)) calendarMonth.value = startOfMonth(parseIsoDate(nextStart))
  scheduleRefresh()
})

watch(
  [
    () => entries.value.length,
    () => craftLines.value.length,
    () => craftOpen.value,
  ],
  scheduleScrollableListUpdate,
  { flush: 'post' },
)

watch(
  () => visibleImageIds().join(','),
  () => {
    void ensureVisibleCachedImageUrls()
  },
  { flush: 'post' },
)

onMounted(async () => {
  window.addEventListener('wheel', handleOwnedInputWheel, { capture: true, passive: false })
  const savedTheme = localStorage.getItem('almanax-theme')
  applyTheme(savedTheme === 'light' ? 'light' : 'dark')
  try {
    await checkSharedCatalog()
    loading.value = false
    if (!catalogReady) startSharedCatalogPolling()
    scheduleScrollableListUpdate()
  } catch (error) {
    loading.value = false
    status.value = `Erreur chargement : ${String(error)}`
    sharedCatalogMessage.value = `Lecture de la base commune impossible : ${String(error)}`
    scheduleScrollableListUpdate()
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('wheel', handleOwnedInputWheel, { capture: true })
  if (sharedCatalogPollTimer) window.clearInterval(sharedCatalogPollTimer)
  if (autoRefreshTimer) window.clearTimeout(autoRefreshTimer)
})
</script>

<template>
  <main class="planner-app" :class="{ 'craft-open': craftOpen && !!craftPlan }">
    <header class="planner-header">
      <div class="brand-block"><span class="brand-mark material-icons" aria-hidden="true">wb_sunny</span><div><p class="brand-eyebrow">DOFUS COMPANION</p><h1>Almanax</h1></div></div>
      <p class="status-line" role="status" aria-live="polite">{{ status }}</p>
      <nav class="header-actions" aria-label="Actions Almanax">
        <DcAction variant="text" :disabled="working" @click="setToday"><span class="material-icons" aria-hidden="true">today</span><span>Aujourd’hui</span></DcAction>
        <DcAction variant="text" :disabled="working" @click="resetCurrentMonth"><span class="material-icons" aria-hidden="true">calendar_month</span><span>Mois en cours</span></DcAction>
        <DcAction variant="icon" :aria-label="themeMode === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre'" :title="themeMode === 'dark' ? 'Mode clair' : 'Mode sombre'" @click="toggleTheme"><span class="material-icons" aria-hidden="true">{{ themeMode === 'dark' ? 'light_mode' : 'dark_mode' }}</span></DcAction>
      </nav>
    </header>

    <section v-if="waitingForCatalog" class="status-card" role="status" aria-live="polite"><span class="material-icons" aria-hidden="true">storage</span><div><strong>Base commune nécessaire</strong><p>{{ sharedCatalogMessage }}</p><p>Almanax lit le catalogue et les images gérés par DofusCompanion.</p></div></section>

    <section class="planner-workspace">
      <DcFrostPanel as="aside" class="workspace-panel calendar-panel" :style="{ '--dc-surface-radius': 'var(--dc-radius-envelope)' }">
        <header class="panel-heading"><div><p class="section-eyebrow">PÉRIODE</p><h2>Offrandes</h2></div><span class="material-icons calendar-mark" aria-hidden="true">date_range</span></header>
        <div class="date-grid">
          <label class="field-label">Début<DcField v-model="startDate" type="date" variant="text" :disabled="working" aria-label="Date de début" /></label>
          <label class="field-label">Fin<DcField v-model="endDate" type="date" variant="text" :disabled="working" aria-label="Date de fin" /></label>
        </div>
        <section class="mini-calendar" aria-label="Calendrier de sélection">
          <header class="calendar-heading"><DcAction aria-label="Mois précédent" title="Mois précédent" @click="shiftCalendarMonth(-1)"><span class="material-icons" aria-hidden="true">chevron_left</span></DcAction><h3>{{ calendarTitle }}</h3><DcAction aria-label="Mois suivant" title="Mois suivant" @click="shiftCalendarMonth(1)"><span class="material-icons" aria-hidden="true">chevron_right</span></DcAction></header>
          <div class="calendar-weekdays" aria-hidden="true"><span>Lun</span><span>Mar</span><span>Mer</span><span>Jeu</span><span>Ven</span><span>Sam</span><span>Dim</span></div>
          <div class="calendar-grid"><DcCompactControl v-for="day in calendarDays" :key="day.key" class="calendar-day" :class="{ muted: day.muted }" :aria-label="`${displayDate(day.iso)}${day.today ? ' · aujourd’hui' : ''}${day.inRange ? ' · dans la période' : ''}`" :aria-current="day.today ? 'date' : undefined" :aria-pressed="day.selected" @click="selectCalendarDay(day.iso)">{{ day.label }}</DcCompactControl></div>
        </section>
        <p class="calendar-help">Choisis une date, puis une seconde pour définir la période.</p>
      </DcFrostPanel>

      <section class="category-board" aria-label="Offrandes de la période">
        <header class="board-heading"><div><p class="section-eyebrow">OBJECTIFS</p><h2>Offrandes à récupérer</h2></div><span>{{ formatQuantity(remainingEntries.length) }} restantes</span></header>
        <div class="category-grid">
          <DcFrostPanel v-for="category in CATEGORIES" :key="category" as="section" class="category-panel" :style="{ '--quantity-total-width': quantityTotalWidth(category), '--owned-input-width': quantityInputWidth(category), '--dc-surface-radius': 'var(--dc-radius-envelope)' }">
            <header class="category-heading"><h3>{{ categoryTitle(category) }}</h3><span class="count-badge">{{ categoryProgress(category) }}</span></header>
            <DcScrollArea v-if="groupedEntries[category]?.length" :label="categoryTitle(category)" :gap="8" class="item-list">
              <article v-for="entry in groupedEntries[category]" :key="entryKey(entry)" class="item-row" :class="{ done: entryDone(entry), today: isTodayEntry(entry) }">
                <DcCheckControl :model-value="entryDone(entry)" :disabled="working" :aria-label="`Offrande réalisée : ${entry.name}`" @update:model-value="setEntryChecked(entry, $event)" />
                <div class="quantity-control"><DcField class="owned-input" type="number" variant="text" min="0" :max="entry.quantity" :model-value="entryOwned(entry)" data-wheel-kind="entry" :data-entry-key="entryKey(entry)" aria-label="Quantité possédée" @change="changeEntryOwned(entry, Number(($event.target as HTMLInputElement).value))" /><span class="quantity-total">/ {{ formatQuantity(entry.quantity) }}</span></div>
                <DcItemAction class="item-identity" @click="openItem(entry.item_id)"><template #media><img v-if="imageUrl(entry.image_path, entry.item_id)" :src="imageUrl(entry.image_path, entry.item_id)" alt=""><span v-else class="material-icons" aria-hidden="true">inventory_2</span></template>{{ entry.name }}<template #metadata>{{ shortDisplayDate(entry.date) }} · {{ entrySourceLabel(entry) }}</template></DcItemAction>
              </article>
            </DcScrollArea>
            <p v-else class="empty-state">Aucune offrande pour cette catégorie sur la période.</p>
          </DcFrostPanel>
        </div>
      </section>

      <DcFrostPanel v-if="craftOpen && craftPlan" as="aside" class="workspace-panel craft-panel" :style="{ '--dc-surface-radius': 'var(--dc-radius-envelope)' }">
        <header class="panel-heading"><div><p class="section-eyebrow">FABRICATION</p><h2>Plan de craft</h2></div><div class="panel-heading-actions"><span class="count-badge">{{ formatQuantity(craftDoneCount) }}/{{ formatQuantity(craftLines.length) }}</span><DcAction aria-label="Fermer le plan" title="Fermer le plan" @click="craftOpen = false"><span class="material-icons" aria-hidden="true">close</span></DcAction></div></header>
        <div class="craft-sections">
          <section v-for="section in craftSections" :key="section.key" class="craft-section" :style="{ '--quantity-total-width': craftQuantityTotalWidth(section.lines), '--owned-input-width': craftQuantityInputWidth(section.lines) }">
            <header class="category-heading"><h3>{{ section.title }}</h3><span>{{ formatQuantity(section.lines.filter(craftLineDone).length) }}/{{ formatQuantity(section.lines.length) }}</span></header>
            <DcScrollArea :label="section.title" :gap="8" class="craft-list"><p v-if="!section.lines.length" class="empty-state">Aucun item.</p>
              <article v-for="line in section.lines" :key="line.line_key" class="craft-row" :class="{ done: craftLineDone(line) }" :data-progress="craftLineProgress(line)" :data-quantity="line.quantity">
                <DcCheckControl :model-value="craftLineChecked(line)" :aria-label="`Ligne de craft terminée : ${line.name}`" @update:model-value="setCraftChecked(line, $event)" />
                <div class="quantity-control"><DcField class="owned-input" type="number" variant="text" min="0" :max="line.quantity" :model-value="craftLineProgress(line)" data-wheel-kind="craft" :data-line-key="line.line_key" aria-label="Quantité validée" @change="changeCraftOwned(line, Number(($event.target as HTMLInputElement).value))" /><span class="quantity-total">/ {{ formatQuantity(line.quantity) }}</span></div>
                <DcItemAction class="item-identity" @click="openItem(line.item_id)"><template #media><img v-if="imageUrl(line.image_path, line.item_id)" :src="imageUrl(line.image_path, line.item_id)" alt=""><span v-else class="material-icons" aria-hidden="true">inventory_2</span></template>{{ line.name }}<template #metadata>{{ line.raw_type }}</template></DcItemAction>
              </article>
            </DcScrollArea>
          </section>
        </div>
      </DcFrostPanel>
      <DcAction v-else class="craft-launch" variant="text" :disabled="!entries.length || working" @click="prepareCraftPlan"><span class="material-icons" aria-hidden="true">construction</span><span>Préparer le craft · {{ formatQuantity(entries.length) }}</span></DcAction>
    </section>
  </main>
</template>
