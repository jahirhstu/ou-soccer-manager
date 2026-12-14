import { expect, it, vi } from "vitest";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { revalidatePath } from "next/cache";
import { revalidatePerformanceViews } from "../performance-cache";
it("invalidates the public summary together with nomination views", () => {
  revalidatePerformanceViews("session");
  expect(revalidatePath).toHaveBeenCalledWith("/public/sessions/session/summary");
  expect(revalidatePath).toHaveBeenCalledWith("/sessions/session/nomination");
});
