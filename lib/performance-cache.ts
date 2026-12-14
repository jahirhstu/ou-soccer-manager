import { revalidatePath } from "next/cache";

export function revalidatePerformanceViews(sessionId?: string) {
  if (sessionId) {
    revalidatePath(`/sessions/${sessionId}/performance`);
    revalidatePath(`/sessions/${sessionId}/nomination`);
    revalidatePath(`/sessions/${sessionId}/scores`);
    revalidatePath(`/public/sessions/${sessionId}/summary`);
  }
  revalidatePath("/reports/performance");
  revalidatePath("/public/report");
  revalidatePath("/dashboard");
}
