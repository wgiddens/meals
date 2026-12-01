import { notFound } from "next/navigation";
import { Suspense } from "react";
import { removeMealAction, updateMealAction } from "@/app/meals/actions";
import { MealForm } from "@/components/MealForm";
import { RemoveMealButton } from "@/components/RemoveMealButton";
import { getMeal } from "@/lib/meals";

export const metadata = { title: "Edit meal" };

export default function EditMealPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl font-semibold">Edit meal</h1>
      <Suspense fallback={<p className="text-stone-500">Loading meal…</p>}>
        <EditMeal params={params} />
      </Suspense>
    </div>
  );
}

async function EditMeal({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const meal = await getMeal(id);
  if (!meal) notFound();

  return (
    <>
      <MealForm
        action={updateMealAction.bind(null, meal.id)}
        initialValues={{ name: meal.name, effort: meal.effort, ingredients: meal.ingredients.join("\n") }}
      />
      <div className="border-t border-stone-200 pt-6">
        <RemoveMealButton action={removeMealAction.bind(null, meal.id)} name={meal.name} />
      </div>
    </>
  );
}
