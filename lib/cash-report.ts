export type CashFilters = { from?: string; to?: string; season?: string; page?: string; pageSize?: string };
export type CashRow = { category: "cash" | "non_cash"; current_club_balance: number; projected_club_surplus: number; id: string; number: number; date: string; particulars: string; description: string; season: string; money_in: number; money_out: number; balance: number };
export type CashReport = { ledger_version: 2; opening_current_club_balance: number; opening_projected_club_surplus: number; opening: number; closing: number; money_in: number; money_out: number; current_player_credit: number; projected_player_credit: number; current_club_balance: number; projected_club_surplus: number; dashboard_current_difference?: number; dashboard_projected_difference?: number; count: number; page: number; rows: CashRow[] };
export function cashReportFilters(filters: CashFilters) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const from = filters.from || `${today.slice(0, 7)}-01`;
  const to = filters.to || today;
  const valid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (!valid(from) || !valid(to) || from > to) throw new Error('Enter valid dates with From on or before To.');
  if (filters.season && !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(filters.season)) throw new Error('Select a valid season.');
  const requested = Number(filters.page);
  return { from, to, season: filters.season || '', page: Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 2147483647) : 1,
    pageSize: [10, 25, 50].includes(Number(filters.pageSize)) ? Number(filters.pageSize) : 25 };
}
export function cashReportCsv(report: CashReport) {
  const cell = (value: unknown) => { const text = String(value ?? ''); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
  return [
    ['No.', 'Date', 'Particulars', 'Season', 'In', 'Out', 'Running Cash Balance', 'Current Club Balance', 'Projected Club Surplus', 'Category', 'Description'],
    ['', '', 'Opening balances', '', '', '', report.opening, report.opening_current_club_balance, report.opening_projected_club_surplus, '', ''],
    ...report.rows.map(r => [r.number, r.date, r.particulars, r.season, r.category === 'non_cash' ? '' : r.money_in, r.category === 'non_cash' ? '' : r.money_out, r.balance, r.current_club_balance, r.projected_club_surplus, r.category === 'non_cash' ? 'Non-cash' : 'Cash', r.description]),
    ['', '', 'Closing balances', '', report.money_in, report.money_out, report.closing, report.current_club_balance, report.projected_club_surplus, '', '']
  ].map(row => row.map(cell).join(',')).join('\r\n');
}
