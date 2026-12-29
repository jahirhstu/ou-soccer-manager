import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ records: {} as Record<string, any[]>, ranges: [] as [string, number, number][], rendered: [] as any[], error: null as null | { message: string } }));
vi.mock("../../app/(shell)", () => ({ AppShell: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/components/PaymentFlashToast", () => ({ PaymentFlashToast: () => null }));
vi.mock("@/components/PaymentHistoryTable", () => ({ PaymentHistoryTable: ({ rows }: any) => { state.rendered = rows; return <p>History</p>; } }));
vi.mock("@/lib/supabase/server", () => ({
  getCurrentProgram: async () => ({ id: "soccer", name: "Soccer" }),
  createSupabaseServerClient: async () => ({ from: (table: string) => {
    const predicates: ((row: any) => boolean)[] = [];
    let start = 0, end = 499;
    const query: any = {
      select: () => query,
      eq: (key: string, value: any) => { predicates.push(row => row[key] === value); return query; },
      gt: (key: string, value: number) => { predicates.push(row => Number(row[key]) > value); return query; },
      in: (key: string, values: any[]) => { predicates.push(row => values.includes(row[key])); return query; },
      not: (key: string) => { predicates.push(row => row[key] != null); return query; },
      order: () => query,
      range: (from: number, to: number) => { start = from; end = to; state.ranges.push([table, from, to]); return query; },
      then: (resolve: any) => Promise.resolve({ data: (state.records[table] ?? []).filter(row => predicates.every(predicate => predicate(row))).sort((a, b) => a.id.localeCompare(b.id)).slice(start, end + 1), error: state.error }).then(resolve)
    };
    return query;
  } })
}));
import PaymentsPage from "../../app/payments/page";
const payment = (index: number, extra = {}) => ({ id: String(index).padStart(5, "0"), program_id: "soccer", amount: index + 1, payment_date: "2027-01-01", players: { display_name: "Same player" }, seasons: { name: "Winter" }, ...extra });
async function render(filters = {}) { return renderToStaticMarkup(await PaymentsPage({ searchParams: Promise.resolve(filters) })); }
beforeEach(() => { state.records = {}; state.ranges = []; state.rendered = []; state.error = null; });

describe("payment history pagination", () => {
  it("shows 10 records by default with stable ties and query-relative navigation", async () => {
    state.records.payments = Array.from({ length: 23 }, (_, i) => payment(22 - i));
    const html = await render();
    expect(state.rendered.map(row => row.id)).toEqual(Array.from({ length: 10 }, (_, i) => `payment:${String(i).padStart(5, "0")}`));
    expect(html).toContain("Showing 1–10 of 23 records");
    expect(html).toContain('href="?sort=date_desc&amp;pageSize=10&amp;page=2"');
    const controls = html.match(/<form[\s\S]*?<\/form>/)![0];
    expect(controls).not.toContain('name="page"');
    expect(controls).not.toContain("action=");
    await render({ page: "3" });
    expect(state.rendered).toHaveLength(3);
  });
  it("supports 25 and 50 records, normalizes invalid input and clamps pages", async () => {
    state.records.payments = Array.from({ length: 61 }, (_, i) => payment(i));
    await render({ pageSize: "25" }); expect(state.rendered).toHaveLength(25);
    await render({ pageSize: "50" }); expect(state.rendered).toHaveLength(50);
    expect(await render({ page: "999", pageSize: "25" })).toContain("Showing 51–61 of 61 records");
    expect(await render({ page: "-2", pageSize: "200", sort: "invalid" })).toContain("Showing 1–10 of 61 records");
    expect(await render({ page: "1.5" })).toContain("Showing 1–10 of 61 records");
  });
  it("sorts globally across mixed transaction types before taking a page", async () => {
    state.records.payments = Array.from({ length: 12 }, (_, i) => payment(i));
    state.records.session_player_charges = [payment(100, { waiver_amount: 100, waived_at: "2027-01-02" })];
    state.records.ledger_entries = [
      payment(200, { type: "refund_paid", amount: 99, refund_date: "2027-01-03" }),
      payment(201, { type: "credit_transferred_out", transfer_id: "pair", related_player_id: "recipient", transfer_date: "2027-01-04" }),
      payment(202, { type: "credit_transferred_in", transfer_id: "pair", related_player_id: "sender", transfer_date: "2027-01-04" })
    ];
    await render({ sort: "amount" });
    expect(state.rendered.slice(0, 4).map(row => row.id)).toEqual(["transfer:00202", "transfer:00201", "waiver:00100", "refund:00200"]);
    await render({ sort: "amount", page: "2" });
    expect(state.rendered).toHaveLength(6);
  });
  it("loads beyond source response limits and keeps full exports on every page", async () => {
    state.records.payments = Array.from({ length: 1201 }, (_, i) => payment(i));
    state.records.ledger_entries = [payment(2000, { type: "credit_transferred_out", transfer_id: "pair", related_player_id: "recipient", transfer_date: "2026-01-01" })];
    const html = await render({ page: "121" });
    expect(html).toContain("Showing 1201–1202 of 1202 records");
    expect(state.ranges).toContainEqual(["payments", 1000, 1499]);
    const csv = decodeURIComponent(html.match(/download="player-credit-transfers.csv" href="([^"]+)"/)![1].split(",").slice(1).join(","));
    expect(csv.split("\n")).toHaveLength(2);
    expect(csv).toContain("pair");
  });
  it("excludes other programs and fails visibly on source errors", async () => {
    state.records.payments = [payment(1), payment(2, { program_id: "other" })];
    expect(await render()).toContain("of 1 records");
    state.error = { message: "Could not load payments" };
    await expect(render()).rejects.toThrow("Could not load payments");
  });
  it("renders an empty count without invalid navigation", async () => {
    const html = await render({ page: "5" });
    expect(html).toContain("Showing 0–0 of 0 records");
    expect(html).toContain("Page 1 of 1");
    expect(html).not.toContain('href="?sort=');
  });
});
