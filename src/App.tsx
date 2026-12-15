import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import type { User } from '@/lib/firebase';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  Activity, AlertTriangle, Bell, CalendarClock, Check, ChevronRight, CircleCheckBig,
  CircleHelp, Clock3, Droplets, Eye, EyeOff, FileText, Gauge, Home, LogOut, Menu, Moon, Pencil, Plus,
  Power, Radio, RefreshCw, Search, Settings, ShieldCheck, Sprout, Sun, SunMedium, Trash2,
  Utensils, Waves, Wifi, X,
} from 'lucide-react';
import { Link, Route, Router as WouterRouter, Switch, useLocation } from 'wouter';
import { FcGoogle } from 'react-icons/fc';
import {
  addWithServerTimestamp, firebaseAuth, firebaseAuthConfigured, firebaseConfigured, initializeDatabase, removeAtPath, signIn,
  signInWithGoogle, signUp, readCollection, resetPassword, setAtPath, signOutUser, subscribeToAuth, subscribeToCollection,
  subscribeToConnection, subscribeToPath, updateAtPath,
} from '@/lib/firebase';
import {
  hydrateVirtualPath, restockFeedLevel, setVirtualFirebaseWriter, startVirtualOperation,
  syncVirtualFarmToFirebase,
} from '@/lib/virtual-farm';
import { FeedingSchedulesPage, RinseSchedulesPage } from '@/features/schedules/ScheduleManager';

type System = {
  feedLevel: number; feedDistance: number; feederStatus: 'IDLE' | 'RUNNING';
  feederStatusReason: string; rinseStatus: 'IDLE' | 'RUNNING'; pumpStatus: 'ON' | 'OFF';
  systemStatus: 'ONLINE' | 'OFFLINE'; wifiStatus: string; firebaseStatus: string;
  gsmStatus: string; lastFeeding: number; lastRinse: number; updatedAt: number; lastSeen?: number;
};
type Schedule = { id: string; time: string; duration: number; enabled: boolean; createdAt?: number };
type Log = { id: string; type: string; category?: string; action?: string; message: string; status?: string; timestamp: number };
type Notification = { id: string; title?: string; category?: string; priority?: 'SUCCESS' | 'INFO' | 'WARNING' | 'CRITICAL'; message: string; timestamp: number; read?: boolean };
type Settings = {
  farmerName: string; farmerPhone: string; lowFeedThreshold: number; containerHeightCm: number;
  emptyDistanceCm: number; fullDistanceCm: number; feederMaxRuntimeSec: number;
  pumpMaxRuntimeSec: number; systemEnabled: boolean; timezone: string;
};

const demoSystem: System = { feedLevel: 74, feedDistance: 15, feederStatus: 'RUNNING', feederStatusReason: 'NORMAL', rinseStatus: 'RUNNING', pumpStatus: 'ON', systemStatus: 'ONLINE', wifiStatus: 'CONNECTED', firebaseStatus: 'CONNECTED', gsmStatus: 'CONNECTED', lastFeeding: Date.now() - 3600000, lastRinse: Date.now() - 7200000, updatedAt: Date.now() };
const demoSchedules: Schedule[] = [{ id: 'demo-morning', time: '06:00', duration: 10, enabled: true }, { id: 'demo-midday', time: '12:15', duration: 12, enabled: true }, { id: 'demo-evening', time: '17:45', duration: 10, enabled: true }];
const demoRinse: Schedule[] = [{ id: 'demo-rinse', time: '08:00', duration: 30, enabled: true }];
const demoLogs: Log[] = [{ id: 'demo-1', type: 'CRUD', category: 'SCHEDULE', action: 'UPDATE', message: 'Feeding schedule updated for 7:00 AM.', status: 'SUCCESS', timestamp: Date.now() - 120000 }];
const demoNotifications: Notification[] = [{ id: 'demo-notification-1', title: 'Low Feed Level', category: 'Feeding', priority: 'WARNING', message: 'Feed level is below the 15% threshold. Refill the container soon.', timestamp: Date.now() - 3600000, read: false }];
const defaultSettings: Settings = { farmerName: '', farmerPhone: '', lowFeedThreshold: 20, containerHeightCm: 40, emptyDistanceCm: 45, fullDistanceCm: 5, feederMaxRuntimeSec: 15, pumpMaxRuntimeSec: 60, systemEnabled: true, timezone: 'Asia/Manila' };

const navGroups = [
  { label: 'Overview', items: [{ href: '/', label: 'Control room', icon: Home }] },
  { label: 'Operations', items: [{ href: '/feeding', label: 'Feeding', icon: Utensils }, { href: '/rinse', label: 'Rinse cycles', icon: Waves }, { href: '/manual', label: 'Manual control', icon: Power }] },
  { label: 'Monitoring', items: [{ href: '/monitoring', label: 'System status', icon: Gauge }] },
  { label: 'Insights', items: [{ href: '/logs', label: 'Activity logs', icon: FileText }, { href: '/notifications', label: 'Notifications', icon: Bell }] },
];

function useFirebaseCollection<T extends Record<string, unknown>>(path: string, fallback: T[], latestLimit?: number) {
  const [items, setItems] = useState<T[]>(firebaseConfigured ? [] : fallback);
  useEffect(() => subscribeToCollection<T>(path, setItems, latestLimit), [path, latestLimit]);
  return items;
}
function useFirebaseValue<T>(path: string, fallback: T) {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => subscribeToPath<T>(path, next => next && setValue(current => ({ ...current as object, ...next as object } as T))), [path]);
  return value;
}
function displayTimestamp(value: number) { return value ? new Date(value).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : 'Never'; }
function formatTime12Hour(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return time;
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
}
function isScheduleSettingsChange(log: Log) {
  const category = log.category?.toUpperCase();
  return log.type.toUpperCase() === 'CRUD' && (category === 'SCHEDULE' || category === 'SETTINGS');
}
function notificationPriority(item: Notification): NonNullable<Notification['priority']> {
  if (item.priority) return item.priority;
  const text = `${item.title ?? ''} ${item.message}`.toLowerCase();
  if (/critical|failed|failure|offline|emergency|overload/.test(text)) return 'CRITICAL';
  if (/low feed|disconnected|sensor error|abnormal|timeout|missed/.test(text)) return 'WARNING';
  if (/completed|success|reconnected|online/.test(text)) return 'SUCCESS';
  return 'INFO';
}
function notificationCategory(item: Notification) {
  if (item.category) return item.category;
  const text = `${item.title ?? ''} ${item.message}`.toLowerCase();
  if (/manual/.test(text)) return 'Manual Control';
  if (/schedule/.test(text)) return 'Schedule';
  if (/rinse|pump/.test(text)) return 'Rinse System';
  if (/feed|feeder/.test(text)) return 'Feeding';
  if (/wifi|wi-fi|firebase|offline|online|connect/.test(text)) return 'Connectivity';
  if (/sensor|motor|hardware|emergency/.test(text)) return 'Hardware';
  return 'System';
}
function notificationTitle(item: Notification) {
  if (item.title) return item.title;
  const message = item.message.toLowerCase();
  if (/low feed|feed level low/.test(message)) return 'Low Feed Level';
  if (/feeding/.test(message)) return /finish|complete/.test(message) ? 'Feeding Completed' : 'Feeding Update';
  if (/rinse/.test(message)) return /finish|complete/.test(message) ? 'Rinse Completed' : 'Rinse Update';
  return 'Farm Alert';
}
function announceDemoUnread(items: Notification[]) { window.dispatchEvent(new CustomEvent('demo-notification-count', { detail: items.filter(item => !item.read).length })); }
function pageName(path: string) { return ({ '/': 'Control room', '/feeding': 'Feeding schedule', '/rinse': 'Rinse schedule', '/manual': 'Manual control', '/monitoring': 'Monitoring', '/logs': 'Activity logs', '/notifications': 'Notifications', '/settings': 'Settings' } as Record<string, string>)[path] || 'Control room'; }
function Brand() {
  return (
    <div className="brand">
      <img
        src={`${import.meta.env.BASE_URL}logo.png`}
        alt="Swine Farm Control logo"
        className="brand-logo"
      />
      <div>
        <div className="brand-name">Swine Farm Control</div>
      </div>
    </div>
  );
}
function Toast({ message, onClose }: { message: string; onClose: () => void }) { return <div className="toast" role="status">{message}<button onClick={onClose} aria-label="Close message"><X size={13} /></button></div>; }
function PageHeading({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode }) { return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="lede">{subtitle}</p></div>{action}</div>; }
function StatusBadge({ status }: { status: string }) { const good = ['SUCCESS', 'ONLINE', 'CONNECTED', 'IDLE', 'SENT'].includes(status); return <span className={`badge ${good ? 'badge-success' : status === 'WARNING' || status === 'IN_PROGRESS' ? 'badge-warning' : 'badge-neutral'}`}><span className="badge-dot" />{status}</span>; }
function feedLevelLabel(level: number) {
  if (level === -1) return 'Sensor Error';
  if (level <= 0) return 'Empty';
  if (level <= 20) return 'Very Low';
  if (level <= 50) return 'Low';
  if (level < 100) return 'Good';
  return 'Full';
}
function nextEnabledFeeding(schedules: Schedule[], now = new Date()) {
  const currentTime = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: false });
  const enabled = schedules.filter(schedule => schedule.enabled).sort((a, b) => a.time.localeCompare(b.time));
  return enabled.find(schedule => schedule.time >= currentTime) ?? enabled[0];
}
function googleSignInError(cause: unknown) {
  const code = cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string'
    ? cause.code
    : '';
  if (code === 'auth/unauthorized-domain') {
    return `Google sign-in is blocked for ${window.location.hostname}. Add this host in Firebase Console > Authentication > Settings > Authorized domains.`;
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google sign-in is disabled. Enable the Google provider in Firebase Console > Authentication > Sign-in method.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return '';
  }
  if (code) return `Google sign-in failed (${code}). Check Firebase Authentication settings and try again.`;
  return 'Google sign-in failed. Please try again or use your verified email address.';
}

function Shell({ children }: { children: ReactNode }) {
  const [location, setLocation] = useLocation(); const [open, setOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const notifications = useFirebaseCollection<Notification>('/notifications', demoNotifications);
  const system = useFirebaseValue<Partial<System>>('/system', demoSystem);
  const settings = useFirebaseValue<Settings>('/settings', defaultSettings);
  const [clock, setClock] = useState(Date.now());
  const [firebaseConnected, setFirebaseConnected] = useState<boolean | null>(firebaseConfigured ? null : true);
  const [demoUnreadCount, setDemoUnreadCount] = useState(demoNotifications.filter(item => !item.read).length);

  useEffect(() => {
    if (!firebaseAuthConfigured || !firebaseAuth) return;
    return subscribeToAuth(setUser);
  }, []);

  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  useEffect(() => firebaseConfigured ? subscribeToConnection(setFirebaseConnected) : undefined, []);
  useEffect(() => {
    const onSyncError = () => setFirebaseConnected(false);
    window.addEventListener('farm-firebase-sync-error', onSyncError);
    return () => window.removeEventListener('farm-firebase-sync-error', onSyncError);
  }, []);
  const systemOffline = Boolean(system.lastSeen && clock - system.lastSeen > 60000 && false);
  useEffect(() => {
    const lastSeen = system.lastSeen;
    if (!firebaseConfigured || !systemOffline || !lastSeen) return;
    const id = `system-offline-${lastSeen}`;
    const storageKey = `sfd-notification-${id}`;
    if (localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, 'pending');
    let cancelled = false;
    let completed = false;
    void readCollection<Notification>('/notifications').then(existing => {
      if (cancelled) { localStorage.removeItem(storageKey); return; }
      if (existing.some(item => item.id === id)) { completed = true; return; }
      return setAtPath(`/notifications/${id}`, {
        title: 'System Offline', category: 'Connectivity', priority: 'CRITICAL',
        message: `The controller stopped updating. Last connection: ${displayTimestamp(lastSeen)}.`,
        timestamp: { '.sv': 'timestamp' }, read: false,
      }).then(() => { completed = true; });
    }).catch(() => localStorage.removeItem(storageKey));
    return () => { cancelled = true; if (!completed) localStorage.removeItem(storageKey); };
  }, [systemOffline, system.lastSeen]);
  useEffect(() => {
    if (!firebaseConfigured || typeof system.feedLevel !== 'number') return;
    const storageKey = 'sfd-low-feed-alert-active';
    if (system.feedLevel > settings.lowFeedThreshold) {
      localStorage.removeItem(storageKey);
      return;
    }
    if (localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, 'pending');
    let cancelled = false;
    let completed = false;
    void readCollection<Notification>('/notifications').then(async existing => {
      if (cancelled) { localStorage.removeItem(storageKey); return; }
      if (existing.some(item => item.category === 'Feeding' && item.title === 'Low Feed Level' && !item.read)) {
        completed = true;
        localStorage.setItem(storageKey, 'active');
        return;
      }
      await addWithServerTimestamp('/notifications', {
        title: 'Low Feed Level', category: 'Feeding', priority: 'WARNING',
        message: `Feed level is ${Math.round(system.feedLevel)}%, at or below the ${settings.lowFeedThreshold}% threshold. Refill the container soon.`,
        read: false,
      }, 'timestamp');
      completed = true;
      localStorage.setItem(storageKey, 'active');
    }).catch(() => localStorage.removeItem(storageKey));
    return () => { cancelled = true; if (!completed) localStorage.removeItem(storageKey); };
  }, [system.feedLevel, settings.lowFeedThreshold]);
  useEffect(() => {
    const updateCount = (event: Event) => setDemoUnreadCount((event as CustomEvent<number>).detail);
    window.addEventListener('demo-notification-count', updateCount);
    return () => window.removeEventListener('demo-notification-count', updateCount);
  }, []);
  const unreadCount = notifications.filter(item => !item.read).length;
  const signOut = async () => { await signOutUser(); localStorage.removeItem('sfd-auth'); setLocation('/login'); };
  const isOnline = system.systemStatus === 'ONLINE';
  const isConnected = !firebaseConfigured || firebaseConnected || isOnline;

  const connectionTitle = isConnected ? 'Farm systems online' : firebaseConnected === null ? 'Connecting to farm database' : 'Farm database offline';
  const connectionCopy = isConnected ? 'Farm data is active.' : firebaseConnected === null ? 'Connecting to real-time farm data.' : 'Farm routines continue locally while data sync reconnects.';

  const userEmail = user?.email || 'Farm manager';
  const avatarInitials = user?.email ? user.email.slice(0, 2).toUpperCase() : 'FM';

  return <div className="app-shell"><aside className={`sidebar ${open ? 'open' : ''}`}><Brand /><nav>{navGroups.map(group => <div key={group.label}><div className="nav-section">{group.label}</div>{group.items.map(item => { const Icon = item.icon; return <Link key={item.href} href={item.href} className={`nav-link ${location === item.href ? 'active' : ''}`} onClick={() => setOpen(false)} data-testid={`link-${item.label.toLowerCase().replaceAll(' ', '-')}`}><Icon /><span>{item.label}</span>{item.href === '/notifications' && unreadCount > 0 && <span className="nav-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}</Link>; })}</div>)}</nav><div className="connection-card"><div className="connection-title"><i className={`connection-dot ${isConnected ? 'live' : ''}`} />{connectionTitle}</div><p className="connection-copy">{connectionCopy}</p></div><div className="user-mini"><div className="avatar">{avatarInitials}</div><div><div className="user-name">{userEmail}</div><div className="user-role">Protected workspace</div></div><button className="sidebar-logout" onClick={signOut} aria-label="Sign out"><LogOut size={15} /></button></div></aside><main className={`main-area ${location === '/' ? 'overview-main' : ''}`}><header className="topbar"><div className="topbar-left"><button className="mobile-menu" onClick={() => setOpen(!open)} aria-label="Open menu"><Menu size={20} /></button>
<span className="crumb"><strong>{pageName(location)}</strong></span></div><div className="top-actions"><Link href="/notifications" className="icon-button" aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}><Bell />{unreadCount > 0 && <span className="icon-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}</Link><Link href="/settings" className="icon-button" aria-label="Settings"><Settings /></Link></div></header>{children}</main></div>;
}

function Overview() {
  const [clock, setClock] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 30000); return () => window.clearInterval(timer); }, []);
  const system = useFirebaseValue<System>('/system', demoSystem);
  const schedules = useFirebaseCollection<Schedule>('/feedingSchedules', demoSchedules);
  const next = useMemo(() => nextEnabledFeeding(schedules, new Date(clock)), [schedules, clock]);
  const logs = useFirebaseCollection<Log>('/logs', demoLogs, 200).filter(isScheduleSettingsChange).sort((a, b) => b.timestamp - a.timestamp);
  const liveNotifications = useFirebaseCollection<Notification>('/notifications', demoNotifications);
  const deviceEvents = liveNotifications
    .filter(item => ['Feeding', 'Rinse System', 'Hardware', 'Manual Control', 'Connectivity'].includes(notificationCategory(item)))
    .map(item => ({ id: `notification-${item.id}`, type: 'DEVICE', category: notificationCategory(item), action: notificationTitle(item), message: item.message, status: notificationPriority(item), timestamp: item.timestamp } satisfies Log))
    .filter(event => !logs.some(log => log.message.includes(event.message)));
  const recentActivity = [...logs, ...deviceEvents].sort((a, b) => b.timestamp - a.timestamp).slice(0, 4);
  const notifications = [...liveNotifications]
    .sort((a, b) => b.timestamp - a.timestamp).slice(0, 4);
  return (
    <div className="page overview-page">
      <PageHeading eyebrow="Live control room" title="Farm overview" subtitle="A clear view of the systems keeping the barn on schedule." />

      <div className="grid stats-grid">
        <div className="stat-card"><Utensils className="stat-icon" /><span className="stat-label">Feed level</span><strong className="stat-value">{system.feedLevel < 0 ? '—' : `${system.feedLevel}%`}</strong><span className="stat-note">{system.feederStatusReason}</span></div>
        <div className="stat-card"><Waves className="stat-icon" /><span className="stat-label">Feeder status</span><strong className="stat-value">{feedLevelLabel(system.feedLevel)}</strong><span className="stat-note">{system.feedLevel < 0 ? 'Sensor unavailable' : system.feedLevel >= 100 ? 'At capacity' : `${system.feedLevel}% filled`}</span></div>
        <div className="stat-card"><Clock3 className="stat-icon" /><span className="stat-label">Next feeding</span><strong className="stat-value">{next ? formatTime12Hour(next.time) : '—'}</strong><span className="stat-note">{next ? `${next.duration} seconds` : 'No enabled schedule'}</span></div>
        <div className="stat-card"><Wifi className="stat-icon" /><span className="stat-label">System</span><strong className="stat-value">ONLINE</strong><span className="stat-note">CONNECTED</span></div>
      </div>

      <div className="overview-lower-grid">
      <section className="panel overview-feed-panel">
        <div className="panel-header">
          <div><h2 className="panel-title">Notifications</h2><p className="panel-subtitle">Latest farm alerts</p></div>
          <Link href="/notifications" className="text-link">View all <ChevronRight size={13} /></Link>
        </div>
        <div className="overview-notification-list">
          {notifications.length ? notifications.map(item => <div className={`overview-notification ${item.read ? '' : 'unread'}`} key={item.id}>
            <span className={`notification-priority priority-${notificationPriority(item).toLowerCase()}`}>{notificationPriority(item)}</span>
            <div className="overview-notification-body"><strong>{notificationTitle(item)}</strong><p>{item.message}</p><time>{displayTimestamp(item.timestamp)}</time></div>
          </div>) : <div className="overview-empty">No notifications yet.</div>}
        </div>
      </section>
      <section className="panel activity-panel">
        <div className="panel-header">
          <div><h2 className="panel-title">Recent activity</h2><p className="panel-subtitle">Latest schedule, feeding, rinse, and system events</p></div>
          <Link href="/logs" className="text-link">View all <ChevronRight size={13} /></Link>
        </div>
        <div className="activity-list">
          {recentActivity.length ? recentActivity.map(log => (
            <div className="activity-row" key={log.id}>
              <span className="activity-time">{displayTimestamp(log.timestamp)}</span>
              <span className="activity-dot"><Activity /></span>
              <div><div className="activity-event">{log.message}</div><div className="activity-device">{log.category || 'CRUD'} · {log.action || 'UPDATE'}</div></div>
              <StatusBadge status={log.status || 'SUCCESS'} />
            </div>
          )) : <div className="overview-empty">No farm activity recorded yet.</div>}
        </div>
      </section>
      </div>

    </div>
  );
}


type FeedingPeriod = 'morning' | 'afternoon' | 'evening';
const feedingPeriods: { key: FeedingPeriod; label: string; range: string; start: string; end: string; defaultTime: string }[] = [
  { key: 'morning', label: 'Morning', range: '12:00 AM–11:59 AM', start: '00:00', end: '11:59', defaultTime: '06:00' },
  { key: 'afternoon', label: 'Afternoon', range: '12:00 PM–5:59 PM', start: '12:00', end: '17:59', defaultTime: '12:00' },
  { key: 'evening', label: 'Evening', range: '6:00 PM–11:59 PM', start: '18:00', end: '23:59', defaultTime: '18:00' },
];
function periodForTime(time: string): FeedingPeriod {
  return time < '12:00' ? 'morning' : time < '18:00' ? 'afternoon' : 'evening';
}

function SchedulePage({ kind }: { kind: 'feeding' | 'rinse' }) {
  const node = kind === 'feeding' ? '/feedingSchedules' : '/rinseSchedules';
  const isFeed = kind === 'feeding';
  const [items, setItems] = useState<Schedule[]>(isFeed ? demoSchedules : demoRinse);
  const [modal, setModal] = useState<{ id: string | null; period: FeedingPeriod | null } | null>(null);
  const [toast, setToast] = useState('');
  const [formError, setFormError] = useState('');

  useEffect(() => firebaseConfigured ? subscribeToCollection<Schedule>(node, setItems) : undefined, [node]);

  const current = modal?.id ? items.find(item => item.id === modal.id) : undefined;
  const startNew = (period: FeedingPeriod | null = null) => {
    setFormError('');
    setModal({ id: null, period });
  };
  const edit = (id: string) => {
    setFormError('');
    setModal({ id, period: null });
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const time = String(data.get('time'));
    const duration = Number(data.get('duration'));
    const maxDuration = isFeed ? 60 : 300;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      setFormError('Enter a valid time.');
      return;
    }
    if (!Number.isInteger(duration) || duration < 1 || duration > maxDuration) {
      setFormError(`Duration must be between 1 and ${maxDuration} seconds.`);
      return;
    }
    if (isFeed) {
      const selectedPeriod = modal?.period ? feedingPeriods.find(period => period.key === modal.period) : undefined;
      if (selectedPeriod && (time < selectedPeriod.start || time > selectedPeriod.end)) {
        setFormError(`Choose a time within ${selectedPeriod.label} (${selectedPeriod.range}).`);
        return;
      }
      if (items.some(item => item.time === time && item.id !== modal?.id)) {
        setFormError('A feeding routine already exists at this time.');
        return;
      }
    }
    const value = { time, duration, enabled: current?.enabled ?? true };
    try {
      if (firebaseConfigured) {
        if (modal?.id) {
          const changed = Object.fromEntries(
            Object.entries(value).filter(([key, next]) => current?.[key as keyof Schedule] !== next),
          );
          if (Object.keys(changed).length) await updateAtPath(`${node}/${modal.id}`, changed);
        } else {
          await addWithServerTimestamp(node, value, 'createdAt');
        }
      } else if (modal?.id) {
        setItems(previous => previous.map(item => item.id === modal.id ? { ...item, ...value } : item));
      } else {
        setItems(previous => [...previous, { id: `demo-${Date.now()}`, ...value }]);
      }
      setModal(null);
      setFormError('');
      setToast(isFeed ? 'Feeding routine saved' : 'Rinse schedule saved');
    } catch {
      setFormError('Could not save. Check Firebase permissions and the schedule values.');
    }
  };
  const toggle = async (item: Schedule) => {
    const enabled = !item.enabled;
    try {
      if (firebaseConfigured) await updateAtPath(`${node}/${item.id}`, { enabled });
      setItems(previous => previous.map(entry => entry.id === item.id ? { ...entry, enabled } : entry));
    } catch {
      setToast('Could not update schedule. Check Firebase permissions.');
    }
  };
  const remove = async (id: string) => {
    const message = isFeed ? 'Delete this feeding routine?' : 'Delete this rinse schedule?';
    if (!window.confirm(message)) return;
    try {
      if (firebaseConfigured) await removeAtPath(`${node}/${id}`);
      setItems(previous => previous.filter(item => item.id !== id));
    } catch {
      setToast('Could not delete schedule. Check Firebase permissions.');
    }
  };
  const rows = (list: Schedule[]) => list.map(item => (
    <div className="schedule-row" key={item.id}>
      <div className="time-block">{formatTime12Hour(item.time)}</div>
      <div className="schedule-main">
        <div className="schedule-label">{isFeed ? 'Feeding routine' : 'Rinse routine'}</div>
        <div className="schedule-meta">{item.duration} seconds · {item.enabled ? 'Enabled' : 'Disabled'}</div>
      </div>
      <button className={`toggle ${item.enabled ? 'on' : ''}`} onClick={() => toggle(item)} aria-label={`${item.enabled ? 'Disable' : 'Enable'} schedule at ${formatTime12Hour(item.time)}`} />
      <div className="row-actions">
        <button onClick={() => edit(item.id)} aria-label={`Edit schedule at ${formatTime12Hour(item.time)}`}><Pencil /></button>
        <button onClick={() => remove(item.id)} aria-label={`Delete schedule at ${formatTime12Hour(item.time)}`}><Trash2 /></button>
      </div>
    </div>
  ));

  const title = isFeed ? 'Feeding schedules' : 'Rinse cycles';
  const openNew = () => startNew();
  return (
    <div className="page">
      <PageHeading
        eyebrow={isFeed ? 'Daily nutrition' : 'Clean water lines'}
        title={title}
        subtitle={isFeed ? 'Set the rhythm for consistent, measured feed delivery.' : 'Changes are synchronized to Firebase in realtime.'}
        action={<button className="button button-primary" onClick={openNew}><Plus /> Add schedule</button>}
      />
      {isFeed ? (
        <div className="feeding-periods">
          {feedingPeriods.map(period => {
            const Icon = period.key === 'morning' ? Sun : period.key === 'afternoon' ? SunMedium : Moon;
            const routines = items
              .filter(item => periodForTime(item.time) === period.key)
              .slice()
              .sort((a, b) => a.time.localeCompare(b.time));
            return (
              <section className="panel schedule-card feeding-period" key={period.key}>
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title feeding-period-title"><Icon size={17} /> {period.label}</h2>
                    <p className="panel-subtitle">{period.range} · {routines.length} {routines.length === 1 ? 'routine' : 'routines'}</p>
                  </div>
                  <span className="badge badge-neutral"><CalendarClock size={12} /> AM / PM</span>
                </div>
                <div className="schedule-list">
                  {routines.length ? rows(routines) : (
                    <div className="empty feeding-empty">
                      <CalendarClock />
                      <h3>No {period.label.toLowerCase()} routines yet</h3>
                    </div>
                  )}
                  <button className="button button-secondary add-routine-button" onClick={() => startNew(period.key)}>
                    <Plus /> Add routine
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="panel schedule-card">
          <div className="panel-header">
            <div><h2 className="panel-title">{items.length} routines</h2><p className="panel-subtitle">Duration is 1–300 seconds.</p></div>
            <span className="badge badge-neutral"><CalendarClock size={12} /> AM / PM</span>
          </div>
          <div className="schedule-list">{items.length ? rows(items) : <div className="empty"><CalendarClock /><h3>No schedules yet</h3><p>Add the first routine for this system.</p></div>}</div>
        </div>
      )}
      {modal && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="schedule-modal-title">
            <div className="modal-head">
              <div><p className="eyebrow">{isFeed ? 'Feeding routine' : 'Rinse routine'}</p><div className="modal-title" id="schedule-modal-title">{modal.id ? 'Edit schedule' : 'Add schedule'}</div></div>
              <button className="modal-close" onClick={() => setModal(null)} aria-label="Close dialog"><X /></button>
            </div>
            <form onSubmit={save}>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="schedule-time">Start time</label>
                  <input
                    id="schedule-time"
                    name="time"
                    type="time"
                    min={modal.period ? feedingPeriods.find(period => period.key === modal.period)?.start : undefined}
                    max={modal.period ? feedingPeriods.find(period => period.key === modal.period)?.end : undefined}
                    defaultValue={current?.time || (modal.period ? feedingPeriods.find(period => period.key === modal.period)?.defaultTime : '08:00')}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="schedule-duration">Duration (seconds)</label>
                  <input id="schedule-duration" name="duration" type="number" min="1" max={isFeed ? 60 : 300} defaultValue={current?.duration ?? (isFeed ? 10 : 30)} required />
                </div>
              </div>
              {formError && <div className="alert schedule-form-error" role="alert">{formError}</div>}
              <div className="modal-actions">
                <button type="button" className="button button-secondary" onClick={() => setModal(null)}>Cancel</button>
                <button className="button button-primary"><Check /> Save schedule</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {toast && <Toast message={toast} onClose={() => setToast('')} />}
    </div>
  );
}

function Manual() {
  const system = useFirebaseValue<System>('/system', demoSystem);
  const requests = useFirebaseValue<{ feed: boolean; rinse: boolean }>('/manualControl', { feed: false, rinse: false });
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState<'feed' | 'rinse' | null>(null);
  const operate = async (key: 'feed' | 'rinse', label: string) => {
    setBusy(key);
    try {
      if (!startVirtualOperation(key)) {
        setToast('Another farm operation is already running.');
        return;
      }
      setToast(`${label} started.`);
    } catch {
      setToast('Could not start this operation. Please try again.');
    } finally { setBusy(null); }
  };
  return <div className="page"><PageHeading eyebrow="Farm controls" title="Manual control" subtitle="Control feeding and rinse routines and monitor their status." /><div className="panel" style={{ marginBottom: 16, background: '#eef5ed', borderColor: '#cbdccf' }}><div style={{ display: 'flex', gap: 11, alignItems: 'flex-start' }}><Radio size={17} color="#318268" /><div><div style={{ fontWeight: 700, fontSize: 12 }}>Farm operation</div><div style={{ fontSize: 11, color: '#587468', marginTop: 4 }}>Use these controls to start a feeding or rinse cycle.</div></div></div></div><div className="grid manual-grid">{[{ key: 'feed' as const, label: 'Feeding', icon: Utensils, status: system.feederStatus }, { key: 'rinse' as const, label: 'Rinse cycle', icon: Waves, status: system.rinseStatus }].map(control => { const Icon = control.icon; const pending = requests[control.key]; return <div className="panel manual-card" key={control.key}><div className="manual-symbol"><Icon /></div><h3>{control.label}</h3><p>Start a one-time operation.</p><div className="manual-state">{control.status === 'RUNNING' ? 'Running now' : pending ? 'Request pending' : 'Ready to operate'}</div><button className="button button-primary manual-btn" onClick={() => operate(control.key, control.label)} disabled={busy !== null || pending || control.status === 'RUNNING'}><Power /> {busy === control.key ? 'Starting…' : pending ? 'Request pending' : `Start ${control.label}`}</button></div>; })}</div>{toast && <Toast message={toast} onClose={() => setToast('')} />}</div>;
}

function Monitoring() {
  const [clock, setClock] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 10000); return () => window.clearInterval(timer); }, []);
  const system = useFirebaseValue<System>('/system', demoSystem);
  const readings = [
    { label: 'Feed level', value: system.feedLevel < 0 ? 'Sensor error' : `${system.feedLevel}%`, detail: system.feedLevel < 0 ? 'Ultrasonic reading unavailable' : feedLevelLabel(system.feedLevel) },
    { label: 'Feed distance', value: system.feedDistance < 0 ? '—' : `${system.feedDistance} cm`, detail: 'Raw ultrasonic sensor reading' },
    { label: 'Last feeding', value: system.lastFeeding ? displayTimestamp(system.lastFeeding) : 'Never', detail: 'Most recent feeder activity' },
    { label: 'Last rinse', value: system.lastRinse ? displayTimestamp(system.lastRinse) : 'Never', detail: 'Most recent rinse activity' },
  ];
  const lastSeen = system.lastSeen || system.updatedAt;
  const controllerStatus = system.lastSeen ? (clock - system.lastSeen < 30000 ? 'ONLINE' : 'OFFLINE') : system.systemStatus;
  return <div className="page">
    <PageHeading eyebrow="Live telemetry" title="System monitoring" subtitle="Sensor readings, farm activity, and system health." action={<button className="button button-secondary" onClick={() => location.reload()}><RefreshCw /> Refresh</button>} />
    <div className="panel system-hero" style={{ marginBottom: 16 }}>
      <div className="hero-top"><div><div className="hero-kicker">Last system update {displayTimestamp(lastSeen)}</div><div className="hero-title">FARM SYSTEM IS {controllerStatus}</div></div><StatusBadge status={controllerStatus} /></div>
    </div>
    <div className="grid sensor-grid">{readings.map(reading => <div className="panel sensor-card" key={reading.label}><div className="panel-header"><div><h2 className="panel-title">{reading.label}</h2><p className="panel-subtitle">{reading.detail}</p></div><Gauge size={16} /></div><div><span className="sensor-value">{reading.value}</span></div></div>)}</div>
  </div>;
}

function Logs() {
  const [query, setQuery] = useState('');
  const storedLogs = useFirebaseCollection<Log>('/logs', demoLogs, 200);
  const logs = [...storedLogs].sort((a, b) => b.timestamp - a.timestamp);
  const filtered = logs.filter(log => `${log.category} ${log.action || ''} ${log.message}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="page"><PageHeading eyebrow="Farm records" title="Activity logs" subtitle="Schedule changes, feeding and rinse events, alerts, and system updates." /><section className="panel table-panel"><div className="table-toolbar"><div><h2 className="panel-title">Recent activity</h2><p className="panel-subtitle">Showing {filtered.length} of the latest {logs.length} records</p></div><div className="search-wrap"><Search /><input type="search" placeholder="Search farm activity" value={query} onChange={e => setQuery(e.target.value)} /></div></div>{filtered.length ? <table className="data-table"><thead><tr><th>Timestamp (Philippines)</th><th>Area</th><th>Event</th><th>Details</th><th>Status</th></tr></thead><tbody>{filtered.map(log => <tr key={log.id}><td className="mono">{displayTimestamp(log.timestamp)}</td><td><span className="badge badge-neutral">{log.category || 'System'}</span></td><td><strong>{log.action || log.type}</strong></td><td>{log.message}</td><td><StatusBadge status={log.status || 'SUCCESS'} /></td></tr>)}</tbody></table> : <div className="empty"><Search /><h3>No farm activity yet</h3><p>Feeding and rinse events, alerts, and schedule changes will appear here.</p></div>}</section></div>;
}
function Notifications() {
  const liveItems = useFirebaseCollection<Notification>('/notifications', demoNotifications);
  const [demoItems, setDemoItems] = useState(demoNotifications);
  const showingDemo = false;
  const items = [...(showingDemo ? demoItems : liveItems)].sort((a, b) => b.timestamp - a.timestamp);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [categoryFilter, setCategoryFilter] = useState('All categories');
  const [toast, setToast] = useState('');
  const unread = items.filter(item => !item.read);
  const visible = items.filter(item => (filter === 'all' || !item.read)
    && (categoryFilter === 'All categories' || notificationCategory(item) === categoryFilter));
  const markRead = async (item: Notification) => {
    if (showingDemo) { setDemoItems(current => { const next = current.map(value => value.id === item.id ? { ...value, read: !value.read } : value); announceDemoUnread(next); return next; }); return; }
    try { await updateAtPath(`/notifications/${item.id}`, { read: !item.read }); }
    catch { setToast('Could not update notification. Check Firebase permissions.'); }
  };
  const clearItem = async (item: Notification) => {
    if (showingDemo) { setDemoItems(current => { const next = current.filter(value => value.id !== item.id); announceDemoUnread(next); return next; }); return; }
    try { await removeAtPath(`/notifications/${item.id}`); }
    catch { setToast('Could not clear notification. Check Firebase permissions.'); }
  };
  const markAllRead = async () => {
    if (showingDemo) { setDemoItems(current => { const next = current.map(item => ({ ...item, read: true })); announceDemoUnread(next); return next; }); return; }
    try { await Promise.all(unread.map(item => updateAtPath(`/notifications/${item.id}`, { read: true }))); }
    catch { setToast('Could not update notifications. Check Firebase permissions.'); }
  };
  const clearAll = async () => {
    if (showingDemo) { setDemoItems([]); announceDemoUnread([]); return; }
    try { await Promise.all(items.map(item => removeAtPath(`/notifications/${item.id}`))); }
    catch { setToast('Could not clear all notifications. Check Firebase permissions.'); }
  };
  return <div className="page">
    <PageHeading eyebrow="In-app inbox" title="Notifications" subtitle="Farm alerts delivered in this dashboard on desktop and mobile." />
    <section className="panel notification-inbox">
      <div className="notification-toolbar">
        <div><h2 className="panel-title">Inbox</h2><p className="panel-subtitle">{unread.length} unread · {items.length} total</p></div>
        <div className="notification-toolbar-actions">
          <div className="notification-filter" role="group" aria-label="Filter notifications">
            <button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>All</button>
            <button className={filter === 'unread' ? 'selected' : ''} onClick={() => setFilter('unread')}>Unread</button>
          </div>
          <select className="notification-category-select" value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)} aria-label="Filter by category">
            {['All categories', 'Feeding', 'Rinse System', 'Hardware', 'Connectivity', 'Schedule', 'Manual Control'].map(category => <option key={category}>{category}</option>)}
          </select>
          <button className="button button-secondary notification-tool-button" onClick={markAllRead} disabled={!unread.length}><Check /> Mark all read</button>
          <button className="button button-secondary notification-tool-button" onClick={clearAll} disabled={!items.length}><Trash2 /> Clear all</button>
        </div>
      </div>
      <div className="inbox-list">{visible.length ? visible.map(item => <article className={`notification-row ${!item.read ? 'unread' : ''}`} key={item.id}>
        <div className="notification-icon"><Bell /></div>
        <div className="notification-body"><div className="notification-heading"><span className={`notification-priority priority-${notificationPriority(item).toLowerCase()}`}>{notificationPriority(item)}</span><strong className="notification-title">{notificationTitle(item)}</strong><span className="notification-category">{notificationCategory(item)}</span></div><div className="notification-message">{item.message}</div><div className="notification-date">{displayTimestamp(item.timestamp)}</div></div>
        <div className="notification-actions">
          {!item.read && <span className="notification-unread-label">New</span>}
          <button className="notification-action" onClick={() => markRead(item)} aria-label={item.read ? 'Mark unread' : 'Mark read'} title={item.read ? 'Mark unread' : 'Mark read'}>{item.read ? <Bell size={15} /> : <Check size={15} />}</button>
          <button className="notification-action" onClick={() => clearItem(item)} aria-label="Clear notification" title="Clear notification"><Trash2 size={15} /></button>
        </div>
      </article>) : <div className="empty"><Bell /><h3>{filter === 'unread' ? 'You’re all caught up' : 'No notifications yet'}</h3><p>Farm alerts will appear here when the controller reports them.</p></div>}</div>
    </section>
    {toast && <Toast message={toast} onClose={() => setToast('')} />}
  </div>;
}

function SettingsPage() {
  const savedSettings = useFirebaseValue<Partial<Settings>>('/settings', defaultSettings);
  const [form, setForm] = useState<Settings>({ ...defaultSettings, ...savedSettings });
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(current => ({ ...current, ...savedSettings })), [savedSettings]);
  const change = (key: keyof Settings, value: string | boolean) => setForm(current => ({ ...current, [key]: typeof value === 'boolean' ? value : ['farmerName', 'farmerPhone', 'timezone'].includes(key) ? value : Number(value) }));
  const save = async () => {
    const farmerPhone = form.farmerPhone.trim();
    if (farmerPhone && !/^\+[1-9]\d{7,14}$/.test(farmerPhone)) { setToast('Enter the farmer phone in international format, for example +639171234567.'); return; }
    setBusy(true);
    setToast('');
    const changed = Object.entries(form).some(([key, value]) => savedSettings[key as keyof Settings] !== value);
    try {
      await updateAtPath('/settings', form);
      setToast('Settings saved.');
      if (changed) {
        try {
          await addWithServerTimestamp('/logs', { type: 'CRUD', category: 'SETTINGS', action: 'UPDATE', message: 'Farm settings updated.', status: 'SUCCESS' }, 'timestamp');
        } catch {
          setToast('Settings saved, but the activity record could not be written.');
        }
      }
    } catch (cause) {
      setToast(`Could not save settings: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    } finally {
      setBusy(false);
    }
  };
  const setup = async () => {
    setBusy(true);
    setToast('');
    try { await initializeDatabase(); setToast('Farm settings initialized.'); }
    catch (cause) { setToast(`Could not initialize farm settings: ${cause instanceof Error ? cause.message : 'unknown error'}`); }
    finally { setBusy(false); }
  };
  return <div className="page"><PageHeading eyebrow="Farm configuration" title="Settings" subtitle="Configure farm profile and operating thresholds." action={<button className="button button-secondary" onClick={setup} disabled={busy}><DatabaseIcon /> Initialize farm settings</button>} /><div className="panel settings-content"><div className="settings-section"><h2>Farm profile</h2><p>Farm contact and locale information.</p><div className="form-grid">{[['farmerName', 'Farmer name'], ['farmerPhone', 'Farmer phone'], ['timezone', 'Timezone']].map(([key, label]) => <div className="field" key={key}><label htmlFor={key}>{label}</label><input id={key} type={key === 'farmerPhone' ? 'tel' : 'text'} placeholder={key === 'farmerPhone' ? '+639171234567' : ''} value={String(form[key as keyof Settings])} onChange={e => change(key as keyof Settings, e.target.value)} disabled={busy} />{key === 'farmerPhone' && <small>Farm contact number.</small>}</div>)}</div></div><div className="settings-section"><h2>Controller limits</h2><div className="form-grid">{[['lowFeedThreshold', 'Low feed threshold (%)'], ['containerHeightCm', 'Container height (cm)'], ['emptyDistanceCm', 'Empty distance (cm)'], ['fullDistanceCm', 'Full distance (cm)'], ['feederMaxRuntimeSec', 'Feeder max runtime (sec)'], ['pumpMaxRuntimeSec', 'Pump max runtime (sec)']].map(([key, label]) => <div className="field" key={key}><label htmlFor={key}>{label}</label><input id={key} type="number" value={Number(form[key as keyof Settings])} onChange={e => change(key as keyof Settings, e.target.value)} disabled={busy} /></div>)}</div><div className="switch-line"><div><strong>System enabled</strong><small>Allow the controller to operate scheduled routines.</small></div><button className={`toggle ${form.systemEnabled ? 'on' : ''}`} onClick={() => change('systemEnabled', !form.systemEnabled)} aria-label="Toggle system enabled" disabled={busy} /></div></div><div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}><button className="button button-primary" onClick={save} disabled={busy}><Check /> {busy ? 'Saving…' : 'Save changes'}</button></div></div>{toast && <Toast message={toast} onClose={() => setToast('')} />}</div>;
}
function DatabaseIcon() { return <FileText size={16} />; }
function LoginPig({ skin, shade, spot = false }: { skin: string; shade: string; spot?: boolean }) {
  return (
    <svg className="login-pig-art" viewBox="0 0 138 92" aria-hidden="true">
      <ellipse cx="68" cy="87" rx="44" ry="4" fill="rgba(20,54,37,.18)" />
      <g className="login-pig-leg login-pig-leg-a"><rect x="30" y="58" width="11" height="26" rx="5" fill={shade}/><rect x="30" y="79" width="11" height="6" rx="3" fill="#6a4a3c"/></g>
      <g className="login-pig-leg login-pig-leg-b"><rect x="92" y="58" width="11" height="26" rx="5" fill={shade}/><rect x="92" y="79" width="11" height="6" rx="3" fill="#6a4a3c"/></g>
      <g className="login-pig-body">
        <path className="login-pig-tail" d="M25 44 C9 44 7 29 17 29 C25 29 22 38 14 36" fill="none" stroke={shade} strokeWidth="4.5" strokeLinecap="round"/>
        <ellipse cx="66" cy="46" rx="42" ry="27" fill={skin}/>
        {spot && <><ellipse cx="50" cy="35" rx="16" ry="10" fill="#5a3f47" opacity=".45"/><ellipse cx="82" cy="56" rx="9" ry="6" fill="#5a3f47" opacity=".35"/></>}
        <g className="login-pig-head">
          <path d="M97 31 L102 11 L114 28Z" fill={shade}/>
          <circle cx="108" cy="47" r="18" fill={skin}/>
          <rect x="118" y="43" width="18" height="15" rx="7.5" fill="#ed99ab"/>
          <circle cx="129" cy="48.5" r="1.7" fill="#9f4d63"/><circle cx="129" cy="54" r="1.7" fill="#9f4d63"/>
          <circle cx="109" cy="40" r="3.1" fill="#2b2220"/><circle cx="110.2" cy="39" r="1" fill="#fff"/>
        </g>
      </g>
      <g className="login-pig-leg login-pig-leg-c"><rect x="44" y="58" width="11" height="26" rx="5" fill={skin}/><rect x="44" y="79" width="11" height="6" rx="3" fill="#6a4a3c"/></g>
      <g className="login-pig-leg login-pig-leg-d"><rect x="80" y="58" width="11" height="26" rx="5" fill={skin}/><rect x="80" y="79" width="11" height="6" rx="3" fill="#6a4a3c"/></g>
    </svg>
  );
}

function LoginFarmScene() {
  const [timeOfDay, setTimeOfDay] = useState<'day' | 'golden' | 'night'>('day');
  const pigLayerRef = useRef<HTMLDivElement>(null);
  const flowers = [
    [8, 24, '#ffd84d'], [16, 18, '#ff9fb5'], [24, 26, '#c9a7ff'], [36, 14, '#ffffff'],
    [47, 23, '#ffb347'], [58, 17, '#ffd84d'], [69, 27, '#ff9fb5'], [78, 20, '#c9a7ff'],
    [86, 29, '#ffffff'], [92, 16, '#ffb347'], [12, 8, '#c9a7ff'], [31, 7, '#ffd84d'],
    [53, 9, '#ff9fb5'], [72, 7, '#ffffff'], [89, 9, '#ffb347'],
  ];
  const stars = Array.from({ length: 45 }, (_, index) => ({
    left: `${(index * 37 + 11) % 96}%`,
    top: `${(index * 23 + 7) % 48}%`,
    delay: `${(index % 7) * 0.42}s`,
  }));

  useEffect(() => {
    const layer = pigLayerRef.current;
    if (!layer) return;
    const timer = window.setInterval(() => {
      const pigs = Array.from(layer.querySelectorAll<HTMLElement>('.login-pig-runner, .login-pig-walker'));
      const dodgeOffsets = new Map<HTMLElement, number>();
      pigs.forEach((pig) => dodgeOffsets.set(pig, 0));

      for (let first = 0; first < pigs.length; first += 1) {
        const firstPig = pigs[first];
        const firstRect = firstPig.getBoundingClientRect();
        const firstCenterX = firstRect.left + firstRect.width / 2;
        const firstCenterY = firstRect.top + firstRect.height / 2;

        for (let second = first + 1; second < pigs.length; second += 1) {
          const secondPig = pigs[second];
          const secondRect = secondPig.getBoundingClientRect();
          const secondCenterX = secondRect.left + secondRect.width / 2;
          const secondCenterY = secondRect.top + secondRect.height / 2;
          const horizontalGap = Math.abs(firstCenterX - secondCenterX) - (firstRect.width + secondRect.width) / 2;
          const verticalGap = Math.abs(firstCenterY - secondCenterY);

          if (horizontalGap > 24 || verticalGap > Math.min(firstRect.height, secondRect.height) * 0.42) continue;

          const firstDirection = firstPig.dataset.direction;
          const secondDirection = secondPig.dataset.direction;
          const firstOffset = firstDirection === 'rtl' ? 22 : -22;
          const secondOffset = secondDirection === 'rtl' ? 22 : -22;
          if (dodgeOffsets.get(firstPig) === 0) dodgeOffsets.set(firstPig, firstOffset);
          if (dodgeOffsets.get(secondPig) === 0) dodgeOffsets.set(secondPig, secondOffset === firstOffset ? -secondOffset : secondOffset);
        }
      }

      for (const pig of pigs) {
        const art = pig.querySelector<SVGElement>('.login-pig-art');
        const offset = dodgeOffsets.get(pig) ?? 0;
        const value = `${offset}px`;
        if (art && art.style.getPropertyValue('--dodge-y') !== value) {
          art.style.setProperty('--dodge-y', value);
        }
      }
    }, 90);

    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className={`login-farm-scene login-farm-${timeOfDay}`} data-theme={timeOfDay} aria-label="Animated swine farm">
      <div className="login-farm-stars" aria-hidden="true">
        {stars.map((star, index) => <i key={index} style={{ left: star.left, top: star.top, animationDelay: star.delay }} />)}
      </div>
      <div className="login-farm-sun" />
      <div className="login-farm-cloud login-farm-cloud-one" />
      <div className="login-farm-cloud login-farm-cloud-two" />
      <div className="login-farm-birds" aria-hidden="true">
        {[0, 1, 2].map((bird) => (
          <span key={bird} className={`login-farm-bird login-farm-bird-${bird + 1}`}>
            <svg viewBox="0 0 26 12"><path d="M1 8 Q7 -2 13 8 Q19 -2 25 8"/></svg>
          </span>
        ))}
      </div>

      <svg className="login-farm-back-hills" viewBox="0 0 1000 500" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 240 C180 180 320 220 470 250 S760 220 1000 205 L1000 500 L0 500Z" className="login-farm-hill-back"/>
      </svg>

      <svg className="login-farm-barn" viewBox="0 0 170 140" aria-hidden="true">
        <rect x="132" y="42" width="26" height="88" rx="4" fill="#d9d6cf"/>
        <ellipse cx="145" cy="42" rx="13" ry="7" fill="#b9b6ae"/>
        <rect className="login-farm-barn-wall" x="18" y="54" width="104" height="76"/>
        <polygon className="login-farm-barn-roof" points="8,60 32,22 108,22 132,60"/>
        <polygon className="login-farm-barn-trim" points="8,60 32,22 108,22 132,60"/>
        <rect className="login-farm-barn-trim" x="60" y="32" width="20" height="16" rx="2"/>
        <rect className="login-farm-barn-door" x="48" y="80" width="44" height="50" rx="2"/>
        <path d="M48 80 L92 130 M92 80 L48 130" fill="none" stroke="#fff6ea" strokeWidth="3"/>
      </svg>

      <svg className="login-farm-tree" viewBox="0 0 260 240" aria-hidden="true">
        <path d="M116 240 C120 190 122 160 118 120 L144 120 C140 160 142 195 148 240Z" fill="#7a5436"/>
        <path d="M130 150 C150 132 168 128 184 112" stroke="#7a5436" strokeWidth="9" fill="none" strokeLinecap="round"/>
        <path d="M128 160 C110 140 96 134 84 120" stroke="#7a5436" strokeWidth="8" fill="none" strokeLinecap="round"/>
        <g className="login-farm-canopy">
          <circle cx="130" cy="82" r="62" className="login-farm-leaf"/>
          <circle cx="76" cy="116" r="46" className="login-farm-leaf"/>
          <circle cx="186" cy="114" r="48" className="login-farm-leaf"/>
          <circle cx="130" cy="128" r="42" className="login-farm-leaf"/>
        </g>
      </svg>

      <svg className="login-farm-front-hills" viewBox="0 0 1000 500" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 340 C220 300 390 350 560 330 S820 300 1000 315 L1000 500 L0 500Z" className="login-farm-field"/>
        <path d="M0 430 C300 390 690 455 1000 410 L1000 500 L0 500Z" className="login-farm-field-dark"/>
      </svg>

      <div className="login-farm-fence" aria-hidden="true">
        <i/><i/><i/><i/><i/><i/>
      </div>

      <div className="login-farm-flowers" aria-hidden="true">
        {flowers.map(([left, bottom, color], index) => (
          <i key={index} style={{ left: `${left}%`, bottom: `${bottom}%`, '--flower-color': color } as CSSProperties}>
            <svg viewBox="0 0 12 20">
              <line x1="6" y1="20" x2="6" y2="8"/>
              <g fill={String(color)}>
                <circle cx="6" cy="2.5" r="2.4"/><circle cx="3.2" cy="5" r="2.4"/>
                <circle cx="8.8" cy="5" r="2.4"/><circle cx="6" cy="7.5" r="2.4"/>
              </g>
              <circle cx="6" cy="5" r="1.7" fill="#f2a900"/>
            </svg>
          </i>
        ))}
      </div>

      <div className="login-farm-grass" aria-hidden="true">
        {Array.from({ length: 60 }, (_, index) => (
          <i
            key={index}
            style={{
              left: `${(index * 47 + 3) % 100}%`,
              bottom: `${(index * 29 + 4) % 94}%`,
              animationDelay: `${-(index % 9) * 0.37}s`,
            }}
          >
            <svg viewBox="0 0 20 18"><path d="M10 18 Q9 9 4 2 M10 18 Q10 8 10 0 M10 18 Q12 9 17 3"/></svg>
          </i>
        ))}
      </div>

      <div className="login-farm-butterflies" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => (
          <span key={index} className={`login-farm-butterfly login-farm-butterfly-${index + 1}`}>
            <svg viewBox="0 0 18 18">
              <g className="login-farm-butterfly-wings">
                <path d="M9 9 Q1 1 2 8 Q3 13 9 9Z M9 9 Q17 1 16 8 Q15 13 9 9Z" />
                <path d="M9 9 Q3 16 6 15 Q9 14 9 9Z M9 9 Q15 16 12 15 Q9 14 9 9Z" />
              </g>
              <rect x="8.4" y="5" width="1.2" height="9" rx=".6" />
            </svg>
          </span>
        ))}
      </div>

      <div className="login-farm-pigs" ref={pigLayerRef}>
        <span data-direction="ltr" className="login-pig-runner login-pig-runner-1"><LoginPig skin="#f8b9c6" shade="#ea93a7"/></span>
        <span data-direction="ltr" className="login-pig-runner login-pig-runner-2"><LoginPig skin="#f4a9b8" shade="#e07f97" spot/></span>
        <span data-direction="rtl" className="login-pig-runner login-pig-runner-3"><LoginPig skin="#fbc9d2" shade="#ee9db0" spot/></span>
        <span data-direction="ltr" className="login-pig-runner login-pig-runner-4"><LoginPig skin="#f1a6a3" shade="#dd7f86"/></span>
        <span data-direction="rtl" className="login-pig-runner login-pig-runner-5"><LoginPig skin="#f6b0b8" shade="#e68a9a" spot/></span>
        <span data-direction="ltr" className="login-pig-runner login-pig-runner-6"><LoginPig skin="#f8b9c6" shade="#ea93a7"/></span>
        <span data-direction="rtl" className="login-pig-runner login-pig-runner-7"><LoginPig skin="#fbc9d2" shade="#ee9db0" spot/></span>
        <span data-direction="ltr" className="login-pig-runner login-pig-runner-8"><LoginPig skin="#f4a9b8" shade="#e07f97"/></span>
        <span data-direction="rtl" className="login-pig-runner login-pig-runner-9"><LoginPig skin="#f6b0b8" shade="#e68a9a" spot/></span>
        <span data-direction="ltr" className="login-pig-runner login-pig-runner-10"><LoginPig skin="#f1a6a3" shade="#dd7f86"/></span>
        <span className="login-pig-walker login-pig-walker-1"><LoginPig skin="#ed9da7" shade="#ce707f"/></span>
        <span className="login-pig-walker login-pig-walker-2"><LoginPig skin="#f4a9b8" shade="#e07f97" spot/></span>
        <span className="login-pig-walker login-pig-walker-3"><LoginPig skin="#f8b9c6" shade="#ea93a7"/></span>
        <span className="login-pig-walker login-pig-walker-4"><LoginPig skin="#fbc9d2" shade="#ee9db0" spot/></span>
      </div>

      <div className="login-farm-time" role="group" aria-label="Time of day">
        <button type="button" className={timeOfDay === 'day' ? 'active' : ''} onClick={() => setTimeOfDay('day')} aria-label="Morning" aria-pressed={timeOfDay === 'day'}>☀️</button>
        <button type="button" className={timeOfDay === 'golden' ? 'active' : ''} onClick={() => setTimeOfDay('golden')} aria-label="Afternoon" aria-pressed={timeOfDay === 'golden'}>🌇</button>
        <button type="button" className={timeOfDay === 'night' ? 'active' : ''} onClick={() => setTimeOfDay('night')} aria-label="Night" aria-pressed={timeOfDay === 'night'}>🌙</button>
      </div>
    </div>
  );
}
function Login() {
  const [, setLocation] = useLocation();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [forgotPasswordMode, setForgotPasswordMode] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [sentNotice, setSentNotice] = useState(false);
  const [sentToEmail, setSentToEmail] = useState('');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = forgotEmail.trim() || String(data.get('email'));
    const password = String(data.get('password'));
    setBusy(true);
    setError('');
    try {
      if (!firebaseAuthConfigured) throw new Error('Authentication is not configured. Please contact your administrator.');
      await signIn(email, password);
      setLocation('/');
    } catch (cause) {
      setError(cause instanceof Error && cause.message.startsWith('Please verify')
        ? cause.message
        : cause instanceof Error && cause.message.startsWith('Authentication is not configured')
          ? cause.message
          : 'We could not sign you in. Check your details or Firebase permissions.');
    } finally {
      setBusy(false);
    }
  };

  const continueWithGoogle = async () => {
    setBusy(true);
    setError('');
    try {
      if (!firebaseAuthConfigured) throw new Error('Authentication is not configured. Please contact your administrator.');
      await signInWithGoogle();
      setLocation('/');
    } catch (cause) {
      setError(cause instanceof Error && cause.message.startsWith('Authentication is not configured')
        ? cause.message
        : googleSignInError(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!forgotEmail.trim()) {
      setError('Please enter your email address.');
      return;
    }
    setBusy(true);
    setError('');
    setSentNotice(false);
    try {
      if (!firebaseAuthConfigured || !firebaseAuth) throw new Error('Authentication is not configured. Please contact your administrator.');
      await resetPassword(forgotEmail);
      setSentNotice(true);
      setSentToEmail(forgotEmail);
      setForgotPasswordMode(false);
      setForgotEmail('');
    } catch (cause) {
      setError(cause instanceof Error && cause.message.startsWith('Authentication is not configured')
        ? cause.message
        : 'Could not send reset email. Check the email address or Firebase permissions.');
    } finally {
      setBusy(false);
    }
  };

  const toggleForgotPassword = () => {
    setForgotPasswordMode(!forgotPasswordMode);
    setError('');
    setSentNotice(false);
  };

  return (
    <div className="login-page">
      <div className="login-visual">
        <Brand />
        <LoginFarmScene />
        <div className="login-quote text-left text-[40px] leading-snug">
          IoT-Based Precision Feeding and<br className="login-quote-break" /> Timer Controlled <b>Rinse System</b>
        </div>
        <div className="login-note">Swine Farm Control keeps the small, important signals close.</div>
      </div>
      <div className="login-form-wrap">
        <form className="login-form" onSubmit={forgotPasswordMode ? handleForgotPassword : submit}>
          <p className="eyebrow">Swine Farm Control</p>
          <h1>{forgotPasswordMode ? 'RESET PASSWORD' : 'LOGIN.'}</h1>
          <p className="lede">
            {forgotPasswordMode
              ? 'Enter your email to receive a password reset link.'
              : 'Sign in to your farm control room.'}
          </p>
          {sentNotice && (
            <div className="alert alert-success" role="status">
              Password reset email sent to <strong>{sentToEmail}</strong>. Check your inbox (and spam folder) for the reset link.
            </div>
          )}
          {error && <div className="alert">{error}</div>}
          <div className="field">
            <label htmlFor="login-email">Email address</label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={forgotEmail}
              onChange={(e) => setForgotEmail(e.target.value)}
              placeholder={forgotPasswordMode ? 'Enter your registered email' : undefined}
            />
          </div>
          {!forgotPasswordMode && (
            <div className="field password-field">
              <div className="password-label-row">
                <label htmlFor="login-password">Password</label>
                <button type="button" className="login-forgot" onClick={toggleForgotPassword}>
                  Forgot password?
                </button>
              </div>
              <div className="password-input-wrapper">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  minLength={6}
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
          )}
          <button className="button button-primary" style={{ width: '100%', marginTop: 22 }} disabled={busy}>
            {forgotPasswordMode
              ? (busy ? 'Sending reset link…' : 'Send reset link')
              : (busy ? 'Checking credentials…' : 'Sign in')}
          </button>
          {!forgotPasswordMode && (
            <>
              <p className="login-switch">
                Don't have an account? <Link href="/signup">Sign up</Link>
              </p>
              <div className="auth-divider"><span>or continue with</span></div>
              <button type="button" className="google-auth-button" onClick={continueWithGoogle} disabled={busy}>
                <FcGoogle size={19} /> Sign in with Google
              </button>
            </>
          )}
          {forgotPasswordMode && (
            <p className="login-switch">
              Remember your password? <Link onClick={toggleForgotPassword}>Back to login</Link>
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
function Signup() {
  const [, setLocation] = useLocation();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email')).trim();
    const password = String(data.get('password'));
    const confirmPassword = String(data.get('confirmPassword'));

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      if (!firebaseAuthConfigured) throw new Error('Authentication is not configured. Please contact your administrator.');
      await signUp(email, password);
      setVerificationEmail(email);
    } catch (cause) {
      setError(cause instanceof Error && cause.message.startsWith('Authentication is not configured')
        ? cause.message
        : 'We could not create your account. Check your details or Firebase permissions.');
    } finally {
      setBusy(false);
    }
  };

  const continueWithGoogle = async () => {
    setBusy(true);
    setError('');
    try {
      if (!firebaseAuthConfigured) throw new Error('Authentication is not configured. Please contact your administrator.');
      await signInWithGoogle();
      setLocation('/');
    } catch (cause) {
      setError(cause instanceof Error && cause.message.startsWith('Authentication is not configured')
        ? cause.message
        : googleSignInError(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-visual">
        <Brand />
        <LoginFarmScene />
        <div className="login-quote text-left text-[40px] leading-snug">
          IoT-Based Precision Feeding and<br className="login-quote-break" /> Timer Controlled <b>Rinse System</b>
        </div>
        <div className="login-note">Swine Farm Control keeps the small, important signals close.</div>
      </div>
      <div className="login-form-wrap">
        <form className="login-form" onSubmit={submit}>
          <p className="eyebrow">Swine Farm Control</p>
          <h1>SIGN UP.</h1>
          <p className="lede">Create your farm control room account.</p>
          {verificationEmail && (
            <div className="alert alert-success" role="status">
              Verify your email to finish creating your account. We sent a link to <strong>{verificationEmail}</strong>. Check your Spam folder if it is missing.
            </div>
          )}
          {error && <div className="alert">{error}</div>}
          <div className="field">
            <label htmlFor="signup-email">Email address</label>
            <input id="signup-email" name="email" type="email" autoComplete="email" required />
          </div>
          <div className="field">
            <label htmlFor="signup-password">Password</label>
            <input id="signup-password" name="password" type="password" autoComplete="new-password" minLength={6} required />
          </div>
          <div className="field">
            <label htmlFor="signup-confirm-password">Confirm password</label>
            <input id="signup-confirm-password" name="confirmPassword" type="password" autoComplete="new-password" minLength={6} required />
          </div>
          <button className="button button-primary" style={{ width: '100%', marginTop: 22 }} disabled={busy}>
            <ShieldCheck /> {busy ? 'Creating account…' : 'Create account'}
          </button>
          <div className="auth-divider"><span>or continue with</span></div>
          <button type="button" className="google-auth-button" onClick={continueWithGoogle} disabled={busy}>
            <FcGoogle size={19} /> Continue with Google
          </button>
          <p className="login-switch">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        </form>
      </div>
    </div>
  );
}
function NotFound() { return <div className="page"><div className="empty"><CircleHelp /><h3>Page not found</h3><Link href="/" className="button button-primary">Back to control room</Link></div></div>; }
function Protected({ children }: { children: ReactNode }) { const [location, setLocation] = useLocation(); const [user, setUser] = useState<User | null>(null); const [ready, setReady] = useState(!firebaseAuthConfigured); useEffect(() => firebaseAuthConfigured ? subscribeToAuth(next => { setUser(next?.emailVerified ? next : null); setReady(true); }) : undefined, []); useEffect(() => { if (ready && !user && location !== '/login' && location !== '/signup') setLocation('/login'); }, [ready, user, location, setLocation]); if (!ready || !user) return null; return <Shell>{children}</Shell>; }
function Router() { return <Switch><Route path="/login" component={Login} /><Route path="/signup" component={Signup} /><Route path="/"><Protected><Overview /></Protected></Route><Route path="/feeding"><Protected><FeedingSchedulesPage /></Protected></Route><Route path="/rinse"><Protected><RinseSchedulesPage /></Protected></Route><Route path="/manual"><Protected><Manual /></Protected></Route><Route path="/monitoring"><Protected><Monitoring /></Protected></Route><Route path="/logs"><Protected><Logs /></Protected></Route><Route path="/notifications"><Protected><Notifications /></Protected></Route><Route path="/settings"><Protected><SettingsPage /></Protected></Route><Route component={NotFound} /></Switch>; }
function RoutedErrorBoundary({ children }: { children: ReactNode }) { const [location] = useLocation(); return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>; }
const queryClient = new QueryClient();
function FirebaseFarmBridge() {
  useEffect(() => {
    if (!firebaseConfigured) return undefined;
    const paths = ['system', 'feedingSchedules', 'rinseSchedules', 'settings', 'notifications', 'logs', 'manualControl'];
    const seen = new Set<string>();
    let writerReady = false;
    const stop = paths.map(path => subscribeToPath<unknown>(`/${path}`, value => {
      const isFirstSnapshot = !seen.has(path);
      if (!isFirstSnapshot || (value !== null && value !== undefined)) {
        hydrateVirtualPath(path, value, !isFirstSnapshot);
      }
      if (!isFirstSnapshot) return;
      seen.add(path);
      if (seen.size !== paths.length || writerReady) return;
      writerReady = true;
      setVirtualFirebaseWriter((writePath, data, mode) => {
        const write = mode === 'set'
          ? setAtPath(writePath, data)
          : updateAtPath(writePath, data as Record<string, unknown>);
        void write.catch(() => {
          window.dispatchEvent(new Event('farm-firebase-sync-error'));
        });
      });
      syncVirtualFarmToFirebase();
    }));
    return () => { writerReady = false; setVirtualFirebaseWriter(undefined); stop.forEach(unsubscribe => unsubscribe()); };
  }, []);
  return null;
}
function App() { return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><FirebaseFarmBridge /><RoutedErrorBoundary><Router /></RoutedErrorBoundary></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>; }
export default App;
