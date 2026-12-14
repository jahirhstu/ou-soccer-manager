import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), profile: vi.fn() }));
vi.mock("@/lib/tenant-server", () => ({ getRequestTenantSlug: async () => "ou-soccer", getRequestProgramSlug: async () => "football" }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc: mocks.rpc }), getCurrentProfile: mocks.profile }));
vi.mock("@/components/PublicShell", () => ({ PublicShell: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/components/TeamBuilder", () => ({ TeamBuilder: () => <div>Team builder</div> }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("Not found"); } }));

import SummaryPage from "../../app/public/sessions/[id]/summary/page";
import TeamsPage from "../../app/public/sessions/[id]/teams/page";
import PublicSessionDetailPage from "../../app/public/sessions/[id]/page";

const session = { id: "session", name: "Sunday", sessionDate: "2026-10-04", playgroundName: "Field 2", location: "Bell Senseplex", seasonName: "Fall", status: "completed", pricePerSession: 13 };
const detail = { session, matches: [{ matchNumber: 1, teamAId: "a", teamBId: "b", teamAName: "Team A", teamBName: "Team B", teamAScore: 1, teamBScore: 0, awayTeamId: "b", resultStatus: "played" }], goals: [{ matchNumber: 1, goalType: "goal", scorerName: "Scorer", assistName: "Assistant", teamName: "Team A", goalCount: 1 }] };
const performanceRows = [
  { player_id: "gk", player_name: "Keeper", positions: ["goalkeeper"], final_rating: 31.25 },
  { player_id: "def", player_name: "Defender", positions: ["defender"], final_rating: 28 },
  { player_id: "mid", player_name: "Midfielder", positions: ["midfielder"], final_rating: 32.5 }
];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.profile.mockResolvedValue({ role: "admin" });
  mocks.rpc.mockImplementation(async (name: string) => name === "scoped_public_session_performance"
    ? { data: performanceRows, error: null }
    : name === "scoped_public_session_nomination_awards" ? { data: [], error: null }
    : { data: detail, error: null });
});

describe("summary share controls", () => {
  it("shows three separate actions with the renamed cards and field context", async () => {
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
    for (const label of ["Share podium &amp; standings", "Share scorers &amp; assists", "Share match results", ">Scorers &amp; Assists</h2>", "Field 2"]) expect(html).toContain(label);
    expect(html).not.toContain(">Scorers</h2>");
    expect(html).not.toContain(">Assists</h2>");
    expect(html.match(/aria-busy="false"/g)).toHaveLength(3);
    expect(html).not.toContain("Top scorers");
    expect(html).not.toContain("Top assists");
  });

  it("orders the podium, standings, and five Top Players categories below the summary header", async () => {
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
    const standingsIndex = html.indexOf(">Standings</h2>");
    const topPlayersIndex = html.indexOf(">Top Players</h2>");
    const podiumIndex = html.indexOf(">Podium</h2>");
    const headerIndex = html.indexOf(">Session summary</span>");
    expect(headerIndex).toBeLessThan(podiumIndex);
    expect(podiumIndex).toBeLessThan(standingsIndex);
    expect(standingsIndex).toBeLessThan(topPlayersIndex);
    for (const name of ["Scorer", "1 goals", "Assistant", "1 assists", "Midfielder", "32.50 rating", "Defender", "28.00 rating", "Keeper", "31.25 rating"]) expect(html).toContain(name);
    expect(html).not.toContain("Player performance");
    expect(html).not.toContain(">Ratings</a>");
    expect(html).not.toContain(">Nomination</a>");
    expect(html).not.toContain(">Rankings</a>");
    expect(mocks.rpc).toHaveBeenCalledWith("scoped_public_session_performance", {
      p_organization_slug: "ou-soccer",
      p_program_slug: "football",
      p_session_id: "session"
    });
  });

  it("preserves captain access and hides sharing for anonymous visitors", async () => {
    mocks.profile.mockResolvedValue({ role: "captain" });
    expect(renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }))).toContain("Share match results");
    mocks.profile.mockResolvedValue(null);
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
    expect(html).not.toContain("Share match results");
    expect(html).not.toContain("Share podium");
    expect(html).toContain("Scorer");
  });

  it("shows contributors once in the combined live table, with missing counts zero", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...detail, goals: [
      ...detail.goals,
      { matchNumber: 1, goalType: "goal", scorerName: "Scorer", assistName: "Scorer", teamName: "Team A", goalCount: 2 },
      { matchNumber: 1, goalType: "goal", scorerName: "Goals only", assistName: null, teamName: "Team B", goalCount: 1 },
      { matchNumber: 1, goalType: "own_goal", scorerName: "Own goal only", assistName: null, teamName: "Team B", goalCount: 1 }
    ] }, error: null });
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
    const section = html.split(">Scorers &amp; Assists</h2>")[1].split("</section>")[0];
    const tbody = section.split("<tbody")[1].split("</tbody>")[0];
    const rows = [...tbody.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/g)].map(match => [...match[1].matchAll(/<td\b[^>]*>(.*?)<\/td>/g)].map(cell => cell[1].replace(/<[^>]*>/g, "")));
    expect(rows).toEqual([
      ["Scorer", "Team A", "3", "2"],
      ["Goals only", "Team B", "1", "0"],
      ["Assistant", "Team A", "0", "1"]
    ]);
    expect(section).not.toContain("Own goal only");
  });

  it("does not offer empty reports for sharing", async () => {
    mocks.rpc.mockResolvedValue({ data: { session, matches: [], goals: [] }, error: null });
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
    expect(html).not.toContain("aria-busy");
  });
});

describe("saved teams sharing", () => {
  it("exports only saved rosters, not draft picks or player skill data", async () => {
    mocks.rpc.mockResolvedValue({ data: { session, players: [], teams: [{ id: "a", name: "Saved Team", captainPlayerId: "player", players: [{ id: "player", name: "Saved Player", attackingSkillPercent: 90 }] }], draft: { teams: [{ name: "Draft Team", playerIds: ["draft-player"] }] } }, error: null });
    const html = renderToStaticMarkup(await TeamsPage({ params: Promise.resolve({ id: "session" }) }));
    expect(html).toContain("Share teams");
    expect(html).toContain("Saved Player");
    expect(html).not.toContain("Draft Team");
    expect(html).not.toContain("attackingSkillPercent");
  });

  it("does not offer sharing before teams have been saved", async () => {
    mocks.rpc.mockResolvedValue({ data: { session, players: [], teams: [], draft: { teams: [{ name: "Draft" }] } }, error: null });
    expect(renderToStaticMarkup(await TeamsPage({ params: Promise.resolve({ id: "session" }) }))).not.toContain("Share teams");
  });
});

describe("public session nomination link", () => {
  it("makes nominations available to players when a fixture has been played", async () => {
    mocks.profile.mockResolvedValue({ role: "player" });
    const html = renderToStaticMarkup(await PublicSessionDetailPage({ params: Promise.resolve({ id: "session" }) }));
    expect(html).toContain('href="/sessions/session/nomination"');
    expect(html).toContain(">Nomination</a>");
  });

  it("does not make nominations available before a fixture has been played", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        ...detail,
        session: { ...session, status: "scheduled" },
        matches: detail.matches.map((match) => ({ ...match, resultStatus: "scheduled" }))
      },
      error: null
    });
    const html = renderToStaticMarkup(await PublicSessionDetailPage({ params: Promise.resolve({ id: "session" }) }));
    expect(html).not.toContain(">Nomination</a>");
  });
});


describe("nomination priority in public awards", () => {
  function withAwards(awards: unknown[], error: unknown = null) {
    mocks.rpc.mockImplementation(async (name: string) => name === "scoped_public_session_performance"
      ? { data: performanceRows, error: null }
      : name === "scoped_public_session_nomination_awards" ? { data: awards, error }
      : { data: detail, error: null });
  }
  it("prefers Romi's defender nominations over his midfielder position and defender ratings", async () => {
    withAwards([{ category: "defender", player_id: "romi", player_name: "Romi", nominations: 3 }]);
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
    expect(html.match(/>Romi</g)).toHaveLength(2); // Live card and standings share image.
    expect(html.match(/3 nominations/g)).toHaveLength(2);
    expect(html).not.toContain("28.00 rating");
    expect(html).toContain("32.50 rating"); // Midfielder category still falls back independently.
    expect(mocks.rpc).toHaveBeenCalledWith("scoped_public_session_nomination_awards", {
      p_organization_slug: "ou-soccer", p_program_slug: "football", p_session_id: "session"
    });
  });
  it("shows all tied winners alphabetically in both outputs", async () => {
    withAwards([
      { category: "defender", player_id: "r", player_name: "Romi", nominations: 3 },
      { category: "defender", player_id: "h", player_name: "Habib", nominations: 3 }
    ]);
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
    expect(html.match(/>Habib · Romi</g)).toHaveLength(2);
    expect(html.match(/3 nominations each · Tied/g)).toHaveLength(2);
  });
  it("does not present rating fallbacks when nomination loading fails", async () => {
    withAwards([], { message: "unavailable" });
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
    expect(html).toContain("Awards unavailable");
    expect(html).not.toContain("28.00 rating");
    expect(html).toContain("Scorer");
  });
});

it("keeps the summary available when the nomination awards request rejects", async () => {
  mocks.rpc.mockImplementation((name: string) => name === "scoped_public_session_nomination_awards"
    ? Promise.reject(new Error("network"))
    : Promise.resolve({ data: name === "scoped_public_session_performance" ? performanceRows : detail, error: null }));
  const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id: "session" }) }));
  expect(html).toContain("Awards unavailable");
  expect(html).toContain("Scorer");
  expect(html).not.toContain("28.00 rating");
});
