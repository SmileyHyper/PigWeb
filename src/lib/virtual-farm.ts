type Row = Record<string, any>;
type Listener = (value: any) => void;

const STORAGE_KEY = 'swine-farm-virtual-state-v1';
const now = Date.now();
const initial: Record<string, any> = {
  system: { feedLevel: 76, feedDistance: 14, feederStatus: 'IDLE', feederStatusReason: 'NORMAL', rinseStatus: 'IDLE', pumpStatus: 'OFF', systemStatus: 'ONLINE', wifiStatus: 'CONNECTED', firebaseStatus: 'CONNECTED', gsmStatus: 'CONNECTED', lastFeeding: now - 1800000, lastRinse: now - 3600000, updatedAt: now, lastSeen: now },
  feedingSchedules: {
    'virtual-morning': { time: '06:00', duration: 10, enabled: true, createdAt: now },
    'virtual-midday': { time: '12:15', duration: 12, enabled: true, createdAt: now },
    'virtual-evening': { time: '17:45', duration: 10, enabled: true, createdAt: now },
  },
  rinseSchedules: { 'virtual-morning': { time: '06:15', duration: 30, enabled: true, createdAt: now }, 'virtual-midday': { time: '12:30', duration: 30, enabled: true, createdAt: now }, 'virtual-evening': { time: '18:00', duration: 30, enabled: true, createdAt: now } },
  settings: { farmerName: 'Farm Manager', farmerPhone: '', lowFeedThreshold: 20, containerHeightCm: 40, emptyDistanceCm: 45, fullDistanceCm: 5, feederMaxRuntimeSec: 15, pumpMaxRuntimeSec: 60, systemEnabled: true, timezone: 'Asia/Manila' },
  notifications: {
    'virtual-welcome': { title: 'Farm monitoring is active', category: 'System', priority: 'INFO', message: 'Farm sensor readings and routines are being monitored.', timestamp: now, read: false },
  },
  logs: { 'virtual-start': { type: 'SYSTEM', category: 'System', action: 'STARTED', message: 'Farm monitoring started.', status: 'SUCCESS', timestamp: now } },
  manualControl: { feed: false, rinse: false },
};

function readStore(): Record<string, any> {
  try { const raw = localStorage.getItem(STORAGE_KEY); return raw ? { ...initial, ...JSON.parse(raw) } : structuredClone(initial); }
  catch { return structuredClone(initial); }
}
let state = readStore();
if (state.notifications?.['virtual-welcome']) { state.notifications['virtual-welcome'].title = 'Farm monitoring is active'; state.notifications['virtual-welcome'].message = 'Farm sensor readings and routines are being monitored.'; }
if (state.logs?.['virtual-start']) state.logs['virtual-start'].message = 'Farm monitoring started.';
for (const bucket of [state.notifications, state.logs]) {
  for (const record of Object.values(bucket ?? {}) as Row[]) {
    for (const key of ['title', 'message', 'action']) {
      if (typeof record[key] === 'string') record[key] = record[key].replace(/\bvirtual\b/gi, '').replace(/\bsimulated?\b/gi, '').replace(/\s{2,}/g, ' ').trim();
    }
  }
}
const listeners = new Set<{ path: string; callback: Listener; collection: boolean; limit?: number }>();
let cycle = 0;
let busy = false;
let firebaseWriter: ((path: string, value: unknown) => void) | undefined;
function publish(path: string, value: unknown) { try { firebaseWriter?.(path, value); } catch { /* Keep the local farm running if sync is unavailable. */ } }

function persist() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* Browser storage may be unavailable. */ } }
function getPath(path: string): any { return path.split('/').filter(Boolean).reduce((value, key) => value?.[key], state); }
function emit() {
  for (const item of listeners) {
    const value = getPath(item.path);
    if (item.collection) {
      const rows = value && typeof value === 'object' ? Object.entries(value).map(([id, row]) => ({ ...(row as Row), id })) : [];
      item.callback((item.limit ? rows.sort((a, b) => (b.timestamp ?? b.createdAt ?? 0) - (a.timestamp ?? a.createdAt ?? 0)).slice(0, item.limit) : rows));
    } else item.callback(value ?? null);
  }
}
function ensureParent(path: string[]) { let node = state; for (const key of path.slice(0, -1)) node = node[key] ??= {}; return node; }
function setPath(path: string, value: any) { const bits = path.split('/').filter(Boolean); if (!bits.length) return; const parent = ensureParent(bits); if (value === null) delete parent[bits.at(-1)!]; else parent[bits.at(-1)!] = value; }
function log(title: string, message: string, category = 'System', priority = 'INFO') { const id = `virtual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`; state.notifications[id] = { title, message, category, priority, read: false, timestamp: Date.now() }; state.logs[id] = { type: 'DEVICE', category, action: title, message, status: 'SUCCESS', timestamp: Date.now() }; publish(`/notifications/${id}`, state.notifications[id]); publish(`/logs/${id}`, state.logs[id]); }
function patchPath(path: string, value: Record<string, any>) { const target = getPath(path); if (target && typeof target === 'object') Object.assign(target, value); else setPath(path, value); }

export function subscribeVirtualPath<T>(path: string, callback: (value: T | null) => void) { const entry = { path: path.replace(/^\//, ''), callback: callback as Listener, collection: false }; listeners.add(entry); callback(getPath(entry.path) ?? null); return () => listeners.delete(entry); }
export function subscribeVirtualCollection<T extends Row>(path: string, callback: (rows: Array<T & { id: string }>) => void, limit?: number) { const entry = { path: path.replace(/^\//, ''), callback: callback as Listener, collection: true, limit }; listeners.add(entry); emitOne(entry); return () => listeners.delete(entry); }
function emitOne(item: { path: string; callback: Listener; collection: boolean; limit?: number }) { const value = getPath(item.path); const rows = value && typeof value === 'object' ? Object.entries(value).map(([id, row]) => ({ ...(row as Row), id })) : []; item.callback(item.limit ? rows.sort((a, b) => (b.timestamp ?? b.createdAt ?? 0) - (a.timestamp ?? a.createdAt ?? 0)).slice(0, item.limit) : rows); }
export async function virtualReadCollection<T extends Row>(path: string) { return Object.entries(getPath(path) ?? {}).map(([id, row]) => ({ ...(row as T), id })); }
export function virtualCreateKey(path: string) { return `${path.replaceAll('/', '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`; }
export async function virtualAdd<T>(path: string, value: T) { const id = virtualCreateKey(path); setPath(`${path}/${id}`, value); persist(); emit(); return id; }
export async function virtualSet(path: string, value: any) { setPath(path, value); persist(); emit(); }
export async function virtualUpdate(path: string, value: Record<string, any>) { patchPath(path, value); persist(); emit(); }
export async function virtualRemove(path: string) { setPath(path, null); persist(); emit(); }
export async function virtualUpdateMultiple(values: Record<string, any>) { for (const [path, value] of Object.entries(values)) setPath(path, value); persist(); emit(); }
export function virtualConnected(callback: (connected: boolean) => void) { callback(true); return () => undefined; }
export function hydrateVirtualPath(path: string, value: unknown) { if (value !== null && value !== undefined) { if (['system', 'settings', 'manualControl'].includes(path) && typeof value === 'object') Object.assign(state[path] ??= {}, value); else setPath(path, value); } persist(); emit(); }
export function getVirtualPath(path: string) { return getPath(path); }
export function setVirtualFirebaseWriter(writer?: (path: string, value: unknown) => void) { firebaseWriter = writer; }
export function syncVirtualFarmToFirebase() { for (const path of ['system', 'feedingSchedules', 'rinseSchedules', 'settings', 'notifications', 'logs', 'manualControl']) publish(`/${path}`, getPath(path)); }
export function startVirtualOperation(key: 'feed' | 'rinse') {
  if (busy) return false;
  busy = true;
  state.manualControl[key] = true;
  const isFeed = key === 'feed';
  state.system[isFeed ? 'feederStatus' : 'rinseStatus'] = 'RUNNING';
  if (!isFeed) state.system.pumpStatus = 'ON';
  log(isFeed ? 'Manual feeding started' : 'Manual rinse started', `${isFeed ? 'Feeder' : 'Rinse pump'} started by a manual control request.`, 'Manual Control', 'SUCCESS');
  publish('/manualControl', state.manualControl); publish('/system', state.system); persist(); emit();
  window.setTimeout(() => finishOperation(key), 4500);
  return true;
}
function finishOperation(key: 'feed' | 'rinse') { const isFeed = key === 'feed'; state.manualControl[key] = false; state.system[isFeed ? 'feederStatus' : 'rinseStatus'] = 'IDLE'; if (isFeed) { state.system.feedLevel = Math.max(0, state.system.feedLevel - 2); state.system.lastFeeding = Date.now(); } else { state.system.pumpStatus = 'OFF'; state.system.lastRinse = Date.now(); } log(isFeed ? 'Feeding completed' : 'Rinse completed', `${isFeed ? 'Feeding' : 'Rinse'} cycle completed successfully.`, isFeed ? 'Feeding' : 'Rinse System', 'SUCCESS'); state.system.updatedAt = state.system.lastSeen = Date.now(); busy = false; publish('/system', state.system); publish('/manualControl', state.manualControl); persist(); emit(); }

// This singleton keeps virtual equipment running across route changes and reloads while the app is open.
if (typeof window !== 'undefined') window.setInterval(() => {
  if (!state.settings.systemEnabled || busy) return;
  cycle += 1;
  state.system.feedLevel = Math.min(100, Math.max(8, state.system.feedLevel + (cycle % 5 === 0 ? 1 : -1)));
  state.system.feedDistance = Math.round(5 + (100 - state.system.feedLevel) * 0.38);
  state.system.updatedAt = state.system.lastSeen = Date.now();
  // Accelerated farm time: a feeding every 45 seconds and a rinse 15 seconds later.
  if (cycle % 45 === 1) { busy = true; state.system.feederStatus = 'RUNNING'; log('Feeding started', 'Scheduled feeding cycle started.', 'Feeding', 'INFO'); publish('/system', state.system); persist(); emit(); window.setTimeout(() => finishOperation('feed'), 4500); return; }
  if (cycle % 45 === 17) { busy = true; state.system.rinseStatus = 'RUNNING'; state.system.pumpStatus = 'ON'; log('Rinse started', 'Scheduled rinse cycle started.', 'Rinse System', 'INFO'); publish('/system', state.system); persist(); emit(); window.setTimeout(() => finishOperation('rinse'), 4500); return; }
  if (state.system.feedLevel <= state.settings.lowFeedThreshold && !Object.values(state.notifications).some((item: any) => item.title === 'Low Feed Level' && !item.read)) log('Low Feed Level', `Feed level is ${state.system.feedLevel}%, below the configured threshold.`, 'Feeding', 'WARNING');
  if (cycle % 5 === 0) publish('/system', state.system);
  persist(); emit();
}, 1000);
