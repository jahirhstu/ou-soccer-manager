import Link from "next/link";
import { ArrowRightLeft, BadgeDollarSign, Download, MessageSquareText, Plus, Undo2 } from "lucide-react";
import { AppShell } from "../(shell)";
import { PaymentHistoryTable } from "@/components/PaymentHistoryTable";
import { fetchPaymentHistorySource } from "@/lib/payment-history";
import { PaymentFlashToast } from "@/components/PaymentFlashToast";
import { compareNumberDesc, compareText } from "@/lib/sorting";
import { balanceTransferLabel, balanceTransferTypes } from "@/lib/transfers";
import { createSupabaseServerClient, getCurrentProgram } from "@/lib/supabase/server";

type SortKey = "date_desc" | "date_asc" | "player" | "program" | "season" | "session" | "amount" | "sessions" | "method";
export type PaymentHistoryRow = {
  id: string;
  playerName: string;
  programName: string;
  seasonName: string;
  sessionLabel: string;
  date: string;
  amount: number;
  sessionsCovered: number | string | null;
  method: string;
  kind: string;
  note?: string | null;
};

export default async function PaymentsPage({
  searchParams
}: {
  searchParams: Promise<{ sort?: string; success?: string; page?: string; pageSize?: string }>;
}) {
  const filters = await searchParams;
  const supabase = await createSupabaseServerClient();
  const program = await getCurrentProgram();
  const sources = [
    () => supabase.from("payments").select("*,players(display_name),programs(name),seasons(name),sessions(session_date,name)").gt("amount", 0),
    () => supabase.from("session_player_charges").select("*,players(display_name),programs(name),seasons(name),sessions(session_date,name)").gt("waiver_amount", 0),
    () => supabase.from("ledger_entries").select("*,players!ledger_entries_player_id_fkey(display_name),programs(name),seasons(name)").eq("type", "refund_paid"),
    () => supabase.from("ledger_entries").select("*,players!ledger_entries_player_id_fkey(display_name),counterparty:players!ledger_entries_related_player_id_fkey(display_name),programs(name),seasons(name),sessions(session_date,name)").in("type", balanceTransferTypes).not("transfer_id", "is", null)
  ];
  const [data, waivers, refunds, transfers] = await Promise.all(sources.map(source => fetchPaymentHistorySource(() => {
    const query = source();
    return program?.id ? query.eq("program_id", program.id) : query;
  })));
  const sort = sortKey(filters.sort);
  const rows = sortRows([...paymentRows(data), ...waiverRows(waivers), ...refundRows(refunds), ...transferRows(transfers)], sort);
  const pageSize = [10, 25, 50].includes(Number(filters.pageSize)) ? Number(filters.pageSize) : 10;
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const requestedPage = Number(filters.page);
  const page = Math.min(totalPages, Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1);
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const pagination = (position: string) => <nav aria-label={`Payment history pagination ${position}`} className="my-4 flex flex-wrap items-center justify-between gap-3 text-sm">
    <p>Showing {rows.length ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, rows.length)} of {rows.length} records</p>
    <div className="flex flex-wrap items-center gap-3">
      {page > 1 ? <Link className="btn-secondary" href={`?sort=${sort}&pageSize=${pageSize}&page=${page - 1}`}>Previous</Link> : <span aria-disabled="true" className="text-slate-400">Previous</span>}
      <span>Page {page} of {totalPages}</span>
      {page < totalPages ? <Link className="btn-secondary" href={`?sort=${sort}&pageSize=${pageSize}&page=${page + 1}`}>Next</Link> : <span aria-disabled="true" className="text-slate-400">Next</span>}
    </div>
  </nav>;
  const playerTransfers = (transfers ?? []).filter(row => row.related_player_id && row.type === "credit_transferred_out");
  const csvCell = (value: unknown) => {
    const text = String(value ?? "");
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const transferCsv = ["Transfer ID,Date,Season,Funding player ID,Funding player,Recipient ID,Recipient,Amount,Session ID,Note",
    ...playerTransfers.map(row => [row.transfer_id, row.transfer_date, row.seasons?.name, row.player_id, row.players?.display_name,
      row.related_player_id, row.counterparty?.display_name, row.amount, row.session_id, row.transfer_note].map(csvCell).join(","))].join("\n");
  return (
    <AppShell>
      <PaymentFlashToast success={filters.success} />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">{program?.name ? `${program.name} payments` : "Payments"}</h1>
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          <Link className="btn-primary" href="/payments/new"><Plus className="h-4 w-4" /> Record payment</Link>
          <details className="min-w-0"><summary className="btn-secondary cursor-pointer">More actions</summary>
          <div className="mt-2 grid min-w-0 gap-2 [&>a]:justify-start [&>a]:whitespace-normal">
          <Link className="btn-secondary" href="/payments/reminders"><MessageSquareText className="h-4 w-4" /> WhatsApp reminders</Link>
          <Link className="btn-secondary" href="/payments/waiver"><BadgeDollarSign className="h-4 w-4" /> Record waiver</Link>
          <Link className="btn-secondary" href="/payments/refund"><Undo2 className="h-4 w-4" /> Record refund</Link>
          <Link className="btn-secondary" href="/payments/carry-forward"><ArrowRightLeft className="h-4 w-4" /> Carry forward balance</Link>
          <Link className="btn-secondary" href="/payments/new?source=credit"><ArrowRightLeft className="h-4 w-4" /> Transfer player credit</Link>
          {playerTransfers.length ? <a className="btn-secondary" download="player-credit-transfers.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(transferCsv)}`}><Download className="h-4 w-4" /> Export player transfers</a> : null}
          </div></details>
        </div>
      </div>
      <form className="panel grid min-w-0 gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label className="grid min-w-0 gap-1 text-sm">Sort by<select name="sort" defaultValue={sort} className="input w-full min-w-0">
          {[["date_desc", "Date: newest first"], ["date_asc", "Date: oldest first"], ["player", "Player A–Z"], ["program", "Program A–Z"], ["season", "Season A–Z"], ["session", "Session A–Z"], ["amount", "Amount: highest first"], ["sessions", "Paid sessions: highest first"], ["method", "Method A–Z"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="grid min-w-0 gap-1 text-sm">Records per page<select name="pageSize" defaultValue={pageSize} className="input w-full min-w-0">{[10, 25, 50].map(size => <option key={size} value={size}>{size}</option>)}</select></label>
        <button className="btn-secondary">Apply</button>
      </form>
      {pagination("top")}
      <PaymentHistoryTable key={`${sort}:${pageSize}:${page}`} rows={pageRows} />
      {pagination("bottom")}
    </AppShell>
  );
}

function sortKey(value: string | undefined): SortKey {
  if (value === "date_asc" || value === "player" || value === "program" || value === "season" || value === "session" || value === "amount" || value === "sessions" || value === "method") return value;
  return "date_desc";
}

function sortRows(rows: PaymentHistoryRow[], key: SortKey) {
  return [...rows].sort((left, right) => compareRows(left, right, key) || compareText(left.id, right.id));
}

function compareRows(left: PaymentHistoryRow, right: PaymentHistoryRow, key: SortKey) {
  if (key === "date_asc") return compareText(left.date, right.date) || compareText(left.playerName, right.playerName);
  if (key === "player") return compareText(left.playerName, right.playerName) || compareText(right.date, left.date);
  if (key === "program") return compareText(left.programName, right.programName) || compareText(right.date, left.date);
  if (key === "season") return compareText(left.seasonName, right.seasonName) || compareText(left.playerName, right.playerName);
  if (key === "session") return compareText(left.sessionLabel, right.sessionLabel) || compareText(right.date, left.date);
  if (key === "amount") return compareNumberDesc(left.amount, right.amount) || compareText(left.playerName, right.playerName);
  if (key === "sessions") return compareNumberDesc(left.sessionsCovered, right.sessionsCovered) || compareText(left.playerName, right.playerName);
  if (key === "method") return compareText(left.method, right.method) || compareText(right.date, left.date);
  return compareText(right.date, left.date) || compareText(left.playerName, right.playerName);
}

function paymentRows(rows: any[]): PaymentHistoryRow[] {
  return rows.map((row) => ({
    id: `payment:${row.id}`,
    playerName: row.players?.display_name ?? "-",
    programName: row.programs?.name ?? "-",
    seasonName: row.seasons?.name ?? "-",
    sessionLabel: sessionLabel(row, "Season payment", "Session payment"),
    date: row.payment_date,
    amount: Number(row.amount ?? 0),
    sessionsCovered: row.sessions_covered ?? "-",
    method: row.payment_method ?? "-",
    kind: "Payment",
    note: row.reference_note
  }));
}

function waiverRows(rows: any[]): PaymentHistoryRow[] {
  return rows.map((row) => ({
    id: `waiver:${row.id}`,
    playerName: row.players?.display_name ?? "-",
    programName: row.programs?.name ?? "-",
    seasonName: row.seasons?.name ?? "-",
    sessionLabel: sessionLabel(row, "Session waiver", "Session waiver"),
    date: String(row.waived_at ?? row.created_at ?? ""),
    amount: Number(row.waiver_amount ?? 0),
    sessionsCovered: "-",
    method: "Waiver",
    kind: "Waiver",
    note: row.waiver_reason
  }));
}

function refundRows(rows: any[]): PaymentHistoryRow[] {
  return rows.map((row) => ({
    id: `refund:${row.id}`,
    playerName: row.players?.display_name ?? "-",
    programName: row.programs?.name ?? "-",
    seasonName: row.seasons?.name ?? "-",
    sessionLabel: "Season refund",
    date: row.refund_date ?? String(row.created_at ?? "").slice(0, 10),
    amount: Number(row.amount ?? 0),
    sessionsCovered: "-",
    method: row.refund_method ?? "-",
    kind: "Refund",
    note: row.refund_reference
  }));
}

function transferRows(rows: any[]): PaymentHistoryRow[] {
  return rows.map((row) => ({
    id: `transfer:${row.id}`,
    playerName: row.players?.display_name ?? "-",
    programName: row.programs?.name ?? "-",
    seasonName: row.seasons?.name ?? "-",
    sessionLabel: sessionLabel(row, "Season balance", "Session reference"),
    date: row.transfer_date ?? String(row.created_at ?? "").slice(0, 10),
    amount: Number(row.amount ?? 0),
    sessionsCovered: "-",
    method: row.related_player_id ? "Player credit transfer" : "Balance transfer",
    kind: balanceTransferLabel(row.type, row.related_player_id, row.counterparty?.display_name),
    note: [row.description, row.transfer_note].filter(Boolean).join(" - ")
  }));
}

function sessionLabel(row: any, seasonFallback: string, sessionFallback: string) {
  if (!row.sessions) return seasonFallback;
  return [row.sessions.session_date, row.sessions.name].filter(Boolean).join(" - ") || sessionFallback;
}
