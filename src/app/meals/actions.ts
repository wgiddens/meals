"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { addMeal, MealError, updateMeal, type NewMeal } from "@/lib/meals";
import { requireMember } from "@/lib/member";

export type MealFormState = { error: string; values: NewMeal } | null;

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function addMealAction(_prev: MealFormState, formData: FormData): Promise<MealFormState> {
  await requireMember();
  const values: NewMeal = {
    name: field(formData, "name"),
    effort: field(formData, "effort"),
    ingredients: field(formData, "ingredients"),
  };
  try {
    await addMeal(values);
  } catch (err) {
    if (err instanceof MealError) return { error: err.message, values };
    throw err;
  }
  revalidatePath("/");
  redirect("/");
}

export async function updateMealAction(
  id: string,
  _prev: MealFormState,
  formData: FormData,
): Promise<MealFormState> {
  await requireMember();
  const values: NewMeal = {
    name: field(formData, "name"),
    effort: field(formData, "effort"),
    ingredients: field(formData, "ingredients"),
  };
  try {
    await updateMeal(id, values);
  } catch (err) {
    if (err instanceof MealError) return { error: err.message, values };
    throw err;
  }
  revalidatePath("/");
  redirect("/");
}
