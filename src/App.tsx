import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  Activity, AlertTriangle, Bell, CalendarClock, Check, ChevronRight, CircleHelp,
  FileText, Gauge, Home, LogOut, Menu, Pencil, Plus, Power, Search, Settings,
  ShieldCheck, Sprout, Trash2, Utensils, Waves, X,
} from 'lucide-react';
import { Link, Route, Router as WouterRouter, Switch, useLocation } from 'wouter';
import {
  addAtPath, firebaseConfigKeys, firebaseConfigured, missingFirebaseConfig, removeAtPath, signIn,
  signOutUser, subscribeToAuth, subscribeToCollection, subscribeToPath, updateAtPath,
} from '@/lib/firebase';

type System = {
  feedLevel: number;
  feederStatus: 'idle' | 'running';
  rinseStatus: 'idle' | 'running';
  lastSeen: number;
};
type Schedule = { id: string; time: string; duration: number; enabled: boolean };
type Log = { id: string; type: 'feed' | 'rinse'; message: string; timestamp: number };
type Notification = { id: string; message: string; timestamp: number };
type ManualControl = { feed: boolean; rinse: boolean };

const demoSystem: System = {
  feedLevel: 74,
  feederStatus: 'idle',
  rinseStatus: 'idle',
  lastSeen: Date.now(),
};
const emptySystem: System = {
  feedLevel: -1,
  feederStatus: 'idle',
  rinseStatus: 'idle',
  lastSeen: 0,
};
const demoSchedules: Schedule[] = [
  { id: 'demo-morning', time: '06:00', duration: 10, enabled: true },
  { id: 'demo-midday', time: '12:15', duration: 12, enabled: true },
  { id: 'demo-evening', time: '17:45', duration: 10, enabled: true },
];
const demoRinse: Schedule[] = [{ id: 'demo-rinse', time: '08:00', duration: 30, enabled: true }];
const demoLogs: Log[] = [
  { id: 'demo-1', type: 'feed', message: 'Feeding finished', timestamp: Date.now() - 120000 },
];
const demoNotifications: Notification[] = [];
const emptyManualControl: ManualControl = { feed: false, rinse: false };
const navGroups = [
  { label: 'Overview', items: [{ href: '/', label: 'Control room', icon: Home }] },
  { label: 'Operations', items: [{ href: '/feeding', label: 'Feeding', icon: Utensils }, { href: '/rinse', label: 'Rinse cycles', icon: Waves }, { href: '/manual', label: 'Manual control', icon: Power }] },
  { label: 'Insights', items: [{ href: '/monitoring', label: 'Monitoring', icon: Gauge }, { href: '/logs', label: 'Activity logs', icon: FileText }, { href: '/notifications', label: 'Notifications', icon: Bell }] },
];

function useFirebaseCollection<T extends Record<string, unknown>>(
  path: string,
  fallback: T[],
  latestLimit?: number,
) {
  const [items, setItems] = useState<T[]>(fallback);
  useEffect(
    () => firebaseConfigured ? subscribeToCollection<T>(path, setItems, latestLimit) : undefined,
    [path, latestLimit],
  );
  return [items, setItems] as const;
}

function useFirebaseValue<T>(path: string, fallback: T, emptyValue: T = fallback) {
  const [value, setValue] = useState<T>(firebaseConfigured ? emptyValue : fallback);
  const [ready, setReady] = useState(!firebaseConfigured);
  useEffect(() => {
    if (!firebaseConfigured) return;
    return subscribeToPath<T>(path, next => {
      setValue(next ?? emptyValue);
      setReady(true);
    });
  }, [path, emptyValue]);
  return [value, setValue, ready] as const;
}

function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function displayTimestamp(value: number) {
  return value
    ? new Intl.DateTimeFormat('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(value))
    : 'Never';
}

function isDeviceOnline(lastSeen: number, now: number) {
  return Number.isFinite(lastSeen) && lastSeen > 0 && now - lastSeen <= 60_000;
}

function pageName(path: string) {
  return ({
    '/': 'Control room',
    '/feeding': 'Feeding schedules',
    '/rinse': 'Rinse cycles',
    '/manual': 'Manual control',
    '/monitoring': 'Monitoring',
    '/logs': 'Activity logs',
    '/notifications': 'Notifications',
    '/settings': 'Settings',
  } as Record<string, string>)[path] || 'Control room';
}

function Brand() {
  return <div className="brand"><div className="brand-mark"><Sprout /></div><div><div className="brand-name">Hearth &amp; Hectare</div><span className="brand-sub">Swine farm control</span></div></div>;
}

function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  return <div className="toast" role="status">{message}<button onClick={onClose} aria-label="Close message"><X size={13} /></button></div>;
}

function PageHeading({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode }) {
  return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="lede">{subtitle}</p></div>{action}</div>;
}

function StatusBadge({ status, tone }: { status: string; tone?: 'success' | 'danger' }) {
  const statusTone = tone ?? (['Online', 'idle'].includes(status) ? 'success' : undefined);
  return <span className={`badge ${statusTone === 'success' ? 'badge-success' : statusTone === 'danger' ? 'badge-danger' : 'badge-neutral'}`}><span className="badge-dot" />{status}</span>;
}

function FeedLevel({ value }: { value: number }) {
  const hasReading = Number.isFinite(value) && value >= 0;
  const level = hasReading ? Math.min(100, Math.max(0, value)) : 0;
  const tone = !hasReading || level < 15 ? 'low' : level <= 40 ? 'medium' : 'high';
  return <div className="feed-level">
    <div className="feed-level-copy"><strong>{hasReading ? `${level}%` : '—'}</strong><span>Feed level</span></div>
    <div className={`feed-progress ${tone}`} role="progressbar" aria-label="Feed level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={hasReading ? level : undefined}>
      <span style={{ width: `${level}%` }} />
    </div>
  </div>;
}

function Shell({ children }: { children: ReactNode }) {
  const [location, setLocation] = useLocation();
  const [open, setOpen] = useState(false);
  const signOut = async () => {
    await signOutUser();
    localStorage.removeItem('sfd-auth');
    setLocation('/login');
  };
  return <div className="app-shell">
    <aside className={`sidebar ${open ? 'open' : ''}`}>
      <Brand />
      <nav>{navGroups.map(group => <div key={group.label}>
        <div className="nav-section">{group.label}</div>
        {group.items.map(item => {
          const Icon = item.icon;
          return <Link key={item.href} href={item.href} className={`nav-link ${location === item.href ? 'active' : ''}`} onClick={() => setOpen(false)} data-testid={`link-${item.label.toLowerCase().replaceAll(' ', '-')}`}><Icon /><span>{item.label}</span></Link>;
        })}
      </div>)}</nav>
      <div className="connection-card">
        <div className="connection-title"><i className={`connection-dot ${firebaseConfigured ? 'live' : ''}`} /> {firebaseConfigured ? 'Firebase connected' : 'Demo connection'}</div>
        <p className="connection-copy">{firebaseConfigured ? 'Realtime listeners are active.' : 'Add Firebase variables to enable live data.'}</p>
      </div>
      <div className="user-mini"><div className="avatar">FM</div><div><div className="user-name">Farm manager</div><div className="user-role">Protected workspace</div></div><button className="sidebar-logout" onClick={signOut} aria-label="Sign out"><LogOut size={15} /></button></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="topbar-left"><button className="mobile-menu" onClick={() => setOpen(!open)} aria-label="Open menu"><Menu size={20} /></button><span className="crumb">Hearth &amp; Hectare <ChevronRight size={13} /> <strong>{pageName(location)}</strong></span></div><div className="top-actions"><Link href="/notifications" className="icon-button" aria-label="Notifications"><Bell /></Link><Link href="/settings" className="icon-button" aria-label="Settings"><Settings /></Link></div></header>
      {children}
    </main>
  </div>;
}

function Overview() {
  const [system] = useFirebaseValue('/system', demoSystem, emptySystem);
  const [schedules] = useFirebaseCollection<Schedule>('/feedingSchedules', demoSchedules);
  const [logs] = useFirebaseCollection<Log>('/logs', demoLogs, 50);
  const now = useClock();
  const next = useMemo(
    () => schedules.filter(schedule => schedule.enabled).sort((a, b) => a.time.localeCompare(b.time))[0],
    [schedules],
  );
  const latestLogs = [...logs].sort((a, b) => b.timestamp - a.timestamp).slice(0, 4);
  const online = isDeviceOnline(firebaseConfigured ? system.lastSeen : now, now);
  return <div className="page">
    <PageHeading eyebrow="Live control room" title="Farm overview" subtitle="A clear view of the systems keeping the barn on schedule." action={<Link className="button button-primary" href="/manual"><Power /> Manual controls</Link>} />
    <div className="grid stats-grid">
      <div className="stat-card feed-stat"><Utensils className="stat-icon" /><FeedLevel value={system.feedLevel} /></div>
      <div className="stat-card"><Waves className="stat-icon" /><span className="stat-label">Feeder status</span><strong className="stat-value status-text">{system.feederStatus}</strong><span className="stat-note">Controller-reported state</span></div>
      <div className="stat-card"><Waves className="stat-icon" /><span className="stat-label">Rinse status</span><strong className="stat-value status-text">{system.rinseStatus}</strong><span className="stat-note">Controller-reported state</span></div>
      <div className="stat-card"><CalendarClock className="stat-icon" /><span className="stat-label">Next feeding</span><strong className="stat-value">{next?.time || '—'}</strong><span className="stat-note">{next ? `${next.duration} seconds` : 'No enabled schedule'}</span></div>
    </div>
    <div className="grid overview-grid">
      <section className="panel system-hero">
        <div className="hero-top"><div><div className="hero-kicker">Device state</div><div className="hero-title">{online ? 'Controller is reporting live' : 'Device offline'}</div></div><StatusBadge status={online ? 'Online' : 'Device offline'} tone={online ? 'success' : 'danger'} /></div>
        <div className="hero-metrics">
          <div className="hero-metric"><strong>{system.feederStatus}</strong><span>Feeder</span></div>
          <div className="hero-metric"><strong>{system.rinseStatus}</strong><span>Rinse</span></div>
          <div className="hero-metric"><strong>{displayTimestamp(system.lastSeen)}</strong><span>Last seen (Philippines time)</span></div>
        </div>
      </section>
      <section className="panel"><div className="panel-header"><div><h2 className="panel-title">Feeding schedule</h2><p className="panel-subtitle">Next enabled routine</p></div><CalendarClock size={16} /></div><div className="next-schedule"><strong>{next?.time || '—'}</strong><span>{next ? `${next.duration} seconds` : 'No enabled schedule'}</span></div><Link href="/feeding" className="text-link">Manage schedules <ChevronRight size={13} /></Link></section>
    </div>
    <section className="panel activity-panel"><div className="panel-header"><div><h2 className="panel-title">Recent activity</h2><p className="panel-subtitle">Latest events from the controller</p></div><Link href="/logs" className="text-link">View all <ChevronRight size={13} /></Link></div><ActivityList logs={latestLogs} /></section>
  </div>;
}

function ActivityList({ logs }: { logs: Log[] }) {
  return <div className="activity-list">{logs.length ? logs.map(log => <div className="activity-row" key={log.id}><span className="activity-time">{displayTimestamp(log.timestamp)}</span><span className="activity-dot"><Activity /></span><div><div className="activity-event">{log.message}</div><div className="activity-device">{log.type}</div></div></div>) : <div className="empty compact-empty"><Activity /><h3>No activity yet</h3></div>}</div>;
}

function SchedulePage({ kind }: { kind: 'feeding' | 'rinse' }) {
  const node = kind === 'feeding' ? '/feedingSchedules' : '/rinseSchedules';
  const isFeed = kind === 'feeding';
  const [items, setItems] = useFirebaseCollection<Schedule>(node, isFeed ? demoSchedules : demoRinse);
  const [modal, setModal] = useState<string | 'new' | null>(null);
  const [toast, setToast] = useState('');
  const current = items.find(item => item.id === modal);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const time = String(data.get('time') ?? '');
    const duration = Number(data.get('duration'));
    const enabled = data.get('enabled') === 'on';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !Number.isInteger(duration) || duration < 1 || duration > 60) {
      setToast('Enter a valid 24-hour time and a whole duration from 1 to 60 seconds.');
      return;
    }
    const value = { time, duration, enabled };
    try {
      if (firebaseConfigured) {
        if (modal === 'new') await addAtPath(node, value);
        else if (modal) await updateAtPath(`${node}/${modal}`, value);
      } else if (modal === 'new') {
        setItems(existing => [...existing, { ...value, id: `demo-${Date.now()}` }]);
      } else if (modal) {
        setItems(existing => existing.map(item => item.id === modal ? { ...value, id: item.id } : item));
      }
      setModal(null);
      setToast('Schedule saved');
    } catch {
      setToast('Could not save schedule. Check Firebase permissions and the time format.');
    }
  };

  const toggle = async (item: Schedule) => {
    try {
      if (firebaseConfigured) await updateAtPath(`${node}/${item.id}`, { enabled: !item.enabled });
      else setItems(existing => existing.map(currentItem => currentItem.id === item.id ? { ...currentItem, enabled: !currentItem.enabled } : currentItem));
    } catch {
      setToast('Could not update schedule.');
    }
  };

  const remove = async (id: string) => {
    if (!confirm('Delete this schedule?')) return;
    try {
      if (firebaseConfigured) await removeAtPath(`${node}/${id}`);
      else setItems(existing => existing.filter(item => item.id !== id));
    } catch {
      setToast('Could not delete schedule.');
    }
  };

  return <div className="page">
    <PageHeading eyebrow={isFeed ? 'Daily nutrition' : 'Clean water lines'} title={isFeed ? 'Feeding schedules' : 'Rinse cycles'} subtitle="Schedules use Philippines local time and synchronize to Firebase in realtime." action={<button className="button button-primary" onClick={() => setModal('new')}><Plus /> Add schedule</button>} />
    <div className="panel schedule-card">
      <div className="panel-header"><div><h2 className="panel-title">{items.length} routines</h2><p className="panel-subtitle">Duration is 1–60 seconds.</p></div><span className="badge badge-neutral"><CalendarClock size={12} /> 24-hour time</span></div>
      <div className="schedule-list">{items.length ? items.map(item => <div className="schedule-row" key={item.id}>
        <div className="time-block">{item.time}</div>
        <div className="schedule-main"><div className="schedule-label">{isFeed ? 'Feeding routine' : 'Rinse routine'}</div><div className="schedule-meta">{item.duration} seconds · {item.enabled ? 'Enabled' : 'Disabled'}</div></div>
        <button className={`toggle ${item.enabled ? 'on' : ''}`} onClick={() => toggle(item)} aria-label={`${item.enabled ? 'Disable' : 'Enable'} schedule`} aria-pressed={item.enabled} />
        <div className="row-actions"><button onClick={() => setModal(item.id)} aria-label="Edit schedule"><Pencil /></button><button onClick={() => remove(item.id)} aria-label="Delete schedule"><Trash2 /></button></div>
      </div>) : <div className="empty"><CalendarClock /><h3>No schedules yet</h3><p>Add the first routine for this system.</p></div>}</div>
    </div>
    {modal && <div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="schedule-dialog-title">
      <div className="modal-head"><div><p className="eyebrow">{isFeed ? 'Feeding routine' : 'Rinse routine'}</p><div className="modal-title" id="schedule-dialog-title">{modal === 'new' ? 'Add schedule' : 'Edit schedule'}</div></div><button className="modal-close" onClick={() => setModal(null)} aria-label="Close dialog"><X /></button></div>
      <form onSubmit={save}><div className="form-grid">
        <div className="field"><label htmlFor="schedule-time">Start time (Philippines)</label><input id="schedule-time" name="time" type="time" defaultValue={current?.time || '08:00'} required /></div>
        <div className="field"><label htmlFor="schedule-duration">Duration (seconds)</label><input id="schedule-duration" name="duration" type="number" min="1" max="60" step="1" defaultValue={current?.duration || 10} required /></div>
        <label className="schedule-enabled"><input name="enabled" type="checkbox" defaultChecked={current?.enabled ?? true} /> Enabled</label>
      </div><div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setModal(null)}>Cancel</button><button className="button button-primary"><Check /> Save schedule</button></div></form>
    </div></div>}
    {toast && <Toast message={toast} onClose={() => setToast('')} />}
  </div>;
}

function Manual() {
  const [manualControl, setManualControl, manualReady] = useFirebaseValue('/manualControl', emptyManualControl, emptyManualControl);
  const [system] = useFirebaseValue('/system', demoSystem, emptySystem);
  const [toast, setToast] = useState('');
  const demoTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (demoTimer.current !== null) window.clearTimeout(demoTimer.current);
  }, []);

  const operate = async (key: keyof ManualControl, label: string) => {
    try {
      if (firebaseConfigured) {
        await updateAtPath('/manualControl', { [key]: true });
      } else {
        setManualControl(current => ({ ...current, [key]: true }));
        if (demoTimer.current !== null) window.clearTimeout(demoTimer.current);
        demoTimer.current = window.setTimeout(
          () => setManualControl(current => ({ ...current, [key]: false })),
          10_000,
        );
      }
      setToast(`${label} request sent`);
    } catch {
      setToast('Could not send request. Check Firebase permissions.');
    }
  };

  return <div className="page">
    <PageHeading eyebrow="Direct operation" title="Manual control" subtitle="Requests stay disabled until the ESP32 resets their Firebase value." />
    <div className="panel manual-warning"><AlertTriangle size={17} /><div><strong>Check the barn before starting</strong><p>The ESP32 runs a manual action for 10 seconds, then resets its request value.</p></div></div>
    <div className="grid manual-grid">{[
      { key: 'feed' as const, label: 'Feeding', icon: Utensils, status: system.feederStatus },
      { key: 'rinse' as const, label: 'Rinse cycle', icon: Waves, status: system.rinseStatus },
    ].map(control => {
      const Icon = control.icon;
      const pending = manualControl[control.key];
      return <div className="panel manual-card" key={control.key}>
        <div className="manual-symbol"><Icon /></div><h3>{control.label}</h3><p>Send a one-time request to the controller.</p>
        <div className={`manual-state ${control.status === 'running' ? 'running' : ''}`}>{pending ? 'Request pending' : control.status === 'running' ? 'Running now' : 'Ready to operate'}</div>
        <button className="button button-primary manual-btn" onClick={() => operate(control.key, control.label)} disabled={!manualReady || pending}><Power /> {!manualReady ? 'Checking controller…' : pending ? 'Request pending' : `Start ${control.label}`}</button>
      </div>;
    })}</div>
    {toast && <Toast message={toast} onClose={() => setToast('')} />}
  </div>;
}

function Monitoring() {
  const [system] = useFirebaseValue('/system', demoSystem, emptySystem);
  const now = useClock();
  const online = isDeviceOnline(firebaseConfigured ? system.lastSeen : now, now);
  return <div className="page">
    <PageHeading eyebrow="Live telemetry" title="Monitoring" subtitle="Live controller values from the /system node." />
    <div className="panel system-hero monitoring-hero"><div className="hero-top"><div><div className="hero-kicker">Device state</div><div className="hero-title">{online ? 'Controller is reporting live' : 'Device offline'}</div></div><StatusBadge status={online ? 'Online' : 'Device offline'} tone={online ? 'success' : 'danger'} /></div>
      <div className="hero-metrics"><div className="hero-metric"><strong>{system.feederStatus}</strong><span>Feeder</span></div><div className="hero-metric"><strong>{system.rinseStatus}</strong><span>Rinse</span></div><div className="hero-metric"><strong>{displayTimestamp(system.lastSeen)}</strong><span>Last seen (Philippines time)</span></div></div>
    </div>
    <section className="panel sensor-card"><div className="panel-header"><div><h2 className="panel-title">Feed level</h2><p className="panel-subtitle">Reported by the ESP32 controller</p></div><Gauge size={16} /></div><FeedLevel value={system.feedLevel} /></section>
  </div>;
}

function Logs() {
  const [query, setQuery] = useState('');
  const [logs] = useFirebaseCollection<Log>('/logs', demoLogs, 50);
  const latestLogs = [...logs].sort((a, b) => b.timestamp - a.timestamp).slice(0, 50);
  const filtered = latestLogs.filter(log => `${log.type} ${log.message}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="page">
    <PageHeading eyebrow="Traceable operations" title="Activity logs" subtitle="The latest 50 controller events, newest first." />
    <section className="panel table-panel"><div className="table-toolbar"><div><h2 className="panel-title">Event history</h2><p className="panel-subtitle">Showing {filtered.length} of {latestLogs.length} events</p></div><div className="search-wrap"><Search /><input type="search" placeholder="Search activity" value={query} onChange={event => setQuery(event.target.value)} /></div></div>
      {filtered.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Timestamp (Philippines)</th><th>Type</th><th>Message</th></tr></thead><tbody>{filtered.map(log => <tr key={log.id}><td className="mono">{displayTimestamp(log.timestamp)}</td><td><span className="badge badge-neutral">{log.type}</span></td><td><strong>{log.message}</strong></td></tr>)}</tbody></table></div> : <div className="empty"><Search /><h3>No matching activity</h3></div>}
    </section>
  </div>;
}

function readNotificationIds() {
  try {
    const saved = localStorage.getItem('sfd-notifications-read');
    const parsed: unknown = saved ? JSON.parse(saved) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set<string>();
  }
}

function Notifications() {
  const [items, setItems] = useFirebaseCollection<Notification>('/notifications', demoNotifications);
  const [readIds, setReadIds] = useState(readNotificationIds);
  const [toast, setToast] = useState('');
  const orderedItems = [...items].sort((a, b) => b.timestamp - a.timestamp);
  const unreadCount = orderedItems.filter(item => !readIds.has(item.id)).length;

  const toggleRead = (id: string) => {
    const updated = new Set(readIds);
    if (updated.has(id)) updated.delete(id);
    else updated.add(id);
    setReadIds(updated);
    try {
      localStorage.setItem('sfd-notifications-read', JSON.stringify([...updated]));
    } catch {
      setToast('Could not save notification read status in this browser.');
    }
  };

  const clear = async (item: Notification) => {
    try {
      if (firebaseConfigured) await removeAtPath(`/notifications/${item.id}`);
      else setItems(existing => existing.filter(current => current.id !== item.id));
      const updated = new Set(readIds);
      updated.delete(item.id);
      setReadIds(updated);
      localStorage.setItem('sfd-notifications-read', JSON.stringify([...updated]));
    } catch {
      setToast('Could not clear notification. Check Firebase permissions.');
    }
  };

  return <div className="page">
    <PageHeading eyebrow="Controller messages" title="Notifications" subtitle={`${unreadCount} unread · Read status is saved in this browser.`} />
    <div className="inbox-list">{orderedItems.length ? orderedItems.map(item => <div className={`notification-row ${readIds.has(item.id) ? '' : 'unread'}`} key={item.id}>
      <div className="notification-icon"><Bell /></div><div className="notification-body"><div className="notification-message">{item.message}</div><div className="notification-date">{displayTimestamp(item.timestamp)} · Philippines time</div></div>
      <div className="notification-actions"><button className="button button-quiet" onClick={() => toggleRead(item.id)}>{readIds.has(item.id) ? 'Mark unread' : 'Mark read'}</button><button className="button button-quiet" onClick={() => clear(item)} aria-label="Clear notification"><X size={14} /><span className="clear-label">Clear</span></button></div>
    </div>) : <div className="empty"><Bell /><h3>No notifications yet</h3><p>Messages from the controller will appear here.</p></div>}</div>
    {toast && <Toast message={toast} onClose={() => setToast('')} />}
  </div>;
}

function SettingsPage() {
  return <div className="page">
    <PageHeading eyebrow="Farm configuration" title="Firebase setup" subtitle="Add these values as Replit Secrets to enable Firebase email/password login and live data." />
    <section className="panel settings-content">
      <h2 className="panel-title">{firebaseConfigured ? 'Firebase configuration complete' : 'Missing Firebase Secrets'}</h2>
      <p className="panel-subtitle">{firebaseConfigured ? 'All required configuration keys are present. Secret values are never shown here.' : 'Create a Replit Secret for each missing key, then restart the Vite app.'}</p>
      <ul className="secret-list">{(firebaseConfigured ? firebaseConfigKeys : missingFirebaseConfig).map(name => <li key={name}><code>{name}</code><span>{firebaseConfigured ? 'Configured' : 'Missing'}</span></li>)}</ul>
      {!firebaseConfigured && <p className="secret-note">Enable Email/Password in Firebase Authentication. Firebase client configuration belongs in Vite environment variables; never put service-account credentials in the frontend.</p>}
    </section>
  </div>;
}

function Login() {
  const [, setLocation] = useLocation();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email'));
    const password = String(data.get('password'));
    setBusy(true);
    setError('');
    try {
      if (firebaseConfigured) await signIn(email, password);
      else localStorage.setItem('sfd-auth', 'signedIn');
      setLocation('/');
    } catch {
      setError('We could not sign you in. Check your details or Firebase permissions.');
    } finally {
      setBusy(false);
    }
  };
  return <div className="login-page"><div className="login-visual"><Brand /><div className="login-quote">IoT-Based Precision Feeding and Timer Controlled Rinse System</div><div className="login-note">Swine Farm Control keeps the small, important signals close.</div></div><div className="login-form-wrap"><form className="login-form" onSubmit={submit}>
    <p className="eyebrow">Swine Farm Control</p><h1>LOGIN</h1><p className="lede">Sign in to your farm control room.</p>
    {error && <div className="alert" role="alert">{error}</div>}
    <div className="field"><label htmlFor="login-email">Email address</label><input id="login-email" name="email" type="email" autoComplete="username" required /></div>
    <div className="field"><label htmlFor="login-password">Password</label><input id="login-password" name="password" type="password" autoComplete="current-password" minLength={6} required /></div>
    <button className="button button-primary" style={{ width: '100%', marginTop: 22 }} disabled={busy}><ShieldCheck /> {busy ? 'Checking credentials…' : 'Sign in securely'}</button>
    <p className="login-help">{firebaseConfigured ? 'Protected by Firebase Email/Password Authentication.' : 'Demo mode is active until Firebase variables are added.'}</p>
    {!firebaseConfigured && missingFirebaseConfig.length > 0 && <p className="login-secrets">Missing: {missingFirebaseConfig.join(', ')}</p>}
  </form></div></div>;
}

function NotFound() {
  return <div className="page"><div className="empty"><CircleHelp /><h3>Page not found</h3><Link href="/" className="button button-primary">Back to control room</Link></div></div>;
}

function Protected({ children }: { children: ReactNode }) {
  const [location, setLocation] = useLocation();
  const [user, setUser] = useState<unknown>(firebaseConfigured ? undefined : localStorage.getItem('sfd-auth') ? { demo: true } : null);
  const [ready, setReady] = useState(!firebaseConfigured);
  useEffect(() => firebaseConfigured ? subscribeToAuth(next => { setUser(next); setReady(true); }) : undefined, []);
  useEffect(() => {
    if (ready && !user && location !== '/login') setLocation('/login');
  }, [ready, user, location, setLocation]);
  if (!ready || !user) return null;
  return <Shell>{children}</Shell>;
}

function Router() {
  return <Switch>
    <Route path="/login" component={Login} />
    <Route path="/"><Protected><Overview /></Protected></Route>
    <Route path="/feeding"><Protected><SchedulePage kind="feeding" /></Protected></Route>
    <Route path="/rinse"><Protected><SchedulePage kind="rinse" /></Protected></Route>
    <Route path="/manual"><Protected><Manual /></Protected></Route>
    <Route path="/monitoring"><Protected><Monitoring /></Protected></Route>
    <Route path="/logs"><Protected><Logs /></Protected></Route>
    <Route path="/notifications"><Protected><Notifications /></Protected></Route>
    <Route path="/settings"><Protected><SettingsPage /></Protected></Route>
    <Route component={NotFound} />
  </Switch>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

const queryClient = new QueryClient();

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><RoutedErrorBoundary><Router /></RoutedErrorBoundary></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
