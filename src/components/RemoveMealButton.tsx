"use client";

import { useActionState, useState } from "react";
import type { RemoveMealState } from "@/app/meals/actions";

export function RemoveMealButton({
  action: removeAction,
  name,
}: {
  action: (prev: RemoveMealState, formData: FormData) => Promise<RemoveMealState>;
  name: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState<RemoveMealState, FormData>(removeAction, null);

  const error = (
    <p id="remove-error" role="alert" aria-live="polite" className="text-sm text-red-700 empty:hidden">
      {state?.error}
    </p>
  );

  if (!confirming) {
    return (
      <div className="space-y-2">
        <button type="button" className="btn btn-danger min-h-11 w-full" onClick={() => setConfirming(true)}>
          Remove meal
        </button>
        {error}
      </div>
    );
  }

  return (
    <form action={action} className="space-y-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm">
      <p className="text-red-900">Remove {name} from the favourites?</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn min-h-11 bg-red-700 text-white hover:bg-red-600" disabled={pending}>
          {pending ? "Removing…" : "Yes, remove"}
        </button>
        <button
          type="button"
          className="btn btn-secondary min-h-11"
          onClick={() => setConfirming(false)}
          disabled={pending}
        >
          Keep
        </button>
      </div>
      {error}
    </form>
  );
}
