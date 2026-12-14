import { beforeEach, expect, it, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
import type { PerformanceData } from "../../packages/contracts/src/performance";
const mocks = vi.hoisted(() => ({
  save: vi.fn(), refresh: vi.fn(), message: vi.fn(), selection: vi.fn(),
  selected: { goalkeeper: "a", defender: "b", midfielder: "c" }, stateIndex: 0
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: () => mocks.stateIndex++ === 0 ? ["", mocks.message] : [mocks.selected, mocks.selection],
  useTransition: () => [false, (callback: () => Promise<void>) => callback()]
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/lib/actions/performance", () => ({ submitPerformanceNominations: mocks.save, updatePerformance: vi.fn() }));
import { SessionNominations } from "../../components/SessionNominations";
const data: PerformanceData = {
  session: { id: "session", name: "Test", status: "scheduled", seasonId: "season" },
  canNominate: true, canManage: false, canClose: false, closed: false,
  teams: [], matches: [], awards: [], details: [], positions: [], votes: [], results: []
};
function submitButton(node: ReactNode): (() => Promise<void>) | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const result = submitButton(child); if (result) return result; }
  } else if (isValidElement<{ children?: ReactNode; onClick?: () => Promise<void> }>(node)) {
    if (node.type === "button" && node.props.children === "Submit Nominations") return node.props.onClick;
    return submitButton(node.props.children);
  }
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.stateIndex = 0; mocks.refresh.mockReset();
  mocks.save.mockReset().mockResolvedValue({ success: true });
});
it("submits all selections once and refreshes once", async () => {
  await submitButton(SessionNominations({ data }))!();
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(mocks.save).toHaveBeenCalledWith("session", [
    { category: "goalkeeper", player_id: "a" }, { category: "defender", player_id: "b" }, { category: "midfielder", player_id: "c" }
  ]);
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(mocks.selection).toHaveBeenCalledWith({ goalkeeper: "", defender: "", midfielder: "" });
});
it("excludes previously recorded categories", async () => {
  await submitButton(SessionNominations({ data: { ...data, nominations: [{ category: "goalkeeper", player_id: "a" }] } }))!();
  expect(mocks.save.mock.calls[0][1]).toHaveLength(2);
});
it("retains every selection on validation failure", async () => {
  mocks.save.mockResolvedValue({ error: "Nominations are closed" });
  await submitButton(SessionNominations({ data }))!();
  expect(mocks.selection).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
  expect(mocks.message).toHaveBeenLastCalledWith("Nominations are closed");
});
it("does not retry or clear selections when the save result is unknown", async () => {
  mocks.save.mockRejectedValue(new Error("network"));
  await submitButton(SessionNominations({ data }))!();
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(mocks.selection).not.toHaveBeenCalled();
  expect(mocks.message).toHaveBeenLastCalledWith(expect.stringContaining("Could not confirm"));
});
it("keeps success distinct from a synchronous refresh failure", async () => {
  mocks.refresh.mockImplementation(() => { throw new Error("refresh"); });
  await submitButton(SessionNominations({ data }))!();
  expect(mocks.message).toHaveBeenLastCalledWith("Nominations saved. Reload to see your recorded votes.");
  expect(mocks.save).toHaveBeenCalledTimes(1);
});
