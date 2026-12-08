'use client';

import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, History, Users } from 'lucide-react';
import styles from './communications.module.css';

interface Execution {
  id: string; scheduled_at: string; dispatch_at: string | null; acknowledgement_at: string | null;
  status: string; phase: string; is_test: boolean; latency_ms: number | null; error: string | null; provider_message_id: string | null;
}
export function StatusBadge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'success' | 'warning' | 'error' }) {
  return <span className={styles.badge} data-tone={tone}>{children}</span>;
}
function Timestamp({ value }: { value: string | null }) {
  if (!value) return <span className={styles.muted}>—</span>;
  const date = new Date(value);
  return <time dateTime={value} title={date.toLocaleString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short', fractionalSecondDigits: 3 })} className={styles.timestamp}>
    <span>{date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
    <small>{date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })}</small>
  </time>;
}
function ExecutionStatus({ execution }: { execution: Execution }) {
  const tone = execution.status === 'sent' ? 'success' : ['failed', 'missed'].includes(execution.status) ? 'error' : 'warning';
  return <div><StatusBadge tone={tone}>{execution.status}</StatusBadge><span className={styles.phase}>{execution.phase}</span></div>;
}
function ExecutionDetails({ execution }: { execution: Execution }) {
  if (!execution.error && !execution.provider_message_id) return <span className={styles.muted}>—</span>;
  return <details className="text-xs"><summary className="cursor-pointer font-medium text-slate-600">{execution.error ? 'View details' : 'Message ID'}</summary><p className="mt-2 break-words text-slate-500">{execution.error || execution.provider_message_id}</p></details>;
}
export function ExecutionHistory({ executions }: { executions: Execution[] }) {
  const [page, setPage] = useState(1);
  const pageSize = 10, pages = Math.max(1, Math.ceil(executions.length / pageSize));
  const currentPage = Math.min(page, pages), start = (currentPage - 1) * pageSize;
  const visible = executions.slice(start, start + pageSize);
  return <section className="panel grid gap-5 p-5" aria-labelledby="execution-history-heading">
    <div className={styles.sectionHeader}><div><h2 id="execution-history-heading" className={styles.sectionTitle}><span className={styles.icon}><History size={18}/></span>Execution history</h2><p className={`${styles.muted} mt-2`}>Latest 100 executions · Times shown in your device&apos;s timezone.</p></div><StatusBadge>{executions.length} entries</StatusBadge></div>
    {!executions.length ? <div className={styles.empty}>No executions yet. Scheduled messages and tests will appear here.</div> : <>
      <div className={styles.desktopHistory}><table className={styles.historyTable}><thead><tr>{['Scheduled', 'Status', 'Dispatched', 'Acknowledged', 'Latency', 'Details'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{visible.map(execution => <tr key={execution.id}>
        <td><Timestamp value={execution.scheduled_at}/>{execution.is_test && <span className={`${styles.phase} font-semibold text-teal-700`}>Test message</span>}</td><td><ExecutionStatus execution={execution}/></td><td><Timestamp value={execution.dispatch_at}/></td><td><Timestamp value={execution.acknowledgement_at}/></td><td>{execution.latency_ms == null ? '—' : `${execution.latency_ms.toLocaleString()} ms`}</td><td><ExecutionDetails execution={execution}/></td>
      </tr>)}</tbody></table></div>
      <div className={styles.mobileHistory}>{visible.map(execution => <article key={execution.id} className={styles.executionCard}>
        <div className={styles.executionHeader}><div><p className={`${styles.eyebrow} mb-2`}>{execution.is_test ? 'Test message' : 'Scheduled message'}</p><Timestamp value={execution.scheduled_at}/></div><ExecutionStatus execution={execution}/></div>
        <dl className={styles.executionTimes}><div><dt>Dispatched</dt><dd><Timestamp value={execution.dispatch_at}/></dd></div><div><dt>Acknowledged</dt><dd><Timestamp value={execution.acknowledgement_at}/></dd></div><div><dt>Latency</dt><dd>{execution.latency_ms == null ? '—' : `${execution.latency_ms.toLocaleString()} ms`}</dd></div><div><dt>Details</dt><dd><ExecutionDetails execution={execution}/></dd></div></dl>
      </article>)}</div>
    </>}
    <div className={styles.pagination}><p className={styles.muted} aria-live="polite">{executions.length ? `${start + 1}–${Math.min(start + pageSize, executions.length)} of ${executions.length} entries` : '0 entries'}</p><nav aria-label="Execution history pagination" className={styles.actions}><button type="button" className="btn-secondary" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16}/>Previous</button><span className={`${styles.muted} px-2`}>Page {currentPage} of {pages}</span><button type="button" className="btn-secondary" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Next<ChevronRight size={16}/></button></nav></div>
  </section>;
}
export function WhatsAppGroups({ destinations, pending, ready, onRefresh }: { destinations: Array<{ id: string; name: string }>; pending: boolean; ready: boolean; onRefresh: () => void }) {
  const groups = [...destinations].sort((a, b) => a.name.localeCompare(b.name));
  return <section className="panel grid gap-4 p-5"><details className={styles.groups}>
    <summary><span><span className={styles.sectionTitle}><span className={styles.icon}><Users size={18}/></span>WhatsApp groups<StatusBadge>{groups.length}</StatusBadge></span><span className={`${styles.muted} mt-2 block`}>Expand to browse your discovered groups.</span></span><ChevronDown size={20} className={styles.chevron}/></summary>
    {groups.length ? <ul className={styles.groupGrid}>{groups.map(group => <li key={group.id} className={styles.groupItem}><Users size={16}/><bdi dir="auto" className={styles.groupName}>{group.name}</bdi></li>)}</ul> : <p className={`${styles.empty} mt-4`}>No groups discovered yet.</p>}
  </details><div className={styles.controls}><div className={styles.actions}><button disabled={pending || !ready} className="btn-secondary" onClick={onRefresh}>Refresh WhatsApp groups</button></div><p className={styles.muted}>While active, groups refresh every 15 minutes and requested actions normally arrive within 30 seconds. While idle, controls wait until the next check; restart for immediate use.</p></div></section>;
}
