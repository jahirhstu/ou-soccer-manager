"use client";

import { useActionState, useId, useState } from "react";
import { cancelSeasonSignup } from "@/lib/actions/season-signups";

export function CancelSeasonSignupForm({ seasonId, signupId, effectiveFrom, defaultDate }: {
  seasonId: string;
  signupId: string;
  effectiveFrom: string;
  defaultDate: string;
}) {
  const [state, action, pending] = useActionState(cancelSeasonSignup, null);
  const [date, setDate] = useState(defaultDate < effectiveFrom ? effectiveFrom : defaultDate);
  const errorId = useId();

  return (
    <form action={action} className="flex flex-wrap gap-2">
      <input type="hidden" name="season_id" value={seasonId} />
      <input type="hidden" name="signup_id" value={signupId} />
      <input aria-label="Cancellation effective date" aria-describedby={state?.error ? errorId : undefined}
        aria-invalid={state?.error ? true : undefined} className="input" name="cancelled_on" type="date"
        min={effectiveFrom} value={date} onChange={(event) => setDate(event.target.value)} required />
      <button className="btn-secondary" disabled={pending}>{pending ? "Cancelling..." : "Cancel signup"}</button>
      {state?.error && <p id={errorId} role="alert" className="w-full text-sm text-red-600">{state.error}</p>}
    </form>
  );
}
