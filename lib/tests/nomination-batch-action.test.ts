import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock("../supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock("../performance-cache", () => ({ revalidatePerformanceViews: mocks.revalidate }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { submitPerformanceNominations } from "../actions/performance";
const nominations = [{ category: "goalkeeper" as const, player_id: "player" }];
beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ error: null }); mocks.revalidate.mockReset(); });
it("saves the whole ballot with one RPC and one revalidation", async () => {
  expect(await submitPerformanceNominations("session", nominations)).toEqual({ success: true });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.rpc).toHaveBeenCalledWith("submit_session_performance_nominations", { p_session_id: "session", p_nominations: nominations });
  expect(mocks.revalidate).toHaveBeenCalledTimes(1);
  expect(mocks.revalidate).toHaveBeenCalledWith("session");
});
it("returns validation errors without refreshing", async () => {
  mocks.rpc.mockResolvedValue({ error: { code: "P0001", message: "Nominations are closed" } });
  expect(await submitPerformanceNominations("session", nominations)).toEqual({ error: "Nominations are closed" });
  expect(mocks.revalidate).not.toHaveBeenCalled();
});
it("preserves confirmed success when revalidation fails", async () => {
  mocks.revalidate.mockImplementation(() => { throw new Error("cache failed"); });
  expect(await submitPerformanceNominations("session", nominations)).toMatchObject({ success: true, warning: expect.stringContaining("Nominations saved") });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
it("does not retry an uncertain save", async () => {
  mocks.rpc.mockRejectedValue(new Error("network"));
  expect(await submitPerformanceNominations("session", nominations)).toMatchObject({ error: expect.stringContaining("Reload") });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.revalidate).not.toHaveBeenCalled();
});
