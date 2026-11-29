import type { CashReport } from '@/lib/cash-report';
import { money } from '@/lib/utils';

const labels = ['Running Cash Balance', 'Current Club Balance', 'Projected Club Surplus'];
function Value({ value }: { value: number }) {
  return <span className={Number(value)<0 ? 'font-semibold text-rose-700' : 'font-semibold'}>{money(Number(value))}{Number(value)<0 && <span className="mt-1 block text-xs">Deficit</span>}</span>;
}
export function LedgerBoundary({ title, values }: { title: string; values: number[] }) {
  return <section className="my-3 rounded-lg border border-line bg-slate-50 p-4" aria-label={title}><h2 className="mb-3 text-sm font-semibold">{title}</h2><dl className="grid gap-3 sm:grid-cols-3">{labels.map((label,i)=><div className="min-w-0" key={label}><dt className="text-xs text-slate-600">{label}</dt><dd className="mt-1"><Value value={values[i]} /></dd></div>)}</dl></section>;
}
export function FinancialLedger({ report }: { report: CashReport }) {
  return <>
    <LedgerBoundary title="Opening balances" values={[report.opening,report.opening_current_club_balance,report.opening_projected_club_surplus]} />
    {!report.rows.length && <p className="panel p-6 text-center text-slate-600">No ledger events in this date range. Opening balances carry forward.</p>}
    {!!report.rows.length && <>
      <div className="panel hidden min-w-0 overflow-hidden xl:block"><table className="w-full table-fixed text-left text-sm"><colgroup><col className="w-[30%]" /><col className="w-[10%]" /><col className="w-[10%]" /><col className="w-[16%]" /><col className="w-[17%]" /><col className="w-[17%]" /></colgroup><thead className="border-b border-line bg-slate-50"><tr>{['Date / Particulars','In','Out',...labels].map(h=><th scope="col" className="p-3 align-top" key={h}>{h}</th>)}</tr></thead><tbody>{report.rows.map(row=><tr key={row.id} className="border-b border-line [&>td]:break-words [&>td]:p-3 [&>td]:align-top"><td><p className="mb-1 text-xs text-slate-500">#{row.number} · {row.date} · {row.season}</p><p className="font-semibold">{row.particulars}</p>{row.category==='non_cash' && <span className="mt-1 inline-block rounded bg-slate-100 px-2 py-1 text-xs">Non-cash</span>}<p className="mt-1 text-xs text-slate-600">{row.description}</p></td><td>{row.category==='non_cash' || !Number(row.money_in) ? '—' : money(Number(row.money_in))}</td><td>{row.category==='non_cash' || !Number(row.money_out) ? '—' : money(Number(row.money_out))}</td><td><Value value={row.balance} /></td><td><Value value={row.current_club_balance} /></td><td><Value value={row.projected_club_surplus} /></td></tr>)}</tbody></table></div>
      <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:hidden">{report.rows.map(row=><article className="panel min-w-0 p-4" key={row.id}><p className="text-xs text-slate-500">#{row.number} · {row.date} · {row.season}</p><h2 className="mt-1 font-semibold">{row.particulars}</h2>{row.category==='non_cash' && <p className="mt-1 text-xs font-semibold text-slate-600">Non-cash</p>}<p className="mt-1 text-sm text-slate-600">{row.description}</p><dl className="mt-3 grid grid-cols-2 gap-3 text-sm"><div><dt>In</dt><dd>{row.category==='non_cash' ? '—' : money(Number(row.money_in))}</dd></div><div><dt>Out</dt><dd>{row.category==='non_cash' ? '—' : money(Number(row.money_out))}</dd></div>{labels.map((label,i)=><div className="col-span-2 flex flex-wrap justify-between gap-2 border-t border-line pt-2" key={label}><dt>{label}</dt><dd><Value value={[row.balance,row.current_club_balance,row.projected_club_surplus][i]} /></dd></div>)}</dl></article>)}</div>
    </>}
    <LedgerBoundary title="Closing balances" values={[report.closing,report.current_club_balance,report.projected_club_surplus]} />
  </>;
}
