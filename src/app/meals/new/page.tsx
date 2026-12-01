import { addMealAction } from "@/app/meals/actions";
import { MealForm } from "@/components/MealForm";

export const metadata = { title: "Add a meal" };

export default function NewMealPage() {
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl font-semibold">Add a meal</h1>
      <MealForm action={addMealAction} />
    </div>
  );
}
