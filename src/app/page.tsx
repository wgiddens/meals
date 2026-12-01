import Link from "next/link";
import { Suspense } from "react";
import type { MealEffort } from "@/db/schema";
import { listMeals } from "@/lib/meals";

const effortLabel: Record<MealEffort, string> = {
  quick: "Quick",
  normal: "Normal",
  "pick-up": "Pick-up",
};

export default function HomePage() {
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Favourites</h1>
        <Link href="/meals/new" className="btn btn-primary min-h-11">
          Add a meal
        </Link>
      </div>
      <Suspense fallback={<p className="text-stone-500">Loading favourites…</p>}>
        <Favourites />
      </Suspense>
    </section>
  );
}

async function Favourites() {
  const meals = await listMeals();
  if (meals.length === 0) {
    return <p className="text-stone-500">No favourites yet.</p>;
  }

  return (
    <ul className="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
      {meals.map((meal) => (
        <li key={meal.id}>
          <Link
            href={`/meals/${meal.id}/edit`}
            className="flex min-h-11 items-center gap-3 px-4 py-2.5 hover:bg-stone-50"
          >
            <span className="min-w-0 flex-1 break-words">{meal.name}</span>
            <span className="chip shrink-0">{effortLabel[meal.effort]}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
