'use client';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from './CommunicationsHistory';
import styles from './communications.module.css';
import { signupImportData, signupImportMutation } from '@/lib/actions/signup-import';
import type { SignupScheduleInput } from '@/packages/communications/src/signup-import';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const blank: SignupScheduleInput = { name: 'Weekly signup import', season_id: '', destination_id: '', timezone: 'America/Toronto', weekday: 4,
  local_time: '20:00:00', session_weekday: 7, opening_weekday: 1, opening_time: '21:00:00', capacity: 21, enabled: false };
type Data = Awaited<ReturnType<typeof signupImportData>>;
export function SignupImports({initial}: {initial?:Data} = {}) {
  const [data, setData] = useState<Data | null>(initial??null), [error, setError] = useState('');
  const [schedule, setSchedule] = useState<SignupScheduleInput & { id?: string }>(blank);
  const [editing, setEditing] = useState(false), [pending, start] = useTransition();
  async function refresh() { try { setData(await signupImportData()); setError(''); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load signup imports'); } }
  useEffect(() => { void refresh(); const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 30000); return () => clearInterval(timer); }, []);
  function mutate(operation: string, payload: Record<string, unknown>, after?: () => void) {
    start(async () => { const result = await signupImportMutation(operation, payload); if (result.error) { toast.error(result.error); return; }
      toast.success(['run_now','rerun'].includes(operation) ? 'Import queued. The worker will import automatically when all checks pass; otherwise open WhatsApp import to resolve it.' : 'Saved'); after?.(); await refresh(); });
  }
  return <div className={`${styles.page} gap-4`}>
    <div className="panel grid gap-3 p-4"><h2 className="section-title">Scheduled signup imports</h2>
      <p className="text-sm text-slate-600">Read the latest signup at execution time, prioritize listed season members, and fill remaining spots in message order. Unresolved identities are completed through WhatsApp import before a session is created.</p>
      <p className="text-xs text-slate-500">Requires database migrations through 116 and an updated Mac worker configured with the website URL. Import schedules work independently of automatic outgoing messages.</p>
      <div className={styles.actions}><button className="btn-primary" onClick={() => { setSchedule(blank); setEditing(true); }}>Add import schedule</button><button className="btn-secondary" onClick={() => void refresh()}>Refresh</button></div>
    </div>
    {error && <p role="alert" className="panel p-4 text-rose-700">{error}</p>}
    {editing && <form className="panel grid gap-3 p-4 md:grid-cols-2" onSubmit={event => { event.preventDefault(); mutate('save', schedule, () => setEditing(false)); }}>
      <label className="grid gap-1 text-sm">Name<input className="input" required value={schedule.name} onChange={e => setSchedule({ ...schedule, name: e.target.value })}/></label>
      <label className="grid gap-1 text-sm">Season<select className="input" required value={schedule.season_id} onChange={e => setSchedule({ ...schedule, season_id: e.target.value })}><option value="">Select season</option>{data?.seasons.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm">WhatsApp group<select className="input" required value={schedule.destination_id} onChange={e => setSchedule({ ...schedule, destination_id: e.target.value })}><option value="">Select group</option>{data?.destinations.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Timezone<input className="input" required value={schedule.timezone} onChange={e => setSchedule({ ...schedule, timezone: e.target.value })}/></label>
      <Weekday label="Execution day" value={schedule.weekday} onChange={weekday => setSchedule({ ...schedule, weekday })}/>
      <label className="grid gap-1 text-sm">Execution time<input className="input" type="time" required value={schedule.local_time.slice(0, 5)} onChange={e => setSchedule({ ...schedule, local_time: `${e.target.value}:00` })}/></label>
      <Weekday label="Session day (on or after execution)" value={schedule.session_weekday} onChange={session_weekday => setSchedule({ ...schedule, session_weekday })}/>
      <label className="grid gap-1 text-sm">Maximum confirmed players<input className="input" type="number" min={1} max={200} required value={schedule.capacity} onChange={e => setSchedule({ ...schedule, capacity: Number(e.target.value) })}/></label>
      <Weekday label="Signup opening day" value={schedule.opening_weekday} onChange={opening_weekday => setSchedule({ ...schedule, opening_weekday })}/>
      <label className="grid gap-1 text-sm">Signup opening time<input className="input" type="time" required value={schedule.opening_time.slice(0, 5)} onChange={e => setSchedule({ ...schedule, opening_time: `${e.target.value}:00` })}/></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={schedule.enabled} onChange={e => setSchedule({ ...schedule, enabled: e.target.checked })}/>Enabled</label>
      <div className={styles.actions}><button className="btn-primary" disabled={pending}>Save schedule</button><button className="btn-secondary" type="button" onClick={() => setEditing(false)}>Cancel</button></div>
    </form>}
    {data?.schedules.map(s => <div key={s.id} className="panel grid gap-2 p-4"><div className="flex flex-wrap justify-between gap-2"><strong>{s.name}</strong><StatusBadge tone={s.enabled?'success':'neutral'}>{s.enabled ? 'Enabled' : 'Disabled'}</StatusBadge></div>
      <p className="text-sm">{weekdays[s.weekday - 1]} · {s.local_time} · {s.timezone} · capacity {s.capacity}</p><p className="text-sm">{data.seasons.find(v => v.id === s.season_id)?.name} · <bdi dir="auto">{data.destinations.find(v => v.id === s.destination_id)?.name}</bdi></p>
      <div className={styles.actions}><button className="btn-secondary" onClick={() => { setSchedule(s as SignupScheduleInput & { id: string }); setEditing(true); }}>Edit</button><button disabled={pending} className="btn-secondary" onClick={() => mutate('save', { ...s, enabled: !s.enabled })}>{s.enabled ? 'Disable' : 'Enable'}</button><button className="btn-primary" disabled={pending || !s.enabled || data.runs.some(r => r.schedule_id === s.id && ['queued', 'reading'].includes(r.status))} title={!s.enabled ? 'Enable this schedule to run it manually' : undefined} onClick={() => { if (window.confirm('Read and import the latest signup now? Fully resolved signups create attendance and charges automatically. The Mac worker must be running.')) mutate('run_now', { id: s.id }); }}>Run now</button></div>
    </div>)}
    <h2 className="font-semibold">Import history and review queue</h2>
    {!data?.runs.length && <p className="text-sm text-slate-500">No import runs yet.</p>}
    {data?.runs.map(value => <div key={value.id} className="panel grid gap-2 p-4"><div className="flex flex-wrap justify-between gap-2"><strong>Session {value.target_date}</strong><StatusBadge tone={value.status==='failed'?'error':value.status==='completed'?'success':'neutral'}>{value.status.replaceAll('_', ' ')}</StatusBadge></div>
      <p className="text-xs text-slate-500">Execution: {new Date(value.scheduled_at).toLocaleString('en-CA', { timeZone: value.configuration.timezone, timeZoneName: 'short' })}</p>
      {value.status === 'needs_review' && value.session_id && <p className="text-sm text-amber-800">Open WhatsApp import to resolve this signup and confirm attendance and charges.</p>}
      {value.error && <p className="text-sm text-amber-800">{value.error}</p>}
      {value.session_id && <a className="text-sm underline" href={`/sessions/${value.session_id}`}>Open prepared session</a>}
      <div className={styles.actions}><a className="btn-secondary" href={data.reviewLinks[value.id]}>View / review in WhatsApp import</a><button className="btn-secondary" disabled={pending || ['queued', 'reading'].includes(value.status)} onClick={() => { if (window.confirm('Read the latest signup for this session again? The shared importer will check the updated roster before applying it.')) mutate('rerun', { id: value.id }); }}>Read latest again</button></div>
    </div>)}

  </div>;
}
function Weekday({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label className="grid gap-1 text-sm">{label}<select className="input" value={value} onChange={e => onChange(Number(e.target.value))}>{weekdays.map((day, i) => <option key={day} value={i + 1}>{day}</option>)}</select></label>;
}
