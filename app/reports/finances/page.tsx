import { SeasonChargeBreakdown } from "@/components/SeasonChargeBreakdown";
import Link from 'next/link';
import { FinancialLedger } from '@/components/FinancialLedger';
import { getScopedPath } from '@/lib/tenant-server';
import { AppShell } from '../../(shell)';
import { loadCashReport } from '@/lib/cash-report-server';
import type { CashFilters } from '@/lib/cash-report';
import { money } from '@/lib/utils';

export default async function FinancialReport({ searchParams }: { searchParams: Promise<CashFilters> }) {
  const input = await searchParams;
  const reportPath = await getScopedPath("/reports/finances");
  let result: Awaited<ReturnType<typeof loadCashReport>>;
  try { result = await loadCashReport(input); }
  catch (error) { return <AppShell><h1 className="page-title">Financial report</h1><p role="alert" className="mt-4 text-rose-700">{error instanceof Error ? error.message : 'Cash report is unavailable.'}</p><Link className="btn-secondary mt-4" href={reportPath}>Reset report</Link></AppShell>; }
  const { report, filters, program, supabase } = result;
  const { data: seasons, error } = await supabase.from('seasons').select('id,name').eq('program_id', program.id).order('start_date', { ascending: false });
  if (error) throw new Error(error.message);
  const params = new URLSearchParams({ from: filters.from, to: filters.to, season: filters.season, pageSize: String(filters.pageSize) });
  const pageHref = (page: number) => `${reportPath}?${params}&page=${page}`;
  const pages = Math.max(1, Math.ceil(report.count / filters.pageSize));
  const state = (amount: number) => Number(amount) < 0 ? 'Deficit' : Number(amount) > 0 ? 'Positive cash balance' : 'Balanced';
  const amount = (value: number) => money(Number(value));
  return <AppShell>
    <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h1 className="page-title">Financial report</h1><a className="btn-secondary max-w-full whitespace-normal text-center" href={`${reportPath}/export?${params}`}>Export full report CSV</a></div>
    <p className="mb-2 text-sm text-slate-600">Follow money received and spent in {program.name ?? 'this program'}. Cash includes unused player funds. A positive balance does not necessarily mean profit.</p>
    <p className="mb-5 text-xs text-slate-500">Uses transaction dates, not the date they were entered. Backdated changes can update historical balances. All seasons excludes internal season transfers.</p>
    <form className="panel mb-5 grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]">
      <label className="flex min-w-0 flex-col gap-1 text-sm">From date<input className="input block h-10 w-full min-w-0 max-w-full truncate" type="date" name="from" defaultValue={filters.from} required /></label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">To date<input className="input block h-10 w-full min-w-0 max-w-full truncate" type="date" name="to" defaultValue={filters.to} required /></label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">Season<select className="input block h-10 w-full min-w-0 max-w-full truncate" name="season" defaultValue={filters.season}><option value="">All seasons</option>{(seasons ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">Events per page<select className="input block h-10 w-full min-w-0 max-w-full truncate" name="pageSize" defaultValue={filters.pageSize}>{[10,25,50].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
      <button type="submit" className="btn-primary h-10 w-auto self-end justify-self-start whitespace-nowrap">Apply</button>
    </form>
    <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
      ['Opening Cash Balance', report.opening, 'Balance from transactions before the From date.'],
      ['Money In', report.money_in, 'Incoming money within the selected dates.'],
      ['Money Out', report.money_out, 'Outgoing money within the selected dates.'],
      ['Closing Cash Balance', report.closing, 'Opening balance plus money in minus money out.']
    ].map(([label, value, description]) => <section className="panel min-w-0 p-4" key={String(label)}><h2 className="text-sm font-semibold text-slate-600">{label}</h2><p className="mt-2 text-2xl font-semibold">{amount(Number(value))}</p>{(label === 'Opening Cash Balance' || label === 'Closing Cash Balance') && <p className={Number(value) < 0 ? 'text-rose-700' : 'text-slate-600'}>{state(Number(value))}</p>}<p className="mt-1 text-xs text-slate-500">{description}</p></section>)}</div>
    <p className="mb-3 text-sm text-slate-600">Each event shows all three running balances. Cash Balance is money held. Current Club Balance sets aside unused player funds; Projected Club Surplus also includes posted upcoming fees. Non-cash events change player funds without moving cash.</p>
    <p className="mb-3 text-xs text-slate-500">Historical figures use currently stored records and effective dates. Deleted records and previous versions of edited charges cannot be reconstructed. Credits are calculated separately for each player and season.</p>
    <FinancialLedger report={report} />
    {filters.season && <SeasonChargeBreakdown seasonId={filters.season}/>}
    {(Number(report.dashboard_current_difference ?? 0)!==0 || Number(report.dashboard_projected_difference ?? 0)!==0) && <p role="status" className="mt-3 text-sm text-amber-800">Today’s dashboard differs from this dated report: Current Club Balance difference {amount(report.dashboard_current_difference ?? 0)}; Projected Club Surplus difference {amount(report.dashboard_projected_difference ?? 0)}. Check future-dated records, payment adjustments, and charge posting dates.</p>}
    <nav aria-label="Cash report pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm"><p>Showing {report.count ? (report.page-1)*filters.pageSize+1 : 0}–{Math.min(report.page*filters.pageSize,report.count)} of {report.count} events</p><div className="flex max-w-full flex-wrap items-center gap-3">{report.page > 1 ? <Link className="btn-secondary" href={pageHref(report.page-1)}>Previous</Link> : <span aria-disabled="true" className="text-slate-400">Previous</span>}<span>Page {report.page} of {pages}</span>{report.page < pages ? <Link className="btn-secondary" href={pageHref(report.page+1)}>Next</Link> : <span aria-disabled="true" className="text-slate-400">Next</span>}</div></nav>
    </div>
  </AppShell>;
}
