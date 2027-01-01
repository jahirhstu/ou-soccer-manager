import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), profile: vi.fn(), refresh: vi.fn(), state: null as any }));
vi.mock("../supabase/server", () => ({
  createSupabaseServerClient: async () => ({ from: mocks.from, rpc: mocks.rpc }),
  getCurrentProfile: mocks.profile
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(), useActionState: () => [mocks.state, () => {}, false] }));
import { cancelSeasonSignup } from "../actions/season-signups";
import { CancelSeasonSignupForm } from "../../components/CancelSeasonSignupForm";

const seasonId = "70000000-0000-4000-8000-000000000001";
const signupId = "70000000-0000-4000-8000-000000000002";
let signup: { effective_from: string } | null;
let update: ReturnType<typeof vi.fn>;
let filters: unknown[][];
function form(date?: string) {
  const data = new FormData();
  data.set("season_id", seasonId);
  data.set("signup_id", signupId);
  if (date !== undefined) data.set("cancelled_on", date);
  return data;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = null;
  signup = { effective_from: "2027-01-03" };
  filters = [];
  mocks.profile.mockResolvedValue({ role: "admin", organization_id: "org" });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  update = vi.fn();
  mocks.from.mockImplementation((table: string) => {
    let updating = false;
    const query: any = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push([table, key, value]); return query; },
      single: async () => ({ data: { id: seasonId, organization_id: "org", program_id: "program" }, error: null }),
      maybeSingle: async () => ({ data: updating ? { id: signupId } : signup, error: null }),
      update: (value: unknown) => { updating = true; update(value); return query; }
    };
    return query;
  });
});
it("rejects a date before the stored membership date without updating", async () => {
  expect(await cancelSeasonSignup(null, form("2027-01-02"))).toEqual({ error: "Cancellation date must be on or after Member from (2027-01-03)." });
  expect(update).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it.each([undefined, "", "not-a-date", "2027-02-30"])("rejects invalid date %s", async date => {
  expect(await cancelSeasonSignup(null, form(date))).toEqual({ error: "Enter a valid cancellation date." });
  expect(update).not.toHaveBeenCalled();
});
it.each(["2027-01-03", "2027-01-04"])("accepts date %s and refreshes", async date => {
  expect(await cancelSeasonSignup(null, form(date))).toEqual({ success: true });
  expect(update).toHaveBeenCalledWith({ cancelled_on: date });
  expect(filters.filter(([table, key]) => table === "season_signups" && key === "season_id")).toEqual([
    ["season_signups", "season_id", seasonId], ["season_signups", "season_id", seasonId]
  ]);
  expect(mocks.refresh).toHaveBeenCalledWith(`/seasons/${seasonId}`);
});
it("rejects a signup unavailable in the authorized season", async () => {
  signup = null;
  expect(await cancelSeasonSignup(null, form("2027-01-04"))).toEqual({ error: "Signup not found in this season." });
  expect(update).not.toHaveBeenCalled();
});
it("preserves authorization checks", async () => {
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  await expect(cancelSeasonSignup(null, form("2027-01-04"))).rejects.toThrow("authorized program manager");
  expect(update).not.toHaveBeenCalled();
});
it.each(["2027-01-01", "2027-01-05"])("sets the browser minimum and clamps default %s", defaultDate => {
  const html = renderToStaticMarkup(<CancelSeasonSignupForm seasonId={seasonId} signupId={signupId} effectiveFrom="2027-01-03" defaultDate={defaultDate} />);
  expect(html).toContain('min="2027-01-03"');
  expect(html).toContain(`value="${defaultDate < "2027-01-03" ? "2027-01-03" : defaultDate}"`);
});
it("renders an accessible inline server error", () => {
  mocks.state = { error: "Enter a valid cancellation date." };
  const html = renderToStaticMarkup(<CancelSeasonSignupForm seasonId={seasonId} signupId={signupId} effectiveFrom="2027-01-03" defaultDate="2027-01-04" />);
  expect(html).toContain('role="alert"');
  expect(html).toContain('aria-invalid="true"');
  expect(html).toContain(mocks.state.error);
});
