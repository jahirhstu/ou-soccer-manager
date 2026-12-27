import { renderToStaticMarkup } from "react-dom/server";
vi.mock("@/components/PerformanceOverview", () => ({ PerformanceOverview: () => <section>Player performance</section> }));
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), replace: vi.fn(), tenant: vi.fn(), program: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ from: mocks.from, rpc: mocks.rpc }),
  getCurrentProfile: async () => ({ role: "admin", organization_id: "org" }),
  getCurrentProgram: async () => ({ id: "program" })
}));
vi.mock("@/lib/tenant-server", () => ({ getRequestTenantSlug: mocks.tenant, getRequestProgramSlug: mocks.program }));
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ replace: mocks.replace }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock("../../app/(shell)", () => ({ AppShell: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/components/PublicShell", () => ({ PublicShell: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/components/PaymentSentButton", () => ({ PaymentSentButton: () => null }));

import PerformanceReport from "../../app/reports/performance/page";
import Dashboard from "../../app/dashboard/page";
import PublicReport from "../../app/public/report/page";

const seasons = [
  { id: "fall", name: "Fall", status: "draft", price_per_session: 13, program_id: "program", start_date: "2026-09-01" },
  { id: "summer", name: "Summer", status: "active", price_per_session: 12, program_id: "program", start_date: "2026-05-01" }
];
const reportRows = [
  { season_id: "summer", season_name: "Summer", player_id: "laith", player_name: "Laith", estimated_used_amount: 24, owes_money: 24, balance_amount: -24 },
  { season_id: "fall", season_name: "Fall", player_id: "zayan", player_name: "Zayan", estimated_used_amount: 13, owes_money: 13, balance_amount: -13 }
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tenant.mockResolvedValue("ou-soccer"); mocks.program.mockResolvedValue("football");
  mocks.rpc.mockImplementation(async (name, args) => {
    if (name === "public_report_season") return { data: [{ season_id: "summer", season_name: "Summer" }], error: null };
    if (name === "scoped_public_position_leaderboards") return { data: {
      goalkeeper: [{ player_id: "keeper", player_name: "Goalkeeper One", average_session_rating: 87, matches_played: 4, sessions_played: 2 }],
      defender: [{ player_id: "defender", player_name: "Defender One", average_session_rating: 82, matches_played: 3, sessions_played: 2 }],
      midfielder: [{ player_id: "midfielder", player_name: "Midfielder One", average_session_rating: 79, matches_played: 5, sessions_played: 3 }]
    }, error: null };
    if (["scoped_public_player_report", "internal_scoped_player_report"].includes(name)) return { data: reportRows, error: null };
    if (name === "admin_dashboard_season_finance") return { data: [{ signup_collected: 120, drop_in_collected: 24, total_collected: 144, total_expenses: 20, total_refunded: 12, club_balance: 112, total_player_credit: 25, net_club_balance: 87, total_waived: args.p_season_id === "summer" ? 48 : 0, player_count: 2 }], error: null };
    if (name === "admin_dashboard_current_club_balance") return { data: [{ current_club_balance: -11.74 }], error: null };
    if (name === "admin_club_transfer_summary") return { data: [{ season_result: 87, carried_in: 0, carried_out: 0, balance_remaining: 87 }], error: null };
    return { data: [], error: null };
  });
  mocks.from.mockImplementation((table) => {
    const query: any = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      then(resolve: any) { return Promise.resolve({ data: table === "seasons" ? seasons : [], count: table === "sessions" ? 20 : null, error: null }).then(resolve); }
    };
    return query;
  });
});

describe("dashboard season cards", () => {
  it("defaults to active and preserves the original used-charge calculation", async () => {
    const html = renderToStaticMarkup(await Dashboard({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Net session charges");
    expect(html).toContain("$24.00");
    expect(html).toContain("Projected Club Surplus"); expect(html).toContain("$87.00");
    expect(html).toContain("Season result before transfers");
    expect(html).toContain("Carry club balance forward");
    expect(html).toContain("Total Waived"); expect(html).toContain("$48.00");
    expect(html).toContain("Summer (Active)");
    expect(html).toContain("Current Club Balance");
    expect(html).toContain("-$11.74");
    expect(html).toContain("Shortfall");
    expect(html).toContain("including posted upcoming fees");
    expect(html).toContain("One player’s credit does not cancel another player’s debt.");
    expect(html).toContain("this is not season profit");
    expect(mocks.rpc).toHaveBeenCalledWith("admin_dashboard_current_club_balance", { p_season_id: "summer" });
    expect(mocks.rpc).toHaveBeenCalledWith("admin_dashboard_season_finance", { p_season_id: "summer" });
    expect(html).not.toContain("Total charged(used)");
  });

  it("refreshes the report scope for a selected historical season", async () => {
    const html = renderToStaticMarkup(await Dashboard({ searchParams: Promise.resolve({ season: "fall" }) }));
    expect(mocks.rpc).toHaveBeenCalledWith("admin_dashboard_season_finance", { p_season_id: "fall" });
    expect(html).toContain("$13.00");
    const sessionQueries = mocks.from.mock.results.filter((_, i) => mocks.from.mock.calls[i][0] === "sessions");
    for (const result of sessionQueries) expect(result.value.eq).toHaveBeenCalledWith("season_id", "fall");
  });
});

describe("public active-season report", () => {
  it("ignores a legacy season URL and scopes players and all highlights to the resolved season", async () => {
    const html = renderToStaticMarkup(await PublicReport({ searchParams: Promise.resolve({ season: "fall" }) }));
    expect(html).toContain("Laith"); expect(html).not.toContain("Zayan");
    expect(html).not.toContain('name="season"');
    for (const name of ["scoped_public_dashboard_highlights", "scoped_public_longest_winning_streaks", "scoped_public_latest_winning_streaks"]) {
      expect(mocks.rpc).toHaveBeenCalledWith(name, { p_organization_slug: "ou-soccer", p_program_slug: "football", p_season_id: "summer" });
    }
    expect(mocks.rpc).toHaveBeenCalledWith("scoped_public_position_leaderboards", { p_organization_slug: "ou-soccer", p_program_slug: "football", p_season_id: "summer" });
    expect(html).toContain("Top Goalkeeper");
    expect(html).toContain("Goalkeeper One");
    expect(html).toContain("Top Defender");
    expect(html).toContain("Top Midfielder");
  });

  it("renders compact highlight cards without the removed team, season, or session details", async () => {
    mocks.rpc.mockImplementation(async (name: string, args: any) => {
      if (name === "public_report_season") return { data: [{ season_id: "summer", season_name: "Dashboard Season" }], error: null };
      if (name === "scoped_public_dashboard_highlights") return { data: [
        { metric: "top_scorer", player_name: "Scorer Card Player", team_name: "Hidden Scorer Team", value: 8, score: "top_scorer" },
        { metric: "top_assist", player_name: "Assist Card Player", team_name: "Hidden Assist Team", value: 6, score: "top_assister" },
        { metric: "latest_winner", team_name: "Winner Team", captain_name: "Captain One", score: "3-1" }
      ], error: null };
      if (name === "scoped_public_longest_winning_streaks") return { data: [
        { player_name: "Longest Player", season_name: "Hidden Longest Season", streak_count: 7 }
      ], error: null };
      if (name === "scoped_public_latest_winning_streaks") return { data: [
        { player_name: "Latest Player", season_name: "Hidden Latest Season", streak_count: 3 }
      ], error: null };
      if (name === "scoped_public_position_leaderboards") return { data: {
        goalkeeper: [{ player_id: "keeper", player_name: "Keeper Card Player", average_session_rating: 87, matches_played: 4, sessions_played: 12 }],
        defender: [{ player_id: "defender", player_name: "Defender Card Player", average_session_rating: 82, matches_played: 3, sessions_played: 11 }],
        midfielder: [{ player_id: "midfielder", player_name: "Midfielder Card Player", average_session_rating: 79, matches_played: 5, sessions_played: 10 }]
      }, error: null };
      if (name === "scoped_public_player_report") return { data: reportRows, error: null };
      return { data: [], error: null };
    });

    const html = renderToStaticMarkup(await PublicReport({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4");
    for (const label of ["Longest Winning", "Latest Winners"]) expect(html).toContain(label);
    for (const player of ["Scorer Card Player", "Assist Card Player", "Keeper Card Player", "Defender Card Player", "Midfielder Card Player"]) expect(html).toContain(player);
    for (const detail of ["Hidden Scorer Team", "Hidden Assist Team", "Hidden Longest Season", "Hidden Latest Season", "12 sessions", "11 sessions", "10 sessions"]) expect(html).not.toContain(detail);
    expect(html).toContain("Winner Team");
    expect(html).toContain("Captain: Captain One");
    expect(html).toContain("3 sessions");
    expect(html).toContain("7 sessions");
  });

  it("keeps player search within the resolved season", async () => {
    const html = renderToStaticMarkup(await PublicReport({ searchParams: Promise.resolve({ q: "Zayan" }) }));
    expect(html).not.toContain('<h2 class="truncate text-lg font-semibold text-ink">Zayan');
    expect(html).not.toContain('<h2 class="truncate text-lg font-semibold text-ink">Laith');
  });

  it("never requests all-season highlights when no season exists", async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    const html = renderToStaticMarkup(await PublicReport({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("No seasons configured");
    expect(mocks.rpc).not.toHaveBeenCalledWith("scoped_public_dashboard_highlights", expect.anything());
    expect(mocks.rpc).not.toHaveBeenCalledWith("scoped_public_player_report", expect.anything());
  });
});

it('keeps provisional players visible and explains season award eligibility', async () => {
  mocks.rpc.mockResolvedValue({data:[
    {player_id:'a',player_name:'Provisional Keeper',position:'goalkeeper',matches_played:1,sessions_played:1,average_match_rating:5.33,average_session_rating:66.33,nominations:3},
    {player_id:'b',player_name:'Eligible Defender',position:'defender',matches_played:10,sessions_played:3,average_match_rating:7,average_session_rating:28,nominations:0},
    {player_id:'c',player_name:'Forward Player',position:'forward',matches_played:1,sessions_played:1,average_match_rating:7,average_session_rating:28,nominations:0}
  ],error:null});
  const html=renderToStaticMarkup(await PerformanceReport({searchParams:Promise.resolve({season:'fall'})}));
  expect(html).toContain('Provisional Keeper');expect(html).toContain('Eligible Defender');expect(html).toContain('Forward Player');
  expect(html.match(/>Provisional<\/span>/g)).toHaveLength(1);
  expect(html).toContain('at least 10 matches across 3 sessions');expect(html).toContain('No eligible player yet.');
});
it('shows an empty eligible season award without inventing a winner',async()=>{
  mocks.rpc.mockImplementation(async name=>({data:name==='scoped_public_position_leaderboards'?{goalkeeper:[],defender:[],midfielder:[]}:[],error:null}));
  const html=renderToStaticMarkup(await PublicReport({searchParams:Promise.resolve({})}));
  expect(html).toContain('No eligible player yet');
});
