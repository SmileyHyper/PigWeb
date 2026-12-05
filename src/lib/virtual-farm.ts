type Row = Record<string, any>;
type Listener = (value: any) => void;
type FirebaseWriteMode = 'set' | 'update';

const STORAGE_KEY = 'swine-farm-virtual-state-v2';
const now = Date.now();
const initial: Record<string, any> = {
  system: {
    feedLevel: 100,
    feedDistance: 5,
    feederStatus: 'RUNNING',
    feederStatusReason: 'NORMAL',
    rinseStatus: 'RUNNING',
    pumpStatus: 'ON',
    systemStatus: 'ONLINE',
    wifiStatus: 'CONNECTED',
    firebaseStatus: 'CONNECTED',
    gsmStatus: 'CONNECTED',
    lastFeeding: now,
    lastRinse: now,
    updatedAt: now,
    lastSeen: now,
  },
  feedingSchedules: {
    'virtual-morning': { time: '06:00', duration: 10, enabled: true, createdAt: now },
    'virtual-midday': { time: '12:15', duration: 12, enabled: true, createdAt: now },
    'virtual-evening': { time: '17:45', duration: 10, enabled: true, createdAt: now },
  },
  rinseSchedules: {
    'virtual-morning': { time: '06:15', duration: 30, enabled: true, createdAt: now },
    'virtual-midday': { time: '12:30', duration: 30, enabled: true, createdAt: now },
    'virtual-evening': { time: '18:00', duration: 30, enabled: true, createdAt: now },
  },
  settings: {
    farmerName: 'Farm Manager',
    farmerPhone: '',
    lowFeedThreshold: 20,
    containerHeightCm: 40,
    emptyDistanceCm: 45,
    fullDistanceCm: 5,
    feederMaxRuntimeSec: 15,
    pumpMaxRuntimeSec: 60,
    systemEnabled: true,
    timezone: 'Asia/Manila',
  },
  notifications: {},
  logs: {},
  manualControl: { feed: false, rinse: false },
};

function readStore(): Record<string, any> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...initial, ...JSON.parse(raw) } : structuredClone(initial);
  } catch {
    return structuredClone(initial);
  }
}

let state = readStore();
persist();

const listeners = new Set<{ path: string; callback: Listener; collection: boolean; limit?: number }>();
let busy = false;
let triggeredSchedulesDate = '';
let lastCheckedScheduleMinute = -1;
const triggeredSchedules = new Set<string>();
let firebaseWriter: ((path: string, value: unknown, mode: FirebaseWriteMode) => void) | undefined;

function publish(path: string, value: unknown, mode: FirebaseWriteMode = 'update') {
  try {
    firebaseWriter?.(path, value, mode);
  } catch {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('farm-firebase-sync-error'));
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* Browser storage may be unavailable. */
  }
}

function getPath(path: string): any {
  return path.split('/').filter(Boolean).reduce((value, key) => value?.[key], state);
}

function emit() {
  for (const item of listeners) {
    const value = getPath(item.path);
    if (item.collection) {
      const rows = value && typeof value === 'object' ? Object.entries(value).map(([id, row]) => ({ ...(row as Row), id })) : [];
      item.callback(item.limit ? rows.sort((a, b) => (b.timestamp ?? b.createdAt ?? 0) - (a.timestamp ?? a.createdAt ?? 0)).slice(0, item.limit) : rows);
    } else item.callback(value ?? null);
  }
}

function ensureParent(path: string[]) {
  let node = state;
  for (const key of path.slice(0, -1)) node = node[key] ??= {};
  return node;
}

function setPath(path: string, value: any) {
  const bits = path.split('/').filter(Boolean);
  if (!bits.length) return;
  const parent = ensureParent(bits);
  if (value === null) delete parent[bits.at(-1)!];
  else parent[bits.at(-1)!] = value;
}

function log(title: string, message: string, category = 'System', priority = 'INFO') {
  const id = `record-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  state.notifications[id] = { title, message, category, priority, read: false, timestamp: Date.now() };
  state.logs[id] = { type: 'DEVICE', category, action: title, message, status: 'SUCCESS', timestamp: Date.now() };
  publish(`/notifications/${id}`, state.notifications[id]);
  publish(`/logs/${id}`, state.logs[id]);
}

function patchPath(path: string, value: Record<string, any>) {
  const target = getPath(path);
  if (target && typeof target === 'object') Object.assign(target, value);
  else setPath(path, value);
}

export function subscribeVirtualPath<T>(path: string, callback: (value: T | null) => void) {
  const entry = { path: path.replace(/^\//, ''), callback: callback as Listener, collection: false };
  listeners.add(entry);
  callback(getPath(entry.path) ?? null);
  return () => listeners.delete(entry);
}

export function subscribeVirtualCollection<T extends Row>(path: string, callback: (rows: Array<T & { id: string }>) => void, limit?: number) {
  const entry = { path: path.replace(/^\//, ''), callback: callback as Listener, collection: true, limit };
  listeners.add(entry);
  emitOne(entry);
  return () => listeners.delete(entry);
}

function emitOne(item: { path: string; callback: Listener; collection: boolean; limit?: number }) {
  const value = getPath(item.path);
  const rows = value && typeof value === 'object' ? Object.entries(value).map(([id, row]) => ({ ...(row as Row), id })) : [];
  item.callback(item.limit ? rows.sort((a, b) => (b.timestamp ?? b.createdAt ?? 0) - (a.timestamp ?? a.createdAt ?? 0)).slice(0, item.limit) : rows);
}

export async function virtualReadCollection<T extends Row>(path: string) {
  return Object.entries(getPath(path) ?? {}).map(([id, row]) => ({ ...(row as T), id }));
}

export function virtualCreateKey(path: string) {
  return `${path.replaceAll('/', '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function virtualAdd<T>(path: string, value: T) {
  const id = virtualCreateKey(path);
  setPath(`${path}/${id}`, value);
  publish(`${path}/${id}`, value, 'set');
  persist();
  emit();
  return id;
}

export async function virtualSet(path: string, value: any) {
  setPath(path, value);
  publish(path, value, 'set');
  persist();
  emit();
}

export async function virtualUpdate(path: string, value: Record<string, any>) {
  patchPath(path, value);
  publish(path, value, 'update');
  persist();
  emit();
}

export async function virtualRemove(path: string) {
  setPath(path, null);
  publish(path, null, 'set');
  persist();
  emit();
}

export async function virtualUpdateMultiple(values: Record<string, any>) {
  for (const [path, value] of Object.entries(values)) setPath(path, value);
  publish('', values, 'update');
  persist();
  emit();
}

export function virtualConnected(callback: (connected: boolean) => void) {
  callback(true);
  return () => undefined;
}

export function hydrateVirtualPath(path: string, value: unknown, replaceEmpty = false) {
  if (value === null || value === undefined) {
    if (replaceEmpty) setPath(path, null);
  } else if (['system', 'settings', 'manualControl'].includes(path) && typeof value === 'object') {
    Object.assign(state[path] ??= {}, value);
  } else setPath(path, value);
  persist();
  emit();
}

export function getVirtualPath(path: string) {
  return getPath(path);
}

export function setVirtualFirebaseWriter(writer?: (path: string, value: unknown, mode: FirebaseWriteMode) => void) {
  firebaseWriter = writer;
}

export function restockFeedLevel() {
  state.system.feedLevel = 100;
  state.system.feedDistance = 5;
  state.system.updatedAt = state.system.lastSeen = Date.now();
  persist();
  emit();
  publish('/system', state.system);
}

export function syncVirtualFarmToFirebase() {
  for (const path of ['system', 'feedingSchedules', 'rinseSchedules', 'settings', 'notifications', 'logs', 'manualControl']) {
    publish(`/${path}`, getPath(path), 'update');
  }
}

export function startVirtualOperation(key: 'feed' | 'rinse') {
  return beginOperation(key, 4.5, true);
}

function beginOperation(key: 'feed' | 'rinse', durationSeconds: number, manual: boolean) {
  if (busy) return false;
  busy = true;
  state.manualControl[key] = true;
  const isFeed = key === 'feed';
  state.system[isFeed ? 'feederStatus' : 'rinseStatus'] = 'RUNNING';
  if (!isFeed) state.system.pumpStatus = 'ON';
  else consumeFeed();
  log(
    manual ? (isFeed ? 'Manual feeding started' : 'Manual rinse started') : (isFeed ? 'Feeding started' : 'Rinse started'),
    manual
      ? `${isFeed ? 'Feeder' : 'Rinse pump'} started by a manual control request.`
      : `Scheduled ${isFeed ? 'feeding' : 'rinse'} cycle started.`,
    manual ? 'Manual Control' : (isFeed ? 'Feeding' : 'Rinse System'),
    manual ? 'SUCCESS' : 'INFO'
  );
  publish('/manualControl', state.manualControl);
  publish('/system', state.system);
  persist();
  emit();
  window.setTimeout(() => finishOperation(key), Math.max(1, durationSeconds) * 1000);
  return true;
}

function finishOperation(key: 'feed' | 'rinse') {
  const isFeed = key === 'feed';
  state.manualControl[key] = false;
  state.system[isFeed ? 'feederStatus' : 'rinseStatus'] = 'IDLE';
  if (isFeed) state.system.lastFeeding = Date.now();
  else {
    state.system.pumpStatus = 'OFF';
    state.system.lastRinse = Date.now();
  }
  log(
    isFeed ? 'Feeding completed' : 'Rinse completed',
    `${isFeed ? 'Feeding' : 'Rinse'} cycle completed successfully.`,
    isFeed ? 'Feeding' : 'Rinse System',
    'SUCCESS'
  );
  state.system.updatedAt = state.system.lastSeen = Date.now();
  busy = false;
  publish('/system', state.system);
  publish('/manualControl', state.manualControl);
  persist();
  emit();
}

function consumeFeed() {
  const currentLevel = Number(state.system.feedLevel);
  if (!Number.isFinite(currentLevel) || currentLevel < 0) return;

  state.system.feedLevel = Math.max(0, currentLevel - 2 - Math.floor(Math.random() * 2));
  const fullDistance = Number(state.settings.fullDistanceCm ?? 5);
  const emptyDistance = Number(state.settings.emptyDistanceCm ?? 45);
  state.system.feedDistance = Math.round(
    fullDistance + ((100 - state.system.feedLevel) / 100) * (emptyDistance - fullDistance),
  );
  state.system.feederStatusReason = state.system.feedLevel <= Number(state.settings.lowFeedThreshold ?? 20)
    ? 'LOW'
    : state.system.feedLevel >= 100
      ? 'FULL'
      : 'NORMAL';
}

function scheduleMinute(time: unknown) {
  if (typeof time !== 'string') return -1;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : -1;
}

// Check scheduled routines every second and run each enabled schedule once per day.
if (typeof window !== 'undefined') {
  window.setInterval(() => {
    const now = Date.now();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? '';
    const currentDate = `${part('year')}-${part('month')}-${part('day')}`;
    const currentMinute = Number(part('hour')) * 60 + Number(part('minute'));

    if (triggeredSchedulesDate !== currentDate) {
      triggeredSchedulesDate = currentDate;
      triggeredSchedules.clear();
      lastCheckedScheduleMinute = currentMinute - 1;
    }

    state.system.updatedAt = state.system.lastSeen = now;
    if (!state.settings.systemEnabled) {
      lastCheckedScheduleMinute = currentMinute;
      return;
    }
    if (busy) return;

    const scheduledOperations: Array<{ key: 'feed' | 'rinse'; id: string; schedule: Row }> = [
      ...Object.entries(state.feedingSchedules || {}).map(([id, schedule]) => ({ key: 'feed' as const, id, schedule: schedule as Row })),
      ...Object.entries(state.rinseSchedules || {}).map(([id, schedule]) => ({ key: 'rinse' as const, id, schedule: schedule as Row })),
    ];
    const due = scheduledOperations.find(({ key, id, schedule }) => {
      const scheduledMinute = scheduleMinute(schedule.time);
      return schedule.enabled
        && scheduledMinute > lastCheckedScheduleMinute
        && scheduledMinute <= currentMinute
        && !triggeredSchedules.has(`${key}:${id}`);
    });

    if (due) {
      const started = beginOperation(due.key, Number(due.schedule.duration) || (due.key === 'feed' ? 10 : 30), false);
      if (started) {
        triggeredSchedules.add(`${due.key}:${due.id}`);
        return;
      }
    }
    lastCheckedScheduleMinute = currentMinute;

    if (
      state.system.feedLevel <= state.settings.lowFeedThreshold &&
      !Object.values(state.notifications).some((item: any) => item.title === 'Low Feed Level' && !item.read)
    ) {
      log('Low Feed Level', `Feed level is ${state.system.feedLevel}%, below the configured threshold.`, 'Feeding', 'WARNING');
    }

    publish('/system', state.system);
    persist();
    emit();
  }, 1000);
}
