import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  Activity, AlertTriangle, Bell, CalendarClock, Check, ChevronRight, CircleCheckBig,
  CircleHelp, Clock3, Droplets, FileText, Gauge, Home, LogOut, Menu, Moon, Pencil, Plus,
  Power, Radio, RefreshCw, Search, Settings, ShieldCheck, Sprout, Sun, SunMedium, Trash2,
  Utensils, Waves, Wifi, X,
} from 'lucide-react';
import { Link, Route, Router as WouterRouter, Switch, useLocation } from 'wouter';
import {
  addWithServerTimestamp, firebaseConfigured, initializeDatabase, removeAtPath, signIn,
  signOutUser, subscribeToAuth, subscribeToCollection, subscribeToPath, updateAtPath,
} from '@/lib/firebase';
import { FeedingSchedulesPage, RinseSchedulesPage } from '@/features/schedules/ScheduleManager';

type System = {
  feedLevel: number; feedDistance: number; feederStatus: 'IDLE' | 'RUNNING';
  feederStatusReason: string; rinseStatus: 'IDLE' | 'RUNNING'; pumpStatus: 'ON' | 'OFF';
  systemStatus: 'ONLINE' | 'OFFLINE'; wifiStatus: string; firebaseStatus: string;
  gsmStatus: string; lastFeeding: number; lastRinse: number; updatedAt: number;
};
type Schedule = { id: string; time: string; duration: number; enabled: boolean; createdAt?: number };
type Log = { id: string; type: string; message: string; status: string; timestamp: number };
type Notification = { id: string; type: string; message: string; phone: string; status: string; timestamp: number };
type Settings = {
  farmerName: string; farmerPhone: string; lowFeedThreshold: number; containerHeightCm: number;
  emptyDistanceCm: number; fullDistanceCm: number; feederMaxRuntimeSec: number;
  pumpMaxRuntimeSec: number; systemEnabled: boolean; timezone: string;
};

const demoSystem: System = { feedLevel: 74, feedDistance: 15, feederStatus: 'IDLE', feederStatusReason: 'NORMAL', rinseStatus: 'IDLE', pumpStatus: 'OFF', systemStatus: 'ONLINE', wifiStatus: 'CONNECTED', firebaseStatus: 'CONNECTED', gsmStatus: 'CONNECTED', lastFeeding: Date.now() - 3600000, lastRinse: Date.now() - 7200000, updatedAt: Date.now() };
const demoSchedules: Schedule[] = [{ id: 'demo-morning', time: '06:00', duration: 10, enabled: true }, { id: 'demo-midday', time: '12:15', duration: 12, enabled: true }, { id: 'demo-evening', time: '17:45', duration: 10, enabled: true }];
const demoRinse: Schedule[] = [{ id: 'demo-rinse', time: '08:00', duration: 30, enabled: true }];
const demoLogs: Log[] = [{ id: 'demo-1', type: 'SYSTEM', message: 'Database initialized', status: 'SUCCESS', timestamp: Date.now() - 120000 }];
const demoNotifications: Notification[] = [];
const defaultSettings: Settings = { farmerName: '', farmerPhone: '', lowFeedThreshold: 20, containerHeightCm: 40, emptyDistanceCm: 45, fullDistanceCm: 5, feederMaxRuntimeSec: 15, pumpMaxRuntimeSec: 60, systemEnabled: true, timezone: 'Asia/Manila' };

const navGroups = [
  { label: 'Overview', items: [{ href: '/', label: 'Control room', icon: Home }] },
  { label: 'Operations', items: [{ href: '/feeding', label: 'Feeding', icon: Utensils }, { href: '/rinse', label: 'Rinse cycles', icon: Waves }, { href: '/manual', label: 'Manual control', icon: Power }] },
  { label: 'Insights', items: [{ href: '/monitoring', label: 'Monitoring', icon: Gauge }, { href: '/logs', label: 'Activity logs', icon: FileText }, { href: '/notifications', label: 'Notifications', icon: Bell }] },
];

function useFirebaseCollection<T extends Record<string, unknown>>(path: string, fallback: T[]) {
  const [items, setItems] = useState<T[]>(fallback);
  useEffect(() => firebaseConfigured ? subscribeToCollection<T>(path, setItems) : undefined, [path]);
  return items;
}
function useFirebaseValue<T>(path: string, fallback: T) {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => firebaseConfigured ? subscribeToPath<T>(path, next => next && setValue(current => ({ ...current as object, ...next as object } as T))) : undefined, [path]);
  return value;
}
function displayTimestamp(value: number) { return value ? new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never'; }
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

function Shell({ children }: { children: ReactNode }) {
  const [location, setLocation] = useLocation(); const [open, setOpen] = useState(false);
  const signOut = async () => { await signOutUser(); localStorage.removeItem('sfd-auth'); setLocation('/login'); };
  return <div className="app-shell"><aside className={`sidebar ${open ? 'open' : ''}`}><Brand /><nav>{navGroups.map(group => <div key={group.label}><div className="nav-section">{group.label}</div>{group.items.map(item => { const Icon = item.icon; return <Link key={item.href} href={item.href} className={`nav-link ${location === item.href ? 'active' : ''}`} onClick={() => setOpen(false)} data-testid={`link-${item.label.toLowerCase().replaceAll(' ', '-')}`}><Icon /><span>{item.label}</span></Link>; })}</div>)}</nav><div className="connection-card"><div className="connection-title"><i className={`connection-dot ${firebaseConfigured ? 'live' : ''}`} /> {firebaseConfigured ? 'Firebase connected' : 'Demo connection'}</div><p className="connection-copy">{firebaseConfigured ? 'Realtime listeners are active.' : 'Add Firebase variables to enable live data.'}</p></div><div className="user-mini"><div className="avatar">FM</div><div><div className="user-name">Farm manager</div><div className="user-role">Protected workspace</div></div><button className="sidebar-logout" onClick={signOut} aria-label="Sign out"><LogOut size={15} /></button></div></aside><main className="main-area"><header className="topbar"><div className="topbar-left"><button className="mobile-menu" onClick={() => setOpen(!open)} aria-label="Open menu"><Menu size={20} /></button>
<span className="crumb"><strong>{pageName(location)}</strong></span></div><div className="top-actions"><Link href="/notifications" className="icon-button" aria-label="Notifications"><Bell /></Link><Link href="/settings" className="icon-button" aria-label="Settings"><Settings /></Link></div></header>{children}</main></div>;
}

function Overview() {
  const system = useFirebaseValue<System>('/system', demoSystem);
  const schedules = useFirebaseCollection<Schedule>('/feedingSchedules', demoSchedules);
  const next = useMemo(() => schedules.filter(s => s.enabled).sort((a, b) => a.time.localeCompare(b.time))[0], [schedules]);
  const logs = useFirebaseCollection<Log>('/logs', demoLogs).sort((a, b) => b.timestamp - a.timestamp).slice(0, 4);
  return (
    <div className="page">
      <PageHeading eyebrow="Live control room" title="Farm overview" subtitle="A clear view of the systems keeping the barn on schedule." action={<Link className="button button-primary" href="/manual"><Power /> Manual controls</Link>} />

      {/* Recent activity — moved to the top, above the stat cards */}
      <section className="panel activity-panel" style={{ marginBottom: 16 }}>
        <div className="panel-header">
          <div><h2 className="panel-title">Recent activity</h2><p className="panel-subtitle">Latest events from the farm</p></div>
          <Link href="/logs" className="text-link">View all <ChevronRight size={13} /></Link>
        </div>
        <div className="activity-list">
          {logs.map(log => (
            <div className="activity-row" key={log.id}>
              <span className="activity-time">{displayTimestamp(log.timestamp)}</span>
              <span className="activity-dot"><Activity /></span>
              <div><div className="activity-event">{log.message}</div><div className="activity-device">{log.type}</div></div>
              <StatusBadge status={log.status} />
            </div>
          ))}
        </div>
      </section>

      <div className="grid stats-grid">
        <div className="stat-card"><Utensils className="stat-icon" /><span className="stat-label">Feed level</span><strong className="stat-value">{system.feedLevel < 0 ? '—' : `${system.feedLevel}%`}</strong><span className="stat-note">{system.feederStatusReason}</span></div>
        <div className="stat-card"><Waves className="stat-icon" /><span className="stat-label">Feeder status</span><strong className="stat-value">{system.feederStatus}</strong><span className="stat-note">{system.feederStatusReason}</span></div>
        <div className="stat-card"><Clock3 className="stat-icon" /><span className="stat-label">Next feeding</span><strong className="stat-value">{next?.time || '—'}</strong><span className="stat-note">{next ? `${next.duration} seconds` : 'No enabled schedule'}</span></div>
        <div className="stat-card"><Wifi className="stat-icon" /><span className="stat-label">System</span><strong className="stat-value">{system.systemStatus}</strong><span className="stat-note">{system.wifiStatus}</span></div>
      </div>

      <div className="grid overview-grid">
        <section className="panel system-hero">
          <div className="hero-top">
            <div><div className="hero-kicker">Device state</div><div className="hero-title">{system.systemStatus === 'ONLINE' ? 'Operating normally' : 'System is offline'}</div></div>
            <StatusBadge status={system.systemStatus} />
          </div>
          <div className="hero-metrics">
            <div className="hero-metric"><strong>{system.feederStatus}</strong><span>Feeder</span></div>
            <div className="hero-metric"><strong>{system.rinseStatus}</strong><span>Rinse</span></div>
            <div className="hero-metric"><strong>{system.pumpStatus}</strong><span>Pump</span></div>
            <div className="hero-metric"><strong>{displayTimestamp(system.updatedAt)}</strong><span>Last update</span></div>
          </div>
        </section>
        <section className="panel">
          <div className="panel-header">
            <div><h2 className="panel-title">Connections</h2><p className="panel-subtitle">Device communication status</p></div>
            <Radio size={16} />
          </div>
          <div className="status-list">
            {[['Wi-Fi', system.wifiStatus], ['Firebase', system.firebaseStatus], ['GSM', system.gsmStatus]].map(([label, value]) => (
              <div className="status-row" key={label}>
                <span className="status-name"><span className={`status-dot ${value === 'CONNECTED' ? 'good' : ''}`} />{label}</span>
                <span className="status-value">{value}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}


type FeedingPeriod = 'morning' | 'afternoon' | 'evening';
const feedingPeriods: { key: FeedingPeriod; label: string; range: string; start: string; end: string; defaultTime: string }[] = [
  { key: 'morning', label: 'Morning', range: '00:00–11:59', start: '00:00', end: '11:59', defaultTime: '06:00' },
  { key: 'afternoon', label: 'Afternoon', range: '12:00–17:59', start: '12:00', end: '17:59', defaultTime: '12:00' },
  { key: 'evening', label: 'Evening', range: '18:00–23:59', start: '18:00', end: '23:59', defaultTime: '18:00' },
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
      setFormError('Enter a valid time in 24-hour format.');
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
      <div className="time-block">{item.time}</div>
      <div className="schedule-main">
        <div className="schedule-label">{isFeed ? 'Feeding routine' : 'Rinse routine'}</div>
        <div className="schedule-meta">{item.duration} seconds · {item.enabled ? 'Enabled' : 'Disabled'}</div>
      </div>
      <button className={`toggle ${item.enabled ? 'on' : ''}`} onClick={() => toggle(item)} aria-label={`${item.enabled ? 'Disable' : 'Enable'} schedule at ${item.time}`} />
      <div className="row-actions">
        <button onClick={() => edit(item.id)} aria-label={`Edit schedule at ${item.time}`}><Pencil /></button>
        <button onClick={() => remove(item.id)} aria-label={`Delete schedule at ${item.time}`}><Trash2 /></button>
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
                  <span className="badge badge-neutral"><CalendarClock size={12} /> 24-hour time</span>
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
            <span className="badge badge-neutral"><CalendarClock size={12} /> 24-hour time</span>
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
  const system = useFirebaseValue<System>('/system', demoSystem); const [toast, setToast] = useState('');
  const operate = async (key: 'feed' | 'rinse', label: string) => { try { if (firebaseConfigured) { await updateAtPath('/manualControl', { [key]: true }); await addWithServerTimestamp('/logs', { type: key === 'feed' ? 'FEEDING' : 'RINSE', message: `Manual ${label} requested`, status: 'IN_PROGRESS' }, 'timestamp'); } setToast(`${label} request sent`); } catch { setToast('Could not send request. Check Firebase permissions.'); } };
  return <div className="page"><PageHeading eyebrow="Direct operation" title="Manual control" subtitle="These are momentary requests. Actual running state comes from the system node." /><div className="panel" style={{ marginBottom: 16, background: '#f8f0d9', borderColor: '#e8d49b' }}><div style={{ display: 'flex', gap: 11, alignItems: 'flex-start' }}><AlertTriangle size={17} color="#9a721c" /><div><div style={{ fontWeight: 700, fontSize: 12 }}>Check the barn before starting</div><div style={{ fontSize: 11, color: '#806a39', marginTop: 4 }}>The backend clears the request after it starts. This screen never treats the request boolean as a persistent switch.</div></div></div></div><div className="grid manual-grid">{[{ key: 'feed' as const, label: 'Feeding', icon: Utensils, status: system.feederStatus }, { key: 'rinse' as const, label: 'Rinse cycle', icon: Waves, status: system.rinseStatus }].map(control => { const Icon = control.icon; return <div className="panel manual-card" key={control.key}><div className="manual-symbol"><Icon /></div><h3>{control.label}</h3><p>Send a one-time request to the controller.</p><div className="manual-state">{control.status === 'RUNNING' ? 'Running now' : 'Ready to operate'}</div><button className="button button-primary manual-btn" onClick={() => operate(control.key, control.label)} disabled={control.status === 'RUNNING'}><Power /> Start {control.label}</button></div>; })}</div>{toast && <Toast message={toast} onClose={() => setToast('')} />}</div>;
}

function Monitoring() {
  const system = useFirebaseValue<System>('/system', demoSystem); const readings = [{ label: 'Feed level', value: system.feedLevel, unit: '%', detail: 'Calculated from distance sensor' }, { label: 'Feed distance', value: system.feedDistance, unit: 'cm', detail: 'Raw sensor distance' }];
  return <div className="page"><PageHeading eyebrow="Live telemetry" title="Monitoring" subtitle="The sensor and controller values available in the deployed schema." action={<button className="button button-secondary" onClick={() => location.reload()}><RefreshCw /> Refresh</button>} /><div className="panel system-hero" style={{ marginBottom: 16 }}><div className="hero-top"><div><div className="hero-kicker">Last updated {displayTimestamp(system.updatedAt)}</div><div className="hero-title">{system.systemStatus === 'ONLINE' ? 'Core readings are healthy' : 'Controller is offline'}</div></div><StatusBadge status={system.systemStatus} /></div><div className="hero-metrics"><div className="hero-metric"><strong>{system.feederStatus}</strong><span>Feeder</span></div><div className="hero-metric"><strong>{system.rinseStatus}</strong><span>Rinse</span></div><div className="hero-metric"><strong>{system.pumpStatus}</strong><span>Pump</span></div></div></div><div className="grid sensor-grid">{readings.map(reading => <div className="panel sensor-card" key={reading.label}><div className="panel-header"><div><h2 className="panel-title">{reading.label}</h2><p className="panel-subtitle">{reading.detail}</p></div><Gauge size={16} /></div><div><span className="sensor-value">{reading.value < 0 ? '—' : reading.value}</span><span className="sensor-unit">{reading.value < 0 ? 'unknown' : reading.unit}</span></div></div>)}</div></div>;
}

function Logs() { const [query, setQuery] = useState(''); const logs = useFirebaseCollection<Log>('/logs', demoLogs).sort((a, b) => b.timestamp - a.timestamp); const filtered = logs.filter(log => `${log.type} ${log.message} ${log.status}`.toLowerCase().includes(query.toLowerCase())); return <div className="page"><PageHeading eyebrow="Traceable operations" title="Activity logs" subtitle="Append-only events from the controller and dashboard." /><section className="panel table-panel"><div className="table-toolbar"><div><h2 className="panel-title">Event history</h2><p className="panel-subtitle">Showing {filtered.length} events</p></div><div className="search-wrap"><Search /><input type="search" placeholder="Search activity" value={query} onChange={e => setQuery(e.target.value)} /></div></div>{filtered.length ? <table className="data-table"><thead><tr><th>Timestamp</th><th>Type</th><th>Message</th><th>Status</th></tr></thead><tbody>{filtered.map(log => <tr key={log.id}><td className="mono">{displayTimestamp(log.timestamp)}</td><td><span className="badge badge-neutral">{log.type}</span></td><td><strong>{log.message}</strong></td><td><StatusBadge status={log.status} /></td></tr>)}</tbody></table> : <div className="empty"><Search /><h3>No matching activity</h3></div>}</section></div>; }
function Notifications() { const items = useFirebaseCollection<Notification>('/notifications', demoNotifications).sort((a, b) => b.timestamp - a.timestamp); return <div className="page"><PageHeading eyebrow="Controller messages" title="Notifications" subtitle="SMS delivery records from the deployed notification schema." /><div className="inbox-list">{items.length ? items.map(item => <div className="notification-row" key={item.id}><div className="notification-icon"><Bell /></div><div className="notification-body"><div className="notification-message">{item.message}</div><div className="notification-date">{item.type} · {displayTimestamp(item.timestamp)} · {item.phone || 'No phone recorded'}</div></div><StatusBadge status={item.status} /></div>) : <div className="empty"><Bell /><h3>No notifications yet</h3><p>Notifications will appear here when the controller records SMS delivery.</p></div>}</div></div>; }

function SettingsPage() {
  const savedSettings = useFirebaseValue<Partial<Settings>>('/settings', defaultSettings); const [form, setForm] = useState<Settings>({ ...defaultSettings, ...savedSettings }); const [toast, setToast] = useState('');
  useEffect(() => setForm(current => ({ ...current, ...savedSettings })), [savedSettings]);
  const change = (key: keyof Settings, value: string | boolean) => setForm(current => ({ ...current, [key]: typeof value === 'boolean' ? value : ['farmerName', 'farmerPhone', 'timezone'].includes(key) ? value : Number(value) }));
  const save = async () => { try { if (firebaseConfigured) await updateAtPath('/settings', form); setToast('Settings saved'); } catch { setToast('Could not save settings.'); } };
  const setup = async () => { try { await initializeDatabase(); setToast('Firebase database structure initialized'); } catch { setToast('Could not initialize. Sign in and configure Firebase first.'); } };
  return <div className="page"><PageHeading eyebrow="Farm configuration" title="Settings" subtitle="The singleton settings node is updated without overwriting fields outside this form." action={<button className="button button-secondary" onClick={setup}><DatabaseIcon /> Initialize database</button>} /><div className="panel settings-content"><div className="settings-section"><h2>Farm profile</h2><p>These values are stored under /settings.</p><div className="form-grid">{[['farmerName', 'Farmer name'], ['farmerPhone', 'Farmer phone'], ['timezone', 'Timezone']].map(([key, label]) => <div className="field" key={key}><label htmlFor={key}>{label}</label><input id={key} value={String(form[key as keyof Settings])} onChange={e => change(key as keyof Settings, e.target.value)} /></div>)}</div></div><div className="settings-section"><h2>Controller limits</h2><div className="form-grid">{[['lowFeedThreshold', 'Low feed threshold (%)'], ['containerHeightCm', 'Container height (cm)'], ['emptyDistanceCm', 'Empty distance (cm)'], ['fullDistanceCm', 'Full distance (cm)'], ['feederMaxRuntimeSec', 'Feeder max runtime (sec)'], ['pumpMaxRuntimeSec', 'Pump max runtime (sec)']].map(([key, label]) => <div className="field" key={key}><label htmlFor={key}>{label}</label><input id={key} type="number" value={Number(form[key as keyof Settings])} onChange={e => change(key as keyof Settings, e.target.value)} /></div>)}</div><div className="switch-line"><div><strong>System enabled</strong><small>Allow the controller to operate scheduled routines.</small></div><button className={`toggle ${form.systemEnabled ? 'on' : ''}`} onClick={() => change('systemEnabled', !form.systemEnabled)} aria-label="Toggle system enabled" /></div></div><div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}><button className="button button-primary" onClick={save}><Check /> Save changes</button></div></div>{toast && <Toast message={toast} onClose={() => setToast('')} />}</div>;
}
function DatabaseIcon() { return <FileText size={16} />; }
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

  return (
    <div className="login-page">
      <div className="login-visual">
        <Brand />
        <div className="login-quote text-left text-[40px] leading-snug">
          Development of an IoT-Based Precision Timer-Controlled Rinse System for Swine Production
        </div>
        <div className="login-note">Swine Farm Control keeps the small, important signals close.</div>
      </div>
      <div className="login-form-wrap">
        <form className="login-form" onSubmit={submit}>
          <p className="eyebrow">Swine Farm Control</p>
          <h1>Welcome back.</h1>
          <p className="lede">Sign in to your farm control room.</p>
          {error && <div className="alert">{error}</div>}
          <div className="field">
            <label htmlFor="login-email">Email address</label>
            <input id="login-email" name="email" type="email" autoComplete="email" required />
          </div>
          <div className="field">
            <label htmlFor="login-password">Password</label>
            <input id="login-password" name="password" type="password" autoComplete="current-password" minLength={6} required />
          </div>
          <button className="button button-primary" style={{ width: '100%', marginTop: 22 }} disabled={busy}>
            <ShieldCheck /> {busy ? 'Checking credentials…' : 'Sign in securely'}
          </button>
          <p className="login-help">
            {firebaseConfigured ? 'Protected by Firebase Authentication.' : 'Demo mode is active until Firebase variables are added.'}
          </p>
        </form>
      </div>
    </div>
  );
}
function NotFound() { return <div className="page"><div className="empty"><CircleHelp /><h3>Page not found</h3><Link href="/" className="button button-primary">Back to control room</Link></div></div>; }
function Protected({ children }: { children: ReactNode }) { const [location, setLocation] = useLocation(); const [user, setUser] = useState<unknown>(firebaseConfigured ? undefined : localStorage.getItem('sfd-auth') ? { demo: true } : null); const [ready, setReady] = useState(!firebaseConfigured); useEffect(() => firebaseConfigured ? subscribeToAuth(next => { setUser(next); setReady(true); }) : undefined, []); useEffect(() => { if (ready && !user && location !== '/login') setLocation('/login'); }, [ready, user, location, setLocation]); if (!ready || !user) return null; return <Shell>{children}</Shell>; }
function Router() { return <Switch><Route path="/login" component={Login} /><Route path="/"><Protected><Overview /></Protected></Route><Route path="/feeding"><Protected><FeedingSchedulesPage /></Protected></Route><Route path="/rinse"><Protected><RinseSchedulesPage /></Protected></Route><Route path="/manual"><Protected><Manual /></Protected></Route><Route path="/monitoring"><Protected><Monitoring /></Protected></Route><Route path="/logs"><Protected><Logs /></Protected></Route><Route path="/notifications"><Protected><Notifications /></Protected></Route><Route path="/settings"><Protected><SettingsPage /></Protected></Route><Route component={NotFound} /></Switch>; }
function RoutedErrorBoundary({ children }: { children: ReactNode }) { const [location] = useLocation(); return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>; }
const queryClient = new QueryClient();
function App() { return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><RoutedErrorBoundary><Router /></RoutedErrorBoundary></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>; }
export default App;
