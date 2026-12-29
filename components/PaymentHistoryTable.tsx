"use client";

import { Fragment, useId, useState } from "react";
import type { PaymentHistoryRow } from "@/app/payments/page";
import { money } from "@/lib/utils";

function Amount({ row }: { row: PaymentHistoryRow }) {
  return <span className="font-semibold tabular-nums">{money(row.amount)}{row.kind === "Waiver" ? " waived" : row.kind === "Refund" ? " refunded" : ""}</span>;
}

function Details({ row }: { row: PaymentHistoryRow }) {
  return <dl className="grid min-w-0 gap-3 p-4 text-sm sm:grid-cols-2 [overflow-wrap:anywhere]">
    {[["Date", row.date], ["Program", row.programName], ["Session", row.sessionLabel], ["Method", row.method], ["Paid sessions", row.sessionsCovered ?? "—"], ["Note", row.note || "—"]].map(([label, value]) => <div key={label} className={label === "Note" ? "min-w-0 whitespace-pre-wrap sm:col-span-2" : "min-w-0"}><dt className="text-slate-500">{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

export function PaymentHistoryTable({ rows }: { rows: PaymentHistoryRow[] }) {
  const prefix = useId();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  function toggle(id: string) {
    setExpanded(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  if (!rows.length) return <p className="panel p-6 text-center text-slate-500">No payment history yet.</p>;
  return <>
    <div className="grid min-w-0 gap-3 lg:hidden">{rows.map(row => <article key={row.id} className="panel min-w-0 p-4 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="min-w-0 font-semibold">{row.playerName}</h2><Amount row={row} /></div>
      <p className="mt-1 text-sm">{row.kind}</p>
      <p className="mt-1 text-sm text-slate-500">{row.date.slice(0, 10)} · {row.seasonName}</p>
      <details className="mt-3"><summary className="cursor-pointer py-2 text-sm font-semibold text-pitch">View details<span className="sr-only"> for {row.playerName}, {row.date.slice(0, 10)}</span></summary><Details row={row} /></details>
    </article>)}</div>
    <div className="panel hidden min-w-0 lg:block">
      <table className="w-full table-fixed text-left text-sm [overflow-wrap:anywhere]">
        <thead className="border-b border-line bg-slate-50 text-xs text-slate-600"><tr>{["Player / season", "Type", "Date", "Amount", "Details"].map(label => <th scope="col" key={label} className="p-3">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => {
          const open = expanded.has(row.id);
          const id = `${prefix}-${row.id}`;
          return <Fragment key={row.id}><tr className="border-b border-line [&>td]:p-3 [&>td]:align-top">
            <td><span className="font-semibold">{row.playerName}</span><span className="mt-1 block text-xs text-slate-500">{row.seasonName}</span></td><td>{row.kind}</td><td>{row.date.slice(0, 10)}</td><td><Amount row={row} /></td>
            <td><button type="button" className="min-h-11 text-left font-semibold text-pitch" aria-expanded={open} aria-controls={id} onClick={() => toggle(row.id)}>{open ? "Hide details" : "View details"}<span className="sr-only"> for {row.playerName}, {row.date.slice(0, 10)}</span></button></td>
          </tr><tr id={id} hidden={!open} className="border-b border-line bg-slate-50"><td colSpan={5}><Details row={row} /></td></tr></Fragment>;
        })}</tbody>
      </table>
    </div>
  </>;
}
