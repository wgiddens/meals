"use client";

import { useActionState } from "react";
import type { MealEffort } from "@/db/schema";
import { addMealAction, type MealFormState } from "@/app/meals/actions";

const EFFORTS: { value: MealEffort; label: string }[] = [
  { value: "quick", label: "Quick" },
  { value: "normal", label: "Normal" },
  { value: "pick-up", label: "Pick-up" },
];

export function MealForm() {
  const [state, action, pending] = useActionState<MealFormState, FormData>(addMealAction, null);
  const values = state?.values;

  return (
    <form action={action} className="space-y-5" aria-describedby="meal-error">
      <label className="block space-y-1">
        <span className="text-sm font-medium">Name</span>
        <input
          name="name"
          required
          maxLength={100}
          autoFocus
          autoComplete="off"
          defaultValue={values?.name ?? ""}
          className="input min-h-11 text-base"
        />
      </label>

      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Effort</legend>
        <div className="grid grid-cols-3 gap-2">
          {EFFORTS.map((effort) => (
            <label
              key={effort.value}
              className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-stone-300 bg-white px-2 text-sm font-medium has-checked:border-stone-900 has-checked:bg-stone-900 has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-stone-400"
            >
              <input
                type="radio"
                name="effort"
                value={effort.value}
                required
                defaultChecked={values?.effort === effort.value}
                className="sr-only"
              />
              {effort.label}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="block space-y-1">
        <span className="text-sm font-medium">Ingredients</span>
        <span className="block text-sm text-stone-500">One per line (optional)</span>
        <textarea
          name="ingredients"
          rows={6}
          defaultValue={values?.ingredients ?? ""}
          className="input text-base"
        />
      </label>

      <p id="meal-error" role="alert" aria-live="polite" className="text-sm text-red-700 empty:hidden">
        {state?.error}
      </p>
      <button className="btn btn-primary min-h-11 w-full" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
    </form>
  );
}
